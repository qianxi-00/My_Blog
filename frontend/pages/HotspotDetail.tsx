import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { DetailSkeleton } from '../components/Skeleton';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icons } from '../components/Icons';
import PreRenderedArticle from '../components/PreRenderedArticle';
import HotspotFloatingToolbar from '../components/HotspotFloatingToolbar';
import { extractHeadingsFromMarkdown } from '../utils/headings';
import { formatCompactNumber } from '../utils/helpers';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { sendViewBeacon } from '../api/stats';
import {
  AdjacentHotspotItem,
  getCachedHotspotDetail,
  getHotspotDetailFast,
  HotTopicDetail,
  HotTopicSource,
  prefetchHotspotDetail,
} from '../api/hotspots';

// 仅在缺失预渲染 rendered_html 时才按需加载重型 Markdown 解析器
const LazyMarkdownContent = lazyWithRetry(() => import('../components/MarkdownContent'));
// 评论区依赖 MarkdownContent，延后到正文渲染后再挂载加载，绝不阻塞阅读首屏
const LazyHotspotComments = lazyWithRetry(() => import('../components/HotspotComments'));

const formatDateTime = (value?: string) => {
  if (!value) return '暂无';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN');
};

const formatDateOnly = (value?: string) => {
  if (!value) return '';
  const datePart = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart.replace(/-/g, '/') : value;
};

const stripFrontmatter = (markdown?: string) => {
  if (!markdown) return '';
  return markdown.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '').trim();
};

const HotspotDetail: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const numericId = id && !Number.isNaN(Number(id)) ? Number(id) : null;
  const cachedInitial = numericId ? getCachedHotspotDetail(numericId) : undefined;

  const [hotspot, setHotspot] = useState<HotTopicDetail | null>(
    cachedInitial && cachedInitial.status === 'published' ? cachedInitial : null,
  );
  const [loading, setLoading] = useState(!cachedInitial);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [activeHeading, setActiveHeading] = useState('');
  const [commentsReady, setCommentsReady] = useState(false);

  useEffect(() => {
    let alive = true;
    setCommentsReady(false);

    if (!numericId) {
      setHotspot(null);
      setError('无效的热点 ID');
      setLoading(false);
      return;
    }

    const cached = getCachedHotspotDetail(numericId);
    if (cached && cached.status === 'published') {
      setHotspot(cached);
      setError('');
      setLoading(false);
      sendViewBeacon('hotspot', cached.id);
      return;
    }

    setLoading(true);
    setError('');

    getHotspotDetailFast(numericId)
      .then((data) => {
        if (!alive) return;
        if (data.status !== 'published') {
          setHotspot(null);
          setError('该热点暂未公开');
          return;
        }
        setHotspot(data);
        sendViewBeacon('hotspot', data.id);
      })
      .catch((fetchError) => {
        if (!alive) return;
        console.error('获取热点详情失败:', fetchError);
        setError('热点详情加载失败，请稍后重试');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [numericId]);

  // 正文可见后再异步挂载评论区（1 帧后开启），确保主正文优先绘制
  useEffect(() => {
    if (loading || !hotspot) return;
    let rafId = 0;
    rafId = window.requestAnimationFrame(() => {
      setCommentsReady(true);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [loading, hotspot?.id]);

  // 更新页面标题
  useEffect(() => {
    if (hotspot?.title) {
      document.title = `${hotspot.title} - AI 热点解读`;
    }
  }, [hotspot?.title]);

  const sources: HotTopicSource[] = useMemo(() => hotspot?.sources || [], [hotspot?.sources]);
  const previousItem: AdjacentHotspotItem | null = hotspot?.prev ?? null;
  const nextItem: AdjacentHotspotItem | null = hotspot?.next ?? null;

  const hasPreRendered = Boolean(hotspot?.rendered_html && hotspot.rendered_html.trim().length > 0);
  const articleMarkdown = useMemo(
    () => (hasPreRendered ? '' : stripFrontmatter(hotspot?.analysis_md)),
    [hasPreRendered, hotspot?.analysis_md],
  );

  // 优先消费后端预提取的 data.toc，缺失时再回退到轻量正则提取
  const headingItems = useMemo(() => {
    if (Array.isArray(hotspot?.toc) && hotspot.toc.length > 0) {
      return hotspot.toc.filter((item) => item.level >= 2 && item.level <= 4);
    }
    const rawMd = stripFrontmatter(hotspot?.analysis_md);
    if (!rawMd) return [];
    return extractHeadingsFromMarkdown(rawMd).filter((item) => item.level >= 2 && item.level <= 4);
  }, [hotspot?.toc, hotspot?.analysis_md]);

  useEffect(() => {
    if (headingItems.length === 0) {
      setActiveHeading('');
      return;
    }

    const handleScroll = () => {
      const candidates = headingItems
        .map((item) => ({ item, element: document.getElementById(item.id) }))
        .filter((entry) => entry.element);

      if (candidates.length === 0) return;

      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 180) {
        setActiveHeading(candidates[candidates.length - 1].item.id);
        return;
      }

      let currentId = candidates[0].item.id;
      for (const { item, element } of candidates) {
        if (element && element.getBoundingClientRect().top < 150) {
          currentId = item.id;
        }
      }
      setActiveHeading(currentId);
    };

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [headingItems]);

  const sourceTypes = useMemo(() => {
    if (!hotspot) return [] as string[];

    return Array.from(new Set([
      ...(hotspot.source_types || []),
      ...(hotspot.source_type ? [hotspot.source_type] : []),
      ...(sources.map((item) => item.source_type).filter(Boolean) as string[]),
    ])).filter((value) => value.toLowerCase() !== 'manual');
  }, [hotspot, sources]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (copyError) {
      console.error('复制链接失败', copyError);
    }
  };

  if (loading) {
    return <DetailSkeleton />;
  }

  if (error || !hotspot) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-10 text-center">
          <div className="text-lg font-bold text-slate-900 dark:text-white mb-2">{error || '未找到热点详情'}</div>
          <p className="text-slate-500 dark:text-slate-400 mb-6">请返回热点列表重新选择内容。</p>
          <Link
            to="/hotspots"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-primary-600 text-white text-sm font-bold hover:bg-slate-800 dark:hover:bg-primary-500 transition-colors"
          >
            <Icons.ArrowLeft className="w-4 h-4" />
            返回热点列表
          </Link>
        </div>
      </div>
    );
  }

  const auxiliaryPanel = (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-100 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/70 p-5 shadow-sm">
        <div className="text-sm font-bold text-slate-900 dark:text-white mb-3">内容信息</div>
        <div className="space-y-3 text-sm">
          <div>
            <div className="text-xs text-slate-400 dark:text-slate-500 mb-1">标签</div>
            <div className="flex flex-wrap gap-2">
              {(hotspot.tags || []).length > 0 ? (
                hotspot.tags.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  >
                    #{tag}
                  </span>
                ))
              ) : (
                <span className="text-sm text-slate-500 dark:text-slate-400">暂无标签</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-3">
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mb-1">状态</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">已发布</div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-3">
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mb-1">更新时间</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">{formatDateTime(hotspot.updated_at || hotspot.published_at)}</div>
            </div>
          </div>
        </div>
      </div>

      {headingItems.length > 1 && (
        <div className="rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900/35">
            <div className="flex items-center gap-2">
              <Icons.BookOpen className="w-4 h-4 text-primary-500" />
              <div className="text-sm font-black text-slate-900 dark:text-white">目录导航</div>
            </div>
          </div>
          <nav className="max-h-[52vh] overflow-y-auto p-3 space-y-1">
            {headingItems.map((heading, index) => (
              <a
                key={`${heading.id}-${index}`}
                href={`#${heading.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  window.history.replaceState(null, '', `#${heading.id}`);
                }}
                className={`block rounded-xl border-l-2 px-3 py-2 text-sm transition-all ${activeHeading === heading.id
                  ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 font-semibold'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700/40 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                style={{ paddingLeft: `${12 + (heading.level - 2) * 14}px` }}
              >
                {heading.text}
              </a>
            ))}
          </nav>
        </div>
      )}

      <div id="hotspot-sources" className="rounded-2xl border border-slate-100 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/70 p-5 shadow-sm">
        <div className="text-sm font-bold text-slate-900 dark:text-white mb-3">来源列表</div>
        {sources.length > 0 ? (
          <div className="space-y-2">
            {sources.map((source) => (
              <a
                key={source.id}
                href={source.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="block rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 hover:border-primary-300 dark:hover:border-primary-700 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">{source.source_name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-all">{source.original_title || source.source_url}</div>
                  </div>
                  <Icons.ExternalLink className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                </div>
              </a>
            ))}
          </div>
        ) : sourceTypes.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {sourceTypes.map((source) => (
              <button
                key={source}
                type="button"
                onClick={() => navigate(`/hotspots?source=${encodeURIComponent(source)}`)}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-700 transition-colors"
              >
                <Icons.Link className="w-3.5 h-3.5" />
                {source}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-sm text-slate-500 dark:text-slate-400">暂无来源信息</div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
        <div className="text-sm font-bold text-slate-900 dark:text-white mb-3">继续浏览</div>
        <div className="space-y-2">
          <Link
            to="/hotspots"
            className="w-full inline-flex items-center justify-between rounded-xl px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-primary-200 dark:hover:border-primary-700 transition-colors"
          >
            <span className="inline-flex items-center gap-2"><Icons.ArrowLeft className="w-4 h-4" /> 返回热点列表</span>
            <Icons.ArrowRight className="w-4 h-4" />
          </Link>

          {hotspot.primary_category && (
            <button
              type="button"
              onClick={() => navigate(`/hotspots?category=${encodeURIComponent(hotspot.primary_category as string)}`)}
              className="w-full inline-flex items-center justify-between rounded-xl px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-primary-200 dark:hover:border-primary-700 transition-colors"
            >
              <span className="inline-flex items-center gap-2"><Icons.Folder className="w-4 h-4" /> 查看同分类热点</span>
              <Icons.ArrowRight className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={copyLink}
            className="w-full inline-flex items-center justify-between rounded-xl px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-primary-200 dark:hover:border-primary-700 transition-colors"
          >
            <span className="inline-flex items-center gap-2"><Icons.Copy className="w-4 h-4" /> {copied ? '链接已复制' : '复制当前链接'}</span>
            <Icons.ArrowRight className="w-4 h-4" />
          </button>

          {previousItem && (
            <button
              type="button"
              onMouseEnter={() => prefetchHotspotDetail(previousItem.id)}
              onFocus={() => prefetchHotspotDetail(previousItem.id)}
              onClick={() => navigate(`/hotspots/${previousItem.id}`)}
              className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 bg-slate-50 dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-700 transition-colors"
            >
              <div className="text-[11px] text-slate-400 mb-1">上一篇</div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-2">{previousItem.title}</div>
            </button>
          )}

          {nextItem && (
            <button
              type="button"
              onMouseEnter={() => prefetchHotspotDetail(nextItem.id)}
              onFocus={() => prefetchHotspotDetail(nextItem.id)}
              onClick={() => navigate(`/hotspots/${nextItem.id}`)}
              className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 bg-slate-50 dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-700 transition-colors"
            >
              <div className="text-[11px] text-slate-400 mb-1">下一篇</div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-2">{nextItem.title}</div>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-100/70 dark:from-slate-900 dark:via-slate-900 dark:to-slate-950 transition-colors duration-300 pb-24 xl:pb-0">
      <HotspotFloatingToolbar
        title={hotspot.title}
        category={hotspot.primary_category}
        onBackToList={() => navigate('/hotspots')}
        onScrollToTop={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        onScrollToComments={() => document.getElementById('hotspot-comments')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        onCopyLink={copyLink}
        previousItem={previousItem ? {
          label: previousItem.title,
          title: previousItem.title,
          onClick: () => navigate(`/hotspots/${previousItem.id}`),
        } : null}
        nextItem={nextItem ? {
          label: nextItem.title,
          title: nextItem.title,
          onClick: () => navigate(`/hotspots/${nextItem.id}`),
        } : null}
      />

      <div className="max-w-screen-2xl mx-auto flex gap-0">
        {headingItems.length > 1 && (
          <aside className="hidden lg:block w-64 flex-shrink-0 pt-12 ml-8">
            <div className="sticky top-28 pl-4 border-l border-slate-200 dark:border-slate-800 transition-colors">
              <div className="text-sm font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-4 pl-2 flex items-center gap-2 transition-colors">
                <Icons.BookOpen className="w-4 h-4" /> 大纲
              </div>
              <nav className="space-y-1 text-sm max-h-[70vh] overflow-y-auto pr-2">
                {headingItems.map((heading, idx) => (
                  <a
                    key={`${heading.id}-${idx}`}
                    href={`#${heading.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className={`block py-1.5 px-3 rounded-lg transition-all border-l-2 -ml-[1px] text-sm ${activeHeading === heading.id
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-400 font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    style={{ paddingLeft: `${12 + (heading.level - 2) * 12}px` }}
                  >
                    {heading.text}
                  </a>
                ))}
              </nav>
            </div>
          </aside>
        )}

        <main className="flex-1 min-w-0">
          <div className="max-w-4xl mx-auto xl:mx-0 xl:ml-12 px-4 sm:px-6 py-10 sm:py-14 relative">
            <div className="mb-8">
              <Link
                to="/hotspots"
                className="inline-flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 mb-6 group transition-colors"
              >
                <Icons.ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
                返回热点列表
              </Link>
            </div>

            <article className="relative overflow-hidden rounded-3xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
              <div className="h-1 bg-gradient-to-r from-indigo-500 via-primary-500 to-cyan-400" />

              <div className="px-6 md:px-10 pt-8 md:pt-10 pb-6 md:pb-8 border-b border-slate-100 dark:border-slate-700">
                <h1 className={`font-bold leading-snug break-words text-slate-900 dark:text-white ${hotspot.title.length > 22 ? 'text-2xl md:text-3xl' : 'text-3xl md:text-4xl'}`}>{hotspot.title}</h1>

                {hotspot.summary && (
                  <p className="mt-4 text-sm md:text-base text-slate-600 dark:text-slate-300 leading-8 max-w-3xl">
                    {hotspot.summary}
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs md:text-sm text-slate-500 dark:text-slate-400">
                  {hotspot.primary_category && (
                    <button
                      type="button"
                      onClick={() => navigate(`/hotspots?category=${encodeURIComponent(hotspot.primary_category as string)}`)}
                      className="inline-flex items-center gap-1.5 max-w-[12rem] rounded-full bg-cyan-50 dark:bg-cyan-500/10 px-2.5 py-1 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-500/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/40"
                    >
                      <Icons.Folder className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{hotspot.primary_category}</span>
                    </button>
                  )}

                  {(hotspot.published_at || hotspot.topic_date || hotspot.created_at) && (
                    <span className="inline-flex items-center gap-1.5">
                      <Icons.Calendar className="w-3.5 h-3.5" />
                      <time
                        dateTime={hotspot.published_at || hotspot.topic_date || hotspot.created_at}
                        title={formatDateTime(hotspot.published_at || hotspot.topic_date || hotspot.created_at)}
                      >
                        {formatDateOnly(hotspot.published_at || hotspot.topic_date || hotspot.created_at)}
                      </time>
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Icons.TrendingUp className="w-3.5 h-3.5" />
                    热度 {formatCompactNumber(hotspot.heat_score)}
                  </span>

                  <button
                    type="button"
                    onClick={copyLink}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/40 ${copied
                      ? 'border-emerald-300 dark:border-emerald-700 text-emerald-600 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-slate-700 hover:border-cyan-300 dark:hover:border-cyan-700 hover:text-cyan-600 dark:hover:text-cyan-400'}`}
                  >
                    {copied ? <Icons.Check className="w-3.5 h-3.5" /> : <Icons.Copy className="w-3.5 h-3.5" />}
                    <span aria-live="polite" className="inline-block min-w-[3.5em] text-left">{copied ? '已复制' : '复制链接'}</span>
                  </button>
                </div>
              </div>

              <div className="px-6 md:px-10 py-8 md:py-10 space-y-8">
                <section className="space-y-5">
                  <div className="flex items-center gap-2">
                    <div className="w-1.5 h-6 rounded-full bg-primary-500" />
                    <h2 className="text-xl font-black text-slate-900 dark:text-white">深度解读</h2>
                  </div>

                  {hasPreRendered ? (
                    <div className="rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
                      <div className="px-4 sm:px-6 md:px-8 py-6 md:py-8">
                        <PreRenderedArticle
                          html={hotspot.rendered_html as string}
                          className="prose-headings:font-bold prose-headings:tracking-normal prose-h1:text-3xl prose-h1:md:text-4xl prose-h2:text-2xl prose-h2:md:text-3xl prose-p:text-[15px] md:prose-p:text-base prose-p:leading-8 prose-li:leading-8 prose-ul:my-5 prose-ol:my-5 prose-blockquote:border-cyan-300 dark:prose-blockquote:border-cyan-700 prose-pre:rounded-2xl prose-img:rounded-2xl"
                        />
                      </div>
                    </div>
                  ) : articleMarkdown ? (
                    <div className="rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
                      <div className="px-4 sm:px-6 md:px-8 py-6 md:py-8">
                        <Suspense fallback={<div className="py-8 text-center text-sm text-slate-400">正在渲染内容...</div>}>
                          <LazyMarkdownContent
                            className="prose prose-slate dark:prose-invert max-w-none prose-headings:font-bold prose-headings:tracking-normal prose-h1:text-3xl prose-h1:md:text-4xl prose-h2:text-2xl prose-h2:md:text-3xl prose-p:text-[15px] md:prose-p:text-base prose-p:leading-8 prose-li:leading-8 prose-ul:my-5 prose-ol:my-5 prose-blockquote:border-cyan-300 dark:prose-blockquote:border-cyan-700 prose-pre:rounded-2xl prose-img:rounded-2xl"
                          >
                            {articleMarkdown}
                          </LazyMarkdownContent>
                        </Suspense>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
                      暂无正文内容。
                    </div>
                  )}
                </section>

                {/* 1024-1279px 屏下收进主栏底部，保证正文阅读宽度舒适 */}
                <div className="xl:hidden">
                  {auxiliaryPanel}
                </div>

                {commentsReady && (
                  <Suspense fallback={<div id="hotspot-comments" className="py-8 text-center text-sm text-slate-400">正在加载评论区...</div>}>
                    <LazyHotspotComments hotspotId={hotspot.id} hotspotTitle={hotspot.title} />
                  </Suspense>
                )}
              </div>
            </article>
          </div>
        </main>

        {/* 右侧辅助面板由 lg:block 收紧为 xl:block，避免 1024-1279px 挤窄正文 */}
        <aside className="hidden xl:block w-80 flex-shrink-0 pt-12 pr-8">
          <div className="sticky top-24">
            {auxiliaryPanel}
          </div>
        </aside>
      </div>
    </div>
  );
};

export default HotspotDetail;
