/**
 * 管理后台 Agentic-SAG2 只读深度知识工作台（主容器）
 * 保留只读沙箱 SSE、`?prefill=` 回填、500K 上下文、OCR/ASR、会话分组与社区只读审计；
 * Wave 17 新增：研究对话 Markdown 纪要导出、历史会话瞬时搜索、2026 高频研究快捷指令胶囊。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Copy, Download, Search, Sparkles, X } from 'lucide-react';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmDialog';
import { errorText } from '../utils/errors';
import { AgentSession, ContextUsage, getAgentSag2Status } from '../api/agent';
import { useChatAttachments } from '../components/chat/ChatComposerExtras';
import { AgentTurn } from '../components/agent/agentTypes';
import { useAgentSessions } from '../components/agent/useAgentSessions';
import { useAgentStream } from '../components/agent/useAgentStream';
import AgentSessionSidebar from '../components/agent/AgentSessionSidebar';
import AgentHeaderBar from '../components/agent/AgentHeaderBar';
import AgentMessageList from '../components/agent/AgentMessageList';
import AgentComposer from '../components/agent/AgentComposer';

export interface ResearchQuickPrompt { id: string; label: string; tag: string; prompt: string; }

export const AGENT_RESEARCH_QUICK_PROMPTS: ResearchQuickPrompt[] = [
  { id: 'mla-moe-90', label: '90+ MLA/MoE 殿堂论文盘点', tag: '架构', prompt: '盘点全站 90+ 殿堂级 MLA/MoE 论文核心结论，按 KV-Cache 压缩比、负载均衡策略与训练稳定性输出对比表并附站内引用链接。' },
  { id: 'rlhf-grpo-dapo', label: 'RLHF vs GRPO vs DAPO 演进', tag: '后训练', prompt: '对比站内 RLHF vs GRPO vs DAPO 演进脉络，梳理奖励建模、组内优势估计与长思维链防熵坍缩关键改动并附引用。' },
  { id: 'sag2-agent-arch', label: 'Agent 工程与 SAG2 多跳检索', tag: 'Agent', prompt: '梳理站内 Agent 工程架构、只读沙箱隔离与 SAG2 零向量超图多跳检索实践，总结核心权衡与高分热点出处。' },
  { id: 'curriculum-audit', label: '20 条教学专栏覆盖与缺口', tag: '专栏', prompt: '盘点全站一至四期 20 条 AI 系统教学专栏（236 讲）的已发布讲次覆盖度，归纳前置概念衔接并指出最值得补强的前沿工程案例。' },
];

export interface AgentResearchDigestOptions {
  session?: AgentSession | null;
  turns: AgentTurn[];
  includeThinking?: boolean;
  runtimeMode?: 'sandbox' | 'fallback' | null;
  contextUsage?: ContextUsage | null;
  exportedAt?: Date;
}

const formatDigestTimestamp = (ts?: number): string => {
  if (!ts || !Number.isFinite(ts)) return '—';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '—' : `${d.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
};

export function filterAgentSessions(sessions: AgentSession[], keyword: string): AgentSession[] {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return sessions;
  return sessions.filter((s) =>
    (s.title || '').toLowerCase().includes(kw) ||
    s.id.toLowerCase().includes(kw) ||
    (s.owner_username || s.username || '').toLowerCase().includes(kw) ||
    (s.owner_display_name || s.display_name || '').toLowerCase().includes(kw)
  );
}

/** 将当前多轮只读研究对话编译为结构化 Markdown 纪要（空对话返回空字符串） */
export function compileAgentResearchDigestMarkdown(options: AgentResearchDigestOptions): string {
  const { session, turns, includeThinking = true, runtimeMode, contextUsage, exportedAt } = options;
  if (!Array.isArray(turns) || turns.length === 0) return '';

  const now = exportedAt ?? new Date();
  const title = session?.title?.trim() || 'Agentic-SAG2 只读研究对话纪要';
  const modeLabel = runtimeMode === 'sandbox' ? '物理只读沙箱容器' : runtimeMode === 'fallback' ? '进程内只读模式' : '只读工作台';
  const lines: string[] = [
    `# ${title}`, '',
    `- **导出时间**：${now.toISOString()}`,
    `- **会话 ID**：\`${session?.id || 'unsaved-draft'}\``,
    `- **运行模式**：${modeLabel}`,
    `- **对话轮次**：${turns.length} 轮`,
    `- **深度思考块**：${includeThinking ? '已包含（折叠块）' : '已省略'}`,
  ];
  if (contextUsage && contextUsage.total_tokens > 0) {
    lines.push(`- **上下文用量**：${contextUsage.total_tokens.toLocaleString()} / ${contextUsage.max_context_tokens.toLocaleString()} tokens (${(contextUsage.usage_ratio * 100).toFixed(1)}%)`);
  }
  lines.push('', '---', '');

  turns.forEach((turn, idx) => {
    lines.push(`## 第 ${idx + 1} 轮 · ${formatDigestTimestamp(turn.at)}`, '', '### 研究提问', '', turn.user?.trim() || '（空提问）', '');
    if (turn.attachments?.length) {
      lines.push(`> 附件：${turn.attachments.map((a) => `${a.filename} (${a.kind})`).join('、')}`, '');
    }
    if (includeThinking && turn.thinking?.trim()) {
      lines.push('<details>', '<summary>深度思考过程（点击展开）</summary>', '', turn.thinking.trim(), '', '</details>', '');
    }

    const evidenceMap = new Map<string, { title: string; url: string; hop?: number; score?: number }>();
    const bridgeTerms = new Set<string>();
    const scorers = new Set<string>();
    for (const tr of turn.traces || []) {
      if (tr.scorer_backend) scorers.add(String(tr.scorer_backend));
      for (const bt of tr.activated_bridge_terms || []) {
        const term = typeof bt === 'string' ? bt : bt?.term;
        if (term) bridgeTerms.add(term);
      }
      for (const ev of tr.final_evidence || []) {
        if (!ev?.url) continue;
        const k = `${ev.url}|${ev.title || ''}`;
        if (!evidenceMap.has(k)) evidenceMap.set(k, { title: ev.title || ev.url, url: ev.url, hop: ev.hop, score: ev.score });
      }
    }

    if ((turn.tools?.length || 0) > 0 || evidenceMap.size > 0 || (turn.webResults?.length || 0) > 0) {
      lines.push('### 工具调用与 SAG2 语料溯源摘要', '');
      for (const tool of turn.tools || []) {
        const st = tool.ok === false || tool.status === 'error' ? 'ERROR' : 'OK';
        lines.push(`- 工具 \`${tool.name}\` [${st}]${tool.summary ? `：${tool.summary}` : ''}`);
      }
      if (scorers.size > 0 || bridgeTerms.size > 0) {
        const meta = [
          scorers.size > 0 ? `排序引擎 ${Array.from(scorers).join(', ')}` : '',
          bridgeTerms.size > 0 ? `桥接词：${Array.from(bridgeTerms).slice(0, 8).join(' / ')}` : '',
        ].filter(Boolean);
        lines.push(`- SAG2 超图：${meta.join('；')}`);
      }
      for (const ev of evidenceMap.values()) {
        const meta = [ev.hop ? `Hop-${ev.hop}` : '', typeof ev.score === 'number' ? `score=${ev.score.toFixed(2)}` : ''].filter(Boolean).join(', ');
        lines.push(`- 站内溯源：[${ev.title}](${ev.url})${meta ? `（${meta}）` : ''}`);
      }
      for (const web of turn.webResults || []) {
        if (web?.url) lines.push(`- 联网引用：[${web.title || web.url}](${web.url})`);
      }
      lines.push('');
    }

    lines.push('### 研读结论', '', turn.answer?.trim() || (turn.error ? `> 执行异常：${turn.error}` : '（暂无回复内容）'));
    if (typeof turn.elapsedMs === 'number' && turn.elapsedMs > 0) {
      lines.push('', `> 耗时：${(turn.elapsedMs / 1000).toFixed(1)}s`);
    }
    lines.push('', '---', '');
  });
  return `${lines.join('\n').trim()}\n`;
}

const triggerTextDownload = (filename: string, content: string, mime = 'text/markdown;charset=utf-8'): void => {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const autoGrowTextarea = (el: HTMLTextAreaElement | null) => {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
};

const AgentChat: React.FC = () => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const location = useLocation();
  const initialPrefillRef = useRef(Boolean(new URLSearchParams(window.location.search).get('prefill')?.trim()));

  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [input, setInput] = useState('');
  const [enableThinking, setEnableThinking] = useState(false);
  const [enableWebSearch, setEnableWebSearch] = useState(false);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [collapseVersion, setCollapseVersion] = useState(0);
  const [chainForceExpanded, setChainForceExpanded] = useState<boolean | null>(null);
  const [msgForceCollapsed, setMsgForceCollapsed] = useState<boolean | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem('agentchat-sidebar') === 'open');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sessionKeyword, setSessionKeyword] = useState('');
  const [includeThinkingExport, setIncludeThinkingExport] = useState(true);

  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const startNewRef = useRef<() => void>(() => {});
  const abortStreamRef = useRef<() => void>(() => {});

  const scrollToBottom = useCallback((smooth = true) => {
    const el = listRef.current;
    if (!el) return;
    if (!smooth || el.scrollHeight - el.scrollTop - el.clientHeight < 260) {
      if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
      else el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleSessionLoaded = useCallback(
    (payload: { turns: AgentTurn[]; contextUsage: ContextUsage | null; enableThinking?: boolean; enableWebSearch?: boolean }) => {
      setTurns(payload.turns); setContextUsage(payload.contextUsage);
      setAllCollapsed(false); setChainForceExpanded(null); setMsgForceCollapsed(null);
      if (typeof payload.enableThinking === 'boolean') setEnableThinking(payload.enableThinking);
      if (typeof payload.enableWebSearch === 'boolean') setEnableWebSearch(payload.enableWebSearch);
      requestAnimationFrame(() => scrollToBottom(false));
    },
    [scrollToBottom]
  );

  const {
    scope, setScope, sessions, sessionsLoading, batchDeleting, activeId, setActiveId, setActiveSessionDetail,
    activeSession, readOnlyAuditMode, sag2Status, setSag2Status, runtimeMode, setRuntimeMode, refreshSessions,
    loadSession, handleSwitchScope, handleDelete, handleBatchDeleteSelected, handleBatchDeleteBucket, handleRenameSession,
  } = useAgentSessions({
    confirm, showToast, onSessionLoaded: handleSessionLoaded,
    onStartNew: () => startNewRef.current(), onAbortStream: () => abortStreamRef.current(),
    onCloseMobileDrawer: () => setMobileDrawerOpen(false),
  });

  const {
    attachments, isDraggingOver, addFiles, removeAttachment, clearAttachments, handlePaste,
    handleDragOver, handleDragLeave, handleDrop, readyAttachmentIds, readyAttachmentItems,
    hasPendingAttachments, pendingAttachmentTokens,
  } = useChatAttachments({ sessionId: activeId, scope: 'agent', onToast: showToast });

  const { sending, handleSend, stop, abortStream } = useAgentStream({
    activeId, scope, readOnlyAuditMode, input, enableThinking, enableWebSearch, hasPendingAttachments,
    readyAttachmentIds, readyAttachmentItems, textareaRef, setInput, setTurns, setActiveId, setRuntimeMode,
    setContextUsage, clearAttachments, refreshSessions, scrollToBottom, showToast,
  });
  abortStreamRef.current = abortStream;

  useEffect(() => {
    const prev = document.title;
    document.title = 'Agentic-SAG2 只读知识工作台 · DevLog';
    return () => { document.title = prev; };
  }, []);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prevOverflow; window.removeEventListener('keydown', onKey); };
  }, [mobileDrawerOpen]);

  useEffect(() => { scrollToBottom(true); }, [turns, scrollToBottom]);

  useEffect(() => {
    (async () => {
      try {
        const [data, status] = await Promise.all([refreshSessions('mine'), getAgentSag2Status()]);
        if (status) {
          setSag2Status(status);
          if (status.mode === 'sandbox' || status.mode === 'fallback') setRuntimeMode(status.mode);
          else if (status.sandbox_healthy === true) setRuntimeMode('sandbox');
        }
        if (data.length > 0 && !initialPrefillRef.current) await loadSession(data[0].id, 'mine');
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
    if (scope !== 'mine') { setScope('mine'); void refreshSessions('mine'); }
    if (turns.length === 0 || scope === 'community' || activeId === null) {
      setActiveId(null); setActiveSessionDetail(null); setTurns([]); setContextUsage(null);
      setAllCollapsed(false); setChainForceExpanded(null); setMsgForceCollapsed(null);
    }
    setInput(prefill); setMobileDrawerOpen(false);
    showToast('已带入预填 Prompt，可直接发送或补充问题', 'info');
    params.delete('prefill');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    try { window.history.replaceState(window.history.state, '', nextUrl); } catch { /* ignore */ }
    requestAnimationFrame(() => {
      if (textareaRef.current) { textareaRef.current.focus(); autoGrowTextarea(textareaRef.current); }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const startNew = useCallback(() => {
    abortStream();
    if (scope === 'community') { setScope('mine'); void refreshSessions('mine'); }
    setActiveId(null); setActiveSessionDetail(null); setTurns([]); setInput(''); setContextUsage(null);
    setEnableThinking(false); setEnableWebSearch(false); setAllCollapsed(false);
    setChainForceExpanded(null); setMsgForceCollapsed(null); clearAttachments(); setMobileDrawerOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [abortStream, clearAttachments, refreshSessions, scope, setActiveId, setActiveSessionDetail, setScope]);
  startNewRef.current = startNew;

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((v) => { localStorage.setItem('agentchat-sidebar', v ? 'collapsed' : 'open'); return !v; });
  }, []);

  const handleToggleAllCollapse = useCallback(() => {
    setAllCollapsed((prev) => {
      const next = !prev;
      setChainForceExpanded(!next); setMsgForceCollapsed(next); setCollapseVersion((v) => v + 1);
      return next;
    });
  }, []);

  const handleSelectTemplate = useCallback((prompt: string) => {
    setInput(prompt);
    requestAnimationFrame(() => { textareaRef.current?.focus(); autoGrowTextarea(textareaRef.current); });
  }, []);

  const handleVoiceTranscript = useCallback((text: string) => {
    setInput((prev) => {
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      requestAnimationFrame(() => {
        if (textareaRef.current) { textareaRef.current.focus(); autoGrowTextarea(textareaRef.current); }
      });
      return next;
    });
  }, []);

  const handleCopy = useCallback(async (text: string, label: string) => {
    try { await navigator.clipboard.writeText(text); showToast(`${label}已复制`, 'success'); }
    catch { showToast('复制失败，请手动选中', 'error'); }
  }, [showToast]);

  const handleExportResearchDigest = useCallback((mode: 'download' | 'copy') => {
    const md = compileAgentResearchDigestMarkdown({
      session: activeSession, turns, includeThinking: includeThinkingExport, runtimeMode, contextUsage,
    });
    if (!md) { showToast('当前对话暂无可导出的研究记录', 'info'); return; }
    if (mode === 'copy') { void handleCopy(md, '研究对话纪要 (.md)'); return; }
    const slug = (activeSession?.title || activeSession?.id || 'research-digest').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 36);
    triggerTextDownload(`${slug || 'research-digest'}-${new Date().toISOString().slice(0, 10)}.md`, md);
    showToast('已导出当前研究对话纪要 (.md)', 'success');
  }, [activeSession, turns, includeThinkingExport, runtimeMode, contextUsage, handleCopy, showToast]);

  const filteredSessions = useMemo(() => filterAgentSessions(sessions, sessionKeyword), [sessions, sessionKeyword]);
  const docTotal = useMemo(() => {
    if (!sag2Status) return null;
    if (typeof sag2Status.total_documents === 'number') return sag2Status.total_documents;
    return sag2Status.doc_counts ? Object.values(sag2Status.doc_counts).reduce((s, n) => s + (Number(n) || 0), 0) : null;
  }, [sag2Status]);
  const passageTotal = sag2Status?.passage_count ?? sag2Status?.total_passages ?? null;

  return (
    <div className="h-[calc(100dvh-76px)] sm:h-[calc(100vh-80px)] w-full max-w-full min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex">
      <AgentSessionSidebar
        scope={scope} sessions={filteredSessions} sessionsLoading={sessionsLoading} activeId={activeId}
        sidebarOpen={sidebarOpen} mobileDrawerOpen={mobileDrawerOpen} batchDeleting={batchDeleting}
        onToggleSidebar={toggleSidebar} onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
        onSwitchScope={(s) => void handleSwitchScope(s)} onStartNew={startNew}
        onRefresh={() => void refreshSessions(scope)} onSelectSession={(id) => void loadSession(id, scope)}
        onDeleteSession={(id) => void handleDelete(id)} onRenameSession={handleRenameSession}
        onBatchDeleteSelected={handleBatchDeleteSelected} onBatchDeleteBucket={handleBatchDeleteBucket}
      />

      <main className="flex-1 flex flex-col min-w-0 max-w-full bg-slate-50/50 dark:bg-slate-950">
        <AgentHeaderBar
          activeSession={activeSession} turnsCount={turns.length} readOnlyAuditMode={readOnlyAuditMode}
          allCollapsed={allCollapsed} docTotal={docTotal} passageTotal={passageTotal} runtimeMode={runtimeMode}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)} onToggleAllCollapse={handleToggleAllCollapse}
          onDeleteActiveSession={(id) => void handleDelete(id)}
        />

        <div data-testid="agent-research-toolbar" className="px-3 sm:px-5 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text" value={sessionKeyword} onChange={(e) => setSessionKeyword(e.target.value)}
                data-testid="agent-session-quick-search" placeholder="快搜历史会话标题 / ID…"
                className="w-full h-7 pl-8 pr-7 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500"
              />
              {sessionKeyword && (
                <button type="button" onClick={() => setSessionKeyword('')} aria-label="清空会话搜索" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input type="checkbox" checked={includeThinkingExport} data-testid="agent-export-thinking-toggle"
                  onChange={(e) => setIncludeThinkingExport(e.target.checked)} className="h-3 w-3 rounded border-slate-300 text-sky-600 focus:ring-sky-500" />
                <span>含思考过程</span>
              </label>
              <button type="button" disabled={turns.length === 0} data-testid="agent-export-md-btn"
                onClick={() => handleExportResearchDigest('download')}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/80 dark:bg-sky-500/10 text-[11px] font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 disabled:opacity-40 transition-colors">
                <Download className="w-3 h-3" /><span>📥 导出当前研究对话纪要 (.md)</span>
              </button>
              <button type="button" disabled={turns.length === 0} data-testid="agent-copy-md-btn"
                onClick={() => handleExportResearchDigest('copy')}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors">
                <Copy className="w-3 h-3" /><span>复制纪要</span>
              </button>
            </div>
          </div>

          {sessionKeyword.trim() && (
            <div data-testid="agent-session-search-results" className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-400">命中 {filteredSessions.length} 条历史会话：</span>
              {filteredSessions.length === 0 ? <span className="text-slate-400">无匹配记录</span> : filteredSessions.slice(0, 6).map((s) => (
                <button key={s.id} type="button" onClick={() => void loadSession(s.id, scope)}
                  className={`px-2 py-0.5 rounded-md border truncate max-w-[200px] transition-colors ${s.id === activeId ? 'border-sky-400 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-medium' : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-sky-400'}`}>
                  {s.title || s.id}
                </button>
              ))}
            </div>
          )}

          {!readOnlyAuditMode && (
            <div data-testid="agent-quick-prompts" className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-400 dark:text-slate-500">
                <Sparkles className="w-3 h-3 text-sky-500" />2026 研究快令：
              </span>
              {AGENT_RESEARCH_QUICK_PROMPTS.map((item) => (
                <button key={item.id} type="button" data-testid={`quick-prompt-${item.id}`}
                  onClick={() => handleSelectTemplate(item.prompt)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950 hover:border-sky-400 dark:hover:border-sky-500 text-[11px] text-slate-600 dark:text-slate-300 hover:text-sky-700 dark:hover:text-sky-300 transition-colors">
                  <span className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold">{item.tag}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <AgentMessageList
          listRef={listRef} turns={turns} readOnlyAuditMode={readOnlyAuditMode}
          enableWebSearch={enableWebSearch} enableThinking={enableThinking}
          chainForceExpanded={chainForceExpanded} msgForceCollapsed={msgForceCollapsed}
          collapseVersion={collapseVersion} onSelectTemplate={handleSelectTemplate}
          onCopy={(text, label) => void handleCopy(text, label)}
        />

        <AgentComposer
          readOnlyAuditMode={readOnlyAuditMode} input={input} sending={sending}
          enableThinking={enableThinking} enableWebSearch={enableWebSearch}
          attachments={attachments} readyAttachmentCount={readyAttachmentIds.length}
          hasPendingAttachments={hasPendingAttachments} pendingAttachmentTokens={pendingAttachmentTokens}
          isDraggingOver={isDraggingOver} contextUsage={contextUsage} textareaRef={textareaRef}
          onInputChange={(val, el) => { setInput(val); autoGrowTextarea(el); }}
          onSelectTemplate={handleSelectTemplate} onToggleThinking={() => setEnableThinking((v) => !v)}
          onToggleWebSearch={() => setEnableWebSearch((v) => !v)} onAddFiles={addFiles}
          onRemoveAttachment={removeAttachment} onVoiceTranscript={handleVoiceTranscript}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void handleSend(); } }}
          onPaste={handlePaste} onDragOver={handleDragOver} onDragLeave={handleDragLeave}
          onDrop={handleDrop} onSend={() => void handleSend()} onStop={stop} onToast={showToast}
        />
      </main>
      {confirmDialog}
    </div>
  );
};

export default AgentChat;
