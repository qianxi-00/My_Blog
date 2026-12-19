/**
 * ForumNewThread — 极客发帖工作台 2.0
 * 支持：
 * - 读取 URL 参数 (?ref_type=article|hotspot&ref_id=...&ref_title=...) 自动绑定「针对《xxx》发起专题讨论」卡片
 * - 帖型选择（架构思辨 / 论文复现 / 性能调优 / 开源Show）
 * - Markdown 分屏实时预览编辑器（编辑 / 分屏实时预览 / 纯预览 + 工具栏 + 截图粘贴上传）
 * - 一键开启「📊 附加技术路线投票」（2~5 个技术路线选项 + 快捷示例填充）
 */
import React, {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bold,
  BookOpen,
  Check,
  CheckCircle2,
  Code,
  Code2,
  Columns2,
  Eye,
  FileText,
  ImagePlus,
  Italic,
  Link2,
  List,
  Loader2,
  LogIn,
  PencilLine,
  Plus,
  Quote,
  RotateCcw,
  Send,
  Sparkles,
  Table2,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import api, { getFileUrl } from '../api/config';
import { ForumCategory, ForumThreadDetail, getForumCategories } from '../api/forum';
import { uploadImage } from '../api/upload';
import Avatar from '../components/Avatar';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';
import { invalidateCache } from '../utils/swrCache';
import {
  analyzeWritingQuality,
  detectTabularData,
  insertSnippetAtSelection,
  tabularToMarkdownTable,
} from '../utils/editorHelpers';

export interface ForumMarkdownHealStats {
  totalFixes: number;
  unclosedCodeFenceFixed: number;
  unclosedMathFixed: number;
  tableSeparatorFixed: number;
  blankLinesFixed: number;
}

export interface ForumMarkdownHealResult {
  healed: string;
  changed: boolean;
  stats: ForumMarkdownHealStats;
}

export interface ForumMarkdownHealth {
  unclosedCodeFenceCount: number;
  unclosedMathCount: number;
  misalignedTableCount: number;
  excessBlankLineCount: number;
  structuralIssueCount: number;
  totalFixableCount: number;
  isHealthy: boolean;
  wordCount: number;
  readingMinutes: number;
}

function splitForumPipeRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '\\|';
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += trimmed[i];
  }
  cells.push(cur.trim());
  return cells;
}

function parseForumTableSeparator(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return null;
  const cells = splitForumPipeRow(trimmed);
  if (cells.length === 0) return null;
  if (!cells.every((c) => /^:?-{1,}:?$/.test(c))) return null;
  return cells;
}

function normalizeForumSepCell(cell: string): string {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(':');
  const right = trimmed.endsWith(':');
  if (left && right) return ':---:';
  if (left) return ':---';
  if (right) return '---:';
  return '---';
}

function countForumDoubleDollars(line: string): number {
  const withoutInlineCode = line.replace(/`[^`]*`/g, ' ');
  let count = 0;
  for (let i = 0; i < withoutInlineCode.length - 1; i += 1) {
    if (withoutInlineCode[i] === '\\') {
      i += 1;
      continue;
    }
    if (withoutInlineCode[i] === '$' && withoutInlineCode[i + 1] === '$') {
      count += 1;
      i += 1;
    }
  }
  return count;
}

/**
 * 社区发帖台 0ms Markdown 结构自愈引擎（纯函数，自动跳过已闭合代码块内容）：
 * 1) 安全闭合未闭合的代码块围栏（``` 或 ~~~）
 * 2) 安全闭合代码块之外未闭合的块级 $$ 公式
 * 3) 对齐 GFM 管道表格分隔行列数偏差与短横线
 * 4) 收敛代码块之外连续 3+ 换行为标准双换行
 */
export function healForumMarkdown(markdown: string): ForumMarkdownHealResult {
  const emptyStats: ForumMarkdownHealStats = {
    totalFixes: 0,
    unclosedCodeFenceFixed: 0,
    unclosedMathFixed: 0,
    tableSeparatorFixed: 0,
    blankLinesFixed: 0,
  };
  if (!markdown) {
    return { healed: markdown || '', changed: false, stats: emptyStats };
  }

  const normalized = markdown.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');

  let unclosedCodeFenceFixed = 0;
  let unclosedMathFixed = 0;
  let tableSeparatorFixed = 0;
  let blankLinesFixed = 0;

  // Stage 1: Close unclosed block $$ formulas & unclosed fenced code blocks
  const stage1: string[] = [];
  let fenceChar = '';
  let fenceLen = 0;
  let fenceOpenIdx = -1;
  let lastFenceNonEmptyIdx = -1;
  let mathOpen = false;
  let mathOpenIdx = -1;
  let lastMathNonEmptyIdx = -1;

  const closeOpenMath = () => {
    if (!mathOpen || mathOpenIdx < 0) return;
    const opener = stage1[mathOpenIdx] || '';
    if (lastMathNonEmptyIdx === mathOpenIdx && opener.trim() !== '$$') {
      stage1[mathOpenIdx] = `${opener.replace(/\s+$/, '')} $$`;
    } else {
      const insertPos = Math.max(mathOpenIdx, lastMathNonEmptyIdx) + 1;
      stage1.splice(insertPos, 0, '$$');
    }
    unclosedMathFixed += 1;
    mathOpen = false;
    mathOpenIdx = -1;
    lastMathNonEmptyIdx = -1;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (!fenceChar) {
      const openFence = line.match(/^\s*(`{3,}|~{3,})/);
      if (openFence) {
        if (mathOpen) closeOpenMath();
        fenceChar = openFence[1][0];
        fenceLen = openFence[1].length;
        stage1.push(line);
        fenceOpenIdx = stage1.length - 1;
        lastFenceNonEmptyIdx = stage1.length - 1;
        continue;
      }
    } else {
      stage1.push(line);
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
        fenceOpenIdx = -1;
        lastFenceNonEmptyIdx = -1;
      } else if (line.trim().length > 0) {
        lastFenceNonEmptyIdx = stage1.length - 1;
      }
      continue;
    }

    if (mathOpen && /^\s*#{1,6}\s+/.test(line)) {
      closeOpenMath();
    }

    const dd = countForumDoubleDollars(line);
    stage1.push(line);
    if (dd % 2 === 1) {
      if (!mathOpen) {
        mathOpen = true;
        mathOpenIdx = stage1.length - 1;
        lastMathNonEmptyIdx = stage1.length - 1;
      } else {
        mathOpen = false;
        mathOpenIdx = -1;
        lastMathNonEmptyIdx = -1;
      }
    } else if (mathOpen && line.trim().length > 0) {
      lastMathNonEmptyIdx = stage1.length - 1;
    }
  }

  if (fenceChar && fenceOpenIdx >= 0) {
    const insertPos = Math.max(fenceOpenIdx, lastFenceNonEmptyIdx) + 1;
    stage1.splice(insertPos, 0, fenceChar.repeat(fenceLen));
    unclosedCodeFenceFixed += 1;
  }
  if (mathOpen) {
    closeOpenMath();
  }

  // Stage 2: Align GFM pipe table separator columns outside fenced code blocks & math blocks
  const stage2: string[] = [];
  fenceChar = '';
  fenceLen = 0;
  let inMathBlock = false;

  for (let i = 0; i < stage1.length; i += 1) {
    const line = stage1[i];
    if (!fenceChar) {
      const openFence = line.match(/^\s*(`{3,}|~{3,})/);
      if (openFence) {
        fenceChar = openFence[1][0];
        fenceLen = openFence[1].length;
        stage2.push(line);
        continue;
      }
    } else {
      stage2.push(line);
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    const dd = countForumDoubleDollars(line);
    if (inMathBlock) {
      stage2.push(line);
      if (dd % 2 === 1) inMathBlock = false;
      continue;
    }
    if (dd % 2 === 1) {
      stage2.push(line);
      inMathBlock = true;
      continue;
    }

    const isHeadingOrQuote = /^\s*(?:#{1,6}\s+|>)/.test(line);
    if (!isHeadingOrQuote && line.includes('|') && i + 1 < stage1.length) {
      const headerCells = splitForumPipeRow(line);
      const sepCells = headerCells.length >= 2 ? parseForumTableSeparator(stage1[i + 1]) : null;
      if (sepCells) {
        stage2.push(line);
        const hasShortDashes = sepCells.some((c) => (c.match(/-/g) || []).length < 3);
        if (sepCells.length !== headerCells.length || hasShortDashes) {
          const aligned = Array.from({ length: headerCells.length }, (_, idx) =>
            idx < sepCells.length ? normalizeForumSepCell(sepCells[idx]) : '---',
          );
          stage2.push(`| ${aligned.join(' | ')} |`);
          tableSeparatorFixed += 1;
        } else {
          stage2.push(stage1[i + 1]);
        }
        i += 1;
        continue;
      }
    }

    stage2.push(line);
  }

  // Stage 3: Collapse 3+ consecutive newlines outside fenced code blocks
  const stage3: string[] = [];
  fenceChar = '';
  fenceLen = 0;
  let blankRun = 0;

  for (let i = 0; i < stage2.length; i += 1) {
    const line = stage2[i];
    if (!fenceChar) {
      const openFence = line.match(/^\s*(`{3,}|~{3,})/);
      if (openFence) {
        fenceChar = openFence[1][0];
        fenceLen = openFence[1].length;
        blankRun = 0;
        stage3.push(line);
        continue;
      }
    } else {
      blankRun = 0;
      stage3.push(line);
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    if (line.trim() === '') {
      blankRun += 1;
      if (blankRun === 1) {
        stage3.push('');
      } else if (blankRun === 2) {
        blankLinesFixed += 1;
      }
    } else {
      blankRun = 0;
      stage3.push(line);
    }
  }

  const totalFixes =
    unclosedCodeFenceFixed + unclosedMathFixed + tableSeparatorFixed + blankLinesFixed;
  if (totalFixes === 0) {
    return { healed: markdown, changed: false, stats: emptyStats };
  }

  const healed = stage3.join('\n');
  return {
    healed,
    changed: healed !== normalized,
    stats: {
      totalFixes,
      unclosedCodeFenceFixed,
      unclosedMathFixed,
      tableSeparatorFixed,
      blankLinesFixed,
    },
  };
}

export function inspectForumMarkdownHealth(markdown: string): ForumMarkdownHealth {
  const { stats } = healForumMarkdown(markdown);
  const quality = analyzeWritingQuality(markdown);
  const structuralIssueCount =
    stats.unclosedCodeFenceFixed + stats.unclosedMathFixed + stats.tableSeparatorFixed;
  return {
    unclosedCodeFenceCount: stats.unclosedCodeFenceFixed,
    unclosedMathCount: stats.unclosedMathFixed,
    misalignedTableCount: stats.tableSeparatorFixed,
    excessBlankLineCount: stats.blankLinesFixed,
    structuralIssueCount,
    totalFixableCount: stats.totalFixes,
    isHealthy: structuralIssueCount === 0,
    wordCount: quality.nonWhitespaceChars,
    readingMinutes: quality.readingMinutes,
  };
}

function formatForumHealToast(stats: ForumMarkdownHealStats): string {
  const parts: string[] = [];
  if (stats.unclosedCodeFenceFixed > 0) parts.push(`代码块闭合 ${stats.unclosedCodeFenceFixed} 处`);
  if (stats.unclosedMathFixed > 0) parts.push(`公式闭合 ${stats.unclosedMathFixed} 处`);
  if (stats.tableSeparatorFixed > 0) parts.push(`表格对齐 ${stats.tableSeparatorFixed} 处`);
  if (stats.blankLinesFixed > 0) parts.push(`冗余空行 ${stats.blankLinesFixed} 处`);
  return `已自愈 ${stats.totalFixes} 处结构与排版瑕疵（${parts.join(' · ')}），可随时撤销`;
}

const LazyMarkdownContent = React.lazy(() => import('../components/MarkdownContent'));

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

export type ThreadKind = '架构思辨' | '论文复现' | '性能调优' | '开源Show';

export interface ThreadKindTemplate {
  label: string;
  summary: string;
  titleHint: string;
  body: string;
}

export const THREAD_KIND_TEMPLATES: Record<ThreadKind, ThreadKindTemplate> = {
  架构思辨: {
    label: '架构思辨骨架',
    summary: '含业务约束、方案对比表、核心权衡与反方质疑',
    titleHint: '例如：多租户 RAG 架构选型：混合检索 + 重排还是轻量 Agentic 多跳？',
    body: [
      '## 1. 背景与约束条件',
      '- **业务场景 / 规模**：（如 QPS、数据量、延迟预算 P99 < 300ms）',
      '- **硬性约束**：（如单机显存 / 成本上限 / 一致性要求）',
      '',
      '## 2. 候选技术路线对比',
      '| 维度 | 方案 A（现状 / 基线） | 方案 B（新提案） |',
      '|---|---|---|',
      '| 核心机制 |  |  |',
      '| 吞吐 / 延迟预期 |  |  |',
      '| 运维与故障半径 |  |  |',
      '',
      '## 3. 核心权衡与隐藏风险',
      '- 最担心的失效边界或边界条件：',
      '- 性能 / 复杂度的量化估算：',
      '',
      '## 4. 核心疑问（期待社区拍砖）',
      '1. 在上述约束下，你会如何取舍？',
      '2. 是否有踩过的隐性坑或更好的替代架构？',
    ].join('\n'),
  },
  论文复现: {
    label: '论文复现骨架',
    summary: '含复现环境、超参配置、观察到的异常指标与核心疑问',
    titleHint: '例如：复现《Paper Title》在 7B 模型上出现 KL 散度发散的排查记录',
    body: [
      '## 1. 论文信息与复现目标',
      '- **论文标题 / arXiv**：',
      '- **目标指标**：（原论文汇报结果 vs 当前复现目标）',
      '',
      '## 2. 复现环境',
      '- **硬件**：（如 8x A800 80GB / 单卡 4090 24GB）',
      '- **软件栈**：CUDA `12.x` / PyTorch `2.x` / 训练框架（如 veRL / TRL / Megatron）',
      '- **代码基线与 Commit**：',
      '',
      '## 3. 超参配置',
      '```yaml',
      'model: Qwen2.5-7B',
      'lr: 1.0e-6',
      'batch_size: 128',
      'kl_coef: 0.04',
      'precision: bf16',
      '```',
      '',
      '## 4. 观察到的异常指标',
      '- 在第 `N` step 后损失函数 $\\mathcal{L}$ 或 Reward 曲线出现异常波动：',
      '- **对比数据**：（附上基线 vs 复现指标差异、梯度范数或显存曲线）',
      '',
      '## 5. 核心疑问与已排查假设',
      '- 已尝试排除的因素：',
      '- 希望请教社区：',
    ].join('\n'),
  },
  性能调优: {
    label: '性能调优骨架',
    summary: '含硬件基线、压测指标表、Profiling 瓶颈与核心疑问',
    titleHint: '例如：vLLM 长上下文 32K 场景下 TTFT 飙升与 KV Cache 碎片优化记录',
    body: [
      '## 1. 优化目标与运行环境',
      '- **硬件拓扑**：（GPU 型号、显存带宽、互联 NVLink / PCIe）',
      '- **服务配置**：引擎版本、并行策略（TP / PP / EP）、量化精度（FP8 / INT4）',
      '',
      '## 2. 压测指标与异常观测',
      '| 指标 | 优化前基线 | 异常观测值 | 目标值 |',
      '|---|---|---|---|',
      '| TTFT (P99) |  |  |  |',
      '| TPOT / 吞吐 (tok/s) |  |  |  |',
      '| 显存占用 / MFU |  |  |  |',
      '',
      '## 3. Profiling / 瓶颈片段',
      '```text',
      '# 粘贴关键火焰图、nsys 算子耗时或日志片段',
      '```',
      '',
      '## 4. 已尝试手段与核心疑问',
      '- 已验证的调参 / 算子融合手段：',
      '- 当前卡点与核心疑问：',
    ].join('\n'),
  },
  开源Show: {
    label: '开源Show骨架',
    summary: '含项目定位、架构亮点、最小运行示例与反馈征集',
    titleHint: '例如：开源一个零依赖的 LLM 推理显存估算器 & 压测可视化工具',
    body: [
      '## 1. 项目简介与解决的痛点',
      '- **项目地址 / Demo**：',
      '- **为什么造这个轮子**：',
      '',
      '## 2. 核心设计与架构亮点',
      '- 关键设计决策：',
      '- 与现有方案的核心差异：',
      '',
      '## 3. 快速上手（最小可运行示例）',
      '```bash',
      '# 安装与启动命令',
      '```',
      '',
      '## 4. 实测基准与效果展示',
      '- 关键指标 / 截图说明：',
      '',
      '## 5. Roadmap 与希望听到的建议',
      '- 接下来计划迭代的方向：',
      '- 欢迎体验拍砖，尤其想听听大家对 XXX 设计的意见！',
    ].join('\n'),
  },
};

const THREAD_KIND_OPTIONS: Array<{
  value: ThreadKind;
  desc: string;
  activeCls: string;
  dotCls: string;
}> = [
  {
    value: '架构思辨',
    desc: '技术路线对比与设计权衡',
    activeCls:
      'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-500/20',
    dotCls: 'bg-indigo-500',
  },
  {
    value: '论文复现',
    desc: '实验复现记录与消融验证',
    activeCls:
      'border-sky-500 bg-sky-50/80 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/20',
    dotCls: 'bg-sky-500',
  },
  {
    value: '性能调优',
    desc: '吞吐、延迟与显存压测排查',
    activeCls:
      'border-amber-500 bg-amber-50/80 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/20',
    dotCls: 'bg-amber-500',
  },
  {
    value: '开源Show',
    desc: '自研工具、Demo 与项目分享',
    activeCls:
      'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/20',
    dotCls: 'bg-emerald-500',
  },
];

type EditorViewMode = 'edit' | 'split' | 'preview';

const MAX_CONTENT_LEN = 20000;

const ForumNewThread: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, isAuthenticated } = useAuth();
  const { showToast } = useToast();

  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);

  const initialCatParam = Number(searchParams.get('category_id') || '');
  const [categoryId, setCategoryId] = useState<number | ''>(
    Number.isFinite(initialCatParam) && initialCatParam > 0 ? initialCatParam : '',
  );

  // 原文双向溯源 URL 自动绑定 (?ref_type=article|hotspot&ref_id=142&ref_title=...)
  const rawRefType = searchParams.get('ref_type');
  const parsedRefType: 'article' | 'hotspot' | null =
    rawRefType === 'article' || rawRefType === 'hotspot' ? rawRefType : null;
  const parsedRefIdNum = Number(searchParams.get('ref_id') || '');
  const parsedRefId =
    parsedRefType && Number.isFinite(parsedRefIdNum) && parsedRefIdNum > 0 ? parsedRefIdNum : null;
  const parsedRefTitle = (searchParams.get('ref_title') || '').trim();

  const [refBound, setRefBound] = useState<boolean>(Boolean(parsedRefType && parsedRefId));
  const [refTitle, setRefTitle] = useState<string>(parsedRefTitle);

  const initialKindParam = (searchParams.get('thread_kind') || '').trim();
  const [threadKind, setThreadKind] = useState<ThreadKind | ''>(
    THREAD_KIND_OPTIONS.some((o) => o.value === initialKindParam)
      ? (initialKindParam as ThreadKind)
      : parsedRefType
        ? '架构思辨'
        : '',
  );

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 分屏实时预览编辑器状态（桌面端默认 split，窄屏默认 edit）
  const [viewMode, setViewMode] = useState<EditorViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'edit',
  );
  const [uploadingImg, setUploadingImg] = useState(false);
  const [autoConvertTsv, setAutoConvertTsv] = useState(true);
  const [showTableConverter, setShowTableConverter] = useState(false);
  const [rawTableInput, setRawTableInput] = useState('');
  const [lastPreHealContent, setLastPreHealContent] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 0ms Markdown 结构健康检查与 TSV/CSV 识别（延迟内容避免打字掉帧）
  const deferredContent = useDeferredValue(content);
  const markdownHealth = useMemo(
    () => inspectForumMarkdownHealth(deferredContent),
    [deferredContent],
  );
  const detectedTableKind = useMemo(() => detectTabularData(rawTableInput), [rawTableInput]);

  // 技术路线投票构建器
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);

  // 发帖骨架覆盖确认（正文已有自定义内容时非破坏性提示）
  const [pendingTemplateKind, setPendingTemplateKind] = useState<ThreadKind | null>(null);

  useEffect(() => {
    let alive = true;
    setLoadingCats(true);
    getForumCategories()
      .then((res) => {
        if (!alive) return;
        setCategories(res);
        setCategoryId((prev) => {
          if (prev && res.some((c) => c.id === prev)) return prev;
          const defaultCat = res.find((c) => c.is_default) || res[0];
          return defaultCat ? defaultCat.id : '';
        });
      })
      .catch((err) => {
        if (alive) showToast(errorText(err, '获取社区版块失败'), 'error');
      })
      .finally(() => {
        if (alive) setLoadingCats(false);
      });
    return () => {
      alive = false;
    };
  }, [showToast]);

  // 当 URL 未带 ref_title 但带了 ref_type + ref_id 时，静默尝试拉取原文标题
  useEffect(() => {
    if (!parsedRefType || !parsedRefId || parsedRefTitle) return;
    let alive = true;
    const url =
      parsedRefType === 'article' ? `/articles/${parsedRefId}` : `/hotspots/${parsedRefId}`;
    api
      .get<{ title?: string }>(url)
      .then((res) => {
        if (alive && res.data?.title) setRefTitle(res.data.title);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [parsedRefType, parsedRefId, parsedRefTitle]);

  // 投票校验
  const pollValidation = useMemo(() => {
    if (!pollEnabled) return { valid: true, message: '', cleanedOptions: [] as string[] };
    const q = pollQuestion.trim();
    const cleaned = Array.from(
      new Set(pollOptions.map((o) => o.trim()).filter((o) => o.length > 0)),
    );
    if (!q) return { valid: false, message: '请填写投票议题', cleanedOptions: cleaned };
    if (cleaned.length < 2) {
      return { valid: false, message: '至少需要 2 个互不相同的有效选项', cleanedOptions: cleaned };
    }
    if (cleaned.length > 5) {
      return { valid: false, message: '最多支持 5 个选项', cleanedOptions: cleaned };
    }
    return { valid: true, message: '', cleanedOptions: cleaned };
  }, [pollEnabled, pollQuestion, pollOptions]);

  const canSubmit =
    Boolean(categoryId) &&
    title.trim().length > 0 &&
    content.trim().length > 0 &&
    pollValidation.valid &&
    !submitting;

  // Markdown 编辑器工具栏辅助函数
  const applyWrap = (before: string, after = '', defaultText = '') => {
    if (submitting) return;
    if (viewMode === 'preview') setViewMode('edit');

    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}${before}${defaultText}${after}`.slice(0, MAX_CONTENT_LEN));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || defaultText;
    const inserted = `${before}${selected}${after}`;
    const next = (content.slice(0, start) + inserted + content.slice(end)).slice(0, MAX_CONTENT_LEN);
    setContent(next);

    const cursorStart = start + before.length;
    const cursorEnd = cursorStart + selected.length;
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const applyLinePrefix = (prefix: string, fallbackText: string) => {
    if (submitting) return;
    if (viewMode === 'preview') setViewMode('edit');

    const el = textareaRef.current;
    if (!el) {
      const sep = content && !content.endsWith('\n') ? '\n' : '';
      setContent((prev) => `${prev}${sep}${prefix}${fallbackText}`.slice(0, MAX_CONTENT_LEN));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end);
    const body = selected
      ? selected
          .split('\n')
          .map((line) => `${prefix}${line}`)
          .join('\n')
      : `${prefix}${fallbackText}`;
    const needLeadingNewline = start > 0 && content[start - 1] !== '\n';
    const inserted = `${needLeadingNewline ? '\n' : ''}${body}`;
    const next = (content.slice(0, start) + inserted + content.slice(end)).slice(0, MAX_CONTENT_LEN);
    setContent(next);

    const caret = start + inserted.length;
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(caret, caret);
    });
  };

  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('请选择图片文件（PNG / JPG / GIF / WebP）', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('单张图片大小不能超过 10MB', 'error');
      return;
    }
    setUploadingImg(true);
    try {
      const uploaded = await uploadImage(file);
      const url = getFileUrl(uploaded.url);
      const alt = (uploaded.filename || file.name || 'image').replace(/[\[\]]/g, '');
      applyWrap(`\n![${alt}](${url})\n`, '', '');
      showToast('图片已上传并插入', 'success');
    } catch (err: any) {
      showToast(errorText(err, '图片上传失败，请稍后重试'), 'error');
    } finally {
      setUploadingImg(false);
    }
  };

  const applyInsertedSnippet = useCallback(
    (next: { value: string; selectionStart: number; selectionEnd: number }) => {
      const clamped = next.value.slice(0, MAX_CONTENT_LEN);
      setContent(clamped);
      const start = Math.min(next.selectionStart, clamped.length);
      const end = Math.min(next.selectionEnd, clamped.length);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(start, end);
      });
    },
    [],
  );

  const handleSmartTableButton = useCallback(() => {
    if (submitting) return;
    const el = textareaRef.current;
    if (el && el.selectionStart !== el.selectionEnd) {
      const selected = content.slice(el.selectionStart, el.selectionEnd);
      const converted = tabularToMarkdownTable(selected);
      if (converted) {
        if (viewMode === 'preview') setViewMode('edit');
        applyInsertedSnippet(
          insertSnippetAtSelection(content, el.selectionStart, el.selectionEnd, converted, true),
        );
        showToast('已将选中实验数据转换为对齐 GFM 表格', 'success');
        return;
      }
    }
    setShowTableConverter((prev) => !prev);
  }, [applyInsertedSnippet, content, showToast, submitting, viewMode]);

  const handleConvertRawTable = useCallback(() => {
    const converted = tabularToMarkdownTable(rawTableInput);
    if (!converted) {
      showToast('未识别到有效 TSV/CSV 表格（需至少 2 行 2 列）', 'error');
      return;
    }
    if (viewMode === 'preview') setViewMode('edit');
    const el = textareaRef.current;
    const start = el?.selectionStart ?? content.length;
    const end = el?.selectionEnd ?? content.length;
    applyInsertedSnippet(insertSnippetAtSelection(content, start, end, converted, true));
    setRawTableInput('');
    setShowTableConverter(false);
    showToast('已生成对齐 GFM Markdown 表格', 'success');
  }, [applyInsertedSnippet, content, rawTableInput, showToast, viewMode]);

  const handleSelfHealMarkdown = useCallback(() => {
    if (submitting) return;
    if (!content.trim()) {
      showToast('请先输入正文内容再执行排版自愈', 'info');
      return;
    }
    const result = healForumMarkdown(content);
    if (!result.changed || result.stats.totalFixes === 0) {
      showToast('当前正文代码块、公式与表格结构已健康，无需自愈', 'info');
      return;
    }
    setLastPreHealContent(content);
    setContent(result.healed.slice(0, MAX_CONTENT_LEN));
    showToast(formatForumHealToast(result.stats), 'success');
  }, [content, showToast, submitting]);

  const handleUndoSelfHeal = useCallback(() => {
    if (lastPreHealContent === null) return;
    setContent(lastPreHealContent);
    setLastPreHealContent(null);
    showToast('已撤销最近一次排版自愈', 'info');
  }, [lastPreHealContent, showToast]);

  const handlePaste: React.ClipboardEventHandler<HTMLTextAreaElement> = (e) => {
    if (submitting) return;
    if (isAuthenticated && !uploadingImg) {
      const items = e.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              void handleImageFile(file);
              return;
            }
          }
        }
      }
    }

    if (!autoConvertTsv) return;
    const pasted = e.clipboardData?.getData('text/plain');
    if (!pasted || detectTabularData(pasted) !== 'tsv') return;
    const mdTable = tabularToMarkdownTable(pasted, { delimiter: '\t' });
    if (!mdTable) return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    applyInsertedSnippet(insertSnippetAtSelection(content, start, end, mdTable, true));
    showToast('已自动将 Excel/TSV 实验数据转为 GFM Markdown 表格', 'success');
  };

  const handleApplyPollPreset = () => {
    setPollEnabled(true);
    setPollQuestion('2026 大模型后训练你更看好哪条路线？');
    setPollOptions(['GRPO', 'PPO', 'DPO', 'RLOO']);
  };

  const isUnmodifiedBuiltinTemplate = (text: string): boolean => {
    const trimmed = text.trim();
    if (!trimmed) return true;
    return Object.values(THREAD_KIND_TEMPLATES).some((tpl) => tpl.body.trim() === trimmed);
  };

  const handleApplyKindTemplate = (kind: ThreadKind, mode?: 'replace' | 'append') => {
    const template = THREAD_KIND_TEMPLATES[kind];
    if (!template) return;

    setThreadKind(kind);

    if (!mode && !isUnmodifiedBuiltinTemplate(content)) {
      setPendingTemplateKind(kind);
      return;
    }

    const nextContent =
      mode === 'append' && content.trim()
        ? `${content.trimEnd()}\n\n---\n\n${template.body}`.slice(0, MAX_CONTENT_LEN)
        : template.body.slice(0, MAX_CONTENT_LEN);

    setContent(nextContent);
    setPendingTemplateKind(null);
    if (viewMode === 'preview') setViewMode('edit');
    showToast(
      mode === 'append'
        ? `已将「${kind}」结构化发帖骨架追加到正文末尾`
        : `已一键填充「${kind}」结构化发帖骨架`,
      'success',
    );
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        category_id: categoryId as number,
        title: title.trim(),
        content: content.trim(),
        thread_kind: threadKind || undefined,
        honeypot: honeypot.trim() || undefined,
      };
      if (!isAuthenticated) {
        payload.nickname = nickname.trim() || undefined;
        payload.email = email.trim() || undefined;
      }
      if (refBound && parsedRefType && parsedRefId) {
        payload.ref_type = parsedRefType;
        payload.ref_id = parsedRefId;
        if (refTitle.trim()) payload.ref_title = refTitle.trim();
      }
      if (pollEnabled) {
        payload.poll = {
          question: pollQuestion.trim(),
          options: pollValidation.cleanedOptions,
        };
      }

      const res = await api.post<ForumThreadDetail>('/forum/threads', payload);
      invalidateCache('forum:');
      showToast('技术讨论发布成功', 'success');
      navigate(`/forum/threads/${res.data.id}`);
    } catch (err: any) {
      showToast(errorText(err, '发布失败，请检查输入后重试'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const displayName = user?.display_name || user?.username || '';
  const refUrl =
    parsedRefType && parsedRefId
      ? parsedRefType === 'article'
        ? `/articles/${parsedRefId}`
        : `/hotspots/${parsedRefId}`
      : null;
  const toolbarBtnCls =
    'inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 disabled:pointer-events-none transition-colors motion-reduce:transition-none';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 overflow-x-hidden">
      {/* Back breadcrumb */}
      <div className="mb-5">
        <Link
          to="/forum"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors motion-reduce:transition-none"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回极客技术社区
        </Link>
      </div>

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          发起技术讨论
        </h1>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          支持 Markdown 分屏实时预览、代码块高亮与 2~5 项技术路线立场投票。
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7 space-y-6"
      >
        {/* Auto-Bound Source Reference Banner */}
        {refBound && parsedRefType && parsedRefId && refUrl && (
          <div className="rounded-xl border border-primary-200/90 dark:border-primary-800/70 bg-gradient-to-r from-primary-50/80 via-sky-50/50 to-transparent dark:from-primary-950/50 dark:via-slate-900 dark:to-slate-900 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
                  {parsedRefType === 'article' ? (
                    <BookOpen className="h-3.5 w-3.5" />
                  ) : (
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                  )}
                  <span>
                    原文双向绑定 · {parsedRefType === 'article' ? '原创文章' : 'AI 热点'} #{parsedRefId}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                  针对《{refTitle || `内容 #${parsedRefId}`}》发起专题讨论
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  发布后将自动建立双向溯源胶囊，读者可从原文与社区帖子一键互跳。
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={refUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-primary-300/80 dark:border-primary-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-950/60"
                >
                  查看原文
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={() => setRefBound(false)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                  解除关联
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Hybrid Identity Section */}
        {isAuthenticated && user ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                name={displayName}
                avatarUrl={user.avatar_url}
                className="w-8 h-8 text-xs"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {displayName}
                  </span>
                  <span className="text-xs font-mono text-slate-400 dark:text-slate-500 truncate">
                    @{user.username}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  已绑定当前账号发布，收到回复或采纳将同步至站内通知。
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary-200/80 dark:border-primary-900/70 bg-primary-50/60 dark:bg-primary-950/30 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <Sparkles className="h-4 w-4 text-primary-500 shrink-0" />
                <span>登录后可编辑帖子、粘贴上传截图、点赞并接收站内回复通知</span>
              </div>
              <Link
                to="/login?redirect=/forum/new"
                className="inline-flex items-center gap-1.5 rounded-md bg-primary-500 hover:bg-primary-600 px-3 py-1.5 text-xs font-medium text-white transition-colors motion-reduce:transition-none shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" />
                去登录
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="guest-nickname"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  游客昵称{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">（选填）</span>
                </label>
                <input
                  id="guest-nickname"
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="留空自动生成游客编号"
                  maxLength={50}
                />
              </div>
              <div>
                <label
                  htmlFor="guest-email"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  联系邮箱{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">
                    （选填，不公开）
                  </span>
                </label>
                <input
                  id="guest-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="name@example.com"
                />
              </div>
            </div>
          </div>
        )}

        {/* Honeypot */}
        <div className="hidden" aria-hidden="true">
          <input
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </div>

        {/* Visual Category Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              选择版块 <span className="text-rose-500">*</span>
            </label>
            {loadingCats && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                加载版块中
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {categories.map((cat) => {
              const selected = categoryId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryId(cat.id)}
                  className={`relative rounded-xl border p-3.5 text-left transition-colors motion-reduce:transition-none ${
                    selected
                      ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/40 ring-1 ring-primary-500/20'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: cat.color || (selected ? '#0ea5e9' : '#94a3b8'),
                        }}
                      />
                      <span
                        className={`text-sm font-medium truncate ${
                          selected
                            ? 'text-primary-700 dark:text-primary-300'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {cat.name}
                      </span>
                    </span>
                    {selected ? (
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary-500 text-white shrink-0">
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                        {cat.thread_count ?? 0}
                      </span>
                    )}
                  </div>
                  {cat.description && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 line-clamp-2">
                      {cat.description}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Thread Kind Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              帖型标签{' '}
              <span className="font-normal text-slate-400 dark:text-slate-500">（选填，便于社区精准检索）</span>
            </label>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {THREAD_KIND_OPTIONS.map((opt) => {
              const active = threadKind === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setPendingTemplateKind(null);
                    setThreadKind((prev) => (prev === opt.value ? '' : opt.value));
                  }}
                  className={`rounded-xl border px-3 py-2.5 text-left transition-colors motion-reduce:transition-none ${
                    active
                      ? opt.activeCls
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${opt.dotCls}`} />
                    <span>{opt.value}</span>
                  </div>
                  <p className="mt-1 text-[11px] opacity-75 line-clamp-1">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Structured Markdown Skeleton Quick-Fill Guide */}
          <div className="mt-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5">
            {threadKind ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0 text-xs text-slate-600 dark:text-slate-300">
                  <FileText className="h-3.5 w-3.5 text-primary-500 shrink-0" />
                  <span className="truncate">
                    <strong className="font-semibold text-slate-800 dark:text-slate-100">
                      {THREAD_KIND_TEMPLATES[threadKind].label}
                    </strong>
                    <span className="ml-1.5 text-slate-500 dark:text-slate-400">
                      {THREAD_KIND_TEMPLATES[threadKind].summary}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleApplyKindTemplate(threadKind)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary-300/90 dark:border-primary-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-950/60 transition-colors motion-reduce:transition-none shrink-0"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>一键填充「{threadKind}」发帖骨架</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <FileText className="h-3.5 w-3.5 text-primary-500 shrink-0" />
                  <span>快速套用结构化 Markdown 发帖骨架：</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {THREAD_KIND_OPTIONS.map((opt) => (
                    <button
                      key={`tpl-${opt.value}`}
                      type="button"
                      onClick={() => handleApplyKindTemplate(opt.value)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-300 transition-colors"
                    >
                      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${opt.dotCls}`} />
                      <span>{opt.value}骨架</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {pendingTemplateKind && (
              <div
                role="alert"
                className="mt-2.5 pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="text-amber-700 dark:text-amber-300">
                  正文已有自定义内容，如何应用「{pendingTemplateKind}」骨架？
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleApplyKindTemplate(pendingTemplateKind, 'append')}
                    className="rounded-md border border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/60 px-2.5 py-1 text-[11px] font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-900/60"
                  >
                    追加到末尾
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyKindTemplate(pendingTemplateKind, 'replace')}
                    className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50"
                  >
                    覆盖当前正文
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingTemplateKind(null)}
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Title */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="thread-title"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              讨论标题 <span className="text-rose-500">*</span>
            </label>
            <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
              {title.length} / 200
            </span>
          </div>
          <input
            id="thread-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={INPUT_CLS}
            placeholder={
              refBound && refTitle
                ? `围绕《${refTitle}》提出你的核心观点、复现结果或架构疑问...`
                : threadKind
                  ? THREAD_KIND_TEMPLATES[threadKind].titleHint
                  : '用一句话清晰概括你的技术议题、方案对比或排查问题...'
            }
            maxLength={200}
            required
          />
        </div>

        {/* Split-Screen Live Markdown Preview Editor */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="thread-content"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              讨论正文 <span className="text-rose-500">*</span>
            </label>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              支持分屏实时预览 · GFM 表格、代码块与 LaTeX 公式
            </span>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden focus-within:border-primary-500/80 focus-within:ring-2 focus-within:ring-primary-500/15 transition-colors motion-reduce:transition-none">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
              <div
                role="tablist"
                aria-label="编辑器视图模式"
                className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'edit'}
                  onClick={() => setViewMode('edit')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === 'edit'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'split'}
                  onClick={() => setViewMode('split')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === 'split'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  分屏预览
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'preview'}
                  onClick={() => setViewMode('preview')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === 'preview'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  预览
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-0.5">
                <button
                  type="button"
                  title="加粗"
                  aria-label="加粗"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('**', '**', '加粗文本')}
                  className={toolbarBtnCls}
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="斜体"
                  aria-label="斜体"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('*', '*', '斜体文本')}
                  className={toolbarBtnCls}
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="行内代码"
                  aria-label="行内代码"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('`', '`', 'code')}
                  className={toolbarBtnCls}
                >
                  <Code className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="代码块"
                  aria-label="代码块"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('\n```python\n', '\n```\n', '# 最小复现或基准代码')}
                  className={toolbarBtnCls}
                >
                  <Code2 className="h-3.5 w-3.5" />
                </button>
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-800" />
                <button
                  type="button"
                  title="引用"
                  aria-label="引用"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyLinePrefix('> ', '引用要点')}
                  className={toolbarBtnCls}
                >
                  <Quote className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="无序列表"
                  aria-label="无序列表"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyLinePrefix('- ', '要点')}
                  className={toolbarBtnCls}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="插入链接"
                  aria-label="插入链接"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('[', '](https://)', '参考链接')}
                  className={toolbarBtnCls}
                >
                  <Link2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={isAuthenticated ? '上传图片（亦支持粘贴截图）' : '插入图片链接'}
                  aria-label={isAuthenticated ? '上传图片' : '插入图片链接'}
                  disabled={submitting || uploadingImg || viewMode === 'preview'}
                  onClick={() => {
                    if (!isAuthenticated) {
                      showToast('登录后可直接上传图片；游客可使用 ![描述](图片链接) 插入', 'info');
                      applyWrap('![图片描述](', ')', 'https://');
                      return;
                    }
                    fileInputRef.current?.click();
                  }}
                  className={toolbarBtnCls}
                >
                  {uploadingImg ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5" />
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void handleImageFile(file);
                  }}
                />
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-800" />
                <button
                  type="button"
                  data-testid="forum-table-converter-btn"
                  disabled={submitting}
                  onClick={handleSmartTableButton}
                  title="选中或粘贴 Excel / TSV / CSV 实验数据，一键转为标准 GFM 管道表格"
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                    showTableConverter
                      ? 'bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-300 dark:border-primary-500/40'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-700 hover:border-primary-400'
                  }`}
                >
                  <Table2 className="h-3 w-3 text-primary-500" />
                  <span>📊 格式化粘贴表格</span>
                </button>
                <label
                  className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none"
                  title="开启后直接粘贴 Excel/TSV 制表符数据将自动转为标准 GFM 表格"
                >
                  <input
                    type="checkbox"
                    checked={autoConvertTsv}
                    onChange={(e) => setAutoConvertTsv(e.target.checked)}
                    className="h-3 w-3 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                  />
                  <span>自动粘表</span>
                </label>
                <button
                  type="button"
                  data-testid="forum-toolbar-heal-btn"
                  disabled={submitting}
                  onClick={handleSelfHealMarkdown}
                  title="跳过已闭合代码块，一键补齐未闭合代码块/$$公式、对齐 GFM 表格分隔行并收敛多余空行"
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium bg-primary-600 hover:bg-primary-700 disabled:opacity-40 text-white transition-colors"
                >
                  <Wand2 className="h-3 w-3" />
                  <span>排版自愈</span>
                  {markdownHealth.totalFixableCount > 0 && (
                    <span className="px-1 rounded bg-white/20 text-[10px] tabular-nums">
                      {markdownHealth.totalFixableCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Excel / TSV / CSV Table Converter Drawer */}
            {showTableConverter && (
              <div
                data-testid="forum-table-converter-drawer"
                className="px-3.5 py-3 bg-primary-50/50 dark:bg-primary-950/20 border-b border-primary-200/70 dark:border-primary-800/40 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    粘贴 Excel / TSV / CSV 实验数据，一键转为标准对齐 GFM 管道表格
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowTableConverter(false)}
                    aria-label="关闭表格转换面板"
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <textarea
                  data-testid="forum-raw-table-input"
                  value={rawTableInput}
                  onChange={(e) => setRawTableInput(e.target.value)}
                  rows={4}
                  placeholder={'Model\tTTFT(ms)\tThroughput(tok/s)\nBaseline\t142.5\t68.4\nOurs\t48.2\t196.0'}
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-primary-500"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    {detectedTableKind
                      ? `已识别为 ${detectedTableKind.toUpperCase()} 表格数据`
                      : '支持 Excel/Sheets 直接复制的制表符 TSV 或标准逗号 CSV'}
                  </span>
                  <button
                    type="button"
                    data-testid="forum-convert-table-btn"
                    onClick={handleConvertRawTable}
                    disabled={!rawTableInput.trim()}
                    className="px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-40 text-white font-medium transition-colors"
                  >
                    转换并插入表格
                  </button>
                </div>
              </div>
            )}

            {/* Editor / Split / Preview Panes */}
            <div
              className={
                viewMode === 'split'
                  ? 'grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800'
                  : ''
              }
            >
              {viewMode !== 'preview' && (
                <div className="min-w-0">
                  <textarea
                    id="thread-content"
                    ref={textareaRef}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    onPaste={handlePaste}
                    placeholder="详细描述背景、基准数据、代码片段或你的核心论点（支持 Markdown）..."
                    maxLength={MAX_CONTENT_LEN}
                    disabled={submitting}
                    className="block w-full min-h-[300px] lg:min-h-[340px] resize-y bg-white dark:bg-slate-900 px-4 py-3 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 font-mono"
                  />
                </div>
              )}

              {viewMode !== 'edit' && (
                <div className="min-w-0 min-h-[260px] lg:min-h-[340px] max-h-[520px] overflow-y-auto px-4 py-3.5 bg-slate-50/35 dark:bg-slate-950/35">
                  {viewMode === 'split' && (
                    <div className="mb-2 text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Live Preview
                    </div>
                  )}
                  {deferredContent.trim() ? (
                    <Suspense
                      fallback={
                        <div className="flex items-center gap-2 py-8 justify-center text-xs text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin text-primary-500" />
                          正在渲染实时预览...
                        </div>
                      }
                    >
                      <article className="prose prose-slate dark:prose-invert max-w-none text-sm [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-1">
                        <LazyMarkdownContent allowHtml={false} className="!max-w-none">
                          {deferredContent}
                        </LazyMarkdownContent>
                      </article>
                    </Suspense>
                  ) : (
                    <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                      在左侧输入 Markdown，此处将实时渲染排版、表格与代码高亮
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Real-Time Markdown Structure Health HUD + Footer Status Strip */}
            <div
              data-testid="forum-markdown-health-hud"
              className="border-t border-slate-200/70 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/55 px-3.5 py-2 space-y-1.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {!deferredContent.trim() ? (
                    <span
                      data-testid="forum-health-status"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 font-medium"
                    >
                      <CheckCircle2 className="h-3 w-3 text-slate-400" />
                      Markdown 结构体检就绪
                    </span>
                  ) : markdownHealth.isHealthy ? (
                    <span
                      data-testid="forum-health-status"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Markdown 结构健康
                    </span>
                  ) : (
                    <span
                      data-testid="forum-health-status"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 font-medium tabular-nums"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      发现 {markdownHealth.structuralIssueCount} 处结构告警
                    </span>
                  )}

                  {markdownHealth.unclosedCodeFenceCount > 0 && (
                    <span
                      data-testid="forum-unclosed-fence-alert"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 font-medium tabular-nums"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      未闭合代码块 ({markdownHealth.unclosedCodeFenceCount})
                    </span>
                  )}
                  {markdownHealth.unclosedMathCount > 0 && (
                    <span
                      data-testid="forum-unclosed-math-alert"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 font-medium tabular-nums"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      未闭合 $$ ({markdownHealth.unclosedMathCount})
                    </span>
                  )}
                  {markdownHealth.misalignedTableCount > 0 && (
                    <span
                      data-testid="forum-table-mismatch-alert"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 font-medium tabular-nums"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      表格列错位 ({markdownHealth.misalignedTableCount})
                    </span>
                  )}
                  {markdownHealth.excessBlankLineCount > 0 && (
                    <span
                      data-testid="forum-blank-lines-alert"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium tabular-nums"
                    >
                      冗余空行 ({markdownHealth.excessBlankLineCount})
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    data-testid="forum-reading-stats"
                    className="text-slate-500 dark:text-slate-400 tabular-nums"
                  >
                    预计阅读 <strong className="text-slate-700 dark:text-slate-200">{markdownHealth.wordCount.toLocaleString()}</strong> 字 · 约{' '}
                    <strong className="text-slate-700 dark:text-slate-200">{markdownHealth.readingMinutes}</strong> 分钟
                  </span>
                  {markdownHealth.totalFixableCount > 0 && (
                    <button
                      type="button"
                      data-testid="forum-self-heal-btn"
                      disabled={submitting}
                      onClick={handleSelfHealMarkdown}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary-600 hover:bg-primary-700 text-white font-medium transition-colors"
                    >
                      <Wand2 className="h-3 w-3" />
                      一键自愈 ({markdownHealth.totalFixableCount})
                    </button>
                  )}
                  {lastPreHealContent !== null && (
                    <button
                      type="button"
                      data-testid="forum-undo-heal-btn"
                      onClick={handleUndoSelfHeal}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-amber-400 font-medium transition-colors"
                    >
                      <RotateCcw className="h-3 w-3" />
                      撤销自愈
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                <span>
                  Markdown 渲染默认禁用原始 HTML · 支持粘贴 Excel/TSV 自动转 GFM 表格
                  {isAuthenticated ? ' · 支持粘贴截图上传' : ''}
                </span>
                <span className="font-mono tabular-nums">
                  {content.length.toLocaleString()} / {MAX_CONTENT_LEN.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Optional Tech Stance Poll Builder */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-violet-500 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  附加技术路线投票（Stance Poll）
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  附带 2~5 个技术路线选项，支持社区读者一键表态并实时展示占比。
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!pollEnabled && (
                <button
                  type="button"
                  onClick={handleApplyPollPreset}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300 transition-colors"
                >
                  <Sparkles className="h-3 w-3" />
                  示例模板
                </button>
              )}
              <button
                type="button"
                onClick={() => setPollEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  pollEnabled
                    ? 'border-violet-400 dark:border-violet-600 bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-violet-400'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                {pollEnabled ? '收起投票' : '📊 附加技术路线投票'}
              </button>
            </div>
          </div>

          {pollEnabled && (
            <div className="mt-4 pt-4 border-t border-slate-200/70 dark:border-slate-800 space-y-3">
              <div>
                <label
                  htmlFor="poll-question"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  投票议题 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="poll-question"
                  type="text"
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="例如：2026 大模型后训练你更看好哪条路线？"
                  maxLength={200}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    路线选项（2~5 项）
                  </label>
                  <button
                    type="button"
                    onClick={handleApplyPollPreset}
                    className="text-[11px] text-violet-600 dark:text-violet-400 hover:underline"
                  >
                    填入 GRPO / PPO / DPO / RLOO 示例
                  </button>
                </div>

                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-6 text-center font-mono text-xs text-slate-400 shrink-0">
                      {idx + 1}.
                    </span>
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPollOptions((prev) => prev.map((item, i) => (i === idx ? val : item)));
                      }}
                      className={INPUT_CLS}
                      placeholder={`路线选项 ${idx + 1}（如 GRPO / PPO / DPO）`}
                      maxLength={80}
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        aria-label={`移除选项 ${idx + 1}`}
                        onClick={() =>
                          setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-400 hover:border-rose-300 hover:text-rose-500 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {pollOptions.length < 5 ? (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ''])}
                      className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加选项（{pollOptions.length}/5）
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">已达上限 5 个选项</span>
                  )}

                  {!pollValidation.valid && (
                    <span className="text-xs text-rose-500">{pollValidation.message}</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Submit bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs text-slate-400 dark:text-slate-500">
            发布即表示认同社区理性思辨与友善交流规范
          </span>
          <div className="flex items-center gap-2.5">
            <Link
              to="/forum"
              className="inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors motion-reduce:transition-none"
            >
              取消
            </Link>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-5 py-2 text-sm font-medium text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submitting ? '发布中...' : '发布讨论'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default ForumNewThread;
