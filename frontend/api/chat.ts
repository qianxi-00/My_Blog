/**
 * AI 聊天相关 API（前台小魄罗 Agentic-SAG2 只读检索引擎）
 */
import api from './config';
import {
    extractSag2Trace,
    extractWebResults,
    normalizeContextUsage,
    normalizeSitePath,
    parseJsonField,
    type AsrResponse,
    type AttachmentKind,
    type AttachmentParseStatus,
    type ChatAttachmentItem,
    type ContextUsage,
    type Sag2Trace,
    type Sag2BridgeTerm,
    type Sag2FinalEvidence,
    type Sag2Hop1Seed,
    type Sag2Hop2Discovery,
    type ToolTraceRecord,
    type WebSearchResultItem,
} from './agent';

export {
    extractSag2Trace,
    extractWebResults,
    normalizeContextUsage,
    normalizeSitePath,
    parseJsonField,
    type AsrResponse,
    type AttachmentKind,
    type AttachmentParseStatus,
    type ChatAttachmentItem,
    type ContextUsage,
    type Sag2Trace,
    type Sag2BridgeTerm,
    type Sag2FinalEvidence,
    type Sag2Hop1Seed,
    type Sag2Hop2Discovery,
    type ToolTraceRecord,
    type WebSearchResultItem,
};

export interface ChatMessage {
    id: number;
    session_id?: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    thinking_content?: string | null;
    tool_trace?: ToolTraceRecord[] | null;
    tool_trace_json?: string | any | null;
    attachments?: ChatAttachmentItem[] | null;
    attachments_json?: string | ChatAttachmentItem[] | null;
    token_usage?: ContextUsage | null;
    token_usage_json?: string | ContextUsage | null;
    created_at: string;
}

export interface ChatSession {
    id: string;
    title?: string | null;
    created_at: string;
    updated_at?: string | null;
    is_ephemeral?: boolean;
    expires_at?: string | null;
    synced_to_admin?: boolean;
    last_context_tokens?: number;
    enable_thinking?: boolean;
    enable_web_search?: boolean;
}

export interface ChatSessionWithMessages extends ChatSession {
    messages: ChatMessage[];
}

export interface ChatResponse {
    session_id: string;
    message: ChatMessage;
    reply: ChatMessage;
}

export interface PromptLabRequest {
    prompt: string;
    input_text?: string;
    max_tokens?: number;
    temperature?: number;
}

export interface PromptLabResponse {
    result: string;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
}

// 创建聊天会话
export const createChatSession = async (title?: string): Promise<ChatSession> => {
    const response = await api.post('/chat/session', { title });
    return response.data;
};

// ---------- 多模态附件上传 / 轮询 / 鉴权读取 / 语音转文字 ----------

export const uploadChatAttachment = async (
    file: File,
    opts?: { sessionId?: string | null; scope?: 'chat' | 'agent' }
): Promise<ChatAttachmentItem> => {
    const formData = new FormData();
    formData.append('file', file);
    if (opts?.sessionId) {
        formData.append('session_id', opts.sessionId);
    }
    if (opts?.scope) {
        formData.append('scope', opts.scope);
    }
    const response = await api.post<ChatAttachmentItem>('/chat/attachments/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
    });
    return response.data;
};

export const getChatAttachment = async (attachmentId: string): Promise<ChatAttachmentItem> => {
    const response = await api.get<ChatAttachmentItem>(`/chat/attachments/${attachmentId}`, {
        timeout: 15000,
    });
    return response.data;
};

export const getAttachmentRawUrl = (attachmentId: string, rawUrl?: string | null): string => {
    if (rawUrl) {
        if (/^https?:\/\//i.test(rawUrl) || rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) {
            return rawUrl;
        }
        if (rawUrl.startsWith('/api/')) {
            return rawUrl;
        }
        return `${api.defaults.baseURL}${rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`}`;
    }
    return `${api.defaults.baseURL}/chat/attachments/${attachmentId}/raw`;
};

const attachmentBlobCache = new Map<string, string>();

/**
 * 通过带 Authorization Header 的 fetch 获取受保护的附件原图并转为 Object URL（带缓存）。
 */
export const fetchAttachmentBlobUrl = async (
    attachmentId: string,
    rawUrl?: string | null
): Promise<string> => {
    const cacheKey = `${attachmentId}:${rawUrl || ''}`;
    const cached = attachmentBlobCache.get(cacheKey);
    if (cached) return cached;

    const url = getAttachmentRawUrl(attachmentId, rawUrl);
    const token = localStorage.getItem('access_token');
    const headers: Record<string, string> = {};
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch(url, { headers });
    if (!response.ok) {
        throw new Error(`加载附件失败 (${response.status})`);
    }
    const blob = await response.blob();
    const objUrl = URL.createObjectURL(blob);
    attachmentBlobCache.set(cacheKey, objUrl);
    return objUrl;
};

export const transcribeAudio = async (
    audioBlob: Blob,
    filename: string = 'recording.webm'
): Promise<AsrResponse> => {
    const formData = new FormData();
    formData.append('file', audioBlob, filename);
    const response = await api.post<AsrResponse>('/chat/asr', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
    });
    return response.data;
};

// ---------- Agentic-SAG2 流式对话（SSE：思考 / 工具调用 / SAG2 多跳轨迹 / 联网结果 / 500K 上下文 / 回答） ----------

export interface StreamAgenticOptions {
    enable_thinking?: boolean;
    enable_web_search?: boolean;
    attachment_ids?: string[];
    signal?: AbortSignal;
}

export type AgenticEvent =
    | {
          type: 'ready';
          session_id?: string;
          is_ephemeral?: boolean;
          expires_at?: string | null;
          synced?: boolean;
          max_context_tokens?: number;
          enable_thinking?: boolean;
          enable_web_search?: boolean;
          attachments?: ChatAttachmentItem[];
      }
    | { type: 'reasoning'; content: string }
    | { type: 'text'; content: string }
    | { type: 'tool_start'; name: string; input?: string; tool_call_id?: string; kind?: string }
    | {
          type: 'tool_result';
          name: string;
          ok: boolean;
          tool_call_id?: string;
          kind?: string;
          summary?: string;
          sag2_trace?: Sag2Trace | null;
          web_results?: WebSearchResultItem[];
          result?: any;
      }
    | { type: 'sag2_trace'; trace: Sag2Trace }
    | { type: 'web_results'; results: WebSearchResultItem[] }
    | { type: 'context_usage'; usage: ContextUsage }
    | { type: 'evidence_warning'; message: string }
    | {
          type: 'done';
          session_id?: string;
          cached?: boolean;
          sag2_traces?: Sag2Trace[];
          context_usage?: ContextUsage | null;
          is_ephemeral?: boolean;
          expires_at?: string | null;
          synced?: boolean;
      }
    | { type: 'error'; message: string };

const parseChatSSEBlock = (block: string): { eventType: string; data: Record<string, any> } | null => {
    let eventType = '';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
        if (line.startsWith('event:')) {
            eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
        }
    }
    if (!eventType) return null;

    const dataRaw = dataLines.join('\n');
    let data: Record<string, any> = {};
    try {
        data = dataRaw ? JSON.parse(dataRaw) : {};
    } catch {
        data = { content: dataRaw };
    }
    return { eventType, data };
};

export const streamAgenticChat = async (
    sessionId: string,
    content: string,
    onEvent: (event: AgenticEvent) => void,
    options?: StreamAgenticOptions
): Promise<void> => {
    const token = localStorage.getItem('access_token');
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(`${api.defaults.baseURL}/chat/message/agentic`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            session_id: sessionId,
            content,
            enable_thinking: Boolean(options?.enable_thinking),
            enable_web_search: Boolean(options?.enable_web_search),
            attachment_ids: options?.attachment_ids || [],
        }),
        signal: options?.signal,
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || response.statusText);
    }

    if (!response.body) return;

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const emitBlock = (block: string) => {
        const parsed = parseChatSSEBlock(block);
        if (!parsed) return;
        const { eventType, data } = parsed;

        switch (eventType) {
            case 'ready':
                onEvent({
                    type: 'ready',
                    session_id: data.session_id,
                    is_ephemeral: data.is_ephemeral,
                    expires_at: data.expires_at,
                    synced: data.synced,
                    max_context_tokens: data.max_context_tokens,
                    enable_thinking: data.enable_thinking,
                    enable_web_search: data.enable_web_search,
                    attachments: Array.isArray(data.attachments) ? data.attachments : undefined,
                });
                break;
            case 'reasoning':
            case 'thinking':
                onEvent({ type: 'reasoning', content: data.content || '' });
                break;
            case 'text':
                onEvent({ type: 'text', content: data.content || '' });
                break;
            case 'tool_start': {
                const rawName = String(data.name || 'tool').replace(/^mcp__sag2__/, '');
                const rawInput =
                    typeof data.input === 'string'
                        ? data.input
                        : typeof data.arguments === 'string'
                          ? data.arguments
                          : data.arguments
                            ? JSON.stringify(data.arguments)
                            : undefined;
                onEvent({
                    type: 'tool_start',
                    name: rawName,
                    input: rawInput,
                    tool_call_id: data.tool_call_id,
                    kind: data.kind,
                });
                break;
            }
            case 'tool_result': {
                const rawName = String(data.name || 'tool').replace(/^mcp__sag2__/, '');
                const trace = extractSag2Trace(data);
                const webResults = extractWebResults(data, rawName);
                onEvent({
                    type: 'tool_result',
                    name: rawName,
                    ok: data.ok !== false,
                    tool_call_id: data.tool_call_id,
                    kind: data.kind,
                    summary: data.summary,
                    sag2_trace: trace,
                    web_results: webResults.length ? webResults : undefined,
                    result: data.result,
                });
                if (trace) {
                    onEvent({ type: 'sag2_trace', trace });
                }
                if (webResults.length > 0) {
                    onEvent({ type: 'web_results', results: webResults });
                }
                break;
            }
            case 'sag2_trace': {
                const trace = extractSag2Trace(data);
                if (trace) {
                    onEvent({ type: 'sag2_trace', trace });
                }
                break;
            }
            case 'web_results': {
                const results = extractWebResults(data, 'web_search_live');
                if (results.length > 0) {
                    onEvent({ type: 'web_results', results });
                }
                break;
            }
            case 'context_usage': {
                const usage = normalizeContextUsage(data);
                if (usage) {
                    onEvent({ type: 'context_usage', usage });
                }
                break;
            }
            case 'evidence_warning':
                onEvent({ type: 'evidence_warning', message: data.message || '' });
                break;
            case 'done': {
                const traces: Sag2Trace[] = [];
                if (Array.isArray(data.sag2_traces)) {
                    for (const item of data.sag2_traces) {
                        const t = extractSag2Trace(item);
                        if (t) traces.push(t);
                    }
                } else {
                    const single = extractSag2Trace(data);
                    if (single) traces.push(single);
                }
                const usage = normalizeContextUsage(data.context_usage);
                if (usage) {
                    onEvent({ type: 'context_usage', usage });
                }
                onEvent({
                    type: 'done',
                    session_id: data.session_id,
                    cached: data.cached,
                    sag2_traces: traces.length ? traces : undefined,
                    context_usage: usage,
                    is_ephemeral: data.is_ephemeral,
                    expires_at: data.expires_at,
                });
                break;
            }
            case 'error':
                onEvent({ type: 'error', message: data.message || 'Agentic-SAG2 服务暂时不可用' });
                break;
        }
    };

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

            let sep = buffer.indexOf('\n\n');
            while (sep !== -1) {
                const block = buffer.slice(0, sep);
                buffer = buffer.slice(sep + 2);
                sep = buffer.indexOf('\n\n');
                emitBlock(block);
            }
        }

        if (buffer.trim()) {
            emitBlock(buffer);
        }
    } finally {
        try {
            reader.releaseLock();
        } catch {}
    }
};

// 获取会话历史
export const getChatHistory = async (sessionId: string): Promise<ChatSessionWithMessages> => {
    const response = await api.get(`/chat/session/${sessionId}/history`);
    return response.data;
};

// 删除会话
export const deleteChatSession = async (sessionId: string): Promise<void> => {
    await api.delete(`/chat/session/${sessionId}`);
};

// 登录用户的永久同步会话列表（GET /api/v1/chat/sessions/mine，兼容回退 /chat/sessions）
export interface MyChatSessionItem {
    id: string;
    title?: string | null;
    message_count: number;
    last_context_tokens?: number;
    is_ephemeral?: boolean;
    synced_to_admin?: boolean;
    expires_at?: string | null;
    enable_thinking?: boolean;
    enable_web_search?: boolean;
    created_at: string;
    updated_at?: string | null;
}

export const getMyChatSessions = async (): Promise<MyChatSessionItem[]> => {
    if (!localStorage.getItem('access_token')) return [];
    try {
        const response = await api.get('/chat/sessions/mine');
        return Array.isArray(response.data) ? response.data : [];
    } catch (e: any) {
        if (e?.response?.status === 401) return [];
        if (e?.response?.status === 404) {
            try {
                const fallback = await api.get('/chat/sessions');
                return Array.isArray(fallback.data) ? fallback.data : [];
            } catch (e2: any) {
                if (e2?.response?.status === 401) return [];
                throw e2;
            }
        }
        throw e;
    }
};

// Prompt 实验室 (AI 调用需要更长超时时间)
export const runPromptLab = async (data: PromptLabRequest): Promise<PromptLabResponse> => {
    const response = await api.post('/chat/prompt-lab', data, {
        timeout: 120000, // 2 分钟超时，AI 响应可能较慢
    });
    return response.data;
};
