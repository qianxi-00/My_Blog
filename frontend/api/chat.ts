/**
 * AI 聊天相关 API（前台小魄罗 Agentic-SAG2 只读检索引擎）
 */
import api from './config';
import {
    extractSag2Trace,
    normalizeSitePath,
    type Sag2Trace,
    type Sag2BridgeTerm,
    type Sag2FinalEvidence,
    type Sag2Hop1Seed,
    type Sag2Hop2Discovery,
} from './agent';

export {
    extractSag2Trace,
    normalizeSitePath,
    type Sag2Trace,
    type Sag2BridgeTerm,
    type Sag2FinalEvidence,
    type Sag2Hop1Seed,
    type Sag2Hop2Discovery,
};

export interface ChatMessage {
    id: number;
    session_id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    created_at: string;
}

export interface ChatSession {
    id: string;
    title?: string;
    created_at: string;
    updated_at: string;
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

// ---------- Agentic-SAG2 流式对话（SSE：思考 / 工具调用 / SAG2 多跳轨迹 / 回答） ----------

export type AgenticEvent =
    | { type: 'reasoning'; content: string }
    | { type: 'text'; content: string }
    | { type: 'tool_start'; name: string; input?: string }
    | { type: 'tool_result'; name: string; ok: boolean; summary?: string; sag2_trace?: Sag2Trace | null; result?: any }
    | { type: 'sag2_trace'; trace: Sag2Trace }
    | { type: 'evidence_warning'; message: string }
    | { type: 'done'; session_id?: string; cached?: boolean; sag2_traces?: Sag2Trace[] }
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
    onEvent: (event: AgenticEvent) => void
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
            content
        })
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
            case 'reasoning':
            case 'thinking':
                onEvent({ type: 'reasoning', content: data.content || '' });
                break;
            case 'text':
                onEvent({ type: 'text', content: data.content || '' });
                break;
            case 'tool_start':
                onEvent({
                    type: 'tool_start',
                    name: data.name || 'tool',
                    input: typeof data.input === 'string' ? data.input : (data.arguments || undefined),
                });
                break;
            case 'tool_result': {
                const trace = extractSag2Trace(data);
                onEvent({
                    type: 'tool_result',
                    name: data.name || 'tool',
                    ok: data.ok !== false,
                    summary: data.summary,
                    sag2_trace: trace,
                    result: data.result,
                });
                if (trace) {
                    onEvent({ type: 'sag2_trace', trace });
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
                onEvent({
                    type: 'done',
                    session_id: data.session_id,
                    cached: data.cached,
                    sag2_traces: traces.length ? traces : undefined,
                });
                break;
            }
            case 'error':
                onEvent({ type: 'error', message: data.message || 'Agentic-SAG2 服务暂时不可用' });
                break;
        }
    };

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

// 十期「我的提问历史」：登录用户的历史会话（后端未登录返回 401）
export interface MyChatSessionItem {
    id: string;
    title?: string | null;
    message_count: number;
    created_at: string;
    updated_at?: string | null;
}

export const getMyChatSessions = async (): Promise<MyChatSessionItem[]> => {
    // 401 = 未登录，吞掉后返回空列表，调用方按"没有历史"处理
    try {
        const response = await api.get('/chat/sessions');
        return response.data;
    } catch (e: any) {
        if (e?.response?.status === 401) return [];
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
