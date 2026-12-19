import React from 'react';
import { Link } from 'react-router-dom';
import { Clock, Cloud, LogIn, Trash2 } from 'lucide-react';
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
  const groupedHistory = groupSessionsByTime(historyList || [], 'all');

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
        <div className="text-xs text-slate-400 px-2 py-3">
          暂无同步历史对话，发一条消息即自动保存
        </div>
      ) : (
        <div className="space-y-2">
          {groupedHistory.map((group) => (
            <div key={group.key} className="space-y-0.5">
              <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] text-slate-400 dark:text-slate-500">
                <span>
                  {group.label} · {group.items.length}
                </span>
                <button
                  type="button"
                  onClick={() => onBatchDeleteBucket(group.key, group.items.length)}
                  className="text-[10px] hover:text-rose-500 transition-colors"
                >
                  清空本组
                </button>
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
