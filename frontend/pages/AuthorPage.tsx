/**
 * 公开研究者主页 /user/:username
 * 2026 赛博学术研究者名片：动态 SEO 标题、零 PII 守卫、学术影响力统计胶囊、
 * 原创文章快速过滤/排序、极客社区技术讨论展示与一键生成研究者学术名片海报联动。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileText,
  Flame,
  Github,
  Globe,
  Heart,
  Image as ImageIcon,
  MessageSquare,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import Avatar from '../components/Avatar';
import { ProfileSkeleton } from '../components/Skeleton';
import { getPublicUser } from '../api/users';
import { getFileUrl } from '../api/config';
import { errorText } from '../utils/errors';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import {
  type ArticleSortMode,
  type SanitizedPublicProfile,
  type ThreadFilterMode,
  buildResearcherSharePosterPayload,
  computeResearcherImpact,
  extractArticleTagNames,
  filterAndSortArticles,
  filterThreads,
  normalizeSocialLinks,
  redactPiiText,
  sanitizePublicProfile,
} from '../components/user/researcherProfile';

type SectionView = 'all' | 'articles' | 'threads' | 'prompts';

const ARTICLE_SORT_OPTIONS: Array<{ id: ArticleSortMode; label: string }> = [
  { id: 'latest', label: '最新发布' },
  { id: 'popular', label: '最多阅读' },
  { id: 'likes', label: '最多点赞' },
];

function formatDateZh(raw?: string | null): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('zh-CN');
}

const AuthorPage: React.FC = () => {
  const { username } = useParams();
  const [profile, setProfile] = useState<SanitizedPublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // 内容视图与过滤排序状态
  const [sectionView, setSectionView] = useState<SectionView>('all');
  const [articleQuery, setArticleQuery] = useState('');
  const [articleCategory, setArticleCategory] = useState('all');
  const [articleSort, setArticleSort] = useState<ArticleSortMode>('latest');
  const [threadFilter, setThreadFilter] = useState<ThreadFilterMode>('all');
  const [copiedLink, setCopiedLink] = useState(false);

  const displayName = profile?.display_name || username || '研究者';

  const impact = useMemo(
    () => (profile ? computeResearcherImpact(profile) : null),
    [profile],
  );

  const socialLinks = useMemo(
    () => (profile ? normalizeSocialLinks(profile) : []),
    [profile],
  );

  const articleCategories = useMemo(() => {
    if (!profile) return [];
    const seen = new Set<string>();
    for (const a of profile.articles) {
      if (a.category) seen.add(a.category);
    }
    return Array.from(seen);
  }, [profile]);

  const filteredArticles = useMemo(
    () =>
      profile
        ? filterAndSortArticles(profile.articles, {
            query: articleQuery,
            category: articleCategory,
            sort: articleSort,
          })
        : [],
    [profile, articleQuery, articleCategory, articleSort],
  );

  const filteredThreads = useMemo(
    () =>
      profile
        ? filterThreads(profile.threads, {
            query: articleQuery,
            filter: threadFilter,
          })
        : [],
    [profile, articleQuery, threadFilter],
  );

  const metaDescription = useMemo(() => {
    if (!profile || !impact) {
      return username
        ? `浏览 @${username} 在 DevLog 发布的原创技术文章与极客社区讨论。`
        : 'DevLog AI 与大模型工程研究者公开主页。';
    }
    const safeBio = redactPiiText(profile.bio);
    if (safeBio) return safeBio;
    return `${profile.display_name}（@${profile.username}）在 DevLog 发布了 ${impact.articleCount} 篇原创文章与 ${impact.threadCount} 条极客社区技术讨论。`;
  }, [profile, impact, username]);

  // 动态 SEO 标题与描述（所有 Hook 严格位于早返回之前）
  usePageMeta({
    title: `${displayName} 的研究者主页 · DevLog`,
    description: metaDescription,
  });

  useEffect(() => {
    let cancelled = false;
    const fetchProfile = async () => {
      if (!username) {
        setProfile(null);
        setError('未指定研究者用户名');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      setArticleQuery('');
      setArticleCategory('all');
      setArticleSort('latest');
      setThreadFilter('all');
      setSectionView('all');
      try {
        const data = await getPublicUser(username);
        if (!cancelled) {
          // 零 PII 白名单净化后再写入状态
          setProfile(sanitizePublicProfile(data as unknown as Parameters<typeof sanitizePublicProfile>[0]));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setProfile(null);
          setError(errorText(err, '研究者不存在或已注销'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchProfile();
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0);
    }
    return () => {
      cancelled = true;
    };
  }, [username]);

  const handleOpenSharePoster = useCallback(() => {
    if (!profile || !impact || typeof window === 'undefined') return;
    const canonicalUrl =
      window.location?.origin && window.location.origin !== 'null'
        ? `${window.location.origin}/user/${encodeURIComponent(profile.username)}`
        : `/user/${encodeURIComponent(profile.username)}`;
    const payload = buildResearcherSharePosterPayload(profile, impact, canonicalUrl);
    window.dispatchEvent(
      new CustomEvent('devlog:open-share-poster', {
        detail: payload,
      }),
    );
  }, [profile, impact]);

  const handleCopyProfileLink = useCallback(async () => {
    if (!profile || typeof window === 'undefined') return;
    const url =
      window.location?.origin && window.location.origin !== 'null'
        ? `${window.location.origin}/user/${encodeURIComponent(profile.username)}`
        : `/user/${encodeURIComponent(profile.username)}`;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  }, [profile]);

  const clearArticleFilters = useCallback(() => {
    setArticleQuery('');
    setArticleCategory('all');
    setArticleSort('latest');
  }, []);

  if (loading) {
    return <ProfileSkeleton />;
  }

  if (error || !profile || !impact) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-20 text-center space-y-5">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-400">
          <BookOpen className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
          {error || '研究者不存在'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          请检查用户名拼写，或前往文章广场探索更多 AI 研究者与原创笔记。
        </p>
        <div className="flex items-center justify-center gap-3 pt-1">
          <Link
            to="/articles"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回文章列表
          </Link>
          <Link
            to="/forum"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            浏览极客社区
          </Link>
        </div>
      </div>
    );
  }

  const showArticles = sectionView === 'all' || sectionView === 'articles';
  const showThreads = sectionView === 'all' || sectionView === 'threads';
  const showPrompts =
    profile.prompts.length > 0 && (sectionView === 'all' || sectionView === 'prompts');
  const joinedLabel = formatDateZh(profile.created_at);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* 2026 赛博学术研究者名片 Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        {/* 顶部学术网格光晕装饰条 */}
        <div
          aria-hidden="true"
          className="h-24 sm:h-28 bg-gradient-to-r from-slate-950 via-indigo-950 to-sky-950 relative overflow-hidden"
        >
          <div className="absolute inset-0 opacity-25 bg-[radial-gradient(#38bdf8_1px,transparent_1px)] [background-size:18px_18px]" />
          <div className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-sky-500/20 blur-3xl" />
          <div className="absolute left-1/3 -bottom-16 w-48 h-48 rounded-full bg-indigo-500/20 blur-3xl" />
          <div className="relative h-full px-5 sm:px-7 py-3.5 flex items-start justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 backdrop-blur-sm border border-white/15 text-[11px] font-mono tracking-wider text-sky-200">
              <Sparkles className="w-3 h-3 text-sky-300" />
              DEVLOG RESEARCHER PROFILE
            </span>
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[11px] font-mono text-emerald-200">
              ZERO-PII VERIFIED
            </span>
          </div>
        </div>

        <div className="px-5 sm:px-7 pb-6 sm:pb-7">
          {/* 头像 + 身份行 + 操作按钮 */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 -mt-10 sm:-mt-12 relative z-10">
            <div className="flex items-end gap-4 min-w-0">
              <div className="rounded-full p-1 bg-white dark:bg-slate-900 shadow-md shrink-0">
                <Avatar
                  name={profile.display_name}
                  avatarUrl={profile.avatar_url}
                  className="w-20 h-20 sm:w-24 sm:h-24 text-2xl sm:text-3xl ring-2 ring-sky-500/30"
                />
              </div>
              <div className="min-w-0 pb-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white truncate max-w-full">
                    {profile.display_name}
                  </h1>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30">
                    {impact.roleLabel}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 flex-wrap mt-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    @{profile.username}
                  </span>
                  {joinedLabel && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        于 {joinedLabel} 加入
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <button
                type="button"
                data-testid="generate-researcher-poster-btn"
                onClick={handleOpenSharePoster}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium shadow-sm transition-colors"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>🖼️ 生成研究者学术名片海报</span>
              </button>
              <button
                type="button"
                onClick={handleCopyProfileLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">已复制链接</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>复制主页链接</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 研究简介 + 学术领域标签 + 公开外链 */}
          <div className="mt-5 space-y-3.5">
            {profile.bio ? (
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl break-words">
                {profile.bio}
              </p>
            ) : (
              <p className="text-sm text-slate-400 dark:text-slate-500 italic">
                这位研究者暂未填写个人简介，正在专注探索 AI 与系统工程前沿。
              </p>
            )}

            {(impact.topCategories.length > 0 || socialLinks.length > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                {impact.topCategories.map((topic) => (
                  <span
                    key={topic}
                    className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-100/90 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/80"
                  >
                    # {topic}
                  </span>
                ))}

                {socialLinks.map((item) => (
                  <a
                    key={item.key}
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/25 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 transition-colors"
                  >
                    {item.key === 'github' && <Github className="w-3.5 h-3.5" />}
                    {item.key === 'bilibili' && <Tv className="w-3.5 h-3.5" />}
                    {item.key === 'website' && <Globe className="w-3.5 h-3.5" />}
                    <span className="max-w-[160px] truncate">{item.display}</span>
                    <ArrowUpRight className="w-3 h-3 opacity-70" />
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* 学术影响力统计胶囊 */}
          <div
            data-testid="academic-impact-capsules"
            className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3"
          >
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <FileText className="w-3.5 h-3.5 text-sky-500" />
                <span>原创文章</span>
              </div>
              <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {impact.articleCount}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-indigo-500" />
                  <span>极客讨论</span>
                </span>
                {impact.solvedThreadCount > 0 && (
                  <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                    {impact.solvedThreadCount} 已解决
                  </span>
                )}
              </div>
              <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {impact.threadCount}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Eye className="w-3.5 h-3.5 text-emerald-500" />
                <span>累计阅读</span>
              </div>
              <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {formatCompactNumber(impact.totalViews)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Heart className="w-3.5 h-3.5 text-rose-500" />
                  <span>获赞认可</span>
                </span>
                {impact.promptCount > 0 && (
                  <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                    {impact.promptCount} Prompt
                  </span>
                )}
              </div>
              <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {formatCompactNumber(impact.totalLikes)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 内容视图切换 + 全局关键词快速检索栏 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="研究者内容视图"
          className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/80 overflow-x-auto max-w-full"
        >
          {[
            { id: 'all' as const, label: '全部贡献' },
            { id: 'articles' as const, label: `原创文章 (${profile.articles.length})` },
            { id: 'threads' as const, label: `极客讨论 (${profile.threads.length})` },
            ...(profile.prompts.length > 0
              ? [{ id: 'prompts' as const, label: `精选 Prompt (${profile.prompts.length})` }]
              : []),
          ].map((tab) => {
            const active = sectionView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSectionView(tab.id)}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 快速关键词过滤 */}
        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={articleQuery}
            onChange={(e) => setArticleQuery(e.target.value)}
            placeholder="按标题、摘要、分类或标签过滤…"
            aria-label="过滤研究者文章与讨论"
            className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
          />
          {articleQuery && (
            <button
              type="button"
              onClick={() => setArticleQuery('')}
              aria-label="清空搜索关键词"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 原创文章区 */}
      {showArticles && (
        <section className="space-y-4" aria-labelledby="researcher-articles-heading">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-1.5 h-6 bg-sky-500 rounded-full" />
              <h2
                id="researcher-articles-heading"
                className="text-lg font-bold text-slate-900 dark:text-white tracking-tight"
              >
                发布的原创文章
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {filteredArticles.length} / {profile.articles.length}
              </span>
            </div>

            {profile.articles.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {ARTICLE_SORT_OPTIONS.map((opt) => {
                  const active = articleSort === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-sort-mode={opt.id}
                      onClick={() => setArticleSort(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/40'
                          : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 分类快捷胶囊（存在 2 个及以上分类时展示） */}
          {articleCategories.length >= 2 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setArticleCategory('all')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  articleCategory === 'all'
                    ? 'bg-sky-500 text-white dark:text-slate-950'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                }`}
              >
                全部分类
              </button>
              {articleCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setArticleCategory(cat)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    articleCategory === cat
                      ? 'bg-sky-500 text-white dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {profile.articles.length === 0 ? (
            <div className="text-center text-slate-400 dark:text-slate-500 py-14 bg-slate-50/60 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
              <FileText className="w-8 h-8 mx-auto mb-2.5 opacity-40" />
              <p className="text-sm">TA 还没有公开发布的原创文章</p>
            </div>
          ) : filteredArticles.length === 0 ? (
            <div className="text-center text-slate-500 dark:text-slate-400 py-12 bg-slate-50/60 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-sm">没有匹配当前关键词或分类的文章</p>
              <button
                type="button"
                onClick={clearArticleFilters}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-xs font-medium"
              >
                重置过滤条件
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredArticles.map((article) => {
                const tags = extractArticleTagNames(article).slice(0, 3);
                const dateLabel = formatDateZh(article.published_at || article.created_at);
                return (
                  <article
                    key={article.id}
                    data-testid="researcher-article-card"
                    className="group rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-sky-400/70 dark:hover:border-sky-500/50 transition-colors"
                  >
                    <div className="flex flex-col md:flex-row gap-4 sm:gap-5">
                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400 mb-2">
                            {dateLabel && (
                              <span className="font-mono bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-600 dark:text-slate-300">
                                {dateLabel}
                              </span>
                            )}
                            {article.category && (
                              <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 font-medium">
                                {article.category}
                              </span>
                            )}
                            {article.read_time_minutes && (
                              <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500">
                                <Clock className="w-3 h-3" />
                                {article.read_time_minutes} 分钟
                              </span>
                            )}
                          </div>

                          <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors leading-snug">
                            <Link to={`/articles/${article.id}`} className="hover:underline">
                              {article.title}
                            </Link>
                          </h3>

                          {article.summary && (
                            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed mt-2 line-clamp-2">
                              {article.summary}
                            </p>
                          )}
                        </div>

                        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {tags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded bg-slate-100/80 dark:bg-slate-800/80 text-[11px] text-slate-600 dark:text-slate-300"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                          <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                            <span className="inline-flex items-center gap-1">
                              <Eye className="w-3.5 h-3.5" />
                              {formatCompactNumber(article.view_count ?? 0)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Heart className="w-3.5 h-3.5" />
                              {formatCompactNumber(article.like_count ?? 0)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MessageSquare className="w-3.5 h-3.5" />
                              {article.comment_count ?? 0}
                            </span>
                          </div>
                        </div>
                      </div>

                      {article.cover_image && (
                        <Link
                          to={`/articles/${article.id}`}
                          className="w-full md:w-48 aspect-[16/9] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 block"
                        >
                          <img
                            src={getFileUrl(article.cover_image)}
                            alt={article.title}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                          />
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 发起的极客社区技术讨论区 */}
      {showThreads && (
        <section className="space-y-4" aria-labelledby="researcher-threads-heading">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <span className="w-1.5 h-6 bg-indigo-500 rounded-full" />
              <h2
                id="researcher-threads-heading"
                className="text-lg font-bold text-slate-900 dark:text-white tracking-tight"
              >
                发起的极客社区技术讨论
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {filteredThreads.length} / {profile.threads.length}
              </span>
            </div>

            {impact.solvedThreadCount > 0 && (
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'all' as const, label: '全部讨论' },
                  { id: 'solved' as const, label: `已解决 (${impact.solvedThreadCount})` },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setThreadFilter(opt.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      threadFilter === opt.id
                        ? 'bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40'
                        : 'bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {profile.threads.length === 0 ? (
            <div className="text-center text-slate-400 dark:text-slate-500 py-12 bg-slate-50/60 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
              <MessageSquare className="w-7 h-7 mx-auto opacity-40" />
              <p className="text-sm">TA 暂未在极客社区发起公开技术讨论</p>
              <Link
                to="/forum"
                className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                前往极客技术社区看看
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ) : filteredThreads.length === 0 ? (
            <div className="text-center text-slate-500 dark:text-slate-400 py-10 bg-slate-50/60 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
              <p className="text-sm">当前过滤条件下暂无匹配的技术讨论</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredThreads.map((thread) => (
                <Link
                  key={thread.id}
                  to={`/forum/threads/${thread.id}`}
                  data-testid="researcher-thread-card"
                  className="group rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-indigo-400/70 dark:hover:border-indigo-500/50 transition-colors flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-[11px]">
                      {thread.category_name && (
                        <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium">
                          {thread.category_name}
                        </span>
                      )}
                      {thread.is_solved && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium">
                          <CheckCircle2 className="w-3 h-3" />
                          已解决
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors line-clamp-2 leading-snug">
                      {thread.title}
                    </h3>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    <span className="font-mono">
                      {formatDateZh(thread.last_post_at || thread.created_at)}
                    </span>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" />
                        {thread.reply_count}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Eye className="w-3 h-3" />
                        {formatCompactNumber(thread.view_count)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Heart className="w-3 h-3" />
                        {thread.like_count}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 精选 Prompt 贡献（有公开 Prompt 时展示） */}
      {showPrompts && (
        <section className="space-y-4" aria-labelledby="researcher-prompts-heading">
          <div className="flex items-center gap-2.5">
            <span className="w-1.5 h-6 bg-amber-500 rounded-full" />
            <h2
              id="researcher-prompts-heading"
              className="text-lg font-bold text-slate-900 dark:text-white tracking-tight"
            >
              贡献的精选 Prompt
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {profile.prompts.length}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {profile.prompts.map((prompt) => (
              <Link
                key={prompt.id}
                to={`/prompts/${prompt.id}`}
                className="group rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-amber-400/70 dark:hover:border-amber-500/50 transition-colors flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-medium">
                    <Sparkles className="w-3 h-3" />
                    {prompt.category}
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors truncate">
                    {prompt.title}
                  </h3>
                  {prompt.description && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {prompt.description}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <span className="inline-flex items-center gap-1">
                    <Flame className="w-3 h-3 text-amber-500" />
                    {prompt.use_count ?? 0} 次使用
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Heart className="w-3 h-3 text-rose-500" />
                    {prompt.like_count ?? 0}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default AuthorPage;
