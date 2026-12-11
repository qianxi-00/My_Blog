/**
 * AuthShell — Linear / Technical Editorial 风格认证页公共外壳
 * 桌面端左右分栏（左：站点宣言与三大核心模块；右：高对比度表单工作区）；移动端自动退化为紧凑单列。
 */
import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Layers,
  MessagesSquare,
  Moon,
  Radar,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

export interface AuthShellProps {
  title: string;
  subtitle?: string;
  adminMode?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const PUBLIC_PILLARS = [
  {
    icon: BookOpen,
    title: '深度专栏与论文精读',
    desc: '系统化工程实践笔记与每日 arXiv 前沿论文结构化拆解。',
  },
  {
    icon: Radar,
    title: '实时 AI 情报中心',
    desc: '聚合精选行业动态、48 小时事件脉络、额度监控与模型能力榜。',
  },
  {
    icon: MessagesSquare,
    title: '开放技术社区',
    desc: '支持 Markdown 代码探讨、最佳回答采纳、点赞互动与站内通知。',
  },
];

const ADMIN_PILLARS = [
  {
    icon: ShieldCheck,
    title: '内容与社区治理',
    desc: '统一审核文章投稿、评论、Prompt 资产与社区举报工单。',
  },
  {
    icon: Activity,
    title: '高产流水线监控',
    desc: '实时追踪每日 42 篇热点任务队列、选题池库存与失败重排。',
  },
  {
    icon: Layers,
    title: '系统健康与诊断',
    desc: '查看数据库预渲染覆盖率、全站缓存刷新与 SMTP 邮件连通性。',
  },
];

const BrandMark: React.FC<{ adminMode?: boolean }> = ({ adminMode }) => (
  <span className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold text-sm tracking-tight select-none">
    Q
    <span
      aria-hidden="true"
      className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-white dark:ring-slate-900 ${
        adminMode ? 'bg-amber-500' : 'bg-primary-500'
      }`}
    />
  </span>
);

const AuthShell: React.FC<AuthShellProps> = ({
  title,
  subtitle,
  adminMode = false,
  children,
  footer,
}) => {
  const { theme, toggleTheme } = useTheme();
  const pillars = adminMode ? ADMIN_PILLARS : PUBLIC_PILLARS;

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors motion-reduce:transition-none">
      {/* Desktop Left Editorial Panel */}
      <aside className="hidden lg:flex lg:col-span-5 relative flex-col justify-between p-10 xl:p-14 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 overflow-hidden">
        {/* Subtle hairline dot surface texture */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.45] dark:opacity-[0.22]"
          style={{
            backgroundImage:
              'radial-gradient(rgba(100, 116, 139, 0.28) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary-500/40 to-transparent"
        />

        {/* Brand header */}
        <div className="relative flex items-center justify-between gap-3">
          <Link to="/" className="inline-flex items-center gap-3 group">
            <BrandMark adminMode={adminMode} />
            <div className="leading-tight">
              <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-50 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors motion-reduce:transition-none">
                千禧的博客
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                DevLog · Technical Editorial
              </div>
            </div>
          </Link>

          {adminMode && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              管理后台
            </span>
          )}
        </div>

        {/* Editorial statement & 3 pillars */}
        <div className="relative my-auto py-10 max-w-md">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${adminMode ? 'bg-amber-500' : 'bg-primary-500'}`}
            />
            {adminMode ? '受限控制台访问入口' : 'DevLog 统一账号体系'}
          </div>

          <h2 className="mt-5 text-2xl xl:text-[28px] font-semibold tracking-tight leading-snug text-slate-900 dark:text-slate-50">
            {adminMode
              ? '面向内容、社区与高产流水线的统一治理工作台'
              : '面向开发者的技术写作、前沿论文与社区协作空间'}
          </h2>

          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            原创技术文章 · 每日 AI 论文精读 · 实时 AI 情报 · 开源技术社区
          </p>

          <ul className="mt-8 space-y-4">
            {pillars.map((item) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.title}
                  className="flex items-start gap-3.5 rounded-xl border border-slate-200/70 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-950/50 p-3.5"
                >
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-primary-600 dark:text-primary-400">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.title}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {item.desc}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Footer metadata + Theme toggle */}
        <div className="relative flex items-center justify-between gap-4 pt-6 border-t border-slate-200/70 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono">blog.qianxi7988.me</span>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-white transition-colors motion-reduce:transition-none"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400" />
                浅色模式
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-slate-500" />
                深色模式
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Right Form Panel */}
      <main className="lg:col-span-7 flex flex-col justify-between min-h-screen px-4 py-5 sm:px-8 sm:py-8 page-enter">
        {/* Top utility bar */}
        <div className="flex items-center justify-between gap-3 w-full max-w-xl mx-auto lg:max-w-none">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors motion-reduce:transition-none"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回首页
          </Link>

          <div className="flex items-center gap-2 lg:hidden">
            <Link to="/" className="inline-flex items-center gap-2 mr-1">
              <BrandMark adminMode={adminMode} />
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                千禧的博客
              </span>
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 transition-colors motion-reduce:transition-none"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </button>
          </div>
        </div>

        {/* Centered form workspace */}
        <div className="w-full max-w-[440px] mx-auto my-auto py-6 sm:py-8">
          <div className="mb-6">
            {adminMode && (
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-md border border-amber-200/90 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                管理员专用入口
              </div>
            )}
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-1.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                {subtitle}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 shadow-sm shadow-slate-900/[0.03] dark:shadow-none">
            {children}
          </div>

          {footer && <div className="mt-5">{footer}</div>}
        </div>

        {/* Bottom balance note on mobile */}
        <div className="text-center text-[11px] text-slate-400 dark:text-slate-600 lg:text-right">
          DevLog · 原创技术文章 · AI 情报与技术社区
        </div>
      </main>
    </div>
  );
};

export default AuthShell;
