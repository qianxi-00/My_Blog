import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icons } from '../components/Icons';
import { Button, EmptyState } from '../components/Shared';
import { CardSkeleton } from '../components/Skeleton';
import { getArticles, getTags, prefetchArticleDetail, ArticleListItem, Tag } from '../api/articles';
import { getFileUrl } from '../api/config';
import JsonLdSchema, { buildCollectionPageJsonLd, getSiteOrigin } from '../components/JsonLdSchema';
import { DEFAULT_SITE_TITLE } from '../utils/pageMeta';

const ArticleList: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [sortBy, setSortBy] = useState<'time' | 'views' | 'likes'>('time');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // 直接从 URL 参数获取 tag 和 search
  const selectedTag = searchParams.get('tag') || '';
  const searchQuery = searchParams.get('search') || '';
  const [searchInput, setSearchInput] = useState(searchQuery);

  useEffect(() => {
    setSearchInput(searchQuery);
  }, [searchQuery]);

  // 当筛选参数变化时重置页码
  useEffect(() => {
    setPage(1);
  }, [selectedTag, searchQuery, sortBy, sortOrder]);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const params: any = {
          page,
          page_size: 10,
          status: 'published',
          sort_by: sortBy,
          sort_order: sortOrder,
        };

        if (selectedTag) {
          params.tag = selectedTag;
        }
        if (searchQuery) {
          params.search = searchQuery;
        }

        const [articlesRes, tagsRes] = await Promise.all([
          getArticles(params),
          page === 1 ? getTags() : Promise.resolve(tags),
        ]);

        setArticles(articlesRes.data);
        setTotalPages(articlesRes.total_pages);
        setTotal(articlesRes.total);
        if (page === 1 && Array.isArray(tagsRes)) {
          setTags(tagsRes);
        }
      } catch (error) {
        console.error('获取文章列表失败:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [page, selectedTag, searchQuery, sortBy, sortOrder]);

  const formatDate = (dateStr: string | undefined) => {
    if (!dateStr) return '--';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '--';
    return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;
  };

  const clearFilter = () => {
    setSearchInput('');
    setSearchParams({});
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams(searchParams);
    const trimmed = searchInput.trim();
    if (trimmed) {
      next.set('search', trimmed);
    } else {
      next.delete('search');
    }
    setSearchParams(next);
  };

  const toggleSortOrder = () => {
    setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
  };

  const hasFilter = Boolean(selectedTag || searchQuery);

  useEffect(() => {
    const prevTitle = document.title;
    if (searchQuery) {
      document.title = `搜索“${searchQuery}” · 原创深度长文 · DevLog`;
    } else if (selectedTag) {
      document.title = `#${selectedTag} · 原创深度长文 · DevLog`;
    } else {
      document.title = '原创深度长文 · DevLog';
    }
    return () => {
      document.title = prevTitle || DEFAULT_SITE_TITLE;
    };
  }, [searchQuery, selectedTag]);

  const collectionJsonLd = useMemo(() => {
    const origin = getSiteOrigin();
    const listUrl = selectedTag
      ? `${origin}/articles?tag=${encodeURIComponent(selectedTag)}`
      : `${origin}/articles`;
    return buildCollectionPageJsonLd({
      name: selectedTag ? `#${selectedTag} · 原创深度长文` : '原创深度长文 · DevLog',
      url: listUrl,
      description: '千禧的原创 AI / 大模型原理拆解与工程实战长文目录。',
      items: articles.slice(0, 20).map((article) => ({
        name: article.title,
        url: `${origin}/articles/${article.id}`,
        description: article.summary || undefined,
        datePublished: article.published_at || undefined,
      })),
    });
  }, [articles, selectedTag]);

  const applyQuickSort = (nextSort: 'time' | 'views' | 'likes') => {
    setSortBy(nextSort);
    setSortOrder('desc');
  };

  const pageStats = useMemo(() => {
    const views = articles.reduce((sum, article) => sum + Number(article.view_count || 0), 0);
    const likes = articles.reduce((sum, article) => sum + Number(article.like_count || 0), 0);
    const comments = articles.reduce((sum, article) => sum + Number(article.comment_count || 0), 0);
    return { views, likes, comments };
  }, [articles]);

  const popularArticles = useMemo(
    () =>
      [...articles]
        .sort(
          (a, b) =>
            Number(b.view_count || 0) +
            Number(b.like_count || 0) * 3 -
            (Number(a.view_count || 0) + Number(a.like_count || 0) * 3),
        )
        .slice(0, 5),
    [articles],
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-12">
      <JsonLdSchema id="articles-collection-jsonld" data={collectionJsonLd} />
      {/* Editorial Header */}
      <section className="mb-8 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-6 md:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 min-w-0">
            <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              <Icons.BookOpen className="w-3.5 h-3.5 text-primary-500" />
              <span>ARTICLES · 技术文章目录</span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-slate-900 dark:text-white tracking-tight">
              {searchQuery ? `搜索：“${searchQuery}”` : selectedTag ? `标签：#${selectedTag}` : '全部文章'}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              共 <span className="font-semibold text-slate-900 dark:text-white tabular-nums">{total}</span> 篇 AI / 大模型与工程实战笔记，支持按标签、关键词与多维排序检索。
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full lg:w-auto lg:min-w-[420px]">
            {[
              { label: '命中文章', value: total, icon: Icons.BookOpen },
              { label: '本页阅读', value: pageStats.views, icon: Icons.Eye },
              { label: '本页点赞', value: pageStats.likes, icon: Icons.Heart },
              { label: '本页评论', value: pageStats.comments, icon: Icons.MessageSquare },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-3"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  <item.icon className="w-3.5 h-3.5 text-primary-500" />
                  {item.label}
                </div>
                <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="flex flex-col xl:flex-row gap-8">
        {/* Main Column */}
        <div className="flex-1 min-w-0">
          {/* Quick Filter Capsules */}
          <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label="文章快捷筛选">
            {([
              { key: 'time' as const, label: '🆕 最新发布' },
              { key: 'views' as const, label: '🔥 热读精选' },
              { key: 'likes' as const, label: '❤️ 高赞口碑' },
            ]).map((pill) => {
              const active = sortBy === pill.key && sortOrder === 'desc';
              return (
                <button
                  key={pill.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyQuickSort(pill.key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
            {tags.slice(0, 4).map((tag) => {
              const active = selectedTag === tag.name;
              return (
                <button
                  key={tag.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    if (active) {
                      next.delete('tag');
                    } else {
                      next.set('tag', tag.name);
                    }
                    setSearchParams(next);
                  }}
                  className={`xl:hidden px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-primary-600 text-white border-primary-600'
                      : 'bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  #{tag.name}
                </button>
              );
            })}
          </div>

          {/* Search & Sort Toolbar */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-md">
              <Icons.Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="搜索文章标题或摘要..."
                className="w-full pl-9 pr-16 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 transition-colors"
              />
              <button
                type="submit"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors"
              >
                搜索
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
                {[
                  { label: '时间', value: 'time' as const, icon: Icons.Clock },
                  { label: '阅读', value: 'views' as const, icon: Icons.Eye },
                  { label: '点赞', value: 'likes' as const, icon: Icons.Heart },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSortBy(opt.value)}
                    className={`px-3 py-1.5 text-xs rounded-md font-medium transition-colors inline-flex items-center gap-1.5 ${
                      sortBy === opt.value
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <opt.icon className="w-3.5 h-3.5" />
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={toggleSortOrder}
                className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 transition-colors"
              >
                <Icons.ArrowUpDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${sortOrder === 'asc' ? 'rotate-180' : ''}`}
                />
                {sortOrder === 'desc' ? '降序' : '升序'}
              </button>
            </div>
          </div>

          {hasFilter && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              {selectedTag && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                  标签：#{selectedTag}
                </span>
              )}
              {searchQuery && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                  关键词：{searchQuery}
                </span>
              )}
              <button
                type="button"
                onClick={clearFilter}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Icons.X className="w-3.5 h-3.5" />
                清除筛选
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-4" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <CardSkeleton key={i} />
              ))}
            </div>
          ) : articles.length > 0 ? (
            <div className="space-y-4">
              {articles.map((article) => (
                <article
                  key={article.id}
                  onMouseEnter={() => prefetchArticleDetail(article.id)}
                  onFocus={() => prefetchArticleDetail(article.id)}
                  className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 p-5 transition-colors duration-150"
                >
                  <div className="flex flex-col md:flex-row gap-5">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mb-2 tabular-nums">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                          {formatDate(article.published_at)}
                        </span>
                        {article.category && (
                          <span className="px-2 py-0.5 rounded border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300">
                            {article.category}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Icons.Clock className="w-3.5 h-3.5 text-slate-400" />
                          {article.read_time_minutes || 5} min
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Icons.Eye className="w-3.5 h-3.5 text-slate-400" />
                          {article.view_count}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Icons.Heart className="w-3.5 h-3.5 text-slate-400" />
                          {article.like_count}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Icons.MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                          {article.comment_count || 0}
                        </span>
                      </div>

                      <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white mb-2 leading-snug tracking-tight">
                        <Link
                          to={`/articles/${article.id}`}
                          className="text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 no-underline hover:no-underline transition-colors"
                        >
                          {article.title}
                        </Link>
                        {article.is_pinned && (
                          <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] font-medium align-middle">
                            置顶
                          </span>
                        )}
                      </h2>

                      <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-3.5 line-clamp-2">
                        {article.summary}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {article.tags.map((tag) => (
                          <Link
                            key={tag.id}
                            to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                            className={`text-xs font-medium px-2.5 py-0.5 rounded-md border no-underline hover:no-underline transition-colors ${
                              selectedTag === tag.name
                                ? 'bg-primary-600 text-white border-primary-600'
                                : 'bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400'
                            }`}
                          >
                            #{tag.name}
                          </Link>
                        ))}
                      </div>
                    </div>

                    {article.cover_image && (
                      <Link
                        to={`/articles/${article.id}`}
                        className="w-full md:w-52 lg:w-60 aspect-[16/10] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-800 shrink-0 block no-underline hover:no-underline"
                      >
                        <img
                          src={getFileUrl(article.cover_image)}
                          alt={article.title}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      </Link>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<Icons.Search className="w-5 h-5" />}
              title="未找到相关文章"
              description="换个关键词或标签试试吧"
              action={
                hasFilter ? (
                  <Button variant="outline" size="sm" onClick={clearFilter}>
                    查看所有文章
                  </Button>
                ) : undefined
              }
            />
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex flex-wrap justify-center items-center gap-1.5 mt-10">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                aria-label="上一页"
                className="h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors inline-flex items-center gap-1 text-xs font-medium"
              >
                <Icons.ArrowLeft className="w-3.5 h-3.5" />
                上一页
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  className={`min-w-[36px] h-9 px-2.5 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                    page === p
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border border-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {p}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                aria-label="下一页"
                className="h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors inline-flex items-center gap-1 text-xs font-medium"
              >
                下一页
                <Icons.ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right Sidebar */}
        <aside className="w-full xl:w-64 shrink-0 hidden xl:block">
          <div className="sticky top-24 space-y-5">
            {/* Tag Filter */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3.5 flex items-center gap-1.5">
                <Icons.Tag className="w-3.5 h-3.5 text-primary-500" />
                标签分类
              </h3>
              <div className="flex flex-wrap gap-1.5">
                <Link
                  to="/articles"
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border no-underline hover:no-underline transition-colors ${
                    !selectedTag
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  全部
                </Link>
                {tags.map((tag) => (
                  <Link
                    key={tag.id}
                    to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border no-underline hover:no-underline transition-colors ${
                      selectedTag === tag.name
                        ? 'bg-primary-600 text-white border-primary-600'
                        : 'bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400'
                    }`}
                  >
                    #{tag.name}
                  </Link>
                ))}
              </div>
            </div>

            {/* Popular Articles */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3.5 flex items-center gap-1.5">
                <Icons.TrendingUp className="w-3.5 h-3.5 text-primary-500" />
                本页热读
              </h3>
              <div className="space-y-1.5">
                {popularArticles.map((article, index) => (
                  <Link
                    key={article.id}
                    to={`/articles/${article.id}`}
                    onMouseEnter={() => prefetchArticleDetail(article.id)}
                    onFocus={() => prefetchArticleDetail(article.id)}
                    className="group flex items-start gap-2.5 rounded-lg p-2 hover:bg-slate-50 dark:hover:bg-slate-800/70 no-underline hover:no-underline transition-colors"
                  >
                    <span className="w-5 h-5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0 mt-0.5">
                      {index + 1}
                    </span>
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-2 leading-relaxed">
                      {article.title}
                    </span>
                  </Link>
                ))}
              </div>
            </div>

            {/* Archives Shortcut */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1.5 flex items-center gap-1.5">
                <Icons.Archive className="w-4 h-4 text-primary-500" />
                技术栈归档
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-3.5">
                按时间轴与技术主题分类回溯全站文章。
              </p>
              <Link
                to="/archives"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
              >
                查看文章归档
                <Icons.ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

export default ArticleList;
