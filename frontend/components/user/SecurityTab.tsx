/**
 * 个人中心 Tab 7: 账号与安全（PasswordInput 改密 + 验证码绑定/换绑邮箱）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  HardDrive,
  KeyRound,
  Mail,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import PasswordInput from '../PasswordInput';
import { useToast } from '../Toast';
import { UserSession } from '../../contexts/AuthContext';
import { bindEmail, sendBindEmailCode, updateCurrentUserPassword } from '../../api/users';
import { errorText } from '../../utils/errors';
import { USER_INPUT_CLASS } from './UserShared';

export type PasswordStrengthTier = 'empty' | 'weak' | 'medium' | 'strong' | 'military';

export interface PasswordEntropyResult {
  tier: PasswordStrengthTier;
  label: '未输入' | '弱' | '中' | '强' | '军工级';
  entropyBits: number;
  percent: number;
  isCommonWeak: boolean;
  warnings: string[];
  checks: {
    minLength8: boolean;
    minLength12: boolean;
    hasLower: boolean;
    hasUpper: boolean;
    hasDigit: boolean;
    hasSymbol: boolean;
    noCommonWeak: boolean;
  };
}

const COMMON_WEAK_PASSWORDS = [
  'password',
  'passw0rd',
  'p@ssword',
  '123456',
  '12345678',
  '123456789',
  'qwerty',
  'admin',
  'admin123',
  'root',
  'letmein',
  'welcome',
  'iloveyou',
  'abc123',
  '111111',
  '000000',
  'dragon',
  'monkey',
  'qianxi',
  'devlog',
];

const SEQUENTIAL_OR_REPEAT_RE =
  /(.)\1{3,}|012345|123456|234567|345678|456789|abcdef|qwerty/i;

/**
 * 0ms 实时密码熵值与安全强度评估（纯函数，对齐 Wave 21 熵值分级口径，不改变后端接口契约）
 */
export function evaluateUserPasswordEntropy(password: string): PasswordEntropyResult {
  const pwd = password || '';
  if (!pwd) {
    return {
      tier: 'empty',
      label: '未输入',
      entropyBits: 0,
      percent: 0,
      isCommonWeak: false,
      warnings: [],
      checks: {
        minLength8: false,
        minLength12: false,
        hasLower: false,
        hasUpper: false,
        hasDigit: false,
        hasSymbol: false,
        noCommonWeak: true,
      },
    };
  }

  const hasLower = /[a-z]/.test(pwd);
  const hasUpper = /[A-Z]/.test(pwd);
  const hasDigit = /\d/.test(pwd);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(pwd);
  const hasNonAscii = /[^\x00-\x7F]/.test(pwd);
  const minLength8 = pwd.length >= 8;
  const minLength12 = pwd.length >= 12;

  const lowerPwd = pwd.toLowerCase();
  const matchedCommon = COMMON_WEAK_PASSWORDS.some((w) => lowerPwd.includes(w));
  const hasPattern = SEQUENTIAL_OR_REPEAT_RE.test(pwd);
  const isCommonWeak = matchedCommon || hasPattern;

  let poolSize = 0;
  if (hasLower) poolSize += 26;
  if (hasUpper) poolSize += 26;
  if (hasDigit) poolSize += 10;
  if (hasSymbol) poolSize += 32;
  if (hasNonAscii) poolSize += 100;
  if (poolSize === 0) poolSize = 10;

  const uniqueChars = new Set(pwd).size;
  const repeatFactor = 0.45 + 0.55 * (uniqueChars / pwd.length);
  let entropyBits = Math.round(pwd.length * Math.log2(poolSize) * repeatFactor);
  if (isCommonWeak) {
    entropyBits = Math.min(entropyBits, 28);
  }

  const classCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  const warnings: string[] = [];
  if (matchedCommon) warnings.push('检测到常见弱口令片段，极易被字典攻击破解');
  if (hasPattern) warnings.push('检测到连续字符或 4 位以上重复字符，熵值已降权');
  if (!minLength8) warnings.push('长度不足 8 位，不满足后端最低要求');
  else if (!minLength12) warnings.push('建议提升至 12 位及以上以抵御离线暴力破解');

  let tier: PasswordStrengthTier;
  let label: PasswordEntropyResult['label'];
  let percent: number;

  if (isCommonWeak || !minLength8 || entropyBits < 36) {
    tier = 'weak';
    label = '弱';
    percent = Math.min(25, Math.max(12, Math.round((entropyBits / 36) * 25)));
  } else if (entropyBits < 56) {
    tier = 'medium';
    label = '中';
    percent = 50;
  } else if (
    minLength12 &&
    entropyBits >= 76 &&
    (classCount === 4 || (pwd.length >= 16 && classCount >= 3))
  ) {
    tier = 'military';
    label = '军工级';
    percent = 100;
  } else {
    tier = 'strong';
    label = '强';
    percent = 75;
  }

  return {
    tier,
    label,
    entropyBits,
    percent,
    isCommonWeak,
    warnings,
    checks: {
      minLength8,
      minLength12,
      hasLower,
      hasUpper,
      hasDigit,
      hasSymbol,
      noCommonWeak: !isCommonWeak,
    },
  };
}

const TIER_BADGE_CLASS: Record<PasswordStrengthTier, string> = {
  empty:
    'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  weak:
    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
  medium:
    'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  strong:
    'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300',
  military:
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
};

const TIER_BAR_CLASS: Record<PasswordStrengthTier, string> = {
  empty: 'bg-transparent',
  weak: 'bg-rose-500',
  medium: 'bg-amber-500',
  strong: 'bg-sky-500',
  military: 'bg-emerald-500',
};

export const PasswordEntropyMeter: React.FC<{
  password: string;
  id?: string;
}> = ({ password, id }) => {
  const entropy = useMemo(() => evaluateUserPasswordEntropy(password), [password]);

  return (
    <div
      id={id}
      data-testid="password-entropy-meter"
      className="mt-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
          {entropy.tier === 'military' ? (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
          ) : entropy.tier === 'weak' ? (
            <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" aria-hidden="true" />
          ) : (
            <Shield className="w-3.5 h-3.5 text-sky-500 shrink-0" aria-hidden="true" />
          )}
          <span>密码安全强度与熵值评估</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 tabular-nums">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            估计熵值：{entropy.entropyBits} bits
          </span>
          <span
            data-testid="password-strength-label"
            aria-live="polite"
            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-none ${TIER_BADGE_CLASS[entropy.tier]}`}
          >
            {entropy.label}
          </span>
        </div>
      </div>

      <div
        role="progressbar"
        aria-label="密码安全强度"
        aria-valuenow={entropy.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
      >
        <div
          data-testid="password-entropy-bar"
          className={`h-full rounded-full transition-all duration-200 motion-reduce:transition-none ${TIER_BAR_CLASS[entropy.tier]}`}
          style={{ width: `${entropy.percent}%` }}
        />
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
        {[
          { ok: entropy.checks.minLength8, text: '长度 ≥ 8 位' },
          { ok: entropy.checks.minLength12, text: '建议 ≥ 12 位' },
          { ok: entropy.checks.hasUpper, text: '含大写字母' },
          { ok: entropy.checks.hasLower, text: '含小写字母' },
          { ok: entropy.checks.hasDigit, text: '含数字' },
          { ok: entropy.checks.hasSymbol, text: '含特殊符号' },
          { ok: entropy.checks.noCommonWeak, text: '无常见弱口令/重复' },
        ].map((item) => (
          <span
            key={item.text}
            className={`inline-flex items-center gap-1 ${
              item.ok
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            <Check
              className={`w-3 h-3 shrink-0 ${item.ok ? 'opacity-100' : 'opacity-35'}`}
              aria-hidden="true"
            />
            {item.text}
          </span>
        ))}
      </div>

      {entropy.warnings.length > 0 && (
        <div
          data-testid="password-weak-warnings"
          role="status"
          aria-live="polite"
          className="space-y-1 pt-1 border-t border-slate-200/60 dark:border-slate-800/80"
        >
          {entropy.warnings.map((warn) => (
            <p
              key={warn}
              className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{warn}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
};

const SecurityTab: React.FC<{
  user: UserSession;
  onAuthError: (e: any) => boolean;
  onSaved: () => Promise<void>;
}> = ({ user, onAuthError, onSaved }) => {
  const { showToast } = useToast();

  // Password form
  const [pwd, setPwd] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPwd, setSavingPwd] = useState(false);

  // Email bind form
  const [email, setEmail] = useState(user.email || '');
  const [code, setCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [bindingEmail, setBindingEmail] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setEmail(user.email || '');
  }, [user.email]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const hasPassword = user.has_password !== false;
  const confirmMatches =
    pwd.confirmPassword.length > 0 && pwd.newPassword === pwd.confirmPassword;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwd.newPassword.length < 8) {
      showToast('新密码至少需要 8 位字符', 'error');
      return;
    }
    if (pwd.newPassword !== pwd.confirmPassword) {
      showToast('两次输入的新密码不一致', 'error');
      return;
    }
    setSavingPwd(true);
    try {
      const res = await updateCurrentUserPassword({
        old_password: hasPassword ? pwd.oldPassword : undefined,
        new_password: pwd.newPassword,
      });
      if (res?.access_token) {
        localStorage.setItem('access_token', res.access_token);
      }
      await onSaved();
      setPwd({ oldPassword: '', newPassword: '', confirmPassword: '' });
      showToast(res?.message || (hasPassword ? '密码已修改' : '初始密码设置成功'), 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '密码更新失败'), 'error');
      }
    } finally {
      setSavingPwd(false);
    }
  };

  const startCooldown = () => {
    setCooldown(60);
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setCooldown((c) => {
        if (c <= 1 && timerRef.current) {
          window.clearInterval(timerRef.current);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
  };

  const handleSendCode = async () => {
    const cleaned = email.trim();
    if (!cleaned || !cleaned.includes('@')) {
      showToast('请输入有效的邮箱地址', 'error');
      return;
    }
    setSendingCode(true);
    try {
      const res = await sendBindEmailCode(cleaned);
      showToast(res.message || '验证码已发送，请查收邮件', 'success');
      startCooldown();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '发送验证码失败'), 'error');
      }
    } finally {
      setSendingCode(false);
    }
  };

  const handleBindEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBindingEmail(true);
    try {
      await bindEmail({ email: email.trim(), code: code.trim() });
      await onSaved();
      setCode('');
      showToast('邮箱绑定已更新', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '邮箱绑定失败'), 'error');
      }
    } finally {
      setBindingEmail(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      {/* 密码管理 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex items-center gap-2 pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {hasPassword ? '修改登录密码' : '设置初始密码'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {hasPassword
                ? '修改密码后将自动刷新当前令牌并使其他旧设备会话失效'
                : '当前为邮箱验证码免密账号，设置密码后也可使用用户名+密码登录'}
            </p>
          </div>
        </div>

        <form onSubmit={handlePasswordSubmit} className="space-y-4">
          {hasPassword && (
            <div>
              <label
                htmlFor="security-old-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                当前密码
              </label>
              <PasswordInput
                id="security-old-password"
                required
                value={pwd.oldPassword}
                onChange={(e) => setPwd({ ...pwd, oldPassword: e.target.value })}
                placeholder="请输入当前密码"
                autoComplete="current-password"
              />
            </div>
          )}
          <div>
            <label
              htmlFor="security-new-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              新密码
            </label>
            <PasswordInput
              id="security-new-password"
              required
              minLength={8}
              value={pwd.newPassword}
              onChange={(e) => setPwd({ ...pwd, newPassword: e.target.value })}
              placeholder="建议 ≥ 12 位字符（后端最低 8 位）"
              autoComplete="new-password"
              aria-describedby="security-password-entropy"
            />
            <PasswordEntropyMeter id="security-password-entropy" password={pwd.newPassword} />
          </div>
          <div>
            <label
              htmlFor="security-confirm-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              确认新密码
            </label>
            <PasswordInput
              id="security-confirm-password"
              required
              minLength={8}
              value={pwd.confirmPassword}
              onChange={(e) => setPwd({ ...pwd, confirmPassword: e.target.value })}
              placeholder="再次输入新密码"
              autoComplete="new-password"
              aria-invalid={pwd.confirmPassword.length > 0 && !confirmMatches}
              aria-describedby={
                pwd.confirmPassword.length > 0 ? 'security-confirm-status' : undefined
              }
            />
            {pwd.confirmPassword.length > 0 && (
              <p
                id="security-confirm-status"
                data-testid="password-confirm-status"
                role="status"
                aria-live="polite"
                className={`mt-1.5 text-[11px] font-medium ${
                  confirmMatches
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {confirmMatches ? '两次输入的新密码一致' : '两次输入的新密码不一致'}
              </p>
            )}
          </div>
          <div className="pt-1">
            <button
              type="submit"
              disabled={savingPwd}
              className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {savingPwd ? '提交中…' : hasPassword ? '更新密码' : '设置初始密码'}
            </button>
          </div>
        </form>
      </div>

      {/* 邮箱换绑 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex items-center gap-2 pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <Mail className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {user.email ? '更换绑定邮箱' : '绑定安全邮箱'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              用于接收验证码登录、找回密码与重要通知
            </p>
          </div>
        </div>

        <div className="mb-4 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 shrink-0">当前邮箱</span>
          <span className="font-mono text-slate-800 dark:text-slate-100 truncate">
            {user.email || '未绑定'}
          </span>
        </div>

        <form onSubmit={handleBindEmail} className="space-y-4">
          <div>
            <label
              htmlFor="security-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              新邮箱地址
            </label>
            <input
              id="security-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={USER_INPUT_CLASS}
              placeholder="name@example.com"
            />
          </div>
          <div>
            <label
              htmlFor="security-email-code"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              邮箱验证码
            </label>
            <div className="flex gap-2">
              <input
                id="security-email-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className={`${USER_INPUT_CLASS} min-w-0 flex-1 font-mono tracking-[0.18em] sm:tracking-[0.25em]`}
                placeholder="6 位数字"
              />
              <button
                type="button"
                onClick={() => void handleSendCode()}
                disabled={sendingCode || cooldown > 0}
                className="shrink-0 px-3 sm:px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
              >
                {cooldown > 0 ? `${cooldown}s` : sendingCode ? '发送中…' : '发送验证码'}
              </button>
            </div>
          </div>
          <div className="pt-1">
            <button
              type="submit"
              disabled={bindingEmail}
              className="w-full py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {bindingEmail ? '验证并绑定中…' : user.email ? '确认更换邮箱' : '确认绑定邮箱'}
            </button>
          </div>
        </form>
      </div>

      {/* 本地浏览器学术资产安全提示卡 */}
      <div
        data-testid="research-os-passport-tip"
        className="lg:col-span-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-200/80 dark:border-sky-500/25 bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <HardDrive className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              本地浏览器学术资产安全提示
            </h3>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              学习星轨打卡、SM-2 闪卡、随文笔记、实验代码夹、架构蓝图与专栏认证证书采用本地优先存储。在切换设备、更换浏览器或清理缓存前，建议前往个人学术工作台导出{' '}
              <code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                devlog-research-os-passport.json
              </code>{' '}
              数字学术护照，以免本地数据丢失。
            </p>
          </div>
        </div>
        <Link
          to="/workspace"
          className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
        >
          <span>前往 /workspace 导出护照</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
};

export default SecurityTab;
