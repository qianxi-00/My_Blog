/**
 * 个人中心 Tab 7: 账号与安全（PasswordInput 改密 + 验证码绑定/换绑邮箱）
 */
import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, Mail } from 'lucide-react';
import PasswordInput from '../PasswordInput';
import { useToast } from '../Toast';
import { UserSession } from '../../contexts/AuthContext';
import { bindEmail, sendBindEmailCode, updateCurrentUserPassword } from '../../api/users';
import { errorText } from '../../utils/errors';
import { USER_INPUT_CLASS } from './UserShared';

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
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                当前密码
              </label>
              <PasswordInput
                required
                value={pwd.oldPassword}
                onChange={(e) => setPwd({ ...pwd, oldPassword: e.target.value })}
                placeholder="请输入当前密码"
                autoComplete="current-password"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              新密码
            </label>
            <PasswordInput
              required
              minLength={8}
              showStrength
              value={pwd.newPassword}
              onChange={(e) => setPwd({ ...pwd, newPassword: e.target.value })}
              placeholder="至少 8 位字符"
              autoComplete="new-password"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              确认新密码
            </label>
            <PasswordInput
              required
              minLength={8}
              value={pwd.confirmPassword}
              onChange={(e) => setPwd({ ...pwd, confirmPassword: e.target.value })}
              placeholder="再次输入新密码"
              autoComplete="new-password"
            />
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
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              新邮箱地址
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={USER_INPUT_CLASS}
              placeholder="name@example.com"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              邮箱验证码
            </label>
            <div className="flex gap-2">
              <input
                type="text"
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
    </div>
  );
};

export default SecurityTab;
