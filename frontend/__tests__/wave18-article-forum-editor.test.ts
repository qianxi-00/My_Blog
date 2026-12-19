import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockArticleDetail = {
  id: 301,
  title: 'Wave 18 原创编辑器反八股与排版自愈测试',
  slug: 'wave18-article-editor-hud',
  summary: '验证 ArticleEditor 0ms 反 Slop / NeurIPS 五维质量 HUD 与一键自愈。',
  content_md: [
    '## 架构对比与推导',
    '',
    '在H100集群上运行DeepSeek-V4提升32%吞吐。值得一提的是，该生态正在全面赋能千行百业，综上所述效果显著。',
    '',
    '',
    '',
    '| Model | RULER-128K | Latency(ms) | VRAM(GB) |',
    '| --- | ---: |',
    '| Baseline | 84.2% | 128.4 | 16.8 |',
    '| Ours | 91.6% | 46.2 | 9.8 |',
    '',
    '```python',
    '# 中文Python3注释与$$和多余空行必须原样保留',
    'x = "$$ unclosed_inside_code"',
    '',
    '',
    'print("H100测试")',
    '```',
    '',
    '$$',
    '\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)',
  ].join('\n'),
  category: 'AI基础设施',
  cover_image: '',
  tags: [{ id: 1, name: 'LLM' }],
  is_pinned: false,
  status: 'draft',
};

vi.mock('../api/articles', () => ({
  getArticle: vi.fn(async () => mockArticleDetail),
  createArticle: vi.fn(async () => mockArticleDetail),
  updateArticle: vi.fn(async () => mockArticleDetail),
  publishArticle: vi.fn(async () => ({ ...mockArticleDetail, status: 'published' })),
  getTags: vi.fn(async () => [{ id: 1, name: 'LLM' }, { id: 2, name: 'System' }]),
  generateSummary: vi.fn(async () => ({ summary: 'AI 自动摘要' })),
}));

vi.mock('../api/upload', () => ({
  uploadImage: vi.fn(),
}));

vi.mock('../api/config', () => ({
  default: {
    get: vi.fn(async () => ({ data: {} })),
    post: vi.fn(async () => ({ data: { id: 888 } })),
    put: vi.fn(),
    delete: vi.fn(),
  },
  getFileUrl: (u: string) => u,
}));

vi.mock('../api/forum', () => ({
  getForumCategories: vi.fn(async () => [
    { id: 1, name: 'LLM 推理与架构', is_default: true, thread_count: 12 },
  ]),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    isLoading: false,
    user: { id: 1, username: 'qianxi', display_name: '千禧', role: 'admin' },
  }),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({ children, allowHtml }: { children: string; allowHtml?: boolean }) =>
    React.createElement(
      'div',
      {
        'data-testid': 'mock-md-preview',
        'data-allow-html': String(Boolean(allowHtml)),
      },
      children,
    ),
}));

import ArticleEditor, {
  healArticleMarkdown,
  inspectArticleFormatIssues,
} from '../pages/ArticleEditor';
import ForumNewThread, {
  healForumMarkdown,
  inspectForumMarkdownHealth,
} from '../pages/ForumNewThread';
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
  'useConfirm',
  'usePageMeta',
  'useNavigate',
  'useParams',
  'useSearchParams',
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

describe('Wave 18 ArticleEditor Self-Healing Engine (healArticleMarkdown)', () => {
  it('skips fenced code blocks while fixing unclosed $$, GFM table alignment, CJK spacing, and excess blank lines', () => {
    const fenced = [
      '```python',
      '# 中文Python3保留',
      'raw = "$$ not_math"',
      'tbl = "| A | B | C |\\n| --- |"',
      '',
      '',
      'print("H100推理")',
      '```',
    ].join('\n');

    const dirty = [
      '## 核心推导',
      '',
      '在H100上部署DeepSeek-V4提升32%吞吐，参考[论文v2](https://arxiv.org/abs/2610.22588)和`Python3变量`。',
      '',
      '',
      '',
      '| Model | Notes \\| Extra | Latency | Acc |',
      '| --- | ---: |',
      '| Ours | FP8 | 12.4ms | 91.8% |',
      '',
      fenced,
      '',
      '$$',
      '\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)',
      '',
      '## 结论',
      '',
      '$$',
      'E = mc^2',
    ].join('\n');

    const diag = inspectArticleFormatIssues(dirty);
    expect(diag.unclosedMathCount).toBe(2);
    expect(diag.misalignedTableCount).toBe(1);
    expect(diag.spacingGapCount).toBeGreaterThanOrEqual(6);
    expect(diag.excessBlankLineCount).toBe(1);

    const res = healArticleMarkdown(dirty);
    expect(res.changed).toBe(true);
    expect(res.healed).toContain(fenced);
    expect(res.healed).toContain('在 H100 上部署 DeepSeek-V4 提升 32% 吞吐');
    expect(res.healed).toContain('`Python3变量`');
    expect(res.healed).toContain('| --- | ---: | --- | --- |');
    expect(res.healed).toContain('$$\n\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)\n$$\n\n## 结论');
    expect(res.healed.trimEnd().endsWith('$$\nE = mc^2\n$$')).toBe(true);

    // Referee scorecard verifies 0 unclosed formulas after healing
    const lintAfter = lintTechDraft(res.healed);
    const refereeAfter = evaluateRefereeScorecard(res.healed, { lintReport: lintAfter });
    expect(refereeAfter.evidence.unclosedFormulas).toBe(0);

    // Idempotent second pass
    const secondPass = healArticleMarkdown(res.healed);
    expect(secondPass.changed).toBe(false);
    expect(secondPass.stats.totalFixes).toBe(0);
  });
});

describe('Wave 18 ForumNewThread Structure Health & Self-Heal Engine', () => {
  it('detects and repairs unclosed code fences, unclosed $$, misaligned GFM tables, and excess blank lines while preserving closed fences', () => {
    const closedFence = [
      '```bash',
      'echo "$$ inside_closed_fence"',
      '',
      '',
      'echo "| A | B | C |"',
      '```',
    ].join('\n');

    const dirty = [
      '## 1. 复现配置',
      '',
      '| Method | TTFT(ms) | TPOT(ms) | VRAM |',
      '| --- | ---: |',
      '| vLLM | 120 | 18.2 | 42GB |',
      '',
      '',
      '',
      closedFence,
      '',
      '$$',
      '\\text{KV}_{\\text{MLA}} \\ll \\text{KV}_{\\text{GQA}}',
      '',
      '```python',
      'def bench(n: int):',
      '    return n * 2',
    ].join('\n');

    const healthBefore = inspectForumMarkdownHealth(dirty);
    expect(healthBefore.isHealthy).toBe(false);
    expect(healthBefore.unclosedCodeFenceCount).toBe(1);
    expect(healthBefore.unclosedMathCount).toBe(1);
    expect(healthBefore.misalignedTableCount).toBe(1);
    expect(healthBefore.excessBlankLineCount).toBe(1);
    expect(healthBefore.structuralIssueCount).toBe(3);
    expect(healthBefore.totalFixableCount).toBe(4);
    expect(healthBefore.wordCount).toBeGreaterThan(20);
    expect(healthBefore.readingMinutes).toBeGreaterThanOrEqual(1);

    const res = healForumMarkdown(dirty);
    expect(res.changed).toBe(true);
    expect(res.stats.unclosedCodeFenceFixed).toBe(1);
    expect(res.stats.unclosedMathFixed).toBe(1);
    expect(res.stats.tableSeparatorFixed).toBe(1);
    expect(res.stats.blankLinesFixed).toBe(1);
    expect(res.healed).toContain(closedFence);
    expect(res.healed).toContain('| --- | ---: | --- | --- |');
    expect(res.healed).toContain('$$\n\\text{KV}_{\\text{MLA}} \\ll \\text{KV}_{\\text{GQA}}\n$$');
    expect(res.healed.trimEnd().endsWith('return n * 2\n```')).toBe(true);

    const healthAfter = inspectForumMarkdownHealth(res.healed);
    expect(healthAfter.isHealthy).toBe(true);
    expect(healthAfter.structuralIssueCount).toBe(0);
    expect(healthAfter.totalFixableCount).toBe(0);

    // Idempotent second pass
    const secondPass = healForumMarkdown(res.healed);
    expect(secondPass.changed).toBe(false);
    expect(secondPass.stats.totalFixes).toBe(0);
  });

  it('closes unclosed tilde fences (~~~) cleanly and remains idempotent', () => {
    const dirtyTilde = '~~~yaml\nmodel: Qwen2.5-7B\nlr: 1e-6';
    const health = inspectForumMarkdownHealth(dirtyTilde);
    expect(health.unclosedCodeFenceCount).toBe(1);

    const healed = healForumMarkdown(dirtyTilde);
    expect(healed.healed).toBe('~~~yaml\nmodel: Qwen2.5-7B\nlr: 1e-6\n~~~');
    expect(inspectForumMarkdownHealth(healed.healed).isHealthy).toBe(true);
    expect(healForumMarkdown(healed.healed).changed).toBe(false);
  });
});

describe('Wave 18 ArticleEditor & ForumNewThread UI Integration', () => {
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

  it('ArticleEditor renders 0ms Anti-Slop / NeurIPS HUD, expands 5-dim drawer, self-heals with Toast, and supports undo', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/admin/posts/edit/301'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/admin/posts/edit/:id',
                element: React.createElement(ArticleEditor),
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

    // Trigger one-click self-heal
    const textarea = host.querySelector('textarea[placeholder*="Markdown"]') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    const originalContent = textarea.value;

    const healBtn = hud.querySelector('[data-testid="hud-self-heal-btn"]') as HTMLButtonElement;
    await act(async () => {
      healBtn.click();
      await Promise.resolve();
    });

    expect(textarea.value).toContain('在 H100 集群上运行 DeepSeek-V4 提升 32% 吞吐');
    expect(textarea.value).toContain('| --- | ---: | --- | --- |');
    expect(textarea.value).toContain('$$\n\\mathcal{L}(\\theta) = -\\log p_\\theta(y \\mid x)\n$$');
    expect(textarea.value).toContain('# 中文Python3注释与$$和多余空行必须原样保留');
    expect(document.body.textContent).toContain('已自愈');
    expect(hud.querySelector('[data-testid="hud-unclosed-math-alert"]')).toBeNull();
    expect(hud.querySelector('[data-testid="hud-table-mismatch-alert"]')).toBeNull();

    // Undo self-heal restores exact pre-heal content
    const undoBtn = hud.querySelector('[data-testid="hud-undo-heal-btn"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    await act(async () => {
      undoBtn.click();
      await Promise.resolve();
    });
    expect(textarea.value).toBe(originalContent);
    expect(document.body.textContent).toContain('已撤销最近一次排版自愈');
  });

  it('ForumNewThread shows 0ms structure alerts, self-heals & undoes, and converts pasted/entered TSV into GFM table', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/forum/new'] },
            React.createElement(ForumNewThread),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const textarea = host.querySelector('#thread-content') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();

    const brokenRfc = [
      '## 架构对比',
      '',
      '| Route | TTFT | VRAM |',
      '| --- |',
      '| MLA | 42ms | 18GB |',
      '',
      '$$',
      '\\alpha + \\beta = 1',
      '',
      '```python',
      'print("missing closing fence")',
    ].join('\n');

    await act(async () => {
      setNativeTextareaValue(textarea, brokenRfc);
      await Promise.resolve();
    });

    const healthHud = host.querySelector('[data-testid="forum-markdown-health-hud"]') as HTMLElement;
    expect(healthHud).not.toBeNull();
    expect(healthHud.querySelector('[data-testid="forum-unclosed-fence-alert"]')?.textContent).toContain(
      '未闭合代码块',
    );
    expect(healthHud.querySelector('[data-testid="forum-unclosed-math-alert"]')?.textContent).toContain(
      '未闭合 $$',
    );
    expect(healthHud.querySelector('[data-testid="forum-table-mismatch-alert"]')?.textContent).toContain(
      '表格列错位',
    );
    expect(healthHud.querySelector('[data-testid="forum-reading-stats"]')?.textContent).toContain(
      '预计阅读',
    );

    // One-click self-heal
    const healBtn = healthHud.querySelector('[data-testid="forum-self-heal-btn"]') as HTMLButtonElement;
    expect(healBtn).not.toBeNull();
    await act(async () => {
      healBtn.click();
      await Promise.resolve();
    });

    expect(textarea.value).toContain('| --- | --- | --- |');
    expect(textarea.value).toContain('$$\n\\alpha + \\beta = 1\n$$');
    expect(textarea.value.trimEnd().endsWith('print("missing closing fence")\n```')).toBe(true);
    expect(healthHud.querySelector('[data-testid="forum-health-status"]')?.textContent).toContain(
      'Markdown 结构健康',
    );
    expect(healthHud.querySelector('[data-testid="forum-unclosed-fence-alert"]')).toBeNull();

    // Undo self-heal
    const undoBtn = healthHud.querySelector('[data-testid="forum-undo-heal-btn"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    await act(async () => {
      undoBtn.click();
      await Promise.resolve();
    });
    expect(textarea.value).toBe(brokenRfc);

    // TSV table converter drawer -> inserts standard GFM table
    const tableBtn = host.querySelector('[data-testid="forum-table-converter-btn"]') as HTMLButtonElement;
    expect(tableBtn).not.toBeNull();
    await act(async () => {
      tableBtn.click();
    });

    const rawInput = host.querySelector('[data-testid="forum-raw-table-input"]') as HTMLTextAreaElement;
    expect(rawInput).not.toBeNull();
    await act(async () => {
      setNativeTextareaValue(
        rawInput,
        'Model\tTTFT(ms)\tMMLU(%)\nBaseline\t142.5\t84.2%\nOurs\t48.2\t91.6%',
      );
    });

    const convertBtn = host.querySelector('[data-testid="forum-convert-table-btn"]') as HTMLButtonElement;
    await act(async () => {
      convertBtn.click();
      await Promise.resolve();
    });

    expect(textarea.value).toMatch(/\|\s*Model\s*\|\s*TTFT\(ms\)\s*\|\s*MMLU\(%\)\s*\|/);
    expect(textarea.value).toMatch(/\|\s*-+\s*\|\s*-+:\s*\|\s*-+:\s*\|/);
    expect(textarea.value).toMatch(/\|\s*Ours\s*\|\s*48\.2\s*\|\s*91\.6%\s*\|/);

    // Direct paste of Excel/TSV text auto-converts to GFM pipe table
    await act(async () => {
      setNativeTextareaValue(textarea, '');
    });
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [],
        getData: (type: string) =>
          type === 'text/plain' ? 'Engine\tTPS\nSGLang\t210.5\nvLLM\t188.0' : '',
      },
    });
    await act(async () => {
      textarea.dispatchEvent(pasteEvent);
      await Promise.resolve();
    });

    expect(textarea.value).toMatch(/\|\s*Engine\s*\|\s*TPS\s*\|/);
    expect(textarea.value).toMatch(/\|\s*SGLang\s*\|\s*210\.5\s*\|/);
    expect(textarea.value).toMatch(/\|\s*vLLM\s*\|\s*188\.0\s*\|/);
  });
});

describe('Wave 18 AST Rules-of-Hooks, zero alert() & security hygiene guard', () => {
  it('verifies ArticleEditor.tsx and ForumNewThread.tsx have zero hook violations, zero alert() calls, and zero secret/IP leaks', () => {
    const pagesDir = path.resolve(__dirname, '..', 'pages');
    for (const filename of ['ArticleEditor.tsx', 'ForumNewThread.tsx']) {
      const fullPath = path.join(pagesDir, filename);
      const { hookViolations, alertViolations } = scanAstForHookAndAlertViolations(fullPath);
      expect(hookViolations).toEqual([]);
      expect(alertViolations).toEqual([]);

      const src = fs.readFileSync(fullPath, 'utf8');
      expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
      expect(src).not.toMatch(
        /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
      );
    }

    // ForumNewThread must keep allowHtml={false} on all LazyMarkdownContent usages
    const forumSrc = fs.readFileSync(path.join(pagesDir, 'ForumNewThread.tsx'), 'utf8');
    const mdTags = forumSrc.match(/<LazyMarkdownContent[\s\S]*?>/g) || [];
    expect(mdTags.length).toBeGreaterThan(0);
    for (const tag of mdTags) {
      expect(tag).toContain('allowHtml={false}');
    }
  });
});
