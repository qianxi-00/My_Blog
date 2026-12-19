import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();

vi.mock('../api/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/config')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      get: (...args: unknown[]) => mockApiGet(...args),
      post: (...args: unknown[]) => mockApiPost(...args),
    },
  };
});

import { ToastProvider } from '../components/Toast';
import QualityRadarPanel, {
  buildQualityAuditCsv,
  buildQualityAuditMarkdown,
  filterRadarAnomalies,
  matchesQuickDefectCapsule,
  QUICK_DEFECT_CAPSULES,
  QualityRadarResponse,
  RadarAnomalyItem,
} from '../pages/admin/QualityRadarPanel';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeSampleAnomalies(): RadarAnomalyItem[] {
  return [
    {
      id: 301,
      content_type: 'hotspot',
      title: '=HYPERLINK("https://evil.example","MLA | 吞吐套话样本")',
      slug: 'mla-slop',
      url: '/hotspots/301',
      category: '大模型前沿',
      review_score: 74,
      summary_len: 20,
      code_block_count: 0,
      mermaid_count: 1,
      table_count: 0,
      char_count: 2100,
      cliche_counts: { 账本: 5, 不只是: 4, 闭环: 4 },
      defects: [
        { code: 'cliche_overuse', label: '口头禅超标', detail: '账本×5 / 不只是×4 / 闭环×4' },
        { code: 'no_code_block', label: '缺少代码块', detail: '0 个非 Mermaid 代码块' },
      ],
      defect_codes: ['cliche_overuse', 'no_code_block'],
      severity: 76,
      has_pending_rework: false,
    },
    {
      id: 302,
      content_type: 'hotspot',
      title: '+SUM(A1:A9) FlashAttention 无图样本',
      slug: 'fa-no-mermaid',
      url: '/hotspots/302',
      category: 'AI基础设施',
      review_score: 81,
      summary_len: 32,
      code_block_count: 2,
      mermaid_count: 0,
      table_count: 2,
      char_count: 5100,
      cliche_counts: { 账本: 0, 不只是: 1, 闭环: 0 },
      defects: [{ code: 'short_summary', label: '摘要过短', detail: '当前 32 字（建议 ≥45 字）' }],
      defect_codes: ['short_summary'],
      severity: 38,
      has_pending_rework: false,
    },
    {
      id: 405,
      content_type: 'article',
      title: '@cmd -2+3 原创工程短文',
      slug: 'orig-short',
      url: '/articles/405',
      category: '工程随笔',
      review_score: null,
      summary_len: 18,
      code_block_count: 0,
      mermaid_count: 0,
      table_count: 0,
      char_count: 680,
      cliche_counts: { 账本: 0, 不只是: 0, 闭环: 0 },
      defects: [
        { code: 'no_code_block', label: '缺少代码块', detail: '0 个非 Mermaid 代码块' },
        { code: 'short_summary', label: '摘要过短', detail: '当前 18 字（建议 ≥45 字）' },
      ],
      defect_codes: ['no_code_block', 'short_summary'],
      severity: 30,
      has_pending_rework: false,
    },
  ];
}

function makeSampleRadarResponse(withStructuralCoverage = true): QualityRadarResponse {
  return {
    health_score: 86,
    health_grade: 'A',
    scan_ms: 14.8,
    totals: {
      total_items: 120,
      hotspots: 100,
      articles: 20,
      anomalous_items: 3,
      clean_items: 117,
      active_rework_count: 2,
    },
    score_bands: {
      excellent_90_plus: 64,
      good_85_89: 26,
      warning_75_84: 7,
      low_under_75: 3,
      unscored: 0,
      scored_count: 100,
      avg_score: 89.4,
    },
    coverage: {
      tag_coverage_pct: 95.0,
      hotspot_tag_covered: 96,
      hotspot_tag_pct: 96.0,
      article_tag_covered: 18,
      article_tag_pct: 90.0,
      intro_30s_coverage_pct: 92.5,
      hotspot_intro_covered: 95,
      hotspot_intro_pct: 95.0,
      article_intro_covered: 16,
      article_intro_pct: 80.0,
    },
    ...(withStructuralCoverage
      ? {
          structural_coverage: {
            sample_size: 120,
            hotspot_sample_size: 100,
            with_mermaid_count: 102,
            with_mermaid_pct: 85.0,
            with_table_count: 96,
            with_table_pct: 80.0,
            with_code_block_count: 108,
            with_code_block_pct: 90.0,
            excellent_90_plus_count: 64,
            excellent_90_plus_pct: 64.0,
            defect_breakdown: {
              no_code_block: 12,
              no_mermaid: 18,
              cliche_overuse: 5,
              short_body: 9,
            },
          },
        }
      : {}),
    defect_counts: {
      cliche_overuse: 1,
      fabricated_or_broken_ref: 0,
      no_code_block: 2,
      short_summary: 2,
      low_or_missing_score: 2,
    },
    storage: {
      db_size_bytes: 24 * 1024 * 1024,
      wal_size_bytes: 1024 * 1024,
      db_size_mb: 24.0,
      wal_size_mb: 1.0,
      journal_mode: 'wal',
      sag2: {
        ready: true,
        total_documents: 1100,
        total_passages: 6400,
        vocab_size: 18200,
        doc_counts: { hotspot: 1040, article: 60 },
        db_size_bytes: 16 * 1024 * 1024,
        db_size_mb: 16.0,
        readonly_mode: true,
      },
    },
    anomalies_total: 3,
    anomalies: makeSampleAnomalies(),
  };
}

function readBlobAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsText(blob);
  });
}

describe('Wave 21 QualityRadarPanel pure helpers (quick filters & safe exports)', () => {
  it('defines the 4 required 0ms defect quick capsules and filters anomalies accurately', () => {
    expect(QUICK_DEFECT_CAPSULES.map((c) => c.label)).toEqual([
      '全部',
      '缺代码',
      '缺图表',
      '口头禅告警',
    ]);

    const items = makeSampleAnomalies();
    expect(filterRadarAnomalies(items, 'all', '').map((i) => i.id)).toEqual([301, 302, 405]);
    expect(filterRadarAnomalies(items, 'no_code', '').map((i) => i.id)).toEqual([301, 405]);
    // 301 has table_count=0, 302 has mermaid_count=0, 405 has both 0 -> all 3 match no_visual
    expect(filterRadarAnomalies(items, 'no_visual', '').map((i) => i.id)).toEqual([301, 302, 405]);
    expect(filterRadarAnomalies(items, 'cliche', '').map((i) => i.id)).toEqual([301]);

    // Item with both mermaid >= 1 and table >= 1 must NOT match no_visual
    const visualComplete: RadarAnomalyItem = {
      ...items[1],
      id: 399,
      mermaid_count: 2,
      table_count: 2,
    };
    expect(matchesQuickDefectCapsule(visualComplete, 'no_visual')).toBe(false);

    // Keyword filtering works across title, category, #id, and defect detail
    expect(filterRadarAnomalies(items, 'all', 'FlashAttention').map((i) => i.id)).toEqual([302]);
    expect(filterRadarAnomalies(items, 'all', '#405').map((i) => i.id)).toEqual([405]);
    expect(filterRadarAnomalies(items, 'no_code', '账本').map((i) => i.id)).toEqual([301]);
  });

  it('builds CSV audit report with formula-injection neutralization and /deconstruct links', () => {
    const resp = makeSampleRadarResponse(true);
    const csv = buildQualityAuditCsv(resp, resp.anomalies);

    // UTF-8 BOM + headers
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('ID,内容类型,标题,分类,审稿分');

    // Formula-injection payloads (=, +, -, @) MUST be prefixed with leading apostrophe
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.example"",""MLA | 吞吐套话样本"")"`);
    expect(csv).toContain(`'+SUM(A1:A9) FlashAttention 无图样本`);
    expect(csv).toContain(`'@cmd -2+3 原创工程短文`);

    // Must never leave an unescaped leading formula cell after a comma
    expect(csv).not.toMatch(/,=(?:HYPERLINK|CMD|SUM)/i);
    expect(csv).not.toMatch(/,\+SUM/);
    expect(csv).not.toMatch(/,@cmd/);

    // Hotspots include /deconstruct?hotspot_id=:id
    expect(csv).toContain('/deconstruct?hotspot_id=301');
    expect(csv).toContain('/deconstruct?hotspot_id=302');
  });

  it('builds Markdown audit report with structural coverage table, escaped pipes, and legacy fallback', () => {
    const resp = makeSampleRadarResponse(true);
    const md = buildQualityAuditMarkdown(resp, resp.anomalies, '2026-12-20T05:00:00Z');

    expect(md).toContain('# DevLog 反 Slop 质量审计报告');
    expect(md).toContain('| Mermaid 架构图 | 102 | 120 | 85.0% |');
    expect(md).toContain('| 非 Mermaid 工程代码块 | 108 | 120 | 90.0% |');
    expect(md).toContain('| 真实 GFM 对比表格 | 96 | 120 | 80.0% |');
    expect(md).toContain('| 90+ 殿堂级高分（热点） | 64 | 100 | 64.0% |');
    expect(md).toContain('缺代码 **12** 篇');
    // Pipe inside title must be escaped as \| to prevent broken GFM table
    expect(md).toContain('MLA \\| 吞吐套话样本');
    expect(md).toContain('/deconstruct?hotspot_id=301');

    // Legacy response without structural_coverage falls back cleanly
    const legacyResp = makeSampleRadarResponse(false);
    const legacyMd = buildQualityAuditMarkdown(legacyResp, [], '2026-12-20T05:00:00Z');
    expect(legacyMd).toContain('旧版接口兼容模式');
    expect(legacyMd).toContain('当前筛选条件下零异常');
  });
});

describe('Wave 21 QualityRadarPanel component rendering & interactions', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    container?.remove();
    container = null;
    root = null;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('renders structural coverage gauge bars, 0ms quick filters, /deconstruct links, and safe MD/CSV exports', async () => {
    const sample = makeSampleRadarResponse(true);
    mockApiGet.mockResolvedValue({ data: sample });

    const capturedBlobs: Blob[] = [];
    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) capturedBlobs.push(obj);
      return `blob:radar-${capturedBlobs.length}`;
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/pipeline'] },
          React.createElement(ToastProvider, null, React.createElement(QualityRadarPanel)),
        ),
      );
    });

    // 1) Structural coverage gauge strip renders all 4 metrics
    const panel = container!.querySelector('[data-testid="structural-coverage-panel"]');
    expect(panel).not.toBeNull();
    expect(panel!.textContent).toContain('📊 语料工程密度与图文覆盖率仪表条');
    expect(container!.querySelector('[data-testid="coverage-bar-mermaid"]')?.textContent).toContain('85.0%');
    expect(container!.querySelector('[data-testid="coverage-bar-code"]')?.textContent).toContain('90.0%');
    expect(container!.querySelector('[data-testid="coverage-bar-table"]')?.textContent).toContain('80.0%');
    expect(container!.querySelector('[data-testid="coverage-bar-excellent"]')?.textContent).toContain('64.0%');

    // 2) Per-row /deconstruct?hotspot_id=:id links exist for hotspots
    const deconstruct301 = container!.querySelector<HTMLAnchorElement>('[data-testid="radar-deconstruct-301"]');
    const deconstruct302 = container!.querySelector<HTMLAnchorElement>('[data-testid="radar-deconstruct-302"]');
    expect(deconstruct301?.getAttribute('href')).toBe('/deconstruct?hotspot_id=301');
    expect(deconstruct302?.getAttribute('href')).toBe('/deconstruct?hotspot_id=302');
    // Article #405 has no hotspot deconstruct link
    expect(container!.querySelector('[data-testid="radar-deconstruct-405"]')).toBeNull();

    // 3) 0ms defect quick capsule filters in-memory with ZERO extra API requests
    expect(mockApiGet).toHaveBeenCalledTimes(1);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="quick-capsule-cliche"]')!.click();
    });
    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="radar-anomaly-row-hotspot-301"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="radar-anomaly-row-hotspot-302"]')).toBeNull();
    expect(container!.querySelector('[data-testid="radar-anomaly-row-article-405"]')).toBeNull();

    // Switch back to all and filter by keyword
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="quick-capsule-all"]')!.click();
    });
    const kwInput = container!.querySelector<HTMLInputElement>('[data-testid="radar-keyword-input"]')!;
    await act(async () => {
      setInputValue(kwInput, 'FlashAttention');
    });
    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="radar-anomaly-row-hotspot-302"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="radar-anomaly-row-hotspot-301"]')).toBeNull();

    // Clear keyword before testing export so all 3 rows (including formula payloads) export
    await act(async () => {
      setInputValue(kwInput, '');
    });

    // 4) Trigger MD and CSV exports
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="radar-export-md-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="radar-export-csv-btn"]')!.click();
    });

    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(capturedBlobs).toHaveLength(2);
    const mdText = await readBlobAsText(capturedBlobs[0]);
    const csvText = await readBlobAsText(capturedBlobs[1]);
    expect(mdText).toContain('# DevLog 反 Slop 质量审计报告');
    expect(mdText).toContain('85.0%');
    expect(csvText).toContain(`"'=HYPERLINK(""https://evil.example"",""MLA | 吞吐套话样本"")"`);
    expect(csvText).toContain('/deconstruct?hotspot_id=301');
  });

  it('gracefully falls back when legacy backend response omits structural_coverage', async () => {
    const legacy = makeSampleRadarResponse(false);
    mockApiGet.mockResolvedValue({ data: legacy });

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/pipeline'] },
          React.createElement(ToastProvider, null, React.createElement(QualityRadarPanel)),
        ),
      );
    });

    expect(container!.querySelector('[data-testid="structural-coverage-panel"]')).toBeNull();
    const fallback = container!.querySelector('[data-testid="structural-coverage-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback!.textContent).toContain('64.0%');
  });
});

describe('Wave 21 QualityRadarPanel AST Rules-of-Hooks (React #310), zero-alert & flex-wrap guards', () => {
  const HOOK_NAMES = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'usePageMeta',
  ]);

  function scanHooksAst(fileName: string, source: string): string[] {
    const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const collectDirectHooks = (node: ts.Node, out: string[]) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && HOOK_NAMES.has(expr.text)) out.push(expr.text);
      }
      ts.forEachChild(node, (child) => collectDirectHooks(child, out));
    };

    const hasDirectReturn = (node: ts.Node): boolean => {
      let found = false;
      const walk = (n: ts.Node) => {
        if (found || ts.isFunctionLike(n) || ts.isClassLike(n)) return;
        if (ts.isReturnStatement(n)) {
          found = true;
          return;
        }
        ts.forEachChild(n, walk);
      };
      walk(node);
      return found;
    };

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !/^[A-Z]/.test(decl.name.text) || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) || !ts.isBlock(decl.initializer.body)) continue;
        let seenReturn = false;
        for (const s of decl.initializer.body.statements) {
          if (seenReturn) {
            const hooks: string[] = [];
            collectDirectHooks(s, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:after-return:${h}`);
          }
          if (ts.isIfStatement(s)) {
            const hooks: string[] = [];
            collectDirectHooks(s.thenStatement, hooks);
            if (s.elseStatement) collectDirectHooks(s.elseStatement, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:inside-if:${h}`);
            if (hasDirectReturn(s)) seenReturn = true;
          } else if (ts.isReturnStatement(s)) {
            seenReturn = true;
          }
        }
      }
    }
    return violations;
  }

  it('QualityRadarPanel.tsx obeys Rules-of-Hooks, has zero alert/confirm/prompt, and wraps action bars', () => {
    const filePath = path.join(FRONTEND_ROOT, 'pages', 'admin', 'QualityRadarPanel.tsx');
    const source = fs.readFileSync(filePath, 'utf8');

    expect(scanHooksAst('QualityRadarPanel.tsx', source)).toEqual([]);
    expect(source).not.toMatch(/\b(?:window\.|globalThis\.)?alert\s*\(/);
    expect(source).not.toMatch(/\b(?:window\.|globalThis\.)confirm\s*\(/);
    expect(source).not.toMatch(/\b(?:window\.|globalThis\.)prompt\s*\(/);
    expect(source).toContain('flex flex-wrap items-center gap-2');
    expect(source).toContain('sanitizeCsvCell');
  });
});
