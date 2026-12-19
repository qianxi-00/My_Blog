/**
 * 统一登录页面
 * 支持「密码登录（用户名或邮箱）」与「邮箱免密登录（6 位验证码 / 自动建号）」
 * 支持安全 ?redirect= 回跳（仅允许站内相对路径）
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, KeyRound, Loader2, Mail } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import PasswordInput from '../components/PasswordInput';
import { useAuth } from '../contexts/AuthContext';
import { sendLoginCode } from '../api/auth';
import { getPublicSettings, PublicSiteSettings } from '../api/settings';
import { errorText } from '../utils/errors';
import { usePageMeta } from '../utils/pageMeta';

type LoginTab = 'password' | 'otp';

type PublicSettingsWithAuth = PublicSiteSettings & {
  registration_enabled?: boolean;
  email_verification_required?: boolean;
};

const getSafeRedirect = (raw: string | null): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return null;
  }
  return trimmed;
};

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

const Login: React.FC = () => {
  usePageMeta({
    title: '登录 · DevLog',
    description: '登录 DevLog 账号，支持密码登录与邮箱验证码一键免密登录。',
    canonicalPath: '/login',
  });

  const [searchParams] = useSearchParams();
  const safeRedirect = useMemo(
    () => getSafeRedirect(searchParams.get('redirect')),
    [searchParams],
  );
  const registerLink = safeRedirect
    ? `/register?redirect=${encodeURIComponent(safeRedirect)}`
    : '/register';

  const [tab, setTab] = useState<LoginTab>('password');

  // 密码登录状态
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // 邮箱免密登录状态
  const [otpEmail, setOtpEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [info, setInfo] = useState('');
  const timerRef = useRef<number | null>(null);

  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { login, loginWithCode, isAuthenticated, isAdmin } = useAuth();
  const navigate = useNavigate();

  // 已登录直接跳转
  useEffect(() => {
    if (isAuthenticated) {
      navigate(safeRedirect || (isAdmin ? '/admin' : '/user'), { replace: true });
    }
  }, [isAuthenticated, isAdmin, navigate, safeRedirect]);

  // 读取公开注册开关，用于免密提示文案
  useEffect(() => {
    let alive = true;
    getPublicSettings()
      .then((res) => {
        if (!alive) return;
        const s = res as PublicSettingsWithAuth;
        if (typeof s.registration_enabled === 'boolean') {
          setRegistrationEnabled(s.registration_enabled);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const startCooldown = (seconds = 60) => {
    setCooldown(seconds);
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          if (timerRef.current) window.clearInterval(timerRef.current);
          timerRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const resolveDestination = (role?: string) => {
    if (safeRedirect) return safeRedirect;
    return role === 'admin' || role === 'super_admin' ? '/admin' : '/user';
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const user = await login({ username: username.trim(), password });
      navigate(resolveDestination(user?.role), { replace: true });
    } catch (err: any) {
      setError(errorText(err, '登录失败，请检查用户名/邮箱与密码'));
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async () => {
    setError('');
    setInfo('');
    const trimmed = otpEmail.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('请输入有效的邮箱地址');
      return;
    }
    setSendingCode(true);
    try {
      const res = await sendLoginCode(trimmed);
      setInfo(res.message || '登录验证码已发送，请查收邮件');
      startCooldown(60);
    } catch (err: any) {
      setError(errorText(err, '验证码发送失败，请稍后重试'));
    } finally {
      setSendingCode(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmedEmail = otpEmail.trim();
    const trimmedCode = otpCode.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('请输入有效的邮箱地址');
      return;
    }
    if (trimmedCode.length < 4) {
      setError('请输入 6 位邮箱验证码');
      return;
    }

    setLoading(true);
    try {
      const user = await loginWithCode({ email: trimmedEmail, code: trimmedCode });
      navigate(resolveDestination(user?.role), { replace: true });
    } catch (err: any) {
      setError(errorText(err, '验证码校验失败，请检查后重试'));
    } finally {
      setLoading(false);
    }
  };

  const switchTab = (next: LoginTab) => {
    setTab(next);
    setError('');
    setInfo('');
  };

  return (
    <AuthShell
      title="登录账号"
      subtitle="选择密码登录或通过邮箱验证码一键免密登录"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>
            还没有账号？{' '}
            <Link
              to={registerLink}
              className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
            >
              立即注册
            </Link>
          </span>
          <Link
            to="/admin/login"
            className="text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors motion-reduce:transition-none"
          >
            管理员入口
          </Link>
        </div>
      }
    >
      {/* Segmented tabs */}
      <div
        role="tablist"
        aria-label="登录方式"
        className="grid grid-cols-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950/70 p-1 mb-6"
      >
        <button
          id="login-tab-password"
          type="button"
          role="tab"
          aria-selected={tab === 'password'}
          aria-controls="login-panel-password"
          onClick={() => switchTab('password')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition-colors motion-reduce:transition-none ${
            tab === 'password'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          密码登录
        </button>
        <button
          id="login-tab-otp"
          type="button"
          role="tab"
          aria-selected={tab === 'otp'}
          aria-controls="login-panel-otp"
          onClick={() => switchTab('otp')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition-colors motion-reduce:transition-none ${
            tab === 'otp'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          邮箱免密登录
        </button>
      </div>

      {/* Feedback alerts */}
      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {info && !error && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-start gap-2 rounded-lg border border-primary-200 dark:border-primary-900/70 bg-primary-50/80 dark:bg-primary-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-primary-700 dark:text-primary-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{info}</span>
        </div>
      )}

      {tab === 'password' ? (
        <form
          id="login-panel-password"
          role="tabpanel"
          aria-labelledby="login-tab-password"
          onSubmit={handlePasswordSubmit}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="login-username"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              用户名或邮箱
            </label>
            <input
              id="login-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={INPUT_CLS}
              placeholder="请输入用户名或注册邮箱"
              autoComplete="username"
              required
              autoFocus
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                密码
              </label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
              >
                忘记密码？
              </Link>
            </div>
            <PasswordInput
              id="login-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
              autoComplete="current-password"
              required
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? '正在登录...' : '登录'}
          </button>
        </form>
      ) : (
        <form
          id="login-panel-otp"
          role="tabpanel"
          aria-labelledby="login-tab-otp"
          onSubmit={handleOtpSubmit}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="login-otp-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              邮箱地址
            </label>
            <input
              id="login-otp-email"
              type="email"
              value={otpEmail}
              onChange={(e) => setOtpEmail(e.target.value)}
              className={INPUT_CLS}
              placeholder="name@example.com"
              autoComplete="email"
              required
              autoFocus
            />
          </div>

          <div>
            <label
              htmlFor="login-otp-code"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              6 位邮箱验证码
            </label>
            <div className="flex gap-2">
              <input
                id="login-otp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className={`${INPUT_CLS} font-mono tracking-[0.28em] tabular-nums`}
                placeholder="000000"
                maxLength={6}
                required
              />
              <button
                type="button"
                onClick={handleSendOtp}
                disabled={sendingCode || cooldown > 0 || !otpEmail.trim()}
                className="shrink-0 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed tabular-nums transition-colors motion-reduce:transition-none"
              >
                {sendingCode ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : cooldown > 0 ? (
                  `${cooldown}s 后重试`
                ) : (
                  '获取验证码'
                )}
              </button>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {registrationEnabled
              ? '未注册的邮箱在站点开放注册期间，验证通过后将自动为您创建账号并登录。'
              : '站点当前未开放新用户注册，仅支持已注册邮箱免密登录。'}
          </p>

          <button
            type="submit"
            disabled={loading || otpCode.length < 4}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? '正在验证...' : '验证并登录'}
          </button>
        </form>
      )}
    </AuthShell>
  );
};

export default Login;
