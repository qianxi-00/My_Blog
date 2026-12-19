import {
  AgentStreamEvent,
  ContextUsage,
  extractSag2Trace,
  extractWebResults,
  normalizeContextUsage,
} from '../../api/agent';
import { ReasoningToolStep } from '../chat/ChatReasoningChain';
import { AgentTurn, inferToolKind, mergeUniqueWebResults } from './agentTypes';

export interface StreamEventSideEffects {
  nextSessionId?: string;
  doneSessionId?: string;
  isDone?: boolean;
  runtimeMode?: 'sandbox' | 'fallback';
  contextUsage?: ContextUsage;
}

/**
 * 同步从单条 SSE 事件中提取外部副作用（不依赖 React setState updater 执行时机）。
 */
export function extractStreamSideEffects(
  event: AgentStreamEvent,
  currentSessionId: string | null
): StreamEventSideEffects {
  const effects: StreamEventSideEffects = {};
  switch (event.type) {
    case 'ready':
      if (!currentSessionId && event.data?.session_id) {
        effects.nextSessionId = event.data.session_id as string;
      }
      if (event.data?.mode === 'sandbox' || event.data?.mode === 'fallback') {
        effects.runtimeMode = event.data.mode;
      }
      break;
    case 'context_usage': {
      const usage = normalizeContextUsage(event.data);
      if (usage) effects.contextUsage = usage;
      break;
    }
    case 'done': {
      effects.isDone = true;
      if (event.data?.mode === 'sandbox' || event.data?.mode === 'fallback') {
        effects.runtimeMode = event.data.mode;
      }
      const usage = normalizeContextUsage(event.data?.context_usage);
      if (usage) effects.contextUsage = usage;
      if (event.data?.session_id) {
        effects.doneSessionId = event.data.session_id as string;
      }
      break;
    }
    default:
      break;
  }
  return effects;
}

/**
 * 纯函数：将单条沙箱 SSE 事件应用到当前 turns 列表。
 * 100% 保持原沙箱 SSE 协议（ready/thinking/reasoning/text/tool_start/tool_result/sag2_trace/web_results/context_usage/error/done）。
 */
export function applyAgentStreamEvent(
  turns: AgentTurn[],
  turnKey: string,
  event: AgentStreamEvent,
  startedAt: number
): AgentTurn[] {
  const mapTarget = (updater: (t: AgentTurn) => AgentTurn): AgentTurn[] =>
    turns.map((t) => (t.key === turnKey ? updater(t) : t));

  switch (event.type) {
    case 'ready': {
      const mode =
        event.data?.mode === 'sandbox' || event.data?.mode === 'fallback'
          ? event.data.mode
          : undefined;
      const attachments =
        Array.isArray(event.data?.attachments) && event.data.attachments.length > 0
          ? event.data.attachments
          : undefined;
      if (!mode && !attachments) return turns;
      return mapTarget((t) => ({
        ...t,
        ...(mode ? { mode } : {}),
        ...(attachments ? { attachments } : {}),
      }));
    }
    case 'thinking':
    case 'reasoning':
      return mapTarget((t) => ({ ...t, thinking: t.thinking + (event.data?.content || '') }));
    case 'text':
      return mapTarget((t) => ({ ...t, answer: t.answer + (event.data?.content || '') }));
    case 'tool_start': {
      const rawName = String(event.data?.name || 'tool').replace(/^mcp__sag2__/, '');
      const item: ReasoningToolStep = {
        id: event.data?.tool_call_id || `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: rawName,
        arguments:
          typeof event.data?.arguments === 'string'
            ? event.data.arguments
            : event.data?.arguments
              ? JSON.stringify(event.data.arguments)
              : typeof event.data?.input === 'string'
                ? event.data.input
                : undefined,
        status: 'running',
        kind: inferToolKind(rawName, event.data?.kind),
      };
      return mapTarget((t) => ({ ...t, tools: [...t.tools, item] }));
    }
    case 'tool_result': {
      const trace = extractSag2Trace(event.data);
      const callId = event.data?.tool_call_id;
      const rawName = String(event.data?.name || '').replace(/^mcp__sag2__/, '');
      const webRes = extractWebResults(event.data, rawName);
      const ok = event.data?.ok !== false;
      return mapTarget((t) => {
        let matched = false;
        const nextTools = t.tools.map((item) => {
          if (
            (callId && item.id === callId) ||
            (!matched && !callId && item.name === rawName && item.status === 'running')
          ) {
            matched = true;
            return {
              ...item,
              result: event.data?.result ?? event.data,
              summary: event.data?.summary,
              ok,
              status: ok ? ('ok' as const) : ('error' as const),
              sag2_trace: trace || item.sag2_trace,
              web_results: webRes.length ? webRes : item.web_results,
            };
          }
          return item;
        });
        return {
          ...t,
          tools: nextTools,
          traces: trace ? [...t.traces, trace] : t.traces,
          webResults: webRes.length ? mergeUniqueWebResults(t.webResults, webRes) : t.webResults,
        };
      });
    }
    case 'sag2_trace': {
      const trace = extractSag2Trace(event.data);
      if (!trace) return turns;
      return mapTarget((t) => ({ ...t, traces: [...t.traces, trace] }));
    }
    case 'web_results': {
      const webRes = extractWebResults(event.data, 'web_search_live');
      if (!webRes.length) return turns;
      return mapTarget((t) => ({
        ...t,
        webResults: mergeUniqueWebResults(t.webResults, webRes),
      }));
    }
    case 'error':
      return mapTarget((t) => ({ ...t, error: event.data?.message || 'Agent 调用失败' }));
    case 'done':
      return mapTarget((t) => ({
        ...t,
        streaming: false,
        mode: event.data?.mode || t.mode,
        elapsedMs: Date.now() - startedAt,
      }));
    default:
      return turns;
  }
}
