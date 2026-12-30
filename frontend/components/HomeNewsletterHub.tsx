import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BookMarked,
  FileCode2,
  FlaskConical,
  FolderKanban,
  GitCompareArrows,
  Info,
  Layers,
  Microscope,
  Network,
  Radio,
  Rss,
  Sparkles,
} from 'lucide-react';
import { Icons } from './Icons';
import {
  BorderBeam,
  SpotlightCard,
  StatefulButton,
  type StatefulButtonStatus,
} from './motion';
import { subscribe } from '../api/subscribe';
import { prefetchArticleDetail } from '../api/articles';
import { prefetchHotspotDetail } from '../api/hotspots';
import { errorText } from '../utils/errors';

export interface NewsletterTagItem {
  id: number | string;
  name: string;
}

export interface NewsletterPreviewItem {
  id: number;
  title: string;
  badge?: string;
}

interface HomeNewsletterHubProps {
  tags: NewsletterTagItem[];
  featuredArticle?: NewsletterPreviewItem | null;
  featuredHotspot?: NewsletterPreviewItem | null;
}

const VALUE_PILLARS = [
  {
    icon: Sparkles,
    badge:
      'text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-500/15 border-sky-200/70 dark:border-sky-500/25',
    title: '前沿论文精读',
    desc: '公式推导与一手实验对照',
  },
  {
    icon: FileCode2,
    badge:
      'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200/70 dark:border-indigo-500/25',
    title: '工程实战与代码',
    desc: '推理加速与可运行脚手架',
  },
  {
    icon: Radio,
    badge:
      'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200/70 dark:border-emerald-500/25',
    title: '高信号周度情报',
    desc: '模型榜单变动与工具精选',
  },
] as const;

const PRIMARY_CHANNELS = [
  {
    to: '/articles',
    icon: Icons.FileText,
    label: '全部文章',
    accent: 'text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-500/15',
  },
  {
    to: '/hotspots',
    icon: Icons.TrendingUp,
    label: 'AI 热点',
    accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/15',
  },
  {
    to: '/briefings',
    icon: BookMarked,
    label: '精读周刊',
    accent: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/15',
  },
  {
    to: '/aihot',
    icon: Radio,
    label: 'AI 情报中心',
    accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15',
  },
  {
    to: '/workspace',
    icon: FolderKanban,
    label: '科研工作台',
    accent: 'text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-500/15',
  },
  {
    to: '/forum',
    icon: Icons.MessageSquare,
    label: '技术论坛',
    accent: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/15',
  },
] as const;

const SECONDARY_CHANNELS = [
  { to: '/constellation', icon: Network, label: '神经星图' },
  { to: '/lab', icon: FlaskConical, label: '算法实验室' },
  { to: '/inspector', icon: Microscope, label: '机制显微镜' },
  { to: '/compare', icon: GitCompareArrows, label: '架构对决' },
  { to: '/deck', icon: Layers, label: '记忆闪卡' },
  { to: '/observatory', icon: Activity, label: '工程观测台' },
  { to: '/digest', icon: Rss, label: '定制 RSS' },
  { to: '/prompts', icon: Icons.Bot, label: '提示词库' },
  { to: '/archives', icon: Icons.Archive, label: '技术栈归档' },
  { to: '/about', icon: Info, label: '关于与架构' },
] as const;

export const HomeNewsletterHub: React.FC<HomeNewsletterHubProps> = ({
  tags,
  featuredArticle,
  featuredHotspot,
}) => {
  const [subscribeEmail, setSubscribeEmail] = useState('');
  const [subscribing, setSubscribing] = useState(false);
  const [subscribeStatus, setSubscribeStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [subscribeMessage, setSubscribeMessage] = useState('');

  const handleSubscribe = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!subscribeEmail.trim()) return;
    setSubscribing(true);
    setSubscribeStatus('idle');
    try {
      const result = await subscribe(subscribeEmail);
      if (result.success) {
        setSubscribeStatus('success');
        setSubscribeMessage(result.message);
        setSubscribeEmail('');
      } else {
        setSubscribeStatus('error');
        setSubscribeMessage(result.message);
      }
    } catch (error: any) {
      setSubscribeStatus('error');
      setSubscribeMessage(errorText(error, '订阅失败'));
    } finally {
      setSubscribing(false);
    }
  };

  const buttonStatus: StatefulButtonStatus = subscribing ? 'loading' : subscribeStatus;

  return (
    <div
      data-testid="home-newsletter-bento"
      className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch min-w-0"
    >
      {/* Left (7-col): Cyber-Editorial Flagship Weekly Digest Subscription Card */}
      <div className="lg:col-span-7 relative rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] editorial-grid-bg overflow-hidden flex flex-col justify-between min-w-0 max-w-full">
        <BorderBeam duration={11} borderWidth={1.5} className="z-20" />
        {/* Top gradient hairline + subtle ambient glow */}
        <div
          aria-hidden="true"
          className="h-1 w-full bg-gradient-to-r from-primary-500 via-sky-400 to-indigo-500"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-primary-500/[0.04] via-transparent to-indigo-500/[0.04] dark:from-primary-500/[0.07] dark:to-indigo-500/[0.06]"
        />

        <div className="relative p-4 sm:p-6 space-y-4 sm:space-y-5 flex-1 flex flex-col justify-between min-w-0">
          <div className="space-y-4 min-w-0">
            {/* Masthead */}
            <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
              <div className="flex items-start gap-3 sm:gap-3.5 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary-500/15 via-sky-500/10 to-indigo-500/15 border border-primary-200/80 dark:border-primary-500/30 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0 shadow-sm">
                  <Icons.Mail className="w-5 h-5" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.1em] text-primary-600 dark:text-primary-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                    <span>DEVLOG WEEKLY · 每周日 20:00 发刊</span>
                  </div>
                  <h3 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
                    订阅《千禧 DevLog》AI 工程周刊
                  </h3>
                  <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed break-words">
                    每周精选 AI 前沿论文拆解、工程实战总结与开源工具测评，直达邮箱，拒绝噪音。
                  </p>
                </div>
              </div>

              <Link
                to="/briefings"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 hover:border-primary-300 dark:hover:border-primary-500/40 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
              >
                <BookMarked className="w-3 h-3 text-primary-500" />
                <span>往期周刊</span>
                <Icons.ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {/* 3-Column Editorial Value Pillars */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 min-w-0">
              {VALUE_PILLARS.map((pillar) => {
                const PillarIcon = pillar.icon;
                return (
                  <div
                    key={pillar.title}
                    className="rounded-xl border border-slate-200/75 dark:border-slate-800/90 bg-white/90 dark:bg-slate-900/70 px-3 py-2.5 flex items-start gap-2.5 min-w-0"
                  >
                    <span
                      className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${pillar.badge}`}
                    >
                      <PillarIcon className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {pillar.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 truncate">
                        {pillar.desc}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Issue Sample Preview Strip */}
            {(featuredArticle || featuredHotspot) && (
              <div className="rounded-xl border border-slate-200/75 dark:border-slate-800/85 bg-slate-50/80 dark:bg-slate-900/60 p-3 space-y-2 min-w-0">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono uppercase tracking-wider font-semibold text-slate-600 dark:text-slate-300">
                    近期入刊精选预览
                  </span>
                  <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                    LIVE SAMPLE
                  </span>
                </div>
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800/80">
                  {featuredArticle && (
                    <Link
                      to={`/articles/${featuredArticle.id}`}
                      onMouseEnter={() => prefetchArticleDetail(featuredArticle.id)}
                      className="group flex items-center justify-between gap-2 py-1.5 first:pt-0.5 last:pb-0 text-xs no-underline hover:no-underline min-w-0"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[10px] font-mono font-semibold shrink-0">
                          深文
                        </span>
                        <span className="text-slate-700 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 font-medium truncate transition-colors">
                          {featuredArticle.title}
                        </span>
                      </div>
                      <Icons.ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-primary-500 shrink-0 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  )}
                  {featuredHotspot && (
                    <Link
                      to={`/hotspots/${featuredHotspot.id}`}
                      onMouseEnter={() => prefetchHotspotDetail(featuredHotspot.id)}
                      className="group flex items-center justify-between gap-2 py-1.5 first:pt-0.5 last:pb-0 text-xs no-underline hover:no-underline min-w-0"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-primary-50 dark:bg-primary-500/15 border border-primary-200/70 dark:border-primary-500/30 text-primary-700 dark:text-primary-300 text-[10px] font-mono font-semibold shrink-0">
                          精读
                        </span>
                        <span className="text-slate-700 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 font-medium truncate transition-colors">
                          {featuredHotspot.title}
                        </span>
                      </div>
                      <Icons.ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-primary-500 shrink-0 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Unified Elevated Subscribe Form */}
          <form onSubmit={handleSubscribe} className="space-y-2.5 min-w-0">
            <div className="flex flex-col sm:flex-row gap-2 p-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-950/90 shadow-sm focus-within:border-primary-500 focus-within:ring-4 focus-within:ring-primary-500/10 transition-all min-w-0">
              <div className="relative flex-1 min-w-0 flex items-center">
                <Icons.Mail className="absolute left-3 w-4 h-4 text-slate-400 dark:text-slate-500 pointer-events-none" />
                <input
                  type="email"
                  value={subscribeEmail}
                  onChange={(e) => {
                    setSubscribeEmail(e.target.value);
                    if (subscribeStatus === 'error') setSubscribeStatus('idle');
                  }}
                  placeholder="输入您的邮箱地址，例如 dev@example.com"
                  aria-label="周刊订阅邮箱地址"
                  className="w-full min-w-0 pl-9 pr-3 py-2 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none"
                />
              </div>
              <StatefulButton
                type="submit"
                size="md"
                status={buttonStatus}
                disabled={subscribing || subscribeStatus === 'success'}
                loadingLabel="提交中"
                successLabel="已订阅"
                errorLabel="重试订阅"
                className="sm:min-w-[128px] h-[38px] rounded-lg shrink-0"
              >
                <Icons.Send className="w-4 h-4 shrink-0" />
                <span>立即订阅</span>
              </StatefulButton>
            </div>

            {subscribeStatus === 'error' && (
              <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-500/20 px-3 py-1.5 rounded-lg break-words">
                {subscribeMessage}
              </p>
            )}
            {subscribeStatus === 'success' && subscribeMessage && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/20 px-3 py-1.5 rounded-lg break-words">
                {subscribeMessage}
              </p>
            )}
          </form>
        </div>

        {/* Bottom Open-Protocol Feeds & Trust Strip */}
        <div className="relative px-4 sm:px-6 py-3 border-t border-slate-200/80 dark:border-slate-800/90 bg-slate-50/90 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="text-[11px] text-slate-400 dark:text-slate-500 mr-0.5">开放订阅源：</span>
            <a
              href="/feed.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
            >
              <Rss className="w-3 h-3 text-orange-500" />
              RSS
            </a>
            <a
              href="/atom.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
            >
              Atom
            </a>
            <a
              href="/feed.json"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
            >
              JSON
            </a>
            <Link
              to="/digest"
              className="inline-flex items-center px-2 py-0.5 rounded-md border border-primary-200/70 dark:border-primary-500/25 bg-primary-50/70 dark:bg-primary-500/10 text-[11px] font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100/70 dark:hover:bg-primary-500/20 no-underline hover:no-underline transition-colors"
            >
              定制过滤源
            </Link>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
            <Icons.Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            绝无垃圾邮件 · 随时一键退订
          </span>
        </div>
      </div>

      {/* Right (5-col): Balanced Tags + Hierarchical 16-Channel Hub */}
      <div className="lg:col-span-5 flex flex-col gap-4 min-w-0 max-w-full">
        {/* Card 1: Hot Tags */}
        <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 min-w-0">
          <div className="relative z-10 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Icons.Tags className="w-3.5 h-3.5 text-primary-500" />
                热门标签
              </h4>
              <Link
                to="/archives"
                className="text-[11px] font-medium text-slate-400 dark:text-slate-500 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
              >
                按时间归档 &rarr;
              </Link>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tags.length > 0 ? (
                tags.map((tag) => (
                  <Link
                    key={tag.id}
                    to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                    className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40 hover:bg-primary-50/50 dark:hover:bg-primary-500/10 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors max-w-full truncate"
                  >
                    <span className="text-primary-500/70 font-mono">#</span>
                    <span className="truncate">{tag.name}</span>
                  </Link>
                ))
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">暂无标签</span>
              )}
            </div>
          </div>
        </SpotlightCard>

        {/* Card 2: Hierarchical Channel Hub (6 Core + 10 Compact Chips = All 16 Routes) */}
        <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex-1 flex flex-col min-w-0">
          <div className="relative z-10 flex-1 flex flex-col justify-between gap-3.5 min-w-0">
            <div className="space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Icons.Link className="w-3.5 h-3.5 text-primary-500" />
                  频道入口
                </h4>
                <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                  16 CHANNELS
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {PRIMARY_CHANNELS.map((entry) => {
                  const EntryIcon = entry.icon;
                  return (
                    <Link
                      key={entry.to}
                      to={entry.to}
                      className="group flex items-center gap-2 px-2.5 py-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-primary-300 dark:hover:border-primary-500/40 hover:bg-white dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 no-underline hover:no-underline transition-all min-w-0"
                    >
                      <span
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${entry.accent}`}
                      >
                        <EntryIcon className="w-3.5 h-3.5" />
                      </span>
                      <span className="truncate group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                        {entry.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2 min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
                更多工具与模块
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SECONDARY_CHANNELS.map((entry) => {
                  const EntryIcon = entry.icon;
                  return (
                    <Link
                      key={entry.to}
                      to={entry.to}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/75 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-primary-300 dark:hover:border-primary-500/40 hover:bg-white dark:hover:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
                    >
                      <EntryIcon className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
                      <span>{entry.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
};
