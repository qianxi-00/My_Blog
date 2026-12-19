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

const mockCreateHotspot = vi.fn();
const mockUpdatePassword = vi.fn();
const mockUpdateProfile = vi.fn();
const mockRefreshAdmin = vi.fn();
const mockUploadAvatar = vi.fn();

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

vi.mock('remark-gfm', () => ({
  default: () => null,
}));

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'light',
    toggleTheme: vi.fn(),
  }),
}));

const MOCK_ADMIN = {
  id: 1,
  username: 'qianxi',
  display_name: 'Qian Xi',
  email: 'admin@qianxi7988.me',
  email_verified: true,
  role: 'super_admin' as const,
  bio: 'AI systems engineer',
  github: 'https://github.com/qianxi-00',
};
const MOCK_AUTH_CONTEXT = {
  admin: MOCK_ADMIN,
  refreshAdmin: () => mockRefreshAdmin(),
};

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => MOCK_AUTH_CONTEXT,
}));

vi.mock('../api/hotspots', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/hotspots')>();
  return {
    ...actual,
    createHotspot: (...args: unknown[]) => mockCreateHotspot(...args),
  };
});

vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return {
    ...actual,
    updatePassword: (...args: unknown[]) => mockUpdatePassword(...args),
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
  };
});

vi.mock('../api/users', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/users')>();
  return {
    ...actual,
    uploadAvatar: (...args: unknown[]) => mockUploadAvatar(...args),
  };
});

import { ToastProvider } from '../components/Toast';
import HotspotUploadPage, {
  evaluateUploadGate,
  healHotspotUploadMarkdown,
  stripFakeReferenceLinks,
} from '../pages/HotspotUploadPage';
import AdminProfile, {
  evaluateAdminPasswordEntropy,
} from '../pages/AdminProfile';

const PAGES_DIR = path.resolve(__dirname, '../pages');

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'useDeferredValue',
  'usePageMeta',
]);

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function scanHookOrderViolations(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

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

  const hasDirectReturn = (node: ts.Node): boolean => {
    let found = false;
    const visit = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, visit);
    };
    visit(node);
    return found;
  };

  const findDirectHooks = (node: ts.Node): string[] => {
    const out: string[] = [];
    const visit = (cur: ts.Node) => {
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isCallExpression(cur)) {
        const name = getHookName(cur.expression);
        if (name) out.push(name);
      }
      ts.forEachChild(cur, visit);
    };
    visit(node);
    return out;
  };

  for (const stmt of sf.statements) {
    let fn: ts.FunctionLikeDeclarationBase | null = null;
    let name = '';
    if (ts.isFunctionDeclaration(stmt) && stmt.name && /^[A-Z]/.test(stmt.name.text)) {
      fn = stmt;
      name = stmt.name.text;
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          /^[A-Z]/.test(decl.name.text) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          fn = decl.initializer;
          name = decl.name.text;
        }
      }
    }
    if (!fn?.body || !ts.isBlock(fn.body)) continue;

    let sawEarlyReturn = false;
    for (const bodyStmt of fn.body.statements) {
      if (sawEarlyReturn) {
        for (const h of findDirectHooks(bodyStmt)) {
          violations.push(`${name}:${h}:after-early-return`);
        }
      }
      if (ts.isIfStatement(bodyStmt)) {
        for (const h of findDirectHooks(bodyStmt.thenStatement)) {
          violations.push(`${name}:${h}:inside-if`);
        }
        if (bodyStmt.elseStatement) {
          for (const h of findDirectHooks(bodyStmt.elseStatement)) {
            violations.push(`${name}:${h}:inside-else`);
          }
        }
        if (!sawEarlyReturn && hasDirectReturn(bodyStmt)) {
          sawEarlyReturn = true;
        }
      } else if (ts.isReturnStatement(bodyStmt)) {
        sawEarlyReturn = true;
      }
    }
  }
  return violations;
}

function findBlockingAlerts(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && expr.text === 'alert') {
        hits.push('alert()');
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis') &&
        ['alert', 'confirm', 'prompt'].includes(expr.name.text)
      ) {
        hits.push(`${expr.expression.text}.${expr.name.text}()`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

const HEALTHY_HOTSPOT_MD = [
  '## 块稀疏注意力的显存带宽优化',
  '',
  '在长上下文推理中，KV Cache 访存成为 HBM 瓶颈。本文复核 arXiv:2501.00001 中的块级路由方案，将解码延迟降低 42%，吞吐提升 2.1x。',
  '',
  '$$',
  '\\mathrm{Attn}(Q, K, V) = \\mathrm{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right) V',
  '$$',
  '',
  '```mermaid',
  'flowchart LR',
  '  Q[Query] --> R[Router] --> K[Sparse KV]',
  '```',
  '',
  '```mermaid',
  'flowchart TD',
  '  A[Prefill] --> B[Block Index] --> C[Decode]',
  '```',
  '',
  '| 方法 | 显存占用 | 延迟 (ms) |',
  '| --- | --- | --- |',
  '| Dense | 64 GB | 48.2 |',
  '| Block-Sparse | 28 GB | 27.9 |',
  '',
  '| 消融项 | RULER-128K | 吞吐 (tok/s) |',
  '| --- | --- | --- |',
  '| w/o Router | 86.1% | 102 |',
  '| Full | 91.4% | 214 |',
  '',
  '```python',
  'def select_blocks(scores, top_k=4):',
  '    return sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)[:top_k]',
  '```',
  '',
  '参考：https://arxiv.org/abs/2501.00001 和 https://github.com/org/block-sparse',
].join('\n');

const DIRTY_HOTSPOT_MD = [
  '## 核心结果',
  '',
  '参考 [内部课程](curriculum://agent-engineering/01) 与 [示例文档](https://example.com/demo)，或裸链 https://www.example.com/fake。',
  '行内代码保留 `https://example.com/keep` 和 `curriculum://keep`。',
  '',
  '```python',
  'DEMO_URL = "https://example.com/in-code"',
  'PROTO = "curriculum://in-code"',
  '```',
  '',
  '$$',
  'L = \\frac{1}{N} \\sum_{i=1}^{N} (y_i - \\hat{y}_i)^2',
  '',
  '## 实验表',
  '',
  '| 模型 | 指标 | 延迟 |',
  '| --- | --- |',
  '| Baseline | 71.2% | 34ms |',
].join('\n');

describe('Wave 21 HotspotUploadPage admission gate & self-heal engine', () => {
  it('computes accurate admission metrics for healthy and empty markdown', () => {
    const empty = evaluateUploadGate('');
    expect(empty.isEmpty).toBe(true);
    expect(empty.passedRequiredGates).toBe(false);
    expect(empty.mermaidCount).toBe(0);
    expect(empty.tableCount).toBe(0);

    const healthy = evaluateUploadGate(HEALTHY_HOTSPOT_MD);
    expect(healthy.isEmpty).toBe(false);
    expect(healthy.chineseChars).toBeGreaterThan(40);
    expect(healthy.mermaidCount).toBe(2);
    expect(healthy.mermaidPass).toBe(true);
    expect(healthy.tableCount).toBe(2);
    expect(healthy.tablePass).toBe(true);
    expect(healthy.codeBlockCount).toBe(1);
    expect(healthy.slopScore).toBeGreaterThan(0);
    expect(healthy.refereeScore).toBeGreaterThanOrEqual(1);
    expect(healthy.refereeScore).toBeLessThanOrEqual(10);
    expect(healthy.passedRequiredGates).toBe(true);
  });

  it('strips fake links outside code blocks while preserving inline and fenced code', () => {
    const res = stripFakeReferenceLinks(DIRTY_HOTSPOT_MD);
    expect(res.removedCount).toBe(3);
    expect(res.cleaned).toContain('参考 内部课程 与 示例文档');
    expect(res.cleaned).not.toContain('(curriculum://agent-engineering/01)');
    expect(res.cleaned).not.toContain('(https://example.com/demo)');
    expect(res.cleaned).not.toContain('https://www.example.com/fake');
    expect(res.cleaned).toContain('`https://example.com/keep`');
    expect(res.cleaned).toContain('`curriculum://keep`');
    expect(res.cleaned).toContain('DEMO_URL = "https://example.com/in-code"');
    expect(res.cleaned).toContain('PROTO = "curriculum://in-code"');
  });

  it('heals unclosed $$, misaligned GFM table separators, and fake links in one pass', () => {
    const before = evaluateUploadGate(DIRTY_HOTSPOT_MD);
    expect(before.fakeLinksCount).toBe(3);
    expect(before.unclosedMathFixed).toBe(1);
    expect(before.tableSeparatorFixed).toBe(1);
    expect(before.passedRequiredGates).toBe(false);

    const heal = healHotspotUploadMarkdown(DIRTY_HOTSPOT_MD);
    expect(heal.changed).toBe(true);
    expect(heal.stats.fakeLinksRemoved).toBe(3);
    expect(heal.stats.unclosedMathFixed).toBe(1);
    expect(heal.stats.tableSeparatorFixed).toBe(1);
    expect(heal.healed).toContain('| --- | --- | --- |');
    expect(heal.healed).toContain('DEMO_URL = "https://example.com/in-code"');

    const after = evaluateUploadGate(heal.healed);
    expect(after.fakeLinksCount).toBe(0);
    expect(after.unclosedMathFixed).toBe(0);
    expect(after.tableSeparatorFixed).toBe(0);
  });
});

describe('Wave 21 AdminProfile password entropy evaluator', () => {
  it('classifies empty, weak, common, medium, strong, and military passwords accurately', () => {
    expect(evaluateAdminPasswordEntropy('').tier).toBe('empty');

    const short = evaluateAdminPasswordEntropy('Ab1!xy');
    expect(short.tier).toBe('weak');
    expect(short.label).toBe('弱');
    expect(short.checks.minLength12).toBe(false);

    const common = evaluateAdminPasswordEntropy('password123!');
    expect(common.tier).toBe('weak');
    expect(common.isCommonWeak).toBe(true);
    expect(common.warnings.length).toBeGreaterThan(0);

    const repeat = evaluateAdminPasswordEntropy('Aaaa1111!!!!');
    expect(repeat.tier).toBe('weak');
    expect(repeat.isCommonWeak).toBe(true);

    const brand = evaluateAdminPasswordEntropy('DevLog@2026!');
    expect(brand.tier).toBe('weak');
    expect(brand.isCommonWeak).toBe(true);

    const medium = evaluateAdminPasswordEntropy('k8m2p9x4');
    expect(medium.tier).toBe('medium');
    expect(medium.label).toBe('中');

    const strong = evaluateAdminPasswordEntropy('Mk8pQ2x9rZ');
    expect(strong.tier).toBe('strong');
    expect(strong.label).toBe('强');
    expect(strong.checks.hasUpper).toBe(true);
    expect(strong.checks.hasLower).toBe(true);
    expect(strong.checks.hasDigit).toBe(true);

    const military = evaluateAdminPasswordEntropy('K9!mP2@xQ7#v');
    expect(military.tier).toBe('military');
    expect(military.label).toBe('军工级');
    expect(military.percent).toBe(100);
    expect(military.checks.minLength12).toBe(true);
    expect(military.checks.hasSymbol).toBe(true);
    expect(military.checks.noCommonWeak).toBe(true);
  });
});

describe('Wave 21 UI render & interactive verification', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockCreateHotspot.mockReset();
    mockUpdatePassword.mockReset().mockResolvedValue(undefined);
    mockUpdateProfile.mockReset().mockResolvedValue(undefined);
    mockRefreshAdmin.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('HotspotUploadPage renders gate metrics, heals dirty markdown, supports undo, and sets document.title', async () => {
    const prevTitle = document.title;
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ToastProvider, null, React.createElement(HotspotUploadPage)),
        ),
      );
    });

    expect(document.title).toBe('热点上传 · DevLog 后台');
    expect(container.querySelector('[data-testid="upload-quality-gate-card"]')).not.toBeNull();

    const editor = container.querySelector('[data-testid="mock-md-editor"]') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();

    await act(async () => {
      setNativeValue(editor, DIRTY_HOTSPOT_MD);
    });

    expect(container.querySelector('[data-testid="gate-issues-bar"]')?.textContent).toContain('未闭合 $$ 公式');
    expect(container.querySelector('[data-testid="gate-issues-bar"]')?.textContent).toContain('表格分隔行待对齐');
    expect(container.querySelector('[data-testid="gate-issues-bar"]')?.textContent).toContain('残留假链接');

    // Toggle 5-dim scorecard drawer
    const toggleBtn = container.querySelector('[data-testid="upload-scorecard-toggle"]') as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
    });
    expect(container.querySelector('[data-testid="upload-scorecard-drawer"]')).not.toBeNull();

    // One-click heal
    const healBtn = container.querySelector('[data-testid="upload-self-heal-btn"]') as HTMLButtonElement;
    await act(async () => {
      healBtn.click();
    });
    expect(editor.value).toContain('| --- | --- | --- |');
    expect(editor.value).not.toContain('(curriculum://agent-engineering/01)');
    expect(editor.value).toContain('DEMO_URL = "https://example.com/in-code"');

    // One-click undo restores original dirty draft
    const undoBtn = container.querySelector('[data-testid="upload-undo-heal-btn"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    await act(async () => {
      undoBtn.click();
    });
    expect(editor.value).toBe(DIRTY_HOTSPOT_MD);

    // Unmount restores title
    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe(prevTitle);
    root = createRoot(container);
  });

  it('AdminProfile renders password entropy meter, updates live, keeps updatePassword contract, and sets document.title', async () => {
    const prevTitle = document.title;
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ToastProvider, null, React.createElement(AdminProfile)),
        ),
      );
    });

    expect(document.title).toBe('个人资料 · DevLog 后台');
    expect(container.querySelector('[data-testid="password-entropy-meter"]')).not.toBeNull();

    const oldInput = container.querySelector('input[autocomplete="current-password"]') as HTMLInputElement;
    const newInputs = container.querySelectorAll('input[autocomplete="new-password"]') as NodeListOf<HTMLInputElement>;
    const newPwd = newInputs[0];
    const confirmPwd = newInputs[1];

    // Weak common password
    await act(async () => {
      setNativeValue(newPwd, 'password123');
    });
    expect(container.querySelector('[data-testid="password-strength-label"]')?.textContent?.trim()).toBe('弱');
    expect(container.querySelector('[data-testid="password-weak-warnings"]')?.textContent).toContain('常见弱口令');

    // Military grade password
    await act(async () => {
      setNativeValue(oldInput, 'OldPass!9876');
      setNativeValue(newPwd, 'K9!mP2@xQ7#v');
      setNativeValue(confirmPwd, 'K9!mP2@xQ7#v');
    });
    expect(container.querySelector('[data-testid="password-strength-label"]')?.textContent?.trim()).toBe('军工级');
    expect(container.querySelector('[data-testid="password-confirm-status"]')?.textContent).toBe('两次新密码一致');
    expect(
      container.querySelector('[data-testid="password-entropy-bar"]')?.getAttribute('style'),
    ).toContain('100%');

    // Submit form and assert exact backend API contract
    const form = newPwd.closest('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(mockUpdatePassword).toHaveBeenCalledTimes(1);
    expect(mockUpdatePassword).toHaveBeenCalledWith({
      old_password: 'OldPass!9876',
      new_password: 'K9!mP2@xQ7#v',
    });

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe(prevTitle);
    root = createRoot(container);
  });
});

describe('Wave 21 AST Rules-of-Hooks & zero alert() guard', () => {
  for (const filename of ['HotspotUploadPage.tsx', 'AdminProfile.tsx']) {
    it(`${filename} has zero React #310 hook-order violations and zero blocking alert() calls`, () => {
      const source = fs.readFileSync(path.join(PAGES_DIR, filename), 'utf8');
      expect(scanHookOrderViolations(filename, source)).toEqual([]);
      expect(findBlockingAlerts(filename, source)).toEqual([]);
    });
  }
});
