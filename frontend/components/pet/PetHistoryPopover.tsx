import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Cloud, LogIn, Search, Trash2, X } from 'lucide-react';
import { ChatSession, MyChatSessionItem } from '../../api/chat';
import { formatCompactTokens } from '../chat/ChatComposerExtras';
import {
  SessionBatchDeleteBucket,
  groupSessionsByTime,
  parseSessionDate,
} from '../../utils/sessionBuckets';
import { PetTheme } from './petConfig';

export const PetSyncStatusStrip: React.FC<{
  isAuthenticated: boolean;
  onToggleHistory: () => void;
  onClosePanel?: () => void;
}> = ({ isAuthenticated, onToggleHistory, onClosePanel }) => (
  <div className="px-3 py-1.5 border-b border-slate-200/70 dark:border-slate-700/70 bg-slate-50/90 dark:bg-slate-900/80 flex items-center justify-between gap-2 text-[11px] shrink-0">
    {isAuthenticated ? (
      <>
        <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-medium truncate">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
          <Cloud className="w-3 h-3 shrink-0" />
          <span className="truncate">已开启云端双向同步</span>
        </span>
        <button
          type="button"
          onClick={onToggleHistory}
          className="shrink-0 inline-flex items-center gap-1 text-[10.5px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
        >
          <Clock className="w-3 h-3" />
          历史会话
        </button>
      </>
    ) : (
      <>
        <span className="text-slate-500 dark:text-slate-400 truncate">
          临时对话 · 24小时后自动清理（含附件）
        </span>
        <Link
          to="/login"
          onClick={onClosePanel}
          className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[10.5px] font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
        >
          <LogIn className="w-3 h-3" />
          登录同步
        </Link>
      </>
    )}
  </div>
);

export interface PetHistoryPopoverProps {
  isMobileSheet?: boolean;
  isAuthenticated: boolean;
  historyLoading: boolean;
  historyList: MyChatSessionItem[] | null;
  activeSession: ChatSession | null;
  theme: PetTheme;
  onCloseHistory: () => void;
  onClosePanel: () => void;
  onResumeSession: (item: MyChatSessionItem) => void;
  onDeleteItem: (e: React.MouseEvent, item: MyChatSessionItem) => void;
  onBatchDeleteBucket: (bucket: SessionBatchDeleteBucket, countHint?: number) => void;
}

export type SearchableChatSessionItem = MyChatSessionItem & {
  first_message?: string | null;
  preview?: string | null;
};

/**
 * 0ms 本地瞬时关键词过滤历史会话（支持按会话标题与首句/预览多词匹配；空词原样返回以保留完整时间分组）。
 */
export function filterHistorySessions(
  items: ReadonlyArray<SearchableChatSessionItem> | null | undefined,
  keyword: string,
): MyChatSessionItem[] {
  if (!items || items.length === 0) return [];
  const trimmed = (keyword || '').trim().toLowerCase();
  if (!trimmed) return [...items];
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const haystack = [
      item.title || '未命名对话',
      item.first_message || '',
      item.preview || '',
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

export const PetHistoryPopover: React.FC<PetHistoryPopoverProps> = ({
  isMobileSheet = false,
  isAuthenticated,
  historyLoading,
  historyList,
  activeSession,
  theme,
  onCloseHistory,
  onClosePanel,
  onResumeSession,
  onDeleteItem,
  onBatchDeleteBucket,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const trimmedQuery = searchQuery.trim();
  const isFiltering = trimmedQuery.length > 0;
  const filteredHistory = useMemo(
    () => filterHistorySessions(historyList, searchQuery),
    [historyList, searchQuery],
  );
  const groupedHistory = useMemo(
    () => groupSessionsByTime(filteredHistory, 'all'),
    [filteredHistory],
  );

  return (
    <div
      className={
        isMobileSheet
          ? 'px-3 py-2.5 border-b border-slate-200/80 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 max-h-64 overflow-y-auto'
          : `absolute top-[86px] right-3 z-30 w-76 max-h-80 overflow-y-auto rounded-xl ${theme.panelBorder} bg-white/95 dark:bg-slate-900/95 backdrop-blur-md ${theme.panelShadow} p-2`
      }
    >
      <div className="text-xs font-medium text-slate-600 dark:text-slate-300 px-2 py-1 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 mb-1 gap-2">
        <span>跨设备同步会话</span>
        <div className="flex items-center gap-1.5">
          {isAuthenticated && historyList && historyList.length > 0 && (
            <button
              type="button"
              onClick={() => onBatchDeleteBucket('empty_or_untitled')}
              className="text-[10.5px] text-slate-400 hover:text-rose-500 transition-colors"
              title="清理标题为“新对话”或空消息的无用会话"
            >
              清空无用
            </button>
          )}
          <button
            type="button"
            onClick={onCloseHistory}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1"
          >
            ✕
          </button>
        </div>
      </div>

      {!historyLoading && isAuthenticated && historyList && historyList.length > 0 && (
        <div className="px-1.5 pt-1 pb-1.5">
          <div className="relative flex items-center">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              data-testid="pet-history-search-input"
              aria-label="检索历史会话"
              placeholder="检索历史会话标题 / 首句…"
              className="w-full rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 pl-7 pr-6 py-1 text-[11px] text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-sky-400 dark:focus:border-sky-500 transition-colors"
            />
            {isFiltering && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                data-testid="pet-history-search-clear"
                aria-label="清空检索词"
                title="清空检索词"
                className="absolute right-1.5 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {isFiltering && (
            <div className="mt-1 px-0.5 text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
              命中 {filteredHistory.length} / {historyList.length} 条会话
            </div>
          )}
        </div>
      )}

      {historyLoading ? (
        <div className="text-xs text-slate-400 px-2 py-3 animate-pulse">加载中…</div>
      ) : !isAuthenticated ? (
        <div className="px-2 py-3 space-y-2 text-xs text-slate-500 dark:text-slate-400">
          <p>登录后可永久保存并跨设备续聊你的历史对话。</p>
          <Link
            to="/login"
            onClick={() => {
              onCloseHistory();
              onClosePanel();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 px-2.5 py-1 text-[11px] font-medium"
          >
            前往登录
          </Link>
        </div>
      ) : groupedHistory.length === 0 ? (
        isFiltering ? (
          <div
            data-testid="pet-history-search-empty"
            className="text-xs text-slate-400 px-2 py-3 flex items-center justify-between gap-2"
          >
            <span className="truncate">未找到包含「{trimmedQuery}」的会话</span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="shrink-0 text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
            >
              清空
            </button>
          </div>
        ) : (
          <div className="text-xs text-slate-400 px-2 py-3">
            暂无同步历史对话，发一条消息即自动保存
          </div>
        )
      ) : (
        <div className="space-y-2">
          {groupedHistory.map((group) => (
            <div key={group.key} className="space-y-0.5">
              <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] text-slate-400 dark:text-slate-500">
                <span>
                  {group.label} · {group.items.length}
                </span>
                {!isFiltering && (
                  <button
                    type="button"
                    onClick={() => onBatchDeleteBucket(group.key, group.items.length)}
                    className="text-[10px] hover:text-rose-500 transition-colors"
                  >
                    清空本组
                  </button>
                )}
              </div>
              {group.items.map((item) => {
                const active = activeSession?.id === item.id;
                const dt = parseSessionDate(item.updated_at || item.created_at);
                return (
                  <div
                    key={item.id}
                    className={`group flex items-center gap-1 rounded-lg transition-colors ${
                      active
                        ? 'bg-sky-50/90 dark:bg-sky-500/15'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onResumeSession(item)}
                      className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                    >
                      <div className="font-medium truncate">{item.title || '未命名对话'}</div>
                      <div className="text-slate-400 dark:text-slate-500 text-[10px] tabular-nums flex items-center gap-1.5">
                        <span>{item.message_count} 条</span>
                        {item.last_context_tokens ? (
                          <span className="font-mono">
                            · {formatCompactTokens(item.last_context_tokens)}
                          </span>
                        ) : null}
                        <span>
                          ·{' '}
                          {dt
                            ? dt.toLocaleString('zh-CN', {
                                month: 'numeric',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: 'numeric',
                              })
                            : '刚刚'}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => onDeleteItem(e, item)}
                      title="删除对话"
                      className="shrink-0 p-1.5 mr-1 rounded text-slate-400 opacity-70 group-hover:opacity-100 hover:text-rose-500 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
