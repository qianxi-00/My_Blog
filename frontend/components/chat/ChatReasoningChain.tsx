/**
 * 统一检索与思考链路总胶囊（ChatReasoningChain）+ 单条消息折叠（CollapsibleMessage）+ 附件徽章与灯箱预览（AttachmentBadgeList）
 *
 * 供管理后台 AgentChat 与前台小魄罗 DesktopPet 共同复用，100% 亮/暗双色适配（Linear / Vercel 极简工程风）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Database,
  ExternalLink,
  FileAudio,
  FileCode,
  FileSearch,
  FileText,
  FolderSearch,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Network,
  Terminal,
  X,
} from 'lucide-react';
import {
  ChatAttachmentItem,
  Sag2BridgeTerm,
  Sag2Trace,
  WebSearchResultItem,
  extractSag2Trace,
  extractWebResults,
  normalizeSitePath,
} from '../../api/agent';
import { fetchAttachmentBlobUrl } from '../../api/chat';

export interface ReasoningToolStep {
  id: string;
  name: string;
  arguments?: string;
  result?: any;
  summary?: string;
  ok?: boolean;
  status?: 'running' | 'ok' | 'error';
  kind?: 'sag2' | 'web' | 'sandbox_tool' | 'tool' | 'skill' | string;
  sag2_trace?: Sag2Trace | null;
  web_results?: WebSearchResultItem[] | null;
}

export interface ChatReasoningChainProps {
  thinking?: string;
  toolSteps?: ReasoningToolStep[];
  sag2Traces?: Sag2Trace[];
  webResults?: WebSearchResultItem[];
  isStreaming?: boolean;
  hasAnswerText?: boolean;
  /** 外部全局「全部展开 / 全部收起」控制 */
  forceExpanded?: boolean | null;
  forceVersion?: number;
  /** 紧凑模式（适配小魄罗窄抽屉） */
  compact?: boolean;
  /** 点击站内引用链接后的回调 */
  onNavigate?: () => void;
  /** 链路总耗时（毫秒，可选） */
  elapsedMs?: number;
}

const TOOL_META: Record<string, { label: string; runningLabel: string; category: string }> = {
  sag2_search: { label: 'SAG2 多跳超图检索', runningLabel: 'SAG2 多跳检索中…', category: 'SAG2' },
  sag2_read_document: { label: '阅读站内全文', runningLabel: '阅读站内全文中…', category: 'SAG2' },
  sag2_corpus_map: { label: '语料结构地图', runningLabel: '查阅语料地图…', category: 'SAG2' },
  sag2_site_analytics: { label: '脱敏站点统计快照', runningLabel: '读取站点统计…', category: 'SAG2' },
  web_search_live: { label: '实时联网搜索', runningLabel: '正在联网搜索…', category: '联网' },
  web_fetch_url: { label: '抓取网页正文', runningLabel: '正在读取网页…', category: '联网' },
  list_latest_content: { label: '最新文章与热点', runningLabel: '获取最新内容…', category: '站内' },
  list_popular_content: { label: '高热精选内容', runningLabel: '获取热门精选…', category: '站内' },
  get_site_facts: { label: '站点公开信息', runningLabel: '读取站点信息…', category: '站内' },
  search_blog_articles: { label: '检索博客文章', runningLabel: '检索文章中…', category: '站内' },
  search_blog_hotspots: { label: '检索热点分析', runningLabel: '检索热点中…', category: '站内' },
  read_blog_article: { label: '读取文章全文', runningLabel: '读取文章中…', category: '站内' },
  Read: { label: '只读文件查阅 (Read)', runningLabel: '只读查阅文件中…', category: '沙箱只读' },
  Grep: { label: '全文正则检索 (Grep)', runningLabel: '正则检索中…', category: '沙箱只读' },
  Glob: { label: '文档树匹配 (Glob)', runningLabel: '匹配文档树中…', category: '沙箱只读' },
  Bash: { label: '只读验算沙箱 (Bash)', runningLabel: '只读验算中…', category: '沙箱只读' },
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
  url: '目标链接',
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

const normalizeBridgeTerm = (item: Sag2BridgeTerm | string): Sag2BridgeTerm => {
  if (typeof item === 'string') return { term: item };
  return item;
};

const formatScorerShort = (trace: Sag2Trace): { label: string; toneClass: string } => {
  const backend = (trace.scorer_backend || '').toLowerCase();
  if (backend.includes('jev')) {
    return {
      label: 'Jev 1.13 Free',
      toneClass:
        'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    };
  }
  if (backend.includes('llm') || backend.includes('rank')) {
    return {
      label: 'LLM Output-Rank',
      toneClass:
        'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
    };
  }
  return {
    label: 'BM25',
    toneClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  };
};

const formatLatency = (ms?: number): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
};

const formatScore = (score?: number): string => {
  if (typeof score !== 'number' || Number.isNaN(score)) return '-';
  return score.toFixed(2);
};

const formatTokenCount = (tokens?: number): string => {
  if (!tokens || tokens <= 0) return '';
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}K tok`;
  return `${tokens} tok`;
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
  if (name === 'web_search_live' || name === 'web_fetch_url') {
    return <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />;
  }
  if (name === 'sag2_search') {
    return <Network className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />;
  }
  if (name === 'sag2_read_document' || name === 'Read' || name === 'read_blog_article') {
    return <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />;
  }
  if (name === 'sag2_corpus_map' || name === 'Glob') {
    return <FolderSearch className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />;
  }
  if (name === 'sag2_site_analytics') {
    return <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  }
  if (name === 'Grep') {
    return <FileSearch className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />;
  }
  return <Terminal className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />;
};

const Sag2TraceBlock: React.FC<{
  trace: Sag2Trace;
  index: number;
  compact?: boolean;
  onNavigate?: () => void;
}> = ({ trace, index, compact, onNavigate }) => {
  const [selectedBridge, setSelectedBridge] = useState<string | null>(null);
  const scorer = formatScorerShort(trace);
  const hop1Seeds = trace.hop1_seeds || [];
  const bridgeTerms = useMemo(
    () => (trace.activated_bridge_terms || []).map(normalizeBridgeTerm).filter((b) => b.term),
    [trace.activated_bridge_terms]
  );
  const hop2Discoveries = trace.hop2_discoveries || [];
  const finalEvidence = trace.final_evidence || [];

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
    return Array.from(map.values()).slice(0, compact ? 8 : 12);
  }, [finalEvidence, hop1Seeds, hop2Discoveries, compact]);

  const hop1Count = trace.hop1_count ?? hop1Seeds.length;
  const hop2Count = trace.hop2_count ?? hop2Discoveries.length;

  return (
    <div
      className={`rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
          <Network className="w-3 h-3 text-sky-600 dark:text-sky-400" />
          SAG2 多跳证据{index > 0 ? ` #${index + 1}` : ''}
        </span>
        {trace.query && (
          <span className="text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
            「{trace.query}」
          </span>
        )}
        <span
          title={trace.fallback_reason ? `降级原因: ${trace.fallback_reason}` : undefined}
          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${scorer.toneClass}`}
        >
          {scorer.label}
          {typeof trace.latency_ms === 'number' ? ` · ${formatLatency(trace.latency_ms)}` : ''}
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
          <span>H1 {hop1Count}→{hop1Seeds.length}</span>
          <span>·</span>
          <span>桥接 {bridgeTerms.length}</span>
          <span>·</span>
          <span>H2 +{hop2Discoveries.length || hop2Count}</span>
        </span>
      </div>

      {/* Hop 1 种子 */}
      {hop1Seeds.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-600 dark:text-slate-300">
              Hop 1 种子 ({hop1Seeds.length})
            </span>
            {trace.query_terms && trace.query_terms.length > 0 && !compact && (
              <span className="truncate max-w-[240px] opacity-80">
                查询词: {trace.query_terms.slice(0, 6).join(' / ')}
              </span>
            )}
          </div>
          <div className={`grid gap-1 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
            {hop1Seeds.slice(0, compact ? 4 : 6).map((seed, idx) => {
              const typeMeta = DOC_TYPE_META[(seed.doc_type || '').toLowerCase()] || DOC_TYPE_META.article;
              return (
                <Link
                  key={`${seed.passage_id}-${idx}`}
                  to={normalizeSitePath(seed.url)}
                  onClick={onNavigate}
                  className="group flex items-center gap-1.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 px-2 py-1 hover:border-sky-300 dark:hover:border-sky-700 transition-colors"
                >
                  <span
                    className={`shrink-0 px-1 py-0.5 rounded border text-[9.5px] font-medium ${typeMeta.className}`}
                  >
                    {typeMeta.label}
                  </span>
                  <span className="text-[11.5px] text-slate-700 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate flex-1">
                    {seed.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {formatScore(seed.score)}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* 激活桥接词 */}
      {bridgeTerms.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-medium text-slate-600 dark:text-slate-300">
              桥接词 ({bridgeTerms.length})
            </span>
            {selectedBridge ? (
              <button
                type="button"
                onClick={() => setSelectedBridge(null)}
                className="text-sky-600 dark:text-sky-400 hover:underline"
              >
                清除高亮「{selectedBridge}」
              </button>
            ) : (
              <span className="text-slate-400 dark:text-slate-500">点击高亮关联二跳</span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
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
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    active
                      ? 'border-indigo-500 bg-indigo-600 text-white dark:border-sky-400 dark:bg-sky-500 dark:text-slate-950'
                      : 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 hover:border-indigo-300 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-300'
                  }`}
                >
                  <GitBranch className="w-2.5 h-2.5 opacity-75" />
                  <span>{bt.term}</span>
                  {typeof bt.idf === 'number' && !compact && (
                    <span className={`font-mono text-[9.5px] tabular-nums ${active ? 'opacity-90' : 'opacity-65'}`}>
                      {bt.idf.toFixed(1)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hop 2 二跳发现 */}
      {hop2Discoveries.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
            Hop 2 跨篇召回 ({hop2Discoveries.length})
          </div>
          <div className="space-y-1">
            {hop2Discoveries.slice(0, compact ? 5 : 8).map((item, idx) => {
              const matched = !!selectedBridge && item.bridge_term === selectedBridge;
              const dimmed = !!selectedBridge && !matched;
              const typeMeta = DOC_TYPE_META[(item.doc_type || '').toLowerCase()] || DOC_TYPE_META.article;
              return (
                <Link
                  key={`${item.passage_id}-${idx}`}
                  to={normalizeSitePath(item.url)}
                  onClick={onNavigate}
                  className={`group flex items-center gap-1.5 rounded-md border px-2 py-1 transition-all ${
                    matched
                      ? 'border-sky-400 bg-sky-50/90 dark:border-sky-500 dark:bg-sky-500/15 ring-1 ring-sky-400/30'
                      : dimmed
                        ? 'border-slate-200/50 dark:border-slate-800/50 opacity-45 hover:opacity-100'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 hover:border-sky-300 dark:hover:border-sky-700'
                  }`}
                >
                  <span
                    className={`shrink-0 px-1 py-0.5 rounded border text-[9.5px] font-medium ${typeMeta.className}`}
                  >
                    {typeMeta.label}
                  </span>
                  <span className="text-[11.5px] text-slate-700 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate flex-1">
                    {item.title}
                  </span>
                  {item.bridge_term && (
                    <span className="shrink-0 rounded bg-indigo-50 dark:bg-indigo-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-indigo-700 dark:text-indigo-300">
                      via {item.bridge_term}
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                    +{formatScore(item.score)}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* 最终站内可点击引用 */}
      {citations.length > 0 && (
        <div className="space-y-1 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
          <div className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1">
            <BookOpen className="w-3 h-3 text-slate-400" />
            站内引用 ({citations.length})
          </div>
          <div className={`grid gap-1 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
            {citations.map((cit) => {
              const typeMeta = DOC_TYPE_META[cit.doc_type] || DOC_TYPE_META.article;
              const matched = !!selectedBridge && cit.bridge_term === selectedBridge;
              return (
                <Link
                  key={cit.url}
                  to={cit.url}
                  onClick={onNavigate}
                  className={`group flex items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 transition-colors ${
                    matched
                      ? 'border-sky-400 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-500/15'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-300 dark:hover:border-sky-700'
                  }`}
                >
                  <div className="min-w-0 flex-1 flex items-center gap-1.5">
                    <span
                      className={`shrink-0 px-1 py-0.5 rounded border text-[9.5px] font-medium ${typeMeta.className}`}
                    >
                      {typeMeta.label}
                    </span>
                    <span className="text-[11.5px] font-medium text-slate-700 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                      {cit.title}
                    </span>
                  </div>
                  <div className="shrink-0 flex items-center gap-1">
                    {cit.hop && (
                      <span className="text-[9.5px] font-mono text-slate-400 dark:text-slate-500">
                        H{cit.hop}
                      </span>
                    )}
                    <ChevronRight className="w-3 h-3 text-slate-300 dark:text-slate-600 group-hover:text-sky-500" />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const ChatReasoningChain: React.FC<ChatReasoningChainProps> = ({
  thinking = '',
  toolSteps = [],
  sag2Traces = [],
  webResults = [],
  isStreaming = false,
  hasAnswerText = false,
  forceExpanded = null,
  forceVersion = 0,
  compact = false,
  onNavigate,
  elapsedMs,
}) => {
  // 合并 toolSteps 中携带的 sag2_trace 与 web_results
  const mergedTraces = useMemo(() => {
    const out: Sag2Trace[] = [];
    const seen = new Set<string>();
    const add = (t?: Sag2Trace | null) => {
      if (!t) return;
      const sig = `${t.query || ''}|${t.hop1_count ?? ''}|${(t.hop1_seeds || []).length}|${(t.hop2_discoveries || []).length}|${t.latency_ms ?? ''}`;
      if (seen.has(sig)) return;
      seen.add(sig);
      out.push(t);
    };
    sag2Traces.forEach(add);
    toolSteps.forEach((step) => {
      if (step.sag2_trace) add(step.sag2_trace);
      else if (step.result) {
        const extracted = extractSag2Trace(step.result);
        if (extracted) add(extracted);
      }
    });
    return out;
  }, [sag2Traces, toolSteps]);

  const mergedWebResults = useMemo(() => {
    const out: WebSearchResultItem[] = [];
    const seen = new Set<string>();
    const addList = (list?: WebSearchResultItem[] | null) => {
      if (!list) return;
      for (const item of list) {
        if (!item?.url || seen.has(item.url)) continue;
        seen.add(item.url);
        out.push(item);
      }
    };
    addList(webResults);
    for (const step of toolSteps) {
      if (step.web_results) addList(step.web_results);
      else if (step.result && (step.kind === 'web' || step.name.includes('web_'))) {
        addList(extractWebResults(step.result, step.name));
      }
    }
    return out;
  }, [webResults, toolSteps]);

  const trimmedThinking = thinking.trim();
  const hasAnyContent =
    trimmedThinking.length > 0 ||
    toolSteps.length > 0 ||
    mergedTraces.length > 0 ||
    mergedWebResults.length > 0;

  const shouldAutoExpand = Boolean(isStreaming && !hasAnswerText);
  const [open, setOpen] = useState<boolean>(shouldAutoExpand);
  const userToggledRef = useRef(false);
  const prevStreamingRef = useRef(isStreaming);
  const prevHasAnswerRef = useRef(hasAnswerText);

  // 智能折叠：执行中自动展开；正文开始流出或流结束时自动收起（若用户未手动干预）
  useEffect(() => {
    if (isStreaming && !hasAnswerText) {
      if (!userToggledRef.current) {
        setOpen(true);
      }
    } else if (
      (prevStreamingRef.current && !isStreaming) ||
      (!prevHasAnswerRef.current && hasAnswerText)
    ) {
      if (!userToggledRef.current) {
        setOpen(false);
      }
    }
    prevStreamingRef.current = isStreaming;
    prevHasAnswerRef.current = hasAnswerText;
  }, [isStreaming, hasAnswerText]);

  // 响应顶部全局「全部展开 / 全部收起」指令
  useEffect(() => {
    if (forceExpanded !== null && forceExpanded !== undefined) {
      setOpen(forceExpanded);
      userToggledRef.current = false;
    }
  }, [forceExpanded, forceVersion]);

  if (!hasAnyContent) return null;

  const runningTool = toolSteps.find(
    (s) => s.status === 'running' || (s.status === undefined && s.result === undefined)
  );
  const hasError = toolSteps.some(
    (s) =>
      s.status === 'error' ||
      s.ok === false ||
      (!!s.result && typeof s.result === 'object' && s.result.ok === false)
  );

  const sag2Count =
    toolSteps.filter((s) => s.kind === 'sag2' || s.name.startsWith('sag2_')).length ||
    mergedTraces.length;
  const webCount = toolSteps.filter(
    (s) => s.kind === 'web' || s.name.includes('web_search') || s.name.includes('web_fetch')
  ).length;
  const otherToolCount = Math.max(0, toolSteps.length - sag2Count - webCount);

  const latestTrace = mergedTraces[mergedTraces.length - 1];
  const totalTraceMs = mergedTraces.reduce(
    (sum, t) => sum + (typeof t.latency_ms === 'number' ? t.latency_ms : 0),
    0
  );
  const displayLatency = formatLatency(elapsedMs || totalTraceMs || undefined);

  const summaryParts: string[] = [];
  if (sag2Count > 0) summaryParts.push(`${sag2Count} 次 SAG2 多跳检索`);
  if (webCount > 0) summaryParts.push(`${webCount} 次联网搜索`);
  else if (mergedWebResults.length > 0) summaryParts.push(`${mergedWebResults.length} 条联网结果`);
  if (otherToolCount > 0) summaryParts.push(`${otherToolCount} 次只读工具`);
  if (trimmedThinking) {
    summaryParts.push(
      compact ? `深度思考` : `深度思考 (${trimmedThinking.length.toLocaleString()} 字)`
    );
  }
  if (latestTrace) {
    summaryParts.push(formatScorerShort(latestTrace).label);
  }
  if (displayLatency) {
    summaryParts.push(displayLatency);
  }

  const liveRunningLabel = runningTool
    ? (TOOL_META[runningTool.name]?.runningLabel || `正在调用 ${runningTool.name}…`)
    : trimmedThinking
      ? '深度思考中…'
      : '正在检索与推理…';

  const summaryLine = shouldAutoExpand
    ? liveRunningLabel
    : summaryParts.length > 0
      ? `已完成 ${summaryParts.join(' · ')}`
      : '检索与思考链路';

  const handleToggle = () => {
    userToggledRef.current = true;
    setOpen((v) => !v);
  };

  return (
    <div
      className={`rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 overflow-hidden transition-colors ${
        compact ? 'mb-2' : ''
      }`}
    >
      {/* 1 行精炼摘要总控条 */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className={`w-full flex items-center gap-2 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors ${
          compact ? 'px-2.5 py-1.5' : 'px-3.5 py-2'
        }`}
      >
        <ChevronRight
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-90' : ''
          }`}
        />
        {shouldAutoExpand ? (
          <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse shrink-0" />
        ) : hasError ? (
          <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        )}
        <span
          className={`font-medium text-slate-700 dark:text-slate-200 truncate flex-1 ${
            compact ? 'text-[11px]' : 'text-xs'
          }`}
        >
          {summaryLine}
        </span>
        {hasError && !shouldAutoExpand && (
          <span className="shrink-0 rounded border border-rose-200/80 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300">
            部分异常
          </span>
        )}
        <span className="shrink-0 text-[10.5px] text-slate-400 dark:text-slate-500">
          {open ? '收起' : '展开'}
        </span>
      </button>

      {/* 展开明细 */}
      {open && (
        <div
          className={`border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 divide-y divide-slate-100 dark:divide-slate-800/80 ${
            compact ? 'px-2.5 py-2 space-y-2.5' : 'px-3.5 py-3 space-y-3'
          }`}
        >
          {/* 1. 深度思考过程 */}
          {trimmedThinking && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
                  <Brain className="w-3.5 h-3.5" />
                  深度思考过程
                </span>
                <span className="font-mono text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                  {trimmedThinking.length.toLocaleString()} 字
                </span>
              </div>
              <div
                className={`overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2.5 py-2 leading-relaxed text-slate-600 dark:text-slate-400 ${
                  compact ? 'max-h-36 text-[11px]' : 'max-h-52 text-xs'
                }`}
              >
                {trimmedThinking}
              </div>
            </div>
          )}

          {/* 2. 工具调用步骤 */}
          {toolSteps.length > 0 && (
            <div className={trimmedThinking ? 'pt-2.5 space-y-1.5' : 'space-y-1.5'}>
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                工具调用链路 ({toolSteps.length})
              </div>
              <div className="space-y-1">
                {toolSteps.map((tool) => {
                  const meta = TOOL_META[tool.name] || {
                    label: tool.name,
                    runningLabel: `${tool.name} 执行中…`,
                    category:
                      tool.kind === 'web'
                        ? '联网'
                        : tool.kind === 'sag2'
                          ? 'SAG2'
                          : tool.kind === 'sandbox_tool'
                            ? '沙箱只读'
                            : '工具',
                  };
                  const running =
                    tool.status === 'running' ||
                    (tool.status === undefined && tool.result === undefined);
                  const failed =
                    tool.status === 'error' ||
                    tool.ok === false ||
                    (!!tool.result && typeof tool.result === 'object' && tool.result.ok === false);
                  const [args, rawArgs] = parseArgs(tool.arguments);
                  const argEntries = Object.entries(args);
                  const chipClass = failed
                    ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25'
                    : meta.category === '联网'
                      ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25'
                      : meta.category === 'SAG2'
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25'
                        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

                  return (
                    <details
                      key={tool.id}
                      className={`group rounded-lg border ${
                        failed
                          ? 'border-rose-200/80 dark:border-rose-900/60'
                          : 'border-slate-200/80 dark:border-slate-800'
                      } bg-slate-50/50 dark:bg-slate-900/50 overflow-hidden`}
                    >
                      <summary className="flex items-center gap-1.5 px-2.5 py-1.5 cursor-pointer select-none list-none hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors">
                        <ChevronRight className="w-3 h-3 text-slate-400 transition-transform group-open:rotate-90 shrink-0" />
                        {renderToolIcon(tool.name)}
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded border text-[9.5px] font-medium ${chipClass}`}
                        >
                          {failed ? '异常' : meta.category}
                        </span>
                        <span className="text-[11.5px] font-medium text-slate-700 dark:text-slate-200 truncate">
                          {running ? meta.runningLabel : meta.label}
                        </span>
                        {tool.summary && !running && (
                          <span className="hidden sm:inline text-[10.5px] text-slate-400 dark:text-slate-500 truncate max-w-[200px]">
                            · {tool.summary}
                          </span>
                        )}
                        <span className="ml-auto shrink-0">
                          {running ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] text-sky-600 dark:text-sky-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                              执行中
                            </span>
                          ) : failed ? (
                            <span className="text-[10.5px] text-rose-600 dark:text-rose-400">失败</span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 text-[10.5px] text-emerald-600 dark:text-emerald-400">
                              <Check className="w-3 h-3" />
                              完成
                            </span>
                          )}
                        </span>
                      </summary>
                      <div className="px-2.5 pb-2.5 pt-1.5 space-y-1.5 border-t border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-950/60">
                        {argEntries.length > 0 && (
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            {argEntries.map(([k, v]) => (
                              <div key={k} className="flex items-baseline gap-1 text-[10.5px]">
                                <span className="text-slate-400 dark:text-slate-500">
                                  {humanizeKey(k)}
                                </span>
                                <span className="font-mono text-slate-700 dark:text-slate-300 break-all">
                                  {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        {rawArgs && argEntries.length === 0 && (
                          <pre className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-all">
                            {rawArgs}
                          </pre>
                        )}
                        {tool.summary && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">
                            {tool.summary}
                          </div>
                        )}
                        {tool.result !== undefined && (
                          <pre className="max-h-44 overflow-auto rounded-md border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-2 text-[10.5px] leading-relaxed font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-all">
                            {typeof tool.result === 'string'
                              ? tool.result
                              : JSON.stringify(tool.result, null, 2)}
                          </pre>
                        )}
                      </div>
                    </details>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. SAG2 多跳超图证据轨迹 */}
          {mergedTraces.length > 0 && (
            <div
              className={
                trimmedThinking || toolSteps.length > 0 ? 'pt-2.5 space-y-2' : 'space-y-2'
              }
            >
              {mergedTraces.map((trace, idx) => (
                <Sag2TraceBlock
                  key={`trace-${idx}-${trace.query || ''}`}
                  trace={trace}
                  index={idx}
                  compact={compact}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          )}

          {/* 4. 实时联网搜索结果卡片 */}
          {mergedWebResults.length > 0 && (
            <div
              className={
                trimmedThinking || toolSteps.length > 0 || mergedTraces.length > 0
                  ? 'pt-2.5 space-y-1.5'
                  : 'space-y-1.5'
              }
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                  <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  联网搜索来源 ({mergedWebResults.length})
                </span>
                <span className="text-[10px] text-slate-400 dark:text-slate-500">外部参考链接</span>
              </div>
              <div className={`grid gap-1.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
                {mergedWebResults.slice(0, compact ? 6 : 10).map((item) => (
                  <a
                    key={item.url}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex flex-col gap-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 px-2.5 py-2 hover:border-sky-400 dark:hover:border-sky-600 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 line-clamp-1">
                        {item.title}
                      </span>
                      <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 text-slate-400 group-hover:text-sky-500" />
                    </div>
                    {item.snippet && (
                      <p className="text-[10.5px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {item.snippet}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-400 dark:text-slate-500">
                      <span className="truncate font-mono">{item.site_name || item.source || item.url}</span>
                      {item.published_at && (
                        <>
                          <span>·</span>
                          <span className="shrink-0 tabular-nums">{item.published_at}</span>
                        </>
                      )}
                    </div>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 单条消息独立折叠/展开（CollapsibleMessage & MessageCollapseHeader）
 * ========================================================================== */

const stripMarkdownForPreview = (text: string): string =>
  text
    .replace(/```[\s\S]*?```/g, '[代码块]')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export interface MessageCollapseHeaderProps {
  collapsed: boolean;
  onToggle: () => void;
  charCount?: number;
  label?: string;
  compact?: boolean;
  inverted?: boolean;
}

export const MessageCollapseHeader: React.FC<MessageCollapseHeaderProps> = ({
  collapsed,
  onToggle,
  charCount,
  label,
  compact = false,
  inverted = false,
}) => (
  <button
    type="button"
    onClick={onToggle}
    title={collapsed ? '展开消息' : '收起消息'}
    className={`inline-flex items-center gap-1 rounded-md transition-colors ${
      compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
    } ${
      inverted
        ? 'text-white/75 dark:text-slate-600 hover:text-white dark:hover:text-slate-900 hover:bg-white/10 dark:hover:bg-slate-900/10'
        : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
    }`}
  >
    {collapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
    <span>{collapsed ? label || '展开消息' : '收起'}</span>
    {collapsed && typeof charCount === 'number' && charCount > 0 && (
      <span className="opacity-75 font-mono tabular-nums">· {charCount.toLocaleString()}字</span>
    )}
  </button>
);

export interface CollapsibleMessageProps {
  content: string;
  /** 是否允许显示折叠按钮（默认按文本长度或换行自动判定） */
  collapsible?: boolean;
  /** 外部全局「全部收起 / 全部展开」控制 */
  forceCollapsed?: boolean | null;
  forceVersion?: number;
  compact?: boolean;
  inverted?: boolean;
  metaLabel?: string;
  children: React.ReactNode;
}

export const CollapsibleMessage: React.FC<CollapsibleMessageProps> = ({
  content,
  collapsible,
  forceCollapsed = null,
  forceVersion = 0,
  compact = false,
  inverted = false,
  metaLabel,
  children,
}) => {
  const isLong = useMemo(() => {
    const lineCount = content.split('\n').length;
    return content.length > (compact ? 110 : 160) || lineCount > 3;
  }, [content, compact]);

  const canCollapse = collapsible !== undefined ? collapsible : isLong;
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!canCollapse) {
      setCollapsed(false);
      return;
    }
    if (forceCollapsed !== null && forceCollapsed !== undefined) {
      setCollapsed(forceCollapsed);
    }
  }, [forceCollapsed, forceVersion, canCollapse]);

  const previewText = useMemo(() => stripMarkdownForPreview(content), [content]);

  if (!canCollapse) {
    return <>{children}</>;
  }

  if (collapsed) {
    return (
      <div className="space-y-1.5">
        <p
          className={`line-clamp-2 leading-relaxed ${
            compact ? 'text-xs' : 'text-[13px]'
          } ${
            inverted
              ? 'text-white/85 dark:text-slate-700'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {previewText || '（已折叠消息）'}
        </p>
        <div className="flex items-center justify-between gap-2">
          {metaLabel ? (
            <span
              className={`text-[10.5px] ${
                inverted ? 'text-white/70 dark:text-slate-500' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {metaLabel}
            </span>
          ) : (
            <span />
          )}
          <MessageCollapseHeader
            collapsed={true}
            onToggle={() => setCollapsed(false)}
            charCount={content.length}
            compact={compact}
            inverted={inverted}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex items-center justify-end mb-1 -mt-0.5">
        <MessageCollapseHeader
          collapsed={false}
          onToggle={() => setCollapsed(true)}
          compact={compact}
          inverted={inverted}
        />
      </div>
      {children}
    </div>
  );
};

/* ============================================================================
 * 用户消息附件徽章 + 受保护原图缩略图 + Portal 预览灯箱
 * ========================================================================== */

const AuthAttachmentThumb: React.FC<{
  attachment: ChatAttachmentItem;
  className?: string;
}> = ({ attachment, className = 'w-6 h-6 rounded object-cover' }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (attachment.kind !== 'image') return;
    fetchAttachmentBlobUrl(
      attachment.id,
      attachment.preview_url || attachment.raw_url || attachment.public_url
    )
      .then((url) => {
        if (alive) setBlobUrl(url);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [attachment.id, attachment.kind, attachment.preview_url, attachment.raw_url, attachment.public_url]);

  if (attachment.kind === 'image' && blobUrl && !failed) {
    return <img src={blobUrl} alt={attachment.filename} className={className} />;
  }
  if (attachment.kind === 'image') {
    return <ImageIcon className="w-3.5 h-3.5 shrink-0 opacity-80" />;
  }
  if (attachment.kind === 'audio') {
    return <FileAudio className="w-3.5 h-3.5 shrink-0 opacity-80" />;
  }
  if (attachment.kind === 'pdf') {
    return <FileText className="w-3.5 h-3.5 shrink-0 opacity-80" />;
  }
  return <FileCode className="w-3.5 h-3.5 shrink-0 opacity-80" />;
};

const AttachmentPreviewModal: React.FC<{
  attachment: ChatAttachmentItem;
  onClose: () => void;
}> = ({ attachment, onClose }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    fetchAttachmentBlobUrl(
      attachment.id,
      attachment.preview_url || attachment.raw_url || attachment.public_url
    )
      .then((url) => {
        if (alive) {
          setBlobUrl(url);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (alive) {
          setError(err?.message || '无法加载原图');
          setLoading(false);
        }
      });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      alive = false;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [attachment, onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="relative max-w-4xl w-full max-h-[88vh] rounded-2xl border border-slate-200/20 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="min-w-0 flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
              {attachment.filename}
            </span>
            {attachment.token_estimate ? (
              <span className="shrink-0 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {formatTokenCount(attachment.token_estimate)}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="关闭预览 (ESC)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-slate-50 dark:bg-slate-950/70">
          {loading ? (
            <div className="text-xs text-slate-400 animate-pulse py-16">正在加载图片…</div>
          ) : error ? (
            <div className="text-xs text-rose-500 py-16">{error}</div>
          ) : blobUrl ? (
            <img
              src={blobUrl}
              alt={attachment.filename}
              className="max-w-full max-h-[72vh] rounded-lg object-contain shadow-sm"
            />
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
};

export const AttachmentBadgeList: React.FC<{
  attachments?: ChatAttachmentItem[] | null;
  compact?: boolean;
  inverted?: boolean;
}> = ({ attachments, compact = false, inverted = false }) => {
  const [previewItem, setPreviewItem] = useState<ChatAttachmentItem | null>(null);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div className={`flex flex-wrap gap-1.5 ${compact ? 'mb-1.5' : 'mb-2'}`}>
        {attachments.map((att) => {
          const isImage = att.kind === 'image';
          const tok = formatTokenCount(att.token_estimate);
          const baseClass = inverted
            ? 'border-white/20 dark:border-slate-300/60 bg-white/10 dark:bg-slate-900/10 text-white dark:text-slate-800'
            : 'border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200';
          return (
            <button
              key={att.id}
              type="button"
              disabled={!isImage}
              onClick={() => {
                if (isImage) setPreviewItem(att);
              }}
              title={
                isImage
                  ? `点击预览图片：${att.filename}`
                  : `${att.filename}${tok ? ` (${tok})` : ''}`
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] max-w-[220px] transition-colors ${baseClass} ${
                isImage ? 'cursor-pointer hover:opacity-90' : 'cursor-default'
              }`}
            >
              <AuthAttachmentThumb
                attachment={att}
                className={compact ? 'w-5 h-5 rounded object-cover shrink-0' : 'w-6 h-6 rounded object-cover shrink-0'}
              />
              <span className="truncate font-medium">{att.filename}</span>
              {tok && <span className="shrink-0 text-[10px] opacity-75 font-mono">{tok}</span>}
            </button>
          );
        })}
      </div>
      {previewItem && (
        <AttachmentPreviewModal attachment={previewItem} onClose={() => setPreviewItem(null)} />
      )}
    </>
  );
};

export default ChatReasoningChain;
