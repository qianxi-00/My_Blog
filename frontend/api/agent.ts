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

export interface ContextUsage {
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens?: number;
  total_tokens: number;
  attachment_tokens?: number;
  system_tokens?: number;
  history_tokens?: number;
  tool_tokens?: number;
  max_context_tokens: number;
  usage_ratio: number;
  estimated?: boolean;
}

export type AttachmentKind = 'image' | 'pdf' | 'document' | 'audio';
export type AttachmentParseStatus = 'pending' | 'running' | 'ready' | 'failed';

export interface ChatAttachmentItem {
  id: string;
  session_id?: string | null;
  scope?: 'chat' | 'agent' | string;
  kind: AttachmentKind;
  filename: string;
  mime_type?: string | null;
  size_bytes?: number;
  public_url?: string | null;
  raw_url?: string | null;
  preview_url?: string | null;
  parse_status: AttachmentParseStatus;
  parse_engine?: string | null;
  extracted_text?: string | null;
  extracted_preview?: string | null;
  token_estimate?: number;
  page_count?: number | null;
  error_msg?: string | null;
  is_ephemeral?: boolean;
  expires_at?: string | null;
  created_at?: string;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet?: string;
  source?: string;
  site_name?: string;
  published_at?: string;
  engine?: string;
}

export interface AsrResponse {
  text: string;
  model_used?: string;
  model?: string;
  duration_ms?: number;
}

export const parseJsonField = <T = any>(value: any): T | null => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value as T;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return null;
};

export const normalizeContextUsage = (payload: any): ContextUsage | null => {
  const obj = parseJsonField<Record<string, any>>(payload);
  if (!obj || typeof obj !== 'object') return null;
  const maxTokens = Number(obj.max_context_tokens) || 500000;
  const promptTokens = Number(obj.prompt_tokens) || 0;
  const completionTokens = Number(obj.completion_tokens) || 0;
  const reasoningTokens =
    obj.reasoning_tokens !== undefined ? Number(obj.reasoning_tokens) || 0 : undefined;
  const attachmentTokens =
    obj.attachment_tokens !== undefined ? Number(obj.attachment_tokens) || 0 : undefined;
  const systemTokens =
    obj.system_tokens !== undefined ? Number(obj.system_tokens) || 0 : undefined;
  const historyTokens =
    obj.history_tokens !== undefined ? Number(obj.history_tokens) || 0 : undefined;
  const toolTokens =
    obj.tool_tokens !== undefined ? Number(obj.tool_tokens) || 0 : undefined;
  const totalTokens =
    Number(obj.total_tokens) || promptTokens + completionTokens;
  if (totalTokens <= 0 && promptTokens <= 0 && completionTokens <= 0 && !obj.max_context_tokens) {
    return null;
  }
  const usageRatio =
    typeof obj.usage_ratio === 'number' && Number.isFinite(obj.usage_ratio)
      ? obj.usage_ratio
      : Math.min(1, totalTokens / maxTokens);
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    reasoning_tokens: reasoningTokens,
    total_tokens: totalTokens,
    attachment_tokens: attachmentTokens,
    system_tokens: systemTokens,
    history_tokens: historyTokens,
    tool_tokens: toolTokens,
    max_context_tokens: maxTokens,
    usage_ratio: usageRatio,
    estimated: Boolean(obj.estimated),
  };
};

/**
 * 从 SSE 事件、工具返回值或历史轨迹 JSON 中提取结构化联网搜索结果列表。
 */
export const extractWebResults = (payload: any, toolName?: string): WebSearchResultItem[] => {
  const obj = parseJsonField<any>(payload);
  if (!obj) return [];

  const isWebTool =
    !toolName ||
    toolName.includes('web_search') ||
    toolName.includes('web_fetch');

  const rawLists: any[] = [];
  if (Array.isArray(obj)) {
    rawLists.push(obj);
  } else if (typeof obj === 'object') {
    if (Array.isArray(obj.web_results)) rawLists.push(obj.web_results);
    if (Array.isArray(obj.results) && isWebTool) rawLists.push(obj.results);
    if (Array.isArray(obj.items) && isWebTool) rawLists.push(obj.items);
    if (obj.result && typeof obj.result === 'object') {
      if (Array.isArray(obj.result.web_results)) rawLists.push(obj.result.web_results);
      if (Array.isArray(obj.result.results) && isWebTool) rawLists.push(obj.result.results);
      if (Array.isArray(obj.result.items) && isWebTool) rawLists.push(obj.result.items);
      if (obj.result.url && obj.result.title && /^https?:\/\//i.test(String(obj.result.url))) {
        rawLists.push([obj.result]);
      }
    }
    if (obj.url && obj.title && /^https?:\/\//i.test(String(obj.url)) && isWebTool) {
      rawLists.push([obj]);
    }
  }

  const seen = new Set<string>();
  const out: WebSearchResultItem[] = [];
  for (const list of rawLists) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const url = String(item.url || item.link || item.href || '').trim();
      const title = String(item.title || item.name || url).trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      let hostname = '';
      try {
        hostname = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        hostname = '';
      }
      out.push({
        title,
        url,
        snippet: item.snippet || item.summary || item.content_preview || item.description || undefined,
        source: item.source || item.site_name || item.domain || hostname || undefined,
        site_name: item.site_name || item.source || item.domain || hostname || undefined,
        published_at: item.published_at || item.date || undefined,
        engine: item.engine || obj.engine || undefined,
      });
    }
  }
  return out;
};

export interface ToolTraceRecord {
  tool_call_id?: string;
  name: string;
  input?: any;
  arguments?: any;
  ok?: boolean;
  kind?: 'sag2' | 'web' | 'sandbox_tool' | 'tool' | 'skill' | string;
  summary?: string;
  result?: any;
  sag2_trace?: Sag2Trace | null;
  web_results?: WebSearchResultItem[] | null;
}

export interface AgentMessage {
  id: number;
  session_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string | null;
  tool_calls?: any;
  tool_call_id?: string | null;
  tool_name?: string | null;
  sag2_trace?: Sag2Trace | null;
  thinking_content?: string | null;
  tool_trace?: ToolTraceRecord[] | null;
  tool_trace_json?: string | ToolTraceRecord[] | any | null;
  attachments?: ChatAttachmentItem[] | null;
  attachments_json?: string | ChatAttachmentItem[] | null;
  token_usage?: ContextUsage | null;
  token_usage_json?: string | ContextUsage | null;
  created_at: string;
}

export type AgentSessionScope = 'mine' | 'community';

export interface AgentSession {
  id: string;
  title?: string;
  created_at: string;
  updated_at: string;
  /** 该会话的消息条数 */
  message_count?: number;
  /** 'admin' | 'frontend_sync' | 'community_chat' */
  source?: 'admin' | 'frontend_sync' | 'community_chat' | string;
  is_read_only_audit?: boolean;
  linked_chat_session_id?: string | null;
  admin_id?: number | null;
  owner_user_id?: number | null;
  owner_username?: string | null;
  owner_display_name?: string | null;
  user_id?: number | null;
  username?: string | null;
  display_name?: string | null;
  last_context_tokens?: number;
  read_only?: boolean;
  enable_thinking?: boolean;
  enable_web_search?: boolean;
}

export interface AgentSessionWithMessages extends AgentSession {
  messages: AgentMessage[];
}

export type AgentStreamEventType =
  | 'text'
  | 'thinking'
  | 'reasoning'
  | 'tool_start'
  | 'tool_result'
  | 'sag2_trace'
  | 'web_results'
  | 'context_usage'
  | 'evidence_warning'
  | 'meta'
  | 'status'
  | 'done'
  | 'error'
  | 'ready';

export interface AgentStreamEvent {
  type: AgentStreamEventType;
  data: any;
}

export interface AgentSendOptions {
  enable_thinking?: boolean;
  enable_web_search?: boolean;
  attachment_ids?: string[];
}

export const getAgentSessions = async (
  keywordOrOptions?: string | { keyword?: string; scope?: AgentSessionScope; limit?: number }
): Promise<AgentSession[]> => {
  const opts =
    typeof keywordOrOptions === 'string'
      ? { keyword: keywordOrOptions }
      : keywordOrOptions || {};
  const params: Record<string, any> = {};
  if (opts.keyword) params.keyword = opts.keyword;
  if (opts.scope) params.scope = opts.scope;
  if (opts.limit) params.limit = opts.limit;
  const response = await api.get('/agent/sessions', {
    params: Object.keys(params).length > 0 ? params : undefined,
  });
  return response.data;
};

export const getAgentSession = async (
  sessionId: string,
  scope?: AgentSessionScope
): Promise<AgentSessionWithMessages> => {
  const response = await api.get(`/agent/sessions/${sessionId}`, {
    params: scope ? { scope } : undefined,
  });
  return response.data;
};

/** 重命名会话 */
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
  idleTimeoutMs: number = 90000,
  options?: AgentSendOptions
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
      enable_thinking: Boolean(options?.enable_thinking),
      enable_web_search: Boolean(options?.enable_web_search),
      attachment_ids: options?.attachment_ids || [],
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

export interface BatchDeleteAgentSessionsPayload {
  session_ids?: string[];
  bucket?: 'today' | 'last_7_days' | 'last_30_days' | 'last_year' | 'older' | 'empty_or_untitled' | 'all';
  tz_offset_minutes?: number;
}

export interface BatchDeleteAgentSessionsResult {
  deleted_count: number;
  deleted_ids: string[];
  skipped_ids: string[];
  message: string;
}

export const batchDeleteAgentSessions = async (
  payload: BatchDeleteAgentSessionsPayload
): Promise<BatchDeleteAgentSessionsResult> => {
  const response = await api.post<BatchDeleteAgentSessionsResult>(
    '/agent/sessions/batch-delete',
    {
      session_ids: payload.session_ids || [],
      bucket: payload.bucket || undefined,
      tz_offset_minutes:
        typeof payload.tz_offset_minutes === 'number'
          ? payload.tz_offset_minutes
          : -new Date().getTimezoneOffset(),
    }
  );
  return response.data;
};

