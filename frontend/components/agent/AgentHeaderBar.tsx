import React from 'react';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  History,
  Layers,
  Lock,
  Network,
  Trash2,
} from 'lucide-react';
import { AgentSession } from '../../api/agent';
import { formatCompactTokens } from '../chat/ChatComposerExtras';

interface AgentHeaderBarProps {
  activeSession: AgentSession | null;
  turnsCount: number;
  readOnlyAuditMode: boolean;
  allCollapsed: boolean;
  docTotal: number | null;
  passageTotal: number | null;
  runtimeMode: 'sandbox' | 'fallback' | null;
  onOpenMobileDrawer: () => void;
  onToggleAllCollapse: () => void;
  onDeleteActiveSession: (id: string) => void;
}

const AgentHeaderBar: React.FC<AgentHeaderBarProps> = React.memo(
  ({
    activeSession,
    turnsCount,
    readOnlyAuditMode,
    allCollapsed,
    docTotal,
    passageTotal,
    runtimeMode,
    onOpenMobileDrawer,
    onToggleAllCollapse,
    onDeleteActiveSession,
  }) => {
    const activeOwnerName =
      activeSession?.owner_display_name ||
      activeSession?.owner_username ||
      activeSession?.display_name ||
      activeSession?.username;

    return (
      <header className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shrink-0 space-y-2">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileDrawer}
            className="md:hidden shrink-0 p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="历史会话"
          >
            <History className="w-4 h-4" />
          </button>

          <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shrink-0">
            <Network className="w-4 h-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate max-w-full">
                {activeSession?.title || (turnsCount ? '只读知识研读' : 'Agentic-SAG2 只读知识工作台')}
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25 shrink-0 whitespace-nowrap">
                <Lock className="w-2.5 h-2.5" />
                只读隔离
              </span>
              {activeSession?.source === 'frontend_sync' && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25 shrink-0 whitespace-nowrap">
                  前台同步
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-[11.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              Claude Code SDK · 只读沙箱已隔离 · SAG2 零向量超图引擎 · 500K 上下文
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {turnsCount > 0 && (
              <button
                type="button"
                onClick={onToggleAllCollapse}
                title={allCollapsed ? '展开全部链路与消息' : '收起全部链路与长消息'}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors"
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span className="hidden sm:inline">全部展开</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span className="hidden sm:inline">全部收起</span>
                  </>
                )}
              </button>
            )}

            {(docTotal !== null || passageTotal !== null) && (
              <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                {docTotal !== null && <span>{docTotal.toLocaleString()} 篇语料</span>}
                {docTotal !== null && passageTotal !== null && (
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                )}
                {passageTotal !== null && <span>{passageTotal.toLocaleString()} 证据块</span>}
              </span>
            )}

            {runtimeMode && (
              <span
                className={`hidden sm:inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-medium ${
                  runtimeMode === 'sandbox'
                    ? 'border-emerald-200/80 bg-emerald-50/70 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'
                    : 'border-amber-200/80 bg-amber-50/70 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    runtimeMode === 'sandbox' ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {runtimeMode === 'sandbox' ? '沙箱容器在线' : '进程内只读模式'}
              </span>
            )}

            {activeSession && !readOnlyAuditMode && (
              <button
                type="button"
                onClick={() => onDeleteActiveSession(activeSession.id)}
                title="删除当前会话"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* 社区用户只读审计横幅 */}
        {readOnlyAuditMode && activeSession && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/90 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <Eye className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="font-semibold">只读审计模式 · 不可代发消息</span>
              {activeOwnerName && (
                <span className="text-amber-700/90 dark:text-amber-300/90 truncate">
                  （所属用户：@{activeOwnerName}）
                </span>
              )}
            </div>
            {activeSession.last_context_tokens ? (
              <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                上下文 {formatCompactTokens(activeSession.last_context_tokens)} / 500K
              </span>
            ) : null}
          </div>
        )}
      </header>
    );
  }
);

AgentHeaderBar.displayName = 'AgentHeaderBar';
export default AgentHeaderBar;
