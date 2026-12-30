import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import MDEditor from '@uiw/react-md-editor';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  EyeOff,
  Flame,
  Globe,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { Button } from '../components/Shared';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
} from '../components/admin/AdminPrimitives';
import {
  getHotspotDetail,
  hideHotspot,
  HotTopicDetail,
  publishHotspot,
  updateHotspot,
} from '../api/hotspots';
import { useToast } from '../components/Toast';
import { useTheme } from '../contexts/ThemeContext';
import { errorText } from '../utils/errors';
import { lintTechDraft } from '../utils/slopLinter';
import { evaluateRefereeScorecard } from '../utils/refereeScorecard';

interface HotspotHealStats {
  totalFixes: number;
  spacingFixed: number;
  blankLinesFixed: number;
  unclosedMathFixed: number;
  tableSeparatorFixed: number;
}

const HOTSPOT_PROTECTED_INLINE_RE =
  /(`[^`\n]+`|\$\$[^$\n]+\$\$|(?<!\\)\$(?!\s|\d+(?:[.,]\d+)?(?:\s|$|[元万亿]))[^$\n]+?(?<!\\|\s)\$|\]\([^)\n]*\)|https?:\/\/[^\s)>\]]+|<\/?[A-Za-z][^>\n]*>)/g;

function splitHotspotPipeRow(line: string): string[] {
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

function parseHotspotTableSep(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return null;
  const cells = splitHotspotPipeRow(trimmed);
  if (cells.length === 0) return null;
  if (!cells.every((c) => /^:?-{1,}:?$/.test(c))) return null;
  return cells;
}

function normalizeHotspotSepCell(cell: string): string {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(':');
  const right = trimmed.endsWith(':');
  if (left && right) return ':---:';
  if (left) return ':---';
  if (right) return '---:';
  return '---';
}

function countHotspotDoubleDollars(line: string): number {
  const clean = line.replace(/`[^`]*`/g, ' ');
  let count = 0;
  for (let i = 0; i < clean.length - 1; i += 1) {
    if (clean[i] === '\\') {
      i += 1;
      continue;
    }
    if (clean[i] === '$' && clean[i + 1] === '$') {
      count += 1;
      i += 1;
    }
  }
  return count;
}

function healHotspotSpacingLine(line: string): { line: string; fixes: number } {
  if (!line || !/[\u4e00-\u9fff]/.test(line)) return { line, fixes: 0 };
  let fixes = 0;
  const healed = line
    .split(HOTSPOT_PROTECTED_INLINE_RE)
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

export function healHotspotMarkdown(markdown: string): {
  healed: string;
  changed: boolean;
  stats: HotspotHealStats;
} {
  const emptyStats: HotspotHealStats = {
    totalFixes: 0,
    spacingFixed: 0,
    blankLinesFixed: 0,
    unclosedMathFixed: 0,
    tableSeparatorFixed: 0,
  };
  if (!markdown) return { healed: markdown || '', changed: false, stats: emptyStats };

  const normalized = markdown.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  let spacingFixed = 0;
  let blankLinesFixed = 0;
  let unclosedMathFixed = 0;
  let tableSeparatorFixed = 0;

  // Stage 1: Close unclosed standalone $$ blocks outside fenced code blocks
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
      stage1.splice(Math.max(mathOpenIdx, lastMathNonEmptyIdx) + 1, 0, '$$');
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
      if (new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    if (mathOpen && /^\s*#{1,6}\s+/.test(line)) closeOpenMath();

    const dd = countHotspotDoubleDollars(line);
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
  if (mathOpen) closeOpenMath();

  // Stage 2: Align GFM table separator columns + CJK/ASCII spacing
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
      if (new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    const dd = countHotspotDoubleDollars(line);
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
      const headerCells = splitHotspotPipeRow(line);
      const sepCells = headerCells.length >= 2 ? parseHotspotTableSep(stage1[i + 1]) : null;
      if (sepCells) {
        const spacedHeader = healHotspotSpacingLine(line);
        spacingFixed += spacedHeader.fixes;
        stage2.push(spacedHeader.line);

        const hasShortDashes = sepCells.some((c) => (c.match(/-/g) || []).length < 3);
        if (sepCells.length !== headerCells.length || hasShortDashes) {
          const aligned = Array.from({ length: headerCells.length }, (_, idx) =>
            idx < sepCells.length ? normalizeHotspotSepCell(sepCells[idx]) : '---',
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

    const spaced = healHotspotSpacingLine(line);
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
      if (new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(line)) {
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
    stats: { totalFixes, spacingFixed, blankLinesFixed, unclosedMathFixed, tableSeparatorFixed },
  };
}

function formatHotspotHealToast(stats: HotspotHealStats): string {
  const parts: string[] = [];
  if (stats.unclosedMathFixed > 0) parts.push(`公式闭合 ${stats.unclosedMathFixed} 处`);
  if (stats.tableSeparatorFixed > 0) parts.push(`表格对齐 ${stats.tableSeparatorFixed} 处`);
  if (stats.spacingFixed > 0) parts.push(`中英数空格 ${stats.spacingFixed} 处`);
  if (stats.blankLinesFixed > 0) parts.push(`冗余空行 ${stats.blankLinesFixed} 处`);
  return `已自愈 ${stats.totalFixes} 处排版瑕疵（${parts.join(' · ')}），可随时撤销`;
}

const STANDARD_CATEGORIES = ['AI模型', 'AI基础设施', 'AI应用', 'AI安全', 'AI产品'];

const STATUS_OPTIONS: Array<{ label: string; value: 'draft' | 'published' | 'hidden' | 'scheduled' }> = [
  { label: '草稿', value: 'draft' },
  { label: '待发排期', value: 'scheduled' },
  { label: '已发布', value: 'published' },
  { label: '已隐藏', value: 'hidden' },
];

const STATUS_META = {
  draft: { label: '草稿', tone: 'amber' as const },
  scheduled: { label: '待发排期', tone: 'sky' as const },
  published: { label: '已发布', tone: 'emerald' as const },
  hidden: { label: '已隐藏', tone: 'slate' as const },
};

const FIELD_CLS =
  'w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-colors placeholder-slate-400 dark:placeholder-slate-500';

const HotspotEditor: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { theme } = useTheme();
  const hotspotId = Number(id);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '热点编辑 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [detail, setDetail] = useState<HotTopicDetail | null>(null);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [analysisMd, setAnalysisMd] = useState('');
  const [status, setStatus] = useState<'draft' | 'published' | 'hidden' | 'scheduled'>('draft');
  const [tagsInput, setTagsInput] = useState('');
  const [heatScore, setHeatScore] = useState('0');
  const [primaryCategory, setPrimaryCategory] = useState('');
  const [showQualityDrawer, setShowQualityDrawer] = useState(false);
  const [lastPreHealMd, setLastPreHealMd] = useState<string | null>(null);

  const deferredAnalysisMd = useDeferredValue(analysisMd);
  const qualityGuard = useMemo(() => {
    const lintReport = lintTechDraft(deferredAnalysisMd);
    const referee = evaluateRefereeScorecard(deferredAnalysisMd, { lintReport });
    const healPreview = healHotspotMarkdown(deferredAnalysisMd);
    return { lintReport, referee, formatStats: healPreview.stats };
  }, [deferredAnalysisMd]);

  useEffect(() => {
    const fetchData = async () => {
      if (!hotspotId || Number.isNaN(hotspotId)) {
        showToast('热点 ID 无效', 'error');
        navigate('/admin/hotspots');
        return;
      }

      setLoading(true);
      try {
        const res = await getHotspotDetail(hotspotId);
        setDetail(res);
        setTitle(res.title || '');
        setSummary(res.summary || '');
        setAnalysisMd(res.analysis_md || '');
        setStatus(res.status || 'draft');
        setTagsInput((res.tags || []).join(', '));
        setHeatScore(String(res.heat_score ?? 0));
        setPrimaryCategory(res.primary_category || '');
      } catch (error) {
        console.error('加载热点详情失败:', error);
        showToast(errorText(error, '加载热点详情失败'), 'error');
        navigate('/admin/hotspots');
      } finally {
        setLoading(false);
      }
    };

    void fetchData();
  }, [hotspotId, navigate, showToast]);

  const handleAnalysisChange = useCallback((val?: string) => {
    setAnalysisMd(val || '');
  }, []);

  const handleSelfHealAnalysis = useCallback(() => {
    if (!analysisMd.trim()) {
      showToast('请先输入热点分析正文再执行排版自愈', 'info');
      return;
    }
    const result = healHotspotMarkdown(analysisMd);
    if (!result.changed || result.stats.totalFixes === 0) {
      showToast('当前热点正文排版、公式与表格已规范，无需自愈', 'info');
      return;
    }
    setLastPreHealMd(analysisMd);
    setAnalysisMd(result.healed);
    showToast(formatHotspotHealToast(result.stats), 'success');
  }, [analysisMd, showToast]);

  const handleUndoSelfHeal = useCallback(() => {
    if (lastPreHealMd === null) return;
    setAnalysisMd(lastPreHealMd);
    setLastPreHealMd(null);
    showToast('已撤销最近一次排版自愈', 'info');
  }, [lastPreHealMd, showToast]);

  const tags = useMemo(
    () =>
      tagsInput
        .split(/[，,]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    [tagsInput],
  );

  const sourceText = useMemo(() => {
    if (!detail) return '-';
    if (detail.source_domains?.length) return detail.source_domains.join(' · ');
    if (detail.source_types?.length) return detail.source_types.join(' / ');
    return detail.source_type || '-';
  }, [detail]);

  const getPayload = (nextStatus?: 'draft' | 'published' | 'hidden' | 'scheduled') => ({
    title: title.trim(),
    summary: summary.trim() || undefined,
    analysis_md: analysisMd,
    status: nextStatus || status,
    tags,
    heat_score: Math.round(Number(heatScore) || 0),
    primary_category: primaryCategory.trim() || undefined,
  });

  const syncDetail = (updated: HotTopicDetail) => {
    setDetail(updated);
    setStatus(updated.status);
    setTagsInput((updated.tags || []).join(', '));
    setSummary(updated.summary || '');
    setAnalysisMd(updated.analysis_md || '');
    setHeatScore(String(updated.heat_score ?? 0));
    setPrimaryCategory(updated.primary_category || '');
    setTitle(updated.title || '');
  };

  const handleSave = async (nextStatus?: 'draft' | 'published' | 'hidden' | 'scheduled') => {
    if (!title.trim()) {
      showToast('请填写热点标题', 'error');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateHotspot(hotspotId, getPayload(nextStatus));
      syncDetail(updated);
      showToast(
        nextStatus === 'published'
          ? '热点已保存并发布'
          : nextStatus === 'hidden'
            ? '热点已保存并隐藏'
            : '热点修改已保存',
        'success',
      );
    } catch (error) {
      showToast(errorText(error, '保存失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!title.trim()) {
      showToast('请先填写热点标题', 'error');
      return;
    }
    setPublishing(true);
    try {
      await updateHotspot(hotspotId, getPayload());
      const updated = await publishHotspot(hotspotId);
      syncDetail(updated);
      showToast('热点已发布并刷新静态缓存', 'success');
    } catch (error) {
      showToast(errorText(error, '发布失败'), 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleHide = async () => {
    setHiding(true);
    try {
      await updateHotspot(hotspotId, getPayload());
      const updated = await hideHotspot(hotspotId);
      syncDetail(updated);
      showToast('热点已隐藏', 'success');
    } catch (error) {
      showToast(errorText(error, '隐藏失败'), 'error');
    } finally {
      setHiding(false);
    }
  };

  const formatDate = (value?: string) => (value ? new Date(value).toLocaleString('zh-CN') : '-');
  const busy = saving || publishing || hiding;
  const statusInfo = STATUS_META[status] || STATUS_META.draft;
  const { lintReport, referee, formatStats } = qualityGuard;
  const unclosedMathAlertCount = Math.max(formatStats.unclosedMathFixed, referee.evidence.unclosedFormulas);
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

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="h-16 rounded-xl skeleton" />
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          <div className="lg:col-span-3 h-[640px] rounded-xl skeleton" />
          <div className="h-[640px] rounded-xl skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={`HOTSPOT #${detail?.id ?? hotspotId}`}
        title="编辑热点"
        badge={
          <div className="flex items-center gap-1.5">
            <AdminBadge tone={statusInfo.tone} dot>
              {statusInfo.label}
            </AdminBadge>
            {detail?.series_title && (
              <AdminBadge tone="indigo">
                <BookOpen className="w-3 h-3" />
                {detail.series_title}
                {detail.lesson_order ? ` · 第${detail.lesson_order}讲` : ''}
              </AdminBadge>
            )}
            {typeof detail?.review_score === 'number' && (
              <AdminBadge tone={detail.review_score >= 85 ? 'emerald' : 'amber'}>
                <Sparkles className="w-3 h-3" />
                评审 {detail.review_score} 分
              </AdminBadge>
            )}
          </div>
        }
        subtitle={`创建 ${formatDate(detail?.created_at)} · 更新 ${formatDate(detail?.updated_at)}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/hotspots')}>
              <ArrowLeft className="w-3.5 h-3.5" />
              返回列表
            </Button>
            {status === 'published' && detail?.id && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.open(`/hotspots/${detail.id}`, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                前台查看
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => handleSave()} disabled={busy}>
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中…' : '保存修改'}
            </Button>
            <Button size="sm" onClick={handlePublish} disabled={busy}>
              <Send className="w-3.5 h-3.5" />
              {publishing ? '发布中…' : '发布'}
            </Button>
            <Button variant="outline" size="sm" onClick={handleHide} disabled={busy}>
              <EyeOff className="w-3.5 h-3.5" />
              {hiding ? '隐藏中…' : '隐藏'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        <div className="lg:col-span-3 space-y-5">
          <AdminCard padding="md" className="space-y-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入热点标题…"
              className="w-full text-xl sm:text-2xl font-semibold tracking-tight bg-transparent border-none text-slate-900 dark:text-slate-50 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-0"
            />
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              {tags.length > 0 ? (
                tags.map((tag) => (
                  <AdminBadge key={tag} tone="slate" size="xs">
                    #{tag}
                  </AdminBadge>
                ))
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">暂无标签，可在右侧添加</span>
              )}
            </div>
          </AdminCard>

          <AdminCard padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                热点分析 Markdown
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                {analysisMd.length.toLocaleString()} 字符 · 实时预览
              </span>
            </div>

            {/* Wave 17: 0ms Real-Time Anti-Slop & NeurIPS 5-Dim Quality HUD + Self-Heal */}
            <div
              data-testid="editor-quality-hud"
              className="px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-2"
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
                  {formatStats.tableSeparatorFixed > 0 && (
                    <span
                      data-testid="hud-table-mismatch-alert"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30 tabular-nums"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      表格列错位 ({formatStats.tableSeparatorFixed})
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
                    onClick={handleSelfHealAnalysis}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-600 hover:bg-sky-700 text-white transition-colors"
                    title="跳过代码块，一键修复中英数空格、连续空行、未闭合 $$ 块级公式与 GFM 表格分隔行列数偏差"
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>排版与公式/表格自愈</span>
                    {formatStats.totalFixes > 0 && (
                      <span className="px-1 rounded bg-white/20 text-[10px] tabular-nums">
                        {formatStats.totalFixes}
                      </span>
                    )}
                  </button>
                  {lastPreHealMd !== null && (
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
                      可自愈排版：未闭合公式 <strong className="tabular-nums">{formatStats.unclosedMathFixed}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      表格列错位 <strong className="tabular-nums">{formatStats.tableSeparatorFixed}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      中英数空格 <strong className="tabular-nums">{formatStats.spacingFixed}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      连续空行 <strong className="tabular-nums">{formatStats.blankLinesFixed}</strong>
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

            <div data-color-mode={theme === 'dark' ? 'dark' : 'light'}>
              <MDEditor
                value={analysisMd}
                onChange={handleAnalysisChange}
                height={580}
                preview="live"
                previewOptions={{ remarkPlugins: [remarkGfm] }}
              />
            </div>
          </AdminCard>
        </div>

        <div className="space-y-5">
          <AdminCard padding="md" className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              基础属性
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-3">
                <div className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                  <Flame className="w-3 h-3 text-amber-500" />
                  热度分数
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {Math.round(Number(heatScore) || 0)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-3">
                <div className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                  <Globe className="w-3 h-3 text-sky-500" />
                  引用来源
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {detail?.source_count ?? 0}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                摘要
              </label>
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={4}
                placeholder="精炼概括核心技术进展与价值…"
                className={`${FIELD_CLS} resize-none`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                发布状态
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'draft' | 'published' | 'hidden' | 'scheduled')}
                className={FIELD_CLS}
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                主分类
              </label>
              <input
                type="text"
                list="hotspot-standard-categories"
                value={primaryCategory}
                onChange={(e) => setPrimaryCategory(e.target.value)}
                placeholder="如：AI模型 / AI基础设施"
                className={FIELD_CLS}
              />
              <datalist id="hotspot-standard-categories">
                {STANDARD_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                标签（逗号分隔）
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="Agent, 推理加速, VLA"
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                热度分数
              </label>
              <input
                type="number"
                value={heatScore}
                onChange={(e) => setHeatScore(e.target.value)}
                min={0}
                className={`${FIELD_CLS} tabular-nums`}
              />
            </div>
          </AdminCard>

          <AdminCard padding="md" className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              元信息
            </h3>
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  选题日期
                </dt>
                <dd className="text-slate-700 dark:text-slate-200 tabular-nums">
                  {detail?.topic_date || '-'}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500 shrink-0">Slug</dt>
                <dd className="text-slate-700 dark:text-slate-200 font-mono text-[11px] text-right break-all">
                  {detail?.slug || '-'}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500 shrink-0">来源</dt>
                <dd className="text-slate-700 dark:text-slate-200 text-right break-words">
                  {sourceText}
                </dd>
              </div>
              {detail?.topic_tag && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-400 dark:text-slate-500">归一主题</dt>
                  <dd>
                    <AdminBadge tone="sky" size="xs">
                      {detail.topic_tag}
                    </AdminBadge>
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500">关联文章</dt>
                <dd className="text-slate-700 dark:text-slate-200 tabular-nums">
                  {detail?.article_id ? `#${detail.article_id}` : '-'}
                </dd>
              </div>
            </dl>
          </AdminCard>
        </div>
      </div>
    </div>
  );
};

export default HotspotEditor;
