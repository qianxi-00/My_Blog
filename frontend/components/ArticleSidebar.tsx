import React from 'react';
import { Link } from 'react-router-dom';
import { Icons } from './Icons';
import { useToast } from './Toast';
import { Article, ArticleListItem } from '../api/articles';
import { getFileUrl } from '../api/config';
import { copyToClipboard } from '../utils/helpers';
import SeriesDirectory from './SeriesDirectory';

interface ArticleSidebarProps {
    article: Article;
    relatedArticles?: ArticleListItem[];
}

const ArticleSidebar: React.FC<ArticleSidebarProps> = ({ article, relatedArticles = [] }) => {
    const { showToast } = useToast();
    // 格式化日期
    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr);
        return date.toLocaleDateString('zh-CN', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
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

    const [activeContact, setActiveContact] = React.useState<'email' | 'qq' | 'wechat' | null>(null);

    const toggleContact = (type: 'email' | 'qq' | 'wechat') => {
        setActiveContact(prev => prev === type ? null : type);
    };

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

                {/* 文章标签 */}
                {article.tags && article.tags.length > 0 && (
                    <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-2">
                            <Icons.Tags className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                            文章标签
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                            {article.tags.map((tag: any) => (
                                <Link
                                    key={tag.id}
                                    to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                                    className="px-2.5 py-1 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 text-xs rounded-md hover:bg-primary-50 dark:hover:bg-primary-500/10 hover:text-primary-600 dark:hover:text-primary-400 hover:border-primary-200 dark:hover:border-primary-500/30 transition-colors font-medium border border-slate-200/80 dark:border-slate-700/80 no-underline hover:no-underline"
                                >
                                    #{tag.name}
                                </Link>
                            ))}
                        </div>
                    </div>
                )}

                {/* 系列文章目录 */}
                {article.category && (
                    <SeriesDirectory currentArticleId={article.id} category={article.category} />
                )}

                {/* 相关文章 */}
                {relatedArticles.length > 0 && (
                    <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200/80 dark:border-slate-800 p-5 transition-colors">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-2">
                            <Icons.ChevronRight className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
                            相关推荐
                        </h3>
                        <div className="space-y-3">
                            {relatedArticles.slice(0, 5).map((item) => (
                                <Link
                                    key={item.id}
                                    to={`/articles/${item.id}`}
                                    className="block group no-underline hover:no-underline"
                                >
                                    <div className="text-xs font-medium text-slate-700 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors line-clamp-2">
                                        {item.title}
                                    </div>
                                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 tabular-nums">
                                        {item.published_at ? formatDate(item.published_at) : ''}
                                    </div>
                                </Link>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </aside>
    );
};

export default ArticleSidebar;
