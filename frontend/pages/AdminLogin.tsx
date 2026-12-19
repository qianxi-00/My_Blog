/**
 * 管理员登录页面
 * 仅允许 admin / super_admin 角色进入，保留 denied.current 防误重定向守卫，完整暗色模式适配。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import PasswordInput from '../components/PasswordInput';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

const AdminLogin: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // 本次登录被判为「非管理员」后，阻止 useEffect 重定向冲掉错误提示
  const denied = useRef(false);
  const { login, logout, isAuthenticated, isAdmin } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '后台登录 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  // 已登录且是管理员 -> 进后台；已登录但不是管理员 -> 回用户中心
  useEffect(() => {
    if (isAuthenticated && !denied.current) {
      navigate(isAdmin ? '/admin' : '/user', { replace: true });
    }
  }, [isAuthenticated, isAdmin, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const session = await login({ username: username.trim(), password });
      denied.current = true;
      if (!session || (session.role !== 'admin' && session.role !== 'super_admin')) {
        await logout();
        setError('该账号不是管理员账号，请前往普通用户登录入口');
        return;
      }
      navigate('/admin', { replace: true });
    } catch (err: any) {
      setError(errorText(err, '登录失败，请检查用户名与密码'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      adminMode
      title="管理后台登录"
      subtitle="使用管理员或超级管理员凭据进入 DevLog 控制台"
      footer={
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <Link
            to="/login"
            className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
          >
            前往普通用户登录
          </Link>
          <Link
            to="/forgot-password"
            className="text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors motion-reduce:transition-none"
          >
            忘记密码？
          </Link>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label
            htmlFor="admin-username"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            管理员账号或邮箱
          </label>
          <input
            id="admin-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className={INPUT_CLS}
            placeholder="请输入管理员用户名或邮箱"
            autoComplete="username"
            required
            autoFocus
          />
        </div>

        <div>
          <label
            htmlFor="admin-password"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            密码
          </label>
          <PasswordInput
            id="admin-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入管理员密码"
            autoComplete="current-password"
            required
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-primary-500 dark:hover:bg-primary-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {loading ? '正在验证权限...' : '登录控制台'}
        </button>
      </form>
    </AuthShell>
  );
};

export default AdminLogin;
