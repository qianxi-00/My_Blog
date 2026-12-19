/**
 * 用户投稿编辑器 — 创作者写作工作室 2.0（需登录）
 * 表单：title/category/summary/tags/cover_image/content_md
 * 通过 /write?article_id= 编辑已有草稿/被驳回文章；管理员仍用 /admin/posts/new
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
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
    AlertTriangle,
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
    Italic,
    Link2,
    ListTree,
    PencilLine,
    RotateCcw,
    Save,
    Send,
    ShieldCheck,
    Sigma,
    Sparkles,
    Table2,
    Trash2,
    Wand2,
    X,
} from 'lucide-react';
import { Icons } from '../components/Icons';
import { Button } from '../components/Shared';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
    UserArticle,
    createMyArticle,
    updateMyArticle,
    submitMyArticle,
    getMyArticle,
} from '../api/users';
import { uploadImage } from '../api/upload';
import { getFileUrl } from '../api/config';
import CoverCropper from '../components/CoverCropper';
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

export interface MarkdownHealStats {
    totalFixes: number;
    spacingFixed: number;
    blankLinesFixed: number;
    unclosedMathFixed: number;
    tableSeparatorFixed: number;
}

export interface MarkdownHealResult {
    healed: string;
    changed: boolean;
    stats: MarkdownHealStats;
}

export interface MarkdownFormatDiagnostics {
    unclosedMathCount: number;
    misalignedTableCount: number;
    spacingGapCount: number;
    excessBlankLineCount: number;
    totalFixableCount: number;
}

const PROTECTED_INLINE_TOKEN_RE =
    /(`[^`\n]+`|\$\$[^$\n]+\$\$|(?<!\\)\$(?!\s|\d+(?:[.,]\d+)?(?:\s|$|[元万亿]))[^$\n]+?(?<!\\|\s)\$|\]\([^)\n]*\)|https?:\/\/[^\s)>\]]+|<\/?[A-Za-z][^>\n]*>)/g;

function splitPipeRow(line: string): string[] {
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

function parsePipeTableSeparator(line: string): string[] | null {
    const trimmed = line.trim();
    if (!trimmed.includes('|') || !trimmed.includes('-')) return null;
    const cells = splitPipeRow(trimmed);
    if (cells.length === 0) return null;
    if (!cells.every((c) => /^:?-{1,}:?$/.test(c))) return null;
    return cells;
}

function normalizeSeparatorCell(cell: string): string {
    const trimmed = cell.trim();
    const left = trimmed.startsWith(':');
    const right = trimmed.endsWith(':');
    if (left && right) return ':---:';
    if (left) return ':---';
    if (right) return '---:';
    return '---';
}

function countLineDoubleDollars(line: string): number {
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

function healCjkSpacingInLine(line: string): { line: string; fixes: number } {
    if (!line || !/[\u4e00-\u9fff]/.test(line)) {
        return { line, fixes: 0 };
    }
    let fixes = 0;
    const segments = line.split(PROTECTED_INLINE_TOKEN_RE);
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
 * 一键 Markdown 排版与公式/表格自愈引擎（纯函数，自动跳过 fenced code blocks）：
 * 1) 修复中英文/数字紧贴缺失空格并收敛连续 3+ 空行为标准双换行
 * 2) 安全补齐未闭合的独立块级 $$ 公式
 * 3) 对齐 GFM 管道表格分隔行与表头列数偏差
 */
export function healMarkdownDraft(markdown: string): MarkdownHealResult {
    const emptyStats: MarkdownHealStats = {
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

        const dd = countLineDoubleDollars(line);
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

        const dd = countLineDoubleDollars(line);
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
            const headerCells = splitPipeRow(line);
            const sepCells = headerCells.length >= 2 ? parsePipeTableSeparator(stage1[i + 1]) : null;
            if (sepCells) {
                const spacedHeader = healCjkSpacingInLine(line);
                spacingFixed += spacedHeader.fixes;
                stage2.push(spacedHeader.line);

                const hasShortDashes = sepCells.some((c) => (c.match(/-/g) || []).length < 3);
                if (sepCells.length !== headerCells.length || hasShortDashes) {
                    const aligned = Array.from({ length: headerCells.length }, (_, idx) =>
                        idx < sepCells.length ? normalizeSeparatorCell(sepCells[idx]) : '---',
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

        const spaced = healCjkSpacingInLine(line);
        spacingFixed += spaced.fixes;
        stage2.push(spaced.line);
    }

    // Stage 3: Collapse 3+ consecutive newlines (2+ consecutive blank lines) outside fenced code blocks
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

export function inspectMarkdownFormatIssues(markdown: string): MarkdownFormatDiagnostics {
    const { stats } = healMarkdownDraft(markdown);
    return {
        unclosedMathCount: stats.unclosedMathFixed,
        misalignedTableCount: stats.tableSeparatorFixed,
        spacingGapCount: stats.spacingFixed,
        excessBlankLineCount: stats.blankLinesFixed,
        totalFixableCount: stats.totalFixes,
    };
}

function formatHealSummaryToast(stats: MarkdownHealStats): string {
    const parts: string[] = [];
    if (stats.unclosedMathFixed > 0) parts.push(`公式闭合 ${stats.unclosedMathFixed} 处`);
    if (stats.tableSeparatorFixed > 0) parts.push(`表格对齐 ${stats.tableSeparatorFixed} 处`);
    if (stats.spacingFixed > 0) parts.push(`中英数空格 ${stats.spacingFixed} 处`);
    if (stats.blankLinesFixed > 0) parts.push(`冗余空行 ${stats.blankLinesFixed} 处`);
    return `已自愈 ${stats.totalFixes} 处排版瑕疵（${parts.join(' · ')}），可随时撤销`;
}

const LazyMarkdownContent = lazyWithRetry(() => import('../components/MarkdownContent'));

const WritePage: React.FC = () => {
    const { isAuthenticated, isLoading } = useAuth();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const articleIdParam = searchParams.get('article_id');
    const parsedId = articleIdParam ? parseInt(articleIdParam, 10) : NaN;
    const articleId = Number.isFinite(parsedId) ? parsedId : null;

    if (isLoading) {
        return (
            <div className="max-w-7xl mx-auto px-4 py-20 text-center text-slate-400 dark:text-slate-500">
                <div className="animate-pulse">加载中...</div>
            </div>
        );
    }
    if (!isAuthenticated) {
        return <Navigate to="/login" replace />;
    }

    return <WriteForm navigate={navigate} articleId={articleId} />;
};

const WriteForm: React.FC<{ navigate: (to: string) => void; articleId: number | null }> = ({
    navigate,
    articleId,
}) => {
    const { showToast } = useToast();
    const [loading, setLoading] = useState(!!articleId);
    const [saving, setSaving] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [uploading, setUploading] = useState(false);

    // Form state
    const [title, setTitle] = useState('');
    const [summary, setSummary] = useState('');
    const [content, setContent] = useState('');
    const [category, setCategory] = useState('');
    const [coverImage, setCoverImage] = useState('');
    const [selectedTagNames, setSelectedTagNames] = useState<string[]>([]);
    const [newTagInput, setNewTagInput] = useState('');

    // Studio 2.0 UI state
    const [viewMode, setViewMode] = useState<EditorViewMode>('split');
    const [autoConvertTsv, setAutoConvertTsv] = useState(true);
    const [showTableConverter, setShowTableConverter] = useState(false);
    const [rawTableInput, setRawTableInput] = useState('');
    const [showOutline, setShowOutline] = useState(false);
    const [showSlopDetails, setShowSlopDetails] = useState(false);
    const [showQualityDrawer, setShowQualityDrawer] = useState(false);
    const [lastPreHealContent, setLastPreHealContent] = useState<string | null>(null);

    // Time-Machine state (8 slots in localStorage)
    const draftStorageKey = useMemo(() => getDraftStorageKey('write', articleId), [articleId]);
    const [snapshots, setSnapshots] = useState<DraftSnapshot[]>(() => loadDraftSnapshots(draftStorageKey));
    const [timeMachineOpen, setTimeMachineOpen] = useState(false);
    const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
    const [recoveryBannerDismissed, setRecoveryBannerDismissed] = useState(false);
    const [hasHydrated, setHasHydrated] = useState(!articleId);

    // 封面裁剪相关状态
    const [cropperImageSrc, setCropperImageSrc] = useState<string>('');
    const coverFileRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const previewRef = useRef<HTMLDivElement>(null);

    // 延迟内容用于右侧实时预览与 0ms 反 Slop / NeurIPS 五维质量 HUD，保证长文打字不掉帧
    const deferredContent = useDeferredValue(content);
    const telemetry = useMemo(() => analyzeWritingQuality(content), [content]);
    const headings = useMemo(() => extractHeadingsFromMarkdown(content), [content]);
    const qualityGuard = useMemo(() => {
        const lintReport = lintTechDraft(deferredContent);
        const referee = evaluateRefereeScorecard(deferredContent, { lintReport });
        const formatDiag = inspectMarkdownFormatIssues(deferredContent);
        return { lintReport, referee, formatDiag };
    }, [deferredContent]);

    // 实时保存所需最新值引用（避免定时器与全局快捷键闭包陈旧）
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
        document.title = `${prefix}${articleId ? '编辑投稿' : '创作者写作工作室'} - DevLog`;
        return () => {
            document.title = prevTitle;
        };
    }, [title, articleId]);

    // 切换草稿 key 时重新加载快照
    useEffect(() => {
        const loaded = loadDraftSnapshots(draftStorageKey);
        setSnapshots(loaded);
        setSelectedSnapshotId(loaded[0]?.id ?? null);
        setRecoveryBannerDismissed(false);
    }, [draftStorageKey]);

    // 401/403 时跳登录页
    const handleAuthError = useCallback(
        (error: any): boolean => {
            const status = error?.response?.status;
            if (status === 401 || status === 403) {
                navigate('/login');
                return true;
            }
            return false;
        },
        [navigate],
    );

    // 编辑模式：加载已有草稿/被驳回文章
    useEffect(() => {
        if (!articleId) {
            setHasHydrated(true);
            return;
        }
        const fetchArticle = async () => {
            setLoading(true);
            try {
                const article: UserArticle = await getMyArticle(articleId);
                if (article.status !== 'draft' && article.status !== 'rejected') {
                    showToast('仅草稿/已驳回的文章可以编辑', 'error');
                    navigate('/user');
                    return;
                }
                setTitle(article.title);
                setSummary(article.summary || '');
                setContent(article.content_md || '');
                setCategory(article.category || '');
                setCoverImage(article.cover_image || '');
                setSelectedTagNames((article.tags || []).map((t) => (typeof t === 'string' ? t : t.name)));
            } catch (error: any) {
                if (!handleAuthError(error)) {
                    showToast('加载文章失败', 'error');
                    navigate('/user');
                }
            } finally {
                setLoading(false);
                setHasHydrated(true);
            }
        };
        void fetchArticle();
    }, [articleId, handleAuthError, navigate, showToast]);

    // 每 15 秒增量自动保存时光机快照（仅内容变更时落盘）
    useEffect(() => {
        if (!hasHydrated) return;
        const timer = window.setInterval(() => {
            const draft = latestDraftRef.current;
            const res = saveDraftSnapshot(draftStorageKey, {
                ...draft,
                reason: 'auto',
            });
            if (res.saved) {
                setSnapshots(res.snapshots);
            }
        }, DRAFT_SNAPSHOT_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [draftStorageKey, hasHydrated]);

    // 应用编辑器选区替换并恢复光标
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
                    // 阻断冒泡到 window 上的全站 CommandPalette 监听，编辑器内优先插入链接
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
            const kind = detectTabularData(pasted);
            // 剪贴板自动拦截仅对 TSV（Excel/Sheets 复制）触发，避免干扰带逗号的普通多行文本；CSV 走工具栏按钮显式转换
            if (kind !== 'tsv') return;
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

    // 左右分屏按比例同步滚动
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

    // 时光机手动保存 / 恢复 / 删除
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
            // 恢复前先把当前现场备份为 pre-restore，确保可逆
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
        showToast('已清空本稿件的本地时光机快照', 'info');
    }, [draftStorageKey, showToast]);

    const handleSelfHealMarkdown = useCallback(() => {
        if (!content.trim()) {
            showToast('请先输入正文内容再执行排版自愈', 'info');
            return;
        }
        const result = healMarkdownDraft(content);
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
        showToast(formatHealSummaryToast(result.stats), 'success');
    }, [content, draftStorageKey, showToast]);

    const handleUndoSelfHeal = useCallback(() => {
        if (lastPreHealContent === null) return;
        setContent(lastPreHealContent);
        setLastPreHealContent(null);
        showToast('已撤销最近一次排版自愈', 'info');
    }, [lastPreHealContent, showToast]);

    const buildPayload = useCallback(
        () => ({
            title,
            content_md: content,
            summary: summary || undefined,
            category: category || undefined,
            cover_image: coverImage || undefined,
            tags: selectedTagNames,
        }),
        [title, content, summary, category, coverImage, selectedTagNames],
    );

    // 保存草稿
    const handleSaveDraft = useCallback(async () => {
        if (!title.trim() || !content.trim()) {
            showToast('请填写标题和内容', 'error');
            return;
        }
        setSaving(true);
        try {
            if (articleId) {
                await updateMyArticle(articleId, buildPayload());
            } else {
                await createMyArticle(buildPayload());
            }
            saveDraftSnapshot(draftStorageKey, { ...latestDraftRef.current, reason: 'manual' });
            showToast('草稿已保存', 'success');
            navigate('/user');
        } catch (error: any) {
            if (!handleAuthError(error)) {
                const detail = error.response?.data?.detail;
                const message =
                    typeof detail === 'string'
                        ? detail
                        : detail?.msg || JSON.stringify(detail) || '保存失败';
                showToast(message, 'error');
            }
        } finally {
            setSaving(false);
        }
    }, [articleId, buildPayload, content, draftStorageKey, handleAuthError, navigate, showToast, title]);

    // Ctrl/Cmd + S 全局保存草稿快捷键
    const saveDraftRef = useRef(handleSaveDraft);
    saveDraftRef.current = handleSaveDraft;
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (!saving && !submitting) {
                    void saveDraftRef.current();
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [saving, submitting]);

    // 提交审核（先保存当前内容，再进入待审核）
    const handleSubmitReview = async () => {
        if (!title.trim() || !content.trim()) {
            showToast('请填写标题和内容', 'error');
            return;
        }
        setSubmitting(true);
        try {
            const payload = buildPayload();
            const article: UserArticle = articleId
                ? await updateMyArticle(articleId, payload)
                : await createMyArticle(payload);
            await submitMyArticle(article.id);
            clearDraftSnapshots(draftStorageKey);
            showToast('已提交审核，请耐心等待管理员处理', 'success');
            navigate('/user');
        } catch (error: any) {
            if (!handleAuthError(error)) {
                const detail = error.response?.data?.detail;
                const message =
                    typeof detail === 'string'
                        ? detail
                        : detail?.msg || JSON.stringify(detail) || '提交失败';
                showToast(message, 'error');
            }
        } finally {
            setSubmitting(false);
        }
    };

    // 选择封面图片后，先读取为 data URL 再打开裁剪器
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

    // 裁剪完成后上传到后端
    const handleCropComplete = async (croppedBlob: Blob) => {
        setCropperImageSrc('');
        setUploading(true);
        try {
            const file = new File([croppedBlob], 'cover.jpg', { type: 'image/jpeg' });
            const result = await uploadImage(file);
            setCoverImage(result.url);
            showToast('封面上传成功', 'success');
        } catch (error: any) {
            if (!handleAuthError(error)) {
                showToast('封面上传失败', 'error');
            }
        } finally {
            setUploading(false);
        }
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
            <div className="max-w-7xl mx-auto px-4 py-20 text-center text-slate-400 dark:text-slate-500">
                <div className="animate-pulse">加载中...</div>
            </div>
        );
    }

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
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-5">
                {/* Sticky Header */}
                <div className="sticky top-16 z-20 px-4 py-3 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200/85 dark:border-slate-800 shadow-sm flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                        <h1 className="text-lg sm:text-xl font-bold text-slate-800 dark:text-slate-100 truncate">
                            {articleId ? '编辑投稿' : '创作者写作工作室 2.0'}
                        </h1>
                        <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            Ctrl/Cmd+S 保存
                        </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {/* 3-State View Switcher */}
                        <div
                            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5 text-xs"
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
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors ${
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
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-400 dark:hover:border-cyan-500 transition-colors"
                            title="打开本地 8 槽位防丢稿时光机"
                        >
                            <History className="w-3.5 h-3.5 text-cyan-500" />
                            <span>时光机</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
                                {snapshots.length}/{MAX_DRAFT_SNAPSHOTS}
                            </span>
                        </button>

                        <Button variant="outline" onClick={() => navigate('/user')}>
                            取消
                        </Button>
                        <Button variant="secondary" onClick={handleSaveDraft} disabled={saving || submitting}>
                            <Save className="w-3.5 h-3.5 mr-1 inline" />
                            {saving ? '保存中...' : '保存草稿'}
                        </Button>
                        <Button onClick={handleSubmitReview} disabled={saving || submitting}>
                            <Send className="w-3.5 h-3.5 mr-1 inline" />
                            {submitting ? '提交中...' : '提交审核'}
                        </Button>
                    </div>
                </div>

                {/* Local Time-Machine Recovery Banner */}
                {showRecoveryHint && latestSnapshot && (
                    <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                        <div className="flex items-center gap-2">
                            <History className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>
                                检测到本地时光机保存了 <strong>{snapshots.length}</strong> 个历史草稿快照（最新：
                                {formatSnapshotTime(latestSnapshot.savedAt)}，共 {latestSnapshot.wordCount} 字）。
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
                                预览 Diff 并恢复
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

                {/* 笔记成稿引导（新建投稿） */}
                {!articleId && (
                    <div className="rounded-xl border border-cyan-100 dark:border-cyan-900/40 bg-gradient-to-r from-cyan-50/80 to-purple-50/60 dark:from-cyan-900/20 dark:to-purple-900/10 px-5 py-3.5 text-sm text-slate-600 dark:text-slate-300">
                        <div className="font-semibold text-slate-800 dark:text-slate-100 mb-1">
                            📋 科研笔记秒变硬核长文：Excel 粘表 + 公式/流程图模板 + 本地 8 槽时光机护航
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                            支持粘贴 Excel/TSV 实验数据自动转对齐 Markdown 表格，实时监测中英文字数与 AI 套话密度，每 15 秒本地增量快照防丢稿。
                        </p>
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    {/* Main Editor Workspace */}
                    <div className="lg:col-span-9 space-y-4">
                        {/* Title */}
                        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
                            <input
                                type="text"
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                                placeholder="文章标题（建议凝练核心结论，≤ 32 字）"
                                className="w-full text-xl sm:text-2xl font-bold bg-transparent border-none text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-0"
                            />
                        </div>

                        {/* Studio Editor Card */}
                        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                            {/* Research Toolbar */}
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70">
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
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-cyan-600 dark:hover:text-cyan-400 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 transition-colors"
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
                                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                            showTableConverter
                                                ? 'bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-300 dark:border-cyan-500/40'
                                                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-cyan-400'
                                        }`}
                                        title="把选中或粘贴的 Excel / TSV / CSV 实验数据一键转为对齐 Markdown 表格"
                                    >
                                        <Table2 className="w-3 h-3 text-cyan-500" />
                                        <span>TSV/CSV→表</span>
                                    </button>
                                    <label
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none"
                                        title="开启后直接粘贴 Excel/TSV 数据自动转 Markdown 表格"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={autoConvertTsv}
                                            onChange={(e) => setAutoConvertTsv(e.target.checked)}
                                            className="w-3 h-3 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                                        />
                                        <span>自动粘表</span>
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setShowOutline((prev) => !prev)}
                                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                            showOutline
                                                ? 'bg-slate-900 dark:bg-cyan-500 text-white border-transparent'
                                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-cyan-400'
                                        }`}
                                    >
                                        <ListTree className="w-3 h-3" />
                                        <span>大纲 ({headings.length})</span>
                                    </button>
                                </div>
                            </div>

                            {/* TSV / CSV Quick Converter Drawer */}
                            {showTableConverter && (
                                <div className="px-4 py-3 bg-cyan-50/60 dark:bg-cyan-950/20 border-b border-cyan-200/70 dark:border-cyan-800/40 space-y-2">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="font-medium text-slate-700 dark:text-slate-200">
                                            粘贴 Excel / TSV / CSV 实验数据，自动对齐数值列并转义管道符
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
                                        placeholder={'Model\tLatency(ms)\tAcc(%)\nBaseline\t128.4\t84.2%\nOurs\t46.2\t91.6%'}
                                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                                    />
                                    <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="text-slate-500 dark:text-slate-400">
                                            {detectedPasteKind
                                                ? `已识别为 ${detectedPasteKind.toUpperCase()} 表格数据`
                                                : '支持 Tab 分隔（Excel 直接复制）或标准逗号 CSV'}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleConvertRawTable}
                                            disabled={!rawTableInput.trim()}
                                            className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 disabled:opacity-40 text-white font-medium transition-colors"
                                        >
                                            转换并插入光标处
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Live Outline Preview Drawer */}
                            {showOutline && (
                                <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                                            文章大纲预览（点击定位标题）
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleInsertToc}
                                            className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline"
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
                                                    className="text-left px-2 py-1 rounded-md text-xs bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-400 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors"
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
                                <div className="px-4 py-2 bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 text-xs border-b border-cyan-200/60 dark:border-cyan-500/20">
                                    正在上传封面，请稍后...
                                </div>
                            )}

                            {/* Editor + Split Preview Canvas */}
                            <div
                                className={`grid ${
                                    viewMode === 'split' ? 'grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800' : 'grid-cols-1'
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
                                        placeholder="在此编写 Markdown 正文……支持直接粘贴 Excel/TSV 数据自动转表格，Ctrl+B 加粗，Ctrl+K 插链接，Tab 缩进，Ctrl+S 保存草稿。"
                                        className="w-full h-[540px] p-4 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-600 font-mono text-sm leading-relaxed resize-y focus:outline-none"
                                    />
                                )}

                                {viewMode !== 'edit' && (
                                    <div
                                        ref={previewRef}
                                        className="h-[540px] overflow-y-auto p-5 bg-slate-50/40 dark:bg-slate-950/40"
                                    >
                                        {deferredContent.trim() ? (
                                            <Suspense
                                                fallback={
                                                    <div className="text-xs text-slate-400 animate-pulse">
                                                        正在渲染实时预览...
                                                    </div>
                                                }
                                            >
                                                <LazyMarkdownContent allowHtml={false} className="prose-sm max-w-none">
                                                    {deferredContent}
                                                </LazyMarkdownContent>
                                            </Suspense>
                                        ) : (
                                            <div className="h-full flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                                                左侧输入 Markdown，此处实时渲染 GFM 表格、KaTeX 公式与 Mermaid 图表
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Real-Time Anti-Slop Quality Telemetry Strip */}
                            <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 px-4 py-2.5 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <span>
                                            中文 <strong className="text-slate-800 dark:text-slate-100">{telemetry.cjkChars}</strong>
                                        </span>
                                        <span>
                                            英文 <strong className="text-slate-800 dark:text-slate-100">{telemetry.englishWords}</strong> 词
                                        </span>
                                        <span>
                                            约 <strong className="text-slate-800 dark:text-slate-100">{telemetry.readingMinutes}</strong> 分钟阅读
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
                                            <span>温和提醒：减少 AI 套话口头禅可显著提升文章信息密度</span>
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

                                {/* Wave 17: 0ms Real-Time Anti-Slop & NeurIPS 5-Dim Quality HUD + Self-Heal */}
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
                                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-cyan-600 hover:bg-cyan-700 text-white transition-colors"
                                                title="跳过代码块，一键修复中英数空格、连续空行、未闭合 $$ 块级公式与 GFM 表格分隔行列数偏差"
                                            >
                                                <Wand2 className="w-3 h-3" />
                                                <span>排版与公式/表格自愈</span>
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
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-cyan-400 transition-colors"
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
                        </div>
                    </div>

                    {/* Sidebar */}
                    <div className="lg:col-span-3 space-y-5">
                        {/* Meta */}
                        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">
                                文章设置
                            </h3>

                            <div>
                                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                    分类
                                </label>
                                <input
                                    type="text"
                                    value={category}
                                    onChange={(e) => setCategory(e.target.value)}
                                    placeholder="如：Frontend, AI, System"
                                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 text-sm focus:ring-2 focus:ring-cyan-500 focus:outline-none transition-all"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                    摘要
                                </label>
                                <textarea
                                    value={summary}
                                    onChange={(e) => setSummary(e.target.value)}
                                    placeholder="文章简短描述（最多150字）"
                                    rows={3}
                                    maxLength={150}
                                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 text-sm resize-none focus:ring-2 focus:ring-cyan-500 focus:outline-none transition-all"
                                />
                                <div className="text-right text-[10px] text-slate-400 tabular-nums mt-0.5">
                                    {summary.length} / 150
                                </div>
                            </div>
                        </div>

                        {/* Cover Image */}
                        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">
                                封面图片
                            </h3>

                            {coverImage ? (
                                <div className="relative">
                                    <img src={getFileUrl(coverImage)} alt="Cover" className="w-full rounded-lg" />
                                    <button
                                        type="button"
                                        onClick={() => setCoverImage('')}
                                        className="absolute top-2 right-2 p-1 bg-red-500 text-white rounded-full"
                                    >
                                        <Icons.X className="w-4 h-4" />
                                    </button>
                                </div>
                            ) : (
                                <label className="block cursor-pointer">
                                    <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-6 text-center hover:border-cyan-500 hover:bg-cyan-50/50 dark:hover:bg-cyan-900/10 transition-all group">
                                        <Icons.Image className="w-9 h-9 text-slate-300 dark:text-slate-500 mx-auto mb-2 group-hover:text-cyan-500 transition-colors" />
                                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-cyan-600 dark:group-hover:text-cyan-400 transition-colors">
                                            点击上传封面
                                        </span>
                                        <span className="block text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                                            支持缩放与裁剪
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
                        </div>

                        {/* Tags */}
                        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">
                                标签
                            </h3>

                            {selectedTagNames.length > 0 && (
                                <div className="flex flex-wrap gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                                    {selectedTagNames.map((tagName) => (
                                        <span
                                            key={tagName}
                                            className="px-2.5 py-1 rounded-full text-xs font-semibold bg-cyan-500 text-white flex items-center gap-1"
                                        >
                                            {tagName}
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setSelectedTagNames((prev) => prev.filter((t) => t !== tagName))
                                                }
                                                className="hover:bg-cyan-600 rounded-full p-0.5"
                                            >
                                                <Icons.X className="w-3 h-3" />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}

                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={newTagInput}
                                    onChange={(e) => setNewTagInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && newTagInput.trim()) {
                                            e.preventDefault();
                                            const tag = newTagInput.trim();
                                            if (!selectedTagNames.includes(tag)) {
                                                setSelectedTagNames((prev) => [...prev, tag]);
                                            }
                                            setNewTagInput('');
                                        }
                                    }}
                                    placeholder="输入标签名，回车添加"
                                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 text-xs focus:ring-2 focus:ring-cyan-500 focus:outline-none"
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (newTagInput.trim() && !selectedTagNames.includes(newTagInput.trim())) {
                                            setSelectedTagNames((prev) => [...prev, newTagInput.trim()]);
                                            setNewTagInput('');
                                        }
                                    }}
                                    className="px-3 py-2 bg-cyan-500 text-white rounded-lg hover:bg-cyan-600 text-xs font-medium shrink-0"
                                >
                                    添加
                                </button>
                            </div>
                        </div>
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
                                    <History className="w-4 h-4 text-cyan-500" />
                                    本地时光机草稿箱（最多保留 {MAX_DRAFT_SNAPSHOTS} 个版本 · 每 15 秒自动备份）
                                </h2>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    数据仅保存在当前浏览器 localStorage，恢复前自动留存当前版本快照。
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={handleManualSnapshot}
                                    className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-medium transition-colors"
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
                                        暂无本地快照。编辑正文 15 秒后将自动生成，或点击上方「立即存快照」。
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
                                                        ? 'bg-white dark:bg-slate-900 border-cyan-500 shadow-sm'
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
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-cyan-500 hover:bg-slate-800 dark:hover:bg-cyan-600 text-white text-xs font-medium transition-colors"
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
                                                                {line.type === 'add'
                                                                    ? '+'
                                                                    : line.type === 'remove'
                                                                      ? '-'
                                                                      : ' '}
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

            {/* 封面裁剪弹窗 */}
            {cropperImageSrc && (
                <CoverCropper
                    imageSrc={cropperImageSrc}
                    onCropComplete={handleCropComplete}
                    onCancel={() => setCropperImageSrc('')}
                />
            )}
        </>
    );
};

export default WritePage;
