import React from 'react';
import { BookMarked, Clock, Eye, FileText, Folder, Heart } from 'lucide-react';
import { ArticleListItem, prefetchArticleDetail } from '../../api/articles';
import { CitationInput } from '../../utils/citations';
import { formatCompactNumber } from '../../utils/helpers';
import { CardSkeleton } from '../Skeleton';
import { MAX_FOLDER_PREVIEW, formatDateShort } from './types';

export interface ArticleFolderGroup {
  key: string;
  name: string;
  items: ArticleListItem[];
}

export interface ArticleTimelineYearGroup {
  year: string;
  total: number;
  months: Array<{
    month: string;
    items: ArticleListItem[];
  }>;
}

interface ArticlesDomainSectionProps {
  articleView: 'folders' | 'timeline';
  onChangeView: (view: 'folders' | 'timeline') => void;
  loading: boolean;
  filteredCount: number;
  articleFolders: ArticleFolderGroup[];
  articleTimeline: ArticleTimelineYearGroup[];
  expandedTags: Set<string>;
  normalizedQuery: string;
  onToggleTag: (name: string) => void;
  onNavigateArticle: (id: number) => void;
  onCite: (input: CitationInput) => void;
}

function buildArticleCitation(article: ArticleListItem): CitationInput {
  return {
    type: 'article',
    id: article.id,
    slug: article.slug,
    title: article.title,
    author: article.author?.display_name || article.author?.username || 'QianXi',
    publishedAt: article.published_at,
    category: article.category,
    summary: article.summary,
    url: `/articles/${article.id}`,
  };
}

export const ArticlesDomainSection: React.FC<ArticlesDomainSectionProps> = React.memo(
  ({
    articleView,
    onChangeView,
    loading,
    filteredCount,
    articleFolders,
    articleTimeline,
    expandedTags,
    normalizedQuery,
    onToggleTag,
    onNavigateArticle,
    onCite,
  }) => {
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
            {(
              [
                ['folders', '主题标签文件夹'],
                ['timeline', '年度时间轴'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onChangeView(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  articleView === key
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            匹配 {filteredCount} 篇原创文章
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : filteredCount === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
            <FileText className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              没有找到符合条件的原创文章
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              尝试调整关键词或清除顶部时间筛选
            </p>
          </div>
        ) : articleView === 'folders' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {articleFolders.map((folder) => {
              const isExpanded = expandedTags.has(folder.name) || Boolean(normalizedQuery);
              const visibleItems = isExpanded
                ? folder.items
                : folder.items.slice(0, MAX_FOLDER_PREVIEW);
              const hasMore = folder.items.length > MAX_FOLDER_PREVIEW && !normalizedQuery;

              return (
                <div
                  key={folder.key}
                  className="cv-auto-compact rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 pb-3 mb-2 border-b border-slate-100 dark:border-slate-800/80">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-center shrink-0">
                        <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {folder.name}
                      </h3>
                    </div>
                    <span className="shrink-0 text-xs font-medium px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                      {folder.items.length} 篇
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70 flex-1">
                    {visibleItems.map((article) => (
                      <div
                        key={article.id}
                        className="cv-auto-compact flex items-center gap-1.5 py-2 px-1 sm:-mx-1 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group min-w-0"
                      >
                        <button
                          type="button"
                          onMouseEnter={() => prefetchArticleDetail(article.id)}
                          onFocus={() => prefetchArticleDetail(article.id)}
                          onClick={() => onNavigateArticle(article.id)}
                          className="flex-1 flex items-center gap-2.5 py-0.5 px-1 text-left min-w-0"
                        >
                          <span className="shrink-0 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums w-11">
                            {formatDateShort(article.published_at)}
                          </span>
                          <span className="flex-1 min-w-0 text-sm text-slate-700 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate transition-colors">
                            {article.title}
                          </span>
                          <span className="shrink-0 hidden sm:inline-flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            <span className="inline-flex items-center gap-0.5">
                              <Eye className="w-3 h-3" />
                              {formatCompactNumber(article.view_count)}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCite(buildArticleCitation(article))}
                          title="引用本文（BibTeX / GB/T 7714 / IEEE / APA）"
                          aria-label={`引用文章：${article.title}`}
                          className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all"
                        >
                          <BookMarked className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {hasMore && (
                    <button
                      type="button"
                      onClick={() => onToggleTag(folder.name)}
                      className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      {isExpanded ? '收起列表' : `展开全部 ${folder.items.length} 篇`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          /* 年度时间轴 */
          <div className="space-y-5">
            {articleTimeline.map((yearGroup) => (
              <div
                key={yearGroup.year}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
              >
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {yearGroup.year}
                  </h3>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    共 {yearGroup.total} 篇
                  </span>
                </div>
                <div className="p-3.5 sm:p-5 space-y-5">
                  {yearGroup.months.map((monthGroup) => (
                    <div key={monthGroup.month}>
                      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums mb-2 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-sky-500" />
                        <span>{monthGroup.month}</span>
                        <span className="text-slate-400 dark:text-slate-500">
                          ({monthGroup.items.length})
                        </span>
                      </div>
                      <div className="ml-1 pl-3 sm:pl-4 border-l border-slate-200/80 dark:border-slate-800 space-y-1">
                        {monthGroup.items.map((article) => (
                          <div
                            key={article.id}
                            className="cv-auto-compact flex items-center gap-1.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group min-w-0 pr-1.5"
                          >
                            <button
                              type="button"
                              onMouseEnter={() => prefetchArticleDetail(article.id)}
                              onFocus={() => prefetchArticleDetail(article.id)}
                              onClick={() => onNavigateArticle(article.id)}
                              className="flex-1 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 py-2.5 px-2 sm:px-2.5 text-left min-w-0"
                            >
                              <span className="shrink-0 text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums w-12">
                                {formatDateShort(article.published_at)}
                              </span>
                              <span className="flex-1 min-w-0 text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate transition-colors">
                                {article.title}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                {article.category && (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                    {article.category}
                                  </span>
                                )}
                                {article.read_time_minutes ? (
                                  <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                    <Clock className="w-3 h-3" />
                                    {article.read_time_minutes}m
                                  </span>
                                ) : null}
                                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                  <Eye className="w-3 h-3" />
                                  {formatCompactNumber(article.view_count)}
                                </span>
                                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                  <Heart className="w-3 h-3" />
                                  {formatCompactNumber(article.like_count)}
                                </span>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => onCite(buildArticleCitation(article))}
                              title="引用本文（BibTeX / GB/T 7714 / IEEE / APA）"
                              aria-label={`引用文章：${article.title}`}
                              className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all"
                            >
                              <BookMarked className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  },
);

ArticlesDomainSection.displayName = 'ArticlesDomainSection';
