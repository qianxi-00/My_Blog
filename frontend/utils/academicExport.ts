/**
 * 学术出版级导出与 `/workspace` 第二大脑备忘桥接引擎
 *
 * 能力覆盖：
 * 1. LaTeX 特殊字符单趟安全转义（% & $ # _ { } ~ ^ \）
 * 2. /compare Overleaf `booktabs` 顶会三线对比表 + GFM 选型报告导出
 * 3. /papers 文献篮标准 RIS（Zotero / Mendeley / EndNote）+ LaTeX Related-Work `\cite{...}` 三线表
 * 4. 一键幂等钉入 `localStorage['devlog:workspace-memos:v1']`（复用 workspaceAggregator）
 */

import {
  DEFAULT_SITE_ORIGIN,
  normalizeCitationMeta,
  type CitationSourceLink,
} from './citations';
import {
  RADAR_AXES,
  exportMatrixToMarkdown,
  exportPresetToMarkdown,
  serializeCompareIdsParam,
  type CompareMatrixComparison,
  type CompareMatrixItem,
  type ComparePreset,
} from './comparePresets';
import {
  exportBasketBibtexWithKeys,
  type PaperBasketItem,
} from './paperBasket';
import { triggerTextFileDownload } from './srsScheduler';
import {
  addWorkspaceMemo,
  readWorkspaceMemos,
  type WorkspaceMemoItem,
} from './workspaceAggregator';

export type CompareExportInput =
  | { mode: 'preset'; preset: ComparePreset }
  | {
      mode: 'matrix';
      items: ReadonlyArray<CompareMatrixItem>;
      comparison?: CompareMatrixComparison;
    };

export interface WorkspacePinResult {
  status: 'added' | 'duplicate' | 'empty';
  dedupeKey: string;
  memo: WorkspaceMemoItem | null;
  memos: WorkspaceMemoItem[];
}

const LATEX_ESCAPE_MAP: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '%': '\\%',
  '&': '\\&',
  '$': '\\$',
  '#': '\\#',
  '_': '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

const LATEX_SPECIAL_RE = /[\\&%$#_{}~^]/g;

/**
 * 单趟安全转义所有 10 个 LaTeX 特殊字符（避免二次转义替换结果中的 `{}` 或 `\`）。
 */
export function escapeLatex(raw: unknown): string {
  const normalized = String(raw ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  return normalized.replace(LATEX_SPECIAL_RE, (ch) => LATEX_ESCAPE_MAP[ch] ?? ch);
}

function sanitizeLatexLabel(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'export';
}

function sanitizeRisLine(raw: unknown, maxLen = 600): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatYmdCompact(dateStr?: string): string {
  const ymd = (dateStr || new Date().toISOString().slice(0, 10))
    .replace(/[^0-9]/g, '')
    .slice(0, 8);
  return ymd || 'export';
}

function resolveCanonicalPaperUrl(paper: PaperBasketItem): string {
  const raw = (paper.url || `/hotspots/${paper.id}`).trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  const origin =
    typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? window.location.origin
      : DEFAULT_SITE_ORIGIN;
  return `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

function truncateText(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1))}…`;
}

// ============================================================================
// 1. /compare Overleaf LaTeX booktabs 三线表 & Markdown 选型报告
// ============================================================================

/**
 * 将 /compare 当前预设对决或自由 PK 矩阵编译为可直接粘贴进 Overleaf / NeurIPS / ICML 的 booktabs 三线表。
 */
export function buildCompareLatexBooktabs(input: CompareExportInput): string {
  if (input.mode === 'preset') {
    const { preset } = input;
    const contenders = preset.contenders;
    if (contenders.length === 0) return '';

    const colSpec = `l${contenders.map(() => 'p{3.6cm}').join('')}`;
    const headerRow = [
      '\\textbf{Dimension}',
      ...contenders.map((c) => `\\textbf{${escapeLatex(c.shortName || c.name)}}`),
    ].join(' & ');

    const bodyRows = preset.dimensions.map((dim) => {
      const cells = contenders.map((c) => {
        const text = escapeLatex(dim.values[c.id] || '—');
        return dim.winnerIds?.includes(c.id) ? `\\textbf{${text}}` : text;
      });
      return `    ${escapeLatex(dim.label)} & ${cells.join(' & ')} \\\\`;
    });

    const radarRows = RADAR_AXES.map((axis) => {
      const scores = contenders.map((c) => c.radar[axis.key] ?? 0);
      const best = Math.max(...scores);
      const cells = scores.map((score) =>
        contenders.length > 1 && score === best
          ? `\\textbf{${score}/100}`
          : `${score}/100`,
      );
      return `    ${escapeLatex(axis.label)} & ${cells.join(' & ')} \\\\`;
    });

    const caption = escapeLatex(
      `${preset.title}（${preset.tagline}）。${preset.verdict}`,
    );
    const label = `tab:compare-${sanitizeLatexLabel(preset.id)}`;

    return [
      '% Requires \\usepackage{booktabs}',
      '\\begin{table*}[t]',
      '  \\centering',
      `  \\caption{${caption}}`,
      `  \\label{${label}}`,
      '  \\small',
      `  \\begin{tabular}{${colSpec}}`,
      '    \\toprule',
      `    ${headerRow} \\\\`,
      '    \\midrule',
      ...bodyRows,
      '    \\midrule',
      ...radarRows,
      '    \\bottomrule',
      '  \\end{tabular}',
      '\\end{table*}',
    ].join('\n');
  }

  const items = input.items;
  if (items.length === 0) return '';

  const colSpec = `l${items.map(() => 'p{3.6cm}').join('')}`;
  const headerRow = [
    '\\textbf{Dimension}',
    ...items.map((it) => `\\textbf{${escapeLatex(truncateText(it.title, 40))}}`),
  ].join(' & ');

  const formatKind = (k: CompareMatrixItem['kind']) =>
    k === 'article' ? 'Original' : k === 'curriculum' ? 'Curriculum' : 'Hotspot';

  const rows: Array<[string, string[]]> = [
    [
      'Type / ID',
      items.map((it) => `${escapeLatex(formatKind(it.kind))} (${escapeLatex(it.uid)})`),
    ],
    [
      'Category',
      items.map((it) => escapeLatex(it.category || '—')),
    ],
    [
      'Key Takeaway',
      items.map((it) =>
        escapeLatex(truncateText(it.key_conclusions[0] || it.summary || '—', 90)),
      ),
    ],
    [
      'Math / Code / Tables',
      items.map(
        (it) =>
          `F:${it.signals.formula_count} / C:${it.signals.code_block_count} / T:${it.signals.table_count} / M:${it.signals.mermaid_count}`,
      ),
    ],
    [
      'Density / Score',
      items.map((it) => {
        const scorePart =
          it.metrics.review_score !== null && it.metrics.review_score !== undefined
            ? `, Review ${it.metrics.review_score}`
            : '';
        return escapeLatex(`${it.metrics.info_density_score}/100${scorePart}`);
      }),
    ],
    [
      'Primary Refs',
      items.map((it) =>
        escapeLatex(
          it.references.length > 0
            ? `${it.references.length} (${it.references
                .slice(0, 2)
                .map((r) => r.domain)
                .join(', ')})`
            : 'Internal',
        ),
      ),
    ],
  ];

  const shared = input.comparison?.shared_tags || [];
  const captionText =
    shared.length > 0
      ? `Side-by-side comparison of ${items.length} DevLog entries (shared tags: ${shared.slice(0, 4).join(', ')}).`
      : `Side-by-side comparison of ${items.length} DevLog technical entries.`;
  const label = `tab:compare-matrix-${sanitizeLatexLabel(
    serializeCompareIdsParam(items.map((it) => it.uid)),
  )}`;

  return [
    '% Requires \\usepackage{booktabs}',
    '\\begin{table*}[t]',
    '  \\centering',
    `  \\caption{${escapeLatex(captionText)}}`,
    `  \\label{${label}}`,
    '  \\small',
    `  \\begin{tabular}{${colSpec}}`,
    '    \\toprule',
    `    ${headerRow} \\\\`,
    '    \\midrule',
    ...rows.map(([dimLabel, vals]) => `    ${escapeLatex(dimLabel)} & ${vals.join(' & ')} \\\\`),
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table*}',
  ].join('\n');
}

/**
 * 生成带 GFM 对比表 + 选型结论摘要的完整 Markdown 报告。
 */
export function buildCompareMarkdownReport(input: CompareExportInput): string {
  if (input.mode === 'preset') {
    const base = exportPresetToMarkdown(input.preset);
    const contenderNotes = input.preset.contenders.map(
      (c) => `- **${c.name}**（${c.badge}）：优先用于 ${c.bestFor}；慎用：${c.avoidWhen}。`,
    );
    return [
      base,
      '',
      '## 选型结论摘要',
      '',
      input.preset.verdict,
      '',
      ...contenderNotes,
      '',
    ].join('\n');
  }

  const base = exportMatrixToMarkdown(input.items, input.comparison);
  if (!base) return '';

  const topDensity = [...input.items].sort(
    (a, b) => (b.metrics.info_density_score || 0) - (a.metrics.info_density_score || 0),
  )[0];
  const shared = input.comparison?.shared_tags || [];
  const summaryLines = [
    `- **对比规模**：共 ${input.items.length} 篇（${input.items.map((i) => i.uid).join(' vs ')}）。`,
    topDensity
      ? `- **最高信息密度**：《${topDensity.title}》（${topDensity.metrics.info_density_score}/100，${topDensity.metrics.char_count} 字）。`
      : null,
    shared.length > 0
      ? `- **共性交集**：${shared.join(' / ')}。`
      : '- **共性交集**：跨领域互补组合，无重合标签。',
  ].filter(Boolean) as string[];

  return [base, '', '## 选型结论摘要', '', ...summaryLines, ''].join('\n');
}

export function buildCompareReportFilename(input: CompareExportInput, dateStr?: string): string {
  const ymd = formatYmdCompact(dateStr);
  if (input.mode === 'preset') {
    return `devlog-compare-${sanitizeLatexLabel(input.preset.id)}-${ymd}.md`;
  }
  const slug = sanitizeLatexLabel(serializeCompareIdsParam(input.items.map((i) => i.uid)));
  return `devlog-compare-matrix-${slug}-${ymd}.md`;
}

export function downloadCompareMarkdownReport(
  input: CompareExportInput,
  filename?: string,
): boolean {
  const md = buildCompareMarkdownReport(input);
  if (!md) return false;
  triggerTextFileDownload(
    filename || buildCompareReportFilename(input),
    md,
    'text/markdown;charset=utf-8',
  );
  return true;
}

// ============================================================================
// 2. /papers 文献篮 Zotero/EndNote RIS 与 Overleaf LaTeX Related-Work 对比表
// ============================================================================

/**
 * 将文献篮导出为标准 RIS 格式（TY / TI / AU / PY / UR / ER），供 Zotero / Mendeley / EndNote 一键导入。
 */
export function buildPapersRisExport(
  items: ReadonlyArray<PaperBasketItem>,
  accessedAt?: string,
): string {
  if (items.length === 0) return '';

  const records = items.map((paper) => {
    const sourceLinks: CitationSourceLink[] = [
      ...(paper.sources || []),
      ...(paper.arxiv_url ? [{ source_url: paper.arxiv_url, source_name: 'arXiv' }] : []),
      ...(paper.github_url ? [{ source_url: paper.github_url, source_name: 'GitHub' }] : []),
    ];
    const meta = normalizeCitationMeta({
      title: paper.original_title || paper.title,
      type: paper.arxiv_id ? 'paper' : 'hotspot',
      id: paper.id,
      slug: paper.slug,
      url: paper.url || `/hotspots/${paper.id}`,
      publishedAt: paper.published_at || paper.topic_date || undefined,
      category: paper.category,
      arxivId: paper.arxiv_id || undefined,
      summary: paper.core_takeaway || paper.summary,
      sources: sourceLinks,
      accessedAt,
    });

    const lines: string[] = ['TY  - JOUR'];
    lines.push(`TI  - ${sanitizeRisLine(paper.original_title || paper.title, 300)}`);
    if (paper.original_title && paper.title && paper.original_title !== paper.title) {
      lines.push(`T2  - ${sanitizeRisLine(paper.title, 300)}`);
    }
    const authors = meta.authors.length > 0 ? meta.authors : ['QianXi'];
    for (const author of authors) {
      lines.push(`AU  - ${sanitizeRisLine(author, 120)}`);
    }
    lines.push(`PY  - ${sanitizeRisLine(meta.year, 8)}`);
    if (meta.publishedDate) {
      lines.push(`DA  - ${sanitizeRisLine(meta.publishedDate.replace(/-/g, '/'), 16)}`);
    }
    lines.push(`JO  - ${paper.arxiv_id ? 'arXiv' : sanitizeRisLine(meta.venue, 120)}`);
    if (meta.doi) {
      lines.push(`DO  - ${sanitizeRisLine(meta.doi, 120)}`);
    }
    if (paper.core_takeaway || paper.summary) {
      lines.push(`AB  - ${sanitizeRisLine(paper.core_takeaway || paper.summary, 600)}`);
    }
    for (const tag of paper.tags) {
      const cleanTag = sanitizeRisLine(tag, 60);
      if (cleanTag) lines.push(`KW  - ${cleanTag}`);
    }
    const url = paper.arxiv_url || resolveCanonicalPaperUrl(paper);
    lines.push(`UR  - ${sanitizeRisLine(url, 320)}`);
    if (paper.arxiv_id) {
      lines.push(`N1  - arXiv:${sanitizeRisLine(paper.arxiv_id, 48)}`);
    }
    if (paper.github_url) {
      lines.push(`N1  - GitHub: ${sanitizeRisLine(paper.github_url, 260)}`);
    }
    lines.push('ER  - ');
    return lines.join('\n');
  });

  return `${records.join('\n\n')}\n`;
}

export function buildPapersRisFilename(count: number, dateStr?: string): string {
  const safeCount = Math.max(1, Math.trunc(count));
  return `devlog-related-work-${safeCount}papers-${formatYmdCompact(dateStr)}.ris`;
}

export function downloadPapersRis(
  items: ReadonlyArray<PaperBasketItem>,
  filename?: string,
): boolean {
  if (items.length === 0) return false;
  const ris = buildPapersRisExport(items);
  if (!ris) return false;
  triggerTextFileDownload(
    filename || buildPapersRisFilename(items.length),
    ris,
    'application/x-research-info-systems;charset=utf-8',
  );
  return true;
}

/**
 * 将 /papers 文献篮中勾选的多篇论文生成 Overleaf `booktabs` Related-Work 对比表（含唯一 `\cite{...}` key）。
 */
export function buildPapersLatexTable(
  items: ReadonlyArray<PaperBasketItem>,
  options?: { caption?: string; label?: string; accessedAt?: string },
): string {
  if (items.length === 0) return '';

  const { keys } = exportBasketBibtexWithKeys(items, options?.accessedAt);
  const rows = items.map((paper, idx) => {
    const citeKey = keys[idx] || `paper_${paper.id}`;
    const displayTitle = escapeLatex(truncateText(paper.original_title || paper.title, 64));
    const arxivCell = paper.arxiv_id ? escapeLatex(paper.arxiv_id) : '—';
    const codeCell = paper.github_repo
      ? escapeLatex(truncateText(paper.github_repo, 24))
      : paper.github_url
        ? 'GitHub'
        : '—';
    const scoreCell =
      typeof paper.review_score === 'number' ? String(paper.review_score) : '—';
    const takeawayCell = escapeLatex(
      truncateText(paper.core_takeaway || paper.summary || '—', 72),
    );
    return `    \\cite{${citeKey}} & ${displayTitle} & ${arxivCell} & ${codeCell} & ${scoreCell} & ${takeawayCell} \\\\`;
  });

  const caption = escapeLatex(
    options?.caption ||
      `Comparison of ${items.length} selected related works curated from DevLog Paper Explorer.`,
  );
  const label = `tab:${sanitizeLatexLabel(options?.label || `related-work-${items.length}papers`)}`;

  return [
    '% Requires \\usepackage{booktabs}',
    `% Citation keys match exported .bib: ${keys.join(', ')}`,
    '\\begin{table*}[t]',
    '  \\centering',
    `  \\caption{${caption}}`,
    `  \\label{${label}}`,
    '  \\small',
    '  \\begin{tabular}{lp{3.4cm}llc p{4.4cm}}',
    '    \\toprule',
    '    \\textbf{Ref} & \\textbf{Title} & \\textbf{arXiv} & \\textbf{Code} & \\textbf{Score} & \\textbf{Key Takeaway} \\\\',
    '    \\midrule',
    ...rows,
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table*}',
  ].join('\n');
}

// ============================================================================
// 3. 一键幂等钉入 /workspace 第二大脑本地笔记仓（devlog:workspace-memos:v1）
// ============================================================================

function pinStructuredMemo(
  dedupeKey: string,
  content: string,
  tags: string[],
): WorkspacePinResult {
  const existingMemos = readWorkspaceMemos();
  const marker = `[ref:${dedupeKey}]`;
  const trimmed = content.trim();
  if (!trimmed) {
    return { status: 'empty', dedupeKey, memo: null, memos: existingMemos };
  }

  const found = existingMemos.find((m) => m.content.includes(marker));
  if (found) {
    return { status: 'duplicate', dedupeKey, memo: found, memos: existingMemos };
  }

  const finalContent = `${trimmed}\n\n${marker}`.slice(0, 4000);
  const { memos, created } = addWorkspaceMemo({
    content: finalContent,
    tags,
    pinned: false,
  });
  return { status: 'added', dedupeKey, memo: created, memos };
}

export function pinCompareToWorkspaceMemo(input: CompareExportInput): WorkspacePinResult {
  if (input.mode === 'preset') {
    const { preset } = input;
    const dedupeKey = `compare:preset:${preset.id}`;
    const contenderLine = preset.contenders.map((c) => c.shortName || c.name).join(' vs ');
    const content = [
      `## 架构对比备忘：${preset.title}`,
      `对阵路线：${contenderLine}`,
      `核心裁决：${preset.verdict}`,
      ...preset.contenders.map((c) => `- ${c.name}：适用「${c.bestFor}」；慎用「${c.avoidWhen}」`),
      `回看链接：/compare?preset=${preset.id}`,
    ].join('\n');
    return pinStructuredMemo(dedupeKey, content, ['架构对比', preset.category, 'Compare']);
  }

  if (input.items.length === 0) {
    return { status: 'empty', dedupeKey: '', memo: null, memos: readWorkspaceMemos() };
  }

  const sortedIds = [...input.items.map((it) => it.uid)].sort();
  const dedupeKey = `compare:matrix:${sortedIds.join(',')}`;
  const idsParam = serializeCompareIdsParam(input.items.map((it) => it.uid));
  const shared = input.comparison?.shared_tags || [];
  const content = [
    `## 自由 PK 对比备忘（${input.items.length} 篇）`,
    shared.length > 0 ? `共同标签：${shared.join(' / ')}` : '共同标签：跨领域互补',
    ...input.items.map(
      (it, idx) =>
        `${idx + 1}. ${it.title}（${it.uid} · 密度 ${it.metrics.info_density_score}/100）— ${truncateText(
          it.key_conclusions[0] || it.summary || '详见原文',
          90,
        )}`,
    ),
    `回看链接：/compare?ids=${idsParam}`,
  ].join('\n');
  return pinStructuredMemo(dedupeKey, content, ['架构对比', 'PK矩阵', ...shared.slice(0, 3)]);
}

export function pinPapersToWorkspaceMemo(
  items: ReadonlyArray<PaperBasketItem>,
): WorkspacePinResult {
  if (items.length === 0) {
    return { status: 'empty', dedupeKey: '', memo: null, memos: readWorkspaceMemos() };
  }

  const sortedIds = [...items.map((p) => p.id)].sort((a, b) => a - b);
  const dedupeKey = `papers:basket:${sortedIds.join(',')}`;
  const content = [
    `## 文献综述篮备忘（共 ${items.length} 篇）`,
    ...items.map((p, idx) => {
      const arxiv = p.arxiv_id ? ` [arXiv:${p.arxiv_id}]` : '';
      const score = typeof p.review_score === 'number' ? ` · ${p.review_score}分` : '';
      return `${idx + 1}. ${p.title}${arxiv}${score}\n   结论：${truncateText(
        p.core_takeaway || p.summary || '详见站内深度精读',
        110,
      )}`;
    }),
    `回看链接：/papers`,
  ].join('\n');
  return pinStructuredMemo(dedupeKey, content, ['文献综述', 'RelatedWork', 'PaperExplorer']);
}
