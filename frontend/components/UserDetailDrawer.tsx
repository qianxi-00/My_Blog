/**
 * 用户详情抽屉（Portal 挂载至 document.body，全屏毛玻璃遮罩零裁剪）
 * 资料 + 真实头像 + 4 维统计 + 操作区 + 4 栏活动视图（最近文章 / 论坛帖子 / 提示词 / 评论）
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  KeyRound,
  Mail,
  MessageCircle,
  MessagesSquare,
  Shield,
  ShieldOff,
  Sparkles,
  Trash2,
} from 'lucide-react';
import Avatar from './Avatar';
import { Button } from './Shared';
import {
  AdminBadge,
  AdminBadgeTone,
  AdminEmptyState,
  AdminModal,
  AdminSlideOver,
  AdminTabs,
} from './admin/AdminPrimitives';
import { useToast } from './Toast';
import { useConfirm } from './ConfirmDialog';
import { useAuth } from '../contexts/AuthContext';
import {
  AdminUserDetail,
  banUser,
  deleteUser,
  getAdminUserDetail,
  resetUserPassword,
  setUserEmail,
  setUserRole,
  unbanUser,
} from '../api/users';
import { errorText } from '../utils/errors';

interface UserDetailDrawerProps {
  userId: number | null;
  onClose: () => void;
  onChanged: () => void;
}

type ActivityTab = 'articles' | 'threads' | 'prompts' | 'comments';

const fmtTime = (s?: string | null) => (s ? new Date(s).toLocaleString('zh-CN') : '—');

const STATUS_MAP: Record<string, { label: string; tone: AdminBadgeTone }> = {
  active: { label: '正常', tone: 'emerald' },
  banned: { label: '已封禁', tone: 'rose' },
  published: { label: '已发布', tone: 'emerald' },
  pending_review: { label: '待审核', tone: 'amber' },
  rejected: { label: '已驳回', tone: 'rose' },
  draft: { label: '草稿', tone: 'slate' },
  pending: { label: '待审核', tone: 'amber' },
  approved: { label: '已通过', tone: 'emerald' },
};

const StatusPill: React.FC<{ status?: string }> = ({ status }) => {
  const info = (status && STATUS_MAP[status]) || { label: status || '—', tone: 'slate' as const };
  return (
    <AdminBadge tone={info.tone} size="xs">
      {info.label}
    </AdminBadge>
  );
};

export const UserDetailDrawer: React.FC<UserDetailDrawerProps> = ({
  userId,
  onClose,
  onChanged,
}) => {
  const { showToast } = useToast();
  const { admin: me } = useAuth();
  const { confirm, confirmDialog } = useConfirm();

  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState('');
  const [activityTab, setActivityTab] = useState<ActivityTab>('articles');
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [showEmailInput, setShowEmailInput] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [contentConflict, setContentConflict] = useState<string | null>(null);

  const isSuper = me?.role === 'super_admin';

  useEffect(() => {
    if (userId == null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setActivityTab('articles');
    setTempPassword(null);
    setShowEmailInput(false);
    setShowDelete(false);
    setDeleteConfirm('');
    setContentConflict(null);

    getAdminUserDetail(userId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((e) => {
        if (!cancelled) {
          showToast(errorText(e, '获取用户详情失败'), 'error');
          onClose();
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const reloadDetail = async (id: number) => {
    const res = await getAdminUserDetail(id);
    setDetail(res);
  };

  const run = async (key: string, fn: () => Promise<unknown>, after?: () => void) => {
    setActing(key);
    try {
      await fn();
      after?.();
    } catch (e) {
      showToast(errorText(e, '操作失败'), 'error');
    } finally {
      setActing('');
    }
  };

  const handleToggleBan = async () => {
    if (!detail) return;
    const banned = detail.is_active === false;
    const action = banned ? '解封' : '封禁';
    const ok = await confirm({
      title: `${action}用户`,
      message: `确定要${action}用户「${detail.display_name || detail.username}」吗？`,
      confirmText: action,
      danger: !banned,
    });
    if (!ok) return;
    await run(
      'ban',
      () => (banned ? unbanUser(detail.id) : banUser(detail.id)),
      () => {
        showToast(`${action}成功`, 'success');
        void reloadDetail(detail.id);
        onChanged();
      },
    );
  };

  const handleResetPassword = async () => {
    if (!detail) return;
    const ok = await confirm({
      title: '重置密码',
      message: `确定重置「${detail.display_name || detail.username}」的密码吗？其所有登录会话将立即失效。`,
      confirmText: '重置',
      danger: true,
    });
    if (!ok) return;
    await run(
      'resetpwd',
      async () => {
        const res = await resetUserPassword(detail.id);
        setTempPassword(res.temp_password);
      },
      () => onChanged(),
    );
  };

  const handleRole = async (role: 'user' | 'admin') => {
    if (!detail) return;
    const ok = await confirm({
      title: '修改角色',
      message: `确定把「${detail.display_name || detail.username}」的角色改为「${
        role === 'admin' ? '管理员' : '普通用户'
      }」吗？`,
      confirmText: '确认修改',
    });
    if (!ok) return;
    await run(
      'role',
      () => setUserRole(detail.id, role),
      () => {
        showToast('角色已更新', 'success');
        void reloadDetail(detail.id);
        onChanged();
      },
    );
  };

  const handleEmail = () => {
    if (!detail) return;
    const email = emailInput.trim();
    void run(
      'email',
      () => setUserEmail(detail.id, email),
      () => {
        showToast(email ? '邮箱已更新' : '已解除绑定', 'success');
        setShowEmailInput(false);
        void reloadDetail(detail.id);
        onChanged();
      },
    );
  };

  const doDelete = async (withContent: boolean) => {
    if (!detail) return;
    setActing('delete');
    setContentConflict(null);
    try {
      await deleteUser(detail.id, withContent);
      showToast(
        withContent ? '用户与其文章已删除' : '用户已删除（内容归属已置空保留）',
        'success',
      );
      onClose();
      onChanged();
    } catch (e: any) {
      const msg = errorText(e, '删除失败');
      if (e?.response?.status === 409) setContentConflict(msg);
      else showToast(msg, 'error');
    } finally {
      setActing('');
    }
  };

  const handleDelete = () => {
    if (!detail || deleteConfirm !== detail.username) return;
    void doDelete(false);
  };

  const recentArticles = detail?.recent_articles || [];
  const recentThreads = detail?.recent_threads || [];
  const recentPrompts = detail?.recent_prompts || [];
  const recentComments = detail?.recent_comments || [];

  const activityTabs = useMemo(
    () => [
      {
        id: 'articles',
        label: '最近文章',
        count: detail?.stats?.articles_total ?? recentArticles.length,
        icon: <FileText className="w-3.5 h-3.5" />,
      },
      {
        id: 'threads',
        label: '论坛帖子',
        count: detail?.stats?.threads_total ?? recentThreads.length,
        icon: <MessagesSquare className="w-3.5 h-3.5" />,
      },
      {
        id: 'prompts',
        label: '提示词',
        count: detail?.stats?.prompts_total ?? recentPrompts.length,
        icon: <Sparkles className="w-3.5 h-3.5" />,
      },
      {
        id: 'comments',
        label: '评论',
        count: detail?.stats?.comments_total ?? recentComments.length,
        icon: <MessageCircle className="w-3.5 h-3.5" />,
      },
    ],
    [detail, recentArticles.length, recentThreads.length, recentPrompts.length, recentComments.length],
  );

  const roleBadge =
    detail?.role === 'super_admin'
      ? { label: '超级管理员', tone: 'indigo' as const }
      : detail?.role === 'admin'
        ? { label: '管理员', tone: 'sky' as const }
        : { label: '普通用户', tone: 'slate' as const };

  return (
    <>
      <AdminSlideOver
        open={userId !== null}
        onClose={onClose}
        size="lg"
        title={detail ? detail.display_name || detail.username : '用户详情'}
        subtitle={detail ? `@${detail.username} · ID #${detail.id}` : undefined}
        badge={
          detail ? (
            <div className="flex items-center gap-1.5">
              <AdminBadge
                tone={detail.is_active === false ? 'rose' : 'emerald'}
                dot
                size="xs"
              >
                {detail.is_active === false ? '已封禁' : '正常'}
              </AdminBadge>
              <AdminBadge tone={roleBadge.tone} size="xs">
                {roleBadge.label}
              </AdminBadge>
            </div>
          ) : undefined
        }
        headerExtra={
          detail?.username ? (
            <a
              href={`/user/${encodeURIComponent(detail.username)}`}
              target="_blank"
              rel="noopener noreferrer"
              title="查看公开主页"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors no-underline hover:no-underline"
            >
              公开主页
              <ExternalLink className="w-3 h-3" />
            </a>
          ) : undefined
        }
      >
        {loading || !detail ? (
          <div className="space-y-4 py-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full skeleton" />
              <div className="flex-1 space-y-2">
                <div className="h-5 w-40 rounded skeleton" />
                <div className="h-3.5 w-60 rounded skeleton" />
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-16 rounded-xl skeleton" />
              ))}
            </div>
            <div className="h-44 rounded-xl skeleton" />
          </div>
        ) : (
          <div className="space-y-5">
            {/* Profile card with real Avatar */}
            <div className="flex items-start gap-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-4">
              <Avatar
                name={detail.display_name || detail.username}
                avatarUrl={detail.avatar_url}
                className="w-14 h-14 text-lg ring-2 ring-white dark:ring-slate-800"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    {detail.display_name || detail.username}
                  </span>
                  <span className="text-xs font-mono text-slate-400">@{detail.username}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    {detail.email || '未绑定邮箱'}
                  </span>
                  {detail.email && (
                    <AdminBadge
                      tone={detail.email_verified ? 'emerald' : 'amber'}
                      size="xs"
                    >
                      {detail.email_verified ? '邮箱已验证' : '未验证'}
                    </AdminBadge>
                  )}
                </div>
                {detail.bio && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-0.5">
                    {detail.bio}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                  <span>注册：{fmtTime(detail.created_at)}</span>
                  <span>最后登录：{fmtTime(detail.last_login_at)}</span>
                </div>
              </div>
            </div>

            {/* 4-metric overview */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                {
                  label: '文章',
                  val: detail.stats?.articles_total ?? 0,
                  sub: detail.stats?.articles_pending ? `待审 ${detail.stats.articles_pending}` : undefined,
                },
                {
                  label: '论坛帖',
                  val: detail.stats?.threads_total ?? recentThreads.length,
                },
                {
                  label: '提示词',
                  val: detail.stats?.prompts_total ?? recentPrompts.length,
                },
                {
                  label: '评论',
                  val: detail.stats?.comments_total ?? 0,
                },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 text-center"
                >
                  <div className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                    {m.val}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{m.label}</div>
                  {m.sub && (
                    <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">
                      {m.sub}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Governance actions */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                账号治理
              </div>
              <div className="flex flex-wrap gap-2">
                {detail.role !== 'super_admin' && (
                  <Button variant="outline" size="sm" onClick={handleToggleBan} disabled={!!acting}>
                    {detail.is_active === false ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        解封账号
                      </>
                    ) : (
                      <>
                        <ShieldOff className="w-3.5 h-3.5 text-rose-500" />
                        封禁账号
                      </>
                    )}
                  </Button>
                )}
                {detail.role !== 'super_admin' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleResetPassword}
                    disabled={!!acting}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    重置密码
                  </Button>
                )}
                {isSuper && detail.role !== 'super_admin' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleRole(detail.role === 'admin' ? 'user' : 'admin')}
                    disabled={!!acting}
                  >
                    <Shield className="w-3.5 h-3.5" />
                    {detail.role === 'admin' ? '降为普通用户' : '提为管理员'}
                  </Button>
                )}
                {isSuper && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setShowEmailInput((v) => !v);
                      setEmailInput(detail.email || '');
                    }}
                    disabled={!!acting}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    {detail.email ? '更换邮箱' : '绑定邮箱'}
                  </Button>
                )}
                {isSuper && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="!text-rose-600 dark:!text-rose-400 !border-rose-200 dark:!border-rose-500/30 hover:!bg-rose-50 dark:hover:!bg-rose-500/10"
                    onClick={() => setShowDelete((v) => !v)}
                    disabled={!!acting}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除用户
                  </Button>
                )}
              </div>

              {showEmailInput && (
                <div className="flex gap-2 pt-1">
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="user@example.com（留空解除绑定）"
                    className="flex-1 h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                  <Button size="sm" onClick={handleEmail} disabled={!!acting}>
                    保存
                  </Button>
                </div>
              )}

              {isSuper && showDelete && (
                <div className="rounded-lg bg-rose-50/80 dark:bg-rose-500/10 border border-rose-200/80 dark:border-rose-500/25 p-3 space-y-2">
                  <div className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                    高危操作：输入用户名{' '}
                    <span className="font-mono font-semibold">{detail.username}</span>{' '}
                    以确认永久删除（评论与提示词保留但归属置空）。
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={deleteConfirm}
                      onChange={(e) => setDeleteConfirm(e.target.value)}
                      placeholder={detail.username}
                      className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-rose-200 dark:border-rose-500/30 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                    />
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={handleDelete}
                      disabled={deleteConfirm !== detail.username || !!acting}
                    >
                      {acting === 'delete' ? '删除中…' : '永久删除'}
                    </Button>
                  </div>

                  {contentConflict && (
                    <div className="space-y-2 pt-2 border-t border-rose-200/80 dark:border-rose-500/25">
                      <div className="text-xs text-rose-700 dark:text-rose-300">
                        {contentConflict}
                      </div>
                      <Button
                        variant="danger"
                        size="sm"
                        className="w-full"
                        onClick={() => doDelete(true)}
                        disabled={!!acting}
                      >
                        {acting === 'delete' ? '删除中…' : '连同其文章一起永久删除'}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 4-tab user activity view */}
            <div className="space-y-3">
              <AdminTabs
                variant="underline"
                items={activityTabs}
                activeId={activityTab}
                onChange={(id) => setActivityTab(id as ActivityTab)}
              />

              {activityTab === 'articles' && (
                recentArticles.length === 0 ? (
                  <AdminEmptyState
                    title="暂无文章记录"
                    description="该用户尚未创建或投稿文章。"
                    className="py-8"
                  />
                ) : (
                  <div className="space-y-2">
                    {recentArticles.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <Link
                            to={`/admin/posts/${a.id}/edit`}
                            onClick={onClose}
                            className="text-sm font-medium text-slate-800 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 truncate block no-underline hover:no-underline"
                          >
                            {a.title}
                          </Link>
                          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                            {a.category || '未分类'} · {fmtTime(a.created_at)}
                          </div>
                        </div>
                        <StatusPill status={a.status} />
                      </div>
                    ))}
                  </div>
                )
              )}

              {activityTab === 'threads' && (
                recentThreads.length === 0 ? (
                  <AdminEmptyState
                    title="暂无论坛帖子"
                    description="该用户尚未在社区论坛发布主题。"
                    className="py-8"
                  />
                ) : (
                  <div className="space-y-2">
                    {recentThreads.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <a
                            href={`/forum/threads/${t.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sm font-medium text-slate-800 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 truncate block no-underline hover:no-underline"
                          >
                            {t.title}
                          </a>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-0.5 tabular-nums">
                            {t.category_name && <span>{t.category_name}</span>}
                            <span>回复 {t.reply_count ?? 0}</span>
                            <span>点赞 {t.like_count ?? 0}</span>
                            <span>{fmtTime(t.created_at)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {t.is_solved && (
                            <AdminBadge tone="emerald" size="xs">
                              已解决
                            </AdminBadge>
                          )}
                          {t.is_hidden && (
                            <AdminBadge tone="rose" size="xs">
                              已隐藏
                            </AdminBadge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {activityTab === 'prompts' && (
                recentPrompts.length === 0 ? (
                  <AdminEmptyState
                    title="暂无提示词投稿"
                    description="该用户尚未提交过 Prompt。"
                    className="py-8"
                  />
                ) : (
                  <div className="space-y-2">
                    {recentPrompts.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">
                            {p.title}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5 tabular-nums">
                            {p.category && <span>{p.category}</span>}
                            <span>使用 {p.use_count ?? 0}</span>
                            <span>点赞 {p.like_count ?? 0}</span>
                            <span>{fmtTime(p.created_at)}</span>
                          </div>
                        </div>
                        <StatusPill status={p.status} />
                      </div>
                    ))}
                  </div>
                )
              )}

              {activityTab === 'comments' && (
                recentComments.length === 0 ? (
                  <AdminEmptyState
                    title="暂无评论记录"
                    description="该用户尚未发表过站内评论。"
                    className="py-8"
                  />
                ) : (
                  <div className="space-y-2">
                    {recentComments.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 space-y-1.5"
                      >
                        <div className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                          {c.content || '（无内容）'}
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <div className="flex items-center gap-2">
                            <StatusPill status={c.status} />
                            <span>
                              {c.target_type === 'article'
                                ? '文章'
                                : c.target_type === 'hotspot'
                                  ? '热点'
                                  : c.target_type || '评论'}
                              {c.target_id ? ` #${c.target_id}` : ''}
                            </span>
                          </div>
                          <span className="tabular-nums">{fmtTime(c.created_at)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </AdminSlideOver>

      {/* Portal-mounted Temporary Password Modal */}
      <AdminModal
        open={Boolean(tempPassword)}
        onClose={() => setTempPassword(null)}
        title="临时密码（仅显示这一次）"
        subtitle="请立即安全转告该用户，关闭窗口后将无法再次查看。旧登录会话已全部失效。"
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!tempPassword) return;
                void navigator.clipboard?.writeText(tempPassword);
                showToast('临时密码已复制', 'success');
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
    </>
  );
};
