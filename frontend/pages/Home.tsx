import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Flame, Hash, Radio, RefreshCw } from 'lucide-react';
import { Icons } from '../components/Icons';
import { Button, EmptyState } from '../components/Shared';
import { CardSkeleton } from '../components/Skeleton';
import { HomeQuotaResetsSection } from '../components/QuotaResetCards';
import { prefetchArticleDetail } from '../api/articles';
import { prefetchHotspotDetail } from '../api/hotspots';
import { useSiteBootstrap } from '../contexts/SiteBootstrapContext';
import { getFileUrl } from '../api/config';
import { subscribe } from '../api/subscribe';
import { errorText } from '../utils/errors';

const AIHOT_QUICK_TABS = [
  { label: '精选动态', to: '/aihot/feed', icon: Radio },
  { label: '48h 热点榜', to: '/aihot/hot', icon: Flame },
  { label: '主题追踪', to: '/aihot/topics', icon: Hash },
  { label: '模型榜', to: '/aihot/leaderboard', icon: BarChart3 },
  { label: '额度重置', to: '/aihot/resets', icon: RefreshCw },
] as const;

const Home: React.FC = () => {
  const {
    articles,
    hotspots: latestHotspots,
    tags,
    settings,
    loading,
  } = useSiteBootstrap();

  // 订阅状态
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

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 md:py-14 space-y-8 sm:space-y-12 route-stagger">
      {/* Modern Technical Editorial Hero */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-5 sm:p-8 md:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6 md:gap-8">
          <div className="flex-1 min-w-0 space-y-4 sm:space-y-5">
            <div className="inline-flex items-center gap-2 text-[11px] sm:text-xs font-mono uppercase tracking-[0.1em] sm:tracking-[0.14em] text-slate-500 dark:text-slate-400 max-w-full">
              <span className="w-1.5 h-1.5 rounded-full bg-primary-500 shrink-0" />
              <span className="truncate">DEVLOG · AI ENGINEERING &amp; RESEARCH</span>
            </div>

            <div className="space-y-2.5 sm:space-y-3">
              <h1 className="text-2xl sm:text-4xl md:text-[2.75rem] font-bold tracking-tight text-slate-900 dark:text-white leading-[1.2] sm:leading-[1.15] break-words">
                你好，我是
                <span className="text-primary-600 dark:text-primary-400">千禧</span>
                <span className="text-slate-300 dark:text-slate-700 font-normal"> / </span>
                <span className="text-slate-700 dark:text-slate-300 font-semibold text-xl sm:text-3xl md:text-[2rem]">
                  AI 工程与论文笔记
                </span>
              </h1>
              <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 leading-7 max-w-2xl">
                {settings?.site_description ||
                  '专注于 AI 大模型研发与应用实践，持续记录原创工程文章、每日 arXiv 论文深度解读与实时 AI 行业情报。'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 pt-1">
              <Link to="/articles" className="no-underline hover:no-underline">
                <Button size="md">
                  <Icons.BookOpen className="w-4 h-4" />
                  阅读文章
                </Button>
              </Link>
              <Link to="/aihot" className="no-underline hover:no-underline">
                <Button size="md" variant="outline">
                  <Radio className="w-4 h-4 text-primary-500" />
                  AI 情报中心
                </Button>
              </Link>
              <Link to="/hotspots" className="no-underline hover:no-underline">
                <Button size="md" variant="outline">
                  <Icons.TrendingUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  AI 热点解读
                </Button>
              </Link>

              {(settings?.contact?.github || settings?.contact?.twitter) && (
                <div className="flex items-center gap-2 sm:pl-2 sm:ml-1 sm:border-l border-slate-200/80 dark:border-slate-800">
                  {settings?.contact?.github && (
                    <a
                      href={settings.contact.github}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="GitHub"
                      className="w-9 h-9 rounded-lg border border-slate-200/80 dark:border-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 transition-colors no-underline hover:no-underline"
                    >
                      <Icons.Github className="w-4 h-4" />
                    </a>
                  )}
                  {settings?.contact?.twitter && (
                    <a
                      href={settings.contact.twitter}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Twitter"
                      className="w-9 h-9 rounded-lg border border-slate-200/80 dark:border-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 hover:border-slate-300 dark:hover:border-slate-700 transition-colors no-underline hover:no-underline"
                    >
                      <Icons.Twitter className="w-4 h-4" />
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Author Avatar with Crisp Hairline Ring */}
          <div className="flex items-center md:flex-col gap-4 md:gap-3 shrink-0">
            <div className="w-20 h-20 sm:w-28 sm:h-28 md:w-36 md:h-36 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-200/90 dark:ring-slate-800 p-1 shrink-0">
              <div className="w-full h-full rounded-xl overflow-hidden bg-slate-900 dark:bg-slate-800 flex items-center justify-center">
                {settings?.admin_avatar ? (
                  <img
                    src={getFileUrl(settings.admin_avatar)}
                    alt="千禧头像"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-3xl sm:text-4xl font-bold text-white select-none">千</span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap md:justify-center gap-1.5 min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                <Icons.Code className="w-3 h-3 text-primary-500" />
                系统工程
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                <Icons.Bot className="w-3 h-3 text-primary-500" />
                大模型研究
              </span>
            </div>
          </div>
        </div>

        {/* Compact Live Stat Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-slate-200/80 dark:border-slate-800 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
          <Link
            to="/articles"
            className="min-w-0 px-4 sm:px-5 py-3 sm:py-3.5 hover:bg-white dark:hover:bg-slate-900/70 transition-colors no-underline hover:no-underline group"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">精选文章</div>
            <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
              <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                {loading ? '—' : articles.length}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                最新置顶 &rarr;
              </span>
            </div>
          </Link>

          <Link
            to="/hotspots"
            className="min-w-0 px-4 sm:px-5 py-3 sm:py-3.5 hover:bg-white dark:hover:bg-slate-900/70 transition-colors no-underline hover:no-underline group"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">最新热点</div>
            <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
              <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                {loading ? '—' : latestHotspots.length}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                每日精读 &rarr;
              </span>
            </div>
          </Link>

          <Link
            to="/aihot"
            className="min-w-0 px-4 sm:px-5 py-3 sm:py-3.5 hover:bg-white dark:hover:bg-slate-900/70 transition-colors no-underline hover:no-underline group"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">AI 情报视图</div>
            <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
              <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums shrink-0">6</span>
              <span className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                实时聚合 &rarr;
              </span>
            </div>
          </Link>

          <Link
            to="/archives"
            className="min-w-0 px-4 sm:px-5 py-3 sm:py-3.5 hover:bg-white dark:hover:bg-slate-900/70 transition-colors no-underline hover:no-underline group"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">技术主题标签</div>
            <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
              <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                {loading ? '—' : tags.length}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                按栈归档 &rarr;
              </span>
            </div>
          </Link>
        </div>
      </section>

      {/* AI 情报速览 + 额度重置监控 */}
      <section className="space-y-4">
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 shrink-0">
              <Radio className="w-3.5 h-3.5" />
              AI 情报速览
            </span>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 line-clamp-2 sm:truncate">
              多源实时动态流、48h 事件榜、模型参数定价对比与额度重置监控一站直达
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0">
            {AIHOT_QUICK_TABS.map((item) => {
              const TabIcon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
                >
                  <TabIcon className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                  {item.label}
                </Link>
              );
            })}
            <Link
              to="/aihot"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-500/10 transition-colors no-underline hover:no-underline"
            >
              进入情报中心
              <Icons.ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        <HomeQuotaResetsSection />
      </section>

      {/* Latest Articles */}
      <section>
        <div className="flex items-center justify-between mb-5 sm:mb-6 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Icons.FileText className="w-4 h-4 text-primary-500" />
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              最新发布
            </h2>
          </div>
          <Link
            to="/articles"
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
          >
            浏览全部文章
            <Icons.ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, idx) => (
              <CardSkeleton key={idx} />
            ))}
          </div>
        ) : articles.length === 0 ? (
          <EmptyState
            icon={<Icons.FileText className="w-5 h-5" />}
            title="暂无已发布文章"
            description="稍后再来查看最新技术文章"
          />
        ) : (
          <div className="space-y-4">
            {articles.map((article, idx) => (
              <article
                key={article.id}
                onMouseEnter={() => prefetchArticleDetail(article.id)}
                onFocus={() => prefetchArticleDetail(article.id)}
                className="cv-auto group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 transition-colors duration-150 p-4 sm:p-5 flex flex-col md:flex-row gap-4 sm:gap-5 min-w-0"
              >
                <Link
                  to={`/articles/${article.id}`}
                  className="md:w-64 lg:w-72 aspect-[16/10] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 relative shrink-0 block no-underline hover:no-underline"
                >
                  {article.cover_image ? (
                    <img
                      src={getFileUrl(article.cover_image)}
                      alt={article.title}
                      loading={idx < 2 ? 'eager' : 'lazy'}
                      decoding="async"
                      fetchPriority={idx < 2 ? 'high' : undefined}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="w-full h-full bg-slate-100 dark:bg-slate-800/90 flex flex-col items-center justify-center gap-1 text-slate-400 dark:text-slate-500">
                      <span className="text-2xl font-bold text-slate-600 dark:text-slate-300 select-none">
                        {(article.category || '文').charAt(0)}
                      </span>
                      <span className="text-[11px] font-mono uppercase tracking-wider">
                        {article.category || 'NOTE'}
                      </span>
                    </div>
                  )}
                  <span className="absolute top-2.5 left-2.5 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm px-2 py-0.5 rounded-md text-[11px] font-medium text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-800">
                    {article.category || '其它'}
                  </span>
                </Link>

                <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mb-2 tabular-nums">
                      <span>
                        {article.published_at
                          ? new Date(article.published_at).toLocaleDateString('zh-CN')
                          : ''}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">/</span>
                      <span>{article.read_time_minutes || 5} min 阅读</span>
                      <span className="text-slate-300 dark:text-slate-700">/</span>
                      <span className="inline-flex items-center gap-1">
                        <Icons.Eye className="w-3.5 h-3.5 text-slate-400" />
                        {article.view_count}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Icons.Heart className="w-3.5 h-3.5 text-slate-400" />
                        {article.like_count}
                      </span>
                    </div>

                    <h3 className="text-base sm:text-xl font-semibold text-slate-900 dark:text-white tracking-tight leading-snug mb-2 break-words">
                      <Link
                        to={`/articles/${article.id}`}
                        className="text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 no-underline hover:no-underline transition-colors"
                      >
                        {article.title}
                      </Link>
                    </h3>

                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 mb-4">
                      {article.summary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      {article.tags.map((tag) => (
                        <Link
                          key={tag.id}
                          to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                          className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 hover:text-primary-600 dark:hover:text-primary-400 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 no-underline hover:no-underline transition-colors"
                        >
                          #{tag.name}
                        </Link>
                      ))}
                    </div>
                    <Link
                      to={`/articles/${article.id}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 dark:text-primary-400 no-underline hover:no-underline shrink-0"
                    >
                      阅读全文
                      <Icons.ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Latest Hotspots */}
      <section>
        <div className="flex items-center justify-between mb-5 sm:mb-6 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Icons.TrendingUp className="w-4 h-4 text-primary-500" />
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              最新热点
            </h2>
          </div>
          <Link
            to="/hotspots"
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
          >
            查看热点频道
            <Icons.ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, idx) => (
              <CardSkeleton key={idx} />
            ))}
          </div>
        ) : latestHotspots.length === 0 ? (
          <EmptyState
            icon={<Icons.TrendingUp className="w-5 h-5" />}
            title="暂无最新热点"
            description="每日 AI 论文与开源项目解读将自动更新"
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {latestHotspots.slice(0, 8).map((item, index) => (
              <Link
                key={item.id}
                to={`/hotspots/${item.id}`}
                onMouseEnter={() => prefetchHotspotDetail(item.id)}
                onFocus={() => prefetchHotspotDetail(item.id)}
                className="cv-auto group card-lift rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 p-4 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0"
              >
                <div className="space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {index < 3 && (
                        <span className="px-1.5 py-0.5 rounded font-semibold tabular-nums bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 shrink-0">
                          0{index + 1}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium truncate">
                        {item.primary_category || '未分类'}
                      </span>
                    </div>
                    <span className="text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {item.published_at
                        ? new Date(item.published_at).toLocaleDateString('zh-CN')
                        : item.topic_date}
                    </span>
                  </div>

                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                    {item.title}
                  </h3>

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-3">
                    {item.summary || '暂无摘要'}
                  </p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {(item.tags || []).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {(item.tags || []).slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="px-1.5 py-0.5 rounded text-[11px] bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400 truncate max-w-[110px]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                    <span>来源 {item.source_count || 0}</span>
                    <span className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400">
                      详情
                      <Icons.ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Bottom Section: Newsletter + Tags & Quick Links */}
      <section className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Newsletter Subscription */}
        <div className="lg:col-span-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 flex flex-col justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-lg bg-primary-50 dark:bg-primary-500/10 border border-primary-200/70 dark:border-primary-500/20 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
              <Icons.Mail className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">周刊订阅</h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed max-w-lg">
                每周精选 AI 前沿论文拆解、工程实战总结与开源工具测评，直达邮箱，拒绝噪音。
              </p>
            </div>
          </div>

          <form onSubmit={handleSubscribe} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Icons.Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-slate-500" />
                <input
                  type="email"
                  value={subscribeEmail}
                  onChange={(e) => setSubscribeEmail(e.target.value)}
                  placeholder="输入您的邮箱地址..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 transition-colors"
                />
              </div>
              <Button
                type="submit"
                size="md"
                disabled={subscribing || subscribeStatus === 'success'}
                className="sm:min-w-[120px] h-[42px]"
              >
                {subscribing ? (
                  <Icons.RefreshCw className="w-4 h-4 animate-spin" />
                ) : subscribeStatus === 'success' ? (
                  <Icons.Check className="w-4 h-4" />
                ) : (
                  <Icons.Send className="w-4 h-4" />
                )}
                {subscribing ? '提交中' : subscribeStatus === 'success' ? '已订阅' : '立即订阅'}
              </Button>
            </div>

            {subscribeStatus === 'error' && (
              <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-500/20 px-3 py-1.5 rounded-lg">
                {subscribeMessage}
              </p>
            )}
            {subscribeStatus === 'success' && subscribeMessage && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/20 px-3 py-1.5 rounded-lg">
                {subscribeMessage}
              </p>
            )}
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500 pt-3 border-t border-slate-100 dark:border-slate-800">
            <span>仅发送精选技术更新，绝无垃圾邮件</span>
            <span className="inline-flex items-center gap-1">
              <Icons.Check className="w-3.5 h-3.5 text-emerald-500" />
              随时一键退订
            </span>
          </div>
        </div>

        {/* Sidebar: Tags & Quick Links */}
        <div className="lg:col-span-2 flex flex-col gap-5">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex-1">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3.5 flex items-center gap-1.5">
              <Icons.Tags className="w-3.5 h-3.5 text-primary-500" />
              热门标签
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {tags.length > 0 ? (
                tags.map((tag) => (
                  <Link
                    key={tag.id}
                    to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
                  >
                    #{tag.name}
                  </Link>
                ))
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">暂无标签</span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3.5 flex items-center gap-1.5">
              <Icons.Link className="w-3.5 h-3.5 text-primary-500" />
              频道入口
            </h4>
            <div className="grid grid-cols-2 gap-2">
              {[
                { to: '/articles', icon: Icons.FileText, label: '全部文章' },
                { to: '/hotspots', icon: Icons.TrendingUp, label: 'AI 热点' },
                { to: '/aihot', icon: Radio, label: 'AI 情报中心' },
                { to: '/prompts', icon: Icons.Bot, label: '提示词库' },
                { to: '/forum', icon: Icons.MessageSquare, label: '技术论坛' },
                { to: '/archives', icon: Icons.Archive, label: '技术栈归档' },
              ].map((entry) => {
                const EntryIcon = entry.icon;
                return (
                  <Link
                    key={entry.to}
                    to={entry.to}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-primary-300 dark:hover:border-primary-500/40 hover:bg-white dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 no-underline hover:no-underline transition-colors"
                  >
                    <EntryIcon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                    <span className="truncate">{entry.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default Home;