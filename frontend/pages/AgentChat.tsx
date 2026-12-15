/**
 * 管理后台 Agentic-SAG2 只读深度知识工作台
 *
 * 架构边界与升级能力：
 * - 后端经 Claude Code SDK 独立只读沙箱（或进程内只读 SAG2 回退引擎）执行，零写库工具；
 * - 统一检索与思考链路总胶囊（ChatReasoningChain）+ 单条消息折叠 + 顶部全部收起/展开；
 * - 深度思考开关 + 联网搜索开关（默认关闭）+ 实时 500K 上下文占用仪 + 多模态 OCR/ASR 上传 & 语音输入；
 * - 双页签侧栏：「我的工作台」（含管理员本人「前台同步」会话双向续聊）+「社区用户对话」（只读审计模式）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import {
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Eye,
  History,
  Layers,
  Lock,
  MessageSquare,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import MarkdownContent from '../components/MarkdownContent';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmDialog';
import { errorText } from '../utils/errors';
import {
  AgentMessage,
  AgentSag2Status,
  AgentSession,
  AgentSessionScope,
  AgentStreamEvent,
  ChatAttachmentItem,
  ContextUsage,
  Sag2Trace,
  ToolTraceRecord,
  WebSearchResultItem,
  batchDeleteAgentSessions,
  deleteAgentSession,
  extractSag2Trace,
  extractWebResults,
  getAgentSag2Status,
  getAgentSession,
  getAgentSessions,
  normalizeContextUsage,
  parseJsonField,
  renameAgentSession,
  sendAgentMessageStream,
} from '../api/agent';
import {
  AttachmentBadgeList,
  ChatReasoningChain,
  CollapsibleMessage,
  ReasoningToolStep,
} from '../components/chat/ChatReasoningChain';
import {
  ChatComposerExtras,
  formatCompactTokens,
  useChatAttachments,
} from '../components/chat/ChatComposerExtras';
import {
  SESSION_BUCKET_LABELS,
  SESSION_FILTER_OPTIONS,
  SessionBatchDeleteBucket,
  SessionTimeFilter,
  getLocalTzOffsetMinutes,
  groupSessionsByTime,
  parseSessionDate,
} from '../utils/sessionBuckets';

interface Turn {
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

interface QuickTemplate {
  title: string;
  tag: string;
  description: string;
  prompt: string;
}

/** 100% 只读深度知识研读与盘点模板（零写/改/删指令） */
const READONLY_TEMPLATES: QuickTemplate[] = [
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

const PROSE: string = [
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

const relTime = (iso?: string) => {
  const dt = parseSessionDate(iso);
  if (!dt) return '';
  const diff = Date.now() - dt.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return dt.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
};

const isSessionReadOnly = (session?: AgentSession | null): boolean =>
  Boolean(
    session &&
      (session.is_read_only_audit ||
        session.read_only ||
        session.source === 'community_chat' ||
        session.source === 'community')
  );

const mergeUniqueWebResults = (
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

const AgentChat: React.FC = () => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const location = useLocation();
  const initialPrefillRef = useRef(
    Boolean(new URLSearchParams(window.location.search).get('prefill')?.trim())
  );

  const [scope, setScope] = useState<AgentSessionScope>('mine');
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [timeFilter, setTimeFilter] = useState<SessionTimeFilter>('all');
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeSessionDetail, setActiveSessionDetail] = useState<AgentSession | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');
  const [sag2Status, setSag2Status] = useState<AgentSag2Status | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<'sandbox' | 'fallback' | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);

  // 双开关（默认均关闭）+ 实时 500K 上下文
  const [enableThinking, setEnableThinking] = useState(false);
  const [enableWebSearch, setEnableWebSearch] = useState(false);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);

  // 全局「全部收起 / 全部展开」控制
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [collapseVersion, setCollapseVersion] = useState(0);
  const [chainForceExpanded, setChainForceExpanded] = useState<boolean | null>(null);
  const [msgForceCollapsed, setMsgForceCollapsed] = useState<boolean | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(
    () => localStorage.getItem('agentchat-sidebar') === 'open'
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const toggleSidebar = () => {
    setSidebarOpen((v) => {
      localStorage.setItem('agentchat-sidebar', v ? 'collapsed' : 'open');
      return !v;
    });
  };

  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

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

  // ESC 关闭移动端会话抽屉 + 锁定滚动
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

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return sessions;
    return sessions.filter(
      (s) =>
        (s.title || '').toLowerCase().includes(kw) ||
        s.id.toLowerCase().includes(kw) ||
        (s.owner_username || s.username || '').toLowerCase().includes(kw) ||
        (s.owner_display_name || s.display_name || '').toLowerCase().includes(kw)
    );
  }, [sessions, keyword]);
  const groups = useMemo(() => groupSessionsByTime(filtered, timeFilter), [filtered, timeFilter]);
  const visibleDeletableIds = useMemo(
    () =>
      groups
        .flatMap((g) => g.items)
        .filter((s) => !isSessionReadOnly(s))
        .map((s) => s.id),
    [groups]
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) || activeSessionDetail,
    [sessions, activeId, activeSessionDetail]
  );

  const readOnlyAuditMode = useMemo(
    () => scope === 'community' || isSessionReadOnly(activeSession),
    [scope, activeSession]
  );

  const scrollToBottom = useCallback((smooth = true) => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 260;
    if (!smooth || nearBottom) {
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    }
  }, []);

  useEffect(() => {
    scrollToBottom(true);
  }, [turns, scrollToBottom]);

  const refreshSessions = useCallback(
    async (targetScope: AgentSessionScope = scope) => {
      setSessionsLoading(true);
      try {
        const data = await getAgentSessions({ scope: targetScope });
        setSessions(Array.isArray(data) ? data : []);
        return Array.isArray(data) ? data : [];
      } finally {
        setSessionsLoading(false);
      }
    },
    [scope]
  );

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label}已复制`, 'success');
    } catch {
      showToast('复制失败，请手动选中', 'error');
    }
  };

  /** 把后端保存的历史消息还原成 turns（兼容旧 tool_calls + 新 tool_trace / thinking_content / attachments / token_usage） */
  const buildTurns = useCallback(
    (messages: AgentMessage[]): { turns: Turn[]; latestUsage: ContextUsage | null } => {
      const out: Turn[] = [];
      let latestUsage: ContextUsage | null = null;
      const toolResult = new Map<string, { content: string; name: string }>();

      for (const m of messages) {
        if (m.role === 'tool' && m.tool_call_id) {
          toolResult.set(m.tool_call_id, { content: m.content || '', name: m.tool_name || '' });
        }
        const usage = normalizeContextUsage(m.token_usage ?? m.token_usage_json);
        if (usage) latestUsage = usage;
      }

      let current: Turn | null = null;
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
                kind:
                  rec.kind ||
                  (rawName.includes('web_')
                    ? 'web'
                    : rawName.startsWith('sag2_')
                      ? 'sag2'
                      : ['Read', 'Grep', 'Glob', 'Bash'].includes(rawName)
                        ? 'sandbox_tool'
                        : 'tool'),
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
                kind: name.includes('web_')
                  ? 'web'
                  : name.startsWith('sag2_')
                    ? 'sag2'
                    : ['Read', 'Grep', 'Glob', 'Bash'].includes(name)
                      ? 'sandbox_tool'
                      : 'tool',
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
    },
    []
  );

  const loadSession = useCallback(
    async (id: string, targetScope: AgentSessionScope = scope) => {
      try {
        const detail = await getAgentSession(id, targetScope);
        setActiveId(detail.id);
        setActiveSessionDetail(detail);
        const { turns: restoredTurns, latestUsage } = buildTurns(detail.messages || []);
        setTurns(restoredTurns);
        setAllCollapsed(false);
        setChainForceExpanded(null);
        setMsgForceCollapsed(null);
        if (latestUsage) {
          setContextUsage(latestUsage);
        } else if (detail.last_context_tokens && detail.last_context_tokens > 0) {
          setContextUsage({
            prompt_tokens: detail.last_context_tokens,
            completion_tokens: 0,
            total_tokens: detail.last_context_tokens,
            max_context_tokens: 500_000,
            usage_ratio: Math.min(1, detail.last_context_tokens / 500_000),
            estimated: true,
          });
        } else {
          setContextUsage(null);
        }
        if (typeof detail.enable_thinking === 'boolean') {
          setEnableThinking(detail.enable_thinking);
        }
        if (typeof detail.enable_web_search === 'boolean') {
          setEnableWebSearch(detail.enable_web_search);
        }
        setMobileDrawerOpen(false);
        requestAnimationFrame(() => scrollToBottom(false));
      } catch (error) {
        showToast(errorText(error, '加载会话失败'), 'error');
      }
    },
    [buildTurns, scope, scrollToBottom, showToast]
  );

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

    // 若当前无对话或处于社区只读审计视图，切入干净新草稿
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

    // 清理 URL 中的 prefill 参数，避免刷新页面重复填入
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
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const handleSwitchScope = async (nextScope: AgentSessionScope) => {
    if (nextScope === scope) return;
    abortRef.current?.abort();
    setScope(nextScope);
    setKeyword('');
    setTimeFilter('all');
    setBatchMode(false);
    setSelectedIds(new Set());
    setActiveId(null);
    setActiveSessionDetail(null);
    setTurns([]);
    setContextUsage(null);
    try {
      const data = await refreshSessions(nextScope);
      if (data.length > 0) {
        await loadSession(data[0].id, nextScope);
      }
    } catch (error) {
      showToast(errorText(error, '切换会话列表失败'), 'error');
    }
  };

  const startNew = () => {
    abortRef.current?.abort();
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
  };

  const handleToggleAllCollapse = () => {
    const nextCollapsed = !allCollapsed;
    setAllCollapsed(nextCollapsed);
    setChainForceExpanded(!nextCollapsed);
    setMsgForceCollapsed(nextCollapsed);
    setCollapseVersion((v) => v + 1);
  };

  const updateTurn = (key: string, patch: Partial<Turn>) =>
    setTurns((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  const handleSend = async (promptOverride?: string) => {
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
    setTemplatesOpen(false);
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
          switch (event.type) {
            case 'ready':
              if (!sessionId && event.data?.session_id) {
                setActiveId(event.data.session_id as string);
              }
              if (event.data?.mode === 'sandbox' || event.data?.mode === 'fallback') {
                setRuntimeMode(event.data.mode);
                updateTurn(key, { mode: event.data.mode });
              }
              if (Array.isArray(event.data?.attachments) && event.data.attachments.length > 0) {
                updateTurn(key, { attachments: event.data.attachments });
              }
              break;
            case 'thinking':
            case 'reasoning':
              setTurns((prev) =>
                prev.map((t) =>
                  t.key === key ? { ...t, thinking: t.thinking + (event.data?.content || '') } : t
                )
              );
              break;
            case 'text':
              setTurns((prev) =>
                prev.map((t) =>
                  t.key === key ? { ...t, answer: t.answer + (event.data?.content || '') } : t
                )
              );
              break;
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
                kind:
                  event.data?.kind ||
                  (rawName.includes('web_')
                    ? 'web'
                    : rawName.startsWith('sag2_')
                      ? 'sag2'
                      : ['Read', 'Grep', 'Glob', 'Bash'].includes(rawName)
                        ? 'sandbox_tool'
                        : 'tool'),
              };
              setTurns((prev) =>
                prev.map((t) => (t.key === key ? { ...t, tools: [...t.tools, item] } : t))
              );
              break;
            }
            case 'tool_result': {
              const trace = extractSag2Trace(event.data);
              const callId = event.data?.tool_call_id;
              const rawName = String(event.data?.name || '').replace(/^mcp__sag2__/, '');
              const webRes = extractWebResults(event.data, rawName);
              const ok = event.data?.ok !== false;
              setTurns((prev) =>
                prev.map((t) => {
                  if (t.key !== key) return t;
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
                  const nextTraces = trace ? [...t.traces, trace] : t.traces;
                  const nextWeb = webRes.length
                    ? mergeUniqueWebResults(t.webResults, webRes)
                    : t.webResults;
                  return { ...t, tools: nextTools, traces: nextTraces, webResults: nextWeb };
                })
              );
              break;
            }
            case 'sag2_trace': {
              const trace = extractSag2Trace(event.data);
              if (trace) {
                setTurns((prev) =>
                  prev.map((t) => (t.key === key ? { ...t, traces: [...t.traces, trace] } : t))
                );
              }
              break;
            }
            case 'web_results': {
              const webRes = extractWebResults(event.data, 'web_search_live');
              if (webRes.length > 0) {
                setTurns((prev) =>
                  prev.map((t) =>
                    t.key === key
                      ? { ...t, webResults: mergeUniqueWebResults(t.webResults, webRes) }
                      : t
                  )
                );
              }
              break;
            }
            case 'context_usage': {
              const usage = normalizeContextUsage(event.data);
              if (usage) setContextUsage(usage);
              break;
            }
            case 'error':
              updateTurn(key, { error: event.data?.message || 'Agent 调用失败' });
              break;
            case 'done': {
              if (event.data?.mode === 'sandbox' || event.data?.mode === 'fallback') {
                setRuntimeMode(event.data.mode);
              }
              const usage = normalizeContextUsage(event.data?.context_usage);
              if (usage) setContextUsage(usage);
              updateTurn(key, {
                streaming: false,
                mode: event.data?.mode || undefined,
                elapsedMs: Date.now() - startedAt,
              });
              const sid = event.data?.session_id as string;
              refreshSessions(scope).then(() => {
                if (sid) setActiveId(sid);
              });
              break;
            }
            default:
              break;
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
      updateTurn(key, {
        streaming: false,
        elapsedMs: Date.now() - startedAt,
        error: aborted ? '已停止生成' : errorText(error, '发送失败'),
      });
      if (!aborted) showToast(errorText(error, '发送失败'), 'error');
    } finally {
      abortRef.current = null;
      setSending(false);
      setTurns((prev) =>
        prev.map((t) =>
          t.key === key ? { ...t, streaming: false, elapsedMs: t.elapsedMs ?? Date.now() - startedAt } : t
        )
      );
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const autoGrow = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  };

  const handleVoiceTranscript = (text: string) => {
    setInput((prev) => {
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          autoGrow(textareaRef.current);
        }
      });
      return next;
    });
  };

  const handleDelete = async (id: string) => {
    const target = sessions.find((s) => s.id === id);
    if (isSessionReadOnly(target)) {
      showToast('社区用户对话为只读审计记录，不可删除', 'info');
      return;
    }
    const ok = await confirm({
      title: '删除对话记录',
      message:
        target?.source === 'frontend_sync'
          ? '该会话与前台小魄罗双向同步，删除后两边将同时移除。确定删除吗？'
          : '确定删除该只读研读会话记录吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteAgentSession(id);
      const data = await refreshSessions(scope);
      showToast('会话已删除', 'success');
      if (activeId === id) {
        if (data.length > 0) await loadSession(data[0].id, scope);
        else startNew();
      }
    } catch (error) {
      showToast(errorText(error, '删除失败'), 'error');
    }
  };

  const allVisibleSelected =
    visibleDeletableIds.length > 0 && visibleDeletableIds.every((id) => selectedIds.has(id));

  const toggleSelectSession = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleDeletableIds.forEach((id) => next.delete(id));
      } else {
        visibleDeletableIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleBatchDeleteSelected = async () => {
    if (scope === 'community') return;
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const ok = await confirm({
      title: '批量删除会话',
      message: `确定删除已勾选的 ${ids.length} 条会话吗？包含前台双向同步会话的将同时从两端移除，删除后无法恢复。`,
      confirmText: `删除 ${ids.length} 条`,
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await batchDeleteAgentSessions({
        session_ids: ids,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      const data = await refreshSessions(scope);
      setSelectedIds(new Set());
      setBatchMode(false);
      showToast(res.message || `已批量删除 ${res.deleted_count} 条会话`, 'success');
      if (activeId && deletedSet.has(activeId)) {
        if (data.length > 0) await loadSession(data[0].id, scope);
        else startNew();
      }
    } catch (error) {
      showToast(errorText(error, '批量删除失败'), 'error');
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleBatchDeleteBucket = async (bucket: SessionBatchDeleteBucket, countHint?: number) => {
    if (scope === 'community') return;
    const label = SESSION_BUCKET_LABELS[bucket];
    const ok = await confirm({
      title: `批量清理「${label}」`,
      message:
        countHint !== undefined
          ? `确定批量删除「${label}」中的 ${countHint} 条会话吗？（不会触碰社区用户只读会话，删除后无法恢复）`
          : `确定批量清理「${label}」中的全部会话吗？（不会触碰社区用户只读会话，删除后无法恢复）`,
      confirmText: '确认清理',
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await batchDeleteAgentSessions({
        bucket,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      const data = await refreshSessions(scope);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        deletedSet.forEach((id) => next.delete(id));
        return next;
      });
      showToast(res.message || `已清理 ${res.deleted_count} 条会话`, 'success');
      if (activeId && deletedSet.has(activeId)) {
        if (data.length > 0) await loadSession(data[0].id, scope);
        else startNew();
      }
    } catch (error) {
      showToast(errorText(error, '批量清理失败'), 'error');
    } finally {
      setBatchDeleting(false);
    }
  };

  const commitRename = async (id: string) => {
    const title = renamingText.trim();
    setRenamingId(null);
    if (!title) return;
    try {
      const updated = await renameAgentSession(id, title);
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...updated } : s)));
      if (activeSessionDetail?.id === id) {
        setActiveSessionDetail((prev) => (prev ? { ...prev, ...updated } : prev));
      }
    } catch (error) {
      showToast(errorText(error, '重命名失败'), 'error');
    }
  };

  const renderTurn = (turn: Turn) => {
    const hasChain =
      turn.thinking.trim().length > 0 ||
      turn.tools.length > 0 ||
      turn.traces.length > 0 ||
      turn.webResults.length > 0;

    return (
      <div key={turn.key} className="group/turn space-y-4">
        {/* 用户消息 */}
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-xl rounded-br-sm bg-slate-900 dark:bg-slate-100 px-4 py-2.5 text-white dark:text-slate-900 shadow-sm">
            {turn.attachments && turn.attachments.length > 0 && (
              <AttachmentBadgeList attachments={turn.attachments} inverted />
            )}
            <CollapsibleMessage
              content={turn.user}
              forceCollapsed={msgForceCollapsed}
              forceVersion={collapseVersion}
              inverted
              metaLabel={
                turn.attachments?.length ? `含 ${turn.attachments.length} 个附件` : undefined
              }
            >
              <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
                {turn.user}
              </div>
            </CollapsibleMessage>
          </div>
        </div>

        {/* 助手回答 */}
        <div className="flex gap-3">
          <div className="shrink-0 w-7 h-7 mt-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center border border-slate-800 dark:border-slate-200">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="flex-1 min-w-0 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3.5 space-y-3">
            {/* 统一检索与思考链路总胶囊（执行中展开，正文到达或完成后自动收起为 1 行摘要） */}
            {hasChain && (
              <ChatReasoningChain
                thinking={turn.thinking}
                toolSteps={turn.tools}
                sag2Traces={turn.traces}
                webResults={turn.webResults}
                isStreaming={turn.streaming}
                hasAnswerText={turn.answer.trim().length > 0}
                forceExpanded={chainForceExpanded}
                forceVersion={collapseVersion}
                elapsedMs={turn.elapsedMs}
              />
            )}

            {/* 最终正文（支持单条消息折叠/展开） */}
            {turn.answer ? (
              <CollapsibleMessage
                content={turn.answer}
                collapsible={!turn.streaming && (turn.answer.length > 160 || turn.answer.split('\n').length > 3)}
                forceCollapsed={msgForceCollapsed}
                forceVersion={collapseVersion}
                metaLabel={hasChain ? '含检索与思考链路' : undefined}
              >
                <div className="relative">
                  <MarkdownContent allowHtml={false} className={`!max-w-none ${PROSE}`}>
                    {turn.answer}
                  </MarkdownContent>
                  {turn.streaming ? (
                    <span className="inline-block w-[2px] h-4 bg-sky-500 animate-pulse align-middle ml-0.5" />
                  ) : (
                    <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        {readOnlyAuditMode
                          ? '社区只读审计快照'
                          : '只读沙箱输出 · 无数据修改'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copy(turn.answer, '回答')}
                        title="复制回答"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        复制
                      </button>
                    </div>
                  )}
                </div>
              </CollapsibleMessage>
            ) : (
              turn.streaming && (
                <div className="flex items-center gap-2 py-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="flex gap-1">
                    <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce" />
                    <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce [animation-delay:150ms]" />
                    <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce [animation-delay:300ms]" />
                  </span>
                  <span>
                    {enableWebSearch
                      ? '正在协同 SAG2 站内超图与实时联网检索…'
                      : enableThinking
                        ? '正在深度思考并检索 SAG2 站内语料…'
                        : '正在调用 SAG2 超图引擎并综合站内证据…'}
                  </span>
                </div>
              )
            )}

            {turn.error && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {turn.error}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderSessionListContent = (isMobile = false) => (
    <>
      <div className="p-3 space-y-2.5 border-b border-slate-200/80 dark:border-slate-800">
        {/* 2 页签切换：我的工作台 / 社区用户对话 */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200/70 dark:border-slate-800">
          <button
            type="button"
            onClick={() => void handleSwitchScope('mine')}
            className={`flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
              scope === 'mine'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <User className="w-3 h-3 shrink-0" />
            <span>我的工作台</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSwitchScope('community')}
            className={`flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
              scope === 'community'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Users className="w-3 h-3 shrink-0" />
            <span>社区用户对话</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {scope === 'mine' ? (
            <button
              type="button"
              onClick={startNew}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新建研读对话
            </button>
          ) : (
            <div className="flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">社区同步会话（只读）</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void refreshSessions(scope)}
            title="刷新会话列表"
            className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
          </button>
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              title="关闭"
              className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleSidebar}
              title="收起会话栏"
              className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={scope === 'community' ? '按标题或用户名搜索…' : '搜索历史会话…'}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-colors"
          />
        </div>

        {/* 时间分类筛选条（参考 DeepSeek 官网：今天 / 近7天 / 近1月 / 近1年） */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {SESSION_FILTER_OPTIONS.map((opt) => {
            const active = timeFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setTimeFilter(opt.key)}
                className={`shrink-0 px-2 py-1 rounded-md text-[10.5px] font-medium border transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* 批量管理入口与操作条（仅「我的工作台」，社区只读审计绝不出现删除入口） */}
        {scope === 'mine' && sessions.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setBatchMode((prev) => {
                    if (prev) setSelectedIds(new Set());
                    return !prev;
                  });
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                  batchMode
                    ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <CheckSquare className="w-3 h-3" />
                <span>{batchMode ? '退出批量' : '批量删除'}</span>
              </button>

              {timeFilter !== 'all' ? (
                <button
                  type="button"
                  disabled={batchDeleting || visibleDeletableIds.length === 0}
                  onClick={() =>
                    void handleBatchDeleteBucket(timeFilter, visibleDeletableIds.length)
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>清空{SESSION_BUCKET_LABELS[timeFilter]}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={batchDeleting}
                  onClick={() => void handleBatchDeleteBucket('empty_or_untitled')}
                  title="清理标题为“新对话”或空消息的无用会话"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40 transition-colors"
                >
                  <span>清理空会话</span>
                </button>
              )}
            </div>

            {batchMode && (
              <div className="flex items-center justify-between gap-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 px-2 py-1.5">
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                >
                  {allVisibleSelected ? (
                    <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <span>{allVisibleSelected ? '取消全选' : `全选 (${visibleDeletableIds.length})`}</span>
                </button>
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || batchDeleting}
                  onClick={() => void handleBatchDeleteSelected()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>删除 ({selectedIds.size})</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {groups.length === 0 && (
          <div className="text-center text-xs text-slate-400 dark:text-slate-500 py-10 px-2 space-y-2">
            <p>
              {sessionsLoading
                ? '正在加载会话…'
                : keyword || timeFilter !== 'all'
                  ? '当前筛选条件下暂无会话'
                  : scope === 'community'
                    ? '暂无已登录社区用户的同步对话'
                    : '暂无历史研读记录'}
            </p>
            {timeFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setTimeFilter('all')}
                className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                查看全部时间段
              </button>
            )}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.key} className="mb-3">
            <div className="group/hdr flex items-center justify-between gap-2 px-2 py-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                <span>{group.label}</span>
                <span className="font-mono text-[10px] opacity-75 tabular-nums">
                  {group.items.length}
                </span>
              </div>
              {scope === 'mine' && (
                <button
                  type="button"
                  disabled={batchDeleting}
                  onClick={() => void handleBatchDeleteBucket(group.key, group.items.length)}
                  title={`批量删除「${group.label}」内的全部会话`}
                  className="opacity-70 sm:opacity-0 sm:group-hover/hdr:opacity-100 focus:opacity-100 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-all"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                  <span>清空</span>
                </button>
              )}
            </div>
            <div className="space-y-0.5">
              {group.items.map((session) => {
                const isActive = session.id === activeId;
                const isFrontendSync = session.source === 'frontend_sync';
                const isReadOnly = isSessionReadOnly(session);
                const isChecked = selectedIds.has(session.id);
                const ownerLabel =
                  session.owner_display_name ||
                  session.owner_username ||
                  session.display_name ||
                  session.username;

                return (
                  <div
                    key={session.id}
                    className={`group relative rounded-lg transition-colors ${
                      batchMode && isChecked
                        ? 'bg-sky-50/90 dark:bg-sky-500/15 ring-1 ring-sky-400/60'
                        : isActive
                          ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    {renamingId === session.id ? (
                      <input
                        autoFocus
                        value={renamingText}
                        onChange={(e) => setRenamingText(e.target.value)}
                        onBlur={() => void commitRename(session.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename(session.id);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg border border-sky-500 outline-none"
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (batchMode && !isReadOnly) {
                              toggleSelectSession(session.id);
                            } else {
                              void loadSession(session.id, scope);
                            }
                          }}
                          className="w-full text-left px-2.5 py-2 flex items-start gap-2"
                        >
                          {batchMode && !isReadOnly && (
                            <span className="mt-0.5 shrink-0 text-slate-400">
                              {isChecked ? (
                                <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                              ) : (
                                <Square className="w-3.5 h-3.5" />
                              )}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 pr-10">
                              <span
                                className={`text-[12.5px] truncate ${
                                  isActive
                                    ? 'font-medium text-slate-900 dark:text-slate-50'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {session.title || '新对话'}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                              {isFrontendSync && (
                                <span className="inline-flex items-center rounded border border-sky-200/80 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-700 dark:text-sky-300">
                                  前台同步
                                </span>
                              )}
                              {isReadOnly && ownerLabel && (
                                <span className="inline-flex items-center gap-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600 dark:text-slate-300 max-w-[100px] truncate">
                                  @{ownerLabel}
                                </span>
                              )}
                              <span>{relTime(session.updated_at || session.created_at)}</span>
                              {session.message_count ? <span>· {session.message_count} 条</span> : null}
                              {session.last_context_tokens && session.last_context_tokens > 0 ? (
                                <span className="font-mono">
                                  · {formatCompactTokens(session.last_context_tokens)}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </button>
                        {!isReadOnly && !batchMode && (
                          <div className="absolute right-1.5 top-1.5 hidden group-hover:flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(session.id);
                                setRenamingText(session.title || '');
                              }}
                              title="重命名"
                              className="p-1 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(session.id)}
                              title="删除"
                              className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );

  // 语料统计数字
  const docTotal = useMemo(() => {
    if (!sag2Status) return null;
    if (typeof sag2Status.total_documents === 'number') return sag2Status.total_documents;
    if (sag2Status.doc_counts) {
      return Object.values(sag2Status.doc_counts).reduce((sum, n) => sum + (Number(n) || 0), 0);
    }
    return null;
  }, [sag2Status]);

  const passageTotal = sag2Status?.passage_count ?? sag2Status?.total_passages ?? null;
  const activeOwnerName =
    activeSession?.owner_display_name ||
    activeSession?.owner_username ||
    activeSession?.display_name ||
    activeSession?.username;

  return (
    <div className="h-[calc(100dvh-76px)] sm:h-[calc(100vh-80px)] w-full max-w-full min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex">
      {/* 桌面端会话侧栏 */}
      <aside
        className={`hidden md:flex ${
          sidebarOpen ? 'w-68 lg:w-72' : 'w-14'
        } shrink-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex-col transition-all duration-200 overflow-hidden`}
      >
        {sidebarOpen ? (
          renderSessionListContent(false)
        ) : (
          <div className="p-2 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={toggleSidebar}
              title="展开会话栏"
              className="w-9 h-9 flex items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={startNew}
              title="新建研读对话"
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        )}
      </aside>

      {/* 移动端会话抽屉（Portal 到 document.body） */}
      {mobileDrawerOpen &&
        createPortal(
          <div className="fixed inset-0 z-[70] flex md:hidden">
            <div
              className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <div className="relative z-10 w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
              {renderSessionListContent(true)}
            </div>
          </div>,
          document.body
        )}

      {/* 右侧主工作台 */}
      <main className="flex-1 flex flex-col min-w-0 max-w-full bg-slate-50/50 dark:bg-slate-950">
        {/* 顶部安全与引擎状态栏 */}
        <header className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shrink-0 space-y-2">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="md:hidden shrink-0 p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="历史会话"
            >
              <History className="w-4 h-4" />
            </button>

            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate max-w-full">
                  {activeSession?.title || (turns.length ? '只读知识研读' : 'Agentic-SAG2 只读知识工作台')}
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25 shrink-0 whitespace-nowrap">
                  <Lock className="w-2.5 h-2.5" />
                  只读隔离
                </span>
                {activeSession?.source === 'frontend_sync' && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25 shrink-0 whitespace-nowrap">
                    前台同步
                  </span>
                )}
              </div>
              <p className="text-[11px] sm:text-[11.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Claude Code SDK · 只读沙箱已隔离 · SAG2 零向量超图引擎 · 500K 上下文
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* 顶部全局「全部收起 / 全部展开」 */}
              {turns.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleAllCollapse}
                  title={allCollapsed ? '展开全部链路与消息' : '收起全部链路与长消息'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors"
                >
                  {allCollapsed ? (
                    <>
                      <ChevronsUpDown className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span className="hidden sm:inline">全部展开</span>
                    </>
                  ) : (
                    <>
                      <ChevronsDownUp className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      <span className="hidden sm:inline">全部收起</span>
                    </>
                  )}
                </button>
              )}

              {(docTotal !== null || passageTotal !== null) && (
                <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                  <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  {docTotal !== null && <span>{docTotal.toLocaleString()} 篇语料</span>}
                  {docTotal !== null && passageTotal !== null && (
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                  )}
                  {passageTotal !== null && <span>{passageTotal.toLocaleString()} 证据块</span>}
                </span>
              )}

              {runtimeMode && (
                <span
                  className={`hidden sm:inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-medium ${
                    runtimeMode === 'sandbox'
                      ? 'border-emerald-200/80 bg-emerald-50/70 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'
                      : 'border-amber-200/80 bg-amber-50/70 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      runtimeMode === 'sandbox' ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  {runtimeMode === 'sandbox' ? '沙箱容器在线' : '进程内只读模式'}
                </span>
              )}

              {activeSession && !readOnlyAuditMode && (
                <button
                  type="button"
                  onClick={() => void handleDelete(activeSession.id)}
                  title="删除当前会话"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* 社区用户只读审计横幅 */}
          {readOnlyAuditMode && activeSession && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/90 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="font-semibold">只读审计模式 · 不可代发消息</span>
                {activeOwnerName && (
                  <span className="text-amber-700/90 dark:text-amber-300/90 truncate">
                    （所属用户：@{activeOwnerName}）
                  </span>
                )}
              </div>
              {activeSession.last_context_tokens ? (
                <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                  上下文 {formatCompactTokens(activeSession.last_context_tokens)} / 500K
                </span>
              ) : null}
            </div>
          )}
        </header>

        {/* 对话流区 */}
        <div ref={listRef} className="flex-1 overflow-y-auto">
          {turns.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center px-5 py-10">
              {readOnlyAuditMode ? (
                <div className="text-center space-y-2 max-w-md">
                  <Users className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700" />
                  <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                    社区用户同步对话审计
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    在左侧选择任意一位已登录社区用户的同步会话，即可只读查看完整对话、上传附件、SAG2 检索链路与上下文用量。
                  </p>
                </div>
              ) : (
                <div className="max-w-2xl w-full space-y-6">
                  <div className="text-center space-y-2.5">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                      <span>物理级只读沙箱 · 多模态 OCR/ASR · 深度思考 / 联网双开关</span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                      全站知识库深度研读工作台
                    </h2>
                    <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                      基于 SAG2 零向量局部超图检索，支持图片/PDF 版面解析、语音输入、500K 长上下文统计，并与前台小魄罗双向同步。
                    </p>
                  </div>

                  {/* 只读快捷指令模板 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {READONLY_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.title}
                        type="button"
                        onClick={() => {
                          setInput(tpl.prompt);
                          requestAnimationFrame(() => {
                            textareaRef.current?.focus();
                            autoGrow(textareaRef.current);
                          });
                        }}
                        className="group text-left p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-400/80 dark:hover:border-sky-600 hover:shadow-sm transition-all space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                            {tpl.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                            {tpl.tag}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                          {tpl.description}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="px-4 sm:px-6 py-6 space-y-7 max-w-4xl mx-auto">
              {turns.map(renderTurn)}
            </div>
          )}
        </div>

        {/* 底部输入栏（社区只读审计模式下隐藏输入框，展示只读提示） */}
        {readOnlyAuditMode ? (
          <div className="border-t border-slate-200/80 dark:border-slate-800 px-4 sm:px-6 py-3 shrink-0 bg-slate-50/90 dark:bg-slate-900/90 text-center text-xs text-slate-500 dark:text-slate-400">
            只读审计模式 · 不可代发消息（如需继续提问，请切回左侧「我的工作台」）
          </div>
        ) : (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="border-t border-slate-200/80 dark:border-slate-800 px-3 sm:px-6 py-2.5 sm:py-3 shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md"
          >
            <div className="max-w-4xl mx-auto min-w-0 space-y-2">
              {/* 快捷只读模板条 */}
              {templatesOpen && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pb-1">
                  {READONLY_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.title}
                      type="button"
                      onClick={() => {
                        setInput(tpl.prompt);
                        setTemplatesOpen(false);
                        requestAnimationFrame(() => {
                          textareaRef.current?.focus();
                          autoGrow(textareaRef.current);
                        });
                      }}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-sky-400 dark:hover:border-sky-600 text-left text-xs text-slate-700 dark:text-slate-200 transition-colors min-w-0"
                    >
                      <span className="font-medium truncate">{tpl.title}</span>
                      <span className="text-[10px] text-slate-400 shrink-0">{tpl.tag}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* 双开关 + 附件芯片 + 麦克风语音 + 500K 上下文仪 */}
              <div className="min-w-0">
                <ChatComposerExtras
                  enableThinking={enableThinking}
                  onToggleThinking={() => setEnableThinking((v) => !v)}
                  enableWebSearch={enableWebSearch}
                  onToggleWebSearch={() => setEnableWebSearch((v) => !v)}
                  attachments={attachments}
                  onAddFiles={addFiles}
                  onRemoveAttachment={removeAttachment}
                  onVoiceTranscript={handleVoiceTranscript}
                  contextUsage={contextUsage}
                  pendingAttachmentTokens={pendingAttachmentTokens}
                  disabled={sending}
                  onToast={showToast}
                  leftSlot={
                    <button
                      type="button"
                      onClick={() => setTemplatesOpen((v) => !v)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-sky-400 dark:hover:border-sky-600 transition-colors shrink-0"
                    >
                      <MessageSquare className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                      只读模板
                      <ChevronDown
                        className={`w-3 h-3 transition-transform ${templatesOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                  }
                />
              </div>

              {/* 输入框主体（支持 Ctrl+V 粘贴截图与拖拽文件） */}
              <div
                className={`rounded-xl border transition-all min-w-0 ${
                  isDraggingOver
                    ? 'border-sky-500 ring-2 ring-sky-500/25 bg-sky-50/40 dark:bg-sky-950/30'
                    : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/15'
                }`}
              >
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    autoGrow(e.target);
                  }}
                  onKeyDown={onKeyDown}
                  onPaste={handlePaste}
                  rows={1}
                  placeholder={
                    isDraggingOver
                      ? '松手即可上传图片 / PDF / 文档 / 音频…'
                      : '输入研读问题，或粘贴截图 / 拖拽文件…（Enter 发送）'
                  }
                  className="w-full px-3 sm:px-3.5 pt-2.5 sm:pt-3 pb-1.5 bg-transparent text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none resize-none max-h-[180px]"
                />
                <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pl-3 sm:pl-3.5 min-w-0">
                  <span className="min-w-0 flex-1 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                    {hasPendingAttachments
                      ? '附件正在解析，就绪后即可发送…'
                      : '只读沙箱 · OCR / ASR · 500K 上下文'}
                  </span>

                  {sending ? (
                    <button
                      type="button"
                      onClick={stop}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors shrink-0"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      停止
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSend()}
                      disabled={
                        hasPendingAttachments ||
                        (!input.trim() && readyAttachmentIds.length === 0)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium transition-colors shrink-0"
                    >
                      发送
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {confirmDialog}
    </div>
  );
};

export default AgentChat;
