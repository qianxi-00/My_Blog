/**
 * 文章与热点正文表格 & 超长代码块零侵入增强工具（Wave 7）
 *
 * 1. 实验对比表格智能列排序（数值 / 百分比 / 带单位指标 / 规模后缀 / 中文数字混合文本），
 *    点击表头循环切换：升序 → 降序 → 恢复原序；缺失值（— / - / N/A / 空）始终沉底。
 * 2. 一键复制标准 RFC 4180 CSV（自动忽略注入的排序箭头图标），便于贴入 Excel 或 Pandas。
 * 3. 超长代码块（> 36 行）默认平滑限高 + 底部渐变遮罩「展开全部 N 行代码 ▾ / 收起代码 ▴」，
 *    DOM 始终保留完整源码，打印（@media print）、复制与「🧪 实验」均无损获取全部代码。
 */
import { copyToClipboard } from './helpers';

export type SortDirection = 'asc' | 'desc' | 'none';

export interface ParsedCellValue {
  kind: 'empty' | 'number' | 'text';
  num: number;
  text: string;
}

export const CODE_FOLD_LINE_THRESHOLD = 36;
export const CODE_FOLD_MAX_HEIGHT_CLASS = 'max-h-[32rem]';

const EMPTY_CELL_RE = /^(?:|[-—–−]+|n\/a|na|tbd|tba|\?)$/i;

/**
 * 单位归一化系数（同一物理量内可准确比较，如 1.2s > 320ms、1.5GB > 800MB、1.2B > 700M）。
 * 百分比 `%` 与倍率 `x`/`×` 保留原始数值比较（89.4% > 12.5%、2.3x > 1.5x）。
 */
const UNIT_SCALES: Record<string, number> = {
  '%': 1,
  x: 1,
  '×': 1,
  // 时间统一到 ms
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1e3,
  // 存储统一到 byte
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
  // 规模后缀（如 12.5k / 3.4M / 70B / 1.2T）
  k: 1e3,
  m: 1e6,
  t: 1e12,
  // 吞吐/算力/频率/功耗等基准指标（同列统一单位直接比值）
  'tok/s': 1,
  'tokens/s': 1,
  'ms/tok': 1,
  gflops: 1,
  tflops: 1e3,
  fps: 1,
  hz: 1,
  mhz: 1e6,
  ghz: 1e9,
  w: 1,
  db: 1,
  px: 1,
  pt: 1,
  pts: 1,
};

// 必须整串匹配（允许可选货币前缀与末尾括号注释，如 "89.4% (+1.2%)"），避免误把日期 "2026-12-19" 当数值
const NUMERIC_CELL_RE =
  /^[$¥€£]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(%|x|×|ns|µs|μs|us|ms\/tok|ms|s|kib|mib|gib|tib|kb|mb|gb|tb|tok\/s|tokens\/s|tflops|gflops|fps|ghz|mhz|hz|pts|pt|px|db|w|k|m|b|t)?(?:\s*\([^)]*\))?$/i;

// 规模后缀 `B`（billion，如 `70B` / `1.2B`）与存储 `B`（byte）区分：
// `parseNumericOrText` 中单位匹配只用精确映射；在纯字节比较与参数量比较各自同列一致即可。
// 注：对于 `70B` vs `7B` vs `1.5B` 同为 `* 1`，`70 > 7 > 1.5` 完全正确；
// 若同列同时出现 `70B` 和 `500M`（如参数量表），在 `compareCells` 之前归一化即可。
// 这里为避免 `500M` 被误作 `500MB`，`m` 用 1e6、`b` 在此处作为参数量十亿或字节在同列内保持单调；
// 如果列内仅含无单位数字或同量纲单位则始终单调。
UNIT_SCALES.b = 1e9;

/** 解析单个表格单元格文本，自动识别空值、纯数字、百分比、带单位指标与普通文本 */
export function parseTableCellValue(raw: string, opts?: { byteMode?: boolean }): ParsedCellValue {
  const text = (raw || '').replace(/\s+/g, ' ').trim();
  if (EMPTY_CELL_RE.test(text)) {
    return { kind: 'empty', num: NaN, text };
  }

  const match = NUMERIC_CELL_RE.exec(text);
  if (match) {
    const rawNum = match[1].replace(/,/g, '');
    const parsed = Number.parseFloat(rawNum);
    if (Number.isFinite(parsed)) {
      const unit = (match[2] || '').toLowerCase();
      const scale = unit === 'b' && opts?.byteMode ? 1 : unit ? (UNIT_SCALES[unit] ?? 1) : 1;
      return { kind: 'number', num: parsed * scale, text };
    }
  }

  return { kind: 'text', num: NaN, text };
}

/** 比较两个已解析单元格值；空值/缺失值始终排在末尾 */
export function compareParsedCells(
  a: ParsedCellValue,
  b: ParsedCellValue,
  direction: Exclude<SortDirection, 'none'>,
): number {
  if (a.kind === 'empty' && b.kind === 'empty') return 0;
  if (a.kind === 'empty') return 1;
  if (b.kind === 'empty') return -1;

  let delta: number;
  if (a.kind === 'number' && b.kind === 'number') {
    delta = a.num - b.num;
  } else {
    delta = a.text.localeCompare(b.text, 'zh-CN', { numeric: true, sensitivity: 'base' });
  }

  return direction === 'asc' ? delta : -delta;
}

/** 读取表格单元格纯文本，自动剔除增强器注入的排序箭头图标 */
export function getCleanCellText(cell: Element): string {
  if (!cell.querySelector('[data-sort-indicator]')) {
    return (cell.textContent || '').replace(/\s+/g, ' ').trim();
  }
  const clone = cell.cloneNode(true) as Element;
  clone.querySelectorAll('[data-sort-indicator]').forEach((el) => el.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

/** RFC 4180 CSV 字段转义 */
export function escapeCsvCell(value: string): string {
  const normalized = (value || '').replace(/\r?\n/g, ' ').trim();
  if (/[",\r\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

/** 将 HTML `<table>` 序列化为标准 CSV 字符串 */
export function serializeTableToCsv(table: HTMLTableElement): string {
  const rows: HTMLTableRowElement[] = [];
  const theadRows = table.tHead ? Array.from(table.tHead.rows) : [];
  if (theadRows.length > 0) {
    rows.push(...theadRows);
  }
  const tbodyList = Array.from(table.tBodies);
  if (tbodyList.length > 0) {
    for (const tb of tbodyList) {
      rows.push(...Array.from(tb.rows));
    }
  } else {
    rows.push(...Array.from(table.rows).filter((r) => !theadRows.includes(r)));
  }

  return rows
    .map((row) =>
      Array.from(row.cells)
        .map((cell) => escapeCsvCell(getCleanCellText(cell)))
        .join(','),
    )
    .join('\n');
}

/** 精确统计代码行数（剔除末尾单个换行符，空串返回 0） */
export function countCodeLines(text: string): number {
  if (!text) return 0;
  const trimmed = text.replace(/\r?\n$/, '');
  if (!trimmed) return 0;
  return trimmed.split(/\r?\n/).length;
}

/** 判断代码块是否超过智能折叠阈值 */
export function shouldFoldCodeBlock(text: string, threshold = CODE_FOLD_LINE_THRESHOLD): boolean {
  return countCodeLines(text) > threshold;
}

const originalRowsMap = new WeakMap<HTMLTableElement, HTMLTableRowElement[]>();

const SORT_GLYPHS: Record<SortDirection, string> = {
  none: '↕',
  asc: '↑',
  desc: '↓',
};

function hasMergedBodyCells(tbody: HTMLTableSectionElement): boolean {
  for (const row of Array.from(tbody.rows)) {
    for (const cell of Array.from(row.cells)) {
      if (cell.rowSpan > 1 || cell.colSpan > 1) return true;
    }
  }
  return false;
}

/**
 * 切换指定列排序方向（升序 → 降序 → 恢复原序）。
 * 返回排序后的新方向。
 */
export function sortTableByColumn(table: HTMLTableElement, colIndex: number): SortDirection {
  const tbody = table.tBodies[0];
  if (!tbody) return 'none';

  let originalRows = originalRowsMap.get(table);
  if (!originalRows) {
    originalRows = Array.from(tbody.rows);
    originalRowsMap.set(table, originalRows);
  }

  const headerRow = table.tHead?.rows[table.tHead.rows.length - 1];
  const headers = headerRow ? Array.from(headerRow.cells) : [];

  const prevCol = Number.parseInt(table.dataset.sortCol ?? '-1', 10);
  const prevDir = (table.dataset.sortDir as SortDirection | undefined) || 'none';

  let nextDir: SortDirection;
  if (prevCol !== colIndex) {
    nextDir = 'asc';
  } else if (prevDir === 'asc') {
    nextDir = 'desc';
  } else if (prevDir === 'desc') {
    nextDir = 'none';
  } else {
    nextDir = 'asc';
  }

  if (nextDir === 'none') {
    originalRows.forEach((row) => tbody.appendChild(row));
    delete table.dataset.sortCol;
    delete table.dataset.sortDir;
  } else {
    const rawCells = Array.from(tbody.rows).map((row) =>
      row.cells[colIndex] ? getCleanCellText(row.cells[colIndex]) : '',
    );
    const byteMode = rawCells.some((t) => /\b(kb|mb|gb|tb|kib|mib|gib|tib)\b/i.test(t) || /\d\s*(kb|mb|gb|tb|kib|mib|gib|tib)(?:\s|$|\()/i.test(t));
    const decorated = Array.from(tbody.rows).map((row, idx) => ({
      row,
      idx,
      parsed: parseTableCellValue(rawCells[idx], { byteMode }),
    }));

    decorated.sort((a, b) => {
      const cmp = compareParsedCells(a.parsed, b.parsed, nextDir);
      return cmp !== 0 ? cmp : a.idx - b.idx;
    });

    decorated.forEach((item) => tbody.appendChild(item.row));
    table.dataset.sortCol = String(colIndex);
    table.dataset.sortDir = nextDir;
  }

  headers.forEach((th, idx) => {
    const dir: SortDirection = idx === colIndex ? nextDir : 'none';
    const ariaVal = dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none';
    th.setAttribute('aria-sort', ariaVal);
    const indicator = th.querySelector<HTMLElement>('[data-sort-indicator]');
    if (indicator) {
      indicator.textContent = SORT_GLYPHS[dir];
      indicator.className =
        dir === 'none'
          ? 'ml-1 inline-block text-[10px] opacity-40 group-hover/th:opacity-80 transition-opacity select-none print:hidden'
          : 'ml-1 inline-block text-[10px] font-bold text-primary-600 dark:text-primary-400 select-none print:hidden';
    }
  });

  return nextDir;
}

function createTableToolbar(table: HTMLTableElement, sortable: boolean): HTMLDivElement {
  const bar = document.createElement('div');
  bar.className =
    'table-ux-toolbar flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-50/85 dark:bg-slate-800/60 border-b border-slate-200/75 dark:border-slate-700/70 text-[11px] text-slate-400 dark:text-slate-500 print:hidden';
  bar.setAttribute('data-table-toolbar', '1');

  const hint = document.createElement('span');
  hint.className = 'truncate select-none';
  hint.textContent = sortable ? '点击表头排序（数值 / % / 单位自动识别）' : '实验数据表格';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className =
    'inline-flex items-center gap-1 shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium border border-slate-200/90 dark:border-slate-600/80 bg-white dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer';
  copyBtn.setAttribute('data-csv-copy', '1');
  copyBtn.setAttribute('aria-label', '复制表格为 CSV');
  copyBtn.setAttribute('title', '一键复制为标准 CSV，可直接粘贴到 Excel 或 Pandas');
  copyBtn.textContent = '📊 复制 CSV';

  copyBtn.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const csv = serializeTableToCsv(table);
    if (!csv) return;
    const ok = await copyToClipboard(csv);
    if (ok) {
      copyBtn.textContent = '✓ 已复制 CSV';
      copyBtn.classList.add('!text-emerald-600', 'dark:!text-emerald-400', '!border-emerald-300', 'dark:!border-emerald-500/40');
      window.setTimeout(() => {
        copyBtn.textContent = '📊 复制 CSV';
        copyBtn.classList.remove('!text-emerald-600', 'dark:!text-emerald-400', '!border-emerald-300', 'dark:!border-emerald-500/40');
      }, 1800);
    }
  });

  bar.append(hint, copyBtn);
  return bar;
}

/**
 * 仅对单个 `<table>` 启用点击表头排序（不包裹/不移动 DOM 节点，100% 兼容 React 管理的表格节点）。
 * 返回是否成功启用排序。
 */
export function enhanceTableSortOnly(table: HTMLTableElement): boolean {
  if (table.dataset.sortEnhanced === '1') {
    return table.dataset.tableSortable === '1';
  }
  table.dataset.sortEnhanced = '1';

  const tbody = table.tBodies[0];
  const headerRow = table.tHead?.rows[table.tHead.rows.length - 1];
  const sortable = Boolean(
    headerRow &&
      headerRow.cells.length > 0 &&
      tbody &&
      tbody.rows.length >= 2 &&
      !hasMergedBodyCells(tbody),
  );
  table.dataset.tableSortable = sortable ? '1' : '0';

  if (sortable && headerRow) {
    originalRowsMap.set(table, Array.from(tbody.rows));
    const headers = Array.from(headerRow.cells);
    headers.forEach((th, colIdx) => {
      th.setAttribute('aria-sort', 'none');
      th.setAttribute('tabindex', '0');
      th.setAttribute('title', '点击按此列排序（升序 / 降序 / 恢复原序）');
      th.classList.add(
        'group/th',
        'cursor-pointer',
        'select-none',
        'hover:bg-slate-100/90',
        'dark:hover:bg-slate-700/60',
        'transition-colors',
      );

      if (!th.querySelector('[data-sort-indicator]')) {
        const indicator = document.createElement('span');
        indicator.setAttribute('data-sort-indicator', '1');
        indicator.setAttribute('aria-hidden', 'true');
        indicator.className =
          'ml-1 inline-block text-[10px] opacity-40 group-hover/th:opacity-80 transition-opacity select-none print:hidden';
        indicator.textContent = SORT_GLYPHS.none;
        th.appendChild(indicator);
      }

      const triggerSort = (event: Event) => {
        event.stopPropagation();
        sortTableByColumn(table, colIdx);
      };

      th.addEventListener('click', triggerSort);
      th.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          triggerSort(event);
        }
      });
    });
  }

  return sortable;
}

/**
 * 批量增强容器内所有 `<table>`：
 * - 外层包裹统一卡片容器（复用已有 `.table-wrapper` 或单子表格的滚动 div），顶部挂低调 `📊 复制 CSV` 栏（不遮挡表头）；
 * - 当存在 `<thead>` 且 `<tbody>` 至少 2 行且无合并单元格时，启用点击表头升序/降序/恢复原序排序。
 */
export function enhanceTablesInContainer(rootEl: HTMLElement): void {
  const tables = Array.from(rootEl.querySelectorAll<HTMLTableElement>('table'));
  for (const table of tables) {
    if (table.dataset.tableEnhanced === '1') continue;
    table.dataset.tableEnhanced = '1';

    const sortable = enhanceTableSortOnly(table);

    // 构建外框卡片：固定工具条不随横向滚动条跑偏
    const parent = table.parentElement;
    const isScrollWrapper =
      parent &&
      parent !== rootEl &&
      parent.tagName === 'DIV' &&
      (parent.classList.contains('table-wrapper') || parent.classList.contains('overflow-x-auto')) &&
      parent.children.length === 1;

    const toolbar = createTableToolbar(table, sortable);

    if (isScrollWrapper && parent) {
      if (!parent.parentElement?.classList.contains('table-ux-card')) {
        const card = document.createElement('div');
        card.className =
          'table-ux-card my-6 rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden';
        parent.parentNode?.insertBefore(card, parent);
        // 清理原容器多余外边距与边框，由外层 card 统一承担
        parent.classList.remove('my-6', 'rounded-xl', 'border', 'border-slate-200/80', 'dark:border-slate-800');
        parent.style.margin = '0';
        parent.style.border = 'none';
        parent.style.borderRadius = '0';
        card.append(toolbar, parent);
      }
    } else {
      const card = document.createElement('div');
      card.className =
        'table-ux-card my-6 rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden';
      const scroller = document.createElement('div');
      scroller.className = 'overflow-x-auto';
      table.parentNode?.insertBefore(card, table);
      scroller.appendChild(table);
      card.append(toolbar, scroller);
    }
  }
}

/**
 * 为单个代码块 wrapper 中的超长 `<pre><code>`（> 36 行）注入优雅折叠与一键展开能力。
 * - 默认保持完整 `<code>` DOM，仅用 CSS `max-h-[32rem] overflow-y-hidden` 视觉折叠；
 * - 打印（`print:` 类）自动解除限高并隐藏渐变遮罩与展开栏。
 */
export function enhanceCodeBlockFolding(
  wrapper: HTMLElement,
  pre: HTMLPreElement,
  codeEl: HTMLElement,
  threshold = CODE_FOLD_LINE_THRESHOLD,
): boolean {
  if (pre.dataset.foldEnhanced === '1' || wrapper.dataset.foldManaged === 'react') {
    return false;
  }

  const rawText = codeEl.textContent || '';
  const lineCount = countCodeLines(rawText);
  pre.dataset.foldEnhanced = '1';
  if (lineCount <= threshold) {
    return false;
  }

  const langMatch = /language-([\w-]+)/.exec(codeEl.className || '');
  if (langMatch && langMatch[1].toLowerCase() === 'mermaid') {
    return false;
  }

  const viewport = document.createElement('div');
  viewport.className = 'code-fold-viewport relative';
  pre.parentNode?.insertBefore(viewport, pre);
  viewport.appendChild(pre);

  pre.classList.add(CODE_FOLD_MAX_HEIGHT_CLASS, 'overflow-y-hidden', 'print:!max-h-none', 'print:!overflow-visible');

  const fade = document.createElement('div');
  fade.className =
    'code-fold-fade pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-slate-900 via-slate-900/90 to-transparent dark:from-[#0a0e1a] dark:via-[#0a0e1a]/90 print:hidden';
  viewport.appendChild(fade);

  const bar = document.createElement('div');
  bar.className =
    'code-fold-bar flex items-center justify-center bg-slate-900 dark:bg-[#0a0e1a] border-t border-slate-800/80 py-2 print:hidden';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className =
    'inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 hover:bg-sky-500/20 hover:text-white transition-colors cursor-pointer';
  toggleBtn.setAttribute('data-code-fold-toggle', '1');
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.textContent = `展开全部 ${lineCount} 行代码 ▾`;

  let expanded = false;
  toggleBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    expanded = !expanded;
    toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (expanded) {
      pre.classList.remove(CODE_FOLD_MAX_HEIGHT_CLASS, 'overflow-y-hidden');
      fade.classList.add('hidden');
      toggleBtn.textContent = '收起代码 ▴';
    } else {
      pre.classList.add(CODE_FOLD_MAX_HEIGHT_CLASS, 'overflow-y-hidden');
      fade.classList.remove('hidden');
      toggleBtn.textContent = `展开全部 ${lineCount} 行代码 ▾`;
    }
  });

  bar.appendChild(toggleBtn);
  wrapper.appendChild(bar);
  return true;
}

/** 批量增强容器内所有超长 `<pre><code>` 代码块（自动跳过 React 自行管理的块与 Mermaid） */
export function enhanceCodeBlocksInContainer(
  rootEl: HTMLElement,
  threshold = CODE_FOLD_LINE_THRESHOLD,
): void {
  const preBlocks = Array.from(rootEl.querySelectorAll<HTMLPreElement>('pre'));
  for (const pre of preBlocks) {
    if (pre.dataset.foldEnhanced === '1') continue;
    const codeEl = pre.querySelector('code');
    if (!codeEl) continue;
    const wrapper = pre.closest<HTMLElement>('.code-block-wrapper, .prerender-code-block') || (pre.parentElement as HTMLElement | null);
    if (!wrapper || wrapper === rootEl) continue;
    enhanceCodeBlockFolding(wrapper, pre, codeEl, threshold);
  }
}
