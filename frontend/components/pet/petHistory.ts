import React, { useCallback, useState } from 'react';
import {
  ChatAttachmentItem,
  ChatSession,
  ChatSessionWithMessages,
  ContextUsage,
  MyChatSessionItem,
  Sag2Trace,
  ToolTraceRecord,
  WebSearchResultItem,
  batchDeleteChatSessions,
  deleteChatSession,
  extractSag2Trace,
  extractWebResults,
  getChatHistory,
  getMyChatSessions,
  normalizeContextUsage,
  parseJsonField,
} from '../../api/chat';
import { ReasoningToolStep } from '../chat/ChatReasoningChain';
import {
  SESSION_BUCKET_LABELS,
  SessionBatchDeleteBucket,
  getLocalTzOffsetMinutes,
} from '../../utils/sessionBuckets';
import { PetChatMessage, STORAGE_KEYS } from './petConfig';

export const mergePetWebResults = (
  prev: WebSearchResultItem[],
  next: WebSearchResultItem[],
): WebSearchResultItem[] => {
  if (!next.length) return prev;
  const seen = new Set(prev.map((item) => item.url));
  const merged = [...prev];
  for (const item of next) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    merged.push(item);
  }
  return merged;
};

/** 从 /chat/session/{id}/history 还原完整消息（含 thinking / tool_trace / sag2Traces / webResults / attachments / context_usage） */
export const hydrateHistoryMessages = (
  hist: ChatSessionWithMessages,
): { messages: PetChatMessage[]; latestUsage: ContextUsage | null } => {
  let latestUsage: ContextUsage | null = null;
  const restored: PetChatMessage[] = (hist.messages || []).map((m, idx) => {
    const usage = normalizeContextUsage(m.token_usage ?? m.token_usage_json);
    if (usage) latestUsage = usage;

    const attachments =
      (Array.isArray(m.attachments) && m.attachments.length > 0
        ? m.attachments
        : parseJsonField<ChatAttachmentItem[]>(m.attachments_json)) || undefined;

    const traceRecords =
      (Array.isArray(m.tool_trace) && m.tool_trace.length > 0
        ? m.tool_trace
        : parseJsonField<ToolTraceRecord[]>(m.tool_trace_json)) || [];

    const toolSteps: ReasoningToolStep[] = [];
    const sag2Traces: Sag2Trace[] = [];
    let webResults: WebSearchResultItem[] = [];

    if (Array.isArray(traceRecords)) {
      traceRecords.forEach((rec, rIdx) => {
        if (!rec || typeof rec !== 'object') return;
        const rawName = String(rec.name || 'tool').replace(/^mcp__sag2__/, '');
        const argVal = rec.arguments ?? rec.input;
        const argStr =
          typeof argVal === 'string'
            ? argVal
            : argVal !== undefined && argVal !== null
              ? JSON.stringify(argVal)
              : undefined;
        const tr = extractSag2Trace(rec.sag2_trace ?? rec.result);
        if (tr) sag2Traces.push(tr);
        const wRes =
          Array.isArray(rec.web_results) && rec.web_results.length > 0
            ? rec.web_results
            : extractWebResults(rec.result, rawName);
        if (wRes.length > 0) {
          webResults = mergePetWebResults(webResults, wRes);
        }
        toolSteps.push({
          id: rec.tool_call_id || `h-${m.id ?? idx}-${rIdx}`,
          name: rawName,
          arguments: argStr,
          result: rec.result,
          summary: rec.summary,
          ok: rec.ok !== false,
          status: rec.ok === false ? 'error' : 'ok',
          kind:
            rec.kind ||
            (rawName.includes('web_') ? 'web' : rawName.startsWith('sag2_') ? 'sag2' : 'tool'),
          sag2_trace: tr,
          web_results: wRes.length ? wRes : undefined,
        });
      });
    }

    return {
      id: String(m.id ?? idx),
      role: m.role as 'user' | 'assistant' | 'system',
      content: m.content || '',
      timestamp: new Date(m.created_at),
      thinking: m.thinking_content || undefined,
      toolSteps: toolSteps.length ? toolSteps : undefined,
      sag2Traces: sag2Traces.length ? sag2Traces : undefined,
      webResults: webResults.length ? webResults : undefined,
      attachments: attachments && attachments.length ? attachments : undefined,
      streaming: false,
    };
  });

  if (!latestUsage && hist.last_context_tokens && hist.last_context_tokens > 0) {
    latestUsage = {
      prompt_tokens: hist.last_context_tokens,
      completion_tokens: 0,
      total_tokens: hist.last_context_tokens,
      max_context_tokens: 500_000,
      usage_ratio: Math.min(1, hist.last_context_tokens / 500_000),
      estimated: true,
    };
  }

  return { messages: restored, latestUsage };
};

interface UsePetSessionHistoryOptions {
  isAuthenticated: boolean;
  session: ChatSession | null;
  setSession: React.Dispatch<React.SetStateAction<ChatSession | null>>;
  setMessages: React.Dispatch<React.SetStateAction<PetChatMessage[]>>;
  setContextUsage: React.Dispatch<React.SetStateAction<ContextUsage | null>>;
  setEnableThinking: React.Dispatch<React.SetStateAction<boolean>>;
  setEnableWebSearch: React.Dispatch<React.SetStateAction<boolean>>;
  resetCollapseState: () => void;
  confirm: (opts: {
    title: string;
    message: string;
    confirmText?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  showToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

export function usePetSessionHistory({
  isAuthenticated,
  session,
  setSession,
  setMessages,
  setContextUsage,
  setEnableThinking,
  setEnableWebSearch,
  resetCollapseState,
  confirm,
  showToast,
}: UsePetSessionHistoryOptions) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyList, setHistoryList] = useState<MyChatSessionItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const refreshHistoryList = useCallback(async () => {
    if (!isAuthenticated) {
      setHistoryList([]);
      return;
    }
    setHistoryLoading(true);
    try {
      setHistoryList(await getMyChatSessions());
    } catch {
      setHistoryList([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [isAuthenticated]);

  const toggleHistory = async () => {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    await refreshHistoryList();
  };

  const openSessionById = useCallback(
    async (sessionId: string) => {
      setHistoryOpen(false);
      setHistoryLoading(true);
      try {
        const hist = await getChatHistory(sessionId);
        setSession(hist);
        localStorage.setItem(STORAGE_KEYS.chatSession, hist.id);
        const { messages: restored, latestUsage } = hydrateHistoryMessages(hist);
        setMessages(
          restored.length
            ? restored
            : [
                {
                  id: '1',
                  role: 'assistant' as const,
                  content: '（历史会话已恢复，继续问我吧～）',
                  timestamp: new Date(),
                },
              ],
        );
        setContextUsage(latestUsage);
        resetCollapseState();
        if (typeof hist.enable_thinking === 'boolean') setEnableThinking(hist.enable_thinking);
        if (typeof hist.enable_web_search === 'boolean') setEnableWebSearch(hist.enable_web_search);
      } catch {
        showToast('加载同步会话失败，请稍后重试', 'error');
      } finally {
        setHistoryLoading(false);
      }
    },
    [
      resetCollapseState,
      setContextUsage,
      setEnableThinking,
      setEnableWebSearch,
      setMessages,
      setSession,
      showToast,
    ],
  );

  const resumeSession = async (item: MyChatSessionItem) => {
    await openSessionById(item.id);
  };

  const resetActiveSessionIfDeleted = (deletedIds: Set<string>) => {
    if (session?.id && deletedIds.has(session.id)) {
      setSession(null);
      setContextUsage(null);
      localStorage.removeItem(STORAGE_KEYS.chatSession);
      setMessages([
        {
          id: '1',
          role: 'assistant',
          content: '嗨！我是咕嘎～ 有什么可以帮你的吗？',
          timestamp: new Date(),
        },
      ]);
    }
  };

  const handleDeleteHistoryItem = async (e: React.MouseEvent, item: MyChatSessionItem) => {
    e.stopPropagation();
    const ok = await confirm({
      title: '删除同步对话',
      message: `确定删除「${item.title || '未命名对话'}」吗？删除后跨设备同步记录也将一并移除。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteChatSession(item.id);
      setHistoryList((prev) => (prev ? prev.filter((s) => s.id !== item.id) : prev));
      resetActiveSessionIfDeleted(new Set([item.id]));
      showToast('对话已删除', 'success');
    } catch {
      showToast('删除对话失败', 'error');
    }
  };

  const handleBatchDeleteHistoryBucket = async (
    bucket: SessionBatchDeleteBucket,
    countHint?: number,
  ) => {
    const label = SESSION_BUCKET_LABELS[bucket];
    const ok = await confirm({
      title: `批量清理「${label}」`,
      message:
        countHint !== undefined
          ? `确定批量删除「${label}」中的 ${countHint} 条同步对话吗？删除后无法恢复。`
          : `确定批量清理「${label}」中的同步对话吗？删除后无法恢复。`,
      confirmText: '确认清理',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await batchDeleteChatSessions({
        bucket,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      setHistoryList((prev) => (prev ? prev.filter((s) => !deletedSet.has(s.id)) : prev));
      resetActiveSessionIfDeleted(deletedSet);
      showToast(res.message || `已清理 ${res.deleted_count} 条对话`, 'success');
    } catch {
      showToast('批量清理失败', 'error');
    }
  };

  return {
    historyOpen,
    setHistoryOpen,
    historyList,
    historyLoading,
    refreshHistoryList,
    toggleHistory,
    openSessionById,
    resumeSession,
    handleDeleteHistoryItem,
    handleBatchDeleteHistoryBucket,
  };
}
