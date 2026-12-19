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

const mockLogin = vi.fn();
const mockLoginWithCode = vi.fn();
const mockRegister = vi.fn();
const mockSendLoginCode = vi.fn();
const mockSendRegisterCode = vi.fn();
const mockGetPublicSettings = vi.fn();
const mockUpdateCurrentUserPassword = vi.fn();
const mockSendBindEmailCode = vi.fn();
const mockBindEmail = vi.fn();

const mockAuthState = {
  login: (...args: unknown[]) => mockLogin(...args),
  loginWithCode: (...args: unknown[]) => mockLoginWithCode(...args),
  register: (...args: unknown[]) => mockRegister(...args),
  isAuthenticated: false,
  isAdmin: false,
};

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'light',
    toggleTheme: vi.fn(),
  }),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return {
    ...actual,
    sendLoginCode: (...args: unknown[]) => mockSendLoginCode(...args),
    sendRegisterCode: (...args: unknown[]) => mockSendRegisterCode(...args),
  };
});

vi.mock('../api/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/settings')>();
  return {
    ...actual,
    getPublicSettings: (...args: unknown[]) => mockGetPublicSettings(...args),
  };
});

vi.mock('../api/users', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/users')>();
  return {
    ...actual,
    updateCurrentUserPassword: (...args: unknown[]) => mockUpdateCurrentUserPassword(...args),
    sendBindEmailCode: (...args: unknown[]) => mockSendBindEmailCode(...args),
    bindEmail: (...args: unknown[]) => mockBindEmail(...args),
  };
});

import { ToastProvider } from '../components/Toast';
import SecurityTab, { evaluateUserPasswordEntropy } from '../components/user/SecurityTab';
import Login from '../pages/Login';
import Register from '../pages/Register';

const FRONTEND_DIR = path.resolve(__dirname, '..');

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

function setNativeValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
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

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Wave 22 evaluateUserPasswordEntropy', () => {
  it('classifies empty, weak, common, repeat, medium, strong, and military passwords accurately', () => {
    const empty = evaluateUserPasswordEntropy('');
    expect(empty.tier).toBe('empty');
    expect(empty.label).toBe('未输入');
    expect(empty.percent).toBe(0);
    expect(empty.checks.minLength8).toBe(false);

    const short = evaluateUserPasswordEntropy('Ab1!xy');
    expect(short.tier).toBe('weak');
    expect(short.label).toBe('弱');
    expect(short.checks.minLength8).toBe(false);
    expect(short.checks.minLength12).toBe(false);
    expect(short.warnings.some((w) => w.includes('8 位'))).toBe(true);

    const common = evaluateUserPasswordEntropy('password123!');
    expect(common.tier).toBe('weak');
    expect(common.isCommonWeak).toBe(true);
    expect(common.checks.noCommonWeak).toBe(false);

    const repeat = evaluateUserPasswordEntropy('Aaaa1111!!!!');
    expect(repeat.tier).toBe('weak');
    expect(repeat.isCommonWeak).toBe(true);

    const brand = evaluateUserPasswordEntropy('DevLog@2026!');
    expect(brand.tier).toBe('weak');
    expect(brand.isCommonWeak).toBe(true);

    const medium = evaluateUserPasswordEntropy('k8m2p9x4');
    expect(medium.tier).toBe('medium');
    expect(medium.label).toBe('中');
    expect(medium.checks.minLength8).toBe(true);
    expect(medium.checks.minLength12).toBe(false);

    const strong = evaluateUserPasswordEntropy('Mk8pQ2x9rZ');
    expect(strong.tier).toBe('strong');
    expect(strong.label).toBe('强');
    expect(strong.checks.hasUpper).toBe(true);
    expect(strong.checks.hasLower).toBe(true);
    expect(strong.checks.hasDigit).toBe(true);

    const military = evaluateUserPasswordEntropy('K9!mP2@xQ7#v');
    expect(military.tier).toBe('military');
    expect(military.label).toBe('军工级');
    expect(military.percent).toBe(100);
    expect(military.checks.minLength8).toBe(true);
    expect(military.checks.minLength12).toBe(true);
    expect(military.checks.hasSymbol).toBe(true);
    expect(military.checks.noCommonWeak).toBe(true);
  });
});

describe('Wave 22 UI render, meta titles, and API contract verification', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockAuthState.isAuthenticated = false;
    mockAuthState.isAdmin = false;
    mockLogin.mockReset();
    mockLoginWithCode.mockReset();
    mockRegister.mockReset();
    mockSendLoginCode.mockReset();
    mockSendRegisterCode.mockReset();
    mockGetPublicSettings.mockReset().mockResolvedValue({
      registration_enabled: true,
      email_verification_required: false,
    });
    mockUpdateCurrentUserPassword.mockReset().mockResolvedValue({ message: '密码已修改' });
    mockSendBindEmailCode.mockReset().mockResolvedValue({ message: '已发送' });
    mockBindEmail.mockReset().mockResolvedValue({ message: '绑定成功' });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('SecurityTab renders live entropy meter, confirm match, passport tip, and keeps password/email API contracts', async () => {
    const onSaved = vi.fn().mockResolvedValue(undefined);
    const onAuthError = vi.fn().mockReturnValue(false);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(SecurityTab, {
              user: {
                id: 7,
                username: 'tester',
                email: 'tester@example.com',
                role: 'user',
                has_password: true,
                is_active: true,
                created_at: '2026-12-01T00:00:00Z',
              },
              onAuthError,
              onSaved,
            }),
          ),
        ),
      );
    });

    // Passport backup tip card
    const tipCard = container.querySelector('[data-testid="research-os-passport-tip"]');
    expect(tipCard).not.toBeNull();
    expect(tipCard?.textContent).toContain('devlog-research-os-passport.json');
    expect(tipCard?.querySelector('a[href="/workspace"]')).not.toBeNull();

    // AutoComplete & inputMode checks
    const emailInput = container.querySelector('#security-email') as HTMLInputElement;
    const codeInput = container.querySelector('#security-email-code') as HTMLInputElement;
    expect(emailInput.getAttribute('autocomplete')).toBe('email');
    expect(codeInput.getAttribute('autocomplete')).toBe('one-time-code');
    expect(codeInput.getAttribute('inputmode')).toBe('numeric');

    const oldInput = container.querySelector('#security-old-password') as HTMLInputElement;
    const newInput = container.querySelector('#security-new-password') as HTMLInputElement;
    const confirmInput = container.querySelector('#security-confirm-password') as HTMLInputElement;

    // Live weak common password
    await act(async () => {
      setNativeValue(newInput, 'password123');
      setNativeValue(confirmInput, 'different123');
    });
    expect(container.querySelector('[data-testid="password-strength-label"]')?.textContent?.trim()).toBe('弱');
    expect(container.querySelector('[data-testid="password-weak-warnings"]')?.textContent).toContain('常见弱口令');
    const mismatchEl = container.querySelector('[data-testid="password-confirm-status"]');
    expect(mismatchEl?.textContent).toBe('两次输入的新密码不一致');
    expect(mismatchEl?.getAttribute('aria-live')).toBe('polite');
    expect(confirmInput.getAttribute('aria-invalid')).toBe('true');

    // Military grade matching password + submit
    await act(async () => {
      setNativeValue(oldInput, 'OldPass!9876');
      setNativeValue(newInput, 'K9!mP2@xQ7#v');
      setNativeValue(confirmInput, 'K9!mP2@xQ7#v');
    });
    expect(container.querySelector('[data-testid="password-strength-label"]')?.textContent?.trim()).toBe('军工级');
    expect(container.querySelector('[data-testid="password-confirm-status"]')?.textContent).toBe('两次输入的新密码一致');
    expect(confirmInput.getAttribute('aria-invalid')).toBe('false');
    expect(
      container.querySelector('[data-testid="password-entropy-bar"]')?.getAttribute('style'),
    ).toContain('100%');

    const pwdForm = newInput.closest('form') as HTMLFormElement;
    await act(async () => {
      pwdForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(mockUpdateCurrentUserPassword).toHaveBeenCalledTimes(1);
    expect(mockUpdateCurrentUserPassword).toHaveBeenCalledWith({
      old_password: 'OldPass!9876',
      new_password: 'K9!mP2@xQ7#v',
    });
    expect(onSaved).toHaveBeenCalled();

    // Email bind contract
    await act(async () => {
      setNativeValue(emailInput, 'newmail@example.com');
      setNativeValue(codeInput, '123456');
    });
    const emailForm = emailInput.closest('form') as HTMLFormElement;
    await act(async () => {
      emailForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(mockBindEmail).toHaveBeenCalledWith({
      email: 'newmail@example.com',
      code: '123456',
    });
  });

  it('Login sets usePageMeta title, exposes a11y attributes/alerts, and preserves login contract', async () => {
    document.title = '初始页面 · DevLog';
    const prevTitle = document.title;
    mockLogin.mockRejectedValueOnce(new Error('密码错误'));

    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, { initialEntries: ['/login'] }, React.createElement(Login)),
      );
    });
    await flushPromises();

    expect(document.title).toBe('登录 · DevLog');
    const userInput = container.querySelector('#login-username') as HTMLInputElement;
    const pwdInput = container.querySelector('#login-password') as HTMLInputElement;
    expect(userInput.getAttribute('autocomplete')).toBe('username');
    expect(pwdInput.getAttribute('autocomplete')).toBe('current-password');

    const pwdTab = container.querySelector('#login-tab-password') as HTMLButtonElement;
    expect(pwdTab.getAttribute('aria-controls')).toBe('login-panel-password');

    await act(async () => {
      setNativeValue(userInput, 'qianxi');
      setNativeValue(pwdInput, 'wrongpass');
    });
    const form = userInput.closest('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(mockLogin).toHaveBeenCalledWith({
      username: 'qianxi',
      password: 'wrongpass',
    });
    const alertBox = container.querySelector('[role="alert"]');
    expect(alertBox).not.toBeNull();
    expect(alertBox?.getAttribute('aria-live')).toBe('polite');

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe(prevTitle);
    root = createRoot(container);
  });

  it('Register sets usePageMeta title, renders entropy meter & confirm status, and preserves register contract', async () => {
    document.title = '初始页面 · DevLog';
    const prevTitle = document.title;
    mockRegister.mockResolvedValueOnce({ id: 10 });

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/register'] },
          React.createElement(Register),
        ),
      );
    });
    await flushPromises();

    expect(document.title).toBe('注册 · DevLog');
    expect(container.querySelector('[data-testid="password-entropy-meter"]')).not.toBeNull();

    const emailInput = container.querySelector('#reg-email-direct') as HTMLInputElement;
    const userInput = container.querySelector('#reg-username') as HTMLInputElement;
    const pwdInput = container.querySelector('#reg-password') as HTMLInputElement;
    const confirmInput = container.querySelector('#reg-confirm') as HTMLInputElement;
    const nicknameInput = container.querySelector('#reg-display-name') as HTMLInputElement;

    expect(emailInput.getAttribute('autocomplete')).toBe('email');
    expect(userInput.getAttribute('autocomplete')).toBe('username');
    expect(pwdInput.getAttribute('autocomplete')).toBe('new-password');
    expect(confirmInput.getAttribute('autocomplete')).toBe('new-password');
    expect(nicknameInput.getAttribute('autocomplete')).toBe('nickname');

    await act(async () => {
      setNativeValue(emailInput, 'alice@example.com');
      setNativeValue(userInput, 'alice_dev');
      setNativeValue(pwdInput, 'password123');
      setNativeValue(confirmInput, 'mismatch');
    });
    expect(container.querySelector('[data-testid="password-strength-label"]')?.textContent?.trim()).toBe('弱');
    expect(container.querySelector('[data-testid="password-confirm-status"]')?.textContent).toBe('两次输入的密码不一致');

    const form = emailInput.closest('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const alertBox = container.querySelector('[role="alert"]');
    expect(alertBox?.textContent).toContain('两次输入的密码不一致');
    expect(alertBox?.getAttribute('aria-live')).toBe('polite');
    expect(mockRegister).not.toHaveBeenCalled();

    await act(async () => {
      setNativeValue(pwdInput, 'K9!mP2@xQ7#v');
      setNativeValue(confirmInput, 'K9!mP2@xQ7#v');
      setNativeValue(nicknameInput, 'Alice');
    });
    expect(container.querySelector('[data-testid="password-strength-label"]')?.textContent?.trim()).toBe('军工级');
    expect(container.querySelector('[data-testid="password-confirm-status"]')?.textContent).toBe('两次输入的密码一致');

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockRegister).toHaveBeenCalledWith({
      username: 'alice_dev',
      password: 'K9!mP2@xQ7#v',
      display_name: 'Alice',
      email: 'alice@example.com',
    });

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe(prevTitle);
    root = createRoot(container);
  });
});

describe('Wave 22 AST Rules-of-Hooks & zero alert() guard', () => {
  const TARGETS = [
    'components/user/SecurityTab.tsx',
    'pages/Login.tsx',
    'pages/Register.tsx',
  ];

  for (const rel of TARGETS) {
    it(`${rel} has zero React #310 hook-order violations and zero blocking alert() calls`, () => {
      const source = fs.readFileSync(path.join(FRONTEND_DIR, rel), 'utf8');
      expect(scanHookOrderViolations(rel, source)).toEqual([]);
      expect(findBlockingAlerts(rel, source)).toEqual([]);
    });
  }

  for (const rel of ['pages/Login.tsx', 'pages/Register.tsx']) {
    it(`${rel} calls usePageMeta before any early return`, () => {
      const source = fs.readFileSync(path.join(FRONTEND_DIR, rel), 'utf8');
      const metaIdx = source.indexOf('usePageMeta(');
      const returnIdx = source.indexOf('return (');
      expect(metaIdx).toBeGreaterThan(-1);
      expect(metaIdx).toBeLessThan(returnIdx);
    });
  }
});
