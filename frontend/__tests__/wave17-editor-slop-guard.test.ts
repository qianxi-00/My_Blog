import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockHotspotDetail = {
  id: 901,
  title: 'Wave 17 热点反八股与排版自愈测试',
  slug: 'wave17-hotspot-slop-guard',
  topic_date: '2026-12-20',
  summary: '验证 HotspotEditor 0ms 反 Slop / NeurIPS 五维质量 HUD 与排版自愈。',
  analysis_md: [
    '## 实验对比与架构演进',
    '',
    '在H100集群上运行DeepSeek模型提升32%吞吐。值得一提的是，该生态正在全面赋能千行百业，综上所述效果显著。',
    '',
    '',
    '',
    '| 方法 | RULER-128K | 延迟(ms) | 显存(GB) |',
    '| --- | ---: |',
    '| Baseline | 84.2% | 128.4 | 16.8 |',
    '| Ours | 91.6% | 46.2 | 9.8 |',
    '',
    '```python',
    '# 中文Python3代码内紧贴与$$和多余空行必须原样保留',
    'x = "$$ unclosed_in_code"',
    '',
    '',
    'print("H100测试")',
    '```',
    '',
    '$$',
    '\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)',
  ].join('\n'),
  status: 'draft' as const,
  tags: ['LLM', '推理加速'],
  heat_score: 92,
  source_count: 3,
  source_type: 'arxiv',
  primary_category: 'AI基础设施',
  review_score: 88,
  created_at: '2026-12-20T01:00:00Z',
  updated_at: '2026-12-20T02:00:00Z',
};

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    isLoading: false,
    user: { id: 1, username: 'qianxi', display_name: '千禧', role: 'admin' },
  }),
}));

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }),
}));

vi.mock('../api/users', () => ({
  createMyArticle: vi.fn(),
  updateMyArticle: vi.fn(),
  submitMyArticle: vi.fn(),
  getMyArticle: vi.fn(),
}));

vi.mock('../api/upload', () => ({
  uploadImage: vi.fn(),
}));

vi.mock('../api/hotspots', () => ({
  getHotspotDetail: vi.fn(async () => mockHotspotDetail),
  updateHotspot: vi.fn(async (_id: number, payload: Record<string, unknown>) => ({
    ...mockHotspotDetail,
    ...payload,
  })),
  publishHotspot: vi.fn(async () => ({ ...mockHotspotDetail, status: 'published' })),
  hideHotspot: vi.fn(async () => ({ ...mockHotspotDetail, status: 'hidden' })),
}));

vi.mock('@uiw/react-md-editor', () => ({
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (val?: string) => void;
  }) =>
    React.createElement('textarea', {
      'data-testid': 'mock-md-editor',
      value: value || '',
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange?.(e.target.value),
    }),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({ children }: { children: string }) =>
    React.createElement('div', { 'data-testid': 'mock-md-preview' }, children),
}));

import WritePage, {
  healMarkdownDraft,
  inspectMarkdownFormatIssues,
} from '../pages/WritePage';
import HotspotEditor, { healHotspotMarkdown } from '../pages/HotspotEditor';
import { ToastProvider } from '../components/Toast';
import { evaluateRefereeScorecard } from '../utils/refereeScorecard';
import { lintTechDraft } from '../utils/slopLinter';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function setNativeTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'useDeferredValue',
  'useToast',
  'useTheme',
  'useAuth',
  'usePageMeta',
]);

function scanAstForHookAndAlertViolations(filePath: string) {
  const source = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(
    path.basename(filePath),
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const hookViolations: string[] = [];
  const alertViolations: string[] = [];

  const getHookName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && GUARDED_HOOKS.has(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      GUARDED_HOOKS.has(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const containsDirectReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const findDirectHooks = (node: ts.Node): Array<{ hook: string; line: number }> => {
    const out: Array<{ hook: string; line: number }> = [];
    const walk = (cur: ts.Node) => {
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isCallExpression(cur)) {
        const hook = getHookName(cur.expression);
        if (hook) {
          out.push({
            hook,
            line: sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1,
          });
        }
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return out;
  };

  const checkComponentBody = (name: string, body: ts.Block) => {
    let earlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      if (earlyReturnLine !== null) {
        for (const h of findDirectHooks(stmt)) {
          hookViolations.push(`${name}:${h.line} ${h.hook} after early return L${earlyReturnLine}`);
        }
      }
      if (ts.isIfStatement(stmt)) {
        for (const h of findDirectHooks(stmt.thenStatement)) {
          hookViolations.push(`${name}:${h.line} ${h.hook} inside if`);
        }
        if (stmt.elseStatement) {
          for (const h of findDirectHooks(stmt.elseStatement)) {
            hookViolations.push(`${name}:${h.line} ${h.hook} inside else`);
          }
        }
        if (earlyReturnLine === null && containsDirectReturn(stmt)) {
          earlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
      } else if (ts.isReturnStatement(stmt)) {
        if (earlyReturnLine === null) {
          earlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
      } else if (
        ts.isSwitchStatement(stmt) ||
        ts.isForStatement(stmt) ||
        ts.isForInStatement(stmt) ||
        ts.isForOfStatement(stmt) ||
        ts.isWhileStatement(stmt) ||
        ts.isDoStatement(stmt)
      ) {
        for (const h of findDirectHooks(stmt)) {
          hookViolations.push(`${name}:${h.line} ${h.hook} inside loop/switch`);
        }
      }
    }
  };

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.body && stmt.name && /^[A-Z]/.test(stmt.name.text)) {
      checkComponentBody(stmt.name.text, stmt.body);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          /^[A-Z]/.test(decl.name.text) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) &&
          ts.isBlock(decl.initializer.body)
        ) {
          checkComponentBody(decl.name.text, decl.initializer.body);
        }
      }
    }
  }

  const scanAlerts = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      if (ts.isIdentifier(expr) && expr.text === 'alert') {
        alertViolations.push(`L${line}: alert()`);
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis') &&
        expr.name.text === 'alert'
      ) {
        alertViolations.push(`L${line}: ${expr.expression.text}.alert()`);
      }
    }
    ts.forEachChild(node, scanAlerts);
  };
  scanAlerts(sf);

  return { hookViolations, alertViolations };
}

describe('Wave 17 Markdown Self-Healing Engine (healMarkdownDraft & healHotspotMarkdown)', () => {
  it('preserves fenced code blocks verbatim while fixing CJK-Latin spacing, blank lines, unclosed $$, and GFM table separators', () => {
    const fencedPython = [
      '```python',
      '# 中文Python3注释不能被改动',
      'expr = "$$ not_a_math_block"',
      'tbl = "| A | B | C |\\n| --- |"',
      '',
      '',
      '',
      'print("H100推理")',
      '```',
    ].join('\n');

    const fencedTilde = [
      '~~~bash',
      'echo "测试123不要加空格"',
      '',
      '',
      'echo "$$"',
      '~~~',
    ].join('\n');

    const dirty = [
      '## 架构对比',
      '',
      '在H100上运行DeepSeek-V4提升32%吞吐，详见[文档v2](https://arxiv.org/abs/2610.22588)和`Python3变量`。',
      '',
      '',
      '',
      '| Model | Variant \\| Notes | Latency | Acc |',
      '| --- | ---: |',
      '| Ours | FP8 | 12.4ms | 91.8% |',
      '',
      fencedPython,
      '',
      fencedTilde,
      '',
      '$$',
      '\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)',
      '',
      '## 下一步实验',
      '',
      '$$',
      'E = mc^2',
    ].join('\n');

    const diag = inspectMarkdownFormatIssues(dirty);
    expect(diag.unclosedMathCount).toBe(2);
    expect(diag.misalignedTableCount).toBe(1);
    expect(diag.spacingGapCount).toBeGreaterThanOrEqual(6);
    expect(diag.excessBlankLineCount).toBe(1);
    expect(diag.totalFixableCount).toBeGreaterThanOrEqual(10);

    const res = healMarkdownDraft(dirty);
    expect(res.changed).toBe(true);
    expect(res.stats.unclosedMathFixed).toBe(2);
    expect(res.stats.tableSeparatorFixed).toBe(1);
    expect(res.stats.blankLinesFixed).toBe(1);
    expect(res.stats.spacingFixed).toBeGreaterThanOrEqual(6);

    // Fenced code blocks MUST remain 100% byte-for-byte identical
    expect(res.healed).toContain(fencedPython);
    expect(res.healed).toContain(fencedTilde);

    // Inline code and URLs untouched, prose CJK-Latin/Digit spaced
    expect(res.healed).toContain('在 H100 上运行 DeepSeek-V4 提升 32% 吞吐');
    expect(res.healed).toContain('[文档 v2](https://arxiv.org/abs/2610.22588)');
    expect(res.healed).toContain('`Python3变量`');

    // GFM table separator aligned from 2 cols to 4 cols while preserving ---:
    expect(res.healed).toContain('| --- | ---: | --- | --- |');

    // Both unclosed $$ blocks safely closed (before heading and at EOF)
    expect(res.healed).toContain('$$\n\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)\n$$\n\n## 下一步实验');
    expect(res.healed.trimEnd().endsWith('$$\nE = mc^2\n$$')).toBe(true);

    // Referee scorecard confirms 0 unclosed formulas after healing backtick-fenced drafts
    const backtickOnlyHealed = healMarkdownDraft(dirty.replace(`${fencedTilde}\n\n`, '')).healed;
    const lintAfter = lintTechDraft(backtickOnlyHealed);
    const refereeAfter = evaluateRefereeScorecard(backtickOnlyHealed, { lintReport: lintAfter });
    expect(refereeAfter.evidence.unclosedFormulas).toBe(0);

    // Idempotency: healing a healed draft yields 0 fixes
    const secondPass = healMarkdownDraft(res.healed);
    expect(secondPass.changed).toBe(false);
    expect(secondPass.stats.totalFixes).toBe(0);

    // Parity with HotspotEditor helper
    const hotspotRes = healHotspotMarkdown(dirty);
    expect(hotspotRes.healed).toBe(res.healed);
    expect(hotspotRes.stats).toEqual(res.stats);
  });

  it('truncates oversized table separators, normalizes short dashes, and does not misclassify setext headings', () => {
    const md = [
      'A | B',
      '---',
      '',
      '| Method | Acc |',
      '| :--- | ---: | --- | --- |',
      '| Ours | 95.1% |',
      '',
      '| K | V |',
      '| - | --: |',
      '| x | 1 |',
    ].join('\n');

    const res = healMarkdownDraft(md);
    expect(res.stats.tableSeparatorFixed).toBe(2);
    expect(res.healed).toContain('A | B\n---');
    expect(res.healed).toContain('| :--- | ---: |');
    expect(res.healed).toContain('| --- | ---: |');
  });
});

describe('Wave 17 WritePage & HotspotEditor Real-Time Quality HUD + Self-Heal UI', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it('WritePage renders 0ms Anti-Slop / NeurIPS HUD, expands 5-dim drawer, self-heals with Toast, and supports undo', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/write'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/write', element: React.createElement(WritePage) }),
            ),
          ),
        ),
      );
      await Promise.resolve();
    });

    const textarea = host.querySelector('textarea[placeholder*="Markdown"]') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();

    const sampleDirty = [
      '## 核心推导',
      '',
      '在H100上运行Llama3提升25%吞吐。值得一提的是，该生态全面赋能闭环，综上所述效果拔群。',
      '',
      '',
      '',
      '| Method | PPL | Latency |',
      '| --- | ---: |',
      '| Ours | 5.2 | 12.1ms |',
      '',
      '```python',
      'x = "中文Python3保留"',
      '```',
      '',
      '$$',
      '\\mathcal{L} = -\\log p(y|x)',
    ].join('\n');

    await act(async () => {
      setNativeTextareaValue(textarea, sampleDirty);
      await Promise.resolve();
    });

    const hud = host.querySelector('[data-testid="editor-quality-hud"]') as HTMLElement;
    expect(hud).not.toBeNull();
    expect(hud.querySelector('[data-testid="hud-slop-score"]')?.textContent).toContain('/100');
    expect(hud.querySelector('[data-testid="hud-referee-verdict"]')?.textContent).toContain('NeurIPS');
    expect(hud.querySelector('[data-testid="hud-unclosed-math-alert"]')?.textContent).toContain('未闭合 $$');
    expect(hud.querySelector('[data-testid="hud-table-mismatch-alert"]')?.textContent).toContain('表格列错位');
    expect(hud.querySelector('[data-testid="hud-slop-hits-badge"]')?.textContent).toContain('八股命中');

    // Expand 5-dimension drawer
    const detailsToggle = hud.querySelector('[data-testid="hud-details-toggle"]') as HTMLButtonElement;
    await act(async () => {
      detailsToggle.click();
    });
    const drawer = hud.querySelector('[data-testid="hud-details-drawer"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(drawer.textContent).toContain('Soundness');
    expect(drawer.textContent).toContain('Empirical');
    expect(drawer.textContent).toContain('Repro');
    expect(drawer.textContent).toContain('Signal');
    expect(drawer.textContent).toContain('Citation');

    // Click one-click self-heal
    const healBtn = hud.querySelector('[data-testid="hud-self-heal-btn"]') as HTMLButtonElement;
    await act(async () => {
      healBtn.click();
      await Promise.resolve();
    });

    expect(textarea.value).toContain('在 H100 上运行 Llama3 提升 25% 吞吐');
    expect(textarea.value).toContain('| --- | ---: | --- |');
    expect(textarea.value).toContain('$$\n\\mathcal{L} = -\\log p(y|x)\n$$');
    expect(textarea.value).toContain('x = "中文Python3保留"');
    expect(document.body.textContent).toContain('已自愈');
    expect(hud.querySelector('[data-testid="hud-unclosed-math-alert"]')).toBeNull();
    expect(hud.querySelector('[data-testid="hud-table-mismatch-alert"]')).toBeNull();

    // Undo self-heal restores exact previous content
    const undoBtn = hud.querySelector('[data-testid="hud-undo-heal-btn"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    await act(async () => {
      undoBtn.click();
      await Promise.resolve();
    });
    expect(textarea.value).toBe(sampleDirty);
    expect(document.body.textContent).toContain('已撤销最近一次排版自愈');
  });

  it('HotspotEditor renders 0ms Quality HUD, expands 5-dim drawer, self-heals analysis_md with Toast, and supports undo', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/admin/hotspots/901'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/admin/hotspots/:id',
                element: React.createElement(HotspotEditor),
              }),
            ),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const hud = host.querySelector('[data-testid="editor-quality-hud"]') as HTMLElement;
    expect(hud).not.toBeNull();
    expect(hud.querySelector('[data-testid="hud-slop-score"]')?.textContent).toContain('/100');
    expect(hud.querySelector('[data-testid="hud-referee-verdict"]')?.textContent).toContain('NeurIPS');
    expect(hud.querySelector('[data-testid="hud-unclosed-math-alert"]')?.textContent).toContain('未闭合 $$');
    expect(hud.querySelector('[data-testid="hud-table-mismatch-alert"]')?.textContent).toContain('表格列错位');
    expect(hud.querySelector('[data-testid="hud-slop-hits-badge"]')?.textContent).toContain('八股命中');

    // Expand details drawer
    const verdictBtn = hud.querySelector('[data-testid="hud-referee-verdict"]') as HTMLButtonElement;
    await act(async () => {
      verdictBtn.click();
    });
    const drawer = hud.querySelector('[data-testid="hud-details-drawer"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(drawer.textContent).toContain('Soundness');
    expect(drawer.textContent).toContain('Citation');

    // Trigger one-click self-heal
    const mdTextarea = host.querySelector('[data-testid="mock-md-editor"]') as HTMLTextAreaElement;
    const originalMd = mdTextarea.value;
    const healBtn = hud.querySelector('[data-testid="hud-self-heal-btn"]') as HTMLButtonElement;

    await act(async () => {
      healBtn.click();
      await Promise.resolve();
    });

    expect(mdTextarea.value).toContain('在 H100 集群上运行 DeepSeek 模型提升 32% 吞吐');
    expect(mdTextarea.value).toContain('| --- | ---: | --- | --- |');
    expect(mdTextarea.value).toContain('$$\n\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)\n$$');
    expect(mdTextarea.value).toContain('# 中文Python3代码内紧贴与$$和多余空行必须原样保留');
    expect(document.body.textContent).toContain('已自愈');
    expect(hud.querySelector('[data-testid="hud-unclosed-math-alert"]')).toBeNull();
    expect(hud.querySelector('[data-testid="hud-table-mismatch-alert"]')).toBeNull();

    // Undo self-heal
    const undoBtn = hud.querySelector('[data-testid="hud-undo-heal-btn"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    await act(async () => {
      undoBtn.click();
      await Promise.resolve();
    });
    expect(mdTextarea.value).toBe(originalMd);
    expect(document.body.textContent).toContain('已撤销最近一次排版自愈');
  });
});

describe('Wave 17 AST Rules-of-Hooks & zero native alert() guard', () => {
  it('verifies WritePage.tsx and HotspotEditor.tsx have zero hook-order violations and zero alert() calls', () => {
    const pagesDir = path.resolve(__dirname, '..', 'pages');
    for (const filename of ['WritePage.tsx', 'HotspotEditor.tsx']) {
      const fullPath = path.join(pagesDir, filename);
      const { hookViolations, alertViolations } = scanAstForHookAndAlertViolations(fullPath);
      expect(hookViolations).toEqual([]);
      expect(alertViolations).toEqual([]);
    }
  });
});
