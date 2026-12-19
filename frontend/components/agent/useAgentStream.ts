import { useCallback, useRef, useState } from 'react';
import {
  AgentSessionScope,
  AgentStreamEvent,
  ChatAttachmentItem,
  ContextUsage,
  sendAgentMessageStream,
} from '../../api/agent';
import { errorText } from '../../utils/errors';
import { AgentTurn } from './agentTypes';
import { applyAgentStreamEvent, extractStreamSideEffects } from './agentStream';

interface UseAgentStreamOptions {
  activeId: string | null;
  scope: AgentSessionScope;
  readOnlyAuditMode: boolean;
  input: string;
  enableThinking: boolean;
  enableWebSearch: boolean;
  hasPendingAttachments: boolean;
  readyAttachmentIds: string[];
  readyAttachmentItems: ChatAttachmentItem[];
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setTurns: React.Dispatch<React.SetStateAction<AgentTurn[]>>;
  setActiveId: React.Dispatch<React.SetStateAction<string | null>>;
  setRuntimeMode: React.Dispatch<React.SetStateAction<'sandbox' | 'fallback' | null>>;
  setContextUsage: React.Dispatch<React.SetStateAction<ContextUsage | null>>;
  clearAttachments: () => void;
  refreshSessions: (targetScope?: AgentSessionScope) => Promise<unknown>;
  scrollToBottom: (smooth?: boolean) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function useAgentStream({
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
}: UseAgentStreamOptions) {
  const [sending, setSending] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const abortStream = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
  }, []);

  const handleSend = useCallback(
    async (promptOverride?: string) => {
      if (readOnlyAuditMode) {
        showToast('社区用户对话仅支持只读审计，不可代发消息', 'info');
        return;
      }
      if (hasPendingAttachments) {
        showToast('附件仍在上传或解析中，请稍候片刻再发送', 'info');
        return;
      }
      const rawContent = (promptOverride ?? input).trim();
      const attachIds = [...readyAttachmentIds];
      const attachSnapshots = [...readyAttachmentItems];
      const content = rawContent || (attachIds.length > 0 ? '请结合我上传的附件进行分析与解答。' : '');
      if (!content || sending) return;

      const sessionId = activeId;
      const key = `tmp-${Date.now()}`;
      const startedAt = Date.now();
      setInput('');
      clearAttachments();
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      setSending(true);
      setTurns((prev) => [
        ...prev,
        {
          key,
          user: content,
          attachments: attachSnapshots.length > 0 ? attachSnapshots : undefined,
          answer: '',
          thinking: '',
          tools: [],
          traces: [],
          webResults: [],
          streaming: true,
          at: startedAt,
        },
      ]);
      requestAnimationFrame(() => scrollToBottom(true));

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await sendAgentMessageStream(
          sessionId,
          content,
          (event: AgentStreamEvent) => {
            const sideEffects = extractStreamSideEffects(event, sessionId);
            setTurns((prev) => applyAgentStreamEvent(prev, key, event, startedAt));
            if (sideEffects.nextSessionId) setActiveId(sideEffects.nextSessionId);
            if (sideEffects.runtimeMode) setRuntimeMode(sideEffects.runtimeMode);
            if (sideEffects.contextUsage) setContextUsage(sideEffects.contextUsage);
            if (sideEffects.isDone) {
              const sid = sideEffects.doneSessionId;
              void refreshSessions(scope).then(() => {
                if (sid) setActiveId(sid);
              });
            }
          },
          controller.signal,
          120000,
          {
            enable_thinking: enableThinking,
            enable_web_search: enableWebSearch,
            attachment_ids: attachIds,
          }
        );
      } catch (error: any) {
        const aborted = controller.signal.aborted;
        setTurns((prev) =>
          prev.map((t) =>
            t.key === key
              ? {
                  ...t,
                  streaming: false,
                  elapsedMs: Date.now() - startedAt,
                  error: aborted ? '已停止生成' : errorText(error, '发送失败'),
                }
              : t
          )
        );
        if (!aborted) showToast(errorText(error, '发送失败'), 'error');
      } finally {
        abortRef.current = null;
        setSending(false);
        setTurns((prev) =>
          prev.map((t) =>
            t.key === key
              ? { ...t, streaming: false, elapsedMs: t.elapsedMs ?? Date.now() - startedAt }
              : t
          )
        );
      }
    },
    [
      activeId,
      clearAttachments,
      enableThinking,
      enableWebSearch,
      hasPendingAttachments,
      input,
      readOnlyAuditMode,
      readyAttachmentIds,
      readyAttachmentItems,
      refreshSessions,
      scope,
      scrollToBottom,
      sending,
      setActiveId,
      setContextUsage,
      setInput,
      setRuntimeMode,
      setTurns,
      showToast,
      textareaRef,
    ]
  );

  return { sending, handleSend, stop, abortStream };
}
