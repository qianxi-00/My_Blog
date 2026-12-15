/**
 * 管理后台 Agentic-SAG2 只读深度知识工作台
 *
 * 架构边界：
 * - 后端经 Claude Code SDK 独立只读沙箱（或进程内只读 SAG2 回退引擎）执行；
 * - 零写库工具、零 SQL 执行、零业务数据变更；
 * - 内联可视化展示 SAG2 五阶段局部超图多跳检索轨迹（Hop 1 → 桥接词激活 → Hop 2 → 站内可点击引用卡）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  FileSearch,
  FolderSearch,
  GitBranch,
  History,
  Layers,
  Lock,
  MessageSquare,
  Network,
  Pencil,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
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
  AgentStreamEvent,
  Sag2BridgeTerm,
  Sag2Trace,
  deleteAgentSession,
  extractSag2Trace,
  getAgentSag2Status,
  getAgentSession,
  getAgentSessions,
  normalizeSitePath,
  renameAgentSession,
  sendAgentMessageStream,
} from '../api/agent';

interface ToolEvent {
  id: string;
  name: string;
  arguments?: string;
  result?: any;
  summary?: string;
  ok?: boolean;
  kind?: 'sag2' | 'sandbox_tool' | 'tool' | 'skill';
  sag2_trace?: Sag2Trace | null;
}

interface Turn {
  key: string;
  user: string;
  answer: string;
  thinking: string;
  tools: ToolEvent[];
  traces: Sag2Trace[];
  mode?: 'sandbox' | 'fallback';
  streaming: boolean;
  error?: string;
  at: number;
}

/** 只读 SAG2 & 沙箱工具可读名称映射（零写库工具） */
const TOOL_META: Record<string, { label: string; category: string }> = {
  sag2_search: { label: 'SAG2 多跳超图检索', category: 'SAG2' },
  sag2_read_document: { label: '读取脱敏文档全文', category: 'SAG2' },
  sag2_corpus_map: { label: '语料结构地图', category: 'SAG2' },
  sag2_site_analytics: { label: '脱敏站点统计快照', category: 'SAG2' },
  Read: { label: '只读文件查阅 (Read)', category: '沙箱只读' },
  Grep: { label: '全文正则检索 (Grep)', category: '沙箱只读' },
  Glob: { label: '文档树匹配 (Glob)', category: '沙箱只读' },
  Bash: { label: '只读验算沙箱 (Bash)', category: '沙箱只读' },
};

const DOC_TYPE_META: Record<string, { label: string; className: string }> = {
  hotspot: {
    label: '热点',
    className:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  hot_topic: {
    label: '热点',
    className:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  article: {
    label: '文章',
    className:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
  },
  prompt: {
    label: 'Prompt',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
  forum: {
    label: '论坛',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  thread: {
    label: '论坛',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
};

const ARG_LABELS: Record<string, string> = {
  question: '检索问题',
  query: '检索词',
  doc_type: '文档类型',
  doc_types: '文档范围',
  doc_id: '文档 ID',
  category: '分类',
  series_key: '教学专栏',
  limit: '条数',
  offset: '偏移',
  top_k: '召回上限',
  sort_by: '排序方式',
  pattern: '匹配模式',
  path: '只读路径',
  file_path: '只读文件',
};

const humanizeKey = (key: string): string => {
  if (ARG_LABELS[key]) return ARG_LABELS[key];
  const spaced = key.replace(/_/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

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

const normalizeBridgeTerm = (item: Sag2BridgeTerm | string): Sag2BridgeTerm => {
  if (typeof item === 'string') return { term: item };
  return item;
};

const formatScorerBadge = (trace: Sag2Trace): { label: string; toneClass: string } => {
  const backend = (trace.scorer_backend || '').toLowerCase();
  const ms = typeof trace.latency_ms === 'number' ? ` · ${Math.round(trace.latency_ms)}ms` : '';
  if (backend.includes('jev')) {
    return {
      label: `Jev 1.13 Free${ms}`,
      toneClass:
        'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    };
  }
  if (backend.includes('llm') || backend.includes('rank')) {
    return {
      label: `LLM Output-Rank${ms}`,
      toneClass:
        'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
    };
  }
  return {
    label: `BM25 词法评分${ms}`,
    toneClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  };
};

const formatScore = (score?: number): string => {
  if (typeof score !== 'number' || Number.isNaN(score)) return '-';
  return score.toFixed(2);
};

/**
 * SAG2 多跳超图证据轨迹卡片（可折叠 + 桥接词高亮交互 + React Router 站内引用跳转）
 */
const Sag2TraceCard: React.FC<{ trace: Sag2Trace; index: number; defaultOpen?: boolean }> = ({
  trace,
  index,
  defaultOpen = true,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [selectedBridge, setSelectedBridge] = useState<string | null>(null);

  const scorer = formatScorerBadge(trace);
  const hop1Seeds = trace.hop1_seeds || [];
  const bridgeTerms = useMemo(
    () => (trace.activated_bridge_terms || []).map(normalizeBridgeTerm).filter((b) => b.term),
    [trace.activated_bridge_terms]
  );
  const hop2Discoveries = trace.hop2_discoveries || [];
  const finalEvidence = trace.final_evidence || [];

  // 合并站内引用（按 url 去重，优先保留高分项与 hop 标记）
  const citations = useMemo(() => {
    const map = new Map<
      string,
      {
        url: string;
        title: string;
        doc_type: string;
        score?: number;
        hop?: number;
        bridge_term?: string | null;
      }
    >();
    const pushItem = (item: {
      url?: string;
      title?: string;
      doc_type?: string;
      score?: number;
      hop?: number;
      bridge_term?: string | null;
    }) => {
      if (!item.url) return;
      const path = normalizeSitePath(item.url);
      const existing = map.get(path);
      if (!existing || (item.score ?? 0) > (existing.score ?? 0)) {
        map.set(path, {
          url: path,
          title: item.title || path,
          doc_type: (item.doc_type || 'article').toLowerCase(),
          score: item.score,
          hop: item.hop,
          bridge_term: item.bridge_term,
        });
      }
    };
    if (finalEvidence.length > 0) {
      finalEvidence.forEach((e) => pushItem(e));
    } else {
      hop1Seeds.forEach((s) => pushItem({ ...s, hop: 1 }));
      hop2Discoveries.forEach((d) => pushItem({ ...d, hop: 2 }));
    }
    return Array.from(map.values()).slice(0, 12);
  }, [finalEvidence, hop1Seeds, hop2Discoveries]);

  const hop1Count = trace.hop1_count ?? hop1Seeds.length;
  const hop2Count = trace.hop2_count ?? hop2Discoveries.length;

  return (
    <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors"
      >
        <ChevronRight
          className={`w-3.5 h-3.5 text-slate-400 transition-transform shrink-0 ${open ? 'rotate-90' : ''}`}
        />
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
          <Network className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          SAG2 多跳证据轨迹{index > 0 ? ` #${index + 1}` : ''}
        </span>
        {trace.query && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
            「{trace.query}」
          </span>
        )}
        <span
          title={trace.fallback_reason ? `降级原因: ${trace.fallback_reason}` : undefined}
          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums ${scorer.toneClass}`}
        >
          {scorer.label}
        </span>
        <span className="ml-auto flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          <span>H1 {hop1Count}→{hop1Seeds.length}</span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span>桥接词 {bridgeTerms.length}</span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span>H2 +{hop2Discoveries.length || hop2Count}</span>
        </span>
      </button>

      {open && (
        <div className="px-3.5 pb-3.5 pt-2.5 space-y-3 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/50">
          {/* Step 1: Hop 1 BM25 候选 -> 证据链种子 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                  1
                </span>
                Hop 1 词法候选 ({hop1Count}) → 判分种子 ({hop1Seeds.length})
              </span>
              {trace.query_terms && trace.query_terms.length > 0 && (
                <span className="text-[10.5px] text-slate-400 dark:text-slate-500 truncate max-w-[260px]">
                  查询词: {trace.query_terms.slice(0, 6).join(' / ')}
                </span>
              )}
            </div>
            {hop1Seeds.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {hop1Seeds.slice(0, 6).map((seed, idx) => {
                  const typeMeta = DOC_TYPE_META[(seed.doc_type || '').toLowerCase()] || DOC_TYPE_META.article;
                  return (
                    <Link
                      key={`${seed.passage_id}-${idx}`}
                      to={normalizeSitePath(seed.url)}
                      className="group flex items-center gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 px-2.5 py-1.5 hover:border-sky-300 dark:hover:border-sky-700 hover:bg-sky-50/40 dark:hover:bg-sky-950/30 transition-colors"
                    >
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-medium ${typeMeta.className}`}
                      >
                        {typeMeta.label}
                      </span>
                      <span className="text-xs text-slate-700 dark:text-slate-200 group-hover:text-sky-700 dark:group-hover:text-sky-300 truncate flex-1">
                        {seed.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatScore(seed.score)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-slate-400 dark:text-slate-500">无首轮种子命中</div>
            )}
          </div>

          {/* Step 2: 局部超图激活桥接词 */}
          {bridgeTerms.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-indigo-50 dark:bg-indigo-500/15 text-[10px] font-mono text-indigo-700 dark:text-indigo-300">
                    2
                  </span>
                  激活超图桥接词 ({bridgeTerms.length})
                </span>
                {selectedBridge ? (
                  <button
                    type="button"
                    onClick={() => setSelectedBridge(null)}
                    className="text-[10.5px] text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    取消高亮「{selectedBridge}」
                  </button>
                ) : (
                  <span className="text-[10.5px] text-slate-400 dark:text-slate-500">
                    点击桥接词可高亮关联二跳召回
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {bridgeTerms.map((bt) => {
                  const active = selectedBridge === bt.term;
                  return (
                    <button
                      key={bt.term}
                      type="button"
                      onClick={() => setSelectedBridge(active ? null : bt.term)}
                      title={
                        [
                          bt.activation !== undefined ? `激活度 ${bt.activation.toFixed(2)}` : null,
                          bt.idf !== undefined ? `IDF ${bt.idf.toFixed(2)}` : null,
                          bt.df !== undefined ? `DF ${bt.df}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || bt.term
                      }
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-indigo-500 bg-indigo-600 text-white dark:border-sky-400 dark:bg-sky-500 dark:text-slate-950'
                          : 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 hover:border-indigo-300 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-300 dark:hover:border-indigo-400/50'
                      }`}
                    >
                      <GitBranch className="w-2.5 h-2.5 opacity-75" />
                      <span>{bt.term}</span>
                      {typeof bt.idf === 'number' && (
                        <span className={`font-mono text-[10px] tabular-nums ${active ? 'opacity-90' : 'opacity-65'}`}>
                          {bt.idf.toFixed(1)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 3: Hop 2 二跳新发现 */}
          {hop2Discoveries.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-sky-50 dark:bg-sky-500/15 text-[10px] font-mono text-sky-700 dark:text-sky-300">
                  3
                </span>
                Hop 2 跨篇新召回 ({hop2Discoveries.length})
              </div>
              <div className="space-y-1">
                {hop2Discoveries.slice(0, 8).map((item, idx) => {
                  const matched = !!selectedBridge && item.bridge_term === selectedBridge;
                  const dimmed = !!selectedBridge && !matched;
                  const typeMeta = DOC_TYPE_META[(item.doc_type || '').toLowerCase()] || DOC_TYPE_META.article;
                  return (
                    <Link
                      key={`${item.passage_id}-${idx}`}
                      to={normalizeSitePath(item.url)}
                      className={`group flex items-center gap-2 rounded-lg border px-2.5 py-1.5 transition-all ${
                        matched
                          ? 'border-sky-400 bg-sky-50/90 dark:border-sky-500 dark:bg-sky-500/15 ring-1 ring-sky-400/30'
                          : dimmed
                            ? 'border-slate-200/60 dark:border-slate-800/60 opacity-45 hover:opacity-100'
                            : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 hover:border-sky-300 dark:hover:border-sky-700'
                      }`}
                    >
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-medium ${typeMeta.className}`}
                      >
                        {typeMeta.label}
                      </span>
                      <span className="text-xs text-slate-700 dark:text-slate-200 group-hover:text-sky-700 dark:group-hover:text-sky-300 truncate flex-1">
                        {item.title}
                      </span>
                      {item.bridge_term && (
                        <span className="shrink-0 rounded bg-indigo-50 dark:bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                          via {item.bridge_term}
                        </span>
                      )}
                      <span className="shrink-0 font-mono text-[10.5px] font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                        +{formatScore(item.score)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 4: 最终站内可点击引用卡 */}
          {citations.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                站内证据引用 ({citations.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {citations.map((cit) => {
                  const typeMeta = DOC_TYPE_META[cit.doc_type] || DOC_TYPE_META.article;
                  const matched = !!selectedBridge && cit.bridge_term === selectedBridge;
                  return (
                    <Link
                      key={cit.url}
                      to={cit.url}
                      className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                        matched
                          ? 'border-sky-400 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-500/15'
                          : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-300 dark:hover:border-sky-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${typeMeta.className}`}
                          >
                            {typeMeta.label}
                          </span>
                          {cit.hop && (
                            <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                              Hop {cit.hop}
                            </span>
                          )}
                          {typeof cit.score === 'number' && (
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                              {formatScore(cit.score)}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                          {cit.title}
                        </div>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-sky-500 shrink-0 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const groupSessions = (sessions: AgentSession[]) => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);
  const startOf7 = new Date(startOfToday);
  startOf7.setDate(startOf7.getDate() - 6);

  const groups: { label: string; items: AgentSession[] }[] = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '近 7 天', items: [] },
    { label: '更早', items: [] },
  ];

  for (const s of sessions) {
    const t = new Date(s.updated_at || s.created_at).getTime();
    if (t >= startOfToday.getTime()) groups[0].items.push(s);
    else if (t >= startOfYesterday.getTime()) groups[1].items.push(s);
    else if (t >= startOf7.getTime()) groups[2].items.push(s);
    else groups[3].items.push(s);
  }
  return groups.filter((g) => g.items.length > 0);
};

const relTime = (iso?: string) => {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(iso).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
};

const AgentChat: React.FC = () => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();

  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [keyword, setKeyword] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingText, setRenamingText] = useState('');
  const [sag2Status, setSag2Status] = useState<AgentSag2Status | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<'sandbox' | 'fallback' | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);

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
      (s) => (s.title || '').toLowerCase().includes(kw) || s.id.toLowerCase().includes(kw)
    );
  }, [sessions, keyword]);
  const groups = useMemo(() => groupSessions(filtered), [filtered]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) || null,
    [sessions, activeId]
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

  const refreshSessions = useCallback(async () => {
    const data = await getAgentSessions();
    setSessions(data);
    return data;
  }, []);

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label}已复制`, 'success');
    } catch {
      showToast('复制失败，请手动选中', 'error');
    }
  };

  /** 把后端保存的历史消息还原成 turns（含持久化 sag2_trace 还原） */
  const buildTurns = useCallback((messages: AgentMessage[]): Turn[] => {
    const out: Turn[] = [];
    const toolResult = new Map<string, { content: string; name: string }>();
    for (const m of messages) {
      if (m.role === 'tool' && m.tool_call_id) {
        toolResult.set(m.tool_call_id, { content: m.content || '', name: m.tool_name || '' });
      }
    }

    let current: Turn | null = null;
    for (const m of messages) {
      if (m.role === 'user') {
        current = {
          key: `u-${m.id}`,
          user: m.content || '',
          answer: '',
          thinking: '',
          tools: [],
          traces: [],
          streaming: false,
          at: new Date(m.created_at).getTime(),
        };
        out.push(current);
        continue;
      }
      if (!current) continue;

      if (m.role === 'tool') {
        // 兼容未挂在 assistant.tool_calls 上的独立 tool 消息
        const trace = extractSag2Trace(m.sag2_trace || m.content);
        if (trace && !current.traces.includes(trace)) {
          const alreadyHas = current.tools.some((t) => t.id && t.id === m.tool_call_id);
          if (!alreadyHas) {
            current.traces.push(trace);
          }
        }
        continue;
      }

      if (m.role === 'assistant') {
        const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
        const directTrace = extractSag2Trace(m.sag2_trace);
        if (directTrace) {
          current.traces.push(directTrace);
        }

        if (calls.length > 0) {
          current.thinking += m.content || '';
          for (const tc of calls) {
            const rawName = tc.function?.name || tc.name || '';
            const name = rawName.replace(/^mcp__sag2__/, '');
            const id = tc.id || `tc-${current.tools.length}`;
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
            if (trace) {
              current.traces.push(trace);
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
              kind: name.startsWith('sag2_')
                ? 'sag2'
                : ['Read', 'Grep', 'Glob', 'Bash'].includes(name)
                  ? 'sandbox_tool'
                  : 'tool',
              sag2_trace: trace,
            });
          }
        } else {
          current.answer = (current.answer || '') + (m.content || '');
        }
      }
    }
    return out;
  }, []);

  const loadSession = useCallback(
    async (id: string) => {
      try {
        const detail = await getAgentSession(id);
        setActiveId(detail.id);
        setTurns(buildTurns(detail.messages));
        setMobileDrawerOpen(false);
        requestAnimationFrame(() => scrollToBottom(false));
      } catch (error) {
        showToast(errorText(error, '加载会话失败'), 'error');
      }
    },
    [buildTurns, scrollToBottom, showToast]
  );

  useEffect(() => {
    (async () => {
      try {
        const [data, status] = await Promise.all([refreshSessions(), getAgentSag2Status()]);
        if (status) {
          setSag2Status(status);
          if (status.mode === 'sandbox' || status.mode === 'fallback') {
            setRuntimeMode(status.mode);
          } else if (status.sandbox_healthy === true) {
            setRuntimeMode('sandbox');
          }
        }
        if (data.length > 0) await loadSession(data[0].id);
      } catch (error) {
        showToast(errorText(error, '加载会话列表失败'), 'error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startNew = () => {
    abortRef.current?.abort();
    setActiveId(null);
    setTurns([]);
    setInput('');
    setMobileDrawerOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const updateTurn = (key: string, patch: Partial<Turn>) =>
    setTurns((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  const handleSend = async (promptOverride?: string) => {
    const content = (promptOverride ?? input).trim();
    if (!content || sending) return;

    const sessionId = activeId;
    const key = `tmp-${Date.now()}`;
    setInput('');
    setTemplatesOpen(false);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setSending(true);
    setTurns((prev) => [
      ...prev,
      {
        key,
        user: content,
        answer: '',
        thinking: '',
        tools: [],
        traces: [],
        streaming: true,
        at: Date.now(),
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
              break;
            case 'thinking':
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
              const item: ToolEvent = {
                id: event.data?.tool_call_id || `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                name: rawName,
                arguments:
                  typeof event.data?.arguments === 'string'
                    ? event.data.arguments
                    : event.data?.arguments
                      ? JSON.stringify(event.data.arguments)
                      : undefined,
                kind:
                  event.data?.kind ||
                  (rawName.startsWith('sag2_')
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
              setTurns((prev) =>
                prev.map((t) => {
                  if (t.key !== key) return t;
                  let matched = false;
                  const nextTools = t.tools.map((item) => {
                    if ((callId && item.id === callId) || (!matched && !callId && item.name === rawName && item.result === undefined)) {
                      matched = true;
                      return {
                        ...item,
                        result: event.data?.result ?? event.data,
                        summary: event.data?.summary,
                        ok: event.data?.ok !== false,
                        sag2_trace: trace || item.sag2_trace,
                      };
                    }
                    return item;
                  });
                  const nextTraces = trace ? [...t.traces, trace] : t.traces;
                  return { ...t, tools: nextTools, traces: nextTraces };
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
            case 'error':
              updateTurn(key, { error: event.data?.message || 'Agent 调用失败' });
              break;
            case 'done': {
              if (event.data?.mode === 'sandbox' || event.data?.mode === 'fallback') {
                setRuntimeMode(event.data.mode);
              }
              updateTurn(key, {
                streaming: false,
                mode: event.data?.mode || undefined,
              });
              const sid = event.data?.session_id as string;
              refreshSessions().then(() => {
                if (sid) setActiveId(sid);
              });
              break;
            }
            default:
              break;
          }
        },
        controller.signal
      );
    } catch (error: any) {
      const aborted = controller.signal.aborted;
      updateTurn(key, {
        streaming: false,
        error: aborted ? '已停止生成' : errorText(error, '发送失败'),
      });
      if (!aborted) showToast(errorText(error, '发送失败'), 'error');
    } finally {
      abortRef.current = null;
      setSending(false);
      setTurns((prev) => prev.map((t) => (t.key === key ? { ...t, streaming: false } : t)));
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

  const handleDelete = async (id: string) => {
    const ok = await confirm({
      title: '删除对话记录',
      message: '确定删除该只读研读会话记录吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteAgentSession(id);
      const data = await refreshSessions();
      showToast('会话已删除', 'success');
      if (activeId === id) {
        if (data.length > 0) await loadSession(data[0].id);
        else startNew();
      }
    } catch (error) {
      showToast(errorText(error, '删除失败'), 'error');
    }
  };

  const commitRename = async (id: string) => {
    const title = renamingText.trim();
    setRenamingId(null);
    if (!title) return;
    try {
      const updated = await renameAgentSession(id, title);
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...updated } : s)));
    } catch (error) {
      showToast(errorText(error, '重命名失败'), 'error');
    }
  };

  const parseArgs = (raw?: string): [Record<string, any>, string] => {
    if (!raw) return [{}, ''];
    try {
      const parsed = JSON.parse(raw);
      const obj = parsed && typeof parsed === 'object' ? parsed : { value: parsed };
      const empty = Object.keys(obj).length === 0;
      return [empty ? {} : obj, empty ? '' : raw];
    } catch {
      return [{}, raw];
    }
  };

  const renderToolIcon = (name: string) => {
    if (name === 'sag2_search') return <Network className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />;
    if (name === 'sag2_read_document' || name === 'Read')
      return <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />;
    if (name === 'sag2_corpus_map' || name === 'Glob')
      return <FolderSearch className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />;
    if (name === 'sag2_site_analytics')
      return <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />;
    if (name === 'Grep') return <FileSearch className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />;
    return <Terminal className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />;
  };

  const renderToolCard = (tool: ToolEvent) => {
    const meta = TOOL_META[tool.name] || {
      label: tool.name,
      category: tool.kind === 'sag2' ? 'SAG2' : tool.kind === 'sandbox_tool' ? '沙箱只读' : '工具',
    };
    const running = tool.result === undefined;
    const failed =
      tool.ok === false || (!!tool.result && typeof tool.result === 'object' && tool.result.ok === false);
    const [args, rawArgs] = parseArgs(tool.arguments);
    const argEntries = Object.entries(args);

    const chipClass = failed
      ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25'
      : meta.category === 'SAG2'
        ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25'
        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

    return (
      <details
        key={tool.id}
        className={`group rounded-lg border ${
          failed
            ? 'border-rose-200 dark:border-rose-900/60'
            : 'border-slate-200/80 dark:border-slate-800'
        } bg-slate-50/60 dark:bg-slate-900/50 overflow-hidden`}
      >
        <summary className="flex items-center gap-2 px-3 py-2 cursor-pointer select-none list-none hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors">
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 transition-transform group-open:rotate-90 shrink-0" />
          {renderToolIcon(tool.name)}
          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${chipClass}`}>
            {failed ? '异常' : meta.category}
          </span>
          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
            {meta.label}
          </span>
          {tool.summary && !running && (
            <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[220px]">
              · {tool.summary}
            </span>
          )}
          <span className="ml-auto shrink-0">
            {running ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-sky-600 dark:text-sky-400">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                检索中
              </span>
            ) : failed ? (
              <span className="text-[11px] text-rose-600 dark:text-rose-400">查看详情</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                <Check className="w-3.5 h-3.5" />
                只读完成
              </span>
            )}
          </span>
        </summary>
        <div className="px-3 pb-3 pt-2 space-y-2 border-t border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-950/50">
          {argEntries.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {argEntries.map(([k, v]) => (
                <div key={k} className="flex items-baseline gap-1.5 text-[11px]">
                  <span className="text-slate-400 dark:text-slate-500">{humanizeKey(k)}</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 break-all">
                    {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {rawArgs && argEntries.length === 0 && (
            <pre className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-all">
              {rawArgs}
            </pre>
          )}
          {tool.result !== undefined && (
            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-2.5 text-[11px] leading-relaxed font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-all">
              {typeof tool.result === 'string'
                ? tool.result
                : JSON.stringify(tool.result, null, 2)}
            </pre>
          )}
        </div>
      </details>
    );
  };

  const renderTurn = (turn: Turn) => (
    <div key={turn.key} className="group/turn space-y-4">
      {/* 用户消息 */}
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-xl rounded-br-sm bg-slate-900 dark:bg-slate-100 px-4 py-2.5 text-white dark:text-slate-900 shadow-sm">
          <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
            {turn.user}
          </div>
        </div>
      </div>

      {/* 助手回答 */}
      <div className="flex gap-3">
        <div className="shrink-0 w-7 h-7 mt-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center border border-slate-800 dark:border-slate-200">
          <Sparkles className="w-3.5 h-3.5" />
        </div>
        <div className="flex-1 min-w-0 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3.5 space-y-3">
          {/* 工具调用列表 */}
          {turn.tools.length > 0 && (
            <div className="space-y-1.5">{turn.tools.map(renderToolCard)}</div>
          )}

          {/* SAG2 多跳超图证据链可视化卡片 */}
          {turn.traces.length > 0 && (
            <div className="space-y-2">
              {turn.traces.map((trace, idx) => (
                <Sag2TraceCard
                  key={`${turn.key}-trace-${idx}`}
                  trace={trace}
                  index={idx}
                  defaultOpen={idx === turn.traces.length - 1}
                />
              ))}
            </div>
          )}

          {/* 思考过程 */}
          {turn.thinking && (
            <details className="group rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
              <summary className="flex items-center gap-2 px-3 py-2 cursor-pointer select-none list-none text-xs text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors">
                <ChevronRight className="w-3.5 h-3.5 transition-transform group-open:rotate-90" />
                <span>推理思考过程</span>
                <span className="ml-auto text-[11px] text-slate-400 tabular-nums">
                  {turn.thinking.length} 字
                </span>
              </summary>
              <div className="px-3 pb-2.5 pt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400 whitespace-pre-wrap border-t border-slate-200/70 dark:border-slate-800">
                {turn.thinking}
              </div>
            </details>
          )}

          {/* 最终正文 */}
          {turn.answer ? (
            <div className="relative">
              <MarkdownContent allowHtml={false} className={`!max-w-none ${PROSE}`}>
                {turn.answer}
              </MarkdownContent>
              {turn.streaming ? (
                <span className="inline-block w-[2px] h-4 bg-sky-500 animate-pulse align-middle ml-0.5" />
              ) : (
                <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    只读沙箱输出 · 无数据修改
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
          ) : (
            turn.streaming && (
              <div className="flex items-center gap-2 py-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="flex gap-1">
                  <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce" />
                  <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce [animation-delay:150ms]" />
                  <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce [animation-delay:300ms]" />
                </span>
                <span>正在调用 SAG2 超图引擎并综合站内证据…</span>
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

  const renderSessionListContent = (isMobile = false) => (
    <>
      <div className="p-3 space-y-2.5 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={startNew}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            新建研读对话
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
            placeholder="搜索历史会话…"
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-colors"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {groups.length === 0 && (
          <div className="text-center text-xs text-slate-400 dark:text-slate-500 py-10 px-2">
            {keyword ? '没有匹配的会话' : '暂无历史研读记录'}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.label} className="mb-3">
            <div className="px-2 py-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((session) => {
                const isActive = session.id === activeId;
                return (
                  <div
                    key={session.id}
                    className={`group relative rounded-lg transition-colors ${
                      isActive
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
                          onClick={() => void loadSession(session.id)}
                          className="w-full text-left px-2.5 py-2 block"
                        >
                          <div
                            className={`text-[12.5px] truncate pr-12 ${
                              isActive
                                ? 'font-medium text-slate-900 dark:text-slate-50'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {session.title || '新对话'}
                          </div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
                            {relTime(session.updated_at || session.created_at)}
                            {session.message_count ? ` · ${session.message_count} 条` : ''}
                          </div>
                        </button>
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

  return (
    <div className="h-[calc(100vh-80px)] rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden flex">
      {/* 桌面端会话侧栏 */}
      <aside
        className={`hidden md:flex ${
          sidebarOpen ? 'w-64' : 'w-14'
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

      {/* 移动端会话抽屉（Portal 到 document.body，永不被裁剪） */}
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
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50/50 dark:bg-slate-950">
        {/* 顶部安全与引擎状态栏 */}
        <header className="px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shrink-0 space-y-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="md:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="历史会话"
            >
              <History className="w-4 h-4" />
            </button>

            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                  {activeSession?.title || (turns.length ? '只读知识研读' : 'Agentic-SAG2 只读知识工作台')}
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                  <Lock className="w-2.5 h-2.5" />
                  只读隔离
                </span>
              </div>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Claude Code SDK · 只读沙箱已隔离 · SAG2 零向量超图引擎
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {(docTotal !== null || passageTotal !== null) && (
                <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                  <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  {docTotal !== null && <span>{docTotal.toLocaleString()} 篇语料</span>}
                  {docTotal !== null && passageTotal !== null && <span className="text-slate-300 dark:text-slate-700">·</span>}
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

              {activeSession && (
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
        </header>

        {/* 对话流区 */}
        <div ref={listRef} className="flex-1 overflow-y-auto">
          {turns.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center px-5 py-10">
              <div className="max-w-2xl w-full space-y-6">
                <div className="text-center space-y-2.5">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    <span>物理级只读沙箱 · 零写库权限 · 多跳超图推理</span>
                  </div>
                  <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                    全站知识库深度研读工作台
                  </h2>
                  <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                    基于 SAG2 零向量局部超图检索（BM25 → 证据链判分 → 桥接词动态激活 → 跨篇二跳召回），安全查阅全站已发布文章、前沿热点、提示词与社区讨论。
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
            </div>
          ) : (
            <div className="px-4 sm:px-6 py-6 space-y-7 max-w-4xl mx-auto">
              {turns.map(renderTurn)}
            </div>
          )}
        </div>

        {/* 底部输入栏 */}
        <div className="border-t border-slate-200/80 dark:border-slate-800 px-4 sm:px-6 py-3.5 shrink-0 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md">
          <div className="max-w-4xl mx-auto space-y-2">
            {/* 快捷只读模板条（会话进行中也可一键插入） */}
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
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-sky-400 dark:hover:border-sky-600 text-left text-xs text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <span className="font-medium truncate">{tpl.title}</span>
                    <span className="text-[10px] text-slate-400 shrink-0">{tpl.tag}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/15 transition-all">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  autoGrow(e.target);
                }}
                onKeyDown={onKeyDown}
                rows={1}
                placeholder="输入跨篇技术研读、专栏查漏或站内知识检索问题…（Enter 发送，Shift+Enter 换行）"
                className="w-full px-3.5 pt-3 pb-1.5 bg-transparent text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none resize-none max-h-[180px]"
              />
              <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pl-3.5">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setTemplatesOpen((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-sky-400 dark:hover:border-sky-600 transition-colors shrink-0"
                  >
                    <MessageSquare className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                    只读模板
                    <ChevronDown
                      className={`w-3 h-3 transition-transform ${templatesOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500 truncate">
                    物理只读沙箱 · 所有回答基于脱敏 SAG2 语料，绝不触碰或修改主库
                  </span>
                </div>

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
                    disabled={!input.trim()}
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
      </main>

      {confirmDialog}
    </div>
  );
};

export default AgentChat;
