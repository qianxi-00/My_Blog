import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { AgentSession, AgentSessionScope } from '../../api/agent';
import { formatCompactTokens } from '../chat/ChatComposerExtras';
import {
  SESSION_BUCKET_LABELS,
  SESSION_FILTER_OPTIONS,
  SessionBatchDeleteBucket,
  SessionTimeFilter,
  groupSessionsByTime,
} from '../../utils/sessionBuckets';
import { isSessionReadOnly, relTime } from './agentTypes';

interface AgentSessionSidebarProps {
  scope: AgentSessionScope;
  sessions: AgentSession[];
  sessionsLoading: boolean;
  activeId: string | null;
  sidebarOpen: boolean;
  mobileDrawerOpen: boolean;
  batchDeleting: boolean;
  onToggleSidebar: () => void;
  onCloseMobileDrawer: () => void;
  onSwitchScope: (nextScope: AgentSessionScope) => void;
  onStartNew: () => void;
  onRefresh: () => void;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => Promise<void>;
  onBatchDeleteSelected: (ids: string[]) => Promise<boolean>;
  onBatchDeleteBucket: (bucket: SessionBatchDeleteBucket, countHint?: number) => Promise<string[]>;
}

const AgentSessionSidebar: React.FC<AgentSessionSidebarProps> = React.memo(
  ({
    scope,
    sessions,
    sessionsLoading,
    activeId,
    sidebarOpen,
    mobileDrawerOpen,
    batchDeleting,
    onToggleSidebar,
    onCloseMobileDrawer,
    onSwitchScope,
    onStartNew,
    onRefresh,
    onSelectSession,
    onDeleteSession,
    onRenameSession,
    onBatchDeleteSelected,
    onBatchDeleteBucket,
  }) => {
    const [keyword, setKeyword] = useState('');
    const [timeFilter, setTimeFilter] = useState<SessionTimeFilter>('all');
    const [batchMode, setBatchMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renamingText, setRenamingText] = useState('');

    useEffect(() => {
      setKeyword('');
      setTimeFilter('all');
      setBatchMode(false);
      setSelectedIds(new Set());
      setRenamingId(null);
    }, [scope]);

    const filtered = useMemo(() => {
      const kw = keyword.trim().toLowerCase();
      if (!kw) return sessions;
      return sessions.filter(
        (s) =>
          (s.title || '').toLowerCase().includes(kw) ||
          s.id.toLowerCase().includes(kw) ||
          (s.owner_username || s.username || '').toLowerCase().includes(kw) ||
          (s.owner_display_name || s.display_name || '').toLowerCase().includes(kw)
      );
    }, [sessions, keyword]);

    const groups = useMemo(() => groupSessionsByTime(filtered, timeFilter), [filtered, timeFilter]);

    const visibleDeletableIds = useMemo(
      () =>
        groups
          .flatMap((g) => g.items)
          .filter((s) => !isSessionReadOnly(s))
          .map((s) => s.id),
      [groups]
    );

    const allVisibleSelected =
      visibleDeletableIds.length > 0 && visibleDeletableIds.every((id) => selectedIds.has(id));

    const toggleSelectSession = (id: string) => {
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
          visibleDeletableIds.forEach((id) => next.delete(id));
        } else {
          visibleDeletableIds.forEach((id) => next.add(id));
        }
        return next;
      });
    };

    const handleCommitRename = async (id: string) => {
      const title = renamingText.trim();
      setRenamingId(null);
      if (!title) return;
      await onRenameSession(id, title);
    };

    const handleBatchSelected = async () => {
      const ids = Array.from(selectedIds);
      if (ids.length === 0) return;
      const done = await onBatchDeleteSelected(ids);
      if (done) {
        setSelectedIds(new Set());
        setBatchMode(false);
      }
    };

    const handleBatchBucket = async (bucket: SessionBatchDeleteBucket, countHint?: number) => {
      const deletedIds = await onBatchDeleteBucket(bucket, countHint);
      if (deletedIds.length > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          deletedIds.forEach((id) => next.delete(id));
          return next;
        });
      }
    };

    const renderSessionListContent = (isMobile = false) => (
      <>
        <div className="p-3 space-y-2.5 border-b border-slate-200/80 dark:border-slate-800">
          {/* 2 页签切换：我的工作台 / 社区用户对话 */}
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onSwitchScope('mine')}
              className={`flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                scope === 'mine'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <User className="w-3 h-3 shrink-0" />
              <span>我的工作台</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchScope('community')}
              className={`flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                scope === 'community'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Users className="w-3 h-3 shrink-0" />
              <span>社区用户对话</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {scope === 'mine' ? (
              <button
                type="button"
                onClick={onStartNew}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                新建研读对话
              </button>
            ) : (
              <div className="flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">社区同步会话（只读）</span>
              </div>
            )}
            <button
              type="button"
              onClick={onRefresh}
              title="刷新会话列表"
              className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
            </button>
            {isMobile ? (
              <button
                type="button"
                onClick={onCloseMobileDrawer}
                title="关闭"
                className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onToggleSidebar}
                title="收起会话栏"
                className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={scope === 'community' ? '按标题或用户名搜索…' : '搜索历史会话…'}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-colors"
            />
          </div>

          {/* 时间分类筛选条（今天 / 近7天 / 近1月 / 近1年） */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {SESSION_FILTER_OPTIONS.map((opt) => {
              const active = timeFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTimeFilter(opt.key)}
                  className={`shrink-0 px-2 py-1 rounded-md text-[10.5px] font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* 批量管理入口与操作条（仅「我的工作台」，社区只读审计绝不出现删除入口） */}
          {scope === 'mine' && sessions.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBatchMode((prev) => {
                      if (prev) setSelectedIds(new Set());
                      return !prev;
                    });
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                    batchMode
                      ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>{batchMode ? '退出批量' : '批量删除'}</span>
                </button>

                {timeFilter !== 'all' ? (
                  <button
                    type="button"
                    disabled={batchDeleting || visibleDeletableIds.length === 0}
                    onClick={() => void handleBatchBucket(timeFilter, visibleDeletableIds.length)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>清空{SESSION_BUCKET_LABELS[timeFilter]}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => void handleBatchBucket('empty_or_untitled')}
                    title="清理标题为“新对话”或空消息的无用会话"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40 transition-colors"
                  >
                    <span>清理空会话</span>
                  </button>
                )}
              </div>

              {batchMode && (
                <div className="flex items-center justify-between gap-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 px-2 py-1.5">
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>{allVisibleSelected ? '取消全选' : `全选 (${visibleDeletableIds.length})`}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedIds.size === 0 || batchDeleting}
                    onClick={() => void handleBatchSelected()}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium disabled:opacity-40 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>删除 ({selectedIds.size})</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2">
          {groups.length === 0 && (
            <div className="text-center text-xs text-slate-400 dark:text-slate-500 py-10 px-2 space-y-2">
              <p>
                {sessionsLoading
                  ? '正在加载会话…'
                  : keyword || timeFilter !== 'all'
                    ? '当前筛选条件下暂无会话'
                    : scope === 'community'
                      ? '暂无已登录社区用户的同步对话'
                      : '暂无历史研读记录'}
              </p>
              {timeFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setTimeFilter('all')}
                  className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  查看全部时间段
                </button>
              )}
            </div>
          )}
          {groups.map((group) => (
            <div key={group.key} className="mb-3">
              <div className="group/hdr flex items-center justify-between gap-2 px-2 py-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  <span>{group.label}</span>
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">
                    {group.items.length}
                  </span>
                </div>
                {scope === 'mine' && (
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => void handleBatchBucket(group.key, group.items.length)}
                    title={`批量删除「${group.label}」内的全部会话`}
                    className="opacity-70 sm:opacity-0 sm:group-hover/hdr:opacity-100 focus:opacity-100 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-all"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                    <span>清空</span>
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {group.items.map((session) => {
                  const isActive = session.id === activeId;
                  const isFrontendSync = session.source === 'frontend_sync';
                  const isReadOnly = isSessionReadOnly(session);
                  const isChecked = selectedIds.has(session.id);
                  const ownerLabel =
                    session.owner_display_name ||
                    session.owner_username ||
                    session.display_name ||
                    session.username;

                  return (
                    <div
                      key={session.id}
                      className={`group relative rounded-lg transition-colors ${
                        batchMode && isChecked
                          ? 'bg-sky-50/90 dark:bg-sky-500/15 ring-1 ring-sky-400/60'
                          : isActive
                            ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {renamingId === session.id ? (
                        <input
                          autoFocus
                          value={renamingText}
                          onChange={(e) => setRenamingText(e.target.value)}
                          onBlur={() => void handleCommitRename(session.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCommitRename(session.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg border border-sky-500 outline-none"
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (batchMode && !isReadOnly) {
                                toggleSelectSession(session.id);
                              } else {
                                onSelectSession(session.id);
                              }
                            }}
                            className="w-full text-left px-2.5 py-2 flex items-start gap-2"
                          >
                            {batchMode && !isReadOnly && (
                              <span className="mt-0.5 shrink-0 text-slate-400">
                                {isChecked ? (
                                  <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                                ) : (
                                  <Square className="w-3.5 h-3.5" />
                                )}
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 pr-10">
                                <span
                                  className={`text-[12.5px] truncate ${
                                    isActive
                                      ? 'font-medium text-slate-900 dark:text-slate-50'
                                      : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {session.title || '新对话'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                                {isFrontendSync && (
                                  <span className="inline-flex items-center rounded border border-sky-200/80 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-700 dark:text-sky-300">
                                    前台同步
                                  </span>
                                )}
                                {isReadOnly && ownerLabel && (
                                  <span className="inline-flex items-center gap-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600 dark:text-slate-300 max-w-[100px] truncate">
                                    @{ownerLabel}
                                  </span>
                                )}
                                <span>{relTime(session.updated_at || session.created_at)}</span>
                                {session.message_count ? <span>· {session.message_count} 条</span> : null}
                                {session.last_context_tokens && session.last_context_tokens > 0 ? (
                                  <span className="font-mono">
                                    · {formatCompactTokens(session.last_context_tokens)}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </button>
                          {!isReadOnly && !batchMode && (
                            <div className="absolute right-1.5 top-1.5 hidden group-hover:flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingId(session.id);
                                  setRenamingText(session.title || '');
                                }}
                                title="重命名"
                                className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteSession(session.id)}
                                title="删除"
                                className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </>
    );

    return (
      <>
        {/* 桌面端会话侧栏 */}
        <aside
          className={`hidden md:flex ${
            sidebarOpen ? 'w-68 lg:w-72' : 'w-14'
          } shrink-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex-col transition-all duration-200 overflow-hidden`}
        >
          {sidebarOpen ? (
            renderSessionListContent(false)
          ) : (
            <div className="p-2 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onToggleSidebar}
                title="展开会话栏"
                className="w-9 h-9 flex items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onStartNew}
                title="新建研读对话"
                className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          )}
        </aside>

        {/* 移动端会话抽屉（Portal 到 document.body） */}
        {mobileDrawerOpen &&
          createPortal(
            <div className="fixed inset-0 z-[70] flex md:hidden">
              <div
                className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm"
                onClick={onCloseMobileDrawer}
              />
              <div className="relative z-10 w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
                {renderSessionListContent(true)}
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }
);

AgentSessionSidebar.displayName = 'AgentSessionSidebar';
export default AgentSessionSidebar;
