import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Code2,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  GitBranch,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  Tag,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import api from '../../api/config';
import { extractApiError } from '../../api/adminOps';
import { useToast } from '../../components/Toast';
import { Skeleton } from '../../components/Skeleton';
import { sanitizeCsvCell } from '../../utils/aihotTools';

export type RadarDefectFilter =
  | 'all'
  | 'cliche_overuse'
  | 'fabricated_or_broken_ref'
  | 'no_code_block'
  | 'short_summary'
  | 'low_or_missing_score';

export type RadarContentTypeFilter = 'all' | 'hotspot' | 'article';

export type QuickDefectCapsule = 'all' | 'no_code' | 'no_visual' | 'cliche';

export interface RadarDefectTag {
  code: Exclude<RadarDefectFilter, 'all'> | string;
  label: string;
  detail: string;
}

export interface RadarAnomalyItem {
  id: number;
  content_type: 'hotspot' | 'article';
  title: string;
  slug?: string | null;
  url: string;
  category: string;
  review_score?: number | null;
  summary_len: number;
  code_block_count: number;
  mermaid_count?: number;
  table_count?: number;
  char_count?: number;
  cliche_counts: Record<string, number>;
  defects: RadarDefectTag[];
  defect_codes: string[];
  severity: number;
  has_pending_rework: boolean;
}

export interface StructuralCoverageSummary {
  sample_size: number;
  hotspot_sample_size: number;
  with_mermaid_count: number;
  with_mermaid_pct: number;
  with_table_count: number;
  with_table_pct: number;
  with_code_block_count: number;
  with_code_block_pct: number;
  excellent_90_plus_count: number;
  excellent_90_plus_pct: number;
  defect_breakdown?: {
    no_code_block: number;
    no_mermaid: number;
    cliche_overuse: number;
    short_body: number;
  };
}

export interface QualityRadarResponse {
  health_score: number;
  health_grade: 'A' | 'B' | 'C' | 'D' | string;
  scan_ms: number;
  totals: {
    total_items: number;
    hotspots: number;
    articles: number;
    anomalous_items: number;
    clean_items: number;
    active_rework_count: number;
  };
  score_bands: {
    excellent_90_plus: number;
    good_85_89: number;
    warning_75_84: number;
    low_under_75: number;
    unscored: number;
    scored_count: number;
    avg_score?: number | null;
  };
  coverage: {
    tag_coverage_pct: number;
    hotspot_tag_covered: number;
    hotspot_tag_pct: number;
    article_tag_covered: number;
    article_tag_pct: number;
    intro_30s_coverage_pct: number;
    hotspot_intro_covered: number;
    hotspot_intro_pct: number;
    article_intro_covered: number;
    article_intro_pct: number;
  };
  structural_coverage?: StructuralCoverageSummary | null;
  defect_counts: Record<string, number>;
  storage: {
    db_size_bytes: number;
    wal_size_bytes: number;
    shm_size_bytes?: number;
    db_size_mb: number;
    wal_size_mb: number;
    journal_mode?: string;
    sag2: {
      ready: boolean;
      total_documents: number;
      total_passages: number;
      vocab_size: number;
      doc_counts: Record<string, number>;
      db_size_bytes: number;
      db_size_mb: number;
      updated_at?: string | null;
      readonly_mode?: boolean;
    };
  };
  anomalies_total: number;
  anomalies: RadarAnomalyItem[];
}

interface EnqueuePolishResponse {
  job_id: number;
  hotspot_id?: number | null;
  priority: number;
  status: string;
  enqueued: boolean;
  deduped: boolean;
  already_queued: boolean;
  message?: string;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function clampPct(value?: number | null): number {
  if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function escapeMdCell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  return (
    String(value)
      .replace(/\r?\n+/g, ' ')
      .replace(/\|/g, '\\|')
      .trim() || '—'
  );
}

export const QUICK_DEFECT_CAPSULES: ReadonlyArray<{ key: QuickDefectCapsule; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'no_code', label: '缺代码' },
  { key: 'no_visual', label: '缺图表' },
  { key: 'cliche', label: '口头禅告警' },
];

export function matchesQuickDefectCapsule(
  item: RadarAnomalyItem,
  capsule: QuickDefectCapsule,
): boolean {
  if (capsule === 'all') return true;
  if (capsule === 'no_code') {
    return item.code_block_count === 0 || item.defect_codes.includes('no_code_block');
  }
  if (capsule === 'no_visual') {
    const hasMermaidMetric = typeof item.mermaid_count === 'number';
    const hasTableMetric = typeof item.table_count === 'number';
    if (hasMermaidMetric || hasTableMetric) {
      return (
        (hasMermaidMetric && item.mermaid_count === 0) ||
        (hasTableMetric && item.table_count === 0)
      );
    }
    return item.defect_codes.includes('no_mermaid') || item.defect_codes.includes('missing_media');
  }
  if (capsule === 'cliche') {
    return item.defect_codes.includes('cliche_overuse');
  }
  return true;
}

export function filterRadarAnomalies(
  items: ReadonlyArray<RadarAnomalyItem>,
  capsule: QuickDefectCapsule,
  keyword: string,
): RadarAnomalyItem[] {
  const q = keyword.trim().toLowerCase();
  return items.filter((item) => {
    if (!matchesQuickDefectCapsule(item, capsule)) return false;
    if (!q) return true;
    const defectText = item.defects.map((d) => `${d.label} ${d.detail}`).join(' ');
    const haystack = [
      item.title,
      item.category,
      item.slug || '',
      `#${item.id}`,
      String(item.id),
      item.content_type === 'hotspot' ? '热点' : '原创',
      defectText,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function buildQualityAuditCsv(
  data: QualityRadarResponse,
  items: ReadonlyArray<RadarAnomalyItem>,
): string {
  const headers = [
    'ID',
    '内容类型',
    '标题',
    '分类',
    '审稿分',
    '代码块数',
    'Mermaid数',
    '表格数',
    '摘要字数',
    '严重度',
    '命中病灶',
    '精修状态',
    '正文链接',
    '深度拆解',
  ];
  const lines: string[] = [headers.map(sanitizeCsvCell).join(',')];

  for (const item of items) {
    const defectSummary = item.defects.map((d) => `${d.label}(${d.detail})`).join('；');
    const deconstructPath =
      item.content_type === 'hotspot' ? `/deconstruct?hotspot_id=${item.id}` : '';
    const row = [
      item.id,
      item.content_type === 'hotspot' ? '热点' : '原创',
      item.title,
      item.category,
      item.review_score ?? '未评分',
      item.code_block_count,
      item.mermaid_count ?? '',
      item.table_count ?? '',
      item.summary_len,
      item.severity,
      defectSummary,
      item.has_pending_rework ? '已入高优队列' : '待处理',
      item.url,
      deconstructPath,
    ];
    lines.push(row.map(sanitizeCsvCell).join(','));
  }

  // Append telemetry summary comment row when empty so exported file is still informative
  if (items.length === 0) {
    lines.push(
      [
        'SUMMARY',
        '全站健康度',
        `健康分 ${data.health_score} (${data.health_grade})`,
        `总计 ${data.totals.total_items} 篇`,
        data.score_bands.avg_score ?? '—',
        data.structural_coverage?.with_code_block_count ?? '',
        data.structural_coverage?.with_mermaid_count ?? '',
        data.structural_coverage?.with_table_count ?? '',
        '',
        0,
        '当前筛选零异常',
        '洁净达标',
        '',
        '',
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildQualityAuditMarkdown(
  data: QualityRadarResponse,
  items: ReadonlyArray<RadarAnomalyItem>,
  generatedAt = new Date().toISOString(),
): string {
  const sc = data.structural_coverage;
  const lines: string[] = [
    '# DevLog 反 Slop 质量审计报告',
    '',
    `- 生成时间：${generatedAt}`,
    `- 综合健康分：**${data.health_score} / 100**（评级 **${data.health_grade}**）`,
    `- 扫描规模：共 **${data.totals.total_items}** 篇（热点 ${data.totals.hotspots} 篇 · 原创 ${data.totals.articles} 篇），洁净达标 ${data.totals.clean_items} 篇，异常待治理 ${data.totals.anomalous_items} 篇`,
    `- 热点审稿均分：${data.score_bands.avg_score ?? '—'}（≥90 分 ${data.score_bands.excellent_90_plus} 篇 · 85–89 分 ${data.score_bands.good_85_89} 篇 · 75–84 分 ${data.score_bands.warning_75_84} 篇 · <75 分 ${data.score_bands.low_under_75} 篇 · 未评 ${data.score_bands.unscored} 篇）`,
    '',
    '## 语料工程密度与图文结构覆盖率',
    '',
  ];

  if (sc) {
    lines.push(
      '| 指标维度 | 覆盖篇数 | 样本基数 | 覆盖率 |',
      '| :--- | ---: | ---: | ---: |',
      `| Mermaid 架构图 | ${sc.with_mermaid_count} | ${sc.sample_size} | ${sc.with_mermaid_pct.toFixed(1)}% |`,
      `| 非 Mermaid 工程代码块 | ${sc.with_code_block_count} | ${sc.sample_size} | ${sc.with_code_block_pct.toFixed(1)}% |`,
      `| 真实 GFM 对比表格 | ${sc.with_table_count} | ${sc.sample_size} | ${sc.with_table_pct.toFixed(1)}% |`,
      `| 90+ 殿堂级高分（热点） | ${sc.excellent_90_plus_count} | ${sc.hotspot_sample_size} | ${sc.excellent_90_plus_pct.toFixed(1)}% |`,
      '',
    );
    if (sc.defect_breakdown) {
      lines.push(
        `- 主要结构缺陷分布：缺代码 **${sc.defect_breakdown.no_code_block}** 篇 · 缺流程图 **${sc.defect_breakdown.no_mermaid}** 篇 · 八股套话高频 **${sc.defect_breakdown.cliche_overuse}** 篇 · 短文 **${sc.defect_breakdown.short_body}** 篇`,
        '',
      );
    }
  } else {
    lines.push('> 当前后端响应未包含 `structural_coverage` 遥测字段（旧版接口兼容模式）。', '');
  }

  lines.push(`## 候选待精修异常列表（当前导出 ${items.length} 篇）`, '');

  if (items.length === 0) {
    lines.push('当前筛选条件下零异常，全库内容洁净达标。', '');
  } else {
    lines.push(
      '| ID | 类型 | 标题 | 审稿分 | 严重度 | 命中病灶 | 深度拆解 / 编辑入口 |',
      '| :--- | :--- | :--- | ---: | ---: | :--- | :--- |',
    );
    for (const item of items) {
      const defectStr = item.defects.map((d) => `${d.label}: ${d.detail}`).join('; ');
      const actionLink =
        item.content_type === 'hotspot'
          ? `/deconstruct?hotspot_id=${item.id}`
          : `/admin/posts/${item.id}/edit`;
      lines.push(
        `| #${item.id} | ${item.content_type === 'hotspot' ? '热点' : '原创'} | ${escapeMdCell(item.title)} | ${item.review_score ?? '未评'} | ${item.severity} | ${escapeMdCell(defectStr)} | ${escapeMdCell(actionLink)} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

const DEFECT_FILTERS: Array<{ key: RadarDefectFilter; label: string }> = [
  { key: 'all', label: '全部异常' },
  { key: 'fabricated_or_broken_ref', label: '虚构/死链' },
  { key: 'cliche_overuse', label: '口头禅超标' },
  { key: 'no_code_block', label: '缺少代码块' },
  { key: 'short_summary', label: '摘要过短' },
  { key: 'low_or_missing_score', label: '低分/未评分' },
];

const DEFECT_BADGE_STYLE: Record<string, string> = {
  fabricated_or_broken_ref:
    'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-500/30',
  cliche_overuse:
    'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30',
  no_code_block:
    'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-500/30',
  short_summary:
    'bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-200/80 dark:border-orange-500/30',
  low_or_missing_score:
    'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700',
};

interface QualityRadarPanelProps {
  compact?: boolean;
  onDispatched?: () => void;
}

const QualityRadarPanel: React.FC<QualityRadarPanelProps> = ({ compact = false, onDispatched }) => {
  const { showToast } = useToast();

  const [data, setData] = useState<QualityRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [defectFilter, setDefectFilter] = useState<RadarDefectFilter>('all');
  const [contentFilter, setContentFilter] = useState<RadarContentTypeFilter>('all');
  const [quickCapsule, setQuickCapsule] = useState<QuickDefectCapsule>('all');
  const [keyword, setKeyword] = useState('');
  const [dispatchingIds, setDispatchingIds] = useState<Record<number, boolean>>({});
  const [queuedIds, setQueuedIds] = useState<Record<number, number>>({});

  const fetchRadar = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await api.get<QualityRadarResponse>('/admin/ops/quality-radar', {
          params: {
            defect_type: defectFilter,
            content_type: contentFilter,
            limit: compact ? 10 : 20,
          },
        });
        setData(res.data);
        setError(null);
      } catch (err) {
        const msg = extractApiError(err, '加载内容质量雷达失败');
        setError(msg);
        if (!silent) showToast(msg, 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [compact, contentFilter, defectFilter, showToast],
  );

  useEffect(() => {
    void fetchRadar(false);
  }, [fetchRadar]);

  const rawAnomalies = useMemo(() => data?.anomalies ?? [], [data]);

  const quickCapsuleCounts = useMemo<Record<QuickDefectCapsule, number>>(
    () => ({
      all: rawAnomalies.length,
      no_code: rawAnomalies.filter((item) => matchesQuickDefectCapsule(item, 'no_code')).length,
      no_visual: rawAnomalies.filter((item) => matchesQuickDefectCapsule(item, 'no_visual')).length,
      cliche: rawAnomalies.filter((item) => matchesQuickDefectCapsule(item, 'cliche')).length,
    }),
    [rawAnomalies],
  );

  const visibleAnomalies = useMemo(
    () => filterRadarAnomalies(rawAnomalies, quickCapsule, keyword),
    [rawAnomalies, quickCapsule, keyword],
  );

  const handleExportMarkdown = useCallback(() => {
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const md = buildQualityAuditMarkdown(data, visibleAnomalies);
    triggerTextDownload(`devlog-quality-audit-${stamp}.md`, md, 'text/markdown;charset=utf-8');
    showToast(`已导出反 Slop 质量审计报告 (.md)，含 ${visibleAnomalies.length} 条记录`, 'success');
  }, [data, showToast, visibleAnomalies]);

  const handleExportCsv = useCallback(() => {
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const csv = buildQualityAuditCsv(data, visibleAnomalies);
    triggerTextDownload(`devlog-quality-audit-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
    showToast(`已导出反 Slop 质量审计报告 (.csv)，已启用公式注入防护`, 'success');
  }, [data, showToast, visibleAnomalies]);

  const handleDispatchPolish = async (item: RadarAnomalyItem) => {
    if (item.content_type !== 'hotspot') return;
    setDispatchingIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const defectSummary = item.defects.map((d) => `${d.label}(${d.detail})`).join('；');
      const res = await api.post<EnqueuePolishResponse>(`/admin/ops/enqueue-polish/${item.id}`, {
        mode: 'admin_polish',
        instruction: `Anti-Slop v3 雷达定向精修。命中病灶：${defectSummary}`,
      });
      const out = res.data;
      setQueuedIds((prev) => ({ ...prev, [item.id]: out.job_id }));
      setData((prev) =>
        prev
          ? {
              ...prev,
              totals: {
                ...prev.totals,
                active_rework_count: out.enqueued
                  ? prev.totals.active_rework_count + 1
                  : prev.totals.active_rework_count,
              },
              anomalies: prev.anomalies.map((row) =>
                row.content_type === 'hotspot' && row.id === item.id
                  ? { ...row, has_pending_rework: true }
                  : row,
              ),
            }
          : prev,
      );
      showToast(
        out.message || (out.deduped ? '该热点已在高优精修队列中' : '已派发至高优 v3 精修队列 (P10)'),
        out.deduped ? 'info' : 'success',
      );
      onDispatched?.();
    } catch (err) {
      showToast(extractApiError(err, '派发 v3 精修失败'), 'error');
    } finally {
      setDispatchingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const score = data?.health_score ?? 0;
  const ringRadius = 38;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  const ringStroke =
    score >= 85 ? '#10b981' : score >= 70 ? '#0ea5e9' : score >= 55 ? '#f59e0b' : '#f43f5e';
  const scoreBadgeClass =
    score >= 85
      ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/30'
      : score >= 70
        ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30'
        : score >= 55
          ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30'
          : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-500/30';

  const bands = data?.score_bands;
  const totalHotspots = Math.max(data?.totals.hotspots ?? 0, 1);
  const structural = data?.structural_coverage ?? null;
  const fallback90PlusPct =
    data && data.totals.hotspots > 0
      ? Number(((data.score_bands.excellent_90_plus / data.totals.hotspots) * 100).toFixed(1))
      : 0;

  return (
    <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              全站内容质量与反 Slop 审计雷达
            </h3>
            {data && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 tabular-nums">
                {data.scan_ms.toFixed(1)} ms
              </span>
            )}
            {data && data.totals.active_rework_count > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25 tabular-nums">
                <Sparkles className="w-3 h-3" />
                精修队列 {data.totals.active_rework_count} 篇
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            实时巡检口头禅超标、虚构/死链标记、零代码块、图文覆盖率与低审稿分文章，支持一键派发高优（P10）v3 精修与报告导出
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="radar-export-md-btn"
            onClick={handleExportMarkdown}
            disabled={!data}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 transition-colors"
            title="导出反 Slop 质量审计报告 (.md)"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>📥 导出 .md</span>
          </button>
          <button
            type="button"
            data-testid="radar-export-csv-btn"
            onClick={handleExportCsv}
            disabled={!data}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-emerald-300 dark:hover:border-emerald-600 hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-50 transition-colors"
            title="导出反 Slop 质量审计报告 (.csv，已启用公式注入防护)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>📥 导出 .csv</span>
          </button>
          {compact && (
            <Link
              to="/admin/pipeline"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
            >
              流水线完整面板
              <ExternalLink className="w-3 h-3" />
            </Link>
          )}
          <button
            type="button"
            onClick={() => void fetchRadar(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            重新扫描
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="p-5 space-y-4" aria-busy="true" aria-label="质量雷达扫描中">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
          </div>
          <Skeleton className="h-44 rounded-xl" />
        </div>
      ) : error && !data ? (
        <div className="p-5">
          <div className="rounded-lg border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        </div>
      ) : data ? (
        <div className="p-4 sm:p-5 space-y-5">
          {/* 3-Column Executive Telemetry Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* 1. Health Score Ring + Score Bands */}
            <div className="lg:col-span-5 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 flex flex-col sm:flex-row items-center gap-4">
              <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
                <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
                  <circle
                    cx="48"
                    cy="48"
                    r={ringRadius}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    className="text-slate-200/90 dark:text-slate-800"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r={ringRadius}
                    fill="none"
                    stroke={ringStroke}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    className="transition-[stroke-dashoffset] duration-500"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums leading-none">
                    {score}
                  </span>
                  <span className="mt-0.5 text-[10px] font-medium text-slate-400">健康分</span>
                </div>
              </div>

              <div className="flex-1 min-w-0 w-full space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${scoreBadgeClass}`}
                  >
                    评级 {data.health_grade}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    扫描 {data.totals.total_items} 篇（达标 {data.totals.clean_items} · 异常{' '}
                    <span className="font-semibold text-rose-600 dark:text-rose-400">
                      {data.totals.anomalous_items}
                    </span>
                    ）
                  </span>
                </div>

                {/* Score Band Stacked Bar */}
                {bands && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>热点审稿分档</span>
                      <span>
                        均分 <strong className="text-slate-700 dark:text-slate-200">{bands.avg_score ?? '—'}</strong>
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${(bands.excellent_90_plus / totalHotspots) * 100}%` }}
                        title={`≥90 分：${bands.excellent_90_plus}`}
                      />
                      <div
                        className="h-full bg-sky-500"
                        style={{ width: `${(bands.good_85_89 / totalHotspots) * 100}%` }}
                        title={`85-89 分：${bands.good_85_89}`}
                      />
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${(bands.warning_75_84 / totalHotspots) * 100}%` }}
                        title={`75-84 分：${bands.warning_75_84}`}
                      />
                      <div
                        className="h-full bg-rose-500"
                        style={{ width: `${(bands.low_under_75 / totalHotspots) * 100}%` }}
                        title={`<75 分：${bands.low_under_75}`}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />≥90: {bands.excellent_90_plus}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />85-89: {bands.good_85_89}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />75-84: {bands.warning_75_84}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />&lt;75: {bands.low_under_75}
                      </span>
                      <span className="text-slate-400">未评: {bands.unscored}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 2. Metadata Coverage (Tags & 30s Intro) */}
            <div className="lg:col-span-3 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Tag className="w-3.5 h-3.5 text-sky-500" />
                元数据覆盖率
              </div>

              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                    <span className="text-slate-500 dark:text-slate-400">标签覆盖率</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {data.coverage.tag_coverage_pct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-500"
                      style={{ width: `${Math.min(100, data.coverage.tag_coverage_pct)}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    热点 {data.coverage.hotspot_tag_pct}% · 原创 {data.coverage.article_tag_pct}%
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                    <span className="text-slate-500 dark:text-slate-400">30s 导读覆盖率</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {data.coverage.intro_30s_coverage_pct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, data.coverage.intro_30s_coverage_pct)}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    热点要点 {data.coverage.hotspot_intro_pct}% · 原创导读 {data.coverage.article_intro_pct}%
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Storage & SAG2 Read-Only Corpus Telemetry */}
            <div className="lg:col-span-4 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 flex flex-col justify-between space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Database className="w-3.5 h-3.5 text-indigo-500" />
                  存储与 SAG2 语料水位
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                  {data.storage.journal_mode || 'wal'} · ?mode=ro
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2.5">
                  <div className="flex items-center gap-1 text-[10.5px] text-slate-400">
                    <HardDrive className="w-3 h-3" />
                    blog.db / -wal
                  </div>
                  <div className="mt-1 font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                    {formatBytes(data.storage.db_size_bytes)}
                  </div>
                  <div
                    className={`mt-0.5 text-[10.5px] tabular-nums ${
                      data.storage.wal_size_bytes > 32 * 1024 * 1024
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    WAL: {formatBytes(data.storage.wal_size_bytes)}
                  </div>
                </div>

                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-2.5">
                  <div className="flex items-center gap-1 text-[10.5px] text-slate-400">
                    <Layers className="w-3 h-3" />
                    SAG2 倒排语料
                  </div>
                  <div className="mt-1 font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                    {data.storage.sag2.total_documents.toLocaleString()} 文档
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums truncate">
                    {data.storage.sag2.vocab_size.toLocaleString()} 词 ·{' '}
                    {formatBytes(data.storage.sag2.db_size_bytes)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Structural Engineering Density & Visual Coverage Gauge Strip */}
          {structural ? (
            <div
              data-testid="structural-coverage-panel"
              className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <BarChart3 className="w-3.5 h-3.5 text-sky-500" />
                    📊 语料工程密度与图文覆盖率仪表条
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-mono bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 tabular-nums">
                    全库样本 {structural.sample_size} 篇
                  </span>
                </div>

                {structural.defect_breakdown && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] tabular-nums">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/25">
                      缺代码 {structural.defect_breakdown.no_code_block}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                      缺流程图 {structural.defect_breakdown.no_mermaid}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/25">
                      八股套话高频 {structural.defect_breakdown.cliche_overuse}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-500/25">
                      短文 {structural.defect_breakdown.short_body}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Mermaid Coverage */}
                <div
                  data-testid="coverage-bar-mermaid"
                  className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                      <GitBranch className="w-3.5 h-3.5 text-sky-500" />
                      Mermaid 覆盖率
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {structural.with_mermaid_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-500 transition-[width] duration-300"
                      style={{ width: `${clampPct(structural.with_mermaid_pct)}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {structural.with_mermaid_count} / {structural.sample_size} 篇含架构图
                  </div>
                </div>

                {/* Code Block Coverage */}
                <div
                  data-testid="coverage-bar-code"
                  className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                      <Code2 className="w-3.5 h-3.5 text-indigo-500" />
                      代码块覆盖率
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {structural.with_code_block_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-500 transition-[width] duration-300"
                      style={{ width: `${clampPct(structural.with_code_block_pct)}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {structural.with_code_block_count} / {structural.sample_size} 篇含工程代码
                  </div>
                </div>

                {/* GFM Table Coverage */}
                <div
                  data-testid="coverage-bar-table"
                  className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                      <Table2 className="w-3.5 h-3.5 text-teal-500" />
                      表格覆盖率
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {structural.with_table_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-teal-500 transition-[width] duration-300"
                      style={{ width: `${clampPct(structural.with_table_pct)}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {structural.with_table_count} / {structural.sample_size} 篇含 GFM 对比表
                  </div>
                </div>

                {/* 90+ Hall of Fame Rate */}
                <div
                  data-testid="coverage-bar-excellent"
                  className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                      <Trophy className="w-3.5 h-3.5 text-emerald-500" />
                      90+ 殿堂率
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {structural.excellent_90_plus_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                      style={{ width: `${clampPct(structural.excellent_90_plus_pct)}%` }}
                    />
                  </div>
                  <div className="text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {structural.excellent_90_plus_count} / {structural.hotspot_sample_size} 篇热点 ≥90 分
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              data-testid="structural-coverage-fallback"
              className="rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-dashed border-slate-200/80 dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400"
            >
              <span className="inline-flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-slate-400" />
                📊 语料图文覆盖率遥测兼容回退：当前响应未携带 `structural_coverage`（90+ 殿堂率参考值{' '}
                <strong className="text-slate-700 dark:text-slate-200 tabular-nums">
                  {fallback90PlusPct.toFixed(1)}%
                </strong>
                ）
              </span>
              <span className="text-[11px] text-slate-400">升级后端服务后自动点亮 4 维仪表条</span>
            </div>
          )}

          {/* Server-Side Defect & Content-Type Filter Strip */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-1 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5 pt-2 md:pt-0">
              {DEFECT_FILTERS.map((opt) => {
                const count =
                  opt.key === 'all'
                    ? data.totals.anomalous_items
                    : data.defect_counts[opt.key] ?? 0;
                const active = defectFilter === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setDefectFilter(opt.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border ${
                      active
                        ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/35'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200/75 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="text-[10.5px] opacity-80 tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/80 self-start md:self-auto shrink-0">
              {(
                [
                  { key: 'all', label: '全部' },
                  { key: 'hotspot', label: '热点' },
                  { key: 'article', label: '原创' },
                ] as Array<{ key: RadarContentTypeFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setContentFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    contentFilter === tab.key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* 0ms Client-Side Quick Defect Capsules + Keyword Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-slate-50/75 dark:bg-slate-950/40 border border-slate-200/75 dark:border-slate-800/80 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="0ms 缺陷类型快筛胶囊">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                0ms 快筛:
              </span>
              {QUICK_DEFECT_CAPSULES.map((opt) => {
                const active = quickCapsule === opt.key;
                const cnt = quickCapsuleCounts[opt.key];
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`quick-capsule-${opt.key}`}
                    onClick={() => setQuickCapsule(opt.key)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-600'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="text-[10px] opacity-80 tabular-nums">{cnt}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  data-testid="radar-keyword-input"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="关键词快筛标题 / 分类 / 病灶 / #ID…"
                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    aria-label="清除关键词"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
                显示 {visibleAnomalies.length} / {rawAnomalies.length}
              </span>
            </div>
          </div>

          {/* Top Anomalies List */}
          {rawAnomalies.length === 0 ? (
            <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-500/20 bg-emerald-50/40 dark:bg-emerald-500/5 py-8 px-4 text-center space-y-1.5">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto" />
              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                当前筛选维度零异常，全库内容洁净达标
              </div>
            </div>
          ) : visibleAnomalies.length === 0 ? (
            <div
              data-testid="radar-quick-empty"
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-7 px-4 text-center space-y-2"
            >
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                当前 0ms 快筛条件下无匹配异常文章
              </div>
              <button
                type="button"
                onClick={() => {
                  setQuickCapsule('all');
                  setKeyword('');
                }}
                className="inline-flex items-center gap-1 h-7 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-sky-600 dark:text-sky-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                重置 0ms 快筛条件
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
              {visibleAnomalies.map((item) => {
                const isDispatching = Boolean(dispatchingIds[item.id]);
                const isQueued =
                  item.content_type === 'hotspot' &&
                  (item.has_pending_rework || Boolean(queuedIds[item.id]));
                return (
                  <div
                    key={`${item.content_type}-${item.id}`}
                    data-testid={`radar-anomaly-row-${item.content_type}-${item.id}`}
                    className="p-3 sm:px-4 sm:py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                            item.content_type === 'hotspot'
                              ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30'
                              : 'bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-200/80 dark:border-purple-500/30'
                          }`}
                        >
                          {item.content_type === 'hotspot' ? `热点 #${item.id}` : `原创 #${item.id}`}
                        </span>
                        <Link
                          to={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 truncate no-underline hover:no-underline"
                          title={item.title}
                        >
                          {item.title}
                        </Link>
                        {item.review_score != null && (
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                              item.review_score >= 85
                                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {item.review_score} 分
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.defects.map((defect) => (
                          <span
                            key={`${defect.code}-${defect.label}`}
                            title={defect.detail}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-medium ${
                              DEFECT_BADGE_STYLE[defect.code] || DEFECT_BADGE_STYLE.low_or_missing_score
                            }`}
                          >
                            <span>{defect.label}</span>
                            {defect.code === 'cliche_overuse' || defect.code === 'fabricated_or_broken_ref' ? (
                              <span className="opacity-80 font-mono text-[10px]">· {defect.detail}</span>
                            ) : null}
                          </span>
                        ))}
                        {typeof item.mermaid_count === 'number' && item.mermaid_count === 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-medium bg-cyan-50 dark:bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-200/80 dark:border-cyan-500/30">
                            Mermaid 0
                          </span>
                        )}
                        {typeof item.table_count === 'number' && item.table_count === 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-medium bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-200/80 dark:border-teal-500/30">
                            表格 0
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-end md:self-center">
                      <Link
                        to={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                      >
                        预览
                        <ExternalLink className="w-3 h-3" />
                      </Link>

                      {item.content_type === 'hotspot' && (
                        <Link
                          to={`/deconstruct?hotspot_id=${item.id}`}
                          data-testid={`radar-deconstruct-${item.id}`}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-indigo-200/85 dark:border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-500/15 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 no-underline hover:no-underline transition-colors"
                          title="前往深度拆解工作台"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          深度拆解
                        </Link>
                      )}

                      {item.content_type === 'hotspot' ? (
                        isQueued ? (
                          <span className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            已入高优队列
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isDispatching}
                            onClick={() => void handleDispatchPolish(item)}
                            className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
                          >
                            {isDispatching ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Zap className="w-3.5 h-3.5" />
                            )}
                            {isDispatching ? '派发中…' : '⚡ 派发 v3 精修'}
                          </button>
                        )
                      ) : (
                        <Link
                          to={`/admin/posts/${item.id}/edit`}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium no-underline hover:no-underline hover:opacity-90 transition-opacity"
                        >
                          编辑修稿
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {data.anomalies_total > data.anomalies.length && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <Download className="w-3 h-3" />
                已按病灶严重度排序展示 Top {data.anomalies.length} / 共 {data.anomalies_total} 篇待治理文章
              </span>
              {compact && (
                <Link
                  to="/admin/pipeline"
                  className="text-sky-600 dark:text-sky-400 hover:underline no-underline"
                >
                  前往流水线查看 Top 20 →
                </Link>
              )}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};

export default QualityRadarPanel;
