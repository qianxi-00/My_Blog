import api from './config';

export interface Sag2Hop1Seed {
  passage_id: string | number;
  doc_type: string;
  doc_id: number | string;
  title: string;
  url: string;
  bm25_rank?: number;
  score?: number;
}

export interface Sag2BridgeTerm {
  term: string;
  activation?: number;
  idf?: number;
  df?: number;
  source_passage_id?: string | number;
}

export interface Sag2Hop2Discovery {
  passage_id: string | number;
  doc_type: string;
  doc_id: number | string;
  title: string;
  url: string;
  bridge_term?: string;
  score?: number;
}

export interface Sag2FinalEvidence {
  passage_id: string | number;
  doc_type: string;
  doc_id: number | string;
  title: string;
  url: string;
  hop?: number;
  score?: number;
  bridge_term?: string | null;
  snippet?: string;
  heading?: string;
  category?: string;
}

export interface Sag2Trace {
  query?: string;
  query_terms?: string[];
  scorer_backend?: 'jev-1.13-free' | 'llm-output-rank' | 'bm25-fallback' | string;
  jev_model?: string;
  fallback_reason?: string | null;
  params?: Record<string, any>;
  hop1_count?: number;
  hop1_seeds?: Sag2Hop1Seed[];
  activated_bridge_terms?: Array<Sag2BridgeTerm | string>;
  hop2_count?: number;
  hop2_discoveries?: Sag2Hop2Discovery[];
  final_evidence?: Sag2FinalEvidence[];
  latency_ms?: number;
}

export interface AgentSag2Status {
  mode?: 'sandbox' | 'fallback';
  read_only?: boolean;
  corpus_ready?: boolean;
  ready?: boolean;
  passage_count?: number;
  total_passages?: number;
  total_documents?: number;
  doc_counts?: Record<string, number>;
  term_count?: number;
  vocab_size?: number;
  db_size_mb?: number;
  last_rebuilt_at?: string | null;
  jev_configured?: boolean;
  jev_model?: string;
  sandbox_healthy?: boolean;
  sandbox_detail?: string | null;
}

/**
 * 归一化站内路径：将历史 `/#/` Hash 链接或同源完整 URL 转为标准 BrowserRouter 相对路径。
 */
export const normalizeSitePath = (rawUrl?: string | null): string => {
  if (!rawUrl) return '/';
  let url = String(rawUrl).trim();
  if (!url) return '/';
  // 去掉本站域名前缀，保留站内相对路径
  url = url.replace(/^https?:\/\/[^/]+(?=\/(?:#\/)?(?:articles|article|hotspots|prompts|forum|user|archives)\b)/i, '');
  if (url.startsWith('/#/')) {
    url = url.slice(2);
  } else if (url.startsWith('#/')) {
    url = url.slice(1);
  }
  if (!url.startsWith('/') && !/^https?:\/\//i.test(url)) {
    url = `/${url}`;
  }
  return url;
};

/**
 * 从 SSE 事件数据、工具返回值或历史消息 JSON 中统一提取 sag2_trace。
 */
export const extractSag2Trace = (payload: any): Sag2Trace | null => {
  if (!payload) return null;
  let obj = payload;
  if (typeof obj === 'string') {
    const trimmed = obj.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;

  const candidates = [
    obj.sag2_trace,
    obj.trace,
    obj.result?.sag2_trace,
    obj.result?.data?.sag2_trace,
    obj.data?.sag2_trace,
    obj.metadata?.sag2_trace,
    // 本身就是 sag2_trace 对象
    ('scorer_backend' in obj || 'hop1_seeds' in obj || 'activated_bridge_terms' in obj || 'final_evidence' in obj)
      ? obj
      : null,
  ];

  for (const cand of candidates) {
    if (cand && typeof cand === 'object') {
      const hasTraceFields =
        'scorer_backend' in cand ||
        'hop1_count' in cand ||
        'hop1_seeds' in cand ||
        'activated_bridge_terms' in cand ||
        'hop2_discoveries' in cand ||
        'final_evidence' in cand;
      if (hasTraceFields) {
        return cand as Sag2Trace;
      }
    }
  }
  return null;
};

export interface AgentMessage {
  id: number;
  session_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string | null;
  tool_calls?: any;
  tool_call_id?: string | null;
  tool_name?: string | null;
  sag2_trace?: Sag2Trace | null;
  created_at: string;
}

export interface AgentSession {
  id: string;
  title?: string;
  created_at: string;
  updated_at: string;
  /** 该会话的消息条数（2026-09-30 后端补） */
  message_count?: number;
}

export interface AgentSessionWithMessages extends AgentSession {
  messages: AgentMessage[];
}

export type AgentStreamEventType =
  | 'text'
  | 'thinking'
  | 'tool_start'
  | 'tool_result'
  | 'sag2_trace'
  | 'meta'
  | 'status'
  | 'done'
  | 'error'
  | 'ready';

export interface AgentStreamEvent {
  type: AgentStreamEventType;
  data: any;
}

export const getAgentSessions = async (keyword?: string): Promise<AgentSession[]> => {
  const response = await api.get('/agent/sessions', {
    params: keyword ? { keyword } : undefined,
  });
  return response.data;
};

export const getAgentSession = async (sessionId: string): Promise<AgentSessionWithMessages> => {
  const response = await api.get(`/agent/sessions/${sessionId}`);
  return response.data;
};

/** 重命名会话（2026-09-30 后端新增 PATCH 接口） */
export const renameAgentSession = async (sessionId: string, title: string): Promise<AgentSession> => {
  const response = await api.patch(`/agent/sessions/${sessionId}`, { title });
  return response.data;
};

export const deleteAgentSession = async (sessionId: string): Promise<void> => {
  await api.delete(`/agent/sessions/${sessionId}`);
};

/** 获取 SAG2 零向量语料与只读沙箱运行状态（优先 /agent/status，回退 /admin/ops/sag2-status） */
export const getAgentSag2Status = async (): Promise<AgentSag2Status | null> => {
  try {
    const response = await api.get<any>('/agent/status', { timeout: 6000 });
    const data = response.data || {};
    const corpus = data.corpus || {};
    const sandbox = data.sandbox || {};
    return {
      mode: data.mode === 'sandbox' || data.mode === 'fallback' ? data.mode : undefined,
      read_only: data.read_only ?? true,
      ready: corpus.ready ?? data.corpus_ready,
      corpus_ready: corpus.ready ?? data.corpus_ready,
      total_documents: corpus.total_documents,
      total_passages: corpus.total_passages ?? corpus.passage_count,
      passage_count: corpus.total_passages ?? corpus.passage_count,
      doc_counts: corpus.doc_counts,
      vocab_size: corpus.vocab_size ?? corpus.term_count,
      term_count: corpus.vocab_size ?? corpus.term_count,
      jev_configured: corpus.jev_configured,
      jev_model: corpus.jev_model,
      sandbox_healthy: Boolean(sandbox.reachable ?? sandbox.healthy ?? data.mode === 'sandbox'),
      sandbox_detail: sandbox.detail || sandbox.error || null,
    };
  } catch {
    try {
      const fallback = await api.get<AgentSag2Status>('/admin/ops/sag2-status', { timeout: 6000 });
      return fallback.data;
    } catch {
      return null;
    }
  }
};

const parseSSEBlocks = (buffer: string): { events: AgentStreamEvent[]; remainder: string } => {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const events: AgentStreamEvent[] = [];
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';

  for (const block of blocks) {
    let eventType = '';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (!eventType || dataLines.length === 0) {
      continue;
    }

    const rawData = dataLines.join('\n');
    let parsedData: any = rawData;
    try {
      parsedData = JSON.parse(rawData);
    } catch {
      parsedData = { content: rawData };
    }

    events.push({
      type: eventType as AgentStreamEventType,
      data: parsedData,
    });
  }

  return { events, remainder };
};

export const sendAgentMessageStream = async (
  sessionId: string | null,
  content: string,
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
  idleTimeoutMs: number = 90000
): Promise<void> => {
  const token = localStorage.getItem('access_token');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const abortController = new AbortController();
  let timedOut = false;
  const onAbort = () => abortController.abort();
  if (signal) {
    if (signal.aborted) abortController.abort();
    signal.addEventListener('abort', onAbort);
  }

  const response = await fetch(`${api.defaults.baseURL}/agent/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      session_id: sessionId,
      content,
    }),
    signal: abortController.signal,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || response.statusText);
  }

  if (!response.body) {
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, idleTimeoutMs);
  };

  resetIdleTimer();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      resetIdleTimer();
      buffer += decoder.decode(value, { stream: true });
      const { events, remainder } = parseSSEBlocks(buffer);
      buffer = remainder;

      for (const event of events) {
        onEvent(event);
      }
    }

    if (buffer.trim()) {
      const { events } = parseSSEBlocks(`${buffer}\n\n`);
      for (const event of events) {
        onEvent(event);
      }
    }
  } catch (error: any) {
    if (timedOut) {
      throw new Error('Agent 响应超时，请稍后重试');
    }
    if (abortController.signal.aborted) {
      throw new Error('已停止生成');
    }
    throw error;
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    if (signal) signal.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {}
  }
};
