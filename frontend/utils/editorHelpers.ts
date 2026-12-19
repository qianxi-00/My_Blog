/**
 * Wave 6 创作者写作工作室 2.0 核心工具库（纯 TypeScript，零重型依赖）
 * - Excel / TSV / CSV 智能转对齐 GFM Markdown 表格
 * - 科研写作组件模板、选区快捷操作（Ctrl+B / Ctrl+K / Tab 缩进）与目录生成
 * - 实时写作质量遥测（中英文字数、阅读时长、公式/代码/图表/表格统计 + 反 Slop 含金量提醒）
 * - 本地防丢稿「时光机快照箱」（8 槽位 localStorage 持久 + 15s 增量快照 + 行级 Diff 预览）
 */
import { extractHeadingsFromMarkdown, MarkdownHeadingItem } from './headings';

export type EditorViewMode = 'edit' | 'split' | 'preview';

export type ResearchTemplateId =
  | 'latex'
  | 'mermaid'
  | 'compare-table'
  | 'callout-important'
  | 'callout-tip'
  | 'code-block';

export interface ResearchTemplate {
  id: ResearchTemplateId;
  label: string;
  shortLabel: string;
  description: string;
  snippet: string;
}

export interface TextSelectionResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface SlopHit {
  phrase: string;
  count: number;
  suggestion: string;
}

export interface WritingTelemetry {
  cjkChars: number;
  englishWords: number;
  totalWords: number;
  nonWhitespaceChars: number;
  readingMinutes: number;
  formulaCount: number;
  codeBlockCount: number;
  mermaidCount: number;
  tableCount: number;
  headingCount: number;
  imageCount: number;
  slopHits: SlopHit[];
  slopTotalCount: number;
  slopDensityPer1k: number;
  slopWarningLevel: 'clean' | 'mild' | 'high';
  densityScore: number;
  densityLabel: string;
}

export type DraftSnapshotReason = 'auto' | 'manual' | 'pre-restore';

export interface DraftSnapshot {
  id: string;
  savedAt: number;
  title: string;
  summary: string;
  content: string;
  category?: string;
  tags?: string[];
  wordCount: number;
  wordDelta: number;
  reason: DraftSnapshotReason;
}

export interface DraftSnapshotInput {
  title: string;
  summary: string;
  content: string;
  category?: string;
  tags?: string[];
  reason?: DraftSnapshotReason;
  now?: number;
}

export interface DiffLine {
  type: 'same' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  truncated: boolean;
}

export const MAX_DRAFT_SNAPSHOTS = 8;
export const DRAFT_SNAPSHOT_INTERVAL_MS = 15_000;
const DRAFT_STORAGE_PREFIX = 'devlog_draft_timemachine_v1:';

/* ============================================================================
 * 1. 科研写作快捷组件模板
 * ============================================================================ */

export const RESEARCH_TEMPLATES: ResearchTemplate[] = [
  {
    id: 'latex',
    label: 'LaTeX 公式块',
    shortLabel: '公式',
    description: '插入带对齐环境的块级数学推导公式',
    snippet: [
      '$$',
      '\\begin{aligned}',
      '\\mathcal{L}(\\theta) &= -\\mathbb{E}_{(x, y) \\sim \\mathcal{D}} \\left[ \\log p_\\theta(y \\mid x) \\right] + \\lambda \\|\\theta\\|_2^2 \\\\',
      '\\nabla_\\theta \\mathcal{L} &= \\frac{1}{N} \\sum_{i=1}^{N} \\left( \\hat{y}_i - y_i \\right) \\phi(x_i)',
      '\\end{aligned}',
      '$$',
    ].join('\n'),
  },
  {
    id: 'mermaid',
    label: 'Mermaid 架构图',
    shortLabel: '流程图',
    description: '插入标准 Mermaid 横向架构流程图',
    snippet: [
      '```mermaid',
      'flowchart LR',
      '  A["输入请求 / Query"] --> B["多路召回与检索"]',
      '  B --> C{"重排与置信门控"}',
      '  C -->|"高置信"| D["结构化生成输出"]',
      '  C -->|"需补全"| E["工具调用 / 外部验证"]',
      '  E --> B',
      '```',
    ].join('\n'),
  },
  {
    id: 'compare-table',
    label: '双列对比表格',
    shortLabel: '对比表',
    description: '插入对齐的实验方案与指标对比表格',
    snippet: [
      '| 评估维度 | 基线方案 (Baseline) | 本文方案 (Ours) | 增益 |',
      '| --- | ---: | ---: | ---: |',
      '| 准确率 (Acc) | 84.2% | **91.6%** | +7.4% |',
      '| P95 延迟 (ms) | 128.5 | **46.2** | -64.0% |',
      '| 显存占用 (GB) | 18.4 | **9.8** | -46.7% |',
    ].join('\n'),
  },
  {
    id: 'callout-important',
    label: '[!IMPORTANT] 提示框',
    shortLabel: '重要提示',
    description: '插入 GitHub 风格重要结论高亮块',
    snippet: [
      '> [!IMPORTANT]',
      '> **核心结论**：在此用 1–2 句话提炼本节最关键的量化发现或架构取舍边界。',
    ].join('\n'),
  },
  {
    id: 'callout-tip',
    label: '[!TIP] 实践建议框',
    shortLabel: '实践建议',
    description: '插入 GitHub 风格工程实践技巧提示块',
    snippet: [
      '> [!TIP]',
      '> **工程建议**：优先在最小可复现样本上验证瓶颈，再决定是否引入额外缓存或分布式调度。',
    ].join('\n'),
  },
  {
    id: 'code-block',
    label: '带语言代码块',
    shortLabel: '代码块',
    description: '插入带语法高亮语言标记的代码块',
    snippet: [
      '```python',
      'def evaluate_batch(scores: list[float], threshold: float = 0.85) -> dict[str, float]:',
      '    passed = [s for s in scores if s >= threshold]',
      '    return {"count": len(scores), "pass_rate": len(passed) / max(len(scores), 1)}',
      '```',
    ].join('\n'),
  },
];

/* ============================================================================
 * 2. Excel / TSV / CSV 智能转 GFM Markdown 表格
 * ============================================================================ */

const MARKDOWN_SYNTAX_LINE_RE = /^\s*(?:\|.*\|$|#{1,6}\s+|```|~~~|>\s+|[-*+]\s+\[)/;
const NUMERIC_CELL_RE =
  /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*(?:%|ms|s|ns|μs|us|kb|mb|gb|tb|x|×|倍|次|万|亿|tokens?|fps|hz|flops|gflops|tflops|m|b|k))?$/i;

export function isNumericCell(cell: string): boolean {
  const cleaned = cell.replace(/^\*\*|\*\*$/g, '').replace(/^`|`$/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === 'N/A') {
    return false;
  }
  return NUMERIC_CELL_RE.test(cleaned);
}

/**
 * 解析制表符 (TSV) 或逗号 (CSV) 分隔文本，支持 RFC 4180 双引号转义与内嵌逗号/换行。
 */
export function parseDelimitedRows(rawText: string, delimiter: '\t' | ','): string[][] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      continue;
    }

    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // 去掉首尾全空行（Excel 复制末尾通常带一个换行）
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

/**
 * 探测剪贴板或选中文本是否为结构化 TSV / CSV 表格数据。
 * - TSV（Excel / Google Sheets 默认复制格式）：至少 2 行且至少 2 列，命中率高且极少误判。
 * - CSV：要求至少 2 行、列数 ≥ 2 且每行列数稳定，避开普通中文/英文逗号段落和已有 Markdown。
 */
export function detectTabularData(rawText: string): 'tsv' | 'csv' | null {
  if (!rawText || !rawText.trim()) return null;
  const trimmed = rawText.trim();
  const lines = trimmed
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) return null;
  if (lines.some((line) => MARKDOWN_SYNTAX_LINE_RE.test(line))) return null;

  // 优先检测 TSV（Excel/Sheets 复制必带 \t）
  const tabLines = lines.filter((line) => line.includes('\t'));
  if (tabLines.length >= 2 && tabLines.length >= Math.ceil(lines.length * 0.7)) {
    const parsed = parseDelimitedRows(trimmed, '\t');
    const maxCols = parsed.reduce((m, r) => Math.max(m, r.length), 0);
    if (parsed.length >= 2 && maxCols >= 2) {
      return 'tsv';
    }
  }

  // 再检测 CSV（严格校验列数一致，避免把带逗号的散文误识别为表格）
  if (lines.every((line) => line.includes(','))) {
    const parsed = parseDelimitedRows(trimmed, ',');
    if (parsed.length >= 2) {
      const colCounts = parsed.map((r) => r.length);
      const firstCols = colCounts[0];
      const allConsistent = firstCols >= 2 && colCounts.every((c) => c === firstCols);
      const avgCellLen =
        parsed.flat().reduce((sum, c) => sum + c.trim().length, 0) /
        Math.max(parsed.flat().length, 1);
      if (allConsistent && avgCellLen <= 80) {
        return 'csv';
      }
    }
  }

  return null;
}

function escapeMarkdownCell(raw: string): string {
  return raw
    .trim()
    .replace(/\r\n|\r|\n/g, '<br>')
    .replace(/\|/g, '\\|');
}

function visualWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    // CJK 宽字符按 2 列估算，使等宽字体下表格更齐整
    width += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return width;
}

function padCell(text: string, targetWidth: number, alignRight: boolean): string {
  const pad = Math.max(0, targetWidth - visualWidth(text));
  return alignRight ? ' '.repeat(pad) + text : text + ' '.repeat(pad);
}

/**
 * 将 Excel / TSV / CSV 原始数据转换为列宽对齐的标准 GFM Markdown 表格。
 */
export function tabularToMarkdownTable(
  rawText: string,
  options?: { delimiter?: 'auto' | '\t' | ','; alignNumericRight?: boolean },
): string | null {
  if (!rawText || !rawText.trim()) return null;

  const alignNumericRight = options?.alignNumericRight ?? true;
  let delimiter: '\t' | ',' | null = null;

  if (options?.delimiter === '\t' || options?.delimiter === ',') {
    delimiter = options.delimiter;
  } else {
    const detected = detectTabularData(rawText);
    if (detected === 'tsv') delimiter = '\t';
    else if (detected === 'csv') delimiter = ',';
    else return null;
  }

  const parsed = parseDelimitedRows(rawText, delimiter);
  if (parsed.length < 2) return null;

  const colCount = parsed.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount < 2) return null;

  const normalizedRows = parsed.map((row) => {
    const cells = row.map(escapeMarkdownCell);
    while (cells.length < colCount) cells.push('');
    return cells;
  });

  const header = normalizedRows[0].map((cell, idx) => cell || `列 ${idx + 1}`);
  const body = normalizedRows.slice(1);

  // 自动检测数值列（全部非空数据行均为数值或带单位数值时右对齐）
  const numericCols = Array.from({ length: colCount }, (_, colIdx) => {
    if (!alignNumericRight) return false;
    const nonEmpty = body
      .map((r) => r[colIdx])
      .filter((c) => c.length > 0 && c !== '-' && c !== '—' && c.toUpperCase() !== 'N/A');
    return nonEmpty.length > 0 && nonEmpty.every((cell) => isNumericCell(cell));
  });

  const colWidths = Array.from({ length: colCount }, (_, colIdx) => {
    let maxW = Math.max(3, visualWidth(header[colIdx]));
    for (const r of body) {
      maxW = Math.max(maxW, visualWidth(r[colIdx]));
    }
    return Math.min(maxW, 48);
  });

  const formatRow = (cells: string[]) =>
    `| ${cells.map((c, idx) => padCell(c, colWidths[idx], numericCols[idx])).join(' | ')} |`;

  const separatorRow = `| ${colWidths
    .map((w, idx) => (numericCols[idx] ? `${'-'.repeat(Math.max(2, w - 1))}:` : '-'.repeat(Math.max(3, w))))
    .join(' | ')} |`;

  return [formatRow(header), separatorRow, ...body.map(formatRow)].join('\n');
}

/* ============================================================================
 * 3. 选区操作、快捷键编辑与大纲生成
 * ============================================================================ */

export function wrapSelection(
  value: string,
  start: number,
  end: number,
  before: string,
  after = before,
  placeholder = '',
): TextSelectionResult {
  const safeStart = Math.max(0, Math.min(start, value.length));
  const safeEnd = Math.max(safeStart, Math.min(end, value.length));
  const selected = value.slice(safeStart, safeEnd);

  // 如果选区外围已被相同标记包裹，再按一次快捷键则取消包裹（toggle）
  if (
    before.length > 0 &&
    after.length > 0 &&
    safeStart >= before.length &&
    value.slice(safeStart - before.length, safeStart) === before &&
    value.slice(safeEnd, safeEnd + after.length) === after
  ) {
    const nextValue =
      value.slice(0, safeStart - before.length) +
      selected +
      value.slice(safeEnd + after.length);
    return {
      value: nextValue,
      selectionStart: safeStart - before.length,
      selectionEnd: safeEnd - before.length,
    };
  }

  const inner = selected || placeholder;
  const inserted = `${before}${inner}${after}`;
  const nextValue = value.slice(0, safeStart) + inserted + value.slice(safeEnd);
  const nextStart = safeStart + before.length;
  const nextEnd = nextStart + inner.length;

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}

export function insertSnippetAtSelection(
  value: string,
  start: number,
  end: number,
  snippet: string,
  ensureBlockSpacing = true,
): TextSelectionResult {
  const safeStart = Math.max(0, Math.min(start, value.length));
  const safeEnd = Math.max(safeStart, Math.min(end, value.length));
  const beforeText = value.slice(0, safeStart);
  const afterText = value.slice(safeEnd);

  let prefix = '';
  let suffix = '';
  if (ensureBlockSpacing) {
    if (beforeText.length > 0) {
      if (!beforeText.endsWith('\n')) prefix = '\n\n';
      else if (!beforeText.endsWith('\n\n')) prefix = '\n';
    }
    if (afterText.length > 0) {
      if (!afterText.startsWith('\n')) suffix = '\n\n';
      else if (!afterText.startsWith('\n\n')) suffix = '\n';
    }
  }

  const inserted = `${prefix}${snippet}${suffix}`;
  const nextValue = beforeText + inserted + afterText;
  const caret = beforeText.length + prefix.length + snippet.length;
  return {
    value: nextValue,
    selectionStart: caret,
    selectionEnd: caret,
  };
}

export function applyTabIndent(
  value: string,
  start: number,
  end: number,
  shiftKey = false,
  indent = '  ',
): TextSelectionResult {
  const safeStart = Math.max(0, Math.min(start, value.length));
  const safeEnd = Math.max(safeStart, Math.min(end, value.length));

  // 单光标且非 Shift+Tab：直接在光标处插入缩进
  if (safeStart === safeEnd && !shiftKey) {
    const nextValue = value.slice(0, safeStart) + indent + value.slice(safeEnd);
    const caret = safeStart + indent.length;
    return { value: nextValue, selectionStart: caret, selectionEnd: caret };
  }

  // 多行选区或 Shift+Tab：按整行缩进/反缩进
  const lineStart = value.lastIndexOf('\n', safeStart - 1) + 1;
  const nextNewline = value.indexOf('\n', safeEnd);
  const lineEnd = nextNewline === -1 ? value.length : nextNewline;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');

  let firstLineDelta = 0;
  let totalDelta = 0;

  const updatedLines = lines.map((line, idx) => {
    if (!shiftKey) {
      if (idx === 0) firstLineDelta = indent.length;
      totalDelta += indent.length;
      return indent + line;
    }

    let removed = 0;
    if (line.startsWith(indent)) {
      removed = indent.length;
    } else if (line.startsWith('\t')) {
      removed = 1;
    } else if (line.startsWith(' ')) {
      removed = 1;
    }
    if (idx === 0) firstLineDelta = -removed;
    totalDelta -= removed;
    return line.slice(removed);
  });

  const nextValue = value.slice(0, lineStart) + updatedLines.join('\n') + value.slice(lineEnd);
  const nextStart = Math.max(lineStart, safeStart + firstLineDelta);
  const nextEnd = Math.max(nextStart, safeEnd + totalDelta);

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}

export function applyMarkdownShortcut(
  value: string,
  start: number,
  end: number,
  shortcut: 'bold' | 'italic' | 'link' | 'code' | 'heading',
): TextSelectionResult {
  const safeStart = Math.max(0, Math.min(start, value.length));
  const safeEnd = Math.max(safeStart, Math.min(end, value.length));
  const selected = value.slice(safeStart, safeEnd);

  switch (shortcut) {
    case 'bold':
      return wrapSelection(value, safeStart, safeEnd, '**', '**', '加粗文本');
    case 'italic':
      return wrapSelection(value, safeStart, safeEnd, '*', '*', '斜体文本');
    case 'code':
      return wrapSelection(value, safeStart, safeEnd, '`', '`', 'code');
    case 'heading': {
      const lineStart = value.lastIndexOf('\n', safeStart - 1) + 1;
      const prefix = '## ';
      const nextValue = value.slice(0, lineStart) + prefix + value.slice(lineStart);
      return {
        value: nextValue,
        selectionStart: safeStart + prefix.length,
        selectionEnd: safeEnd + prefix.length,
      };
    }
    case 'link': {
      // 如果选中的已经是 URL，则直接放到链接目标位置并选中链接文本
      const isUrl = /^https?:\/\/\S+$/i.test(selected.trim());
      if (isUrl) {
        const label = '链接描述';
        const url = selected.trim();
        const inserted = `[${label}](${url})`;
        const nextValue = value.slice(0, safeStart) + inserted + value.slice(safeEnd);
        return {
          value: nextValue,
          selectionStart: safeStart + 1,
          selectionEnd: safeStart + 1 + label.length,
        };
      }
      const label = selected || '链接文本';
      const urlPlaceholder = 'https://';
      const inserted = `[${label}](${urlPlaceholder})`;
      const nextValue = value.slice(0, safeStart) + inserted + value.slice(safeEnd);
      const urlStart = safeStart + label.length + 3;
      return {
        value: nextValue,
        selectionStart: urlStart,
        selectionEnd: urlStart + urlPlaceholder.length,
      };
    }
  }
}

/**
 * 复用 headings.ts 生成标准 Markdown 目录大纲。
 */
export function buildTocMarkdown(markdown: string, maxLevel = 4): string {
  const headings: MarkdownHeadingItem[] = extractHeadingsFromMarkdown(markdown).filter(
    (h) => h.level <= maxLevel,
  );
  if (headings.length === 0) return '';
  const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 6);
  const lines = headings.map((h) => {
    const indent = '  '.repeat(Math.max(0, h.level - minLevel));
    return `${indent}- [${h.text}](#${h.id})`;
  });
  return `## 目录\n\n${lines.join('\n')}`;
}

/* ============================================================================
 * 4. 实时写作质量遥测条（反 Slop 含金量仪表）
 * ============================================================================ */

export interface SlopPhraseRule {
  phrase: string;
  pattern: RegExp;
  suggestion: string;
}

export const SLOP_PHRASE_RULES: SlopPhraseRule[] = [
  { phrase: '综上所述', pattern: /综上所述/g, suggestion: '直接给出核心量化结论或取舍条件' },
  { phrase: '总而言之', pattern: /总而言之/g, suggestion: '用具体发现收束，删去过渡空话' },
  { phrase: '值得注意的是', pattern: /值得注意的是/g, suggestion: '直接陈述反直觉的数据或边界条件' },
  { phrase: '毫无疑问', pattern: /毫无疑问/g, suggestion: '用实验数据或引用替代绝对化断言' },
  { phrase: '显而易见', pattern: /显而易见/g, suggestion: '写清因果推导步骤，减少主观跳过' },
  { phrase: '众所周知', pattern: /众所周知/g, suggestion: '直接切入具体背景或省略常识铺垫' },
  { phrase: '不可否认', pattern: /不可否认/g, suggestion: '直面具体限制或权衡指标' },
  { phrase: '随着人工智能的快速发展', pattern: /随着(?:人工智能|AI|大模型|科技)的(?:快速|飞速|不断)发展/gi, suggestion: '开篇直击具体技术痛点或论文问题' },
  { phrase: '在当今数字化时代', pattern: /在当今(?:数字化|信息化|人工智能)?时代/g, suggestion: '删去宏大叙事，用真实场景开场' },
  { phrase: '扮演着至关重要的角色', pattern: /扮演着?至关重要的角色/g, suggestion: '明确说明它解决的具体瓶颈与量化影响' },
  { phrase: '是一把双刃剑', pattern: /是一把双刃剑/g, suggestion: '拆成具体的收益与代价两栏对比' },
  { phrase: '具有重要意义', pattern: /具有(?:十分)?重要的?(?:意义|价值)/g, suggestion: '改写为可验证的下游指标提升' },
  { phrase: '赋能', pattern: /深度赋能|全面赋能|强势赋能/g, suggestion: '换成具体动词（如加速、降低延迟、替代）' },
  { phrase: 'delve into', pattern: /\bdelve(?:s|d)?\s+into\b/gi, suggestion: 'replace with examine / analyze / benchmark' },
  { phrase: 'it is worth noting', pattern: /\bit\s+is\s+worth\s+noting\b/gi, suggestion: 'state the finding directly' },
  { phrase: 'game-changer', pattern: /\bgame[- ]changer\b/gi, suggestion: 'quantify the concrete speedup or gain' },
  { phrase: 'in conclusion', pattern: /\bin\s+conclusion\b/gi, suggestion: 'close with concrete takeaways or limits' },
];

export function analyzeWritingQuality(markdown: string): WritingTelemetry {
  const source = markdown || '';
  if (!source.trim()) {
    return {
      cjkChars: 0,
      englishWords: 0,
      totalWords: 0,
      nonWhitespaceChars: 0,
      readingMinutes: 0,
      formulaCount: 0,
      codeBlockCount: 0,
      mermaidCount: 0,
      tableCount: 0,
      headingCount: 0,
      imageCount: 0,
      slopHits: [],
      slopTotalCount: 0,
      slopDensityPer1k: 0,
      slopWarningLevel: 'clean',
      densityScore: 0,
      densityLabel: '待开始',
    };
  }

  // 1. 统计围栏代码块与 Mermaid 图表
  let codeBlockCount = 0;
  let mermaidCount = 0;
  const fencedRegex = /^[ \t]*(```|~~~)[ \t]*([\w-]*)[ \t]*\r?\n[\s\S]*?^[ \t]*\1[ \t]*$/gm;
  const withoutCodeBlocks = source.replace(fencedRegex, (_match, _fence, lang) => {
    if ((lang || '').toLowerCase() === 'mermaid') {
      mermaidCount += 1;
    } else {
      codeBlockCount += 1;
    }
    return '\n';
  });

  // 2. 统计公式（块级 $$...$$ 与行内 $...$，避开行内 code 和 $99 金额写法）
  const withoutInlineCode = withoutCodeBlocks.replace(/`[^`\n]+`/g, ' ');
  let formulaCount = 0;
  const withoutBlockMath = withoutInlineCode.replace(/\$\$[\s\S]+?\$\$/g, () => {
    formulaCount += 1;
    return ' ';
  });
  const inlineMathMatches = withoutBlockMath.match(
    /(?<!\\)\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|$))([^\n$]+?)(?<!\s)(?<!\\)\$/g,
  );
  if (inlineMathMatches) {
    formulaCount += inlineMathMatches.length;
  }

  // 3. 统计 GFM Markdown 表格（表头行 + 分隔行）
  const lines = withoutCodeBlocks.replace(/\r\n/g, '\n').split('\n');
  let tableCount = 0;
  for (let i = 0; i < lines.length - 1; i += 1) {
    const headerLine = lines[i].trim();
    const sepLine = lines[i + 1].trim();
    const isTableSep = /^\|?[\s:]*-{3,}[\s:]*(?:\|[\s:]*-{3,}[\s:]*)+\|?$/.test(sepLine);
    if (headerLine.includes('|') && isTableSep) {
      tableCount += 1;
      // 跳过连续表体行
      i += 1;
      while (i + 1 < lines.length && lines[i + 1].trim().includes('|')) {
        i += 1;
      }
    }
  }

  // 4. 标题与图片数
  const headingCount = extractHeadingsFromMarkdown(source).length;
  const imageCount = (withoutCodeBlocks.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;

  // 5. 中文字数 & 英文词数（剥离 URL 与多余 Markdown 标记）
  const proseForCounting = withoutCodeBlocks
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ');

  const cjkChars = (proseForCounting.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const englishWords = (proseForCounting.match(/[A-Za-z][A-Za-z0-9_'-]*/g) || []).length;
  const totalWords = cjkChars + englishWords;
  const nonWhitespaceChars = source.replace(/\s+/g, '').length;
  const readingMinutes =
    totalWords > 0 ? Math.max(1, Math.ceil(cjkChars / 350 + englishWords / 220)) : 0;

  // 6. 反 Slop 套话扫描（仅扫描正文，忽略代码块）
  const slopHits: SlopHit[] = [];
  let slopTotalCount = 0;
  for (const rule of SLOP_PHRASE_RULES) {
    rule.pattern.lastIndex = 0;
    const matches = withoutCodeBlocks.match(rule.pattern);
    if (matches && matches.length > 0) {
      slopHits.push({
        phrase: rule.phrase,
        count: matches.length,
        suggestion: rule.suggestion,
      });
      slopTotalCount += matches.length;
    }
  }
  slopHits.sort((a, b) => b.count - a.count);

  const slopDensityPer1k =
    totalWords > 0 ? Number(((slopTotalCount / Math.max(totalWords, 100)) * 1000).toFixed(1)) : 0;

  const slopWarningLevel: 'clean' | 'mild' | 'high' =
    slopTotalCount >= 4 || (slopTotalCount >= 2 && slopDensityPer1k >= 6)
      ? 'high'
      : slopTotalCount >= 2
        ? 'mild'
        : 'clean';

  // 7. 信息密度 / 含金量综合评分（鼓励有数据/结构/代码/公式，对高频套话温和扣分）
  let score = 45;
  if (totalWords >= 150) score += 10;
  if (totalWords >= 600) score += 8;
  if (headingCount >= 2) score += 8;
  if (codeBlockCount >= 1) score += 8;
  if (tableCount >= 1) score += 8;
  if (formulaCount >= 1) score += 7;
  if (mermaidCount >= 1 || imageCount >= 1) score += 6;
  score -= Math.min(35, slopTotalCount * 7);
  const densityScore = Math.max(0, Math.min(100, Math.round(score)));

  let densityLabel = '初稿构思';
  if (slopWarningLevel === 'high') {
    densityLabel = '建议精简套话';
  } else if (densityScore >= 82) {
    densityLabel = '高密度硬核';
  } else if (densityScore >= 65) {
    densityLabel = '结构扎实';
  } else if (totalWords >= 120) {
    densityLabel = '信息充实中';
  }

  return {
    cjkChars,
    englishWords,
    totalWords,
    nonWhitespaceChars,
    readingMinutes,
    formulaCount,
    codeBlockCount,
    mermaidCount,
    tableCount,
    headingCount,
    imageCount,
    slopHits,
    slopTotalCount,
    slopDensityPer1k,
    slopWarningLevel,
    densityScore,
    densityLabel,
  };
}

/* ============================================================================
 * 5. 本地防丢稿「时光机快照箱」（8 槽位 localStorage）
 * ============================================================================ */

export function getDraftStorageKey(
  scope: 'write' | 'admin',
  articleId?: string | number | null,
): string {
  const normalizedId =
    articleId !== undefined && articleId !== null && String(articleId).trim() !== ''
      ? String(articleId).trim()
      : 'new';
  return `${DRAFT_STORAGE_PREFIX}${scope}:${normalizedId}`;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadDraftSnapshots(storageKey: string): DraftSnapshot[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is DraftSnapshot =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.savedAt === 'number' &&
          typeof item.content === 'string',
      )
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_DRAFT_SNAPSHOTS);
  } catch {
    return [];
  }
}

function writeSnapshotsWithEviction(storage: Storage, storageKey: string, snapshots: DraftSnapshot[]): DraftSnapshot[] {
  let candidate = snapshots.slice(0, MAX_DRAFT_SNAPSHOTS);
  while (candidate.length > 0) {
    try {
      storage.setItem(storageKey, JSON.stringify(candidate));
      return candidate;
    } catch {
      // QuotaExceededError：丢弃最旧一条快照后重试，确保绝不抛错丢当前稿件
      candidate = candidate.slice(0, candidate.length - 1);
    }
  }
  return [];
}

export function saveDraftSnapshot(
  storageKey: string,
  input: DraftSnapshotInput,
): { saved: boolean; snapshots: DraftSnapshot[]; snapshot?: DraftSnapshot } {
  const existing = loadDraftSnapshots(storageKey);
  const title = input.title || '';
  const summary = input.summary || '';
  const content = input.content || '';
  const reason: DraftSnapshotReason = input.reason || 'auto';

  if (!title.trim() && !summary.trim() && !content.trim()) {
    return { saved: false, snapshots: existing };
  }

  const latest = existing[0];
  if (
    reason === 'auto' &&
    latest &&
    latest.title === title &&
    latest.summary === summary &&
    latest.content === content
  ) {
    return { saved: false, snapshots: existing };
  }

  const telemetry = analyzeWritingQuality(content);
  const wordCount = telemetry.totalWords;
  const wordDelta = latest ? wordCount - latest.wordCount : wordCount;
  const savedAt = input.now ?? Date.now();
  const snapshot: DraftSnapshot = {
    id: `snap_${savedAt}_${Math.random().toString(36).slice(2, 7)}`,
    savedAt,
    title,
    summary,
    content,
    category: input.category,
    tags: input.tags ? [...input.tags] : undefined,
    wordCount,
    wordDelta,
    reason,
  };

  const next = [snapshot, ...existing].slice(0, MAX_DRAFT_SNAPSHOTS);
  const storage = getSafeStorage();
  if (!storage) {
    return { saved: true, snapshots: next, snapshot };
  }

  const persisted = writeSnapshotsWithEviction(storage, storageKey, next);
  return {
    saved: persisted.some((s) => s.id === snapshot.id),
    snapshots: persisted,
    snapshot,
  };
}

export function deleteDraftSnapshot(storageKey: string, snapshotId: string): DraftSnapshot[] {
  const existing = loadDraftSnapshots(storageKey);
  const next = existing.filter((s) => s.id !== snapshotId);
  const storage = getSafeStorage();
  if (storage) {
    try {
      if (next.length === 0) storage.removeItem(storageKey);
      else storage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function clearDraftSnapshots(storageKey: string): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.removeItem(storageKey);
  } catch {
    // ignore storage errors
  }
}

export function formatSnapshotTime(ts: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const clock = `${hh}:${mm}:${ss}`;

  if (diffSec < 15) return `刚刚 (${clock})`;
  if (diffSec < 60) return `${diffSec} 秒前 (${clock})`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前 (${clock})`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前 (${clock})`;
  const mon = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${mon}-${day} ${hh}:${mm}`;
}

export function formatWordDelta(delta: number): string {
  if (delta === 0) return '±0 字';
  return delta > 0 ? `+${delta} 字` : `${delta} 字`;
}

/* ============================================================================
 * 6. 轻量级行级 Diff（用于时光机快照恢复前预览）
 * ============================================================================ */

/**
 * 对比当前编辑内容与目标历史快照的行级差异：
 * - `remove` 表示当前版本存在但恢复快照后会被移除的行
 * - `add` 表示历史快照存在、恢复后将找回的行
 */
export function computeLineDiff(
  currentText: string,
  targetText: string,
  maxLinesForLcs = 320,
): DiffResult {
  const oldLines = currentText === '' ? [] : currentText.replace(/\r\n/g, '\n').split('\n');
  const newLines = targetText === '' ? [] : targetText.replace(/\r\n/g, '\n').split('\n');

  if (oldLines.length === 0 && newLines.length === 0) {
    return { lines: [], addedCount: 0, removedCount: 0, unchangedCount: 0, truncated: false };
  }

  // 先剥离共同前后缀，大幅缩小 LCS 矩阵规模
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) {
    lines.push({ type: 'same', text: oldLines[i], oldLine: i + 1, newLine: i + 1 });
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);

  let truncated = false;
  if (oldMid.length <= maxLinesForLcs && newMid.length <= maxLinesForLcs) {
    const m = oldMid.length;
    const n = newMid.length;
    const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (oldMid[i] === newMid[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldMid[i] === newMid[j]) {
        lines.push({
          type: 'same',
          text: oldMid[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({ type: 'remove', text: oldMid[i], oldLine: prefix + i + 1 });
        i += 1;
      } else {
        lines.push({ type: 'add', text: newMid[j], newLine: prefix + j + 1 });
        j += 1;
      }
    }
    while (i < m) {
      lines.push({ type: 'remove', text: oldMid[i], oldLine: prefix + i + 1 });
      i += 1;
    }
    while (j < n) {
      lines.push({ type: 'add', text: newMid[j], newLine: prefix + j + 1 });
      j += 1;
    }
  } else {
    // 超大文档快速线性降级，防止浏览器主线程卡顿
    truncated = true;
    oldMid.forEach((text, idx) => {
      lines.push({ type: 'remove', text, oldLine: prefix + idx + 1 });
    });
    newMid.forEach((text, idx) => {
      lines.push({ type: 'add', text, newLine: prefix + idx + 1 });
    });
  }

  for (let i = 0; i < suffix; i += 1) {
    const oldIdx = oldLines.length - suffix + i;
    const newIdx = newLines.length - suffix + i;
    lines.push({
      type: 'same',
      text: oldLines[oldIdx],
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    });
  }

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  for (const line of lines) {
    if (line.type === 'add') addedCount += 1;
    else if (line.type === 'remove') removedCount += 1;
    else unchangedCount += 1;
  }

  return { lines, addedCount, removedCount, unchangedCount, truncated };
}
