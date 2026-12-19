import React, { useRef, useState } from 'react';
import {
  ChatSession,
  ContextUsage,
  createChatSession,
  getChatHistory,
  streamAgenticChat,
} from '../../api/chat';
import { ReasoningToolStep } from '../chat/ChatReasoningChain';
import { useChatAttachments } from '../chat/ChatComposerExtras';
import { PetChatMessage, STORAGE_KEYS } from './petConfig';
import { hydrateHistoryMessages, mergePetWebResults } from './petHistory';

interface UsePetChatStreamOptions {
  isAuthenticated: boolean;
  variantLabel: string;
  session: ChatSession | null;
  setSession: React.Dispatch<React.SetStateAction<ChatSession | null>>;
  setMessages: React.Dispatch<React.SetStateAction<PetChatMessage[]>>;
  enableThinking: boolean;
  setEnableThinking: React.Dispatch<React.SetStateAction<boolean>>;
  enableWebSearch: boolean;
  setEnableWebSearch: React.Dispatch<React.SetStateAction<boolean>>;
  setContextUsage: React.Dispatch<React.SetStateAction<ContextUsage | null>>;
  resetCollapseState: () => void;
  refreshHistoryList: () => Promise<void>;
  confirm: (opts: {
    title: string;
    message: string;
    confirmText?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  showToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  recordDebug: (reason: string) => void;
}

export function usePetChatStream({
  isAuthenticated,
  variantLabel,
  session,
  setSession,
  setMessages,
  enableThinking,
  setEnableThinking,
  enableWebSearch,
  setEnableWebSearch,
  setContextUsage,
  resetCollapseState,
  refreshHistoryList,
  confirm,
  showToast,
  recordDebug,
}: UsePetChatStreamOptions) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const petInputRef = useRef<HTMLTextAreaElement | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  const attachmentState = useChatAttachments({
    sessionId: session?.id,
    scope: 'chat',
    onToast: showToast,
  });

  const initSession = async () => {
    try {
      const storedSessionId = localStorage.getItem(STORAGE_KEYS.chatSession);
      if (storedSessionId) {
        const history = await getChatHistory(storedSessionId);
        setSession(history);
        const { messages: restored, latestUsage } = hydrateHistoryMessages(history);
        if (restored.length > 0) setMessages(restored);
        if (latestUsage) setContextUsage(latestUsage);
        if (typeof history.enable_thinking === 'boolean') setEnableThinking(history.enable_thinking);
        if (typeof history.enable_web_search === 'boolean') setEnableWebSearch(history.enable_web_search);
      }
    } catch {
      localStorage.removeItem(STORAGE_KEYS.chatSession);
    }
  };

  const handleStopStream = () => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setLoading(false);
  };

  const handleVoiceTranscript = (text: string) => {
    setInput((prev) => {
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      requestAnimationFrame(() => {
        if (petInputRef.current) {
          petInputRef.current.focus();
          petInputRef.current.style.height = 'auto';
          petInputRef.current.style.height = `${Math.min(petInputRef.current.scrollHeight, 112)}px`;
        }
      });
      return next;
    });
  };

  const handleSend = async (textOverride?: string) => {
    if (loading) return;
    if (!textOverride && attachmentState.hasPendingAttachments) {
      showToast('附件仍在解析中，请稍候片刻再发送', 'info');
      return;
    }

    const rawText = (textOverride ?? input).trim();
    const attachIds = textOverride ? [] : [...attachmentState.readyAttachmentIds];
    const attachSnapshots = textOverride ? [] : [...attachmentState.readyAttachmentItems];
    const contentToSend =
      rawText || (attachIds.length > 0 ? '请结合我上传的附件进行分析与解答。' : '');
    if (!contentToSend) return;

    const userMessage: PetChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: contentToSend,
      attachments: attachSnapshots.length > 0 ? attachSnapshots : undefined,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    if (!textOverride) {
      setInput('');
      attachmentState.clearAttachments();
    }
    setLoading(true);

    const startedAt = Date.now();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    try {
      let currentSession = session;
      if (!currentSession) {
        currentSession = await createChatSession(`与${variantLabel}的对话`);
        setSession(currentSession);
        localStorage.setItem(STORAGE_KEYS.chatSession, currentSession.id);
      }

      const aiMessageId = (Date.now() + 1).toString();
      setMessages((prev) => [
        ...prev,
        {
          id: aiMessageId,
          role: 'assistant',
          content: '',
          thinking: '',
          toolSteps: [],
          sag2Traces: [],
          webResults: [],
          streaming: true,
          timestamp: new Date(),
        },
      ]);

      const patchAi = (patch: Partial<PetChatMessage>) => {
        setMessages((prev) =>
          prev.map((msg) => (msg.id === aiMessageId ? { ...msg, ...patch } : msg)),
        );
      };

      let fullContent = '';
      let stepCounter = 0;

      await streamAgenticChat(
        currentSession.id,
        contentToSend,
        (event) => {
          switch (event.type) {
            case 'ready': {
              setSession((prev) =>
                prev
                  ? {
                      ...prev,
                      id: event.session_id || prev.id,
                      is_ephemeral: event.is_ephemeral ?? prev.is_ephemeral,
                      expires_at: event.expires_at ?? prev.expires_at,
                      synced_to_admin: event.synced ?? prev.synced_to_admin,
                    }
                  : prev,
              );
              break;
            }
            case 'reasoning': {
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === aiMessageId
                    ? { ...msg, thinking: (msg.thinking || '') + (event.content || '') }
                    : msg,
                ),
              );
              break;
            }
            case 'tool_start': {
              stepCounter += 1;
              const rawName = String(event.name || 'tool').replace(/^mcp__sag2__/, '');
              const step: ReasoningToolStep = {
                id: event.tool_call_id || `tool-${stepCounter}-${Date.now()}`,
                name: rawName,
                arguments: event.input,
                status: 'running',
                kind:
                  event.kind ||
                  (rawName.includes('web_')
                    ? 'web'
                    : rawName.startsWith('sag2_')
                      ? 'sag2'
                      : 'tool'),
              };
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === aiMessageId
                    ? { ...msg, toolSteps: [...(msg.toolSteps || []), step] }
                    : msg,
                ),
              );
              break;
            }
            case 'tool_result': {
              const rawName = String(event.name || 'tool').replace(/^mcp__sag2__/, '');
              setMessages((prev) =>
                prev.map((msg) => {
                  if (msg.id !== aiMessageId) return msg;
                  const steps = msg.toolSteps || [];
                  const targetIdx = event.tool_call_id
                    ? steps.findIndex((s) => s.id === event.tool_call_id)
                    : (() => {
                        const rev = [...steps]
                          .reverse()
                          .findIndex((s) => s.name === rawName && s.status === 'running');
                        return rev === -1 ? -1 : steps.length - 1 - rev;
                      })();
                  const nextSteps =
                    targetIdx === -1
                      ? steps
                      : steps.map((s, idx) =>
                          idx === targetIdx
                            ? {
                                ...s,
                                status: event.ok ? ('ok' as const) : ('error' as const),
                                ok: event.ok,
                                summary: event.summary,
                                result: event.result,
                                sag2_trace: event.sag2_trace || s.sag2_trace,
                                web_results: event.web_results || s.web_results,
                              }
                            : s,
                        );
                  return { ...msg, toolSteps: nextSteps };
                }),
              );
              break;
            }
            case 'sag2_trace': {
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === aiMessageId
                    ? { ...msg, sag2Traces: [...(msg.sag2Traces || []), event.trace] }
                    : msg,
                ),
              );
              break;
            }
            case 'web_results': {
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === aiMessageId
                    ? { ...msg, webResults: mergePetWebResults(msg.webResults || [], event.results) }
                    : msg,
                ),
              );
              break;
            }
            case 'context_usage': {
              setContextUsage(event.usage);
              break;
            }
            case 'text': {
              fullContent += event.content;
              patchAi({ content: fullContent });
              break;
            }
            case 'evidence_warning': {
              patchAi({ evidenceWarning: event.message });
              break;
            }
            case 'error': {
              fullContent = fullContent || event.message;
              patchAi({ content: fullContent, streaming: false });
              break;
            }
            case 'done': {
              if (event.context_usage) setContextUsage(event.context_usage);
              setMessages((prev) =>
                prev.map((msg) => {
                  if (msg.id !== aiMessageId) return msg;
                  const traces =
                    msg.sag2Traces && msg.sag2Traces.length > 0
                      ? msg.sag2Traces
                      : event.sag2_traces || [];
                  return {
                    ...msg,
                    sag2Traces: traces,
                    streaming: false,
                    elapsedMs: Date.now() - startedAt,
                  };
                }),
              );
              if (isAuthenticated) void refreshHistoryList();
              break;
            }
          }
        },
        {
          enable_thinking: enableThinking,
          enable_web_search: enableWebSearch,
          attachment_ids: attachIds,
          signal: controller.signal,
        },
      );
      recordDebug('chat:stream_done');
    } catch (error: unknown) {
      const aborted = controller.signal.aborted;
      const errMsg = error instanceof Error ? error.message : '';
      const errorMessage = aborted
        ? '已停止生成'
        : errMsg || '抱歉，我遇到了一些问题。请确保后端服务正常运行。';
      setMessages((prev) => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg && lastMsg.role === 'assistant') {
          return prev.map((msg) =>
            msg.id === lastMsg.id
              ? {
                  ...msg,
                  content: msg.content || errorMessage,
                  streaming: false,
                  elapsedMs: Date.now() - startedAt,
                }
              : msg,
          );
        }
        return [
          ...prev,
          {
            id: (Date.now() + 2).toString(),
            role: 'assistant',
            content: errorMessage,
            streaming: false,
            timestamp: new Date(),
          },
        ];
      });
    } finally {
      streamAbortRef.current = null;
      setLoading(false);
      setMessages((prev) =>
        prev.map((msg) => (msg.streaming ? { ...msg, streaming: false } : msg)),
      );
    }
  };

  const handleClearChat = async () => {
    const ok = await confirm({
      title: '开启新对话',
      message: isAuthenticated
        ? '当前对话已云端同步保存，确定开启一段全新对话吗？'
        : '当前临时对话将被清空，看板娘会重新开场。确定吗？',
      confirmText: isAuthenticated ? '新对话' : '清空',
      danger: !isAuthenticated,
    });
    if (ok) {
      streamAbortRef.current?.abort();
      setMessages([
        {
          id: '1',
          role: 'assistant',
          content: `嗨！我是${variantLabel}～ 有什么可以帮你的吗？`,
          timestamp: new Date(),
        },
      ]);
      setSession(null);
      setContextUsage(null);
      setEnableThinking(false);
      setEnableWebSearch(false);
      resetCollapseState();
      attachmentState.clearAttachments();
      localStorage.removeItem(STORAGE_KEYS.chatSession);
      recordDebug('chat:clear');
    }
  };

  return {
    input,
    setInput,
    loading,
    petInputRef,
    initSession,
    handleStopStream,
    handleVoiceTranscript,
    handleSend,
    handleClearChat,
    ...attachmentState,
  };
}
