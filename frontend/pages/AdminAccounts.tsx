/**
 * 用户与权限管理页
 * 两个页签：「全站用户」（统计 + 多维筛选 + Portal 详情抽屉）/「管理员与权限」（仅超管）
 * Wave 20：内置 0ms 瞬时账号关键词/角色筛选与防公式注入脱敏审计导出（严格剥离 token/password/secret）。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { AdminAccountsPanel, AdminUserPanel } from '../components/UserAdminPanels';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
  AdminTabs,
} from '../components/admin/AdminPrimitives';
import { AdminUserItem, getAdmins, getAdminUsers, Role } from '../api/users';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { extractApiError } from '../api/adminOps';
import { sanitizeCsvCell } from '../utils/aihotTools';

type AccountsTab = 'users' | 'admins';

export type AccountRoleFilter = 'all' | Role;
export type AccountStatusFilter = 'all' | 'active' | 'banned';

export interface AuditAccountRecord extends AdminUserItem {
  status?: 'active' | 'banned' | string;
  last_login_at?: string | null;
  article_count?: number;
  comment_count?: number;
  [key: string]: unknown;
}

export interface SafeAuditAccount {
  id: number;
  username: string;
  display_name: string;
  email: string;
  role: Role | string;
  role_label: string;
  is_active: boolean;
  status: 'active' | 'banned';
  email_verified: boolean;
  created_at: string;
  last_login_at: string | null;
  article_count: number;
  comment_count: number;
}

export const SENSITIVE_ACCOUNT_FIELD_PATTERN =
  /(?:token|password|passwd|pwd|secret|hash|salt|session|cookie|api[_-]?key|private[_-]?key|credential|auth)/i;

export function roleDisplayLabel(role?: string): string {
  if (role === 'super_admin') return '超级管理员';
  if (role === 'admin') return '管理员';
  return '普通用户';
}

export function isAccountBanned(account: Pick<AuditAccountRecord, 'is_active' | 'status'>): boolean {
  return account.is_active === false || account.status === 'banned';
}

/**
 * 递归严格剥离任何敏感凭据字段（token / password / secret / hash 等），
 * 防止账号审计快照或导出清单意外携带任何鉴权机密。
 */
export function stripSensitiveAccountFields<T>(input: T, seen = new WeakSet<object>()): T {
  if (input === null || input === undefined || typeof input !== 'object') {
    return input;
  }
  if (seen.has(input as object)) {
    return input;
  }
  seen.add(input as object);

  if (Array.isArray(input)) {
    return input.map((item) => stripSensitiveAccountFields(item, seen)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_ACCOUNT_FIELD_PATTERN.test(key)) {
      continue;
    }
    out[key] = stripSensitiveAccountFields(value, seen);
  }
  return out as T;
}

/**
 * 将原始账号对象投影为严格白名单审计记录（显式剔除所有 token / password / secret）。
 */
export function toSafeAuditAccount(account: AuditAccountRecord): SafeAuditAccount {
  const cleaned = stripSensitiveAccountFields(account);
  const banned = isAccountBanned(cleaned);
  return {
    id: Number(cleaned.id) || 0,
    username: String(cleaned.username ?? ''),
    display_name: String(cleaned.display_name || cleaned.username || ''),
    email: String(cleaned.email ?? ''),
    role: String(cleaned.role || 'user'),
    role_label: roleDisplayLabel(String(cleaned.role || 'user')),
    is_active: !banned,
    status: banned ? 'banned' : 'active',
    email_verified: Boolean(cleaned.email_verified),
    created_at: String(cleaned.created_at ?? ''),
    last_login_at: cleaned.last_login_at ? String(cleaned.last_login_at) : null,
    article_count: typeof cleaned.article_count === 'number' ? cleaned.article_count : 0,
    comment_count: typeof cleaned.comment_count === 'number' ? cleaned.comment_count : 0,
  };
}

export interface FilterAuditAccountsCriteria {
  keyword?: string;
  role?: AccountRoleFilter;
  status?: AccountStatusFilter;
}

/**
 * 0ms 本地瞬时多维过滤（按关键词、角色与封禁状态）。
 */
export function filterAuditAccounts<T extends AuditAccountRecord>(
  accounts: ReadonlyArray<T>,
  criteria: FilterAuditAccountsCriteria = {},
): T[] {
  const kw = (criteria.keyword || '').trim().toLowerCase();
  const role = criteria.role || 'all';
  const status = criteria.status || 'all';

  return accounts.filter((acc) => {
    if (role !== 'all' && acc.role !== role) return false;
    const banned = isAccountBanned(acc);
    if (status === 'banned' && !banned) return false;
    if (status === 'active' && banned) return false;

    if (kw) {
      const hay = [
        `#${acc.id}`,
        String(acc.id),
        acc.username || '',
        acc.display_name || '',
        acc.email || '',
        acc.role || '',
        roleDisplayLabel(acc.role),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

/**
 * 构建防 CSV 公式注入（CWE-1236）的账号权限审计清单（UTF-8 BOM，严格不含任何 token/password/secret）。
 */
export function buildAccountsAuditCsv(
  accounts: ReadonlyArray<AuditAccountRecord>,
  options?: { withBom?: boolean },
): string {
  const headers = [
    '账号 ID',
    '用户名',
    '显示昵称',
    '角色',
    '角色代码',
    '绑定邮箱',
    '邮箱已验证',
    '账号状态',
    '注册时间',
    '最后登录时间',
  ];
  const lines: string[] = [headers.map(sanitizeCsvCell).join(',')];

  for (const raw of accounts) {
    const safe = toSafeAuditAccount(raw);
    const cells = [
      safe.id,
      safe.username,
      safe.display_name,
      safe.role_label,
      safe.role,
      safe.email || '未绑定',
      safe.email_verified ? '是' : '否',
      safe.status === 'banned' ? '已封禁' : '正常',
      safe.created_at || '—',
      safe.last_login_at || '—',
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }

  const body = `${lines.join('\r\n')}\r\n`;
  return options?.withBom === false ? body : `\uFEFF${body}`;
}

/**
 * 构建脱敏账号权限审计 JSON（逐条经过敏感字段剥离 + 白名单投影）。
 */
export function buildAccountsAuditJson(
  accounts: ReadonlyArray<AuditAccountRecord>,
  meta?: { exportedAt?: string; roleFilter?: AccountRoleFilter; keyword?: string },
): string {
  const safeItems = accounts.map(toSafeAuditAccount);
  const summary = {
    total: safeItems.length,
    super_admin: safeItems.filter((a) => a.role === 'super_admin').length,
    admin: safeItems.filter((a) => a.role === 'admin').length,
    user: safeItems.filter((a) => a.role === 'user').length,
    active: safeItems.filter((a) => a.status === 'active').length,
    banned: safeItems.filter((a) => a.status === 'banned').length,
    email_verified: safeItems.filter((a) => a.email_verified).length,
  };

  return JSON.stringify(
    {
      schema: 'devlog-accounts-permission-audit/v1',
      exported_at: meta?.exportedAt || new Date().toISOString(),
      security_policy: 'stripped-all-token-password-secret-fields',
      filters: {
        role: meta?.roleFilter || 'all',
        keyword: (meta?.keyword || '').trim() || null,
      },
      summary,
      accounts: safeItems,
    },
    null,
    2,
  );
}

function normalizeAccountList(response: unknown): AuditAccountRecord[] {
  if (Array.isArray(response)) return response as AuditAccountRecord[];
  const obj = response as { data?: AuditAccountRecord[]; items?: AuditAccountRecord[] } | null;
  if (Array.isArray(obj?.data)) return obj.data;
  if (Array.isArray(obj?.items)) return obj.items;
  return [];
}

function triggerAccountsDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const ROLE_CAPSULES: ReadonlyArray<{ id: AccountRoleFilter; label: string }> = [
  { id: 'all', label: '全部角色' },
  { id: 'super_admin', label: '超级管理员' },
  { id: 'admin', label: '管理员' },
  { id: 'user', label: '普通用户' },
];

const AdminAccounts: React.FC = () => {
  const { admin } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<AccountsTab>('users');
  const [auditAccounts, setAuditAccounts] = useState<AuditAccountRecord[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [instantKeyword, setInstantKeyword] = useState('');
  const [instantRole, setInstantRole] = useState<AccountRoleFilter>('all');
  const [instantStatus, setInstantStatus] = useState<AccountStatusFilter>('all');
  const [auditExpanded, setAuditExpanded] = useState(false);

  const isSuperAdmin = admin?.role === 'super_admin';

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '用户与权限 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const fetchAuditSnapshot = useCallback(
    async (silent = true) => {
      setAuditLoading(true);
      try {
        const requests: Array<Promise<unknown>> = [
          getAdminUsers({ page: 1, page_size: 200 }),
        ];
        if (isSuperAdmin) {
          requests.push(getAdmins());
        }
        const results = await Promise.allSettled(requests);
        const byId = new Map<number, AuditAccountRecord>();

        for (const res of results) {
          if (res.status === 'fulfilled') {
            for (const row of normalizeAccountList(res.value)) {
              const sanitized = stripSensitiveAccountFields(row);
              byId.set(sanitized.id, { ...(byId.get(sanitized.id) || {}), ...sanitized });
            }
          }
        }

        const merged = Array.from(byId.values()).sort((a, b) => a.id - b.id);
        setAuditAccounts(merged);
        if (!silent) {
          showToast(`权限审计快照已同步（共 ${merged.length} 个账号）`, 'success');
        }
      } catch (err) {
        if (!silent) {
          showToast(extractApiError(err, '同步账号审计快照失败'), 'error');
        }
      } finally {
        setAuditLoading(false);
      }
    },
    [isSuperAdmin, showToast],
  );

  useEffect(() => {
    void fetchAuditSnapshot(true);
  }, [fetchAuditSnapshot]);

  const roleCounts = useMemo(() => {
    const counts: Record<AccountRoleFilter, number> = {
      all: auditAccounts.length,
      super_admin: 0,
      admin: 0,
      user: 0,
    };
    for (const acc of auditAccounts) {
      if (acc.role === 'super_admin') counts.super_admin += 1;
      else if (acc.role === 'admin') counts.admin += 1;
      else counts.user += 1;
    }
    return counts;
  }, [auditAccounts]);

  const filteredAuditAccounts = useMemo(
    () =>
      filterAuditAccounts(auditAccounts, {
        keyword: instantKeyword,
        role: instantRole,
        status: instantStatus,
      }),
    [auditAccounts, instantKeyword, instantRole, instantStatus],
  );

  const hasInstantFilter = Boolean(
    instantKeyword.trim() || instantRole !== 'all' || instantStatus !== 'all',
  );

  const resetInstantFilters = () => {
    setInstantKeyword('');
    setInstantRole('all');
    setInstantStatus('all');
  };

  const handleExportAuditCsv = () => {
    if (filteredAuditAccounts.length === 0) {
      showToast('当前筛选结果为空，暂无可导出的账号记录', 'info');
      return;
    }
    const csv = buildAccountsAuditCsv(filteredAuditAccounts);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerAccountsDownload(
      csv,
      `devlog-accounts-audit-${stamp}.csv`,
      'text/csv;charset=utf-8',
    );
    showToast(
      `已导出 ${filteredAuditAccounts.length} 条防注入脱敏审计清单 (.csv)`,
      'success',
    );
  };

  const handleExportAuditJson = () => {
    if (filteredAuditAccounts.length === 0) {
      showToast('当前筛选结果为空，暂无可导出的账号记录', 'info');
      return;
    }
    const json = buildAccountsAuditJson(filteredAuditAccounts, {
      roleFilter: instantRole,
      keyword: instantKeyword,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerAccountsDownload(
      json,
      `devlog-accounts-audit-${stamp}.json`,
      'application/json;charset=utf-8',
    );
    showToast(
      `已导出 ${filteredAuditAccounts.length} 条脱敏权限审计快照 (.json)`,
      'success',
    );
  };

  const showPreviewRows = auditExpanded || hasInstantFilter;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="SYSTEM / ACCOUNTS"
        title="用户与权限"
        subtitle="普通用户、管理员与超级管理员三级权限治理；点击任意用户行可在右侧抽屉查看文章、论坛帖、提示词与评论活动。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchAuditSnapshot(false)}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              刷新审计快照
            </button>
            <button
              type="button"
              data-testid="accounts-export-csv-btn"
              onClick={handleExportAuditCsv}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出权限审计 CSV
            </button>
            <button
              type="button"
              data-testid="accounts-export-json-btn"
              onClick={handleExportAuditJson}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              导出脱敏 JSON
            </button>
          </div>
        }
      />

      {/* Wave 20: 0ms Instant Account Keyword/Role Filter & Sanitized Audit Bar */}
      <section data-testid="accounts-audit-console">
      <AdminCard padding="md" className="space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  账号权限 0ms 瞬时快筛 & 脱敏审计导出
                </h2>
                <AdminBadge tone="emerald" size="xs">
                  自动剥离 token / password / secret
                </AdminBadge>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                实时按用户名、昵称、邮箱、角色或状态 0ms 过滤当前快照（命中{' '}
                <strong className="text-slate-800 dark:text-slate-200 tabular-nums">
                  {filteredAuditAccounts.length}
                </strong>{' '}
                / {auditAccounts.length}），导出 CSV 自动防御表格公式注入
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="accounts-audit-toggle-btn"
              onClick={() => setAuditExpanded((v) => !v)}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              {showPreviewRows ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  收起审计预览
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  展开审计预览 ({filteredAuditAccounts.length})
                </>
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              data-testid="accounts-instant-search"
              value={instantKeyword}
              onChange={(e) => setInstantKeyword(e.target.value)}
              placeholder="0ms 瞬时检索用户名 / 昵称 / 邮箱 / #ID…"
              className="w-full h-9 pl-8 pr-8 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            {instantKeyword && (
              <button
                type="button"
                aria-label="清空瞬时筛选"
                onClick={() => setInstantKeyword('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="角色瞬时筛选">
            {ROLE_CAPSULES.map((cap) => {
              const active = instantRole === cap.id;
              return (
                <button
                  key={cap.id}
                  type="button"
                  data-testid={`accounts-role-filter-${cap.id}`}
                  onClick={() => setInstantRole(cap.id)}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-sky-500 text-white border-slate-900 dark:border-sky-500'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-slate-800 hover:border-sky-300 dark:hover:border-sky-600'
                  }`}
                >
                  <span>{cap.label}</span>
                  <span
                    className={`tabular-nums text-[10px] px-1 rounded ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {roleCounts[cap.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <select
            aria-label="审计状态快筛"
            data-testid="accounts-status-filter"
            value={instantStatus}
            onChange={(e) => setInstantStatus(e.target.value as AccountStatusFilter)}
            className="h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">全部状态</option>
            <option value="active">仅正常</option>
            <option value="banned">仅已封禁</option>
          </select>

          {hasInstantFilter && (
            <button
              type="button"
              data-testid="accounts-instant-reset-btn"
              onClick={resetInstantFilters}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              重置
            </button>
          )}
        </div>

        {showPreviewRows && (
          <div
            className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800"
            data-testid="accounts-audit-preview-table"
          >
            {filteredAuditAccounts.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                当前筛选条件下暂无匹配的账号记录
              </div>
            ) : (
              <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2 px-3 font-medium w-16">ID</th>
                    <th className="py-2 px-3 font-medium">账号 / 昵称</th>
                    <th className="py-2 px-3 font-medium">角色</th>
                    <th className="py-2 px-3 font-medium">邮箱</th>
                    <th className="py-2 px-3 font-medium">状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredAuditAccounts.slice(0, 50).map((acc) => {
                    const safe = toSafeAuditAccount(acc);
                    const tone =
                      safe.role === 'super_admin'
                        ? 'indigo'
                        : safe.role === 'admin'
                          ? 'sky'
                          : 'slate';
                    return (
                      <tr
                        key={safe.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2 px-3 font-mono text-slate-400 dark:text-slate-500">
                          #{safe.id}
                        </td>
                        <td className="py-2 px-3">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {safe.display_name}
                          </span>
                          <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                            @{safe.username}
                          </span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <AdminBadge tone={tone} size="xs">
                            {safe.role_label}
                          </AdminBadge>
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-300">
                          {safe.email || '未绑定'}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <AdminBadge
                            tone={safe.status === 'banned' ? 'rose' : 'emerald'}
                            dot
                            size="xs"
                          >
                            {safe.status === 'banned' ? '已封禁' : '正常'}
                          </AdminBadge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </AdminCard>
      </section>

      <AdminTabs
        variant="underline"
        items={[
          { id: 'users', label: '全站用户', icon: <Users className="w-4 h-4" /> },
          { id: 'admins', label: '管理员与权限', icon: <Shield className="w-4 h-4" /> },
        ]}
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as AccountsTab)}
      />

      {activeTab === 'users' && <AdminUserPanel />}
      {activeTab === 'admins' && <AdminAccountsPanel />}
    </div>
  );
};

export default AdminAccounts;
