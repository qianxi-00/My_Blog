/**
 * 个人中心 Tab 3: 我的收藏 & 点赞（类型/关键词快筛 + 标准 Netscape 浏览器书签 .html / Markdown 清单导出）
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bookmark,
  Download,
  FileText,
  Heart,
  MessageSquare,
  Search,
  ThumbsUp,
  X,
} from 'lucide-react';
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
import { downloadTextFile } from '../../utils/aihotTools';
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

const BOOKMARK_FOLDER_ORDER: BookmarkTargetType[] = ['article', 'hotspot', 'thread', 'prompt'];

const DEFAULT_BOOKMARK_ORIGIN = 'https://blog.qianxi7988.me';

/**
 * 严格转义 HTML 文本与属性值，并剥离不可见 ASCII 控制字符（防止 XSS 与 Netscape 书签结构注入）。
 */
export function escapeHtmlAttr(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveSafeOrigin(origin?: string): string {
  const candidate =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '') ||
    DEFAULT_BOOKMARK_ORIGIN;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // fallback below
  }
  return DEFAULT_BOOKMARK_ORIGIN;
}

/**
 * 严格校验并标准化书签链接：
 * - 仅允许 `http:` / `https:` 绝对地址与单斜杠站内相对路径（含 `#/` SPA 路径）
 * - 拦截 `javascript:` / `data:` / `vbscript:` / `file:` / `//evil` / 控制字符混淆等危险输入
 */
export function sanitizeBookmarkHref(rawUrl: unknown, origin?: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // 拦截包含任何 ASCII 控制字符的混淆 URL（如 java\tscript:、\n 等）
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;

  const safeOrigin = resolveSafeOrigin(origin);

  // SPA Hash 路由（/#/articles/1 或 #/articles/1）视为站内相对路径
  let candidate = trimmed;
  if (candidate.startsWith('/#/')) {
    candidate = candidate.slice(2);
  } else if (candidate.startsWith('#/')) {
    candidate = candidate.slice(1);
  }

  // 协议相对 URL（//evil.com）直接拦截
  if (candidate.startsWith('//')) return null;

  if (candidate.startsWith('/')) {
    try {
      const resolved = new URL(candidate, safeOrigin);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
      return resolved.href;
    } catch {
      return null;
    }
  }

  // 若包含冒号但不是 http:// 或 https://，视为非安全协议一律拦截
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.href;
    } catch {
      return null;
    }
  }

  // 其它裸字符串（无前导 / 且无协议）按未知输入拦截，避免误放行混淆负载
  return null;
}

function toUnixSeconds(iso: string | undefined, fallbackDate: Date): number {
  const parsed = iso ? Date.parse(iso) : Number.NaN;
  const ms = Number.isFinite(parsed) ? parsed : fallbackDate.getTime();
  return Math.max(0, Math.floor(ms / 1000));
}

function escapeMarkdownText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/([\\[\]<>])/g, '\\$1')
    .trim();
}

/**
 * 过滤收藏条目（关键词匹配标题、摘要、分类与类型名；可选分类胶囊过滤）。
 */
export function filterBookmarks(
  items: ReadonlyArray<BookmarkItem>,
  keyword: string,
  category: string = 'all',
): BookmarkItem[] {
  const trimmed = (keyword || '').trim().toLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  return items.filter((item) => {
    const itemCat = typeof item.extra?.category === 'string' ? item.extra.category.trim() : '';
    if (category !== 'all' && itemCat !== category) return false;
    if (tokens.length === 0) return true;
    const typeLabel = BOOKMARK_TYPE_META[item.target_type]?.label || item.target_type;
    const haystack = [item.title || '', item.summary || '', itemCat, typeLabel]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * 生成标准 Netscape Bookmark File Format (.html)，可直接导入 Chrome / Edge / Arc / Firefox / Raindrop.io。
 * 所有标题、摘要、目录名均严格 HTML 转义，所有 URL 经 sanitizeBookmarkHref 消毒拦截。
 */
export function buildNetscapeBookmarksHtml(
  items: ReadonlyArray<BookmarkItem>,
  opts?: { origin?: string; folderName?: string; exportedAt?: Date },
): { html: string; exportedCount: number; skippedCount: number } {
  const exportedAt = opts?.exportedAt ?? new Date();
  const rootStamp = Math.floor(exportedAt.getTime() / 1000);
  const folderName = escapeHtmlAttr(opts?.folderName || 'DevLog 收藏夹');
  const origin = resolveSafeOrigin(opts?.origin);

  const buckets = new Map<BookmarkTargetType, Array<{ item: BookmarkItem; href: string }>>();
  let exportedCount = 0;
  let skippedCount = 0;

  for (const item of items) {
    const safeHref = sanitizeBookmarkHref(item.link, origin);
    if (!safeHref) {
      skippedCount += 1;
      continue;
    }
    const bucketKey: BookmarkTargetType = BOOKMARK_FOLDER_ORDER.includes(item.target_type)
      ? item.target_type
      : 'article';
    const list = buckets.get(bucketKey) || [];
    list.push({ item, href: safeHref });
    buckets.set(bucketKey, list);
    exportedCount += 1;
  }

  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file.',
    '     It will be read and overwritten.',
    '     DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    `    <DT><H3 ADD_DATE="${rootStamp}" LAST_MODIFIED="${rootStamp}">${folderName}</H3>`,
    '    <DL><p>',
  ];

  for (const typeKey of BOOKMARK_FOLDER_ORDER) {
    const entries = buckets.get(typeKey);
    if (!entries || entries.length === 0) continue;
    const typeLabel = escapeHtmlAttr(BOOKMARK_TYPE_META[typeKey]?.label || typeKey);
    lines.push(
      `        <DT><H3 ADD_DATE="${rootStamp}" LAST_MODIFIED="${rootStamp}">${typeLabel}</H3>`,
    );
    lines.push('        <DL><p>');
    for (const { item, href } of entries) {
      const addDate = toUnixSeconds(item.created_at, exportedAt);
      const safeTitle = escapeHtmlAttr(item.title || '未命名收藏');
      const safeHrefAttr = escapeHtmlAttr(href);
      lines.push(`            <DT><A HREF="${safeHrefAttr}" ADD_DATE="${addDate}">${safeTitle}</A>`);
      if (item.summary && String(item.summary).trim()) {
        lines.push(`            <DD>${escapeHtmlAttr(String(item.summary).trim())}`);
      }
    }
    lines.push('        </DL><p>');
  }

  lines.push('    </DL><p>');
  lines.push('</DL><p>');

  return {
    html: lines.join('\n'),
    exportedCount,
    skippedCount,
  };
}

/**
 * 生成分组 Markdown 阅读清单 (.md)，所有链接均经过 sanitizeBookmarkHref 消毒。
 */
export function buildBookmarksMarkdown(
  items: ReadonlyArray<BookmarkItem>,
  opts?: { origin?: string; exportedAt?: Date },
): { markdown: string; exportedCount: number; skippedCount: number } {
  const exportedAt = opts?.exportedAt ?? new Date();
  const origin = resolveSafeOrigin(opts?.origin);
  const buckets = new Map<BookmarkTargetType, Array<{ item: BookmarkItem; href: string }>>();
  let exportedCount = 0;
  let skippedCount = 0;

  for (const item of items) {
    const safeHref = sanitizeBookmarkHref(item.link, origin);
    if (!safeHref) {
      skippedCount += 1;
      continue;
    }
    const bucketKey: BookmarkTargetType = BOOKMARK_FOLDER_ORDER.includes(item.target_type)
      ? item.target_type
      : 'article';
    const list = buckets.get(bucketKey) || [];
    list.push({ item, href: safeHref });
    buckets.set(bucketKey, list);
    exportedCount += 1;
  }

  const lines: string[] = [
    '# DevLog 收藏阅读清单',
    '',
    `- 导出时间：${exportedAt.toLocaleString('zh-CN', { hour12: false })}`,
    `- 收录条目：${exportedCount} 条${skippedCount > 0 ? `（已跳过 ${skippedCount} 条不安全或无效链接）` : ''}`,
    '',
  ];

  for (const typeKey of BOOKMARK_FOLDER_ORDER) {
    const entries = buckets.get(typeKey);
    if (!entries || entries.length === 0) continue;
    const typeLabel = BOOKMARK_TYPE_META[typeKey]?.label || typeKey;
    lines.push(`## ${typeLabel} (${entries.length})`);
    lines.push('');
    for (const { item, href } of entries) {
      const safeTitle = escapeMarkdownText(item.title || '未命名收藏');
      const safeSummary = item.summary ? escapeMarkdownText(item.summary) : '';
      const safeHrefMd = href.replace(/\)/g, '%29').replace(/\(/g, '%28');
      const category =
        typeof item.extra?.category === 'string' && item.extra.category.trim()
          ? ` \`${escapeMarkdownText(item.extra.category)}\``
          : '';
      const dateStr = item.created_at
        ? new Date(item.created_at).toLocaleDateString('zh-CN')
        : '';
      lines.push(
        `- [${safeTitle}](${safeHrefMd})${category}${dateStr ? ` · ${dateStr}` : ''}${
          safeSummary ? ` — ${safeSummary}` : ''
        }`,
      );
    }
    lines.push('');
  }

  return {
    markdown: lines.join('\n'),
    exportedCount,
    skippedCount,
  };
}

function formatExportDateTag(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

const CollectionsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'bookmarks' | 'likes'>('bookmarks');

  // Bookmarks state
  const [bmFilter, setBmFilter] = useState<BookmarkFilter>('all');
  const [bmCategory, setBmCategory] = useState<string>('all');
  const [bmSearch, setBmSearch] = useState('');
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

  const availableCategories = useMemo(() => {
    const seen = new Set<string>();
    for (const item of bookmarks) {
      const cat = typeof item.extra?.category === 'string' ? item.extra.category.trim() : '';
      if (cat) seen.add(cat);
      if (seen.size >= 5) break;
    }
    return Array.from(seen);
  }, [bookmarks]);

  const filteredBookmarks = useMemo(
    () => filterBookmarks(bookmarks, bmSearch, bmCategory),
    [bookmarks, bmSearch, bmCategory],
  );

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

  const handleExportBookmarks = (format: 'html' | 'md') => {
    if (filteredBookmarks.length === 0) {
      showToast('当前没有可导出的收藏条目', 'error');
      return;
    }
    const now = new Date();
    const dateTag = formatExportDateTag(now);
    const origin = resolveSafeOrigin();

    if (format === 'html') {
      const { html, exportedCount, skippedCount } = buildNetscapeBookmarksHtml(filteredBookmarks, {
        origin,
        exportedAt: now,
      });
      if (exportedCount === 0) {
        showToast('未检测到可安全导出的 HTTP/站内链接', 'error');
        return;
      }
      const ok = downloadTextFile(
        `devlog-bookmarks-${dateTag}.html`,
        html,
        'text/html;charset=utf-8',
      );
      if (ok) {
        showToast(
          `已导出 ${exportedCount} 条浏览器标准书签 (.html)${
            skippedCount > 0 ? `，已拦截 ${skippedCount} 条不安全链接` : ''
          }`,
          'success',
        );
      } else {
        showToast('导出失败，请检查浏览器下载权限', 'error');
      }
      return;
    }

    const { markdown, exportedCount, skippedCount } = buildBookmarksMarkdown(filteredBookmarks, {
      origin,
      exportedAt: now,
    });
    if (exportedCount === 0) {
      showToast('未检测到可安全导出的 HTTP/站内链接', 'error');
      return;
    }
    const ok = downloadTextFile(
      `devlog-reading-list-${dateTag}.md`,
      markdown,
      'text/markdown;charset=utf-8',
    );
    if (ok) {
      showToast(
        `已导出 ${exportedCount} 条 Markdown 阅读清单 (.md)${
          skippedCount > 0 ? `，已拦截 ${skippedCount} 条不安全链接` : ''
        }`,
        'success',
      );
    } else {
      showToast('导出失败，请检查浏览器下载权限', 'error');
    }
  };

  const likesTotalPages = likesData
    ? Math.max(1, Math.ceil(Math.max(likesData.total_threads, likesData.total_posts) / 12))
    : 1;

  const hasBmLocalFilter = bmSearch.trim().length > 0 || bmCategory !== 'all';

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      {/* 收藏 / 点赞 二级切换 + 导出操作 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              data-testid="collections-export-html"
              disabled={bmLoading || filteredBookmarks.length === 0}
              onClick={() => handleExportBookmarks('html')}
              title="导出为 Netscape 标准浏览器书签 (.html)，可直接导入 Chrome / Edge / Arc / Firefox / Raindrop.io"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200/90 dark:border-sky-500/30 bg-sky-50/70 hover:bg-sky-100/80 dark:bg-sky-500/10 dark:hover:bg-sky-500/20 text-xs font-medium text-sky-700 dark:text-sky-300 disabled:opacity-40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出书签 .html
            </button>
            <button
              type="button"
              data-testid="collections-export-md"
              disabled={bmLoading || filteredBookmarks.length === 0}
              onClick={() => handleExportBookmarks('md')}
              title="导出为分组 Markdown 阅读清单 (.md)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              阅读清单 .md
            </button>
          </div>
        )}
      </div>

      {subTab === 'bookmarks' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {BOOKMARK_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => {
                    setBmFilter(f.key);
                    setBmCategory('all');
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

            {availableCategories.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setBmCategory('all')}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                    bmCategory === 'all'
                      ? 'border-sky-400 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  全部分类
                </button>
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setBmCategory((prev) => (prev === cat ? 'all' : cat))}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                      bmCategory === cat
                        ? 'border-sky-400 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                        : 'border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {bookmarks.length > 0 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                data-testid="collections-search-input"
                aria-label="快筛收藏内容"
                value={bmSearch}
                onChange={(e) => setBmSearch(e.target.value)}
                placeholder="快筛当前页收藏标题、摘要或分类…"
                className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
              />
              {bmSearch && (
                <button
                  type="button"
                  aria-label="清空收藏筛选词"
                  onClick={() => setBmSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'bookmarks' ? (
        bmLoading ? (
          <ListSkeleton rows={3} />
        ) : bookmarks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
            <Bookmark className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无收藏内容</p>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              浏览文章、AI 热点、Prompt 或论坛帖子时点击收藏即可随时回看，并导出为浏览器标准书签
            </p>
          </div>
        ) : filteredBookmarks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-10 text-center space-y-2">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              未匹配到符合当前筛选条件的收藏条目
            </p>
            {hasBmLocalFilter && (
              <button
                type="button"
                onClick={() => {
                  setBmSearch('');
                  setBmCategory('all');
                }}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                重置筛选
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-2.5">
              {filteredBookmarks.map((item) => {
                const typeMeta = BOOKMARK_TYPE_META[item.target_type] || BOOKMARK_TYPE_META.article;
                const category =
                  typeof item.extra?.category === 'string' ? item.extra.category : null;
                const available = item.extra?.available !== false;
                const key = `${item.target_type}:${item.target_id}`;
                return (
                  <div
                    key={item.id}
                    data-testid={`bookmark-item-${item.id}`}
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
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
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
