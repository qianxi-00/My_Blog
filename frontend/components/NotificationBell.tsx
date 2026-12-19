import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Check, CheckCheck, Download, ExternalLink, Inbox, Search, X } from 'lucide-react';
import Avatar from './Avatar';
import { Skeleton } from './Skeleton';
import {
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  NotificationItem,
} from '../api/notifications';

const POLL_INTERVAL_MS = 60_000;

export type NotificationCategory = 'comment' | 'system';
export type NotificationFilter = 'all' | 'unread' | 'comment' | 'system';

export const NOTIFICATION_FILTER_TABS: ReadonlyArray<{
  id: NotificationFilter;
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'unread', label: '未读' },
  { id: 'comment', label: '💬 评论/回复' },
  { id: 'system', label: '🔔 系统/社区' },
];

export function classifyNotification(
  item: Pick<NotificationItem, 'type' | 'title' | 'snippet'>,
): NotificationCategory {
  const normalizedType = (item.type || '').trim().toLowerCase();
  if (
    normalizedType === 'comment_reply' ||
    normalizedType === 'forum_reply' ||
    normalizedType.includes('comment') ||
    normalizedType.includes('reply') ||
    normalizedType.includes('mention')
  ) {
    return 'comment';
  }
  if (
    normalizedType === 'forum_accepted' ||
    normalizedType === 'article_review' ||
    normalizedType === 'prompt_review' ||
    normalizedType.includes('system') ||
    normalizedType.includes('review') ||
    normalizedType.includes('audit') ||
    normalizedType.includes('announce') ||
    normalizedType.includes('badge') ||
    normalizedType.includes('accepted')
  ) {
    return 'system';
  }
  const combined = `${item.title || ''} ${item.snippet || ''}`;
  if (/评论|回复|@\S+/.test(combined) && !/审核|采纳|系统|公告/.test(combined)) {
    return 'comment';
  }
  return 'system';
}

export function filterNotifications(
  items: NotificationItem[],
  filter: NotificationFilter,
  keyword = '',
): NotificationItem[] {
  const q = keyword.trim().toLowerCase();
  return items.filter((item) => {
    if (filter === 'unread' && item.is_read) return false;
    if (filter === 'comment' && classifyNotification(item) !== 'comment') return false;
    if (filter === 'system' && classifyNotification(item) !== 'system') return false;
    if (!q) return true;
    const haystack = [item.title, item.snippet, item.actor_name, item.type]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function formatNotificationsToMarkdown(
  items: NotificationItem[],
  options?: {
    filterLabel?: string;
    keyword?: string;
    exportedAt?: Date;
  },
): string {
  const exportedAt = options?.exportedAt ?? new Date();
  const iso = Number.isNaN(exportedAt.getTime())
    ? new Date().toISOString()
    : exportedAt.toISOString();
  const unreadTotal = items.filter((item) => !item.is_read).length;

  const lines: string[] = [
    '# 站内通知记录',
    '',
    `- 导出时间：${iso}`,
    `- 筛选视图：${options?.filterLabel || '全部'}${options?.keyword?.trim() ? `（关键词：${options.keyword.trim()}）` : ''}`,
    `- 导出条数：${items.length}（未读 ${unreadTotal}）`,
    '',
  ];

  items.forEach((item, index) => {
    const status = item.is_read ? '已读' : '未读';
    const category = classifyNotification(item) === 'comment' ? '评论/回复' : '系统/社区';
    lines.push(`## ${index + 1}. [${status}] [${category}] ${item.title}`);
    const meta: string[] = [];
    if (item.actor_name) meta.push(`发起人：${item.actor_name}`);
    if (item.created_at) meta.push(`时间：${item.created_at}`);
    if (item.link) meta.push(`链接：${item.link}`);
    if (meta.length > 0) {
      lines.push(`- ${meta.join(' | ')}`);
    }
    if (item.snippet) {
      lines.push(`> ${item.snippet.replace(/\r?\n/g, '\n> ')}`);
    }
    lines.push('');
  });

  return lines.join('\n').trimEnd() + '\n';
}

const formatRelativeTime = (iso?: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
};

const mergeNotificationItems = (
  existing: NotificationItem[],
  incoming: NotificationItem[],
): NotificationItem[] => {
  const map = new Map<number, NotificationItem>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values()).sort((a, b) => {
    const ta = new Date(a.created_at).getTime();
    const tb = new Date(b.created_at).getTime();
    if (!Number.isNaN(ta) && !Number.isNaN(tb) && tb !== ta) return tb - ta;
    return b.id - a.id;
  });
};

const NotificationBell: React.FC = () => {
  const navigate = useNavigate();
  const dialogId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const exportTimerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [exportStatus, setExportStatus] = useState<'idle' | 'done'>('idle');

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await getUnreadNotificationCount();
      setUnreadCount(Number(res?.unread_count || 0));
    } catch {
      // 静默忽略未读数轮询异常
    }
  }, []);

  const fetchList = useCallback(async (unreadOnly: boolean, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await getNotifications({
        unread_only: unreadOnly,
        page: 1,
        page_size: 20,
      });
      const nextItems = Array.isArray(res?.data) ? res.data : [];
      setItems((prev) => (silent ? mergeNotificationItems(prev, nextItems) : nextItems));
    } catch {
      if (!silent) setItems([]);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // 初始拉取 + 60s 可见标签页轮询 + 窗口聚焦刷新
  useEffect(() => {
    fetchUnreadCount();

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchUnreadCount();
      }
    }, POLL_INTERVAL_MS);

    const handleFocus = () => {
      fetchUnreadCount();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchUnreadCount();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchUnreadCount]);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current !== null) {
        window.clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  // 展开面板时拉取最近 20 条全量通知，确保各分类与未读切换 0ms 瞬时响应
  useEffect(() => {
    if (!open) return;
    fetchList(false, false);
  }, [open, fetchList]);

  // 切换到“未读”且服务端未读数多于当前已缓存的未读条数时，后台静默补齐未读列表
  const localUnreadCount = useMemo(
    () => items.reduce((acc, item) => (item.is_read ? acc : acc + 1), 0),
    [items],
  );

  useEffect(() => {
    if (!open || filter !== 'unread' || loading) return;
    if (unreadCount > localUnreadCount) {
      fetchList(true, true);
    }
  }, [open, filter, loading, unreadCount, localUnreadCount, fetchList]);

  // 点击外部或 Esc 关闭弹窗（Esc 关闭时同步将焦点归位至触发按钮）
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const tabCounts = useMemo(() => {
    let unread = 0;
    let comment = 0;
    let system = 0;
    for (const item of items) {
      if (!item.is_read) unread += 1;
      if (classifyNotification(item) === 'comment') comment += 1;
      else system += 1;
    }
    return {
      all: items.length,
      unread: Math.max(unread, unreadCount),
      comment,
      system,
    };
  }, [items, unreadCount]);

  const visibleItems = useMemo(
    () => filterNotifications(items, filter, keyword),
    [items, filter, keyword],
  );

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      setUnreadCount(0);
      setItems((prev) => prev.map((item) => ({ ...item, is_read: true })));
    } catch {
      // 忽略单次失败
    } finally {
      setMarkingAll(false);
    }
  };

  const handleItemClick = async (item: NotificationItem) => {
    if (!item.is_read) {
      setUnreadCount((prev) => Math.max(0, prev - 1));
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)),
      );
      markNotificationRead(item.id).catch(() => {});
    }

    setOpen(false);
    if (item.link) {
      if (/^https?:\/\//i.test(item.link)) {
        window.open(item.link, '_blank', 'noopener,noreferrer');
      } else {
        navigate(item.link);
      }
    }
  };

  const handleExportMarkdown = useCallback(() => {
    if (visibleItems.length === 0) return;
    const activeTab = NOTIFICATION_FILTER_TABS.find((t) => t.id === filter);
    const now = new Date();
    const markdown = formatNotificationsToMarkdown(visibleItems, {
      filterLabel: activeTab?.label || '全部',
      keyword,
      exportedAt: now,
    });

    try {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        const dateStamp = now.toISOString().slice(0, 10);
        anchor.href = url;
        anchor.download = `notifications-${dateStamp}.md`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
    } catch {
      // 忽略受限环境下载异常，继续尝试剪贴板备份
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(markdown).catch(() => {});
    }

    setExportStatus('done');
    if (exportTimerRef.current !== null) {
      window.clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = window.setTimeout(() => {
      setExportStatus('idle');
      exportTimerRef.current = null;
    }, 2000);
  }, [visibleItems, filter, keyword]);

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `站内通知，${unreadCount} 条未读` : '站内通知'}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? dialogId : undefined}
        className={`relative flex items-center justify-center w-9 h-9 rounded-lg border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${
          open
            ? 'bg-slate-100 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 text-slate-900 dark:text-white'
            : 'bg-transparent border-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
        }`}
        title="站内通知"
      >
        <Bell className="w-[18px] h-[18px]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-primary-600 text-white text-[10px] font-semibold leading-[18px] text-center tabular-nums ring-2 ring-white dark:ring-slate-950">
            {badgeLabel}
          </span>
        )}
      </button>

      {open && (
        <div
          id={dialogId}
          role="dialog"
          aria-modal="false"
          aria-label="站内通知列表"
          className="fixed inset-x-2 top-14 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 z-50 w-auto sm:w-[396px] max-w-[calc(100vw-1rem)] rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">站内通知</span>
              {unreadCount > 0 && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[11px] font-medium tabular-nums bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                  {unreadCount} 未读
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll || unreadCount === 0}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                全部已读
              </button>
            </div>
          </div>

          {/* 0ms Filter Pills & Keyword Search */}
          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="通知分类快筛">
              {NOTIFICATION_FILTER_TABS.map((tab) => {
                const active = filter === tab.id;
                const count = tabCounts[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(tab.id)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {count > 0 && (
                      <span className="text-[10px] tabular-nums opacity-70">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                aria-label="筛选通知关键词"
                placeholder="关键词过滤标题、摘要或发起人..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-500/30"
              />
              {keyword && (
                <button
                  type="button"
                  onClick={() => setKeyword('')}
                  aria-label="清空关键词"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* List */}
          <div className="max-h-[360px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {loading ? (
              <div className="p-4 space-y-3.5" aria-busy="true">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <Skeleton className="w-8 h-8 rounded-full shrink-0" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3.5 w-4/5" />
                      <Skeleton className="h-3 w-3/5" />
                    </div>
                  </div>
                ))}
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-slate-400 dark:text-slate-500 mb-2.5">
                  <Inbox className="w-5 h-5" />
                </div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {keyword.trim()
                    ? '未找到匹配的通知'
                    : filter === 'unread'
                      ? '暂无未读通知'
                      : filter === 'comment'
                        ? '暂无评论/回复通知'
                        : filter === 'system'
                          ? '暂无系统/社区通知'
                          : '暂无站内通知'}
                </p>
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  {keyword.trim()
                    ? '尝试调整关键词或切换上方分类胶囊'
                    : '评论回复、文章审核或社区互动会实时出现在这里'}
                </p>
              </div>
            ) : (
              visibleItems.map((item) => {
                const category = classifyNotification(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleItemClick(item)}
                    className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                      item.is_read ? '' : 'bg-primary-50/40 dark:bg-primary-500/[0.06]'
                    }`}
                  >
                    <div className="relative shrink-0 mt-0.5">
                      {item.actor_name ? (
                        <Avatar
                          name={item.actor_name}
                          avatarUrl={item.actor_avatar || undefined}
                          className="w-8 h-8 text-xs"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400">
                          <Bell className="w-3.5 h-3.5" />
                        </div>
                      )}
                      {!item.is_read && (
                        <span
                          className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-primary-500 ring-2 ring-white dark:ring-slate-900"
                          aria-label="未读"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-xs leading-5 line-clamp-2 ${
                            item.is_read
                              ? 'text-slate-600 dark:text-slate-300 font-normal'
                              : 'text-slate-900 dark:text-white font-medium'
                          }`}
                        >
                          {item.title}
                        </p>
                        <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          {formatRelativeTime(item.created_at)}
                        </span>
                      </div>
                      {item.snippet && (
                        <p className="mt-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400 line-clamp-2">
                          {item.snippet}
                        </p>
                      )}
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                          {category === 'comment' ? '评论/回复' : '系统/社区'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between gap-2">
            <Link
              to="/user"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
            >
              前往个人中心
              <ExternalLink className="w-3 h-3" />
            </Link>
            {visibleItems.length > 0 ? (
              <button
                type="button"
                onClick={handleExportMarkdown}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-white dark:hover:bg-slate-800 border border-transparent hover:border-slate-200/80 dark:hover:border-slate-700 transition-colors"
                title="导出当前可见通知记录为 Markdown 并复制"
              >
                {exportStatus === 'done' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    <span>已导出 (.md)</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3 h-3" />
                    <span>📋 导出消息记录 (.md)</span>
                  </>
                )}
              </button>
            ) : (
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                最近 20 条
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
