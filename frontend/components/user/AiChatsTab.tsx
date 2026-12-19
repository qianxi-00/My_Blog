/**
 * 个人中心 Tab 5: 我的 AI 对话（云端永久同步，DeepSeek 风格时间分组、0ms 检索、批量清理与归档导出）
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckSquare,
  Cloud,
  Download,
  FileJson,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  X,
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
  SearchableChatSessionItem,
  filterHistorySessions,
} from '../pet/PetHistoryPopover';
import { downloadTextFile } from '../../utils/aihotTools';
import {
  SESSION_BUCKET_LABELS,
  SESSION_FILTER_OPTIONS,
  SessionBatchDeleteBucket,
  SessionTimeFilter,
  classifySessionTimeBucket,
  getLocalTzOffsetMinutes,
  groupSessionsByTime,
  parseSessionDate,
} from '../../utils/sessionBuckets';
import { errorText } from '../../utils/errors';

export interface AiChatsArchivePayload {
  schema: 'devlog.ai_chats.archive/v1';
  exported_at: string;
  total_sessions: number;
  total_messages: number;
  total_context_tokens: number;
  sessions: Array<{
    id: string;
    title: string;
    bucket: string;
    message_count: number;
    last_context_tokens: number;
    enable_thinking: boolean;
    enable_web_search: boolean;
    preview?: string;
    created_at: string;
    updated_at: string;
  }>;
}

function getSessionPreviewText(item: SearchableChatSessionItem): string {
  return String(item.preview || item.first_message || '').trim();
}

function formatArchiveDateTag(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

/**
 * 构建 AI 研究会话归档 JSON 载荷（纯函数，便于测试与跨工具导入）
 */
export function buildAiChatsArchivePayload(
  sessions: ReadonlyArray<SearchableChatSessionItem>,
  exportedAt: Date = new Date(),
): AiChatsArchivePayload {
  let totalMessages = 0;
  let totalContextTokens = 0;

  const normalized = sessions.map((item) => {
    const messageCount = Math.max(0, Number(item.message_count) || 0);
    const contextTokens = Math.max(0, Number(item.last_context_tokens) || 0);
    totalMessages += messageCount;
    totalContextTokens += contextTokens;
    const bucketKey = classifySessionTimeBucket(item.updated_at || item.created_at, exportedAt);
    const preview = getSessionPreviewText(item);
    return {
      id: item.id,
      title: (item.title || '未命名对话').trim() || '未命名对话',
      bucket: SESSION_BUCKET_LABELS[bucketKey] || bucketKey,
      message_count: messageCount,
      last_context_tokens: contextTokens,
      enable_thinking: Boolean(item.enable_thinking),
      enable_web_search: Boolean(item.enable_web_search),
      ...(preview ? { preview } : {}),
      created_at: item.created_at,
      updated_at: item.updated_at || item.created_at,
    };
  });

  return {
    schema: 'devlog.ai_chats.archive/v1',
    exported_at: exportedAt.toISOString(),
    total_sessions: normalized.length,
    total_messages: totalMessages,
    total_context_tokens: totalContextTokens,
    sessions: normalized,
  };
}

/**
 * 构建 AI 研究会话归档 Markdown 文档（可直接存入 Obsidian / Notion / Git）
 */
export function buildAiChatsArchiveMarkdown(
  sessions: ReadonlyArray<SearchableChatSessionItem>,
  exportedAt: Date = new Date(),
): string {
  const payload = buildAiChatsArchivePayload(sessions, exportedAt);
  const lines: string[] = [
    '# 我的 AI 研究会话归档',
    '',
    `- 导出时间：${exportedAt.toLocaleString('zh-CN', { hour12: false })}`,
    `- 会话总数：${payload.total_sessions} 条`,
    `- 消息累计：${payload.total_messages} 条`,
    `- 上下文累计：${formatCompactTokens(payload.total_context_tokens)} tokens`,
    '',
    '---',
    '',
  ];

  if (payload.sessions.length === 0) {
    lines.push('_当前筛选条件下暂无可归档的 AI 会话。_', '');
    return lines.join('\n');
  }

  payload.sessions.forEach((session, idx) => {
    const flags: string[] = [];
    if (session.enable_thinking) flags.push('深度思考');
    if (session.enable_web_search) flags.push('联网搜索');
    const updatedDate = parseSessionDate(session.updated_at || session.created_at);
    const updatedText = updatedDate
      ? updatedDate.toLocaleString('zh-CN', { hour12: false })
      : session.updated_at || '未知';
    const safeTitle = session.title.replace(/\r?\n/g, ' ');

    lines.push(`## ${idx + 1}. ${safeTitle}`);
    lines.push('');
    lines.push(`- **时间分组**：${session.bucket}`);
    lines.push(`- **会话 ID**：\`${session.id}\``);
    lines.push(`- **消息数量**：${session.message_count} 条`);
    lines.push(
      `- **上下文占用**：${formatCompactTokens(session.last_context_tokens)} / 500K`,
    );
    lines.push(`- **模式**：${flags.length > 0 ? flags.join(' · ') : '标准问答'}`);
    lines.push(`- **最近更新**：${updatedText}`);
    if (session.preview) {
      lines.push('');
      lines.push(`> 摘要：${session.preview.replace(/\r?\n/g, ' ')}`);
    }
    lines.push('');
  });

  return lines.join('\n');
}

const AiChatsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [sessions, setSessions] = useState<MyChatSessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [timeFilter, setTimeFilter] = useState<SessionTimeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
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

  const keywordMatched = useMemo(
    () => filterHistorySessions(sessions as SearchableChatSessionItem[], searchQuery),
    [sessions, searchQuery],
  );
  const groups = useMemo(
    () => groupSessionsByTime(keywordMatched, timeFilter),
    [keywordMatched, timeFilter],
  );
  const visibleSessions = useMemo(
    () => groups.flatMap((g) => g.items as SearchableChatSessionItem[]),
    [groups],
  );
  const visibleIds = useMemo(() => visibleSessions.map((i) => i.id), [visibleSessions]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const hasActiveFilter = timeFilter !== 'all' || searchQuery.trim().length > 0;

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

  const handleExportArchive = (format: 'md' | 'json') => {
    const targets = hasActiveFilter
      ? visibleSessions
      : (sessions as SearchableChatSessionItem[]);
    if (targets.length === 0) {
      showToast('当前没有可导出的 AI 会话', 'error');
      return;
    }
    const now = new Date();
    const dateTag = formatArchiveDateTag(now);
    const ok =
      format === 'md'
        ? downloadTextFile(
            `devlog-ai-chats-archive-${dateTag}.md`,
            buildAiChatsArchiveMarkdown(targets, now),
            'text/markdown;charset=utf-8',
          )
        : downloadTextFile(
            `devlog-ai-chats-archive-${dateTag}.json`,
            JSON.stringify(buildAiChatsArchivePayload(targets, now), null, 2),
            'application/json;charset=utf-8',
          );
    if (ok) {
      showToast(
        `已导出 ${targets.length} 条 AI 研究会话归档 (.${format})`,
        'success',
      );
    } else {
      showToast('导出失败，请检查浏览器下载权限', 'error');
    }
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
                ({hasActiveFilter ? `${visibleIds.length} / ${sessions.length}` : sessions.length})
              </span>
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
              <Cloud className="w-3 h-3" />
              云端永久同步
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            支持 0ms 标题/摘要瞬时检索、按时间归类批量清理，以及一键导出 .md / .json 研究归档
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {sessions.length > 0 && (
            <>
              <button
                type="button"
                data-testid="ai-chats-export-md"
                onClick={() => handleExportArchive('md')}
                disabled={hasActiveFilter && visibleIds.length === 0}
                title="一键导出我的 AI 研究会话归档 (.md)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200/90 dark:border-sky-500/30 bg-sky-50/70 hover:bg-sky-100/80 dark:bg-sky-500/10 dark:hover:bg-sky-500/20 text-xs font-medium text-sky-700 dark:text-sky-300 disabled:opacity-40 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                导出归档 .md
              </button>
              <button
                type="button"
                data-testid="ai-chats-export-json"
                onClick={() => handleExportArchive('json')}
                disabled={hasActiveFilter && visibleIds.length === 0}
                title="一键导出我的 AI 研究会话归档 (.json)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 transition-colors"
              >
                <FileJson className="w-3.5 h-3.5" />
                .json
              </button>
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

      {/* 0ms 搜索框 + 时间范围筛选条 + 批量操作条 */}
      {sessions.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              data-testid="ai-chats-search-input"
              aria-label="瞬时搜索 AI 对话"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="瞬时搜索会话标题或摘要（支持空格多词）…"
              className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空搜索词"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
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
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {searchQuery.trim()
              ? `未找到包含「${searchQuery.trim()}」的同步对话`
              : '当前时间范围内没有同步对话'}
          </p>
          <button
            type="button"
            onClick={() => {
              setTimeFilter('all');
              setSearchQuery('');
            }}
            className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            重置筛选查看全部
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
                const previewText = getSessionPreviewText(item as SearchableChatSessionItem);
                return (
                  <div
                    key={item.id}
                    data-testid={`ai-chat-item-${item.id}`}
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
                          {previewText && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                              {previewText}
                            </p>
                          )}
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
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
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
