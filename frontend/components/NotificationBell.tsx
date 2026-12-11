import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, ExternalLink, Inbox } from 'lucide-react';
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

const NotificationBell: React.FC = () => {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await getUnreadNotificationCount();
      setUnreadCount(Number(res?.unread_count || 0));
    } catch {
      // 静默忽略未读数轮询异常
    }
  }, []);

  const fetchList = useCallback(async (mode: 'all' | 'unread') => {
    setLoading(true);
    try {
      const res = await getNotifications({
        unread_only: mode === 'unread',
        page: 1,
        page_size: 20,
      });
      setItems(Array.isArray(res?.data) ? res.data : []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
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

  // 展开面板或切换筛选时拉取通知列表
  useEffect(() => {
    if (!open) return;
    fetchList(filter);
  }, [open, filter, fetchList]);

  // 点击外部或 Esc 关闭弹窗
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      setUnreadCount(0);
      setItems((prev) =>
        filter === 'unread' ? [] : prev.map((item) => ({ ...item, is_read: true })),
      );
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
        filter === 'unread'
          ? prev.filter((n) => n.id !== item.id)
          : prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)),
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

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `站内通知，${unreadCount} 条未读` : '站内通知'}
        aria-expanded={open}
        aria-haspopup="dialog"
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
          role="dialog"
          aria-label="站内通知列表"
          className="absolute right-0 top-full mt-2 z-50 w-[330px] sm:w-[380px] rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-white">站内通知</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium tabular-nums bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                  {unreadCount} 未读
                </span>
              )}
            </div>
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

          {/* Filter Switch */}
          <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 flex items-center gap-1">
            {([
              { id: 'all', label: '全部' },
              { id: 'unread', label: '未读' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  filter === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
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
            ) : items.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-slate-400 dark:text-slate-500 mb-2.5">
                  <Inbox className="w-5 h-5" />
                </div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {filter === 'unread' ? '暂无未读通知' : '暂无站内通知'}
                </p>
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  评论回复、文章审核或社区互动会实时出现在这里
                </p>
              </div>
            ) : (
              items.map((item) => (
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
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between">
            <Link
              to="/user"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
            >
              前往个人中心
              <ExternalLink className="w-3 h-3" />
            </Link>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              最近 20 条
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
