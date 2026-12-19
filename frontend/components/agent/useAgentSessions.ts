import { useCallback, useMemo, useState } from 'react';
import {
  AgentSag2Status,
  AgentSession,
  AgentSessionScope,
  ContextUsage,
  batchDeleteAgentSessions,
  deleteAgentSession,
  getAgentSession,
  getAgentSessions,
  renameAgentSession,
} from '../../api/agent';
import { errorText } from '../../utils/errors';
import {
  SESSION_BUCKET_LABELS,
  SessionBatchDeleteBucket,
  getLocalTzOffsetMinutes,
} from '../../utils/sessionBuckets';
import { AgentTurn, buildTurnsFromMessages, isSessionReadOnly } from './agentTypes';

interface ConfirmFn {
  (opts: {
    title: string;
    message: string;
    confirmText?: string;
    danger?: boolean;
  }): Promise<boolean>;
}

interface UseAgentSessionsOptions {
  confirm: ConfirmFn;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onSessionLoaded: (payload: {
    turns: AgentTurn[];
    contextUsage: ContextUsage | null;
    enableThinking?: boolean;
    enableWebSearch?: boolean;
  }) => void;
  onStartNew: () => void;
  onAbortStream: () => void;
  onCloseMobileDrawer: () => void;
}

export function useAgentSessions({
  confirm,
  showToast,
  onSessionLoaded,
  onStartNew,
  onAbortStream,
  onCloseMobileDrawer,
}: UseAgentSessionsOptions) {
  const [scope, setScope] = useState<AgentSessionScope>('mine');
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeSessionDetail, setActiveSessionDetail] = useState<AgentSession | null>(null);
  const [sag2Status, setSag2Status] = useState<AgentSag2Status | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<'sandbox' | 'fallback' | null>(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) || activeSessionDetail,
    [sessions, activeId, activeSessionDetail]
  );

  const readOnlyAuditMode = useMemo(
    () => scope === 'community' || isSessionReadOnly(activeSession),
    [scope, activeSession]
  );

  const refreshSessions = useCallback(
    async (targetScope: AgentSessionScope = scope) => {
      setSessionsLoading(true);
      try {
        const data = await getAgentSessions({ scope: targetScope });
        const normalized = Array.isArray(data) ? data : [];
        setSessions(normalized);
        return normalized;
      } finally {
        setSessionsLoading(false);
      }
    },
    [scope]
  );

  const loadSession = useCallback(
    async (id: string, targetScope: AgentSessionScope = scope) => {
      try {
        const detail = await getAgentSession(id, targetScope);
        setActiveId(detail.id);
        setActiveSessionDetail(detail);
        const { turns: restoredTurns, latestUsage } = buildTurnsFromMessages(detail.messages || []);
        const nextUsage: ContextUsage | null = latestUsage
          ? latestUsage
          : detail.last_context_tokens && detail.last_context_tokens > 0
            ? {
                prompt_tokens: detail.last_context_tokens,
                completion_tokens: 0,
                total_tokens: detail.last_context_tokens,
                max_context_tokens: 500_000,
                usage_ratio: Math.min(1, detail.last_context_tokens / 500_000),
                estimated: true,
              }
            : null;
        onSessionLoaded({
          turns: restoredTurns,
          contextUsage: nextUsage,
          enableThinking: typeof detail.enable_thinking === 'boolean' ? detail.enable_thinking : undefined,
          enableWebSearch:
            typeof detail.enable_web_search === 'boolean' ? detail.enable_web_search : undefined,
        });
        onCloseMobileDrawer();
      } catch (error) {
        showToast(errorText(error, '加载会话失败'), 'error');
      }
    },
    [onCloseMobileDrawer, onSessionLoaded, scope, showToast]
  );

  const handleSwitchScope = useCallback(
    async (nextScope: AgentSessionScope) => {
      if (nextScope === scope) return;
      onAbortStream();
      setScope(nextScope);
      setActiveId(null);
      setActiveSessionDetail(null);
      onSessionLoaded({ turns: [], contextUsage: null });
      try {
        const data = await refreshSessions(nextScope);
        if (data.length > 0) await loadSession(data[0].id, nextScope);
      } catch (error) {
        showToast(errorText(error, '切换会话列表失败'), 'error');
      }
    },
    [loadSession, onAbortStream, onSessionLoaded, refreshSessions, scope, showToast]
  );

  const handleDelete = useCallback(
    async (id: string) => {
      const target = sessions.find((s) => s.id === id);
      if (isSessionReadOnly(target)) {
        showToast('社区用户对话为只读审计记录，不可删除', 'info');
        return;
      }
      const ok = await confirm({
        title: '删除对话记录',
        message:
          target?.source === 'frontend_sync'
            ? '该会话与前台小魄罗双向同步，删除后两边将同时移除。确定删除吗？'
            : '确定删除该只读研读会话记录吗？删除后无法恢复。',
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await deleteAgentSession(id);
        const data = await refreshSessions(scope);
        showToast('会话已删除', 'success');
        if (activeId === id) {
          if (data.length > 0) await loadSession(data[0].id, scope);
          else onStartNew();
        }
      } catch (error) {
        showToast(errorText(error, '删除失败'), 'error');
      }
    },
    [activeId, confirm, loadSession, onStartNew, refreshSessions, scope, sessions, showToast]
  );

  const handleBatchDeleteSelected = useCallback(
    async (ids: string[]): Promise<boolean> => {
      if (scope === 'community' || ids.length === 0) return false;
      const ok = await confirm({
        title: '批量删除会话',
        message: `确定删除已勾选的 ${ids.length} 条会话吗？包含前台双向同步会话的将同时从两端移除，删除后无法恢复。`,
        confirmText: `删除 ${ids.length} 条`,
        danger: true,
      });
      if (!ok) return false;
      setBatchDeleting(true);
      try {
        const res = await batchDeleteAgentSessions({
          session_ids: ids,
          tz_offset_minutes: getLocalTzOffsetMinutes(),
        });
        const deletedSet = new Set(res.deleted_ids);
        const data = await refreshSessions(scope);
        showToast(res.message || `已批量删除 ${res.deleted_count} 条会话`, 'success');
        if (activeId && deletedSet.has(activeId)) {
          if (data.length > 0) await loadSession(data[0].id, scope);
          else onStartNew();
        }
        return true;
      } catch (error) {
        showToast(errorText(error, '批量删除失败'), 'error');
        return false;
      } finally {
        setBatchDeleting(false);
      }
    },
    [activeId, confirm, loadSession, onStartNew, refreshSessions, scope, showToast]
  );

  const handleBatchDeleteBucket = useCallback(
    async (bucket: SessionBatchDeleteBucket, countHint?: number): Promise<string[]> => {
      if (scope === 'community') return [];
      const label = SESSION_BUCKET_LABELS[bucket];
      const ok = await confirm({
        title: `批量清理「${label}」`,
        message:
          countHint !== undefined
            ? `确定批量删除「${label}」中的 ${countHint} 条会话吗？（不会触碰社区用户只读会话，删除后无法恢复）`
            : `确定批量清理「${label}」中的全部会话吗？（不会触碰社区用户只读会话，删除后无法恢复）`,
        confirmText: '确认清理',
        danger: true,
      });
      if (!ok) return [];
      setBatchDeleting(true);
      try {
        const res = await batchDeleteAgentSessions({
          bucket,
          tz_offset_minutes: getLocalTzOffsetMinutes(),
        });
        const deletedSet = new Set(res.deleted_ids);
        const data = await refreshSessions(scope);
        showToast(res.message || `已清理 ${res.deleted_count} 条会话`, 'success');
        if (activeId && deletedSet.has(activeId)) {
          if (data.length > 0) await loadSession(data[0].id, scope);
          else onStartNew();
        }
        return res.deleted_ids;
      } catch (error) {
        showToast(errorText(error, '批量清理失败'), 'error');
        return [];
      } finally {
        setBatchDeleting(false);
      }
    },
    [activeId, confirm, loadSession, onStartNew, refreshSessions, scope, showToast]
  );

  const handleRenameSession = useCallback(
    async (id: string, title: string) => {
      try {
        const updated = await renameAgentSession(id, title);
        setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...updated } : s)));
        if (activeSessionDetail?.id === id) {
          setActiveSessionDetail((prev) => (prev ? { ...prev, ...updated } : prev));
        }
      } catch (error) {
        showToast(errorText(error, '重命名失败'), 'error');
      }
    },
    [activeSessionDetail?.id, showToast]
  );

  return {
    scope,
    setScope,
    sessions,
    sessionsLoading,
    batchDeleting,
    activeId,
    setActiveId,
    setActiveSessionDetail,
    activeSession,
    readOnlyAuditMode,
    sag2Status,
    setSag2Status,
    runtimeMode,
    setRuntimeMode,
    refreshSessions,
    loadSession,
    handleSwitchScope,
    handleDelete,
    handleBatchDeleteSelected,
    handleBatchDeleteBucket,
    handleRenameSession,
  };
}
