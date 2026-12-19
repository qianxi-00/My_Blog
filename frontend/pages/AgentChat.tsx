/**
 * 管理后台 Agentic-SAG2 只读深度知识工作台（主容器）
 *
 * 100% 保留：
 * - 物理只读沙箱 SSE 流式协议（ready/thinking/reasoning/text/tool_start/tool_result/sag2_trace/web_results/context_usage/error/done）
 * - `?prefill=` 自动回填、聚焦增高及 URL query 清理
 * - 500K 上下文仪表盘、多模态 OCR/ASR、会话时间分组与批量删除、双页签社区只读审计
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmDialog';
import { errorText } from '../utils/errors';
import { ContextUsage, getAgentSag2Status } from '../api/agent';
import { useChatAttachments } from '../components/chat/ChatComposerExtras';
import { AgentTurn } from '../components/agent/agentTypes';
import { useAgentSessions } from '../components/agent/useAgentSessions';
import { useAgentStream } from '../components/agent/useAgentStream';
import AgentSessionSidebar from '../components/agent/AgentSessionSidebar';
import AgentHeaderBar from '../components/agent/AgentHeaderBar';
import AgentMessageList from '../components/agent/AgentMessageList';
import AgentComposer from '../components/agent/AgentComposer';

const autoGrowTextarea = (el: HTMLTextAreaElement | null) => {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
};

const AgentChat: React.FC = () => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const location = useLocation();
  const initialPrefillRef = useRef(
    Boolean(new URLSearchParams(window.location.search).get('prefill')?.trim())
  );

  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [input, setInput] = useState('');
  const [enableThinking, setEnableThinking] = useState(false);
  const [enableWebSearch, setEnableWebSearch] = useState(false);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);

  const [allCollapsed, setAllCollapsed] = useState(false);
  const [collapseVersion, setCollapseVersion] = useState(0);
  const [chainForceExpanded, setChainForceExpanded] = useState<boolean | null>(null);
  const [msgForceCollapsed, setMsgForceCollapsed] = useState<boolean | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(
    () => localStorage.getItem('agentchat-sidebar') === 'open'
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const startNewRef = useRef<() => void>(() => {});
  const abortStreamRef = useRef<() => void>(() => {});

  const scrollToBottom = useCallback((smooth = true) => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 260;
    if (!smooth || nearBottom) {
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, []);

  const handleSessionLoaded = useCallback(
    (payload: {
      turns: AgentTurn[];
      contextUsage: ContextUsage | null;
      enableThinking?: boolean;
      enableWebSearch?: boolean;
    }) => {
      setTurns(payload.turns);
      setContextUsage(payload.contextUsage);
      setAllCollapsed(false);
      setChainForceExpanded(null);
      setMsgForceCollapsed(null);
      if (typeof payload.enableThinking === 'boolean') setEnableThinking(payload.enableThinking);
      if (typeof payload.enableWebSearch === 'boolean') setEnableWebSearch(payload.enableWebSearch);
      requestAnimationFrame(() => scrollToBottom(false));
    },
    [scrollToBottom]
  );

  const {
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
  } = useAgentSessions({
    confirm,
    showToast,
    onSessionLoaded: handleSessionLoaded,
    onStartNew: () => startNewRef.current(),
    onAbortStream: () => abortStreamRef.current(),
    onCloseMobileDrawer: () => setMobileDrawerOpen(false),
  });

  const {
    attachments,
    isDraggingOver,
    addFiles,
    removeAttachment,
    clearAttachments,
    handlePaste,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    readyAttachmentIds,
    readyAttachmentItems,
    hasPendingAttachments,
    pendingAttachmentTokens,
  } = useChatAttachments({
    sessionId: activeId,
    scope: 'agent',
    onToast: showToast,
  });

  const { sending, handleSend, stop, abortStream } = useAgentStream({
    activeId,
    scope,
    readOnlyAuditMode,
    input,
    enableThinking,
    enableWebSearch,
    hasPendingAttachments,
    readyAttachmentIds,
    readyAttachmentItems,
    textareaRef,
    setInput,
    setTurns,
    setActiveId,
    setRuntimeMode,
    setContextUsage,
    clearAttachments,
    refreshSessions,
    scrollToBottom,
    showToast,
  });

  abortStreamRef.current = abortStream;

  useEffect(() => {
    const prev = document.title;
    document.title = 'Agentic-SAG2 只读知识工作台 · DevLog';
    return () => {
      document.title = prev;
    };
  }, []);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileDrawerOpen]);

  useEffect(() => {
    scrollToBottom(true);
  }, [turns, scrollToBottom]);

  useEffect(() => {
    (async () => {
      try {
        const [data, status] = await Promise.all([refreshSessions('mine'), getAgentSag2Status()]);
        if (status) {
          setSag2Status(status);
          if (status.mode === 'sandbox' || status.mode === 'fallback') {
            setRuntimeMode(status.mode);
          } else if (status.sandbox_healthy === true) {
            setRuntimeMode('sandbox');
          }
        }
        if (data.length > 0 && !initialPrefillRef.current) {
          await loadSession(data[0].id, 'mine');
        }
      } catch (error) {
        showToast(errorText(error, '加载会话列表失败'), 'error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 读取 URL ?prefill=...（如从 Prompt 详情页「送入后台只读工作台」跳转过来）
  useEffect(() => {
    const rawSearch = location.search || window.location.search;
    if (!rawSearch) return;
    const params = new URLSearchParams(rawSearch);
    const prefill = params.get('prefill');
    if (!prefill || !prefill.trim()) return;

    if (scope !== 'mine') {
      setScope('mine');
      void refreshSessions('mine');
    }
    if (turns.length === 0 || scope === 'community' || activeId === null) {
      setActiveId(null);
      setActiveSessionDetail(null);
      setTurns([]);
      setContextUsage(null);
      setAllCollapsed(false);
      setChainForceExpanded(null);
      setMsgForceCollapsed(null);
    }

    setInput(prefill);
    setMobileDrawerOpen(false);
    showToast('已带入预填 Prompt，可直接发送或补充问题', 'info');

    params.delete('prefill');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    try {
      window.history.replaceState(window.history.state, '', nextUrl);
    } catch {
      // ignore history API restriction
    }

    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        autoGrowTextarea(textareaRef.current);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const startNew = useCallback(() => {
    abortStream();
    if (scope === 'community') {
      setScope('mine');
      void refreshSessions('mine');
    }
    setActiveId(null);
    setActiveSessionDetail(null);
    setTurns([]);
    setInput('');
    setContextUsage(null);
    setEnableThinking(false);
    setEnableWebSearch(false);
    setAllCollapsed(false);
    setChainForceExpanded(null);
    setMsgForceCollapsed(null);
    clearAttachments();
    setMobileDrawerOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [abortStream, clearAttachments, refreshSessions, scope, setActiveId, setActiveSessionDetail, setScope]);

  startNewRef.current = startNew;

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((v) => {
      localStorage.setItem('agentchat-sidebar', v ? 'collapsed' : 'open');
      return !v;
    });
  }, []);

  const handleToggleAllCollapse = useCallback(() => {
    setAllCollapsed((prev) => {
      const nextCollapsed = !prev;
      setChainForceExpanded(!nextCollapsed);
      setMsgForceCollapsed(nextCollapsed);
      setCollapseVersion((v) => v + 1);
      return nextCollapsed;
    });
  }, []);

  const handleSelectTemplate = useCallback((prompt: string) => {
    setInput(prompt);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      autoGrowTextarea(textareaRef.current);
    });
  }, []);

  const handleVoiceTranscript = useCallback((text: string) => {
    setInput((prev) => {
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          autoGrowTextarea(textareaRef.current);
        }
      });
      return next;
    });
  }, []);

  const handleCopy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(`${label}已复制`, 'success');
      } catch {
        showToast('复制失败，请手动选中', 'error');
      }
    },
    [showToast]
  );

  const docTotal = useMemo(() => {
    if (!sag2Status) return null;
    if (typeof sag2Status.total_documents === 'number') return sag2Status.total_documents;
    if (sag2Status.doc_counts) {
      return Object.values(sag2Status.doc_counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
    }
    return null;
  }, [sag2Status]);

  const passageTotal = sag2Status?.passage_count ?? sag2Status?.total_passages ?? null;

  return (
    <div className="h-[calc(100dvh-76px)] sm:h-[calc(100vh-80px)] w-full max-w-full min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex">
      <AgentSessionSidebar
        scope={scope}
        sessions={sessions}
        sessionsLoading={sessionsLoading}
        activeId={activeId}
        sidebarOpen={sidebarOpen}
        mobileDrawerOpen={mobileDrawerOpen}
        batchDeleting={batchDeleting}
        onToggleSidebar={toggleSidebar}
        onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
        onSwitchScope={(s) => void handleSwitchScope(s)}
        onStartNew={startNew}
        onRefresh={() => void refreshSessions(scope)}
        onSelectSession={(id) => void loadSession(id, scope)}
        onDeleteSession={(id) => void handleDelete(id)}
        onRenameSession={handleRenameSession}
        onBatchDeleteSelected={handleBatchDeleteSelected}
        onBatchDeleteBucket={handleBatchDeleteBucket}
      />

      <main className="flex-1 flex flex-col min-w-0 max-w-full bg-slate-50/50 dark:bg-slate-950">
        <AgentHeaderBar
          activeSession={activeSession}
          turnsCount={turns.length}
          readOnlyAuditMode={readOnlyAuditMode}
          allCollapsed={allCollapsed}
          docTotal={docTotal}
          passageTotal={passageTotal}
          runtimeMode={runtimeMode}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onToggleAllCollapse={handleToggleAllCollapse}
          onDeleteActiveSession={(id) => void handleDelete(id)}
        />

        <AgentMessageList
          listRef={listRef}
          turns={turns}
          readOnlyAuditMode={readOnlyAuditMode}
          enableWebSearch={enableWebSearch}
          enableThinking={enableThinking}
          chainForceExpanded={chainForceExpanded}
          msgForceCollapsed={msgForceCollapsed}
          collapseVersion={collapseVersion}
          onSelectTemplate={handleSelectTemplate}
          onCopy={(text, label) => void handleCopy(text, label)}
        />

        <AgentComposer
          readOnlyAuditMode={readOnlyAuditMode}
          input={input}
          sending={sending}
          enableThinking={enableThinking}
          enableWebSearch={enableWebSearch}
          attachments={attachments}
          readyAttachmentCount={readyAttachmentIds.length}
          hasPendingAttachments={hasPendingAttachments}
          pendingAttachmentTokens={pendingAttachmentTokens}
          isDraggingOver={isDraggingOver}
          contextUsage={contextUsage}
          textareaRef={textareaRef}
          onInputChange={(val, el) => {
            setInput(val);
            autoGrowTextarea(el);
          }}
          onSelectTemplate={handleSelectTemplate}
          onToggleThinking={() => setEnableThinking((v) => !v)}
          onToggleWebSearch={() => setEnableWebSearch((v) => !v)}
          onAddFiles={addFiles}
          onRemoveAttachment={removeAttachment}
          onVoiceTranscript={handleVoiceTranscript}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void handleSend();
            }
          }}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onSend={() => void handleSend()}
          onStop={stop}
          onToast={showToast}
        />
      </main>

      {confirmDialog}
    </div>
  );
};

export default AgentChat;
