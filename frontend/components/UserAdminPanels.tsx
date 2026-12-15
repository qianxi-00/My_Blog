/**
 * 管理后台「用户文章审核」「用户管理」「管理员与权限」三个面板
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  FileText,
  KeyRound,
  MailCheck,
  Plus,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import Avatar from './Avatar';
import { Button } from './Shared';
import {
  AdminBadge,
  AdminBadgeTone,
  AdminCard,
  AdminEmptyState,
  AdminModal,
  AdminPagination,
  AdminStatCard,
  AdminToolbar,
} from './admin/AdminPrimitives';
import { useToast } from './Toast';
import {
  AdminUserItem,
  banUser,
  createAdmin,
  deleteAdmin,
  getAdmins,
  getAdminUsers,
  getAdminUsersStats,
  getPendingReviewArticles,
  resetAdminPassword,
  ReviewArticle,
  reviewArticle,
  unbanUser,
  updateAdmin,
  UserArticleStatus,
} from '../api/users';
import { notifyAdminPendingUpdated } from '../api/adminOps';
import { useAuth } from '../contexts/AuthContext';
import { UserDetailDrawer } from './UserDetailDrawer';
import { errorText } from '../utils/errors';
import { useConfirm } from './ConfirmDialog';
import { TH, TD } from '../constants';

const PAGE_SIZE = 20;

const SELECT_CLS =
  'h-9 px-2.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20';

const INPUT_CLS =
  'w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors placeholder-slate-400 dark:placeholder-slate-500';

const ARTICLE_STATUS_BADGES: Record<
  UserArticleStatus,
  { label: string; tone: AdminBadgeTone }
> = {
  draft: { label: '草稿', tone: 'slate' },
  pending_review: { label: '待审核', tone: 'amber' },
  published: { label: '已发布', tone: 'emerald' },
  rejected: { label: '已驳回', tone: 'rose' },
};

const normalizePage = <T,>(
  response: unknown,
): { items: T[]; total: number; totalPages: number } => {
  if (Array.isArray(response)) {
    return { items: response as T[], total: response.length, totalPages: 1 };
  }
  const res = response as
    | { data?: T[]; items?: T[]; total?: number; total_pages?: number }
    | null
    | undefined;
  const items = res?.data || res?.items || [];
  return {
    items,
    total: res?.total ?? items.length,
    totalPages: res?.total_pages || 1,
  };
};

// ============================================================================
// 1. UserArticleReviewPanel
// ============================================================================
export const UserArticleReviewPanel: React.FC = () => {
  const { showToast } = useToast();
  const [articles, setArticles] = useState<ReviewArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fetchPending = useCallback(async () => {
    setLoading(true);
    try {
      const response = await getPendingReviewArticles({ page, page_size: PAGE_SIZE });
      const { items, total: totalCount } = normalizePage<ReviewArticle>(response);
      setTotal(totalCount);
      if (items.length === 0 && page > 1) {
        setPage(page - 1);
        return;
      }
      setArticles(items);
    } catch (error) {
      console.error('获取待审核投稿失败:', error);
      showToast(errorText(error, '获取待审核投稿失败'), 'error');
      setArticles([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, showToast]);

  useEffect(() => {
    void fetchPending();
  }, [fetchPending]);

  const closeReject = () => {
    setRejectingId(null);
    setRejectNote('');
  };

  const handleApprove = async (article: ReviewArticle) => {
    setSubmitting(true);
    try {
      await reviewArticle(article.id, { action: 'approve' });
      showToast('已通过审核并发布', 'success');
      closeReject();
      notifyAdminPendingUpdated();
      await fetchPending();
    } catch (error) {
      showToast(errorText(error, '审核失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async (article: ReviewArticle) => {
    const note = rejectNote.trim();
    if (!note) {
      showToast('请填写驳回理由', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await reviewArticle(article.id, { action: 'reject', review_note: note });
      showToast('已驳回该投稿', 'success');
      closeReject();
      notifyAdminPendingUpdated();
      await fetchPending();
    } catch (error) {
      showToast(errorText(error, '驳回失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdminCard padding="none" className="overflow-hidden">
      {loading ? (
        <div className="p-6 space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-12 rounded-lg skeleton" />
          ))}
        </div>
      ) : articles.length === 0 ? (
        <AdminEmptyState
          icon={<FileText className="w-5 h-5" />}
          title="没有待审核的用户投稿"
          description="所有社区投稿均已处理完毕。"
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/85 dark:border-slate-800">
              <tr>
                <th className={TH}>标题</th>
                <th className={TH}>作者</th>
                <th className={TH}>提交时间</th>
                <th className={TH}>状态</th>
                <th className={`${TH} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {articles.map((article) => {
                const badge = ARTICLE_STATUS_BADGES[article.status] || {
                  label: article.status,
                  tone: 'slate' as const,
                };
                return (
                  <React.Fragment key={article.id}>
                    <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className={TD}>
                        <div className="font-medium text-sm text-slate-900 dark:text-slate-100">
                          {article.title}
                        </div>
                        {article.category && (
                          <div className="mt-0.5">
                            <AdminBadge tone="slate" size="xs">
                              {article.category}
                            </AdminBadge>
                          </div>
                        )}
                      </td>
                      <td className={`${TD} text-sm text-slate-600 dark:text-slate-300`}>
                        {article.author?.display_name || article.author?.username || '—'}
                      </td>
                      <td className={`${TD} text-xs text-slate-500 dark:text-slate-400 tabular-nums`}>
                        {new Date(article.created_at).toLocaleString('zh-CN')}
                      </td>
                      <td className={TD}>
                        <AdminBadge tone={badge.tone} dot size="xs">
                          {badge.label}
                        </AdminBadge>
                      </td>
                      <td className={`${TD} text-right`}>
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleApprove(article)}
                            disabled={submitting}
                            className="!text-emerald-700 dark:!text-emerald-400 !border-emerald-200 dark:!border-emerald-500/30 hover:!bg-emerald-50 dark:hover:!bg-emerald-500/10"
                          >
                            通过
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setRejectingId(rejectingId === article.id ? null : article.id);
                              setRejectNote('');
                            }}
                            disabled={submitting}
                            className="!text-rose-600 dark:!text-rose-400 !border-rose-200 dark:!border-rose-500/30 hover:!bg-rose-50 dark:hover:!bg-rose-500/10"
                          >
                            驳回
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {rejectingId === article.id && (
                      <tr className="bg-slate-50/90 dark:bg-slate-900/50">
                        <td colSpan={5} className={TD}>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                            驳回理由 <span className="text-rose-500">*</span>
                          </label>
                          <textarea
                            value={rejectNote}
                            onChange={(e) => setRejectNote(e.target.value)}
                            placeholder="请说明驳回原因，将同步通知作者…"
                            rows={3}
                            className={`${INPUT_CLS} resize-none`}
                          />
                          <div className="flex justify-end gap-2 mt-2.5">
                            <Button size="sm" variant="outline" onClick={closeReject}>
                              取消
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => handleReject(article)}
                              disabled={!rejectNote.trim() || submitting}
                            >
                              {submitting ? '提交中…' : '确认驳回'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
    </AdminCard>
  );
};

// ============================================================================
// 2. AdminUserPanel (with Role & Email Verified filters + real Avatar + Drawer)
// ============================================================================
type ManagedUser = AdminUserItem & {
  status?: 'active' | 'banned';
  article_count?: number;
  comment_count?: number;
  last_login_at?: string | null;
};

const isBanned = (user: ManagedUser) => user.is_active === false || user.status === 'banned';

const roleBadgeMeta = (role?: string): { label: string; tone: AdminBadgeTone } =>
  role === 'super_admin'
    ? { label: '超级管理员', tone: 'indigo' }
    : role === 'admin'
      ? { label: '管理员', tone: 'sky' }
      : { label: '普通用户', tone: 'slate' };

const fmtDateTime = (s?: string | null) => (s ? new Date(s).toLocaleString('zh-CN') : '—');

interface UsersStats {
  total: number;
  regular: number;
  admins: number;
  banned: number;
  today_new: number;
  pending_articles: number;
}

export const AdminUserPanel: React.FC = () => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [stats, setStats] = useState<UsersStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [emailVerifiedFilter, setEmailVerifiedFilter] = useState<string>('all');
  const [sort, setSort] = useState('created_at');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [actingId, setActingId] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const response = await getAdminUsers({
        search: search || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
        role: roleFilter === 'all' ? undefined : roleFilter,
        email_verified: emailVerifiedFilter === 'all' ? undefined : emailVerifiedFilter,
        sort,
        order,
        page,
        page_size: PAGE_SIZE,
      });
      const { items, total: totalCount } = normalizePage<ManagedUser>(response);
      setTotal(totalCount);
      if (items.length === 0 && page > 1) {
        setPage(page - 1);
        return;
      }
      setUsers(items);
    } catch (error) {
      console.error('获取用户列表失败:', error);
      showToast(errorText(error, '获取用户列表失败'), 'error');
      setUsers([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, roleFilter, emailVerifiedFilter, sort, order, showToast]);

  const fetchStats = useCallback(async () => {
    try {
      setStats(await getAdminUsersStats());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatusFilter('all');
    setRoleFilter('all');
    setEmailVerifiedFilter('all');
    setPage(1);
  };

  const handleToggleBan = async (user: ManagedUser) => {
    const banned = isBanned(user);
    const action = banned ? '解封' : '封禁';
    const ok = await confirm({
      title: `${action}用户`,
      message: `确定要${action}用户「${user.display_name || user.username}」吗？`,
      confirmText: action,
      danger: !banned,
    });
    if (!ok) return;

    setActingId(user.id);
    try {
      if (banned) await unbanUser(user.id);
      else await banUser(user.id);
      showToast(`${action}成功`, 'success');
      await Promise.all([fetchUsers(), fetchStats()]);
    } catch (error) {
      showToast(errorText(error, `${action}失败`), 'error');
    } finally {
      setActingId(null);
    }
  };

  const thBtn = (key: string, label: string) => (
    <th
      className={`${TH} cursor-pointer select-none hover:text-slate-900 dark:hover:text-slate-100`}
      onClick={() => {
        if (sort === key) setOrder(order === 'desc' ? 'asc' : 'desc');
        else {
          setSort(key);
          setOrder('desc');
        }
        setPage(1);
      }}
    >
      {label}
      {sort === key ? (order === 'desc' ? ' ↓' : ' ↑') : ''}
    </th>
  );

  const hasFilters = Boolean(
    search || statusFilter !== 'all' || roleFilter !== 'all' || emailVerifiedFilter !== 'all',
  );

  return (
    <div className="space-y-5">
      {/* 6 KPI stat cards */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <AdminStatCard
            label="总用户"
            value={stats.total.toLocaleString()}
            icon={<Users className="w-4 h-4" />}
            active={roleFilter === 'all' && statusFilter === 'all'}
            onClick={() => {
              setRoleFilter('all');
              setStatusFilter('all');
              setPage(1);
            }}
          />
          <AdminStatCard
            label="普通用户"
            value={stats.regular.toLocaleString()}
            icon={<UserCheck className="w-4 h-4" />}
            tone="sky"
            active={roleFilter === 'user'}
            onClick={() => {
              setRoleFilter(roleFilter === 'user' ? 'all' : 'user');
              setPage(1);
            }}
          />
          <AdminStatCard
            label="管理员"
            value={stats.admins.toLocaleString()}
            icon={<Shield className="w-4 h-4" />}
            tone="indigo"
            active={roleFilter === 'admin'}
            onClick={() => {
              setRoleFilter(roleFilter === 'admin' ? 'all' : 'admin');
              setPage(1);
            }}
          />
          <AdminStatCard
            label="已封禁"
            value={stats.banned.toLocaleString()}
            icon={<ShieldAlert className="w-4 h-4" />}
            tone="rose"
            active={statusFilter === 'banned'}
            onClick={() => {
              setStatusFilter(statusFilter === 'banned' ? 'all' : 'banned');
              setPage(1);
            }}
          />
          <AdminStatCard
            label="24h 新增"
            value={stats.today_new.toLocaleString()}
            icon={<UserPlus className="w-4 h-4" />}
            tone="emerald"
          />
          <AdminStatCard
            label="待审投稿"
            value={stats.pending_articles.toLocaleString()}
            icon={<FileText className="w-4 h-4" />}
            tone="amber"
          />
        </div>
      )}

      {/* Search + Role / Status / Email Verified Filters */}
      <AdminToolbar
        search={
          <form onSubmit={handleSearch} className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="搜索用户名 / 昵称 / 邮箱…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearch('');
                  setPage(1);
                }}
                aria-label="清空搜索"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
        }
        filters={
          <>
            <select
              aria-label="角色筛选"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className={SELECT_CLS}
            >
              <option value="all">全部角色</option>
              <option value="user">普通用户</option>
              <option value="admin">管理员</option>
              <option value="super_admin">超级管理员</option>
            </select>

            <select
              aria-label="状态筛选"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className={SELECT_CLS}
            >
              <option value="all">全部状态</option>
              <option value="active">正常</option>
              <option value="banned">已封禁</option>
            </select>

            <select
              aria-label="邮箱验证筛选"
              value={emailVerifiedFilter}
              onChange={(e) => {
                setEmailVerifiedFilter(e.target.value);
                setPage(1);
              }}
              className={SELECT_CLS}
            >
              <option value="all">全部邮箱状态</option>
              <option value="verified">已验证邮箱</option>
              <option value="unverified">未验证 / 未绑定</option>
            </select>
          </>
        }
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={handleSearch}>
              搜索
            </Button>
            {hasFilters && (
              <Button size="sm" variant="ghost" onClick={resetFilters}>
                <RotateCcw className="w-3.5 h-3.5" />
                重置
              </Button>
            )}
          </>
        }
      />

      {/* User Table */}
      <AdminCard padding="none" className="overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-12 rounded-lg skeleton" />
            ))}
          </div>
        ) : users.length === 0 ? (
          <AdminEmptyState
            icon={<Users className="w-5 h-5" />}
            title="没有匹配的用户"
            description="尝试调整关键词、角色或邮箱验证状态筛选。"
            action={
              hasFilters ? (
                <Button size="sm" variant="outline" onClick={resetFilters}>
                  重置筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left border-collapse">
              <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/85 dark:border-slate-800">
                <tr>
                  <th className={`${TH} w-16`}>ID</th>
                  {thBtn('created_at', '用户')}
                  <th className={TH}>邮箱</th>
                  <th className={TH}>角色</th>
                  {thBtn('article_count', '文章 / 评论')}
                  {thBtn('last_login_at', '最后登录')}
                  <th className={TH}>状态</th>
                  <th className={`${TH} text-right`}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {users.map((user) => {
                  const banned = isBanned(user);
                  const roleMeta = roleBadgeMeta(user.role);
                  return (
                    <tr
                      key={user.id}
                      onClick={() => setDetailId(user.id)}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className={`${TD} text-xs font-mono text-slate-400 dark:text-slate-500`}>
                        #{user.id}
                      </td>
                      <td className={TD}>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            name={user.display_name || user.username}
                            avatarUrl={user.avatar_url}
                            className="w-8 h-8 text-xs shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate max-w-[180px]">
                              {user.display_name || user.username}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate max-w-[180px]">
                              @{user.username}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`${TD} text-xs text-slate-600 dark:text-slate-300`}>
                        {user.email ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="truncate max-w-[190px]">{user.email}</span>
                            {user.email_verified ? (
                              <span title="邮箱已验证">
                                <MailCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              </span>
                            ) : (
                              <AdminBadge tone="amber" size="xs">
                                未验
                              </AdminBadge>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">未绑定</span>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <AdminBadge tone={roleMeta.tone} size="xs">
                          {roleMeta.label}
                        </AdminBadge>
                      </td>
                      <td className={`${TD} text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap`}>
                        文 {user.article_count ?? 0} · 评 {user.comment_count ?? 0}
                      </td>
                      <td className={`${TD} text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap`}>
                        {fmtDateTime(user.last_login_at)}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <AdminBadge tone={banned ? 'rose' : 'emerald'} dot size="xs">
                          {banned ? '已封禁' : '正常'}
                        </AdminBadge>
                      </td>
                      <td
                        className={`${TD} text-right whitespace-nowrap`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => setDetailId(user.id)}>
                            详情
                          </Button>
                          {user.role !== 'super_admin' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleToggleBan(user)}
                              disabled={actingId === user.id}
                              className={
                                banned
                                  ? '!text-emerald-700 dark:!text-emerald-400 !border-emerald-200 dark:!border-emerald-500/30 hover:!bg-emerald-50 dark:hover:!bg-emerald-500/10'
                                  : '!text-rose-600 dark:!text-rose-400 !border-rose-200 dark:!border-rose-500/30 hover:!bg-rose-50 dark:hover:!bg-rose-500/10'
                              }
                            >
                              {banned ? '解封' : '封禁'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
      </AdminCard>

      {/* Portal-mounted UserDetailDrawer */}
      <UserDetailDrawer
        userId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={() => {
          void fetchUsers();
          void fetchStats();
        }}
      />

      {confirmDialog}
    </div>
  );
};

// ============================================================================
// 3. AdminAccountsPanel (Super Admin Only — Portal Modals + Real Avatars)
// ============================================================================
export const AdminAccountsPanel: React.FC = () => {
  const { showToast } = useToast();
  const { admin: me } = useAuth();
  const { confirm, confirmDialog } = useConfirm();

  const [admins, setAdmins] = useState<AdminUserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [pwdTarget, setPwdTarget] = useState<AdminUserItem | null>(null);
  const [newPwd, setNewPwd] = useState('');
  const [form, setForm] = useState({
    username: '',
    password: '',
    display_name: '',
    email: '',
    role: 'admin' as 'admin' | 'super_admin',
  });

  const isSuper = me?.role === 'super_admin';

  const fetchAdmins = useCallback(async () => {
    setLoading(true);
    try {
      setAdmins(await getAdmins());
    } catch (error) {
      showToast(errorText(error, '获取管理员列表失败'), 'error');
      setAdmins([]);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (isSuper) void fetchAdmins();
  }, [isSuper, fetchAdmins]);

  if (!isSuper) {
    return (
      <AdminCard>
        <AdminEmptyState
          icon={<Shield className="w-5 h-5" />}
          title="仅超级管理员可访问"
          description="管理员账号新增、停用与权限分配功能仅对超级管理员开放。"
        />
      </AdminCard>
    );
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await createAdmin({
        username: form.username.trim(),
        password: form.password,
        display_name: form.display_name.trim() || undefined,
        email: form.email.trim() || undefined,
        role: form.role,
      });
      showToast(`管理员 ${created.username} 已创建`, 'success');
      setShowCreate(false);
      setForm({ username: '', password: '', display_name: '', email: '', role: 'admin' });
      await fetchAdmins();
    } catch (error) {
      showToast(errorText(error, '创建失败'), 'error');
    }
  };

  const handleToggleActive = async (admin: AdminUserItem) => {
    const active = admin.is_active !== false;
    const action = active ? '停用' : '启用';
    const ok = await confirm({
      title: `${action}管理员`,
      message: `确定要${action}管理员「${admin.display_name || admin.username}」吗？${
        active ? '其所有登录会话将立即失效。' : ''
      }`,
      confirmText: action,
      danger: active,
    });
    if (!ok) return;
    setActingId(admin.id);
    try {
      await updateAdmin(admin.id, { is_active: !active });
      showToast(`${action}成功`, 'success');
      await fetchAdmins();
    } catch (error) {
      showToast(errorText(error, `${action}失败`), 'error');
    } finally {
      setActingId(null);
    }
  };

  const handleResetPwd = async (admin: AdminUserItem) => {
    if (!newPwd || newPwd.length < 6) {
      showToast('新密码至少 6 位', 'error');
      return;
    }
    const ok = await confirm({
      title: '重置密码',
      message: `确定重置「${admin.display_name || admin.username}」的密码吗？其所有登录会话将立即失效。`,
      confirmText: '确认重置',
      danger: true,
    });
    if (!ok) return;
    setActingId(admin.id);
    try {
      await resetAdminPassword(admin.id, { new_password: newPwd });
      setTempPassword(newPwd);
      setPwdTarget(null);
      setNewPwd('');
      await fetchAdmins();
    } catch (error) {
      showToast(errorText(error, '重置失败'), 'error');
    } finally {
      setActingId(null);
    }
  };

  const handleDelete = async (admin: AdminUserItem) => {
    const ok = await confirm({
      title: '删除管理员',
      message: `确定永久删除管理员「${admin.display_name || admin.username}」吗？此操作不可逆。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    setActingId(admin.id);
    try {
      await deleteAdmin(admin.id);
      showToast('管理员已删除', 'success');
      await fetchAdmins();
    } catch (error) {
      showToast(errorText(error, '删除失败'), 'error');
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          当前共 <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">{admins.length}</span> 位管理员
        </div>
        <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="w-3.5 h-3.5" />
          {showCreate ? '收起表单' : '新增管理员'}
        </Button>
      </div>

      {showCreate && (
        <AdminCard padding="md">
          <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                用户名 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className={INPUT_CLS}
                required
                minLength={3}
                maxLength={30}
                placeholder="3-30 位字母或数字"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                初始密码 <span className="text-rose-500">*</span>（≥6 位）
              </label>
              <input
                type="text"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className={`${INPUT_CLS} font-mono`}
                required
                minLength={6}
                maxLength={100}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                显示昵称（选填）
              </label>
              <input
                type="text"
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                className={INPUT_CLS}
                maxLength={50}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                邮箱（选填）
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                角色
              </label>
              <select
                value={form.role}
                onChange={(e) =>
                  setForm({ ...form, role: e.target.value as 'admin' | 'super_admin' })
                }
                className={INPUT_CLS}
              >
                <option value="admin">管理员</option>
                <option value="super_admin">超级管理员</option>
              </select>
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full">
                确认创建
              </Button>
            </div>
          </form>
        </AdminCard>
      )}

      <AdminCard padding="none" className="overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-12 rounded-lg skeleton" />
            ))}
          </div>
        ) : admins.length === 0 ? (
          <AdminEmptyState icon={<Shield className="w-5 h-5" />} title="暂无管理员账号" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left border-collapse">
              <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/85 dark:border-slate-800">
                <tr>
                  <th className={`${TH} w-16`}>ID</th>
                  <th className={TH}>管理员</th>
                  <th className={TH}>邮箱</th>
                  <th className={TH}>角色</th>
                  <th className={TH}>创建时间</th>
                  <th className={TH}>状态</th>
                  <th className={`${TH} text-right`}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {admins.map((admin) => {
                  const active = admin.is_active !== false;
                  const isSelf = admin.id === me?.id;
                  const roleMeta = roleBadgeMeta(admin.role);

                  return (
                    <tr
                      key={admin.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className={`${TD} text-xs font-mono text-slate-400`}>#{admin.id}</td>
                      <td className={TD}>
                        <div className="flex items-center gap-2.5">
                          <Avatar
                            name={admin.display_name || admin.username}
                            avatarUrl={admin.avatar_url}
                            className="w-8 h-8 text-xs shrink-0"
                          />
                          <div>
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <span>{admin.display_name || admin.username}</span>
                              {isSelf && (
                                <AdminBadge tone="sky" size="xs">
                                  我
                                </AdminBadge>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              @{admin.username}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`${TD} text-xs text-slate-500 dark:text-slate-400`}>
                        {admin.email || '未绑定'}
                      </td>
                      <td className={TD}>
                        <AdminBadge tone={roleMeta.tone} size="xs">
                          {roleMeta.label}
                        </AdminBadge>
                      </td>
                      <td className={`${TD} text-xs text-slate-500 dark:text-slate-400 tabular-nums`}>
                        {fmtDateTime(admin.created_at)}
                      </td>
                      <td className={TD}>
                        <AdminBadge tone={active ? 'emerald' : 'rose'} dot size="xs">
                          {active ? '启用' : '停用'}
                        </AdminBadge>
                      </td>
                      <td className={`${TD} text-right whitespace-nowrap`}>
                        <div className="inline-flex items-center gap-1.5">
                          {!isSelf && admin.role !== 'super_admin' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setPwdTarget(admin);
                                setNewPwd('');
                              }}
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              改密
                            </Button>
                          )}
                          {!isSelf && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleToggleActive(admin)}
                              disabled={actingId === admin.id}
                              className={
                                active
                                  ? '!text-rose-600 dark:!text-rose-400 !border-rose-200 dark:!border-rose-500/30'
                                  : '!text-emerald-700 dark:!text-emerald-400 !border-emerald-200 dark:!border-emerald-500/30'
                              }
                            >
                              {active ? '停用' : '启用'}
                            </Button>
                          )}
                          {!isSelf && admin.role !== 'super_admin' && (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => handleDelete(admin)}
                              disabled={actingId === admin.id}
                            >
                              删除
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {/* Portal-mounted Reset Admin Password Modal */}
      <AdminModal
        open={Boolean(pwdTarget)}
        onClose={() => setPwdTarget(null)}
        title="重置管理员密码"
        subtitle={
          pwdTarget
            ? `为 ${pwdTarget.display_name || pwdTarget.username} 设置新密码（≥6 位），其所有旧会话将立即失效。`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setPwdTarget(null)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => pwdTarget && handleResetPwd(pwdTarget)}
              disabled={!pwdTarget || actingId === pwdTarget.id}
            >
              {pwdTarget && actingId === pwdTarget.id ? '重置中…' : '确定重置'}
            </Button>
          </>
        }
      >
        <input
          type="text"
          value={newPwd}
          onChange={(e) => setNewPwd(e.target.value)}
          placeholder="输入新密码（至少 6 位）"
          className={`${INPUT_CLS} font-mono`}
          autoFocus
        />
      </AdminModal>

      {/* Portal-mounted Temporary Password Display Modal */}
      <AdminModal
        open={Boolean(tempPassword)}
        onClose={() => setTempPassword(null)}
        title="密码已重置（仅显示这一次）"
        subtitle="请立即安全转告该管理员，关闭窗口后将无法再次查看。"
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!tempPassword) return;
                void navigator.clipboard?.writeText(tempPassword);
                showToast('密码已复制', 'success');
              }}
            >
              <Copy className="w-3.5 h-3.5" />
              复制密码
            </Button>
            <Button size="sm" onClick={() => setTempPassword(null)}>
              我已保存
            </Button>
          </>
        }
      >
        <div className="font-mono text-2xl font-semibold text-sky-600 dark:text-sky-400 bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-xl px-4 py-3.5 tracking-wider text-center select-all">
          {tempPassword}
        </div>
      </AdminModal>

      {confirmDialog}
    </div>
  );
};
