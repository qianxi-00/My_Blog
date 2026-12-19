import {
  AgentMessage,
  AgentSession,
  ChatAttachmentItem,
  ContextUsage,
  Sag2Trace,
  ToolTraceRecord,
  WebSearchResultItem,
  extractSag2Trace,
  extractWebResults,
  normalizeContextUsage,
  parseJsonField,
} from '../../api/agent';
import { ReasoningToolStep } from '../chat/ChatReasoningChain';
import { parseSessionDate } from '../../utils/sessionBuckets';

export interface AgentTurn {
  key: string;
  user: string;
  attachments?: ChatAttachmentItem[];
  answer: string;
  thinking: string;
  tools: ReasoningToolStep[];
  traces: Sag2Trace[];
  webResults: WebSearchResultItem[];
  mode?: 'sandbox' | 'fallback';
  streaming: boolean;
  error?: string;
  at: number;
  elapsedMs?: number;
}

export interface QuickTemplate {
  title: string;
  tag: string;
  description: string;
  prompt: string;
}

/** 100% 只读深度知识研读与盘点模板（零写/改/删指令） */
export const READONLY_TEMPLATES: QuickTemplate[] = [
  {
    title: '跨篇技术专题梳理',
    tag: '多跳综合',
    description: '跨越热点与专栏文章，自动关联隐含技术概念并输出演进脉络',
    prompt:
      '请使用 SAG2 多跳检索梳理站内关于 Agent 工程架构、长上下文与 KV-Cache 优化的相关热点和文章，整理成清晰的技术演进脉络并附上站内引用链接。',
  },
  {
    title: '教学专栏查漏补缺',
    tag: '课程盘点',
    description: '核查 5 条学习路径的已更讲次，识别值得补强的前置概念与实战',
    prompt:
      '请查阅站内教学专栏语料地图与已发布讲次，盘点当前 5 条教学路径的覆盖度，并指出哪些核心概念或工程实战案例还存在内容空白。',
  },
  {
    title: '近期社区问答与热点关联',
    tag: '读者洞察',
    description: '结合公开论坛讨论与前沿热点，提炼读者高频痛点与推荐阅读',
    prompt:
      '请关联分析近期站内公开论坛问答与高热度 AI 热点，总结读者最常遇到的技术卡点，并为每个问题匹配最相关的站内文章、热点与 Prompt 链接。',
  },
  {
    title: '全站内容结构盘点',
    tag: '只读统计',
    description: '基于脱敏统计快照与语料地图评估五大分类的内容分布与深度',
    prompt:
      '请读取脱敏站点统计快照与语料分布，按五大标准分类盘点全站文章、热点、提示词与论坛的内容结构、优势专题及薄弱环节（纯分析报告）。',
  },
];

export const AGENT_PROSE: string = [
  '[&>*]:first:mt-0 [&>*]:last:mb-0',
  'text-[14px] leading-[1.75] text-slate-700 dark:text-slate-200',
  '[&_p]:my-3',
  '[&_ul]:my-3 [&_ul]:pl-5 [&_li]:my-1.5 [&_li]:list-disc',
  '[&_ol]:my-3 [&_ol]:pl-5 [&_li]:my-1.5 [&_ol>li]:list-decimal',
  '[&_ul>li::marker]:text-slate-400 dark:[&_ul>li::marker]:text-slate-500',
  '[&_li>p]:my-1',
  '[&_h1]:mt-6 [&_h1]:mb-2.5 [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:text-slate-900 [&_h1]:dark:text-slate-50',
  '[&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h2]:dark:text-slate-50',
  '[&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-[14.5px] [&_h3]:font-semibold [&_h3]:text-slate-900 [&_h3]:dark:text-slate-100',
  '[&_code]:rounded [&_code]:bg-slate-100 [&_code]:dark:bg-slate-800 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[12.5px]',
  '[&_code]:font-mono [&_code]:text-indigo-700 [&_code]:dark:text-sky-300',
  '[&_code]:before:content-none [&_code]:after:content-none',
  '[&_pre]:my-3.5 [&_pre]:rounded-lg [&_pre]:bg-slate-950 [&_pre]:border [&_pre]:border-slate-800 [&_pre]:p-3.5 [&_pre]:overflow-x-auto',
  '[&_pre]:text-[12.5px] [&_pre]:leading-relaxed',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-slate-100 [&_pre_code]:text-[12.5px]',
  '[&_table]:my-3.5 [&_table]:w-full [&_table]:text-[13px] [&_table]:block [&_table]:overflow-x-auto',
  '[&_th]:px-3 [&_th]:py-2 [&_th]:bg-slate-50 [&_th]:dark:bg-slate-800/80',
  '[&_th]:font-semibold [&_th]:text-slate-700 [&_th]:dark:text-slate-200 [&_th]:text-left [&_th]:whitespace-nowrap [&_th]:border-b [&_th]:border-slate-200 [&_th]:dark:border-slate-700',
  '[&_td]:px-3 [&_td]:py-2 [&_td]:border-t [&_td]:border-slate-100 [&_td]:dark:border-slate-800',
  '[&_tr:nth-child(even)]:bg-slate-50/50 [&_tr:nth-child(even)]:dark:bg-slate-800/30',
  '[&_blockquote]:my-3.5 [&_blockquote]:border-l-2 [&_blockquote]:border-sky-500',
  '[&_blockquote]:pl-3.5 [&_blockquote]:text-slate-600 [&_blockquote]:dark:text-slate-400',
  '[&_hr]:my-5 [&_hr]:border-slate-200 [&_hr]:dark:border-slate-800',
  '[&_a]:text-sky-600 [&_a]:dark:text-sky-400 [&_a]:underline [&_a]:decoration-sky-400/50 [&_a]:underline-offset-2 hover:[&_a]:text-sky-700 dark:hover:[&_a]:text-sky-300',
  '[&_strong]:font-semibold [&_strong]:text-slate-900 [&_strong]:dark:text-slate-50',
  '[&_img]:my-3.5 [&_img]:rounded-lg',
].join(' ');

export const relTime = (iso?: string): string => {
  const dt = parseSessionDate(iso);
  if (!dt) return '';
  const diff = Date.now() - dt.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return dt.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
};

export const isSessionReadOnly = (session?: AgentSession | null): boolean =>
  Boolean(
    session &&
      (session.is_read_only_audit ||
        session.read_only ||
        session.source === 'community_chat' ||
        session.source === 'community')
  );

export const mergeUniqueWebResults = (
  prev: WebSearchResultItem[],
  next: WebSearchResultItem[]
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

export const inferToolKind = (
  rawName: string,
  explicitKind?: ReasoningToolStep['kind']
): ReasoningToolStep['kind'] => {
  if (explicitKind) return explicitKind;
  if (rawName.includes('web_')) return 'web';
  if (rawName.startsWith('sag2_')) return 'sag2';
  if (['Read', 'Grep', 'Glob', 'Bash'].includes(rawName)) return 'sandbox_tool';
  return 'tool';
};

/** 把后端保存的历史消息还原成 AgentTurn[]（兼容旧 tool_calls + 新 tool_trace / thinking_content / attachments / token_usage） */
export const buildTurnsFromMessages = (
  messages: AgentMessage[]
): { turns: AgentTurn[]; latestUsage: ContextUsage | null } => {
  const out: AgentTurn[] = [];
  let latestUsage: ContextUsage | null = null;
  const toolResult = new Map<string, { content: string; name: string }>();

  for (const m of messages) {
    if (m.role === 'tool' && m.tool_call_id) {
      toolResult.set(m.tool_call_id, { content: m.content || '', name: m.tool_name || '' });
    }
    const usage = normalizeContextUsage(m.token_usage ?? m.token_usage_json);
    if (usage) latestUsage = usage;
  }

  let current: AgentTurn | null = null;
  for (const m of messages) {
    if (m.role === 'user') {
      const parsedAtts =
        (Array.isArray(m.attachments) && m.attachments.length > 0
          ? m.attachments
          : parseJsonField<ChatAttachmentItem[]>(m.attachments_json)) || [];
      current = {
        key: `u-${m.id}`,
        user: m.content || '',
        attachments: parsedAtts.length > 0 ? parsedAtts : undefined,
        answer: '',
        thinking: '',
        tools: [],
        traces: [],
        webResults: [],
        streaming: false,
        at: new Date(m.created_at).getTime(),
      };
      out.push(current);
      continue;
    }
    if (!current) continue;

    if (m.role === 'tool') {
      const trace = extractSag2Trace(m.sag2_trace || m.content);
      if (trace) {
        const alreadyHas = current.tools.some((t) => t.id && t.id === m.tool_call_id);
        if (!alreadyHas) current.traces.push(trace);
      }
      const webRes = extractWebResults(m.content, m.tool_name || undefined);
      if (webRes.length > 0) {
        current.webResults = mergeUniqueWebResults(current.webResults, webRes);
      }
      continue;
    }

    if (m.role === 'assistant') {
      if (m.thinking_content) {
        current.thinking = current.thinking
          ? `${current.thinking}\n${m.thinking_content}`
          : m.thinking_content;
      }

      const directTrace = extractSag2Trace(m.sag2_trace);
      if (directTrace) current.traces.push(directTrace);

      // 1. 解析统一 tool_trace / tool_trace_json（新版前后台持久化格式）
      const traceRecords =
        (Array.isArray(m.tool_trace) && m.tool_trace.length > 0
          ? m.tool_trace
          : parseJsonField<ToolTraceRecord[]>(m.tool_trace_json)) || [];

      if (Array.isArray(traceRecords) && traceRecords.length > 0) {
        for (let idx = 0; idx < traceRecords.length; idx += 1) {
          const rec = traceRecords[idx];
          if (!rec || typeof rec !== 'object') continue;
          const rawName = String(rec.name || 'tool').replace(/^mcp__sag2__/, '');
          const argVal = rec.arguments ?? rec.input;
          const argStr =
            typeof argVal === 'string'
              ? argVal
              : argVal !== undefined && argVal !== null
                ? JSON.stringify(argVal)
                : undefined;
          const tr = extractSag2Trace(rec.sag2_trace ?? rec.result);
          if (tr) current.traces.push(tr);
          const wRes =
            Array.isArray(rec.web_results) && rec.web_results.length > 0
              ? rec.web_results
              : extractWebResults(rec.result, rawName);
          if (wRes.length > 0) {
            current.webResults = mergeUniqueWebResults(current.webResults, wRes);
          }
          current.tools.push({
            id: rec.tool_call_id || `tr-${m.id}-${idx}`,
            name: rawName,
            arguments: argStr,
            result: rec.result,
            summary: rec.summary,
            ok: rec.ok !== false,
            status: rec.ok === false ? 'error' : 'ok',
            kind: inferToolKind(rawName, rec.kind),
            sag2_trace: tr,
            web_results: wRes.length ? wRes : undefined,
          });
        }
      }

      // 2. 兼容历史 tool_calls 格式
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      if (calls.length > 0) {
        if (!m.thinking_content && m.content) {
          current.thinking += m.content;
        }
        for (const tc of calls) {
          const rawName = tc.function?.name || tc.name || '';
          const name = rawName.replace(/^mcp__sag2__/, '');
          const id = tc.id || `tc-${current.tools.length}`;
          if (current.tools.some((t) => t.id === id)) continue;
          const res = toolResult.get(id);
          let parsed: any;
          if (res) {
            try {
              parsed = JSON.parse(res.content);
            } catch {
              parsed = res.content;
            }
          }
          const trace = extractSag2Trace(parsed);
          if (trace) current.traces.push(trace);
          const wRes = extractWebResults(parsed, name);
          if (wRes.length > 0) {
            current.webResults = mergeUniqueWebResults(current.webResults, wRes);
          }
          current.tools.push({
            id,
            name,
            arguments:
              typeof tc.function?.arguments === 'string'
                ? tc.function.arguments
                : tc.function?.arguments
                  ? JSON.stringify(tc.function.arguments)
                  : undefined,
            result: parsed,
            ok: parsed && typeof parsed === 'object' ? parsed.ok !== false : true,
            status: parsed && typeof parsed === 'object' && parsed.ok === false ? 'error' : 'ok',
            kind: inferToolKind(name),
            sag2_trace: trace,
            web_results: wRes.length ? wRes : undefined,
          });
        }
      } else {
        current.answer = (current.answer || '') + (m.content || '');
      }
    }
  }
  return { turns: out, latestUsage };
};
