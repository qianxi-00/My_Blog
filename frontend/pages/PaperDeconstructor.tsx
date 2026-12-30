import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  Award,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileText,
  FlaskConical,
  Gauge,
  Layers,
  Loader2,
  MessageSquareWarning,
  Microscope,
  Scissors,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  Trash2,
} from 'lucide-react';
import api from '../api/config';
import { ArticleListItem, getArticle, getArticles } from '../api/articles';
import { HotTopicListItem, getHotspotDetail, getHotspots } from '../api/hotspots';
import MarkdownContent from '../components/MarkdownContent';
import { useToast } from '../components/Toast';
import { buildCodeLabUrl } from '../utils/codeSandboxWorker';
import { copyToClipboard } from '../utils/helpers';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_BOUNCE, useMotion } from '../components/motion';
import {
  ParagraphDensitySegment,
  SlopDimension,
  SlopOccurrence,
  SlopTermHit,
  analyzeParagraphDensity,
  buildOpenReviewMarkdown,
  compareDeslopMetrics,
  extractRunnableCodeBlocks,
  lintTechDraft,
} from '../utils/slopLinter';
import {
  RefereeDecision,
  RefereeDimensionStatus,
  RebuttalPriority,
  buildRefereeReportMarkdown,
  buildReviewer2PoroPrompt,
  evaluateRefereeScorecard,
} from '../utils/refereeScorecard';

type PaperCriticLens = 'mechanism' | 'reviewer2' | 'deslop' | 'blueprint';

interface StreamUsage {
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens?: number;
  total_tokens: number;
  estimated?: boolean;
  model?: string;
}

interface SourceRef {
  type: 'paste' | 'article' | 'hotspot' | 'preset';
  id?: number;
  title: string;
}

const MAX_INPUT_CHARS = 12000;

const LENS_OPTIONS: ReadonlyArray<{
  id: PaperCriticLens;
  label: string;
  shortLabel: string;
  tagline: string;
  badge: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'mechanism',
    label: '核心机制与数学假设',
    shortLabel: '机制拆解',
    tagline: '抽离形式化目标函数、因果机制、隐含前提假设与复杂度对比表',
    badge: 'LaTeX + Table',
    icon: Microscope,
  },
  {
    id: 'reviewer2',
    label: 'Reviewer #2 致命追问',
    shortLabel: '审稿人压测',
    tagline: '模拟顶会苛刻审稿人，直击消融漏洞、混淆变量与长尾失效边界',
    badge: 'Failure Modes',
    icon: Swords,
  },
  {
    id: 'deslop',
    label: '去 AI 腔工程脱水改写',
    shortLabel: '脱水改写',
    tagline: '清零套话、虚构算术与空洞排比，100% 保留真实公式与实验数据',
    badge: 'Anti-Slop',
    icon: Scissors,
  },
  {
    id: 'blueprint',
    label: '架构图 + Python 伪代码',
    shortLabel: '蓝图与代码',
    tagline: '自动提炼 Mermaid 架构图 + 零重依赖纯标准库 Python 核心验证代码',
    badge: 'Mermaid + /lab',
    icon: Layers,
  },
];

const DEMO_SAMPLES: ReadonlyArray<{
  id: string;
  label: string;
  tag: string;
  title: string;
  content: string;
}> = [
  {
    id: 'hardcore-paper',
    label: '高含金量范本 · FlashSparse',
    tag: 'S 级对照',
    title: 'FlashSparse：128K 长上下文块稀疏注意力的 HBM 访存压缩',
    content: `## 128K 长上下文下的 HBM 带宽瓶颈

在 128K 序列长度与 Llama-3.1-8B（32 层、8 KV Head、BF16）配置下，单请求 KV Cache 占用达到 16.8 GB，Decode 阶段受限于 HBM 访存带宽而非算力，算术强度不足 4 FLOPs/Byte。

## 块级动态路由与在线 Softmax 融合

给定查询向量 $Q \\in \\mathbb{R}^{N \\times d}$ 与按块大小 $B=64$ 聚合的键值摘要 $\\bar{K}_j$，路由分数由块内极值包络计算：

$$s_{i,j} = \\frac{q_i \\cdot \\bar{K}_j^\\top}{\\sqrt{d}} + \\alpha \\|K_j - \\bar{K}_j\\|_\\infty$$

仅保留满足 $s_{i,j} \\ge \\tau_l$ 的前 $k$ 个块进入片上 SRAM 计算，整体复杂度从 $O(N^2 d)$ 降至 $O(N k B d)$，实测 HBM 读写流量下降 68%。

\`\`\`python
import math

def block_sparse_route(q, key_blocks, top_k=2):
    d = len(q)
    scale = 1.0 / math.sqrt(d)
    scores = []
    for idx, blk in enumerate(key_blocks):
        mean_k = [sum(col) / len(blk) for col in zip(*blk)]
        dot = sum(qi * ki for qi, ki in zip(q, mean_k)) * scale
        spread = max(abs(v - mean_k[c]) for row in blk for c, v in enumerate(row))
        scores.append((dot + 0.15 * spread, idx))
    scores.sort(reverse=True)
    return [idx for _, idx in scores[:top_k]]

if __name__ == "__main__":
    q = [0.8, -0.3, 0.5, 0.2]
    blocks = [[[0.9, -0.2, 0.4, 0.1], [0.7, -0.4, 0.6, 0.3]], [[-0.5, 0.6, -0.2, 0.0], [-0.4, 0.5, -0.1, 0.1]]]
    print("Selected KV blocks:", block_sparse_route(q, blocks, top_k=1))
\`\`\`

## RULER-128K 实测对照与失效边界

| 方法 | RULER-128K (%) | KV 显存 (GB) | Prefill 加速 | 关键代价 |
| --- | --- | --- | --- | --- |
| Full Attention | 90.2 | 16.8 | 1.0x | 显存线性爆炸 |
| H2O Eviction | 81.5 | 4.2 | 1.8x | 针海检索长尾召回骤降 |
| FlashSparse | 89.4 | 4.0 | 2.7x | 序列 < 4K 时路由元数据开销占优 |

失效边界：当序列长度低于 4K tokens 或注意力分布接近均匀（如随机密码检索）时，块路由元数据开销抵消稀疏收益，吞吐反降约 6%。`,
  },
  {
    id: 'slop-draft',
    label: '重度 AI Slop 反面样本',
    tag: '体检演示',
    title: '重塑格局！AI Agent 生态如何构建全链路技术护城河',
    content: `## 背景介绍

在当今 AI 时代，大模型不仅是技术演进的产物，更是推动行业范式转移的核心引擎。值得一提的是，随着算力与数据的持续汇聚，Agent 生态正在全面赋能千行百业，构建起坚不可摧的商业护城河与技术闭环。首先，我们需要理解其底层逻辑；其次，我们要算清投入产出的账本；最后，我们要用全链路闭环思维审视整个生态的长期账本。本质上，这不只是一次工具升级，换句话说，它本质上是一场降维打击，换句话说，谁掌握了生态闭环谁就掌握了未来账本。

## 核心原理解析

值得注意的是，假设某模型在企业知识库问答中推理耗时为 100ms（笔者构造，示例设定，非论文实测），经过我们的多步调度优化后能够极大提升响应速度、显著增强推理精度、全面促进业务增长。不难发现，该架构既是多模态感知的抓手也是企业工作流的闭环中枢，而且在复杂任务编排场景中，这套框架通过将抽象任务拆解为多层执行节点并与外部工具协同交互从而打通端到端数据链路，同时引入多维度监控指标以持续回流反馈信号并反哺上游策略更新，使得整个智能体系统在面对动态变化的业务需求时能够维持高度一致的交付体验，不断放大组织协同效率并沉淀可复用的知识资产，进而帮助研发与运营团队在激烈竞争环境中快速建立差异化壁垒，实现从单点提效到全局智能化演进的跨越式突破，而无需对存量基础设施做出颠覆性改造，相关基准数据详见参考资料（来源待补）。

## 总结与展望

综上所述，总而言之，毫无疑问，AI Agent 的生态闭环正在加速成型。展望未来，我们坚信这一范式转移将持续赋能开发者社区，带来无限可能。`,
  },
];

const parseSSEBlock = (block: string): { eventType: string; data: Record<string, any> } | null => {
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
  const raw = dataLines.join('\n');
  let data: Record<string, any> = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { content: raw };
  }
  return { eventType, data };
};

const parseHttpError = (raw: string, fallback: string): string => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed?.detail === 'string') return parsed.detail;
    if (Array.isArray(parsed?.detail) && parsed.detail[0]?.msg) {
      return String(parsed.detail[0].msg);
    }
    if (typeof parsed?.message === 'string') return parsed.message;
  } catch {
    // plain text
  }
  return trimmed;
};

const GRADE_STYLE: Record<'S' | 'A' | 'B' | 'C' | 'D', { ring: string; badge: string; text: string }> = {
  S: {
    ring: 'stroke-emerald-500',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  A: {
    ring: 'stroke-sky-500',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    text: 'text-sky-600 dark:text-sky-400',
  },
  B: {
    ring: 'stroke-amber-500',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    text: 'text-amber-600 dark:text-amber-400',
  },
  C: {
    ring: 'stroke-orange-500',
    badge: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
    text: 'text-orange-600 dark:text-orange-400',
  },
  D: {
    ring: 'stroke-rose-500',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    text: 'text-rose-600 dark:text-rose-400',
  },
};

const STATUS_BADGE: Record<SlopDimension['status'], string> = {
  pass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  warn: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  fail: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
};

const STATUS_BAR: Record<SlopDimension['status'], string> = {
  pass: 'bg-emerald-500',
  warn: 'bg-amber-500',
  fail: 'bg-rose-500',
};

const REFEREE_DECISION_STYLE: Record<
  RefereeDecision,
  { badge: string; scoreText: string; ring: string }
> = {
  'Oral Top 2%': {
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
    scoreText: 'text-emerald-600 dark:text-emerald-400',
    ring: 'border-emerald-500/40',
  },
  Spotlight: {
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
    scoreText: 'text-sky-600 dark:text-sky-400',
    ring: 'border-sky-500/40',
  },
  'Weak Accept': {
    badge: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/35',
    scoreText: 'text-indigo-600 dark:text-indigo-400',
    ring: 'border-indigo-500/40',
  },
  Borderline: {
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35',
    scoreText: 'text-amber-600 dark:text-amber-400',
    ring: 'border-amber-500/40',
  },
  'Reject — Needs Empirical Revision': {
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35',
    scoreText: 'text-rose-600 dark:text-rose-400',
    ring: 'border-rose-500/40',
  },
};

const REFEREE_DIM_BADGE: Record<RefereeDimensionStatus, string> = {
  strong: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  acceptable: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
  weak: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

const REFEREE_DIM_BAR: Record<RefereeDimensionStatus, string> = {
  strong: 'bg-emerald-500',
  acceptable: 'bg-amber-500',
  weak: 'bg-rose-500',
};

const REBUTTAL_PRIORITY_BADGE: Record<RebuttalPriority, string> = {
  P0: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35',
  P1: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35',
  P2: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
};

const RADAR_CX = 140;
const RADAR_CY = 122;
const RADAR_MAX_R = 78;

function getRadarVertex(index: number, total: number, radius: number): { x: number; y: number } {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / total;
  return {
    x: Number((RADAR_CX + radius * Math.cos(angle)).toFixed(1)),
    y: Number((RADAR_CY + radius * Math.sin(angle)).toFixed(1)),
  };
}

function buildRadarPolygonPoints(values: number[], maxVal = 10): string {
  return values
    .map((val, idx) => {
      const ratio = Math.max(0.08, Math.min(1, val / maxVal));
      const pt = getRadarVertex(idx, values.length, RADAR_MAX_R * ratio);
      return `${pt.x},${pt.y}`;
    })
    .join(' ');
}

const PaperDeconstructor: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  // Left editor & sample state
  const [draft, setDraft] = useState<string>(DEMO_SAMPLES[0].content);
  const [draftTitle, setDraftTitle] = useState<string>(DEMO_SAMPLES[0].title);
  const [sourceRef, setSourceRef] = useState<SourceRef>({
    type: 'preset',
    title: DEMO_SAMPLES[0].title,
  });
  const [editorView, setEditorView] = useState<'edit' | 'highlight'>('edit');
  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [focusedSegmentIdx, setFocusedSegmentIdx] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const segmentNodeRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Site sample picker state
  const [sitePickerOpen, setSitePickerOpen] = useState(false);
  const [siteLoading, setSiteLoading] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [siteHotspots, setSiteHotspots] = useState<HotTopicListItem[]>([]);
  const [siteArticles, setSiteArticles] = useState<ArticleListItem[]>([]);

  // Right 4-lens AI critic stream state
  const [lens, setLens] = useState<PaperCriticLens>(() => {
    const q = searchParams.get('lens');
    if (q === 'mechanism' || q === 'reviewer2' || q === 'deslop' || q === 'blueprint') return q;
    return 'mechanism';
  });
  const [lastRunLens, setLastRunLens] = useState<PaperCriticLens | null>(null);
  const [lastRunDraft, setLastRunDraft] = useState<string>('');
  const [outputViewMode, setOutputViewMode] = useState<'rendered' | 'diff'>('rendered');
  const [diffOnlyChanges, setDiffOnlyChanges] = useState(false);
  const [enableThinking, setEnableThinking] = useState(false);
  const [temperature, setTemperature] = useState<number>(0.4);
  const [streaming, setStreaming] = useState(false);
  const [thinking, setThinking] = useState('');
  const [thinkingOpen, setThinkingOpen] = useState(true);
  const [output, setOutput] = useState('');
  const [usage, setUsage] = useState<StreamUsage | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [copiedOutput, setCopiedOutput] = useState(false);
  const [copiedReview, setCopiedReview] = useState(false);
  const [copiedReferee, setCopiedReferee] = useState(false);
  const [checkedRebuttals, setCheckedRebuttals] = useState<Record<string, boolean>>({});
  const [selectedCodeIdx, setSelectedCodeIdx] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    document.title = '论文拆解与反Slop体检台 · DevLog';
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Optional deep link: /deconstruct?hotspot_id=42 or ?article_id=12
  useEffect(() => {
    const rawHotspotId = Number(searchParams.get('hotspot_id'));
    const rawArticleId = Number(searchParams.get('article_id'));
    let active = true;

    const loadDeepLink = async () => {
      if (Number.isInteger(rawHotspotId) && rawHotspotId > 0) {
        setLoadingSampleId(`hotspot-${rawHotspotId}`);
        try {
          const detail = await getHotspotDetail(rawHotspotId);
          if (!active) return;
          const md = (detail.analysis_md || detail.summary || '').trim();
          if (md) {
            setDraft(md.slice(0, MAX_INPUT_CHARS));
            setDraftTitle(detail.title);
            setSourceRef({ type: 'hotspot', id: detail.id, title: detail.title });
          }
        } catch {
          if (active) showToast('未能载入指定站内热点，已保留默认示例', 'error');
        } finally {
          if (active) setLoadingSampleId(null);
        }
      } else if (Number.isInteger(rawArticleId) && rawArticleId > 0) {
        setLoadingSampleId(`article-${rawArticleId}`);
        try {
          const detail = await getArticle(rawArticleId);
          if (!active) return;
          const md = (detail.content_md || detail.summary || '').trim();
          if (md) {
            setDraft(md.slice(0, MAX_INPUT_CHARS));
            setDraftTitle(detail.title);
            setSourceRef({ type: 'article', id: detail.id, title: detail.title });
          }
        } catch {
          if (active) showToast('未能载入指定站内文章，已保留默认示例', 'error');
        } finally {
          if (active) setLoadingSampleId(null);
        }
      }
    };

    void loadDeepLink();
    return () => {
      active = false;
    };
  }, [searchParams, showToast]);

  // Real-time 0ms anti-AI Slop linter, paragraph information density heatmap & 5-dim NeurIPS/ICLR scorecard
  const normalizedDraft = useMemo(() => draft.replace(/\r\n/g, '\n'), [draft]);
  const lintReport = useMemo(() => lintTechDraft(normalizedDraft), [normalizedDraft]);
  const densitySegments = useMemo(() => analyzeParagraphDensity(normalizedDraft), [normalizedDraft]);
  const refereeScorecard = useMemo(
    () =>
      evaluateRefereeScorecard(normalizedDraft, {
        lintReport,
        hasAiOutput: output.trim().length > 0,
      }),
    [lintReport, normalizedDraft, output],
  );

  const isDeslopAvailable =
    output.trim().length > 0 &&
    (lastRunLens === 'deslop' || (lastRunLens === null && lens === 'deslop'));

  const deslopComparison = useMemo(() => {
    if (!isDeslopAvailable) return null;
    const baseDraft = lastRunDraft || normalizedDraft;
    return compareDeslopMetrics(baseDraft, output);
  }, [isDeslopAvailable, lastRunDraft, normalizedDraft, output]);

  // Detect runnable Python/JS code blocks in streamed AI output for "/lab" one-click handoff
  const runnableBlocks = useMemo(() => extractRunnableCodeBlocks(output), [output]);
  useEffect(() => {
    if (selectedCodeIdx >= runnableBlocks.length) {
      setSelectedCodeIdx(0);
    }
  }, [runnableBlocks.length, selectedCodeIdx]);

  // Clear selected hit term if it no longer exists in the draft
  useEffect(() => {
    if (selectedTerm && !lintReport.termHits.some((h) => h.term === selectedTerm)) {
      setSelectedTerm(null);
    }
  }, [lintReport.termHits, selectedTerm]);

  // Reset focused heatmap segment if draft changed and index is out of range
  useEffect(() => {
    if (focusedSegmentIdx !== null && focusedSegmentIdx >= densitySegments.length) {
      setFocusedSegmentIdx(null);
    }
  }, [densitySegments.length, focusedSegmentIdx]);

  // Fallback to rendered view if diff comparison is no longer applicable
  useEffect(() => {
    if (outputViewMode === 'diff' && !deslopComparison) {
      setOutputViewMode('rendered');
    }
  }, [deslopComparison, outputViewMode]);

  const loadSiteSampleList = useCallback(async () => {
    if (siteHotspots.length > 0 || siteArticles.length > 0 || siteLoading) return;
    setSiteLoading(true);
    try {
      const [hotRes, artRes] = await Promise.allSettled([
        getHotspots({ page: 1, page_size: 6, status: 'published', sort: 'hottest' }),
        getArticles({ page: 1, page_size: 4, status: 'published' }),
      ]);
      if (hotRes.status === 'fulfilled') {
        const list = hotRes.value?.data || [];
        setSiteHotspots(list.slice(0, 6));
      }
      if (artRes.status === 'fulfilled') {
        const list = artRes.value?.data || [];
        setSiteArticles(list.slice(0, 4));
      }
    } finally {
      setSiteLoading(false);
    }
  }, [siteArticles.length, siteHotspots.length, siteLoading]);

  const handleToggleSitePicker = () => {
    const next = !sitePickerOpen;
    setSitePickerOpen(next);
    if (next) {
      void loadSiteSampleList();
    }
  };

  const handleLoadSiteHotspot = async (item: HotTopicListItem) => {
    setLoadingSampleId(`hotspot-${item.id}`);
    try {
      const detail = await getHotspotDetail(item.id);
      const md = (detail.analysis_md || detail.summary || '').trim();
      if (!md) {
        showToast('该热点暂无 Markdown 正文', 'error');
        return;
      }
      setDraft(md.slice(0, MAX_INPUT_CHARS));
      setDraftTitle(detail.title);
      setSourceRef({ type: 'hotspot', id: detail.id, title: detail.title });
      setSitePickerOpen(false);
      setSelectedTerm(null);
      showToast(
        md.length > MAX_INPUT_CHARS
          ? `已载入《${detail.title.slice(0, 20)}》（按 12,000 字上限截取）`
          : `已载入站内热点《${detail.title.slice(0, 24)}》`,
        'success',
      );
    } catch {
      showToast('载入站内热点失败，请稍后重试', 'error');
    } finally {
      setLoadingSampleId(null);
    }
  };

  const handleLoadSiteArticle = async (item: ArticleListItem) => {
    setLoadingSampleId(`article-${item.id}`);
    try {
      const detail = await getArticle(item.id);
      const md = (detail.content_md || detail.summary || '').trim();
      if (!md) {
        showToast('该文章暂无 Markdown 正文', 'error');
        return;
      }
      setDraft(md.slice(0, MAX_INPUT_CHARS));
      setDraftTitle(detail.title);
      setSourceRef({ type: 'article', id: detail.id, title: detail.title });
      setSitePickerOpen(false);
      setSelectedTerm(null);
      showToast(
        md.length > MAX_INPUT_CHARS
          ? `已载入《${detail.title.slice(0, 20)}》（按 12,000 字上限截取）`
          : `已载入站内文章《${detail.title.slice(0, 24)}》`,
        'success',
      );
    } catch {
      showToast('载入站内文章失败，请稍后重试', 'error');
    } finally {
      setLoadingSampleId(null);
    }
  };

  const handleLoadPreset = (preset: (typeof DEMO_SAMPLES)[number]) => {
    setDraft(preset.content);
    setDraftTitle(preset.title);
    setSourceRef({ type: 'preset', title: preset.title });
    setSelectedTerm(null);
    setCheckedRebuttals({});
    setEditorView(preset.id === 'slop-draft' ? 'highlight' : 'edit');
    showToast(`已载入示例：${preset.label}`, 'success');
  };

  const handleRunCritic = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      showToast('请先粘贴待拆解的技术稿件或载入站内文章样本', 'error');
      return;
    }
    if (/^https?:\/\/\S+$/i.test(trimmed)) {
      showToast('安全只读模式不支持外部 URL 抓取，请直接粘贴论文/稿件正文', 'error');
      return;
    }
    if (trimmed.length > MAX_INPUT_CHARS) {
      showToast(`输入正文超过 ${MAX_INPUT_CHARS.toLocaleString()} 字符上限，请精简后再拆解`, 'error');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setLastRunLens(lens);
    setLastRunDraft(trimmed);
    setOutputViewMode('rendered');
    setThinking('');
    setOutput('');
    setUsage(null);
    setStreamError(null);
    setSelectedCodeIdx(0);

    const token = localStorage.getItem('access_token');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const requestBody: Record<string, unknown> = {
      content: trimmed,
      title: draftTitle.trim() || undefined,
      lens,
      enable_thinking: enableThinking,
      temperature,
      max_tokens: lens === 'deslop' ? 3200 : 2600,
    };

    try {
      const response = await fetch(`${api.defaults.baseURL}/chat/paper-critic/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(parseHttpError(errText, response.statusText || '拆解请求失败'));
      }
      if (!response.body) {
        throw new Error('后端未返回流式数据');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const handleBlock = (block: string) => {
        const parsed = parseSSEBlock(block);
        if (!parsed) return;
        const { eventType, data } = parsed;
        if (eventType === 'reasoning' || eventType === 'thinking') {
          const delta = String(data.content ?? '');
          if (delta) setThinking((prev) => prev + delta);
        } else if (eventType === 'text') {
          const delta = String(data.content ?? '');
          if (delta) setOutput((prev) => prev + delta);
        } else if (eventType === 'usage') {
          setUsage({
            prompt_tokens: Number(data.prompt_tokens ?? 0),
            completion_tokens: Number(data.completion_tokens ?? 0),
            reasoning_tokens: Number(data.reasoning_tokens ?? 0),
            total_tokens: Number(data.total_tokens ?? 0),
            estimated: Boolean(data.estimated),
            model: typeof data.model === 'string' ? data.model : undefined,
          });
        } else if (eventType === 'error') {
          setStreamError(String(data.message || data.detail || '流式拆解服务暂时不可用'));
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
            handleBlock(block);
          }
        }
        if (buffer.trim()) handleBlock(buffer);
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        const msg = err?.message || 'AI 拆解服务暂时不可用';
        setStreamError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setStreaming(false);
    }
  };

  const handleStopStream = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleCopyOutput = async () => {
    if (!output.trim()) return;
    const ok = await copyToClipboard(output);
    if (ok) {
      setCopiedOutput(true);
      showToast('已复制精修拆解结果（Markdown）', 'success');
      window.setTimeout(() => setCopiedOutput(false), 1800);
    } else {
      showToast('复制失败，请手动选中复制', 'error');
    }
  };

  const handleSendToLab = () => {
    const target = runnableBlocks[selectedCodeIdx] || runnableBlocks[0];
    if (!target) return;
    const url = buildCodeLabUrl(target.code, target.lang, `deconstruct-${lens}`);
    navigate(url);
  };

  const handleClickTermTag = (hit: SlopTermHit) => {
    setSelectedTerm((prev) => (prev === hit.term ? null : hit.term));
    setEditorView('highlight');
  };

  const scrollToSegment = useCallback(
    (seg: ParagraphDensitySegment, mode: 'edit' | 'highlight') => {
      if (mode === 'edit') {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        try {
          ta.setSelectionRange(seg.charStart, seg.charEnd);
        } catch {
          // ignore selection errors on detached nodes
        }
        const totalLines = Math.max(1, normalizedDraft.split('\n').length);
        const ratio = Math.max(0, (seg.lineStart - 1) / totalLines);
        ta.scrollTop = Math.max(0, Math.round(ratio * ta.scrollHeight - 36));
      } else {
        const node = segmentNodeRefs.current[seg.index];
        if (node && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    },
    [normalizedDraft],
  );

  const handleFocusSegment = useCallback(
    (seg: ParagraphDensitySegment) => {
      setFocusedSegmentIdx(seg.index);
      scrollToSegment(seg, editorView);
    },
    [editorView, scrollToSegment],
  );

  const handleJumpSegmentInHighlight = useCallback(
    (seg: ParagraphDensitySegment) => {
      setFocusedSegmentIdx(seg.index);
      setEditorView('highlight');
      window.setTimeout(() => {
        scrollToSegment(seg, 'highlight');
      }, 0);
    },
    [scrollToSegment],
  );

  const buildCurrentOpenReviewMd = useCallback(() => {
    return buildOpenReviewMarkdown({
      title: draftTitle || sourceRef.title || 'Untitled Technical Draft',
      draft: normalizedDraft,
      lintReport,
      densitySegments,
      lens: lastRunLens || lens,
      aiOutput: output,
      deslopComparison,
    });
  }, [densitySegments, deslopComparison, draftTitle, lastRunLens, lens, lintReport, normalizedDraft, output, sourceRef.title]);

  const handleDownloadOpenReview = useCallback(() => {
    if (!normalizedDraft.trim()) {
      showToast('请先输入待评审的技术稿件正文', 'error');
      return;
    }
    const md = buildCurrentOpenReviewMd();
    const rawSlug = (draftTitle || sourceRef.title || 'draft')
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const filename = `openreview-${rawSlug || 'report'}.md`;

    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`已导出 OpenReview 审稿报告：${filename}`, 'success');
    } catch {
      showToast('导出文件失败，请尝试右侧一键复制评审报告', 'error');
    }
  }, [buildCurrentOpenReviewMd, draftTitle, normalizedDraft, showToast, sourceRef.title]);

  const handleCopyOpenReview = useCallback(async () => {
    if (!normalizedDraft.trim()) {
      showToast('请先输入待评审的技术稿件正文', 'error');
      return;
    }
    const md = buildCurrentOpenReviewMd();
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedReview(true);
      showToast('已复制 OpenReview 结构化评审报告（Markdown）', 'success');
      window.setTimeout(() => setCopiedReview(false), 1800);
    } else {
      showToast('复制失败，请稍后重试', 'error');
    }
  }, [buildCurrentOpenReviewMd, normalizedDraft, showToast]);

  const handleAdoptDeslopDraft = useCallback(() => {
    if (!output.trim()) return;
    setDraft(output.trim().slice(0, MAX_INPUT_CHARS));
    setOutputViewMode('rendered');
    setFocusedSegmentIdx(null);
    setSelectedTerm(null);
    showToast('已将脱水精修稿应用至左侧编辑器，0ms 体检已实时重算', 'success');
  }, [output, showToast]);

  const handleDownloadRefereeReport = useCallback(() => {
    if (refereeScorecard.isEmpty) {
      showToast('请先输入待评审的技术稿件正文', 'error');
      return;
    }
    const md = buildRefereeReportMarkdown({
      title: draftTitle || sourceRef.title || 'Untitled Technical Manuscript',
      scorecard: refereeScorecard,
      lintReport,
    });
    const rawSlug = (draftTitle || sourceRef.title || 'manuscript')
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const filename = `referee-scorecard-${rawSlug || 'report'}.md`;

    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`已导出 NeurIPS/ICLR 评审报告：${filename}`, 'success');
    } catch {
      showToast('导出评审报告失败，请使用「复制评审卡」按钮', 'error');
    }
  }, [draftTitle, lintReport, refereeScorecard, showToast, sourceRef.title]);

  const handleCopyRefereeReport = useCallback(async () => {
    if (refereeScorecard.isEmpty) {
      showToast('请先输入待评审的技术稿件正文', 'error');
      return;
    }
    const md = buildRefereeReportMarkdown({
      title: draftTitle || sourceRef.title || 'Untitled Technical Manuscript',
      scorecard: refereeScorecard,
      lintReport,
    });
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedReferee(true);
      showToast('已复制 NeurIPS/ICLR 五维评审体检报告（Markdown）', 'success');
      window.setTimeout(() => setCopiedReferee(false), 1800);
    } else {
      showToast('复制失败，请稍后重试', 'error');
    }
  }, [draftTitle, lintReport, refereeScorecard, showToast, sourceRef.title]);

  const handleAskReviewer2Poro = useCallback(() => {
    if (refereeScorecard.isEmpty) {
      showToast('请先输入或载入一篇稿件后再开启 Reviewer #2 模拟辩论', 'error');
      return;
    }
    const question = buildReviewer2PoroPrompt({
      title: draftTitle || sourceRef.title || '当前技术稿件',
      draft: normalizedDraft,
      scorecard: refereeScorecard,
    });
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast('已唤醒小魄罗进入 Reviewer #2 模拟辩论模式', 'info');
  }, [draftTitle, normalizedDraft, refereeScorecard, showToast, sourceRef.title]);

  const handleToggleRebuttalItem = useCallback((id: string) => {
    setCheckedRebuttals((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  // Highlighted preview segments (preserves exact spans + paragraph anchors for heatmap jump)
  const highlightedNodes = useMemo(() => {
    if (!normalizedDraft) return null;
    const spans: SlopOccurrence[] = selectedTerm
      ? lintReport.matchSpans.filter((s) => s.term === selectedTerm)
      : lintReport.matchSpans;

    const renderRangeWithSpans = (start: number, end: number, keyPrefix: string): React.ReactNode => {
      const localSpans = spans.filter((sp) => sp.start >= start && sp.end <= end);
      if (localSpans.length === 0) {
        return normalizedDraft.slice(start, end);
      }
      const parts: React.ReactNode[] = [];
      let cursor = start;
      localSpans.forEach((sp, i) => {
        if (sp.start > cursor) {
          parts.push(
            <React.Fragment key={`${keyPrefix}-t-${i}`}>{normalizedDraft.slice(cursor, sp.start)}</React.Fragment>,
          );
        }
        const cls =
          sp.category === 'fabrication'
            ? 'bg-rose-500/20 text-rose-800 dark:text-rose-200 ring-1 ring-rose-500/40 rounded px-0.5 font-semibold'
            : sp.category === 'buzzword'
              ? 'bg-amber-400/25 text-amber-900 dark:text-amber-200 ring-1 ring-amber-500/40 rounded px-0.5 font-medium'
              : 'bg-orange-400/20 text-orange-900 dark:text-orange-200 ring-1 ring-orange-500/35 rounded px-0.5';
        parts.push(
          <mark key={`${keyPrefix}-m-${i}`} title={`L${sp.line} · 命中「${sp.term}」`} className={cls}>
            {normalizedDraft.slice(sp.start, sp.end)}
          </mark>,
        );
        cursor = sp.end;
      });
      if (cursor < end) {
        parts.push(<React.Fragment key={`${keyPrefix}-end`}>{normalizedDraft.slice(cursor, end)}</React.Fragment>);
      }
      return parts;
    };

    if (densitySegments.length === 0) {
      return <span>{renderRangeWithSpans(0, normalizedDraft.length, 'all')}</span>;
    }

    const blocks: React.ReactNode[] = [];
    let cursor = 0;
    for (const seg of densitySegments) {
      if (seg.charStart > cursor) {
        blocks.push(
          <React.Fragment key={`gap-${seg.index}`}>
            {renderRangeWithSpans(cursor, seg.charStart, `gap-${seg.index}`)}
          </React.Fragment>,
        );
      }
      const isFocused = focusedSegmentIdx === seg.index;
      const borderCls =
        seg.level === 'low'
          ? isFocused
            ? 'border-l-4 border-rose-500 bg-rose-500/12 ring-1 ring-rose-500/45 pl-2.5 py-1 rounded-r-lg'
            : 'border-l-2 border-rose-400/70 pl-2'
          : seg.level === 'high'
            ? isFocused
              ? 'border-l-4 border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40 pl-2.5 py-1 rounded-r-lg'
              : 'border-l-2 border-emerald-400/60 pl-2'
            : isFocused
              ? 'border-l-4 border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/40 pl-2.5 py-1 rounded-r-lg'
              : 'border-l-2 border-slate-300/60 dark:border-slate-700/60 pl-2';

      blocks.push(
        <div
          key={`seg-${seg.index}`}
          ref={(el) => {
            segmentNodeRefs.current[seg.index] = el;
          }}
          data-segment-index={seg.index}
          data-density-level={seg.level}
          className={`transition-all ${borderCls}`}
        >
          {renderRangeWithSpans(seg.charStart, seg.charEnd, `seg-${seg.index}`)}
        </div>,
      );
      cursor = seg.charEnd;
    }
    if (cursor < normalizedDraft.length) {
      blocks.push(
        <React.Fragment key="gap-tail">
          {renderRangeWithSpans(cursor, normalizedDraft.length, 'tail')}
        </React.Fragment>,
      );
    }
    return blocks;
  }, [densitySegments, focusedSegmentIdx, lintReport.matchSpans, normalizedDraft, selectedTerm]);

  const densityCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const seg of densitySegments) {
      if (seg.level === 'high') high += 1;
      else if (seg.level === 'medium') medium += 1;
      else low += 1;
    }
    return { high, medium, low };
  }, [densitySegments]);

  const focusedSegment =
    focusedSegmentIdx !== null ? densitySegments[focusedSegmentIdx] || null : null;

  const activeLensMeta = LENS_OPTIONS.find((item) => item.id === lens) || LENS_OPTIONS[0];
  const gradeStyle = GRADE_STYLE[lintReport.grade];
  const ringCircumference = 2 * Math.PI * 30;
  const ringOffset = ringCircumference * (1 - lintReport.score / 100);
  const selectedHitDetail = selectedTerm
    ? lintReport.termHits.find((h) => h.term === selectedTerm) || null
    : null;
  const charRatio = Math.min(1, draft.length / MAX_INPUT_CHARS);
  const primaryRunnable = runnableBlocks[selectedCodeIdx] || runnableBlocks[0] || null;
  const refereeDecisionStyle = REFEREE_DECISION_STYLE[refereeScorecard.decision];
  const radarDataPoints = useMemo(
    () => buildRadarPolygonPoints(refereeScorecard.dimensions.map((d) => d.score), 10),
    [refereeScorecard.dimensions],
  );
  const completedRebuttalCount = refereeScorecard.rebuttalChecklist.filter((item) => checkedRebuttals[item.id]).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 overflow-x-hidden">
      {/* Header */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20">
              <Microscope className="w-3.5 h-3.5" />
              DevLog Paper Copilot
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
              <ShieldCheck className="w-3.5 h-3.5" />
              100% 物理只读 · 0ms 本地反 Slop
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            论文拆解台 &amp; 反 AI Slop 体检器
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
            左侧 0 网络延迟定量诊断技术稿件含金量并高亮套话/虚构病灶；右侧四棱镜流式深度拆解（数学假设 / Reviewer #2 追问 / 脱水改写 / Mermaid 与可运行 Python 蓝图），生成代码一键送入 <code className="text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">/lab</code> 沙箱验证。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {DEMO_SAMPLES.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleLoadPreset(preset)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-300 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-primary-500" />
              <span>{preset.label}</span>
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                {preset.tag}
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={handleToggleSitePicker}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              sitePickerOpen
                ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300'
                : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>载入站内文章</span>
            {sitePickerOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Collapsible Site Sample Drawer */}
      {sitePickerOpen && (
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              从 DevLog 站内已发布热点 / 原创文章一键导入正文（仅只读拉取公开 Markdown）
            </div>
            <button
              type="button"
              onClick={() => setSitePickerOpen(false)}
              className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            >
              收起
            </button>
          </div>
          {siteLoading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              正在读取站内已发布文章列表…
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  站内 AI 热点 / 论文精读
                </div>
                {siteHotspots.length === 0 ? (
                  <p className="text-xs text-slate-500">暂无可载入的热点样本，可先体验上方内置示例。</p>
                ) : (
                  <div className="space-y-1.5">
                    {siteHotspots.map((item) => {
                      const busy = loadingSampleId === `hotspot-${item.id}`;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void handleLoadSiteHotspot(item)}
                          className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 hover:border-primary-400 dark:hover:border-primary-500 text-xs transition-colors"
                        >
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {item.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-slate-500">
                            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : item.primary_category || '热点'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  站内原创技术文章
                </div>
                {siteArticles.length === 0 ? (
                  <p className="text-xs text-slate-500">暂无可载入的原创文章样本。</p>
                ) : (
                  <div className="space-y-1.5">
                    {siteArticles.map((item) => {
                      const busy = loadingSampleId === `article-${item.id}`;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void handleLoadSiteArticle(item)}
                          className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 hover:border-primary-400 dark:hover:border-primary-500 text-xs transition-colors"
                        >
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {item.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-slate-500">
                            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : item.category || '文章'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Main 2-Column Split Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* ================= LEFT COLUMN: Draft Input + 0ms Anti-Slop Dashboard ================= */}
        <section className="lg:col-span-6 space-y-5 min-w-0">
          {/* Input Card */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  待检稿件 / 论文节选
                </span>
                {sourceRef.type !== 'paste' && (
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                    {sourceRef.type === 'hotspot'
                      ? `热点 #${sourceRef.id}`
                      : sourceRef.type === 'article'
                        ? `文章 #${sourceRef.id}`
                        : '内置样本'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-950 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setEditorView('edit')}
                    className={`px-2 py-1 rounded-md font-medium transition-colors ${
                      editorView === 'edit'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    编辑正文
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorView('highlight')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                      editorView === 'highlight'
                        ? 'bg-amber-500 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Eye className="w-3 h-3" />
                    病灶高亮 ({lintReport.matchSpans.length})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setDraft('');
                    setDraftTitle('');
                    setSourceRef({ type: 'paste', title: '' });
                    setSelectedTerm(null);
                    setFocusedSegmentIdx(null);
                    setCheckedRebuttals({});
                    setEditorView('edit');
                  }}
                  title="清空输入"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-3">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                maxLength={240}
                placeholder="可选：填写论文或技术文章标题（辅助拆解上下文）"
                aria-label="稿件标题"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
              />

              {/* Paragraph-level Engineering Information Density Heatmap Bar */}
              {densitySegments.length > 0 && (
                <div
                  data-testid="paragraph-density-heatmap"
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                      <Activity className="w-3.5 h-3.5 text-primary-500" />
                      段落级信息密度热力谱（点击色块聚焦对应段落）
                    </span>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                        <span className="w-2 h-2 rounded-sm bg-emerald-500" />
                        硬核 {densityCounts.high}
                      </span>
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                        <span className="w-2 h-2 rounded-sm bg-amber-400" />
                        常规 {densityCounts.medium}
                      </span>
                      <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                        <span className="w-2 h-2 rounded-sm bg-rose-500" />
                        重灾 {densityCounts.low}
                      </span>
                    </div>
                  </div>

                  <div
                    role="list"
                    aria-label="段落信息密度热力导航谱"
                    className="flex items-stretch gap-1 w-full overflow-x-auto pb-0.5"
                  >
                    {densitySegments.map((seg) => {
                      const isFocused = focusedSegmentIdx === seg.index;
                      const levelCls =
                        seg.level === 'high'
                          ? 'bg-emerald-500/85 hover:bg-emerald-500 text-white'
                          : seg.level === 'low'
                            ? 'bg-rose-500/90 hover:bg-rose-500 text-white'
                            : 'bg-amber-400/85 hover:bg-amber-400 text-slate-900';
                      const focusRing = isFocused
                        ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white dark:ring-offset-slate-950 scale-[1.03]'
                        : 'opacity-90 hover:opacity-100';
                      const labelPrefix =
                        seg.level === 'high' ? '高密度硬核段' : seg.level === 'low' ? '注水/超长重灾段' : '常规论述段';
                      return (
                        <button
                          key={`hm-${seg.index}`}
                          type="button"
                          role="listitem"
                          data-testid={`heatmap-block-${seg.index}`}
                          data-density-level={seg.level}
                          data-line-start={seg.lineStart}
                          onClick={() => handleFocusSegment(seg)}
                          style={{ flexGrow: Math.max(1, Math.min(4, Math.ceil(seg.charCount / 120))) }}
                          title={`#${seg.index + 1} [L${seg.lineStart}-L${seg.lineEnd}] ${labelPrefix} (${seg.densityScore}/100) · ${seg.reasons.join(' / ')}`}
                          className={`min-w-[22px] h-6 px-1 rounded-md text-[10px] font-mono font-bold transition-all flex items-center justify-center shrink-0 ${levelCls} ${focusRing}`}
                        >
                          {seg.index + 1}
                        </button>
                      );
                    })}
                  </div>

                  {focusedSegment && (
                    <div
                      data-testid="focused-segment-banner"
                      className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] border ${
                        focusedSegment.level === 'low'
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-200'
                          : focusedSegment.level === 'high'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                          <span>
                            已定位段落 #{focusedSegment.index + 1}（L{focusedSegment.lineStart}–L{focusedSegment.lineEnd}）
                          </span>
                          {focusedSegment.heading && (
                            <span className="truncate max-w-[180px] opacity-80">· {focusedSegment.heading}</span>
                          )}
                          <span className="font-mono px-1.5 py-0.5 rounded bg-white/70 dark:bg-slate-900/70 text-[10px]">
                            信噪比 {focusedSegment.densityScore}/100
                          </span>
                        </div>
                        <div className="text-[10px] opacity-90 truncate">
                          {focusedSegment.reasons.join(' · ')}
                        </div>
                      </div>
                      {editorView === 'edit' && (
                        <button
                          type="button"
                          onClick={() => handleJumpSegmentInHighlight(focusedSegment)}
                          className="shrink-0 px-2 py-1 rounded-md text-[10px] font-semibold bg-white/85 dark:bg-slate-900/80 border border-current/20 hover:opacity-85 transition-opacity"
                        >
                          高亮视图定位
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {editorView === 'edit' ? (
                <textarea
                  ref={textareaRef}
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setSourceRef({ type: 'paste', title: draftTitle || '用户粘贴稿件' });
                  }}
                  maxLength={MAX_INPUT_CHARS}
                  rows={12}
                  placeholder="直接粘贴论文摘要/方法章节或技术文章 Markdown 草稿（<= 12,000 字符；严禁只贴 URL）..."
                  aria-label="待拆解与体检的技术稿件正文"
                  className="w-full px-3.5 py-3 text-[13px] font-mono leading-relaxed rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/70 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40 resize-y min-h-[240px]"
                />
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded bg-rose-500/35 ring-1 ring-rose-500/50" /> 虚构/占位禁词
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded bg-amber-400/35 ring-1 ring-amber-500/50" /> 高频水词
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded bg-orange-400/30 ring-1 ring-orange-500/40" /> AI 模板套话
                      </span>
                    </div>
                    {selectedTerm && (
                      <button
                        type="button"
                        onClick={() => setSelectedTerm(null)}
                        className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
                      >
                        当前仅高亮「{selectedTerm}」· 显示全部
                      </button>
                    )}
                  </div>
                  <div
                    data-testid="slop-highlight-preview"
                    className="w-full max-h-[340px] overflow-y-auto px-3.5 py-3 text-[13px] font-mono leading-relaxed whitespace-pre-wrap break-words rounded-xl border border-amber-300/60 dark:border-amber-700/50 bg-slate-50/60 dark:bg-slate-950/80 text-slate-800 dark:text-slate-200"
                  >
                    {highlightedNodes || <span className="text-slate-400">暂无内容</span>}
                  </div>
                </div>
              )}

              {/* Footer meter */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums">
                    {draft.length.toLocaleString()} / {MAX_INPUT_CHARS.toLocaleString()} 字符
                  </span>
                  <div className="w-20 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        charRatio > 0.9 ? 'bg-rose-500' : charRatio > 0.7 ? 'bg-amber-500' : 'bg-primary-500'
                      }`}
                      style={{ width: `${Math.round(charRatio * 100)}%` }}
                    />
                  </div>
                </div>
                <span className="text-[11px]">纯前端 0ms 本地体检 · 无需登录即可体验</span>
              </div>
            </div>
          </div>

          {/* 0ms Anti-Slop Quantitative Dashboard */}
          <div
            data-testid="slop-dashboard"
            className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm p-4 sm:p-5 space-y-5"
          >
            {/* Score Hero */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="relative w-20 h-20 shrink-0">
                <svg viewBox="0 0 72 72" className="w-20 h-20 -rotate-90" aria-label={`工程含金量评分 ${lintReport.score}`}>
                  <circle
                    cx="36"
                    cy="36"
                    r="30"
                    fill="none"
                    strokeWidth="6"
                    className="stroke-slate-200 dark:stroke-slate-800"
                  />
                  <circle
                    cx="36"
                    cy="36"
                    r="30"
                    fill="none"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    className={`${gradeStyle.ring} transition-all duration-300`}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className={`text-xl font-bold font-mono tabular-nums ${gradeStyle.text}`}>
                    {lintReport.score}
                  </span>
                  <span className="text-[10px] font-medium text-slate-400">/ 100</span>
                </div>
              </div>

              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-slate-900 dark:text-white">
                      <Gauge className="w-4 h-4 text-primary-500" />
                      反 AI Slop 实时体检报告
                    </span>
                    <span className={`px-2 py-0.5 text-xs font-bold rounded-md border ${gradeStyle.badge}`}>
                      {lintReport.grade} 级
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={lintReport.isEmpty}
                      onClick={handleDownloadOpenReview}
                      data-testid="export-openreview-download-btn"
                      title="汇总当前 0ms 定量体检指标与 AI 审稿结论，下载 OpenReview 标准 Markdown 评审单"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-primary-500/35 bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 disabled:opacity-40 transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      <span>导出 OpenReview (.md)</span>
                    </button>
                    <button
                      type="button"
                      disabled={lintReport.isEmpty}
                      onClick={() => void handleCopyOpenReview()}
                      data-testid="export-openreview-copy-btn"
                      title="复制 OpenReview 结构化同行评审报告（Markdown）"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-primary-400 disabled:opacity-40 transition-colors"
                    >
                      {copiedReview ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedReview ? '已复制评审单' : '复制评审单'}</span>
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {lintReport.verdict}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    公式 {lintReport.stats.formulaCount}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    代码块 {lintReport.stats.codeBlockCount}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    表格 {lintReport.stats.tableCount}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    量化指标 {lintReport.stats.metricTokenCount}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded ${
                      lintReport.stats.slopHitTotal > 0
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    套话 {lintReport.stats.slopHitTotal}
                  </span>
                  {lintReport.stats.fabricationCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold">
                      虚构警报 {lintReport.stats.fabricationCount}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 6-Dimension Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {lintReport.dimensions.map((dim) => (
                <div
                  key={dim.id}
                  className="rounded-xl border border-slate-200/75 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3 space-y-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {dim.name}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold border ${STATUS_BADGE[dim.status]}`}>
                      {dim.score}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${STATUS_BAR[dim.status]}`}
                      style={{ width: `${dim.score}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                    {dim.summary}
                  </p>
                </div>
              ))}
            </div>

            {/* Hit Term Tags & Locator */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  命中病灶词定位标签（点击即高亮并定位行号）
                </h3>
                {lintReport.termHits.length > 0 && (
                  <span className="text-[11px] text-slate-400">共 {lintReport.termHits.length} 类词条</span>
                )}
              </div>

              {lintReport.termHits.length === 0 ? (
                <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-emerald-500/8 border border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>未检出高频 AI 水词、模板套话或虚构标记。</span>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {lintReport.termHits.map((hit) => {
                    const active = selectedTerm === hit.term;
                    const chipCls =
                      hit.category === 'fabrication'
                        ? active
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20'
                        : hit.exceeded
                          ? active
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35 hover:bg-amber-500/25'
                          : active
                            ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900 border-slate-700'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400';
                    return (
                      <button
                        key={`${hit.category}-${hit.term}`}
                        type="button"
                        onClick={() => handleClickTermTag(hit)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${chipCls}`}
                      >
                        <span>{hit.term}</span>
                        <span className="font-mono text-[11px] opacity-85">×{hit.count}</span>
                        {hit.exceeded && (
                          <span className="text-[10px] opacity-80">
                            {hit.limit === 0 ? '禁' : `>${hit.limit}`}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedHitDetail && (
                <div className="rounded-xl border border-amber-300/60 dark:border-amber-700/50 bg-amber-50/60 dark:bg-amber-950/25 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-amber-900 dark:text-amber-200">
                      「{selectedHitDetail.term}」命中 {selectedHitDetail.count} 处（建议上限 ≤ {selectedHitDetail.limit}）
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedTerm(null)}
                      className="text-[11px] text-amber-700 dark:text-amber-300 hover:underline"
                    >
                      取消筛选
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    改写建议：{selectedHitDetail.replacementHint}
                  </p>
                  <div className="space-y-1 pt-1">
                    {selectedHitDetail.occurrences.slice(0, 4).map((occ, idx) => (
                      <div
                        key={`${occ.start}-${idx}`}
                        className="font-mono text-[11px] text-slate-700 dark:text-slate-300 bg-white/80 dark:bg-slate-900/70 px-2 py-1 rounded border border-amber-200/70 dark:border-amber-800/40 truncate"
                      >
                        <span className="text-amber-600 dark:text-amber-400 mr-2">L{occ.line}</span>
                        {occ.snippet}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Actionable De-Slop Suggestions */}
            {!lintReport.isEmpty && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  可执行减脂修改建议
                </h3>
                <div className="space-y-2">
                  {lintReport.suggestions.map((sug, idx) => (
                    <div
                      key={`${sug.category}-${idx}`}
                      className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200/75 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40"
                    >
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          sug.priority === 'high'
                            ? 'text-rose-500'
                            : sug.priority === 'medium'
                              ? 'text-amber-500'
                              : 'text-emerald-500'
                        }`}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {sug.category}
                          </span>
                          <span>{sug.title}</span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {sug.action}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ================= RIGHT COLUMN: 4-Lens Streaming Critic + /lab Handoff ================= */}
        <section className="lg:col-span-6 space-y-4 min-w-0">
          {/* 4-Lens Selector & Run Bar */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm p-4 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              {LENS_OPTIONS.map((item) => {
                const Icon = item.icon;
                const active = lens === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLens(item.id)}
                    className={`text-left p-3 rounded-xl border transition-all min-w-0 ${
                      active
                        ? 'border-primary-500 bg-primary-500/10 ring-1 ring-primary-500/30'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-bold truncate ${
                          active ? 'text-primary-700 dark:text-primary-300' : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{item.shortLabel}</span>
                      </span>
                      <span className="hidden sm:inline-block shrink-0 px-1.5 py-0.5 text-[10px] font-mono rounded bg-white/80 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200/60 dark:border-slate-800">
                        {item.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
                      {item.tagline}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Controls Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/70 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={enableThinking}
                  onClick={() => setEnableThinking((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    enableThinking
                      ? 'border-violet-500/50 bg-violet-500/12 text-violet-700 dark:text-violet-300'
                      : 'border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Brain className="w-3.5 h-3.5" />
                  <span>深度思考</span>
                  <span className="text-[10px] font-mono">{enableThinking ? 'ON' : 'OFF'}</span>
                </button>

                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/80 p-0.5 bg-slate-50 dark:bg-slate-950 text-[11px]">
                  {[
                    { val: 0.2, label: '严谨' },
                    { val: 0.4, label: '均衡' },
                    { val: 0.7, label: '发散' },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => setTemperature(opt.val)}
                      className={`px-2 py-1 rounded-md font-medium transition-colors ${
                        temperature === opt.val
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {streaming ? (
                  <button
                    type="button"
                    onClick={handleStopStream}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    停止生成
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunCritic()}
                    disabled={!draft.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-primary-500 dark:hover:bg-primary-400 text-white dark:text-slate-950 shadow-sm disabled:opacity-40 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    启动「{activeLensMeta.shortLabel}」流式拆解
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Stream Output Card */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm overflow-hidden">
            {/* Output Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90">
              <div className="flex items-center gap-2 min-w-0">
                <FileCode2 className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {activeLensMeta.label} · 输出台
                </span>
                {streaming && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-primary-600 dark:text-primary-400">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    SSE 流式输出中
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {deslopComparison && (
                  <button
                    type="button"
                    data-testid="toggle-deslop-diff-btn"
                    onClick={() => setOutputViewMode((prev) => (prev === 'diff' ? 'rendered' : 'diff'))}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      outputViewMode === 'diff'
                        ? 'bg-primary-600 text-white border-primary-600 shadow-sm'
                        : 'border-primary-500/40 bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-500/20'
                    }`}
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>
                      {outputViewMode === 'diff' ? '返回精修预览' : '🔍 原稿 vs 精修 Diff & 减脂战报'}
                    </span>
                  </button>
                )}

                {primaryRunnable && (
                  <div className="inline-flex items-center gap-1">
                    {runnableBlocks.length > 1 && (
                      <select
                        value={selectedCodeIdx}
                        onChange={(e) => setSelectedCodeIdx(Number(e.target.value))}
                        aria-label="选择送入沙箱的代码块"
                        className="text-[11px] font-mono px-1.5 py-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      >
                        {runnableBlocks.map((blk, i) => (
                          <option key={`${blk.lang}-${blk.lineStart}`} value={i}>
                            #{i + 1} {blk.lang} (L{blk.lineStart})
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={handleSendToLab}
                      data-testid="send-to-lab-btn"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      <span>🧪 一键送入 /lab 沙箱运行</span>
                    </button>
                  </div>
                )}

                <m.button
                  type="button"
                  whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                  disabled={!output.trim()}
                  onClick={() => void handleCopyOutput()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-primary-400 disabled:opacity-40 transition-colors"
                >
                  <m.span key={copiedOutput ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                    {copiedOutput ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </m.span>
                  <span>{copiedOutput ? '已复制精修稿' : '一键复制精修稿'}</span>
                </m.button>
              </div>
            </div>

            {/* Thinking Accordion */}
            {thinking && (
              <div className="border-b border-slate-200/70 dark:border-slate-800 bg-violet-50/40 dark:bg-violet-950/20">
                <button
                  type="button"
                  onClick={() => setThinkingOpen((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-2 text-xs font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-500/5"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Brain className="w-3.5 h-3.5" />
                    深度思考链（{thinking.length} 字）
                  </span>
                  {thinkingOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {thinkingOpen && (
                  <div className="px-4 pb-3 max-h-56 overflow-y-auto text-xs font-mono leading-relaxed text-violet-900/80 dark:text-violet-200/80 whitespace-pre-wrap break-words">
                    {thinking}
                  </div>
                )}
              </div>
            )}

            {/* Error Banner */}
            {streamError && (
              <div className="m-4 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{streamError}</span>
              </div>
            )}

            {/* Markdown / KaTeX / Mermaid Body OR Deslop Diff & Telemetry Panel */}
            <div className="p-4 sm:p-5 min-h-[380px] max-h-[760px] overflow-y-auto">
              {output ? (
                outputViewMode === 'diff' && deslopComparison ? (
                  <div data-testid="deslop-diff-panel" className="space-y-4">
                    {/* De-Slop Compression & Score Delta Telemetry */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          字数压缩减脂率
                        </div>
                        <div
                          className={`text-lg font-bold font-mono tabular-nums ${
                            deslopComparison.compressionPercent >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-sky-600 dark:text-sky-400'
                          }`}
                        >
                          {deslopComparison.compressionPercent >= 0
                            ? `-${deslopComparison.compressionPercent}%`
                            : `+${Math.abs(deslopComparison.compressionPercent)}%`}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {deslopComparison.originalChars.toLocaleString()} →{' '}
                          {deslopComparison.revisedChars.toLocaleString()} 字
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          反 Slop 体检分跃升
                        </div>
                        <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                          <span className="text-lg font-bold text-slate-900 dark:text-white">
                            {deslopComparison.originalScore}分 → {deslopComparison.revisedScore}分
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              deslopComparison.scoreDelta >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            ({deslopComparison.scoreDelta >= 0 ? '+' : ''}
                            {deslopComparison.scoreDelta})
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          评级 {deslopComparison.originalGrade} → {deslopComparison.revisedGrade}
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          消除套话 &amp; 虚构词
                        </div>
                        <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          消除 {Math.max(0, deslopComparison.slopEliminated)} 处套话
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          套话 {deslopComparison.originalSlopCount} → {deslopComparison.revisedSlopCount}
                          {deslopComparison.originalFabricationCount > 0 &&
                            ` · 虚构 ${deslopComparison.originalFabricationCount} → ${deslopComparison.revisedFabricationCount}`}
                        </div>
                      </div>
                    </div>

                    {/* Diff Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                          +{deslopComparison.diff.addedCount} 新增行
                        </span>
                        <span className="px-2 py-0.5 rounded bg-rose-500/12 text-rose-700 dark:text-rose-300">
                          -{deslopComparison.diff.removedCount} 删除行
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                          ={deslopComparison.diff.unchangedCount} 未变行
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={diffOnlyChanges}
                            onChange={(e) => setDiffOnlyChanges(e.target.checked)}
                            className="rounded border-slate-300 dark:border-slate-700"
                          />
                          <span>仅看变动行</span>
                        </label>
                        <button
                          type="button"
                          onClick={handleAdoptDeslopDraft}
                          className="px-2.5 py-1 rounded-lg font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
                        >
                          采纳精修稿到编辑器
                        </button>
                      </div>
                    </div>

                    {/* LCS Line-by-Line Red/Green Diff */}
                    <div
                      data-testid="deslop-lcs-diff-lines"
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/70 overflow-x-auto font-mono text-xs leading-relaxed"
                    >
                      {(diffOnlyChanges
                        ? deslopComparison.diff.lines.filter((l) => l.type !== 'equal')
                        : deslopComparison.diff.lines
                      ).map((line, idx) => {
                        const rowCls =
                          line.type === 'remove'
                            ? 'bg-rose-500/12 text-rose-800 dark:text-rose-200'
                            : line.type === 'add'
                              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                              : 'text-slate-600 dark:text-slate-400';
                        const sign = line.type === 'remove' ? '-' : line.type === 'add' ? '+' : ' ';
                        return (
                          <div
                            key={`diff-${idx}`}
                            data-diff-type={line.type}
                            className={`flex items-start px-2.5 py-0.5 border-b border-slate-200/40 dark:border-slate-800/40 last:border-b-0 ${rowCls}`}
                          >
                            <span className="w-8 shrink-0 text-right pr-2 select-none opacity-55 tabular-nums">
                              {line.oldLineNumber ?? ''}
                            </span>
                            <span className="w-8 shrink-0 text-right pr-2 select-none opacity-55 tabular-nums">
                              {line.newLineNumber ?? ''}
                            </span>
                            <span className="w-4 shrink-0 select-none font-bold">{sign}</span>
                            <span className="whitespace-pre-wrap break-words flex-1 min-w-0">
                              {line.text || ' '}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="prose prose-sm prose-slate dark:prose-invert max-w-none break-words">
                    <MarkdownContent allowHtml={false}>{output}</MarkdownContent>
                  </div>
                )
              ) : (
                <div className="h-[340px] flex flex-col items-center justify-center text-center px-4 space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                    <activeLensMeta.icon className="w-6 h-6" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      就绪：{activeLensMeta.label}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {activeLensMeta.tagline}。支持 LaTeX 数学公式、GFM 对比表格、Mermaid 架构图实时渲染，生成 Python/JS 代码后可直接送入浏览器沙箱运行。
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Telemetry */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/80 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
              <div className="flex flex-wrap items-center gap-3">
                <span>接口: POST /api/v1/chat/paper-critic/stream</span>
                {usage && (
                  <span>
                    Tokens: {usage.prompt_tokens} in / {usage.completion_tokens} out ({usage.total_tokens} total
                    {usage.estimated ? ' · est' : ''})
                  </span>
                )}
              </div>
              <span>{usage?.model ? `Model: ${usage.model}` : '100% 只读 · 零落库'}</span>
            </div>
          </div>
        </section>
      </div>

      {/* ================= WAVE 16: NeurIPS / ICLR 5-Dimension Referee Scorecard & Rebuttal Workshop ================= */}
      <section
        data-testid="referee-scorecard-panel"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 shadow-sm p-4 sm:p-6 space-y-5 min-w-0"
      >
        {/* Scorecard Header & Decision Banner */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-slate-800">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Award className="w-4 h-4 text-primary-500 shrink-0" />
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                🏛️ 顶会审稿人五维评分卡 &amp; Rebuttal 改稿清单
              </h2>
              <span
                data-testid="referee-overall-badge"
                className={`px-2.5 py-0.5 rounded-md text-xs font-mono font-bold border ${refereeDecisionStyle.badge}`}
              >
                NeurIPS <RollingNumber value={refereeScorecard.overallScore} /> / 10
              </span>
              <span
                data-testid="referee-decision-badge"
                className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border ${refereeDecisionStyle.badge}`}
              >
                {refereeScorecard.decision}
              </span>
              <span
                data-testid="referee-confidence-badge"
                className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700"
              >
                Confidence {refereeScorecard.confidence} / 5
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              0ms 本地定量审计 Soundness / Empirical Grounding / Reproducibility / Signal-to-Noise / Citation &amp; Attribution 五维证据，自动生成按提分收益排序的作者 Rebuttal 行动单。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refereeScorecard.isEmpty}
              onClick={handleDownloadRefereeReport}
              data-testid="export-referee-report-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-primary-500/35 bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-500/20 disabled:opacity-40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出评审报告 (.md)</span>
            </button>
            <m.button
              type="button"
              whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
              disabled={refereeScorecard.isEmpty}
              onClick={() => void handleCopyRefereeReport()}
              data-testid="copy-referee-report-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-primary-400 disabled:opacity-40 transition-colors"
            >
              <m.span key={copiedReferee ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                {copiedReferee ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </m.span>
              <span>{copiedReferee ? '已复制评审卡' : '复制评审卡'}</span>
            </m.button>
            <button
              type="button"
              disabled={refereeScorecard.isEmpty}
              onClick={handleAskReviewer2Poro}
              data-testid="ask-reviewer2-poro-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-sm disabled:opacity-40 transition-colors"
            >
              <MessageSquareWarning className="w-3.5 h-3.5" />
              <span>模拟 Reviewer #2 灵魂拷问</span>
            </button>
          </div>
        </div>

        {/* 5-Axis SVG Radar + 5-Dimension Progress Bars */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          {/* Radar Chart */}
          <div className="lg:col-span-5 flex flex-col items-center justify-center rounded-xl border border-slate-200/75 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4 space-y-3 min-w-0">
            <svg
              viewBox="0 0 280 240"
              data-testid="referee-radar-svg"
              className="w-full max-w-[280px] h-auto"
              role="img"
              aria-label={`顶会审稿五维雷达图：总评 ${refereeScorecard.overallScore} 分（${refereeScorecard.decision}）`}
            >
              {/* Concentric pentagon grid rings */}
              {[2, 4, 6, 8, 10].map((lvl) => (
                <polygon
                  key={`ring-${lvl}`}
                  points={buildRadarPolygonPoints([lvl, lvl, lvl, lvl, lvl], 10)}
                  fill="none"
                  strokeWidth={lvl === 10 ? 1.2 : 0.8}
                  className="stroke-slate-300/80 dark:stroke-slate-700/80"
                />
              ))}

              {/* Axis spokes */}
              {refereeScorecard.dimensions.map((dim, idx) => {
                const end = getRadarVertex(idx, 5, RADAR_MAX_R);
                return (
                  <line
                    key={`axis-${dim.id}`}
                    x1={RADAR_CX}
                    y1={RADAR_CY}
                    x2={end.x}
                    y2={end.y}
                    strokeWidth={0.9}
                    className="stroke-slate-300/75 dark:stroke-slate-700/75"
                  />
                );
              })}

              {/* Score polygon */}
              <polygon
                data-testid="referee-radar-polygon"
                points={radarDataPoints}
                className="fill-primary-500/25 stroke-primary-500 dark:fill-primary-400/25 dark:stroke-primary-400"
                strokeWidth={2}
                strokeLinejoin="round"
              />

              {/* Vertices + Axis Labels */}
              {refereeScorecard.dimensions.map((dim, idx) => {
                const ratio = Math.max(0.08, Math.min(1, dim.score / 10));
                const pt = getRadarVertex(idx, 5, RADAR_MAX_R * ratio);
                const lbl = getRadarVertex(idx, 5, RADAR_MAX_R + 22);
                const anchor =
                  lbl.x < RADAR_CX - 14 ? 'end' : lbl.x > RADAR_CX + 14 ? 'start' : 'middle';
                return (
                  <g key={`node-${dim.id}`}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={3.5}
                      className="fill-primary-600 dark:fill-primary-400 stroke-white dark:stroke-slate-900"
                      strokeWidth={1.2}
                    />
                    <text
                      x={lbl.x}
                      y={lbl.y}
                      textAnchor={anchor}
                      dominantBaseline="middle"
                      className="fill-slate-600 dark:fill-slate-300 text-[10px] font-semibold"
                    >
                      {dim.shortLabel} ({dim.score})
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Evidence Telemetry Strip */}
            <div className="flex flex-wrap justify-center gap-1.5 text-[11px] font-mono">
              <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                arXiv {refereeScorecard.evidence.arxivRefs}
              </span>
              <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                GitHub {refereeScorecard.evidence.githubRefs}
              </span>
              <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                DOI {refereeScorecard.evidence.doiRefs}
              </span>
              <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                Mermaid {refereeScorecard.evidence.mermaidDiagrams}
              </span>
              {refereeScorecard.evidence.placeholderPenalties > 0 && (
                <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-semibold">
                  占位扣分 ×{refereeScorecard.evidence.placeholderPenalties}
                </span>
              )}
            </div>
          </div>

          {/* 5-Dimension Progress Bars */}
          <div className="lg:col-span-7 space-y-2.5 min-w-0">
            {refereeScorecard.dimensions.map((dim) => (
              <SpotlightCard
                key={dim.id}
                data-testid={`referee-dimension-${dim.id}`}
                className="rounded-xl border border-slate-200/75 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3 space-y-1.5 min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {dim.key}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {dim.labelZh}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold border ${REFEREE_DIM_BADGE[dim.status]}`}
                  >
                    <RollingNumber value={dim.score} /> / 10
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${REFEREE_DIM_BAR[dim.status]}`}
                    style={{ width: `${dim.score * 10}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                  {dim.summary}
                </p>
              </SpotlightCard>
            ))}
          </div>
        </div>

        {/* Strengths vs Weaknesses Two-Column Grid */}
        <div
          data-testid="referee-sw-grid"
          className="grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-2 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Top Strengths（核心加分项）</span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {refereeScorecard.strengths.map((item, idx) => (
                <li key={`str-${idx}`} className="flex items-start gap-2">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5 space-y-2 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-rose-800 dark:text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Top Weaknesses（审稿拒稿风险点）</span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {refereeScorecard.weaknesses.map((item, idx) => (
                <li key={`weak-${idx}`} className="flex items-start gap-2">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                  <span className="min-w-0 break-words">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Prioritized Rebuttal Action Checklist */}
        <div data-testid="referee-rebuttal-list" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
              <ClipboardList className="w-4 h-4 text-primary-500" />
              <span>Prioritized Rebuttal Checklist（按提分收益排序的作者改稿行动单）</span>
            </div>
            {refereeScorecard.rebuttalChecklist.length > 0 && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                已完成 {completedRebuttalCount} / {refereeScorecard.rebuttalChecklist.length} 项
              </span>
            )}
          </div>

          {refereeScorecard.rebuttalChecklist.length === 0 ? (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/8 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>五维量化指标均已达标，当前无需强制 Rebuttal 补强。</span>
            </div>
          ) : (
            <div className="space-y-2">
              {refereeScorecard.rebuttalChecklist.map((item) => {
                const done = Boolean(checkedRebuttals[item.id]);
                return (
                  <div
                    key={item.id}
                    data-testid={`rebuttal-item-${item.dimensionId}`}
                    data-priority={item.priority}
                    className={`rounded-xl border p-3 transition-colors ${
                      done
                        ? 'border-emerald-500/30 bg-emerald-500/5 opacity-75'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleToggleRebuttalItem(item.id)}
                        aria-label={`标记改稿任务「${item.title}」为${done ? '未完成' : '已完成'}`}
                        className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          done
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                        }`}
                      >
                        {done && <Check className="w-3 h-3" />}
                      </button>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${REBUTTAL_PRIORITY_BADGE[item.priority]}`}
                          >
                            {item.priority}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                            +{item.estimatedGain} pts
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {item.dimensionName}
                          </span>
                          <span className={done ? 'line-through opacity-75' : ''}>{item.title}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          证据缺口：{item.evidenceGap}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                          {item.action}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default PaperDeconstructor;
