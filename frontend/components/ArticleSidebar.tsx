import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icons } from './Icons';
import { useToast } from './Toast';
import { Article, ArticleListItem, prefetchArticleDetail } from '../api/articles';
import api, { getFileUrl } from '../api/config';
import { copyToClipboard } from '../utils/helpers';
import { getCachedValue, swrFetch } from '../utils/swrCache';
import SeriesDirectory from './SeriesDirectory';

export interface RelatedArticleSummary {
    id: number;
    title: string;
    slug?: string;
    summary?: string | null;
    category?: string | null;
    published_at?: string | null;
    read_time_minutes?: number | null;
    view_count?: number;
    like_count?: number;
    tags?: string[];
    series_prefix?: string | null;
    match_reasons?: string[];
    score?: number;
}

export interface RelatedHotspotSummary {
    id: number;
    title: string;
    slug?: string;
    summary?: string | null;
    primary_category?: string | null;
    topic_tag?: string | null;
    series_key?: string | null;
    series_title?: string | null;
    review_score?: number | null;
    heat_score?: number;
    topic_date?: string | null;
    published_at?: string | null;
    match_reasons?: string[];
    score?: number;
}

export interface ArticleRelatedResponse {
    article_id: number;
    series_prefix?: string | null;
    articles: RelatedArticleSummary[];
    hotspots: RelatedHotspotSummary[];
    total_articles?: number;
    total_hotspots?: number;
}

export interface SidebarRelatedArticleEntry {
    id: number;
    title: string;
    published_at?: string | null;
    category?: string | null;
    match_reasons?: string[];
}

export interface ResearchToolShortcut {
    to: string;
    label: string;
    hint: string;
    icon: 'BookOpen' | 'TrendingUp' | 'Sparkles';
}

export const SIDEBAR_TAG_COLLAPSE_THRESHOLD = 12;

export const RESEARCH_TOOL_SHORTCUTS: ReadonlyArray<ResearchToolShortcut> = [
    {
        to: '/collections',
        label: '专著书架',
        hint: '体系化专题与离线电子书合集',
        icon: 'BookOpen',
    },
    {
        to: '/roadmaps',
        label: '通关路线图',
        hint: '系统学习路径与周度冲刺排期',
        icon: 'TrendingUp',
    },
    {
        to: '/constellation',
        label: '知识星图',
        hint: '原创与前沿热点跨语料关联图谱',
        icon: 'Sparkles',
    },
];

export const ARTICLE_RELATED_CACHE_TTL_MS = 2 * 60 * 1000;

export function getArticleRelatedCacheKey(articleId: number): string {
    return `article:related:${articleId}`;
}

export function resolveSidebarArticleId(
    article?: Pick<Article, 'id'> | null,
    explicitArticleId?: number,
): number | null {
    const candidate = explicitArticleId !== undefined ? explicitArticleId : article?.id;
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) {
        return candidate;
    }
    return null;
}

export function filterSidebarTags<T extends { name: string }>(
    tags: ReadonlyArray<T>,
    query: string,
): T[] {
    const normalized = String(query || '').trim().toLowerCase();
    if (!normalized) return [...tags];
    return tags.filter((tag) => String(tag?.name || '').toLowerCase().includes(normalized));
}

export function mergeRelatedArticles(
    propRelated: ReadonlyArray<ArticleListItem>,
    apiArticles: ReadonlyArray<RelatedArticleSummary>,
    currentArticleId: number | null,
): SidebarRelatedArticleEntry[] {
    const seen = new Set<number>();
    const result: SidebarRelatedArticleEntry[] = [];

    if (apiArticles.length > 0) {
        for (const item of apiArticles) {
            if (!item || typeof item.id !== 'number' || item.id <= 0) continue;
            if (currentArticleId !== null && item.id === currentArticleId) continue;
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            result.push({
                id: item.id,
                title: item.title,
                published_at: item.published_at ?? null,
                category: item.category ?? null,
                match_reasons: Array.isArray(item.match_reasons) ? item.match_reasons : [],
            });
            if (result.length >= 4) break;
        }
        if (result.length > 0) return result;
    }

    for (const item of propRelated) {
        if (!item || typeof item.id !== 'number' || item.id <= 0) continue;
        if (currentArticleId !== null && item.id === currentArticleId) continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push({
            id: item.id,
            title: item.title,
            published_at: item.published_at ?? null,
            category: item.category ?? null,
            match_reasons: [],
        });
        if (result.length >= 5) break;
    }

    return result;
}

export function normalizeRelatedHotspots(
    hotspots: ReadonlyArray<RelatedHotspotSummary>,
): RelatedHotspotSummary[] {
    const seen = new Set<number>();
    const result: RelatedHotspotSummary[] = [];
    for (const item of hotspots) {
        if (!item || typeof item.id !== 'number' || item.id <= 0 || !item.title) continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
        if (result.length >= 2) break;
    }
    return result;
}

export interface ArticleSidebarProps {
    article: Article;
    relatedArticles?: ArticleListItem[];
    /** 可选显式指定当前文章 ID（默认安全读取 article.id） */
    articleId?: number;
}

const ArticleSidebar: React.FC<ArticleSidebarProps> = ({
    article,
    relatedArticles = [],
    articleId,
}) => {
    const { showToast } = useToast();
    const resolvedArticleId = useMemo(
        () => resolveSidebarArticleId(article, articleId),
        [article, articleId],
    );

    const [activeContact, setActiveContact] = useState<'email' | 'qq' | 'wechat' | null>(null);
    const [tagQuery, setTagQuery] = useState('');
    const [tagsExpanded, setTagsExpanded] = useState(false);
    const [crossCorpus, setCrossCorpus] = useState<ArticleRelatedResponse | null>(() => {
        if (resolvedArticleId === null) return null;
        return getCachedValue<ArticleRelatedResponse>(getArticleRelatedCacheKey(resolvedArticleId)) ?? null;
    });

    useEffect(() => {
        setActiveContact(null);
        setTagQuery('');
        setTagsExpanded(false);
    }, [resolvedArticleId]);

    useEffect(() => {
        if (resolvedArticleId === null) {
            setCrossCorpus(null);
            return;
        }
        const cacheKey = getArticleRelatedCacheKey(resolvedArticleId);
        const cached = getCachedValue<ArticleRelatedResponse>(cacheKey) ?? null;
        setCrossCorpus(cached);

        let cancelled = false;
        void swrFetch<ArticleRelatedResponse>(
            cacheKey,
            async () => {
                const response = await api.get<ArticleRelatedResponse>(
                    `/articles/${resolvedArticleId}/related`,
                    { params: { article_limit: 4, hotspot_limit: 2 } },
                );
                return response.data;
            },
            ARTICLE_RELATED_CACHE_TTL_MS,
        )
            .then((data) => {
                if (cancelled) return;
                if (
                    data &&
                    typeof data === 'object' &&
                    (Array.isArray(data.articles) || Array.isArray(data.hotspots))
                ) {
                    setCrossCorpus({
                        article_id: data.article_id ?? resolvedArticleId,
                        series_prefix: data.series_prefix ?? null,
                        articles: Array.isArray(data.articles) ? data.articles : [],
                        hotspots: Array.isArray(data.hotspots) ? data.hotspots : [],
                        total_articles: data.total_articles,
                        total_hotspots: data.total_hotspots,
                    });
                }
            })
            .catch(() => {
                // 网络离线或接口不可用时静默降级，保持既有相关文章与标签展示零报错
            });

        return () => {
            cancelled = true;
        };
    }, [resolvedArticleId]);

    const allTags = useMemo(
        () => (Array.isArray(article.tags) ? article.tags : []),
        [article.tags],
    );
    const hasManyTags = allTags.length > SIDEBAR_TAG_COLLAPSE_THRESHOLD;
    const filteredTags = useMemo(
        () => filterSidebarTags(allTags, tagQuery),
        [allTags, tagQuery],
    );
    const visibleTags = useMemo(() => {
        if (tagQuery.trim()) return filteredTags;
        if (hasManyTags && !tagsExpanded) {
            return filteredTags.slice(0, SIDEBAR_TAG_COLLAPSE_THRESHOLD);
        }
        return filteredTags;
    }, [filteredTags, hasManyTags, tagQuery, tagsExpanded]);

    const displayRelatedArticles = useMemo(
        () =>
            mergeRelatedArticles(
                relatedArticles,
                crossCorpus?.articles ?? [],
                resolvedArticleId,
            ),
        [relatedArticles, crossCorpus, resolvedArticleId],
    );

    const displayRelatedHotspots = useMemo(
        () => normalizeRelatedHotspots(crossCorpus?.hotspots ?? []),
        [crossCorpus],
    );

    // 格式化日期
    const formatDate = (dateStr?: string | null) => {
        if (!dateStr) return '';
        const date = new Date(dateStr);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleDateString('zh-CN', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
        });
    };

    // 根据文章字数计算阅读时间（梯队设置）
    const calculateReadTime = (content?: string): number => {
        if (!content) return 5; // 默认 5 分钟

        // 去除 Markdown 标记，计算纯文字数
        const plainText = content
            .replace(/```[\s\S]*?```/g, '') // 移除代码块
            .replace(/`[^`]*`/g, '') // 移除行内代码
            .replace(/!\[.*?\]\(.*?\)/g, '') // 移除图片
            .replace(/\[.*?\]\(.*?\)/g, '') // 移除链接
            .replace(/[#*_~>\-|]/g, '') // 移除 Markdown 符号
            .replace(/\s+/g, ''); // 移除空格

        const wordCount = plainText.length;

        // 阅读时间梯队（假设中文阅读速度约 400-600 字/分钟）
        if (wordCount < 1000) return 2;        // < 1000 字：2 分钟
        if (wordCount < 3000) return 5;        // 1000-3000 字：5 分钟
        if (wordCount < 6000) return 8;        // 3000-6000 字：8 分钟
        if (wordCount < 10000) return 12;      // 6000-10000 字：12 分钟
        if (wordCount < 15000) return 18;      // 10000-15000 字：18 分钟
        return 25;                              // > 15000 字：25 分钟
    };

    const readTime = article.read_time_minutes || calculateReadTime(article.content_md);

    const toggleContact = (type: 'email' | 'qq' | 'wechat') => {
        setActiveContact(prev => prev === type ? null : type);
    };

    const hasCrossCorpusSection =
        displayRelatedArticles.length > 0 || displayRelatedHotspots.length > 0;

    return (
        <aside className="hidden lg:block w-72 flex-shrink-0 pl-6 pr-6 pt-0">
            <div className="sticky top-24 space-y-4">
                {/* 作者卡片 */}
                <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors">
                    <div className="flex items-center gap-3 mb-4">
                        <img
                            src={article.author?.avatar_url ? getFileUrl(article.author.avatar_url) : '/default-avatar.png'}
                            alt={article.author?.display_name || '作者'}
                            loading="lazy"
                            decoding="async"
                            className="w-11 h-11 rounded-full object-cover border border-slate-200/80 dark:border-slate-700"
                        />
                        <div className="min-w-0">
                            <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate transition-colors">
                                {article.author?.display_name || '千禧'}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 transition-colors">博主</div>
                        </div>
                    </div>

                    {/* 联系方式 - 图标横排交互 */}
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 transition-colors">
                        <div className="flex items-center gap-2 mb-3">
                            {article.author?.email && (
                                <button
                                    type="button"
                                    onClick={() => toggleContact('email')}
                                    className={`p-2 rounded-lg transition-colors ${activeContact === 'email' ? 'bg-primary-50 dark:bg-primary-500/15 text-primary-600 dark:text-primary-400' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'}`}
                                    title="查看邮箱"
                                >
                                    <Icons.Mail className="w-4 h-4" />
                                </button>
                            )}
                            {article.author?.qq && (
                                <button
                                    type="button"
                                    onClick={() => toggleContact('qq')}
                                    className={`p-2 rounded-lg transition-colors ${activeContact === 'qq' ? 'bg-[#12B7F5]/10 text-[#12B7F5]' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'}`}
                                    title="查看 QQ"
                                >
                                    <Icons.QQ className="w-4 h-4" />
                                </button>
                            )}
                            {article.author?.wechat && (
                                <button
                                    type="button"
                                    onClick={() => toggleContact('wechat')}
                                    className={`p-2 rounded-lg transition-colors ${activeContact === 'wechat' ? 'bg-[#07C160]/10 text-[#07C160]' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'}`}
                                    title="查看微信"
                                >
                                    <Icons.WeChat className="w-4 h-4" />
                                </button>
                            )}
                            {article.author?.github && (
                                <a
                                    href={article.author.github.startsWith('http') ? article.author.github : `https://github.com/${article.author.github}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-2 rounded-lg transition-colors text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                                    title="GitHub"
                                >
                                    <Icons.Github className="w-4 h-4" />
                                </a>
                            )}
                            {article.author?.bilibili && (
                                <a
                                    href={article.author.bilibili.startsWith('http') ? article.author.bilibili : `https://space.bilibili.com/${article.author.bilibili}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-2 rounded-lg transition-colors text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#FB7299]"
                                    title="Bilibili"
                                >
                                    <div className="w-4 h-4 flex items-center justify-center text-[10px] font-bold border border-current rounded-sm select-none">B</div>
                                </a>
                            )}
                        </div>

                        {activeContact && (
                            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 rounded-lg p-3 animate-fade-in-down transition-colors">
                                {activeContact === 'email' && (
                                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                                        <span className="font-semibold text-primary-600 dark:text-primary-400 min-w-[32px]">Email</span>
                                        <a href={`mailto:${article.author?.email}`} className="truncate hover:underline select-all">
                                            {article.author?.email}
                                        </a>
                                    </div>
                                )}
                                {activeContact === 'qq' && (
                                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                                        <span className="font-semibold text-[#12B7F5] min-w-[32px]">QQ</span>
                                        <span className="select-all">{article.author?.qq}</span>
                                    </div>
                                )}
                                {activeContact === 'wechat' && (
                                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                                        <span className="font-semibold text-[#07C160] min-w-[32px]">微信</span>
                                        <span className="select-all">{article.author?.wechat}</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* 文章信息 */}
                <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3.5 flex items-center gap-2">
                        <Icons.Calendar className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                        文章信息
                    </h3>
                    <div className="space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
                        <div className="flex items-center justify-between gap-2">
                            <span>发布日期</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">{formatDate(article.created_at)}</span>
                        </div>
                        {article.updated_at && article.updated_at !== article.created_at && (
                            <div className="flex items-center justify-between gap-2">
                                <span>最后更新</span>
                                <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">{formatDate(article.updated_at)}</span>
                            </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                            <span>阅读量</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">{article.view_count}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span>点赞数</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">{article.like_count}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span>预计阅读</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">{readTime} 分钟</span>
                        </div>
                    </div>
                </div>

                {/* 分享 */}
                <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-2">
                        <Icons.Share2 className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                        分享文章
                    </h3>
                    <button
                        type="button"
                        onClick={async () => {
                            const success = await copyToClipboard(window.location.href);
                            if (success) {
                                showToast('链接已复制到剪贴板！', 'success');
                            } else {
                                showToast('复制失败，请手动复制', 'error');
                            }
                        }}
                        className="w-full py-2 px-3 bg-slate-50 dark:bg-slate-800/80 hover:bg-primary-50 dark:hover:bg-primary-500/10 text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 text-xs rounded-lg border border-slate-200/80 dark:border-slate-700/80 hover:border-primary-300 dark:hover:border-primary-500/40 transition-colors flex items-center justify-center gap-2 font-medium"
                    >
                        <Icons.Copy className="w-3.5 h-3.5" />
                        复制文章链接
                    </button>
                </div>

                {/* 研究生态快捷跳转胶囊 */}
                <div
                    data-testid="research-tool-shortcuts"
                    className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors"
                >
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-2">
                        <Icons.Sparkles className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                        研究生态直达
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                        {RESEARCH_TOOL_SHORTCUTS.map((shortcut) => {
                            const IconComp = Icons[shortcut.icon];
                            return (
                                <Link
                                    key={shortcut.to}
                                    to={shortcut.to}
                                    title={shortcut.hint}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700/80 hover:bg-primary-50 dark:hover:bg-primary-500/15 hover:text-primary-600 dark:hover:text-primary-400 hover:border-primary-200 dark:hover:border-primary-500/40 transition-colors no-underline hover:no-underline"
                                >
                                    <IconComp className="w-3 h-3 shrink-0 text-primary-500 dark:text-primary-400" />
                                    <span>{shortcut.label}</span>
                                </Link>
                            );
                        })}
                    </div>
                </div>

                {/* 文章标签（超过 12 个时支持 0ms 标签快筛 + 平滑展开/收起） */}
                {allTags.length > 0 && (
                    <div
                        data-testid="article-sidebar-tags"
                        className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors"
                    >
                        <div className="flex items-center justify-between gap-2 mb-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-2">
                                <Icons.Tags className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                                文章标签
                            </h3>
                            {hasManyTags && (
                                <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                                    {tagQuery.trim()
                                        ? `${filteredTags.length}/${allTags.length}`
                                        : `${allTags.length}`}
                                </span>
                            )}
                        </div>

                        {hasManyTags && (
                            <div className="relative mb-2.5">
                                <Icons.Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                    type="text"
                                    value={tagQuery}
                                    onChange={(e) => setTagQuery(e.target.value)}
                                    placeholder="快筛标签..."
                                    aria-label="筛选文章标签"
                                    className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-primary-400/60 focus:border-primary-300 dark:focus:border-primary-500/50 transition-colors"
                                />
                                {tagQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setTagQuery('')}
                                        aria-label="清空标签筛选"
                                        className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                                    >
                                        <Icons.X className="w-3 h-3" />
                                    </button>
                                )}
                            </div>
                        )}

                        {visibleTags.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                                {visibleTags.map((tag) => (
                                    <Link
                                        key={tag.id}
                                        to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                                        className="px-2.5 py-1 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 text-xs rounded-md hover:bg-primary-50 dark:hover:bg-primary-500/10 hover:text-primary-600 dark:hover:text-primary-400 hover:border-primary-200 dark:hover:border-primary-500/30 transition-colors font-medium border border-slate-200/80 dark:border-slate-700/80 no-underline hover:no-underline max-w-full truncate"
                                    >
                                        #{tag.name}
                                    </Link>
                                ))}
                            </div>
                        ) : (
                            <div className="text-xs text-slate-400 dark:text-slate-500 py-1.5 flex items-center justify-between gap-2">
                                <span className="truncate">未找到匹配标签</span>
                                <button
                                    type="button"
                                    onClick={() => setTagQuery('')}
                                    className="text-primary-600 dark:text-primary-400 hover:underline shrink-0"
                                >
                                    重置
                                </button>
                            </div>
                        )}

                        {hasManyTags && !tagQuery.trim() && (
                            <button
                                type="button"
                                onClick={() => setTagsExpanded((prev) => !prev)}
                                aria-expanded={tagsExpanded}
                                className="mt-2.5 w-full py-1.5 px-2.5 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 bg-slate-50/80 dark:bg-slate-800/50 hover:bg-primary-50/70 dark:hover:bg-primary-500/10 border border-slate-200/70 dark:border-slate-700/70 transition-colors flex items-center justify-center gap-1"
                            >
                                {tagsExpanded ? (
                                    <>
                                        <span>收起标签</span>
                                        <Icons.ChevronUp className="w-3.5 h-3.5" />
                                    </>
                                ) : (
                                    <>
                                        <span>展开全部 {allTags.length} 个标签</span>
                                        <Icons.ChevronDown className="w-3.5 h-3.5" />
                                    </>
                                )}
                            </button>
                        )}
                    </div>
                )}

                {/* 系列文章目录 */}
                {article.category && (
                    <SeriesDirectory currentArticleId={article.id} category={article.category} />
                )}

                {/* 跨语料延伸推荐（同脉络原创深文 + 高分互补前沿热点） */}
                {hasCrossCorpusSection && (
                    <div
                        data-testid="article-sidebar-related"
                        className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors"
                    >
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-2">
                            <Icons.ChevronRight className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                            相关推荐
                        </h3>

                        {displayRelatedArticles.length > 0 && (
                            <div className="space-y-3">
                                {displayRelatedArticles.map((item) => (
                                    <Link
                                        key={item.id}
                                        to={`/articles/${item.id}`}
                                        onMouseEnter={() => prefetchArticleDetail(item.id)}
                                        onFocus={() => prefetchArticleDetail(item.id)}
                                        className="block group no-underline hover:no-underline min-w-0"
                                    >
                                        <div className="text-xs font-medium text-slate-700 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors line-clamp-2">
                                            {item.title}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                            {item.match_reasons && item.match_reasons[0] && (
                                                <span className="px-1.5 py-0.5 rounded bg-primary-50 dark:bg-primary-500/15 text-primary-600 dark:text-primary-400 text-[10px] font-medium truncate max-w-full">
                                                    {item.match_reasons[0]}
                                                </span>
                                            )}
                                            {item.published_at && (
                                                <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                                    {formatDate(item.published_at)}
                                                </span>
                                            )}
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        )}

                        {displayRelatedHotspots.length > 0 && (
                            <div
                                data-testid="cross-corpus-hotspots"
                                className={
                                    displayRelatedArticles.length > 0
                                        ? 'mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3'
                                        : 'space-y-3'
                                }
                            >
                                <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                                    <Icons.Sparkles className="w-3 h-3 shrink-0" />
                                    <span>前沿热点互补</span>
                                </div>
                                {displayRelatedHotspots.map((hotspot) => (
                                    <Link
                                        key={hotspot.id}
                                        to={`/hotspots/${hotspot.id}`}
                                        className="block group no-underline hover:no-underline min-w-0"
                                    >
                                        <div className="text-xs font-medium text-slate-700 dark:text-slate-200 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors line-clamp-2">
                                            {hotspot.title}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                            {typeof hotspot.review_score === 'number' && hotspot.review_score > 0 && (
                                                <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold tabular-nums">
                                                    {hotspot.review_score}分
                                                </span>
                                            )}
                                            {(hotspot.match_reasons?.[0] || hotspot.topic_tag || hotspot.primary_category) && (
                                                <span className="text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-[140px]">
                                                    {hotspot.match_reasons?.[0] || hotspot.topic_tag || hotspot.primary_category}
                                                </span>
                                            )}
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </aside>
    );
};

export default ArticleSidebar;
