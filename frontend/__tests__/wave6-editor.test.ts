import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DRAFT_SNAPSHOT_INTERVAL_MS,
  MAX_DRAFT_SNAPSHOTS,
  RESEARCH_TEMPLATES,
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
  isNumericCell,
  loadDraftSnapshots,
  parseDelimitedRows,
  saveDraftSnapshot,
  tabularToMarkdownTable,
  wrapSelection,
} from '../utils/editorHelpers';

describe('Wave 6 Excel / TSV / CSV -> GFM Markdown Table', () => {
  it('detects Excel TSV and structured CSV while rejecting prose and existing Markdown', () => {
    const tsv = 'Model\tLatency(ms)\tAccuracy\nBaseline\t128.4\t84.2%\nOurs\t46.2\t91.6%';
    expect(detectTabularData(tsv)).toBe('tsv');

    const csv = 'Model,Params,MMLU\nQwen-7B,7B,78.4%\nDeepSeek-V4,671B,92.1%';
    expect(detectTabularData(csv)).toBe('csv');

    // Plain prose with commas must NOT be misidentified as CSV
    expect(detectTabularData('First line, with a comma.\nSecond line without enough columns')).toBeNull();
    // Already a Markdown table
    expect(detectTabularData('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBeNull();
    // Single line
    expect(detectTabularData('Only\tone\trow')).toBeNull();
  });

  it('parses RFC 4180 quoted CSV fields with embedded commas and escaped quotes', () => {
    const csv = [
      'Model,Notes,Score',
      '"Alpha, v1","Fast ""zero-copy"" path",95.2%',
      'Beta,Standard baseline,88.0%',
    ].join('\r\n');

    const rows = parseDelimitedRows(csv, ',');
    expect(rows).toEqual([
      ['Model', 'Notes', 'Score'],
      ['Alpha, v1', 'Fast "zero-copy" path', '95.2%'],
      ['Beta', 'Standard baseline', '88.0%'],
    ]);
  });

  it('converts TSV to aligned GFM table with numeric right-alignment and pipe escaping', () => {
    const tsv = [
      'Model\tVariant | Notes\tLatency\tAcc',
      'Baseline\tFP16 | dense\t128.4ms\t84.2%',
      'Ours\tINT4\t46.2ms\t91.6%',
    ].join('\n');

    const md = tabularToMarkdownTable(tsv);
    expect(md).not.toBeNull();
    const lines = md!.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('Variant \\| Notes');
    expect(lines[2]).toContain('FP16 \\| dense');
    // Columns 3 (Latency) and 4 (Acc) are numeric -> right-aligned separator ---:
    const sepCells = lines[1].split('|').slice(1, -1).map((c) => c.trim());
    expect(sepCells[0].endsWith(':')).toBe(false);
    expect(sepCells[1].endsWith(':')).toBe(false);
    expect(sepCells[2].endsWith(':')).toBe(true);
    expect(sepCells[3].endsWith(':')).toBe(true);
  });

  it('pads ragged rows and validates numeric cell heuristics', () => {
    expect(isNumericCell('94.2%')).toBe(true);
    expect(isNumericCell('+12.5ms')).toBe(true);
    expect(isNumericCell('1,024')).toBe(true);
    expect(isNumericCell('**91.6%**')).toBe(true);
    expect(isNumericCell('Baseline')).toBe(false);
    expect(isNumericCell('N/A')).toBe(false);

    const raggedTsv = 'A\tB\tC\n1\t2\n3\t4\t5';
    const md = tabularToMarkdownTable(raggedTsv, { delimiter: '\t' });
    expect(md).not.toBeNull();
    const lines = md!.split('\n');
    // Every row should have 4 pipe delimiters (3 columns)
    lines.forEach((line) => {
      expect((line.match(/\|/g) || []).length).toBe(4);
    });
  });
});

describe('Wave 6 Research Templates, Selection Shortcuts & Outline TOC', () => {
  it('provides all 6 required research component templates', () => {
    const ids = RESEARCH_TEMPLATES.map((t) => t.id);
    expect(ids).toEqual([
      'latex',
      'mermaid',
      'compare-table',
      'callout-important',
      'callout-tip',
      'code-block',
    ]);
    expect(RESEARCH_TEMPLATES.find((t) => t.id === 'latex')?.snippet).toContain('$$');
    expect(RESEARCH_TEMPLATES.find((t) => t.id === 'mermaid')?.snippet).toContain('```mermaid');
    expect(RESEARCH_TEMPLATES.find((t) => t.id === 'callout-important')?.snippet).toContain('[!IMPORTANT]');
    expect(RESEARCH_TEMPLATES.find((t) => t.id === 'callout-tip')?.snippet).toContain('[!TIP]');
  });

  it('supports Ctrl+B bold wrap/unwrap toggle and Ctrl+K smart link insertion', () => {
    const bolded = applyMarkdownShortcut('hello world', 6, 11, 'bold');
    expect(bolded.value).toBe('hello **world**');
    expect(bolded.value.slice(bolded.selectionStart, bolded.selectionEnd)).toBe('world');

    // Pressing Ctrl+B again toggles off wrapping
    const unbolded = applyMarkdownShortcut(
      bolded.value,
      bolded.selectionStart,
      bolded.selectionEnd,
      'bold',
    );
    expect(unbolded.value).toBe('hello world');

    // Link shortcut on selected label selects https:// placeholder
    const linked = applyMarkdownShortcut('see docs here', 4, 8, 'link');
    expect(linked.value).toBe('see [docs](https://) here');
    expect(linked.value.slice(linked.selectionStart, linked.selectionEnd)).toBe('https://');

    // Link shortcut when selection is already a URL puts it into href and selects label
    const urlLinked = applyMarkdownShortcut('https://arxiv.org/abs/2610.22588', 0, 32, 'link');
    expect(urlLinked.value).toBe('[链接描述](https://arxiv.org/abs/2610.22588)');
    expect(urlLinked.value.slice(urlLinked.selectionStart, urlLinked.selectionEnd)).toBe('链接描述');
  });

  it('handles Tab single-caret indent and multi-line Tab / Shift+Tab indent/outdent', () => {
    const single = applyTabIndent('abc', 1, 1, false);
    expect(single.value).toBe('a  bc');
    expect(single.selectionStart).toBe(3);

    const multi = applyTabIndent('line1\nline2\nline3', 0, 11, false);
    expect(multi.value).toBe('  line1\n  line2\nline3');

    const outdented = applyTabIndent(multi.value, multi.selectionStart, multi.selectionEnd, true);
    expect(outdented.value).toBe('line1\nline2\nline3');
  });

  it('inserts block snippets with clean spacing and builds TOC from headings', () => {
    const wrapped = wrapSelection('foo', 0, 3, '`', '`');
    expect(wrapped.value).toBe('`foo`');

    const inserted = insertSnippetAtSelection('Intro paragraph', 15, 15, '## Next', true);
    expect(inserted.value).toBe('Intro paragraph\n\n## Next');

    const doc = [
      '# 架构总览',
      '正文内容',
      '```python',
      '# 这行代码注释不应进入目录',
      '```',
      '## 核心实验',
      '### 消融对比',
    ].join('\n');
    const toc = buildTocMarkdown(doc);
    expect(toc).toContain('## 目录');
    expect(toc).toContain('- [架构总览](#架构总览)');
    expect(toc).toContain('  - [核心实验](#核心实验)');
    expect(toc).toContain('    - [消融对比](#消融对比)');
    expect(toc).not.toContain('代码注释');
  });
});

describe('Wave 6 Anti-Slop Quality Telemetry (analyzeWritingQuality)', () => {
  it('returns zeroed metrics for empty input', () => {
    const t = analyzeWritingQuality('   \n  ');
    expect(t.totalWords).toBe(0);
    expect(t.readingMinutes).toBe(0);
    expect(t.slopWarningLevel).toBe('clean');
    expect(t.densityScore).toBe(0);
  });

  it('accurately counts CJK, English words, LaTeX (ignoring currency), code, mermaid, and tables', () => {
    const md = [
      '## 实验设计与推导',
      '',
      '我们在 H100 集群上评估了 Agentic-SAG2，成本仅 $50 且延迟下降显著。',
      '目标函数包含行内公式 $E = mc^2$ 和块级推导：',
      '',
      '$$',
      '\\mathcal{L} = -\\log p(y|x)',
      '$$',
      '',
      '| Model | Acc |',
      '| --- | ---: |',
      '| Ours | 92.4% |',
      '',
      '```python',
      '# 综上所述 in code block must NOT trigger slop detector',
      'x = "$not_math$"',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');

    const t = analyzeWritingQuality(md);
    expect(t.cjkChars).toBeGreaterThan(30);
    expect(t.englishWords).toBeGreaterThanOrEqual(5);
    expect(t.readingMinutes).toBeGreaterThanOrEqual(1);
    expect(t.formulaCount).toBe(2); // 1 inline + 1 block, NOT $50 and NOT inside python fence
    expect(t.codeBlockCount).toBe(1);
    expect(t.mermaidCount).toBe(1);
    expect(t.tableCount).toBe(1);
    expect(t.headingCount).toBe(1);
    expect(t.slopTotalCount).toBe(0); // slop phrase inside code block ignored
    expect(t.slopWarningLevel).toBe('clean');
    expect(t.densityScore).toBeGreaterThanOrEqual(70);
    expect(t.densityLabel).toBe('结构扎实');
  });

  it('flags excessive bilingual AI slop phrases gently and downgrades density label', () => {
    const sloppy =
      '随着人工智能的快速发展，在当今数字化时代，毫无疑问这项技术扮演着至关重要的角色。值得注意的是，综上所述它是一把双刃剑，It is worth noting that we must delve into this game-changer.';
    const t = analyzeWritingQuality(sloppy);
    expect(t.slopTotalCount).toBeGreaterThanOrEqual(7);
    expect(t.slopWarningLevel).toBe('high');
    expect(t.slopHits.some((h) => h.phrase === '综上所述')).toBe(true);
    expect(t.slopHits.some((h) => h.phrase === 'delve into')).toBe(true);
    expect(t.densityLabel).toBe('建议精简套话');
  });
});

describe('Wave 6 Draft Time-Machine (8-slot localStorage + Line Diff)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('scopes storage keys by editor scope and article ID', () => {
    expect(getDraftStorageKey('write', null)).toContain('write:new');
    expect(getDraftStorageKey('write', 42)).toContain('write:42');
    expect(getDraftStorageKey('admin', '99')).toContain('admin:99');
    expect(DRAFT_SNAPSHOT_INTERVAL_MS).toBe(15_000);
    expect(MAX_DRAFT_SNAPSHOTS).toBe(8);
  });

  it('deduplicates unchanged auto-saves, tracks wordDelta, and enforces 8-slot cap', () => {
    const key = getDraftStorageKey('write', 'new');

    // Empty content skipped
    expect(saveDraftSnapshot(key, { title: '', summary: '', content: '   ' }).saved).toBe(false);

    // First snapshot
    const r1 = saveDraftSnapshot(key, {
      title: '草稿一',
      summary: '',
      content: '第一段实验记录',
      now: 1_000_000,
    });
    expect(r1.saved).toBe(true);
    expect(r1.snapshot?.wordCount).toBe(7);
    expect(r1.snapshot?.wordDelta).toBe(7);

    // Identical auto-save skipped
    const rDup = saveDraftSnapshot(key, {
      title: '草稿一',
      summary: '',
      content: '第一段实验记录',
      reason: 'auto',
      now: 1_015_000,
    });
    expect(rDup.saved).toBe(false);
    expect(rDup.snapshots).toHaveLength(1);

    // Save 9 more distinct versions -> capped at MAX_DRAFT_SNAPSHOTS (8), newest first
    for (let i = 2; i <= 10; i += 1) {
      saveDraftSnapshot(key, {
        title: `草稿 ${i}`,
        summary: '',
        content: `第一段实验记录 ${'新增内容'.repeat(i)}`,
        now: 1_000_000 + i * 15_000,
      });
    }

    const loaded = loadDraftSnapshots(key);
    expect(loaded).toHaveLength(MAX_DRAFT_SNAPSHOTS);
    expect(loaded[0].title).toBe('草稿 10');
    expect(loaded[0].wordDelta).toBe(4);
    expect(loaded[MAX_DRAFT_SNAPSHOTS - 1].title).toBe('草稿 3');

    // Delete single snapshot & clear all
    const afterDelete = deleteDraftSnapshot(key, loaded[0].id);
    expect(afterDelete).toHaveLength(MAX_DRAFT_SNAPSHOTS - 1);
    expect(afterDelete[0].title).toBe('草稿 9');

    clearDraftSnapshots(key);
    expect(loadDraftSnapshots(key)).toEqual([]);
  });

  it('recovers gracefully from corrupted localStorage JSON and QuotaExceededError', () => {
    const key = getDraftStorageKey('admin', 7);
    localStorage.setItem(key, '{corrupted-json');
    expect(loadDraftSnapshots(key)).toEqual([]);

    // Simulate QuotaExceededError on first write attempt, succeeding after evicting oldest slot
    saveDraftSnapshot(key, { title: 'v1', summary: '', content: '版本一', now: 1000 });
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    let calls = 0;
    spy.mockImplementationOnce(() => {
      calls += 1;
      throw new DOMException('QuotaExceededError');
    });

    const res = saveDraftSnapshot(key, { title: 'v2', summary: '', content: '版本二正文', now: 2000 });
    expect(calls).toBe(1);
    expect(res.saved).toBe(true);
    expect(res.snapshots).toHaveLength(1);
    expect(res.snapshots[0].title).toBe('v2');
    spy.mockRestore();
  });

  it('computes accurate line-level diff and formats relative time & word delta', () => {
    const current = 'line A\nline B (edited)\nline C';
    const snapshot = 'line A\nline B\nline C\nline D';

    const diff = computeLineDiff(current, snapshot);
    expect(diff.truncated).toBe(false);
    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(2);
    expect(diff.unchangedCount).toBe(2);
    expect(diff.lines.some((l) => l.type === 'remove' && l.text === 'line B (edited)')).toBe(true);
    expect(diff.lines.some((l) => l.type === 'add' && l.text === 'line D')).toBe(true);

    // Fallback linear diff for oversized documents
    const bigA = Array.from({ length: 12 }, (_, i) => `old-${i}`).join('\n');
    const bigB = Array.from({ length: 12 }, (_, i) => `new-${i}`).join('\n');
    const bigDiff = computeLineDiff(bigA, bigB, 5);
    expect(bigDiff.truncated).toBe(true);
    expect(bigDiff.removedCount).toBe(12);
    expect(bigDiff.addedCount).toBe(12);

    const now = new Date('2026-12-19T12:00:30').getTime();
    expect(formatSnapshotTime(now - 5_000, now)).toContain('刚刚');
    expect(formatSnapshotTime(now - 45_000, now)).toContain('45 秒前');
    expect(formatSnapshotTime(now - 180_000, now)).toContain('3 分钟前');
    expect(formatWordDelta(42)).toBe('+42 字');
    expect(formatWordDelta(-18)).toBe('-18 字');
    expect(formatWordDelta(0)).toBe('±0 字');
  });
});
