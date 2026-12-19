/**
 * 个人中心 Tab 3: 我的收藏 & 点赞
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, Heart, MessageSquare, ThumbsUp } from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useToast } from '../Toast';
import { normalizeSitePath } from '../../api/agent';
import {
  BookmarkItem,
  BookmarkTargetType,
  MyLikesResponse,
  getMyBookmarks,
  getMyLikes,
  toggleBookmark,
} from '../../api/users';
import { errorText } from '../../utils/errors';
import { BOOKMARK_TYPE_META, SimplePagination } from './UserShared';

type BookmarkFilter = 'all' | BookmarkTargetType;

const BOOKMARK_FILTERS: Array<{ key: BookmarkFilter; label: string }> = [
  { key: 'all', label: '全部收藏' },
  { key: 'article', label: '文章' },
  { key: 'hotspot', label: '热点' },
  { key: 'thread', label: '论坛帖' },
  { key: 'prompt', label: 'Prompt' },
];

const CollectionsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'bookmarks' | 'likes'>('bookmarks');

  // Bookmarks state
  const [bmFilter, setBmFilter] = useState<BookmarkFilter>('all');
  const [bmPage, setBmPage] = useState(1);
  const [bmTotalPages, setBmTotalPages] = useState(1);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [bmLoading, setBmLoading] = useState(true);
  const [removingKey, setRemovingKey] = useState<string | null>(null);

  // Likes state
  const [likesPage, setLikesPage] = useState(1);
  const [likesData, setLikesData] = useState<MyLikesResponse | null>(null);
  const [likesLoading, setLikesLoading] = useState(false);

  const fetchBookmarks = useCallback(async () => {
    setBmLoading(true);
    try {
      const res = await getMyBookmarks({
        target_type: bmFilter === 'all' ? undefined : bmFilter,
        page: bmPage,
        page_size: 12,
      });
      setBookmarks(res.data || []);
      setBmTotalPages(res.total_pages || 1);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载收藏夹失败'), 'error');
        setBookmarks([]);
      }
    } finally {
      setBmLoading(false);
    }
  }, [bmFilter, bmPage, onAuthError, showToast]);

  const fetchLikes = useCallback(async () => {
    setLikesLoading(true);
    try {
      const res = await getMyLikes({ page: likesPage, page_size: 12 });
      setLikesData(res);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载点赞记录失败'), 'error');
        setLikesData({ threads: [], posts: [], total_threads: 0, total_posts: 0 });
      }
    } finally {
      setLikesLoading(false);
    }
  }, [likesPage, onAuthError, showToast]);

  useEffect(() => {
    if (subTab === 'bookmarks') {
      void fetchBookmarks();
    } else {
      void fetchLikes();
    }
  }, [subTab, fetchBookmarks, fetchLikes]);

  const handleUnbookmark = async (item: BookmarkItem) => {
    const key = `${item.target_type}:${item.target_id}`;
    setRemovingKey(key);
    try {
      await toggleBookmark(item.target_type, item.target_id);
      setBookmarks((prev) =>
        prev.filter((b) => !(b.target_type === item.target_type && b.target_id === item.target_id))
      );
      showToast('已取消收藏', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '取消收藏失败'), 'error');
      }
    } finally {
      setRemovingKey(null);
    }
  };

  const likesTotalPages = likesData
    ? Math.max(1, Math.ceil(Math.max(likesData.total_threads, likesData.total_posts) / 12))
    : 1;

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      {/* 收藏 / 点赞 二级切换 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950 p-1 w-fit">
          <button
            type="button"
            onClick={() => setSubTab('bookmarks')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'bookmarks'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            我的收藏
          </button>
          <button
            type="button"
            onClick={() => setSubTab('likes')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'likes'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Heart className="w-3.5 h-3.5" />
            我的点赞
          </button>
        </div>

        {subTab === 'bookmarks' && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {BOOKMARK_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setBmFilter(f.key);
                  setBmPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  bmFilter === f.key
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {subTab === 'bookmarks' ? (
        bmLoading ? (
          <ListSkeleton rows={3} />
        ) : bookmarks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
            <Bookmark className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无收藏内容</p>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              浏览文章、AI 热点、Prompt 或论坛帖子时点击收藏即可随时回看
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-2.5">
              {bookmarks.map((item) => {
                const typeMeta = BOOKMARK_TYPE_META[item.target_type] || BOOKMARK_TYPE_META.article;
                const category =
                  typeof item.extra?.category === 'string' ? item.extra.category : null;
                const available = item.extra?.available !== false;
                const key = `${item.target_type}:${item.target_id}`;
                return (
                  <div
                    key={item.id}
                    className="cv-auto-compact rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${typeMeta.className}`}
                        >
                          {typeMeta.label}
                        </span>
                        {category && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {category}
                          </span>
                        )}
                        <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                          收藏于 {new Date(item.created_at).toLocaleDateString('zh-CN')}
                        </span>
                      </div>
                      {available ? (
                        <Link
                          to={normalizeSitePath(item.link)}
                          className="block text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors line-clamp-1"
                        >
                          {item.title}
                        </Link>
                      ) : (
                        <div className="text-sm font-medium text-slate-400 dark:text-slate-500 line-clamp-1">
                          {item.title}
                        </div>
                      )}
                      {item.summary && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                          {item.summary}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {available && (
                        <Link
                          to={normalizeSitePath(item.link)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                        >
                          直达
                        </Link>
                      )}
                      <button
                        type="button"
                        disabled={removingKey === key}
                        onClick={() => void handleUnbookmark(item)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-50 transition-colors"
                      >
                        {removingKey === key ? '处理中…' : '取消收藏'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <SimplePagination page={bmPage} totalPages={bmTotalPages} onChange={setBmPage} />
          </>
        )
      ) : likesLoading || !likesData ? (
        <ListSkeleton rows={3} />
      ) : likesData.threads.length === 0 && likesData.posts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <Heart className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无点赞记录</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            你在社区点赞过的主题与楼层回复会同步展示在这里
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {likesData.threads.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                点赞的主题 ({likesData.total_threads})
              </div>
              {likesData.threads.map((t) => (
                <Link
                  key={`lt-${t.id}`}
                  to={normalizeSitePath(t.link)}
                  className="cv-auto-compact group flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 px-4 py-3 hover:border-sky-400/80 dark:hover:border-sky-600 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      {t.category_name && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                          {t.category_name}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {new Date(t.liked_at).toLocaleDateString('zh-CN')}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                      {t.title}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {t.like_count}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="w-3.5 h-3.5" />
                      {t.reply_count}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {likesData.posts.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                点赞的回复 ({likesData.total_posts})
              </div>
              {likesData.posts.map((p) => (
                <Link
                  key={`lp-${p.id}`}
                  to={normalizeSitePath(p.link)}
                  className="cv-auto-compact group block rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 px-4 py-3 hover:border-sky-400/80 dark:hover:border-sky-600 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-600 dark:text-slate-300 shrink-0">
                        #{p.floor} 楼
                      </span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                        {p.thread_title}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                      {new Date(p.liked_at).toLocaleDateString('zh-CN')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {p.content_preview}
                  </p>
                </Link>
              ))}
            </div>
          )}

          <SimplePagination page={likesPage} totalPages={likesTotalPages} onChange={setLikesPage} />
        </div>
      )}
    </div>
  );
};

export default CollectionsTab;
