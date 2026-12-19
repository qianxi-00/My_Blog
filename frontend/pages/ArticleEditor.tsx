/**
 * 后台文章编辑器 — 创作者写作工作室 2.0
 * 支持：纯编辑 / 左右分屏同步预览 / 纯预览、Excel/TSV/CSV 智能转对齐 Markdown 表格、
 * 科研组件一键插入、实时反 Slop 含金量遥测、8 槽位本地时光机快照箱与行级 Diff 恢复。
 */
import React, {
  Suspense,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useDeferredValue,
} from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Bold,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Eye,
  FileCode2,
  GitBranch,
  History,
  Image as ImageIcon,
  Italic,
  Link2,
  ListTree,
  Loader2,
  PencilLine,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Sigma,
  Sparkles,
  Table2,
  Tag as TagIcon,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  getArticle,
  createArticle,
  updateArticle,
  publishArticle,
  getTags,
  Tag,
  Article,
  generateSummary,
} from '../api/articles';
import { uploadImage } from '../api/upload';
import { getFileUrl } from '../api/config';
import CoverCropper from '../components/CoverCropper';
import { errorText } from '../utils/errors';
import { useConfirm } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { AdminBadge, AdminCard } from '../components/admin/AdminPrimitives';
import { Skeleton } from '../components/Skeleton';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { extractHeadingsFromMarkdown } from '../utils/headings';
import {
  DRAFT_SNAPSHOT_INTERVAL_MS,
  DraftSnapshot,
  EditorViewMode,
  MAX_DRAFT_SNAPSHOTS,
  RESEARCH_TEMPLATES,
  ResearchTemplate,
  analyzeWritingQuality,
  applyMarkdownShortcut,
  applyTabIndent,
  buildTocMarkdown,
  clearDraftSnapshots,
  computeLineDiff,
  deleteDraftSnapshot,
  detectTabularData,
  formatSnapshotTime,
  formatWordDelta,
  getDraftStorageKey,
  insertSnippetAtSelection,
  loadDraftSnapshots,
  saveDraftSnapshot,
  tabularToMarkdownTable,
} from '../utils/editorHelpers';
import { lintTechDraft } from '../utils/slopLinter';
import { evaluateRefereeScorecard } from '../utils/refereeScorecard';

export interface ArticleHealStats {
  totalFixes: number;
  spacingFixed: number;
  blankLinesFixed: number;
  unclosedMathFixed: number;
  tableSeparatorFixed: number;
}

export interface ArticleHealResult {
  healed: string;
  changed: boolean;
  stats: ArticleHealStats;
}

export interface ArticleFormatDiagnostics {
  unclosedMathCount: number;
  misalignedTableCount: number;
  spacingGapCount: number;
  excessBlankLineCount: number;
  totalFixableCount: number;
}

const ARTICLE_PROTECTED_INLINE_RE =
  /(`[^`\n]+`|\$\$[^$\n]+\$\$|(?<!\\)\$(?!\s|\d+(?:[.,]\d+)?(?:\s|$|[元万亿]))[^$\n]+?(?<!\\|\s)\$|\]\([^)\n]*\)|https?:\/\/[^\s)>\]]+|<\/?[A-Za-z][^>\n]*>)/g;

function splitArticlePipeRow(line: string): string[] {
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

function parseArticleTableSeparator(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return null;
  const cells = splitArticlePipeRow(trimmed);
  if (cells.length === 0) return null;
  if (!cells.every((c) => /^:?-{1,}:?$/.test(c))) return null;
  return cells;
}

function normalizeArticleSepCell(cell: string): string {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(':');
  const right = trimmed.endsWith(':');
  if (left && right) return ':---:';
  if (left) return ':---';
  if (right) return '---:';
  return '---';
}

function countArticleDoubleDollars(line: string): number {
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

function healArticleCjkSpacingInLine(line: string): { line: string; fixes: number } {
  if (!line || !/[\u4e00-\u9fff]/.test(line)) {
    return { line, fixes: 0 };
  }
  let fixes = 0;
  const segments = line.split(ARTICLE_PROTECTED_INLINE_RE);
  const healed = segments
    .map((seg, idx) => {
      if (idx % 2 === 1 || !seg) return seg;
      let next = seg.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, (_m, a: string, b: string) => {
        fixes += 1;
        return `${a} ${b}`;
      });
      next = next.replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, (_m, a: string, b: string) => {
        fixes += 1;
        return `${a} ${b}`;
      });
      next = next.replace(/(\d%)([\u4e00-\u9fff])/g, (_m, a: string, b: string) => {
        fixes += 1;
        return `${a} ${b}`;
      });
      return next;
    })
    .join('');
  return { line: healed, fixes };
}

/**
 * 后台原创编辑器一键排版与公式/表格自愈引擎（纯函数，自动跳过 fenced code blocks）：
 * 1) 安全补齐未闭合的独立块级 $$ 公式
 * 2) 对齐 GFM 管道表格分隔行列数偏差并规范短横线
 * 3) 修复中英文/数字紧贴空格并收敛连续 3+ 换行为标准双换行
 */
export function healArticleMarkdown(markdown: string): ArticleHealResult {
  const emptyStats: ArticleHealStats = {
    totalFixes: 0,
    spacingFixed: 0,
    blankLinesFixed: 0,
    unclosedMathFixed: 0,
    tableSeparatorFixed: 0,
  };
  if (!markdown) {
    return { healed: markdown || '', changed: false, stats: emptyStats };
  }

  const normalized = markdown.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');

  let spacingFixed = 0;
  let blankLinesFixed = 0;
  let unclosedMathFixed = 0;
  let tableSeparatorFixed = 0;

  // Stage 1: Repair unclosed block $$ formulas outside fenced code blocks
  const stage1: string[] = [];
  let fenceChar = '';
  let fenceLen = 0;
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
        continue;
      }
    } else {
      stage1.push(line);
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    if (mathOpen && /^\s*#{1,6}\s+/.test(line)) {
      closeOpenMath();
    }

    const dd = countArticleDoubleDollars(line);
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
  if (mathOpen) {
    closeOpenMath();
  }

  // Stage 2: Align GFM table separator columns + CJK/ASCII spacing outside fences & math blocks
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

    const dd = countArticleDoubleDollars(line);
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
      const headerCells = splitArticlePipeRow(line);
      const sepCells = headerCells.length >= 2 ? parseArticleTableSeparator(stage1[i + 1]) : null;
      if (sepCells) {
        const spacedHeader = healArticleCjkSpacingInLine(line);
        spacingFixed += spacedHeader.fixes;
        stage2.push(spacedHeader.line);

        const hasShortDashes = sepCells.some((c) => (c.match(/-/g) || []).length < 3);
        if (sepCells.length !== headerCells.length || hasShortDashes) {
          const aligned = Array.from({ length: headerCells.length }, (_, idx) =>
            idx < sepCells.length ? normalizeArticleSepCell(sepCells[idx]) : '---',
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

    const spaced = healArticleCjkSpacingInLine(line);
    spacingFixed += spaced.fixes;
    stage2.push(spaced.line);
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

  const totalFixes = spacingFixed + blankLinesFixed + unclosedMathFixed + tableSeparatorFixed;
  if (totalFixes === 0) {
    return { healed: markdown, changed: false, stats: emptyStats };
  }

  const healed = stage3.join('\n');
  return {
    healed,
    changed: healed !== normalized,
    stats: {
      totalFixes,
      spacingFixed,
      blankLinesFixed,
      unclosedMathFixed,
      tableSeparatorFixed,
    },
  };
}

export function inspectArticleFormatIssues(markdown: string): ArticleFormatDiagnostics {
  const { stats } = healArticleMarkdown(markdown);
  return {
    unclosedMathCount: stats.unclosedMathFixed,
    misalignedTableCount: stats.tableSeparatorFixed,
    spacingGapCount: stats.spacingFixed,
    excessBlankLineCount: stats.blankLinesFixed,
    totalFixableCount: stats.totalFixes,
  };
}

function formatArticleHealToast(stats: ArticleHealStats): string {
  const parts: string[] = [];
  if (stats.unclosedMathFixed > 0) parts.push(`公式闭合 ${stats.unclosedMathFixed} 处`);
  if (stats.tableSeparatorFixed > 0) parts.push(`表格对齐 ${stats.tableSeparatorFixed} 处`);
  if (stats.spacingFixed > 0) parts.push(`中英数空格 ${stats.spacingFixed} 处`);
  if (stats.blankLinesFixed > 0) parts.push(`冗余空行 ${stats.blankLinesFixed} 处`);
  return `已自愈 ${stats.totalFixes} 处排版瑕疵（${parts.join(' · ')}），可随时撤销`;
}

const LazyMarkdownContent = lazyWithRetry(() => import('../components/MarkdownContent'));

const ArticleEditor: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = !!id;
  const { confirm, confirmDialog } = useConfirm();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [existingTags, setExistingTags] = useState<Tag[]>([]);
  const [articleStatus, setArticleStatus] = useState<string>('draft');

  // 文件与编辑器 DOM 引用
  const mdFileRef = useRef<HTMLInputElement>(null);
  const coverFileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [selectedTagNames, setSelectedTagNames] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [cropperImageSrc, setCropperImageSrc] = useState<string>('');

  // Studio 2.0 UI state
  const [viewMode, setViewMode] = useState<EditorViewMode>('split');
  const [autoConvertTsv, setAutoConvertTsv] = useState(true);
  const [showTableConverter, setShowTableConverter] = useState(false);
  const [rawTableInput, setRawTableInput] = useState('');
  const [showOutline, setShowOutline] = useState(false);
  const [showSlopDetails, setShowSlopDetails] = useState(false);
  const [showQualityDrawer, setShowQualityDrawer] = useState(false);
  const [lastPreHealContent, setLastPreHealContent] = useState<string | null>(null);

  // 本地 8 槽位时光机状态
  const draftStorageKey = useMemo(() => getDraftStorageKey('admin', id ?? null), [id]);
  const [snapshots, setSnapshots] = useState<DraftSnapshot[]>(() => loadDraftSnapshots(draftStorageKey));
  const [timeMachineOpen, setTimeMachineOpen] = useState(false);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [recoveryBannerDismissed, setRecoveryBannerDismissed] = useState(false);
  const [hasHydrated, setHasHydrated] = useState(!isEdit);

  const deferredContent = useDeferredValue(content);
  const telemetry = useMemo(() => analyzeWritingQuality(content), [content]);
  const headings = useMemo(() => extractHeadingsFromMarkdown(content), [content]);
  const qualityGuard = useMemo(() => {
    const lintReport = lintTechDraft(deferredContent);
    const referee = evaluateRefereeScorecard(deferredContent, { lintReport });
    const formatDiag = inspectArticleFormatIssues(deferredContent);
    return { lintReport, referee, formatDiag };
  }, [deferredContent]);

  const latestDraftRef = useRef({
    title,
    summary,
    content,
    category,
    tags: selectedTagNames,
  });
  latestDraftRef.current = { title, summary, content, category, tags: selectedTagNames };

  // 动态 document.title
  useEffect(() => {
    const prevTitle = document.title;
    const prefix = title.trim() ? `${title.trim()} · ` : '';
    document.title = `${prefix}${isEdit ? '编辑文章' : '新建文章'} - DevLog 管理后台`;
    return () => {
      document.title = prevTitle;
    };
  }, [title, isEdit]);

  // 切换文章 ID 时同步切换快照箱槽位
  useEffect(() => {
    const loaded = loadDraftSnapshots(draftStorageKey);
    setSnapshots(loaded);
    setSelectedSnapshotId(loaded[0]?.id ?? null);
    setRecoveryBannerDismissed(false);
  }, [draftStorageKey]);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const tagsRes = await getTags();
        setExistingTags(Array.isArray(tagsRes) ? tagsRes : []);

        if (isEdit && id) {
          const article = await getArticle(parseInt(id, 10));
          setTitle(article.title);
          setSlug(article.slug || '');
          setSummary(article.summary || '');
          setContent(article.content_md || '');
          setCategory(article.category || '');
          setCoverImage(article.cover_image || '');
          setSelectedTagNames((article.tags || []).map((t) => t.name));
          setIsPinned(Boolean(article.is_pinned));
          setArticleStatus(article.status || 'draft');
        }
      } catch (error) {
        console.error('加载失败:', error);
        showToast(errorText(error, '加载文章数据失败'), 'error');
      } finally {
        setLoading(false);
        setHasHydrated(true);
      }
    };
    void fetchData();
  }, [id, isEdit, showToast]);

  // 每 15 秒增量自动保存时光机快照
  useEffect(() => {
    if (!hasHydrated) return;
    const timer = window.setInterval(() => {
      const res = saveDraftSnapshot(draftStorageKey, {
        ...latestDraftRef.current,
        reason: 'auto',
      });
      if (res.saved) {
        setSnapshots(res.snapshots);
      }
    }, DRAFT_SNAPSHOT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [draftStorageKey, hasHydrated]);

  const applyEditorChange = useCallback(
    (next: { value: string; selectionStart: number; selectionEnd: number }) => {
      setContent(next.value);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(next.selectionStart, next.selectionEnd);
      });
    },
    [],
  );

  const handleInsertTemplate = useCallback(
    (tpl: ResearchTemplate) => {
      if (viewMode === 'preview') setViewMode('split');
      const el = textareaRef.current;
      const start = el?.selectionStart ?? content.length;
      const end = el?.selectionEnd ?? content.length;
      applyEditorChange(insertSnippetAtSelection(content, start, end, tpl.snippet, true));
      showToast(`已插入「${tpl.label}」`, 'info');
    },
    [applyEditorChange, content, showToast, viewMode],
  );

  const handleFormatShortcut = useCallback(
    (action: 'bold' | 'italic' | 'link' | 'code' | 'heading') => {
      if (viewMode === 'preview') setViewMode('split');
      const el = textareaRef.current;
      const start = el?.selectionStart ?? content.length;
      const end = el?.selectionEnd ?? content.length;
      applyEditorChange(applyMarkdownShortcut(content, start, end, action));
    },
    [applyEditorChange, content, viewMode],
  );

  const handleSmartTableButton = useCallback(() => {
    const el = textareaRef.current;
    if (el && el.selectionStart !== el.selectionEnd) {
      const selected = content.slice(el.selectionStart, el.selectionEnd);
      const converted = tabularToMarkdownTable(selected);
      if (converted) {
        applyEditorChange(
          insertSnippetAtSelection(content, el.selectionStart, el.selectionEnd, converted, true),
        );
        showToast('已将选中实验数据转换为对齐 Markdown 表格', 'success');
        return;
      }
    }
    setShowTableConverter((prev) => !prev);
  }, [applyEditorChange, content, showToast]);

  const handleConvertRawTable = useCallback(() => {
    const converted = tabularToMarkdownTable(rawTableInput);
    if (!converted) {
      showToast('未识别到有效 TSV/CSV 表格（需至少 2 行 2 列）', 'error');
      return;
    }
    if (viewMode === 'preview') setViewMode('split');
    const el = textareaRef.current;
    const start = el?.selectionStart ?? content.length;
    const end = el?.selectionEnd ?? content.length;
    applyEditorChange(insertSnippetAtSelection(content, start, end, converted, true));
    setRawTableInput('');
    setShowTableConverter(false);
    showToast('已生成对齐 Markdown 实验对比表', 'success');
  }, [applyEditorChange, content, rawTableInput, showToast, viewMode]);

  const handleInsertToc = useCallback(() => {
    const toc = buildTocMarkdown(content);
    if (!toc) {
      showToast('请先添加 Markdown 标题（如 ## 章节名）再生成目录', 'info');
      return;
    }
    const el = textareaRef.current;
    const start = el?.selectionStart ?? 0;
    const end = el?.selectionEnd ?? 0;
    applyEditorChange(insertSnippetAtSelection(content, start, end, toc, true));
    showToast('已插入自动生成的大纲目录', 'success');
  }, [applyEditorChange, content, showToast]);

  const handleJumpToHeading = useCallback(
    (headingText: string) => {
      const idx = content.indexOf(headingText);
      if (idx === -1) return;
      if (viewMode === 'preview') setViewMode('split');
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(idx, idx + headingText.length);
        const ratio = idx / Math.max(content.length, 1);
        el.scrollTop = Math.max(0, ratio * el.scrollHeight - el.clientHeight * 0.25);
      });
    },
    [content, viewMode],
  );

  const handleEditorKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const el = e.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;

      if (e.key === 'Tab') {
        e.preventDefault();
        applyEditorChange(applyTabIndent(content, start, end, e.shiftKey));
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'b') {
          e.preventDefault();
          applyEditorChange(applyMarkdownShortcut(content, start, end, 'bold'));
        } else if (key === 'i') {
          e.preventDefault();
          applyEditorChange(applyMarkdownShortcut(content, start, end, 'italic'));
        } else if (key === 'k') {
          // 阻止冒泡到 AdminLayout 的全局 Cmd+K 命令面板，在编辑器内优先插入链接
          e.preventDefault();
          e.stopPropagation();
          e.nativeEvent.stopPropagation();
          applyEditorChange(applyMarkdownShortcut(content, start, end, 'link'));
        }
      }
    },
    [applyEditorChange, content],
  );

  const handleEditorPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!autoConvertTsv) return;
      const pasted = e.clipboardData?.getData('text/plain');
      if (!pasted) return;
      if (detectTabularData(pasted) !== 'tsv') return;
      const mdTable = tabularToMarkdownTable(pasted, { delimiter: '\t' });
      if (!mdTable) return;
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? content.length;
      const end = el.selectionEnd ?? content.length;
      applyEditorChange(insertSnippetAtSelection(content, start, end, mdTable, true));
      showToast('已自动将 Excel/TSV 实验数据转为 Markdown 表格', 'success');
    },
    [applyEditorChange, autoConvertTsv, content, showToast],
  );

  // 左右分屏同步滚动
  const handleEditorScroll = useCallback(() => {
    if (viewMode !== 'split') return;
    const editorEl = textareaRef.current;
    const previewEl = previewRef.current;
    if (!editorEl || !previewEl) return;
    const maxEditorScroll = editorEl.scrollHeight - editorEl.clientHeight;
    if (maxEditorScroll <= 0) return;
    const ratio = editorEl.scrollTop / maxEditorScroll;
    const maxPreviewScroll = previewEl.scrollHeight - previewEl.clientHeight;
    if (maxPreviewScroll > 0) {
      previewEl.scrollTop = ratio * maxPreviewScroll;
    }
  }, [viewMode]);

  const handleManualSnapshot = useCallback(() => {
    const res = saveDraftSnapshot(draftStorageKey, {
      ...latestDraftRef.current,
      reason: 'manual',
    });
    if (res.saved && res.snapshot) {
      setSnapshots(res.snapshots);
      setSelectedSnapshotId(res.snapshot.id);
      showToast('已保存当前状态到时光机快照箱', 'success');
    } else {
      showToast('当前内容为空，无需保存快照', 'info');
    }
  }, [draftStorageKey, showToast]);

  const handleRestoreSnapshot = useCallback(
    (snap: DraftSnapshot) => {
      const backup = saveDraftSnapshot(draftStorageKey, {
        ...latestDraftRef.current,
        reason: 'pre-restore',
      });
      setSnapshots(backup.snapshots);
      setTitle(snap.title);
      setSummary(snap.summary);
      setContent(snap.content);
      if (snap.category !== undefined) setCategory(snap.category);
      if (snap.tags !== undefined) setSelectedTagNames(snap.tags);
      setTimeMachineOpen(false);
      setRecoveryBannerDismissed(true);
      showToast(`已恢复快照（${formatSnapshotTime(snap.savedAt)}），恢复前状态已自动备份`, 'success');
    },
    [draftStorageKey, showToast],
  );

  const handleDeleteSnapshot = useCallback(
    (snapId: string) => {
      const next = deleteDraftSnapshot(draftStorageKey, snapId);
      setSnapshots(next);
      if (selectedSnapshotId === snapId) {
        setSelectedSnapshotId(next[0]?.id ?? null);
      }
    },
    [draftStorageKey, selectedSnapshotId],
  );

  const handleClearSnapshots = useCallback(() => {
    clearDraftSnapshots(draftStorageKey);
    setSnapshots([]);
    setSelectedSnapshotId(null);
    showToast('已清空本文章的本地时光机快照', 'info');
  }, [draftStorageKey, showToast]);

  const handleSelfHealMarkdown = useCallback(() => {
    if (!content.trim()) {
      showToast('请先输入正文内容再执行排版自愈', 'info');
      return;
    }
    const result = healArticleMarkdown(content);
    if (!result.changed || result.stats.totalFixes === 0) {
      showToast('当前正文排版、公式与表格已规范，无需自愈', 'info');
      return;
    }
    const backup = saveDraftSnapshot(draftStorageKey, {
      ...latestDraftRef.current,
      reason: 'pre-restore',
    });
    setSnapshots(backup.snapshots);
    setLastPreHealContent(content);
    setContent(result.healed);
    showToast(formatArticleHealToast(result.stats), 'success');
  }, [content, draftStorageKey, showToast]);

  const handleUndoSelfHeal = useCallback(() => {
    if (lastPreHealContent === null) return;
    setContent(lastPreHealContent);
    setLastPreHealContent(null);
    showToast('已撤销最近一次排版自愈', 'info');
  }, [lastPreHealContent, showToast]);

  const handleSave = useCallback(
    async (publish: boolean = false) => {
      if (!title.trim() || !content.trim()) {
        showToast('请填写文章标题和正文内容', 'error');
        return;
      }

      setSaving(true);
      try {
        let finalSummary = summary;
        if (publish && !summary.trim()) {
          try {
            setGeneratingSummary(true);
            const result = await generateSummary(content);
            finalSummary = result.summary;
            setSummary(finalSummary);
          } catch (error) {
            console.warn('自动生成摘要失败，继续发布:', error);
          } finally {
            setGeneratingSummary(false);
          }
        }

        const data = {
          title,
          slug: slug || undefined,
          summary: finalSummary || undefined,
          content_markdown: content,
          category: category || undefined,
          cover_image: coverImage || undefined,
          tags: selectedTagNames,
          is_pinned: isPinned,
          // 发布状态不在这里传：后端 articles.py 用 is_first_publish = status != 'published'
          // 判断首次发布并触发邮件通知；这里只负责"保存草稿 = 下架"。
          status: publish ? undefined : 'draft',
        };

        let article: Article;
        if (isEdit && id) {
          article = await updateArticle(parseInt(id, 10), data);
        } else {
          article = await createArticle(data);
        }

        if (publish) {
          await publishArticle(article.id);
          clearDraftSnapshots(draftStorageKey);
          showToast('文章已保存并发布', 'success');
        } else {
          saveDraftSnapshot(draftStorageKey, { ...latestDraftRef.current, reason: 'manual' });
          showToast(isEdit ? '文章已保存为草稿（已下架）' : '草稿已保存', 'success');
        }

        navigate('/admin/posts');
      } catch (error) {
        showToast(errorText(error, '保存失败'), 'error');
      } finally {
        setSaving(false);
      }
    },
    [
      category,
      content,
      coverImage,
      draftStorageKey,
      id,
      isEdit,
      isPinned,
      navigate,
      selectedTagNames,
      showToast,
      slug,
      summary,
      title,
    ],
  );

  // 全局 Ctrl/Cmd + S 保存草稿快捷键
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving) {
          void handleSaveRef.current(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving]);

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      setCropperImageSrc(reader.result as string);
    };
    reader.readAsDataURL(file);
    if (coverFileRef.current) coverFileRef.current.value = '';
  };

  const handleCropComplete = async (croppedBlob: Blob) => {
    setCropperImageSrc('');
    try {
      const file = new File([croppedBlob], 'cover.jpg', { type: 'image/jpeg' });
      const result = await uploadImage(file);
      setCoverImage(result.url);
      showToast('封面图片已上传', 'success');
    } catch (error) {
      showToast(errorText(error, '封面上传失败'), 'error');
    }
  };

  const handleMarkdownUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const rawContent = event.target?.result as string;
      if (!rawContent) {
        setUploading(false);
        return;
      }

      let body = rawContent;
      if (rawContent.startsWith('---')) {
        const endIndex = rawContent.indexOf('---', 3);
        if (endIndex !== -1) {
          const frontmatter = rawContent.substring(3, endIndex);
          body = rawContent.substring(endIndex + 3).trim();
          const titleMatch = frontmatter.match(/title:\s*["']?(.+?)["']?\s*$/m);
          if (titleMatch && !title.trim()) {
            setTitle(titleMatch[1].trim());
          }
        }
      }

      if (!title.trim()) {
        setTitle(file.name.replace(/\.md$/i, ''));
      }

      if (!content.trim()) {
        setContent(body);
        showToast(`已导入 ${file.name}`, 'success');
      } else {
        const replace = await confirm({
          title: '导入内容冲突',
          message: '当前已有内容。点「替换」覆盖现有内容，点「取消」把新内容追加到末尾。',
          confirmText: '替换',
          danger: true,
        });
        if (replace) {
          setContent(body);
          showToast('已替换为导入的 Markdown 内容', 'success');
        } else {
          setContent((prev) => prev + '\n\n---\n\n' + body);
          showToast('已追加导入的 Markdown 内容到末尾', 'success');
        }
      }

      setUploading(false);
      if (mdFileRef.current) {
        mdFileRef.current.value = '';
      }
    };
    reader.onerror = () => {
      showToast('文件读取失败，请重试', 'error');
      setUploading(false);
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleGenerateSummary = async () => {
    if (!content.trim()) {
      showToast('请先输入文章内容再生成摘要', 'error');
      return;
    }

    setGeneratingSummary(true);
    try {
      const result = await generateSummary(content);
      setSummary(result.summary);
      showToast('AI 摘要已生成', 'success');
    } catch (error) {
      showToast(errorText(error, '摘要生成失败'), 'error');
    } finally {
      setGeneratingSummary(false);
    }
  };

  const addTag = () => {
    const trimmed = newTagInput.trim();
    if (!trimmed) return;
    if (!selectedTagNames.includes(trimmed)) {
      setSelectedTagNames((prev) => [...prev, trimmed]);
    }
    setNewTagInput('');
  };

  const selectedSnapshot = useMemo(
    () => snapshots.find((s) => s.id === selectedSnapshotId) ?? snapshots[0] ?? null,
    [selectedSnapshotId, snapshots],
  );

  const diffResult = useMemo(() => {
    if (!timeMachineOpen || !selectedSnapshot) return null;
    return computeLineDiff(content, selectedSnapshot.content);
  }, [content, selectedSnapshot, timeMachineOpen]);

  const detectedPasteKind = useMemo(() => detectTabularData(rawTableInput), [rawTableInput]);
  const latestSnapshot = snapshots[0] ?? null;
  const showRecoveryHint =
    hasHydrated &&
    !recoveryBannerDismissed &&
    latestSnapshot !== null &&
    (latestSnapshot.content !== content || latestSnapshot.title !== title);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto space-y-5" aria-busy="true">
        <Skeleton className="h-14 rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-9 space-y-4">
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-[520px] rounded-xl" />
          </div>
          <div className="lg:col-span-3 space-y-4">
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  const statusTone =
    articleStatus === 'published'
      ? 'emerald'
      : articleStatus === 'pending_review'
        ? 'sky'
        : articleStatus === 'scheduled'
          ? 'indigo'
          : 'amber';
  const statusLabel =
    articleStatus === 'published'
      ? '已发布'
      : articleStatus === 'pending_review'
        ? '待审核'
        : articleStatus === 'scheduled'
          ? '定时发布'
          : '草稿';

  const densityToneClass =
    telemetry.slopWarningLevel === 'high'
      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
      : telemetry.densityScore >= 82
        ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
        : 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30';

  const { lintReport, referee, formatDiag } = qualityGuard;
  const unclosedMathAlertCount = Math.max(formatDiag.unclosedMathCount, referee.evidence.unclosedFormulas);
  const slopToneClass = lintReport.isEmpty
    ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
    : lintReport.score >= 80
      ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
      : lintReport.score >= 60
        ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
        : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30';
  const refereeToneClass = referee.isEmpty
    ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
    : referee.overallScore >= 8
      ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
      : referee.overallScore >= 6
        ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30'
        : 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30';

  return (
    <>
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Sticky Top Action Bar */}
        <div className="sticky top-0 z-20 -mx-1 px-4 py-3 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200/85 dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/admin/posts')}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
              title="返回文章列表"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                  {isEdit ? '编辑文章' : '新建文章'}
                </h1>
                <AdminBadge tone={statusTone} dot size="xs">
                  {statusLabel}
                </AdminBadge>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                正文字数 {telemetry.nonWhitespaceChars.toLocaleString()} 字 · 约 {telemetry.readingMinutes} 分钟阅读
                {isEdit && id ? ` · 文章 #${id}` : ''} · Ctrl/Cmd+S 保存草稿
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* 3-State View Switcher */}
            <div
              className="inline-flex items-center rounded-lg border border-slate-200/85 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5 text-xs"
              role="group"
              aria-label="视图模式切换"
            >
              {(
                [
                  { id: 'edit', label: '纯编辑', icon: PencilLine },
                  { id: 'split', label: '分屏预览', icon: Columns2 },
                  { id: 'preview', label: '纯预览', icon: Eye },
                ] as const
              ).map(({ id: modeId, label, icon: IconComp }) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => setViewMode(modeId)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    viewMode === modeId
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <IconComp className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>

            {/* Time-Machine Trigger */}
            <button
              type="button"
              onClick={() => {
                setSelectedSnapshotId(snapshots[0]?.id ?? null);
                setTimeMachineOpen(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-500 transition-colors"
              title="打开本地 8 槽位防丢稿时光机"
            >
              <History className="w-3.5 h-3.5 text-sky-500" />
              <span className="hidden sm:inline">时光机</span>
              <span className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] tabular-nums">
                {snapshots.length}/{MAX_DRAFT_SNAPSHOTS}
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/admin/posts')}
              className="h-8 px-3 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSave(false)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg border border-slate-200/85 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中…' : '保存草稿'}
            </button>
            <button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {saving ? '发布中…' : '保存并发布'}
            </button>
          </div>
        </div>

        {/* Local Time-Machine Recovery Hint */}
        {showRecoveryHint && latestSnapshot && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                发现本地时光机存有 <strong>{snapshots.length}</strong> 个历史快照（最新：
                {formatSnapshotTime(latestSnapshot.savedAt)}，{latestSnapshot.wordCount} 字）。
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedSnapshotId(latestSnapshot.id);
                  setTimeMachineOpen(true);
                }}
                className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium transition-colors"
              >
                查看 Diff / 恢复
              </button>
              <button
                type="button"
                onClick={() => setRecoveryBannerDismissed(true)}
                className="p-1 rounded hover:bg-amber-200/60 dark:hover:bg-amber-800/50"
                aria-label="忽略提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Main Editor Area */}
          <div className="lg:col-span-9 space-y-5">
            {/* Title */}
            <AdminCard padding="md">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入文章标题…"
                className="w-full text-xl sm:text-2xl font-semibold tracking-tight bg-transparent border-none text-slate-900 dark:text-slate-50 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:ring-0"
              />
            </AdminCard>

            {/* Markdown Studio Card */}
            <AdminCard padding="none" className="overflow-hidden">
              {/* Research Quick-Insert Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleFormatShortcut('bold')}
                    title="加粗 (Ctrl/Cmd+B)"
                    className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatShortcut('italic')}
                    title="斜体 (Ctrl/Cmd+I)"
                    className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatShortcut('link')}
                    title="插入链接 (Ctrl/Cmd+K)"
                    className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFormatShortcut('code')}
                    title="行内代码"
                    className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                  </button>

                  <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

                  {RESEARCH_TEMPLATES.map((tpl) => {
                    const IconMap = {
                      latex: Sigma,
                      mermaid: GitBranch,
                      'compare-table': Table2,
                      'callout-important': AlertTriangle,
                      'callout-tip': Sparkles,
                      'code-block': FileCode2,
                    };
                    const TplIcon = IconMap[tpl.id];
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleInsertTemplate(tpl)}
                        title={tpl.description}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-sky-400 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 transition-colors"
                      >
                        <TplIcon className="w-3 h-3" />
                        <span>{tpl.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSmartTableButton}
                    className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                      showTableConverter
                        ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-500/40'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200/85 dark:border-slate-700 hover:border-sky-400'
                    }`}
                    title="选中或粘贴 Excel / TSV / CSV 实验数据，一键转为对齐 Markdown 表格"
                  >
                    <Table2 className="w-3 h-3 text-sky-500" />
                    <span>TSV/CSV→表</span>
                  </button>
                  <label
                    className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none"
                    title="开启后直接粘贴 Excel/TSV 数据自动转 Markdown 表格"
                  >
                    <input
                      type="checkbox"
                      checked={autoConvertTsv}
                      onChange={(e) => setAutoConvertTsv(e.target.checked)}
                      className="w-3 h-3 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <span>自动粘表</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowOutline((prev) => !prev)}
                    className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                      showOutline
                        ? 'bg-slate-900 dark:bg-sky-500 text-white border-transparent'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-slate-700 hover:border-sky-400'
                    }`}
                  >
                    <ListTree className="w-3 h-3" />
                    <span>大纲 ({headings.length})</span>
                  </button>
                  <label className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200/85 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer transition-colors">
                    <Upload className="w-3 h-3" />
                    导入 .md
                    <input
                      ref={mdFileRef}
                      type="file"
                      accept=".md"
                      onChange={handleMarkdownUpload}
                      className="hidden"
                      disabled={uploading}
                    />
                  </label>
                </div>
              </div>

              {/* TSV / CSV Converter Drawer */}
              {showTableConverter && (
                <div className="px-4 py-3 bg-sky-50/60 dark:bg-sky-950/20 border-b border-sky-200/70 dark:border-sky-800/40 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      粘贴 Excel / TSV / CSV 实验数据，自动对齐数值列生成 GFM Markdown 表格
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTableConverter(false)}
                      className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    value={rawTableInput}
                    onChange={(e) => setRawTableInput(e.target.value)}
                    rows={4}
                    placeholder={'Model\tLatency(ms)\tMMLU(%)\nBaseline\t128.4\t84.2%\nOurs\t46.2\t91.6%'}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      {detectedPasteKind
                        ? `已识别为 ${detectedPasteKind.toUpperCase()} 表格数据`
                        : '支持 Tab 分隔（Excel/Sheets 直接复制）或标准逗号 CSV'}
                    </span>
                    <button
                      type="button"
                      onClick={handleConvertRawTable}
                      disabled={!rawTableInput.trim()}
                      className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white font-medium transition-colors"
                    >
                      转换并插入光标处
                    </button>
                  </div>
                </div>
              )}

              {/* Live Outline Preview Drawer */}
              {showOutline && (
                <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      文章大纲目录预览（点击跳转）
                    </span>
                    <button
                      type="button"
                      onClick={handleInsertToc}
                      className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      + 一键插入 Markdown 目录
                    </button>
                  </div>
                  {headings.length === 0 ? (
                    <p className="text-xs text-slate-400 dark:text-slate-500">
                      尚未检测到 Markdown 标题，使用 <code className="px-1 rounded bg-slate-200/70 dark:bg-slate-800">## 章节名</code> 自动构建大纲。
                    </p>
                  ) : (
                    <div className="max-h-36 overflow-y-auto flex flex-wrap gap-1.5">
                      {headings.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => handleJumpToHeading(h.text)}
                          style={{ marginLeft: `${Math.min(h.level - 1, 3) * 8}px` }}
                          className="text-left px-2 py-1 rounded-md text-xs bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                        >
                          <span className="text-[10px] font-mono text-slate-400 mr-1">
                            H{h.level}
                          </span>
                          {h.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {uploading && (
                <div className="px-4 py-2 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 text-xs flex items-center gap-2 border-b border-sky-200/60 dark:border-sky-500/20">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  正在导入文件，请稍候…
                </div>
              )}

              {/* Split-Screen Editor & Live Preview Canvas */}
              <div
                className={`grid ${
                  viewMode === 'split'
                    ? 'grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200/80 dark:divide-slate-800'
                    : 'grid-cols-1'
                }`}
              >
                {viewMode !== 'preview' && (
                  <textarea
                    ref={textareaRef}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                    onPaste={handleEditorPaste}
                    onScroll={handleEditorScroll}
                    placeholder="输入 Markdown 正文… 支持直接粘贴 Excel/TSV 数据自动转表格，Ctrl+B 加粗，Ctrl+K 插链接，Tab 缩进，Ctrl+S 保存草稿。"
                    className="w-full h-[580px] p-4 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-600 font-mono text-sm leading-relaxed resize-y focus:outline-none"
                  />
                )}

                {viewMode !== 'edit' && (
                  <div
                    ref={previewRef}
                    className="h-[580px] overflow-y-auto p-5 bg-slate-50/40 dark:bg-slate-950/40"
                  >
                    {deferredContent.trim() ? (
                      <Suspense
                        fallback={
                          <div className="text-xs text-slate-400 animate-pulse">
                            正在渲染实时预览…
                          </div>
                        }
                      >
                        <LazyMarkdownContent allowHtml className="prose-sm max-w-none">
                          {deferredContent}
                        </LazyMarkdownContent>
                      </Suspense>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                        左侧编辑正文，此处实时同步预览 GFM 表格、KaTeX 公式与 Mermaid 架构图
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Real-Time Writing Quality & Anti-Slop Telemetry Bar */}
              <div className="border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/65 px-4 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                      中文 <strong className="text-slate-900 dark:text-slate-100">{telemetry.cjkChars}</strong>
                    </span>
                    <span>
                      英文 <strong className="text-slate-900 dark:text-slate-100">{telemetry.englishWords}</strong> 词
                    </span>
                    <span>
                      预计阅读 <strong className="text-slate-900 dark:text-slate-100">{telemetry.readingMinutes}</strong> 分钟
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <span>公式 {telemetry.formulaCount}</span>
                    <span>代码 {telemetry.codeBlockCount}</span>
                    <span>流程图 {telemetry.mermaidCount}</span>
                    <span>表格 {telemetry.tableCount}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium ${densityToneClass}`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      含金量 {telemetry.densityScore} · {telemetry.densityLabel}
                    </span>

                    {telemetry.slopTotalCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowSlopDetails((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium transition-colors ${
                          telemetry.slopWarningLevel === 'high'
                            ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30'
                            : 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                        }`}
                      >
                        <AlertTriangle className="w-3 h-3" />
                        套话提醒 ({telemetry.slopTotalCount})
                      </button>
                    )}
                  </div>
                </div>

                {showSlopDetails && telemetry.slopHits.length > 0 && (
                  <div className="rounded-lg border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs space-y-1.5">
                    <div className="flex items-center justify-between text-amber-900 dark:text-amber-200 font-medium">
                      <span>反 Slop 温和提醒：减少 AI 套话口头禅，改用量化结论或具体取舍边界</span>
                      <button
                        type="button"
                        onClick={() => setShowSlopDetails(false)}
                        className="text-amber-600 dark:text-amber-400 hover:underline text-[11px]"
                      >
                        收起
                      </button>
                    </div>
                    <ul className="space-y-1 text-[11px] text-amber-800 dark:text-amber-300">
                      {telemetry.slopHits.map((hit) => (
                        <li key={hit.phrase} className="flex flex-wrap items-baseline gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-amber-200/70 dark:bg-amber-500/20 font-mono">
                            「{hit.phrase}」×{hit.count}
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            建议：{hit.suggestion}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Wave 18: 0ms Real-Time Anti-Slop & NeurIPS 5-Dim Quality HUD + Self-Heal */}
                <div
                  data-testid="editor-quality-hud"
                  className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-testid="hud-slop-score"
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium tabular-nums ${slopToneClass}`}
                      >
                        <ShieldCheck className="w-3 h-3" />
                        反 Slop {lintReport.isEmpty ? '--' : `${lintReport.score}/100 (${lintReport.grade})`}
                      </span>
                      <button
                        type="button"
                        data-testid="hud-referee-verdict"
                        onClick={() => setShowQualityDrawer((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium tabular-nums transition-colors ${refereeToneClass}`}
                        title="点击展开/收起 NeurIPS 五维审稿评分与反八股诊断详情"
                      >
                        <span>
                          NeurIPS {referee.isEmpty ? '--' : `${referee.overallScore}/10 · ${referee.decision}`}
                        </span>
                        {showQualityDrawer ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                      {unclosedMathAlertCount > 0 && (
                        <span
                          data-testid="hud-unclosed-math-alert"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30 tabular-nums"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          未闭合 $$ ({unclosedMathAlertCount})
                        </span>
                      )}
                      {formatDiag.misalignedTableCount > 0 && (
                        <span
                          data-testid="hud-table-mismatch-alert"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30 tabular-nums"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          表格列错位 ({formatDiag.misalignedTableCount})
                        </span>
                      )}
                      {lintReport.stats.slopHitTotal > 0 && (
                        <span
                          data-testid="hud-slop-hits-badge"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30 tabular-nums"
                        >
                          八股命中 ({lintReport.stats.slopHitTotal})
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="hud-self-heal-btn"
                        onClick={handleSelfHealMarkdown}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-600 hover:bg-sky-700 text-white transition-colors"
                        title="跳过代码块，一键修复未闭合 $$ 块级公式、GFM 表格分隔行列数对齐、中英数空格与多余连续空行"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>✨ 排版与公式/表格自愈</span>
                        {formatDiag.totalFixableCount > 0 && (
                          <span className="px-1 rounded bg-white/20 text-[10px] tabular-nums">
                            {formatDiag.totalFixableCount}
                          </span>
                        )}
                      </button>
                      {lastPreHealContent !== null && (
                        <button
                          type="button"
                          data-testid="hud-undo-heal-btn"
                          onClick={handleUndoSelfHeal}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-amber-400 transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          撤销自愈
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="hud-details-toggle"
                        onClick={() => setShowQualityDrawer((prev) => !prev)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-sky-400 transition-colors"
                      >
                        {showQualityDrawer ? '收起五维体检' : '展开五维体检'}
                      </button>
                    </div>
                  </div>

                  {showQualityDrawer && (
                    <div
                      data-testid="hud-details-drawer"
                      className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-3 space-y-3 text-xs"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                        {referee.dimensions.map((dim) => (
                          <div
                            key={dim.id}
                            className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-1 text-[11px]">
                              <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                                {dim.shortLabel}
                              </span>
                              <span
                                className={`font-bold tabular-nums ${
                                  dim.status === 'strong'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : dim.status === 'acceptable'
                                      ? 'text-sky-600 dark:text-sky-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {dim.score}/10
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  dim.status === 'strong'
                                    ? 'bg-emerald-500'
                                    : dim.status === 'acceptable'
                                      ? 'bg-sky-500'
                                      : 'bg-amber-500'
                                }`}
                                style={{ width: `${dim.score * 10}%` }}
                              />
                            </div>
                            <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                              {dim.labelZh}：{dim.summary}
                            </p>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        <span>
                          可自愈排版：未闭合公式 <strong className="tabular-nums">{formatDiag.unclosedMathCount}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          表格列错位 <strong className="tabular-nums">{formatDiag.misalignedTableCount}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          中英数空格 <strong className="tabular-nums">{formatDiag.spacingGapCount}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          连续空行 <strong className="tabular-nums">{formatDiag.excessBlankLineCount}</strong>
                        </span>
                      </div>

                      {lintReport.termHits.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            八股口头禅 / 虚构警报命中（共 {lintReport.stats.slopHitTotal} 处）：
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {lintReport.termHits.slice(0, 8).map((hit) => (
                              <span
                                key={`${hit.category}-${hit.term}`}
                                title={hit.replacementHint}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200"
                              >
                                「{hit.term}」×{hit.count}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {referee.rebuttalChecklist.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                            顶会审稿优先提分清单：
                          </div>
                          <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                            {referee.rebuttalChecklist.slice(0, 3).map((item) => (
                              <li key={item.id} className="flex flex-wrap items-baseline gap-1.5">
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] font-semibold">
                                  {item.priority}
                                </span>
                                <span className="font-medium text-slate-800 dark:text-slate-100">
                                  {item.title}
                                </span>
                                <span className="text-slate-400 dark:text-slate-500">
                                  ({item.evidenceGap})
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </AdminCard>
          </div>

          {/* Right Sidebar Panels */}
          <div className="lg:col-span-3 space-y-5">
            {/* Article Meta */}
            <AdminCard padding="md" className="space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                文章属性
              </h3>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  Slug (URL)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="auto-generated"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  分类
                </label>
                <input
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="如：AI, Backend, System"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    摘要
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleGenerateSummary()}
                    disabled={generatingSummary || !content.trim()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    title="根据文章内容自动生成摘要"
                  >
                    {generatingSummary ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        生成中…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        AI 生成
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="文章简短描述（最多 150 字，留空发布时自动生成）"
                  rows={3}
                  maxLength={150}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 resize-none focus:outline-none focus:border-sky-500"
                />
                <div className="text-right text-[10px] text-slate-400 tabular-nums">
                  {summary.length} / 150
                </div>
              </div>

              <label
                htmlFor="isPinned"
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-2.5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <Pin className="w-3.5 h-3.5 text-amber-500" />
                  置顶文章
                </span>
                <input
                  type="checkbox"
                  id="isPinned"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                />
              </label>
            </AdminCard>

            {/* Cover Image */}
            <AdminCard padding="md" className="space-y-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                封面图片
              </h3>

              {coverImage ? (
                <div className="relative group rounded-lg overflow-hidden border border-slate-200/80 dark:border-slate-800">
                  <img
                    src={getFileUrl(coverImage)}
                    alt="Cover"
                    className="w-full aspect-video object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setCoverImage('')}
                    aria-label="移除封面"
                    className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-950/75 text-white hover:bg-rose-600 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <label className="block cursor-pointer">
                  <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center hover:border-sky-500 hover:bg-sky-50/40 dark:hover:bg-sky-500/5 transition-all group">
                    <ImageIcon className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2 group-hover:text-sky-500 transition-colors" />
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                      点击上传封面图片
                    </span>
                    <span className="block text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                      支持缩放与比例裁剪
                    </span>
                  </div>
                  <input
                    ref={coverFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageSelect}
                    className="hidden"
                  />
                </label>
              )}
            </AdminCard>

            {/* Tags */}
            <AdminCard padding="md" className="space-y-3.5">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <TagIcon className="w-3.5 h-3.5" />
                  标签
                </h3>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {selectedTagNames.length} 已选
                </span>
              </div>

              {selectedTagNames.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                  {selectedTagNames.map((tagName) => (
                    <span
                      key={tagName}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30"
                    >
                      {tagName}
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedTagNames((prev) => prev.filter((t) => t !== tagName))
                        }
                        className="hover:text-sky-900 dark:hover:text-white rounded p-0.5 transition-colors"
                        aria-label={`移除标签 ${tagName}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newTagInput.trim()) {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="输入标签名回车添加"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={addTag}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-medium transition-colors shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加
                </button>
              </div>

              {existingTags.length > 0 && (
                <div>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mb-2">
                    快捷选择：
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {existingTags
                      .filter((t) => !selectedTagNames.includes(t.name))
                      .slice(0, 18)
                      .map((tag) => (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() =>
                            setSelectedTagNames((prev) => [...prev, tag.name])
                          }
                          className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                        >
                          + {tag.name}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </AdminCard>
          </div>
        </div>
      </div>

      {/* Draft Time-Machine Modal */}
      {timeMachineOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setTimeMachineOpen(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[84vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                  <History className="w-4 h-4 text-sky-500" />
                  本地时光机草稿箱（最多保留 {MAX_DRAFT_SNAPSHOTS} 个版本 · 每 15 秒自动备份）
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  按文章 ID 独立分槽存于本地 localStorage，恢复前自动备份当前版本以防误覆盖。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleManualSnapshot}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium transition-colors"
                >
                  + 立即存快照
                </button>
                {snapshots.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSnapshots}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTimeMachineOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
              {/* Snapshot List */}
              <div className="md:col-span-4 overflow-y-auto p-3 space-y-2 bg-slate-50/60 dark:bg-slate-950/40">
                {snapshots.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                    暂无本地快照。编辑正文 15 秒后将自动保存，或点击「立即存快照」。
                  </div>
                ) : (
                  snapshots.map((snap) => {
                    const active = selectedSnapshot?.id === snap.id;
                    const reasonText =
                      snap.reason === 'manual'
                        ? '手动'
                        : snap.reason === 'pre-restore'
                          ? '恢复前'
                          : '自动';
                    return (
                      <div
                        key={snap.id}
                        onClick={() => setSelectedSnapshotId(snap.id)}
                        className={`p-3 rounded-xl border cursor-pointer transition-all ${
                          active
                            ? 'bg-white dark:bg-slate-900 border-sky-500 shadow-sm'
                            : 'bg-white/70 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                            {snap.title.trim() || '（无标题草稿）'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteSnapshot(snap.id);
                            }}
                            className="p-1 text-slate-400 hover:text-rose-500 rounded"
                            aria-label="删除此快照"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>{formatSnapshotTime(snap.savedAt)}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px]">
                            {reasonText}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] tabular-nums">
                          <span className="text-slate-600 dark:text-slate-300">
                            {snap.wordCount} 字
                          </span>
                          <span
                            className={
                              snap.wordDelta > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : snap.wordDelta < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400'
                            }
                          >
                            {formatWordDelta(snap.wordDelta)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Diff Preview */}
              <div className="md:col-span-8 flex flex-col min-h-0">
                {selectedSnapshot && diffResult ? (
                  <>
                    <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900">
                      <div className="flex items-center gap-2 text-xs tabular-nums">
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          对比当前内容 → 恢复此快照：
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          +{diffResult.addedCount} 行
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                          -{diffResult.removedCount} 行
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreSnapshot(selectedSnapshot)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        一键恢复此版本
                      </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-3 font-mono text-xs leading-relaxed bg-slate-50 dark:bg-slate-950">
                      {selectedSnapshot.title !== title && (
                        <div className="mb-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] space-y-0.5">
                          <div className="text-rose-600 dark:text-rose-400">
                            - 当前标题：{title || '（空）'}
                          </div>
                          <div className="text-emerald-600 dark:text-emerald-400">
                            + 快照标题：{selectedSnapshot.title || '（空）'}
                          </div>
                        </div>
                      )}

                      {diffResult.addedCount === 0 && diffResult.removedCount === 0 ? (
                        <div className="py-10 text-center text-slate-400 dark:text-slate-500">
                          此快照正文与当前编辑器内容完全一致。
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          {diffResult.lines.map((line, idx) => (
                            <div
                              key={idx}
                              className={`px-2 py-0.5 rounded whitespace-pre-wrap break-all ${
                                line.type === 'add'
                                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                  : line.type === 'remove'
                                    ? 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <span className="inline-block w-4 select-none opacity-70">
                                {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                              </span>
                              {line.text || ' '}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                    选择左侧任意历史快照预览行级 Diff
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {cropperImageSrc && (
        <CoverCropper
          imageSrc={cropperImageSrc}
          onCropComplete={handleCropComplete}
          onCancel={() => setCropperImageSrc('')}
        />
      )}

      {confirmDialog}
    </>
  );
};

export default ArticleEditor;
