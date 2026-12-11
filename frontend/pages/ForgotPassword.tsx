/**
 * 忘记密码页面 — 两步邮箱验证码自助重置密码
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import PasswordInput from '../components/PasswordInput';
import { resetPassword, sendResetCode } from '../api/auth';
import { useToast } from '../components/Toast';
import { errorText } from '../utils/errors';

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

const ForgotPassword: React.FC = () => {
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const navigate = useNavigate();
  const { showToast } = useToast();
  const timerRef = useRef<number | null>(null);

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
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('请输入正确的注册邮箱');
      return;
    }

    setSending(true);
    try {
      const res = await sendResetCode(trimmed);
      setInfo(res.message || '如果该邮箱已注册，验证码已发送，请查收');
      setStep(2);
      startCooldown(60);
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
      setError('新密码长度至少为 8 位字符');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }

    setLoading(true);
    try {
      await resetPassword({
        email: email.trim(),
        code: code.trim(),
        new_password: password,
      });
      showToast('密码已重置，请使用新密码登录', 'success');
      navigate('/login', { replace: true });
    } catch (err: any) {
      setError(errorText(err, '密码重置失败，请核对验证码后重试'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="找回密码"
      subtitle={
        step === 1
          ? '通过注册邮箱获取一次性验证码以重置密码'
          : `正在为 ${email} 设置新的登录密码`
      }
      footer={
        <div className="text-center text-xs text-slate-500 dark:text-slate-400">
          想起密码了？{' '}
          <Link
            to="/login"
            className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
          >
            返回登录
          </Link>
        </div>
      }
    >
      {/* Clean 2-step indicator */}
      <div className="mb-6">
        <div className="flex items-center justify-between text-xs mb-2">
          <span
            className={`font-medium ${
              step === 1
                ? 'text-primary-600 dark:text-primary-400'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            1. 验证注册邮箱
          </span>
          <span
            className={`font-medium ${
              step === 2
                ? 'text-primary-600 dark:text-primary-400'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            2. 设置新密码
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

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {info && !error && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2 rounded-lg border border-primary-200 dark:border-primary-900/70 bg-primary-50/80 dark:bg-primary-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-primary-700 dark:text-primary-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{info}</span>
        </div>
      )}

      {step === 1 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendCode();
          }}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="fp-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              注册邮箱 <span className="text-rose-500">*</span>
            </label>
            <input
              id="fp-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT_CLS}
              placeholder="输入账号绑定的邮箱地址"
              autoComplete="email"
              required
              autoFocus
            />
            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              为保护账号隐私，无论该邮箱是否已注册，系统均会返回统一的发送提示。
            </p>
          </div>

          <button
            type="submit"
            disabled={sending}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
          >
            {sending && <Loader2 className="h-4 w-4 animate-spin" />}
            {sending ? '发送中...' : '发送重置验证码'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="fp-code"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              6 位邮箱验证码 <span className="text-rose-500">*</span>
            </label>
            <div className="flex gap-2">
              <input
                id="fp-code"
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

          <div>
            <label
              htmlFor="fp-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              新密码 <span className="text-rose-500">*</span>
            </label>
            <PasswordInput
              id="fp-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 8 位字符"
              autoComplete="new-password"
              required
              minLength={8}
              showStrength
            />
          </div>

          <div>
            <label
              htmlFor="fp-confirm"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              确认新密码 <span className="text-rose-500">*</span>
            </label>
            <PasswordInput
              id="fp-confirm"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="再次输入新密码"
              autoComplete="new-password"
              required
              minLength={8}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? '正在重置...' : '确认重置密码'}
          </button>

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
        </form>
      )}
    </AuthShell>
  );
};

export default ForgotPassword;
