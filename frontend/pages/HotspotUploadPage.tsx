import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import MDEditor from '@uiw/react-md-editor';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Button } from '../components/Shared';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
} from '../components/admin/AdminPrimitives';
import { createHotspot, HotspotCreatePayload } from '../api/hotspots';
import { useToast } from '../components/Toast';
import { useTheme } from '../contexts/ThemeContext';
import { errorText } from '../utils/errors';
import { lintTechDraft, SlopLintReport } from '../utils/slopLinter';
import {
  evaluateRefereeScorecard,
  RefereeDecision,
  RefereeScorecard,
} from '../utils/refereeScorecard';
import { healHotspotMarkdown } from './HotspotEditor';

export const HOTSPOT_MIN_MERMAID = 2;
export const HOTSPOT_MIN_TABLES = 2;

export interface UploadHealStats {
  totalFixes: number;
  spacingFixed: number;
  blankLinesFixed: number;
  unclosedMathFixed: number;
  tableSeparatorFixed: number;
  fakeLinksRemoved: number;
}

export interface UploadGateReport {
  isEmpty: boolean;
  chineseChars: number;
  mermaidCount: number;
  tableCount: number;
  codeBlockCount: number;
  mermaidPass: boolean;
  tablePass: boolean;
  slopScore: number;
  slopGrade: SlopLintReport['grade'];
  refereeScore: number;
  refereeDecision: RefereeDecision;
  fakeLinksCount: number;
  unclosedMathFixed: number;
  tableSeparatorFixed: number;
  pendingFixes: number;
  passedRequiredGates: boolean;
  lintReport: SlopLintReport;
  referee: RefereeScorecard;
}

const FAKE_MD_LINK_RE =
  /\[([^\]]+)\]\(\s*(?:curriculum:\/\/[^\s)]*|https?:\/\/(?:www\.)?example\.(?:com|org|net)(?:\/[^\s)]*)?)\s*\)/gi;
const FAKE_BARE_URL_RE =
  /(?:curriculum:\/\/[^\s)>\]]+|https?:\/\/(?:www\.)?example\.(?:com|org|net)(?:\/[^\s)>\]]*)?)/gi;

function stripFakeLinksInLine(line: string): { line: string; removed: number } {
  if (!/(?:curriculum:\/\/|example\.(?:com|org|net))/i.test(line)) {
    return { line, removed: 0 };
  }
  let removed = 0;
  // Preserve inline code spans `...` verbatim
  const next = line
    .split(/(`[^`\n]+`)/g)
    .map((seg, idx) => {
      if (idx % 2 === 1 || !seg) return seg;
      let cleaned = seg.replace(FAKE_MD_LINK_RE, (_m, label: string) => {
        removed += 1;
        return label.trim();
      });
      cleaned = cleaned.replace(FAKE_BARE_URL_RE, () => {
        removed += 1;
        return '';
      });
      if (cleaned !== seg) {
        cleaned = cleaned.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([，。；：、！？,.])/g, '$1');
      }
      return cleaned;
    })
    .join('');
  return { line: next, removed };
}

/**
 * 跳过围栏代码块与行内代码，剥离残留的 curriculum:// 与 example.com 假链接
 */
export function stripFakeReferenceLinks(markdown: string): {
  cleaned: string;
  removedCount: number;
} {
  if (!markdown) return { cleaned: markdown || '', removedCount: 0 };
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  let fenceChar = '';
  let fenceLen = 0;
  let removedCount = 0;

  const out = lines.map((line) => {
    if (!fenceChar) {
      const openFence = line.match(/^\s*(`{3,}|~{3,})/);
      if (openFence) {
        fenceChar = openFence[1][0];
        fenceLen = openFence[1].length;
        return line;
      }
    } else {
      if (new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`).test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      return line;
    }
    const res = stripFakeLinksInLine(line);
    removedCount += res.removed;
    return res.line;
  });

  if (removedCount === 0) {
    return { cleaned: markdown, removedCount: 0 };
  }
  return { cleaned: out.join('\n'), removedCount };
}

/**
 * 入库前一键排版自愈：
 * 1. 跳过代码块剥离残留 curriculum:// 与 example.com 假链接
 * 2. 复用 HotspotEditor.healHotspotMarkdown 修复未闭合 $$、对齐 GFM 表格分隔行、规范中英数空格与冗余空行
 */
export function healHotspotUploadMarkdown(markdown: string): {
  healed: string;
  changed: boolean;
  stats: UploadHealStats;
} {
  const emptyStats: UploadHealStats = {
    totalFixes: 0,
    spacingFixed: 0,
    blankLinesFixed: 0,
    unclosedMathFixed: 0,
    tableSeparatorFixed: 0,
    fakeLinksRemoved: 0,
  };
  if (!markdown) return { healed: markdown || '', changed: false, stats: emptyStats };

  const linkRes = stripFakeReferenceLinks(markdown);
  const mdRes = healHotspotMarkdown(linkRes.cleaned);
  const stats: UploadHealStats = {
    totalFixes: mdRes.stats.totalFixes + linkRes.removedCount,
    spacingFixed: mdRes.stats.spacingFixed,
    blankLinesFixed: mdRes.stats.blankLinesFixed,
    unclosedMathFixed: mdRes.stats.unclosedMathFixed,
    tableSeparatorFixed: mdRes.stats.tableSeparatorFixed,
    fakeLinksRemoved: linkRes.removedCount,
  };
  const normalizedOrig = markdown.replace(/\r\n/g, '\n');
  const healed = stats.totalFixes > 0 ? mdRes.healed : markdown;
  return {
    healed,
    changed: stats.totalFixes > 0 && healed.replace(/\r\n/g, '\n') !== normalizedOrig,
    stats,
  };
}

/**
 * 0ms 计算热点入库准入门禁体检报告（只读复用 slopLinter 与 refereeScorecard）
 */
export function evaluateUploadGate(markdown: string): UploadGateReport {
  const lintReport = lintTechDraft(markdown);
  const referee = evaluateRefereeScorecard(markdown, { lintReport });
  const healPreview = healHotspotUploadMarkdown(markdown);
  const mermaidCount = lintReport.stats.mermaidCount;
  const tableCount = lintReport.stats.tableCount;
  const mermaidPass = mermaidCount >= HOTSPOT_MIN_MERMAID;
  const tablePass = tableCount >= HOTSPOT_MIN_TABLES;
  const fakeLinksCount = healPreview.stats.fakeLinksRemoved;
  const unclosedMathFixed = healPreview.stats.unclosedMathFixed;
  const tableSeparatorFixed = healPreview.stats.tableSeparatorFixed;

  return {
    isEmpty: lintReport.isEmpty,
    chineseChars: lintReport.stats.chineseChars,
    mermaidCount,
    tableCount,
    codeBlockCount: lintReport.stats.codeBlockCount,
    mermaidPass,
    tablePass,
    slopScore: lintReport.score,
    slopGrade: lintReport.grade,
    refereeScore: referee.overallScore,
    refereeDecision: referee.decision,
    fakeLinksCount,
    unclosedMathFixed,
    tableSeparatorFixed,
    pendingFixes: healPreview.stats.totalFixes,
    passedRequiredGates:
      !lintReport.isEmpty &&
      mermaidPass &&
      tablePass &&
      fakeLinksCount === 0 &&
      unclosedMathFixed === 0 &&
      tableSeparatorFixed === 0,
    lintReport,
    referee,
  };
}

function formatUploadHealToast(stats: UploadHealStats): string {
  const parts: string[] = [];
  if (stats.unclosedMathFixed > 0) parts.push(`公式闭合 ${stats.unclosedMathFixed} 处`);
  if (stats.tableSeparatorFixed > 0) parts.push(`表格对齐 ${stats.tableSeparatorFixed} 处`);
  if (stats.fakeLinksRemoved > 0) parts.push(`假链接清理 ${stats.fakeLinksRemoved} 处`);
  if (stats.spacingFixed > 0) parts.push(`中英数空格 ${stats.spacingFixed} 处`);
  if (stats.blankLinesFixed > 0) parts.push(`冗余空行 ${stats.blankLinesFixed} 处`);
  return `已自愈 ${stats.totalFixes} 处入库隐患（${parts.join(' · ')}），可随时撤销`;
}

const STANDARD_CATEGORIES = ['AI模型', 'AI基础设施', 'AI应用', 'AI安全', 'AI产品'];

const FIELD_CLS =
  'w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-colors placeholder-slate-400 dark:placeholder-slate-500';

const nowLocalInput = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const HotspotUploadPage: React.FC = () => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { theme } = useTheme();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '热点上传 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [summary, setSummary] = useState('');
  const [analysisMd, setAnalysisMd] = useState('');
  const [topicDate, setTopicDate] = useState(new Date().toISOString().slice(0, 10));
  const [primaryCategory, setPrimaryCategory] = useState('AI基础设施');
  const [heatScore, setHeatScore] = useState('90');
  const [status, setStatus] = useState<'draft' | 'published' | 'hidden'>('draft');
  const [autoPublish, setAutoPublish] = useState(false);
  const [publishedAt, setPublishedAt] = useState(nowLocalInput());
  const [upsertStrategy, setUpsertStrategy] = useState<'error' | 'update'>('error');
  const [tagsInput, setTagsInput] = useState('AI, 热点');
  const [lastPreHealMd, setLastPreHealMd] = useState<string | null>(null);
  const [showScorecardDrawer, setShowScorecardDrawer] = useState(false);
  const [sourcesJson, setSourcesJson] = useState(
    JSON.stringify(
      [
        {
          source_type: 'manual',
          source_name: 'manual',
          source_url: 'https://example.com',
          source_domain: 'example.com',
          original_title: '',
          content_snippet: '',
          quality_score: 90,
        },
      ],
      null,
      2,
    ),
  );
  const [keyPointsJson, setKeyPointsJson] = useState(
    JSON.stringify(
      {
        queue_slot: 'manual',
        generated_at: new Date().toISOString(),
        word_count_estimate: 0,
        has_image: false,
        has_table: false,
        publish_pending: true,
        pipeline_state: 'draft_ready',
      },
      null,
      2,
    ),
  );

  const deferredAnalysisMd = useDeferredValue(analysisMd);
  const gateReport = useMemo(
    () => evaluateUploadGate(deferredAnalysisMd),
    [deferredAnalysisMd],
  );

  const handleSelfHeal = useCallback(() => {
    if (!analysisMd.trim()) {
      showToast('请先输入或粘贴热点正文 Markdown 再执行自愈', 'info');
      return;
    }
    const result = healHotspotUploadMarkdown(analysisMd);
    if (!result.changed || result.stats.totalFixes === 0) {
      showToast('当前正文公式、表格与链接已规范，无需自愈', 'info');
      return;
    }
    setLastPreHealMd(analysisMd);
    setAnalysisMd(result.healed);
    showToast(formatUploadHealToast(result.stats), 'success');
  }, [analysisMd, showToast]);

  const handleUndoSelfHeal = useCallback(() => {
    if (lastPreHealMd === null) return;
    setAnalysisMd(lastPreHealMd);
    setLastPreHealMd(null);
    showToast('已撤销最近一次入库前自愈', 'info');
  }, [lastPreHealMd, showToast]);

  const tags = useMemo(
    () =>
      tagsInput
        .split(/[，,]/)
        .map((item) => item.trim())
        .filter(Boolean),
    [tagsInput],
  );

  const handleSubmit = async () => {
    if (!title.trim() || !slug.trim() || !analysisMd.trim()) {
      showToast('请至少填写标题、slug 和正文 Markdown', 'error');
      return;
    }

    let parsedSources: HotspotCreatePayload['sources'] = [];
    let parsedKeyPoints: Record<string, unknown> | undefined = undefined;

    try {
      parsedSources = JSON.parse(sourcesJson || '[]');
    } catch {
      showToast('来源 JSON 格式不合法，请检查语法', 'error');
      return;
    }

    try {
      parsedKeyPoints = keyPointsJson.trim() ? JSON.parse(keyPointsJson) : undefined;
    } catch {
      showToast('key_points_json 格式不合法，请检查语法', 'error');
      return;
    }

    const payload: HotspotCreatePayload = {
      topic_date: topicDate,
      title: title.trim(),
      slug: slug.trim(),
      summary: summary.trim() || undefined,
      analysis_md: analysisMd,
      key_points_json: parsedKeyPoints,
      heat_score: Math.round(Number(heatScore) || 0),
      primary_category: primaryCategory.trim() || undefined,
      tag_names: tags,
      sources: parsedSources,
      status,
      published_at: publishedAt ? new Date(publishedAt).toISOString() : undefined,
      auto_publish: autoPublish,
      upsert_strategy: upsertStrategy,
    };

    setSubmitting(true);
    try {
      const created = await createHotspot(payload);
      showToast(
        created.status === 'published' ? '热点已创建并发布' : '热点草稿已创建',
        'success',
      );
      navigate(`/admin/hotspots/${created.id}/edit`);
    } catch (error) {
      showToast(errorText(error, '创建热点失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="HOTSPOTS / IMPORT"
        title="上传热点文章"
        subtitle="直接创建热点草稿或正式发布；发布对象仅写入 hot_topics，不影响普通技术文章库。"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/hotspots')}>
              <ArrowLeft className="w-3.5 h-3.5" />
              返回热点管理
            </Button>
            <Button size="sm" onClick={handleSubmit} disabled={submitting}>
              <Upload className="w-3.5 h-3.5" />
              {submitting ? '提交中…' : '提交热点'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-5">
        <div className="xl:col-span-3 space-y-5">
          <AdminCard padding="md" className="space-y-3.5">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入热点标题（建议 ≤ 32 字）…"
              className="w-full text-xl sm:text-2xl font-semibold tracking-tight bg-transparent border-none text-slate-900 dark:text-slate-50 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-0"
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  唯一 Slug <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="如：bizgeneval-visual-generation-benchmark"
                  className={`${FIELD_CLS} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  标签预览
                </label>
                <div className="min-h-[38px] flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800">
                  {tags.length > 0 ? (
                    tags.map((tag) => (
                      <AdminBadge key={tag} tone="slate" size="xs">
                        #{tag}
                      </AdminBadge>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">暂无标签</span>
                  )}
                </div>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                热点摘要
              </label>
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={3}
                placeholder="精炼概述热点核心结论、技术指标或行业影响…"
                className={`${FIELD_CLS} resize-none`}
              />
            </div>
          </AdminCard>

          <div data-testid="upload-quality-gate-card">
          <AdminCard padding="md" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    gateReport.passedRequiredGates
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : gateReport.isEmpty
                        ? 'text-slate-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  入库准入门禁体检（0ms）
                </h2>
                <AdminBadge
                  tone={
                    gateReport.isEmpty
                      ? 'slate'
                      : gateReport.passedRequiredGates
                        ? 'emerald'
                        : 'amber'
                  }
                  size="xs"
                  dot
                >
                  {gateReport.isEmpty
                    ? '待输入正文'
                    : gateReport.passedRequiredGates
                      ? '准入达标'
                      : '待补强/修复'}
                </AdminBadge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="upload-self-heal-btn"
                  onClick={handleSelfHeal}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white transition-colors"
                  title="跳过代码块，修复未闭合 $$ 公式、对齐 GFM 表格分隔行列数，并剥离残留 curriculum:// 与 example.com 假链接"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>入库前排版与公式/表格自愈</span>
                  {gateReport.pendingFixes > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-white/20 text-[10px] tabular-nums">
                      {gateReport.pendingFixes}
                    </span>
                  )}
                </button>
                {lastPreHealMd !== null && (
                  <button
                    type="button"
                    data-testid="upload-undo-heal-btn"
                    onClick={handleUndoSelfHeal}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-amber-400 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    撤销
                  </button>
                )}
                <button
                  type="button"
                  data-testid="upload-scorecard-toggle"
                  onClick={() => setShowScorecardDrawer((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-sky-400 transition-colors"
                >
                  {showScorecardDrawer ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  五维审稿
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">中文字数</div>
                <div
                  data-testid="gate-chinese-chars"
                  className="mt-0.5 text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                >
                  {gateReport.chineseChars.toLocaleString()}
                </div>
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">建议 ≥ 4,800</div>
              </div>

              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Mermaid 图</span>
                  {gateReport.mermaidPass ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  )}
                </div>
                <div
                  data-testid="gate-mermaid-count"
                  className={`mt-0.5 text-base font-semibold tabular-nums ${
                    gateReport.mermaidPass
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {gateReport.mermaidCount} / {HOTSPOT_MIN_MERMAID}
                </div>
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">口径 ≥ 2 张</div>
              </div>

              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>GFM 表格</span>
                  {gateReport.tablePass ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  )}
                </div>
                <div
                  data-testid="gate-table-count"
                  className={`mt-0.5 text-base font-semibold tabular-nums ${
                    gateReport.tablePass
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {gateReport.tableCount} / {HOTSPOT_MIN_TABLES}
                </div>
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">口径 ≥ 2 张</div>
              </div>

              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">代码块</div>
                <div
                  data-testid="gate-codeblock-count"
                  className="mt-0.5 text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                >
                  {gateReport.codeBlockCount}
                </div>
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">非 Mermaid</div>
              </div>

              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">反 Slop 纯净分</div>
                <div
                  data-testid="gate-slop-score"
                  className={`mt-0.5 text-base font-semibold tabular-nums ${
                    gateReport.isEmpty
                      ? 'text-slate-400'
                      : gateReport.slopScore >= 76
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : gateReport.slopScore >= 62
                          ? 'text-sky-600 dark:text-sky-400'
                          : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {gateReport.isEmpty ? '—' : `${gateReport.slopScore} (${gateReport.slopGrade})`}
                </div>
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">满分 100</div>
              </div>

              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">NeurIPS 评级</div>
                <div
                  data-testid="gate-referee-score"
                  className="mt-0.5 text-base font-semibold tabular-nums text-indigo-600 dark:text-indigo-400"
                >
                  {gateReport.isEmpty ? '—' : `${gateReport.refereeScore}/10`}
                </div>
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500 truncate" title={gateReport.refereeDecision}>
                  {gateReport.isEmpty ? '待评估' : gateReport.refereeDecision}
                </div>
              </div>
            </div>

            {(gateReport.fakeLinksCount > 0 ||
              gateReport.unclosedMathFixed > 0 ||
              gateReport.tableSeparatorFixed > 0) && (
              <div
                data-testid="gate-issues-bar"
                className="flex flex-wrap items-center gap-1.5 text-[11px]"
              >
                {gateReport.unclosedMathFixed > 0 && (
                  <AdminBadge tone="rose" size="xs">
                    未闭合 $$ 公式 ({gateReport.unclosedMathFixed})
                  </AdminBadge>
                )}
                {gateReport.tableSeparatorFixed > 0 && (
                  <AdminBadge tone="rose" size="xs">
                    表格分隔行待对齐 ({gateReport.tableSeparatorFixed})
                  </AdminBadge>
                )}
                {gateReport.fakeLinksCount > 0 && (
                  <AdminBadge tone="amber" size="xs">
                    残留假链接 curriculum:// 或 example.com ({gateReport.fakeLinksCount})
                  </AdminBadge>
                )}
              </div>
            )}

            {showScorecardDrawer && (
              <div
                data-testid="upload-scorecard-drawer"
                className="pt-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2"
              >
                {gateReport.referee.dimensions.map((dim) => (
                  <div
                    key={dim.id}
                    className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                        {dim.shortLabel}
                      </span>
                      <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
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
                    <p className="text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
                      {dim.labelZh}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
          </div>

          <AdminCard padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                热点正文 Markdown <span className="text-rose-500">*</span>
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                {analysisMd.length.toLocaleString()} 字符 · 实时预览
              </span>
            </div>
            <div data-color-mode={theme === 'dark' ? 'dark' : 'light'}>
              <MDEditor
                value={analysisMd}
                onChange={(val) => setAnalysisMd(val || '')}
                height={560}
                preview="live"
                previewOptions={{ remarkPlugins: [remarkGfm] }}
              />
            </div>
          </AdminCard>
        </div>

        <div className="space-y-5">
          <AdminCard padding="md" className="space-y-3.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              发布参数
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                主题日期
              </label>
              <input
                type="date"
                value={topicDate}
                onChange={(e) => setTopicDate(e.target.value)}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                主分类
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {STANDARD_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setPrimaryCategory(cat)}
                    className={`px-2 py-0.5 rounded-md text-xs border transition-colors ${
                      primaryCategory === cat
                        ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-500/40 font-medium'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={primaryCategory}
                onChange={(e) => setPrimaryCategory(e.target.value)}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                标签（逗号分隔）
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="Agent, 推理加速, 开源"
                className={FIELD_CLS}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  热度
                </label>
                <input
                  type="number"
                  value={heatScore}
                  onChange={(e) => setHeatScore(e.target.value)}
                  min={0}
                  className={`${FIELD_CLS} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  初始状态
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'draft' | 'published' | 'hidden')}
                  className={FIELD_CLS}
                >
                  <option value="draft">草稿</option>
                  <option value="published">已发布</option>
                  <option value="hidden">已隐藏</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={autoPublish}
                onChange={(e) => setAutoPublish(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/30"
              />
              自动发布（提交后直接 published）
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                发布时间
              </label>
              <input
                type="datetime-local"
                value={publishedAt}
                onChange={(e) => setPublishedAt(e.target.value)}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                幂等策略
              </label>
              <select
                value={upsertStrategy}
                onChange={(e) => setUpsertStrategy(e.target.value as 'error' | 'update')}
                className={FIELD_CLS}
              >
                <option value="error">slug 冲突时报错</option>
                <option value="update">slug 冲突时更新</option>
              </select>
            </div>
          </AdminCard>

          <AdminCard padding="md" className="space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-200/80 dark:border-slate-800">
              来源 JSON
            </h3>
            <textarea
              value={sourcesJson}
              onChange={(e) => setSourcesJson(e.target.value)}
              rows={9}
              className={`${FIELD_CLS} font-mono text-[11px] leading-relaxed resize-none`}
            />
          </AdminCard>

          <AdminCard padding="md" className="space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-200/80 dark:border-slate-800">
              key_points_json
            </h3>
            <textarea
              value={keyPointsJson}
              onChange={(e) => setKeyPointsJson(e.target.value)}
              rows={8}
              className={`${FIELD_CLS} font-mono text-[11px] leading-relaxed resize-none`}
            />
          </AdminCard>
        </div>
      </div>
    </div>
  );
};

export default HotspotUploadPage;
