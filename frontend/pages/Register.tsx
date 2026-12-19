/**
 * 注册页面
 * 动态适配公开站点配置 registration_enabled 与 email_verification_required
 * 支持安全 ?redirect= 回跳与实时密码强度检测
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Lock } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import PasswordInput from '../components/PasswordInput';
import { PasswordEntropyMeter } from '../components/user/SecurityTab';
import { useAuth } from '../contexts/AuthContext';
import { sendRegisterCode } from '../api/auth';
import { getPublicSettings, PublicSiteSettings } from '../api/settings';
import { errorText } from '../utils/errors';
import { usePageMeta } from '../utils/pageMeta';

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

const Register: React.FC = () => {
  usePageMeta({
    title: '注册 · DevLog',
    description: '创建 DevLog 账号，参与技术文章创作、前沿 AI 论文精读与开放社区讨论。',
    canonicalPath: '/register',
  });

  const [searchParams] = useSearchParams();
  const safeRedirect = useMemo(
    () => getSafeRedirect(searchParams.get('redirect')),
    [searchParams],
  );
  const loginLink = safeRedirect
    ? `/login?redirect=${encodeURIComponent(safeRedirect)}`
    : '/login';

  const [settingsLoading, setSettingsLoading] = useState(true);
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [emailVerificationRequired, setEmailVerificationRequired] = useState(true);

  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const { register, isAuthenticated, isAdmin } = useAuth();
  const navigate = useNavigate();
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isAuthenticated) {
      navigate(safeRedirect || (isAdmin ? '/admin' : '/user'), { replace: true });
    }
  }, [isAuthenticated, isAdmin, navigate, safeRedirect]);

  useEffect(() => {
    let alive = true;
    getPublicSettings()
      .then((res) => {
        if (!alive) return;
        const s = res as PublicSettingsWithAuth;
        if (typeof s.registration_enabled === 'boolean') {
          setRegistrationEnabled(s.registration_enabled);
        }
        if (typeof s.email_verification_required === 'boolean') {
          setEmailVerificationRequired(s.email_verification_required);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setSettingsLoading(false);
      });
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

  const handleSendCode = async () => {
    setError('');
    setInfo('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('请输入正确的邮箱地址');
      return;
    }
    setSending(true);
    try {
      const res = await sendRegisterCode(trimmedEmail, username.trim() || undefined);
      setInfo(res.message || '验证码已发送，请查收邮件');
      setStep(2);
      startCooldown(res.expires_in ? Math.min(res.expires_in, 60) : 60);
    } catch (err: any) {
      setError(errorText(err, '验证码发送失败，请稍后重试'));
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('密码长度至少为 8 位字符');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }
    if (emailVerificationRequired && code.trim().length < 4) {
      setError('请填写邮箱验证码');
      return;
    }

    setLoading(true);
    try {
      await register({
        username: username.trim(),
        password,
        display_name: displayName.trim() || undefined,
        email: email.trim(),
        ...(emailVerificationRequired ? { code: code.trim() } : {}),
      });
      navigate(safeRedirect || '/user', { replace: true });
    } catch (err: any) {
      setError(errorText(err, '注册失败，请检查填写内容后重试'));
    } finally {
      setLoading(false);
    }
  };

  const subtitle = !registrationEnabled
    ? '当前站点暂未开放公开注册'
    : emailVerificationRequired
      ? step === 1
        ? '第 1 步：验证你的邮箱地址'
        : `第 2 步：完善账号信息（${email}）`
      : '创建个人账号，加入技术社区与创作空间';
  const confirmMatches = confirmPassword.length > 0 && password === confirmPassword;

  return (
    <AuthShell
      title="创建账号"
      subtitle={subtitle}
      footer={
        <div className="text-center text-xs text-slate-500 dark:text-slate-400">
          已有账号？{' '}
          <Link
            to={loginLink}
            className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
          >
            直接登录
          </Link>
        </div>
      }
    >
      {settingsLoading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-primary-500" />
          正在读取站点注册配置...
        </div>
      ) : !registrationEnabled ? (
        <div className="py-4 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              暂未开放新用户注册
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              管理员已暂时关闭注册通道。如已有账号，请直接返回登录页使用密码或邮箱验证码登录。
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <Link
              to={loginLink}
              className="inline-flex items-center justify-center rounded-lg bg-primary-500 hover:bg-primary-600 px-4 py-2 text-xs font-medium text-white transition-colors motion-reduce:transition-none"
            >
              前往登录
            </Link>
            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors motion-reduce:transition-none"
            >
              返回首页
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Stepper when email verification is enabled */}
          {emailVerificationRequired && (
            <div className="mb-6">
              <div className="flex items-center justify-between text-xs mb-2">
                <span
                  className={`font-medium ${
                    step === 1
                      ? 'text-primary-600 dark:text-primary-400'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  1. 验证邮箱
                </span>
                <span
                  className={`font-medium ${
                    step === 2
                      ? 'text-primary-600 dark:text-primary-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  2. 设置账号资料
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="h-1 rounded-full bg-primary-500" />
                <div
                  className={`h-1 rounded-full transition-colors motion-reduce:transition-none ${
                    step === 2 ? 'bg-primary-500' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              </div>
            </div>
          )}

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

          {emailVerificationRequired && step === 1 ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendCode();
              }}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  邮箱地址 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="reg-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="用于接收 6 位验证码（QQ / 163 / Gmail 等）"
                  autoComplete="email"
                  required
                  autoFocus
                />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  我们将向该邮箱发送 6 位数字验证码，10 分钟内有效。
                </p>
              </div>

              <button
                type="submit"
                disabled={sending}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
              >
                {sending && <Loader2 className="h-4 w-4 animate-spin" />}
                {sending ? '发送中...' : '发送验证码'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {!emailVerificationRequired && (
                <div>
                  <label
                    htmlFor="reg-email-direct"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    邮箱地址 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="reg-email-direct"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={INPUT_CLS}
                    placeholder="name@example.com"
                    autoComplete="email"
                    required
                    autoFocus
                  />
                </div>
              )}

              {emailVerificationRequired && (
                <div>
                  <label
                    htmlFor="reg-code"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    6 位邮箱验证码 <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="reg-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className={`${INPUT_CLS} font-mono tracking-[0.28em] tabular-nums`}
                      placeholder="000000"
                      maxLength={6}
                      required
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleSendCode}
                      disabled={sending || cooldown > 0}
                      className="shrink-0 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 tabular-nums transition-colors motion-reduce:transition-none"
                    >
                      {cooldown > 0 ? `${cooldown}s` : sending ? '发送中' : '重新发送'}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="reg-username"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  用户名 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="reg-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="3-30 位字母、数字、下划线或连字符"
                  autoComplete="username"
                  required
                  minLength={3}
                  maxLength={30}
                />
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  登录密码 <span className="text-rose-500">*</span>
                </label>
                <PasswordInput
                  id="reg-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="建议 ≥ 12 位字符（后端最低 8 位）"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  aria-describedby="reg-password-entropy"
                />
                <PasswordEntropyMeter id="reg-password-entropy" password={password} />
              </div>

              <div>
                <label
                  htmlFor="reg-confirm"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  确认密码 <span className="text-rose-500">*</span>
                </label>
                <PasswordInput
                  id="reg-confirm"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入密码"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  aria-invalid={confirmPassword.length > 0 && !confirmMatches}
                  aria-describedby={
                    confirmPassword.length > 0 ? 'reg-confirm-status' : undefined
                  }
                />
                {confirmPassword.length > 0 && (
                  <p
                    id="reg-confirm-status"
                    data-testid="password-confirm-status"
                    role="status"
                    aria-live="polite"
                    className={`mt-1.5 text-[11px] font-medium ${
                      confirmMatches
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {confirmMatches ? '两次输入的密码一致' : '两次输入的密码不一致'}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="reg-display-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  显示昵称{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">（选填）</span>
                </label>
                <input
                  id="reg-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="对外展示的名称，默认同用户名"
                  autoComplete="nickname"
                  maxLength={32}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? '正在创建账号...' : '完成注册'}
              </button>

              {emailVerificationRequired && (
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setError('');
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-1 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors motion-reduce:transition-none"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  更换邮箱地址
                </button>
              )}
            </form>
          )}
        </>
      )}
    </AuthShell>
  );
};

export default Register;
