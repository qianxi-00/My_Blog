import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Globe,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { getAllSettings, SiteSetting, updateSettingsBatch } from '../api/settings';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
} from '../components/admin/AdminPrimitives';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { extractApiError } from '../api/adminOps';

interface FieldSpec {
  key: string;
  label: string;
  placeholder?: string;
  description?: string;
  inputType: 'text' | 'textarea' | 'boolean';
  defaultValue?: string;
}

const SITE_FIELDS: FieldSpec[] = [
  {
    key: 'site_title',
    label: '站点标题',
    placeholder: '如：DevLog / 千禧的技术博客',
    description: '显示在浏览器标签页、导航栏及 RSS 订阅源中',
    inputType: 'text',
  },
  {
    key: 'site_description',
    label: '站点描述（Meta Description）',
    placeholder: '简要描述博客的主题与定位，便于搜索引擎收录',
    description: '用于首页 SEO Meta Description 与分享卡片摘要',
    inputType: 'textarea',
  },
  {
    key: 'site_keywords',
    label: 'SEO 关键词',
    placeholder: 'AI, LLM, 具身智能, 后端架构, 全栈开发',
    description: '多个关键词请使用英文逗号分隔',
    inputType: 'text',
  },
];

const FEATURE_TOGGLE_SPECS: FieldSpec[] = [
  {
    key: 'allow_comments',
    label: '开放全站评论',
    description: '开启后访客与登录用户可在文章与热点详情页发表评论',
    inputType: 'boolean',
    defaultValue: 'true',
  },
  {
    key: 'allow_register',
    label: '开放新用户注册',
    description: '允许前台访客注册社区账号并参与发帖、收藏与投稿',
    inputType: 'boolean',
    defaultValue: 'true',
  },
  {
    key: 'show_admin_bio',
    label: '展示站长名片',
    description: '在首页侧栏与关于页展示站长头像、简介及社交链接',
    inputType: 'boolean',
    defaultValue: 'true',
  },
  {
    key: 'user_registration_enabled',
    label: '启用社区用户注册接口',
    description: '后端注册总开关（与邮箱验证策略联动）',
    inputType: 'boolean',
    defaultValue: 'true',
  },
  {
    key: 'email_verification_required',
    label: '注册强制邮箱验证码',
    description: '开启后新用户注册与重置密码必须通过邮箱验证码校验',
    inputType: 'boolean',
    defaultValue: 'true',
  },
];

const SOCIAL_FIELDS: FieldSpec[] = [
  {
    key: 'contact_email',
    label: '联系邮箱',
    placeholder: 'qianxi0725@foxmail.com',
    defaultValue: 'qianxi0725@foxmail.com',
    inputType: 'text',
  },
  {
    key: 'contact_github',
    label: 'GitHub 主页',
    placeholder: 'https://github.com/qianxi-00',
    defaultValue: 'https://github.com/qianxi-00',
    inputType: 'text',
  },
  {
    key: 'contact_wechat',
    label: '微信号',
    placeholder: 'k1964055097',
    defaultValue: 'k1964055097',
    inputType: 'text',
  },
  {
    key: 'contact_qq',
    label: 'QQ 号',
    placeholder: '1964055097',
    defaultValue: '1964055097',
    inputType: 'text',
  },
  {
    key: 'contact_bilibili',
    label: 'B站主页',
    placeholder: 'https://space.bilibili.com/1512128202?spm_id_from=333.1007.0.0',
    defaultValue: 'https://space.bilibili.com/1512128202?spm_id_from=333.1007.0.0',
    inputType: 'text',
  },
  {
    key: 'contact_douyin',
    label: '抖音号',
    placeholder: 'ck1964055097',
    description: '抖音号',
    defaultValue: 'ck1964055097',
    inputType: 'text',
  },
];

const EXTRA_LABEL_MAP: Record<string, { label: string; placeholder?: string }> = {
  admin_avatar: { label: '默认站长头像 URL', placeholder: 'https://...' },
  admin_bio: { label: '默认站长简介', placeholder: '简短介绍你的研究方向与内容定位' },
  email_domain_whitelist: {
    label: '允许注册的邮箱域名白名单',
    placeholder: '留空表示允许所有合法邮箱域名，多个用逗号分隔',
  },
  email_domain_blacklist: {
    label: '禁止注册的邮箱域名黑名单',
    placeholder: '如：tempmail.com,guerrillamail.com',
  },
};

function isTruthySetting(val?: string): boolean {
  if (val === undefined || val === null || val === '') return false;
  return ['true', '1', 'yes', 'on'].includes(String(val).trim().toLowerCase());
}

export const REDACTED_PLACEHOLDER = '[REDACTED]';
export const SENSITIVE_SETTING_KEY_PATTERN = /(?:key|token|secret|password|smtp|pat)/i;

/**
 * 递归自动脱敏任意配置对象/数组：
 * 凡键名匹配 `key|token|secret|password|smtp|pat`（大小写不敏感）的字段，
 * 无论值为字符串、数字还是嵌套对象，一律替换为 `"[REDACTED]"`，零密钥外泄风险。
 */
export function redactSensitiveConfig<T>(
  input: T,
  seen = new WeakSet<object>(),
  redactedPaths?: Set<string>,
  prefix = '',
): T {
  if (input === null || input === undefined || typeof input !== 'object') {
    return input;
  }
  if (seen.has(input as object)) {
    return input;
  }
  seen.add(input as object);

  if (Array.isArray(input)) {
    return input.map((item, idx) =>
      redactSensitiveConfig(item, seen, redactedPaths, `${prefix}[${idx}]`),
    ) as unknown as T;
  }

  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const pathKey = prefix ? `${prefix}.${key}` : key;
    if (SENSITIVE_SETTING_KEY_PATTERN.test(key)) {
      output[key] = REDACTED_PLACEHOLDER;
      redactedPaths?.add(pathKey);
      continue;
    }
    output[key] = redactSensitiveConfig(value, seen, redactedPaths, pathKey);
  }
  return output as T;
}

function tryRedactEmbeddedJsonString(
  rawValue: string,
  parentKey: string,
  redactedPaths: Set<string>,
): unknown {
  const trimmed = rawValue.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        return redactSensitiveConfig(parsed, new WeakSet<object>(), redactedPaths, parentKey);
      }
    } catch {
      // Not valid JSON; keep plain string
    }
  }
  return rawValue;
}

export interface RedactedSettingsSnapshot {
  schema: string;
  exported_at: string;
  redaction_policy: string;
  total_keys: number;
  redacted_count: number;
  redacted_keys: string[];
  has_unsaved_changes: boolean;
  settings: Record<string, unknown>;
  items: Array<{
    key: string;
    type: string;
    description?: string;
    value: unknown;
    updated_at?: string;
  }>;
}

/**
 * 构建站点配置安全脱敏快照 JSON 对象（同时处理扁平键值与内嵌 JSON 字符串中的敏感字段）。
 */
export function buildRedactedSettingsSnapshot(
  values: Record<string, unknown>,
  rawSettings: ReadonlyArray<SiteSetting> = [],
  meta?: {
    exportedAt?: string;
    hasUnsavedChanges?: boolean;
  },
): RedactedSettingsSnapshot {
  const redactedPaths = new Set<string>();
  const rawByKey = new Map<string, SiteSetting>();
  for (const row of rawSettings) {
    rawByKey.set(row.key, row);
  }

  const allKeys = Array.from(
    new Set([...Object.keys(values), ...rawSettings.map((s) => s.key)]),
  ).sort();

  const assembled: Record<string, unknown> = {};
  for (const key of allKeys) {
    const rawVal = values[key] !== undefined ? values[key] : rawByKey.get(key)?.value ?? '';
    if (SENSITIVE_SETTING_KEY_PATTERN.test(key)) {
      assembled[key] = REDACTED_PLACEHOLDER;
      redactedPaths.add(key);
    } else if (typeof rawVal === 'string') {
      assembled[key] = tryRedactEmbeddedJsonString(rawVal, key, redactedPaths);
    } else {
      assembled[key] = redactSensitiveConfig(rawVal, new WeakSet<object>(), redactedPaths, key);
    }
  }

  const safeSettings = redactSensitiveConfig(assembled, new WeakSet<object>(), redactedPaths);

  const items = allKeys.map((key) => {
    const metaRow = rawByKey.get(key);
    const value = safeSettings[key];
    return {
      key,
      type: metaRow?.type || 'string',
      ...(metaRow?.description ? { description: metaRow.description } : {}),
      value,
      ...(metaRow?.updated_at ? { updated_at: metaRow.updated_at } : {}),
    };
  });

  const redactedKeys = Array.from(redactedPaths).sort();

  return {
    schema: 'devlog-site-settings-snapshot/v1',
    exported_at: meta?.exportedAt || new Date().toISOString(),
    redaction_policy: 'recursive-key-pattern(key|token|secret|password|smtp|pat)',
    total_keys: allKeys.length,
    redacted_count: redactedKeys.length,
    redacted_keys: redactedKeys,
    has_unsaved_changes: Boolean(meta?.hasUnsavedChanges),
    settings: safeSettings,
    items,
  };
}

function triggerSettingsSnapshotDownload(content: string, filename: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const KNOWN_KEYS = new Set([
  ...SITE_FIELDS.map((f) => f.key),
  ...FEATURE_TOGGLE_SPECS.map((f) => f.key),
  ...SOCIAL_FIELDS.map((f) => f.key),
]);

const Settings: React.FC = () => {
  const { showToast } = useToast();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '站点设置 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [rawSettings, setRawSettings] = useState<SiteSetting[]>([]);
  const [initialValues, setInitialValues] = useState<Record<string, string>>({});
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchSettings = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const data = await getAllSettings();
        const rows = Array.isArray(data) ? data : [];
        setRawSettings(rows);

        const nextValues: Record<string, string> = {};
        for (const item of rows) {
          nextValues[item.key] = item.value ?? '';
        }
        // Ensure core feature switches always have explicit initial boolean string state
        for (const spec of FEATURE_TOGGLE_SPECS) {
          if (nextValues[spec.key] === undefined) {
            nextValues[spec.key] = spec.defaultValue ?? 'false';
          }
        }
        for (const spec of [...SITE_FIELDS, ...SOCIAL_FIELDS]) {
          if (nextValues[spec.key] === undefined || (spec.defaultValue && nextValues[spec.key] === '')) {
            nextValues[spec.key] = spec.defaultValue ?? '';
          }
        }

        setInitialValues(nextValues);
        setDraftValues(nextValues);
      } catch (error) {
        console.error('Failed to fetch settings:', error);
        showToast(extractApiError(error, '获取站点配置失败'), 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void fetchSettings(false);
  }, [fetchSettings]);

  const rawMap = useMemo(() => {
    const map: Record<string, SiteSetting> = {};
    for (const s of rawSettings) map[s.key] = s;
    return map;
  }, [rawSettings]);

  // Dynamic keys returned by backend that are not in hardcoded groups
  const { dynamicBooleanSettings, dynamicOtherSettings } = useMemo(() => {
    const booleans: SiteSetting[] = [];
    const others: SiteSetting[] = [];
    for (const item of rawSettings) {
      if (KNOWN_KEYS.has(item.key)) continue;
      if (item.type === 'boolean') {
        booleans.push(item);
      } else {
        others.push(item);
      }
    }
    return { dynamicBooleanSettings: booleans, dynamicOtherSettings: others };
  }, [rawSettings]);

  const changedKeys = useMemo(() => {
    const keys = new Set([...Object.keys(initialValues), ...Object.keys(draftValues)]);
    const diff: string[] = [];
    keys.forEach((key) => {
      if ((initialValues[key] ?? '') !== (draftValues[key] ?? '')) {
        diff.push(key);
      }
    });
    return diff;
  }, [initialValues, draftValues]);

  const hasChanges = changedKeys.length > 0;

  const handleChange = (key: string, value: string) => {
    setDraftValues((prev) => ({ ...prev, [key]: value }));
  };

  const handleReset = () => {
    setDraftValues(initialValues);
    showToast('已放弃未保存的修改', 'info');
  };

  const handleExportRedactedSnapshot = () => {
    const snapshot = buildRedactedSettingsSnapshot(draftValues, rawSettings, {
      hasUnsavedChanges: hasChanges,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerSettingsSnapshotDownload(
      `${JSON.stringify(snapshot, null, 2)}\n`,
      `devlog-settings-snapshot-${stamp}.json`,
    );
    showToast(
      snapshot.redacted_count > 0
        ? `脱敏配置快照已导出（共 ${snapshot.total_keys} 项，已自动脱敏 ${snapshot.redacted_count} 项敏感字段）`
        : `脱敏配置快照已导出（共 ${snapshot.total_keys} 项公开配置）`,
      'success',
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, string> = {};
      if (hasChanges) {
        for (const key of changedKeys) {
          payload[key] = draftValues[key] ?? '';
        }
      } else {
        for (const [key, val] of Object.entries(draftValues)) {
          if (rawMap[key] !== undefined || val !== '') {
            payload[key] = val;
          }
        }
      }

      await updateSettingsBatch(payload);
      showToast('站点设置已保存并同步生效', 'success');
      await fetchSettings(true);
    } catch (error) {
      console.error('Failed to save settings:', error);
      showToast(extractApiError(error, '保存设置失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const renderTextField = (spec: FieldSpec) => {
    const value = draftValues[spec.key] ?? '';
    const desc = rawMap[spec.key]?.description || spec.description;
    const isDirty = (initialValues[spec.key] ?? '') !== value;

    return (
      <div key={spec.key} className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`setting-${spec.key}`}
            className="block text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {spec.label}
          </label>
          <div className="flex items-center gap-1.5">
            {isDirty && (
              <AdminBadge tone="sky" size="xs" dot>
                已修改
              </AdminBadge>
            )}
            <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
              {spec.key}
            </span>
          </div>
        </div>
        {spec.inputType === 'textarea' ? (
          <textarea
            id={`setting-${spec.key}`}
            value={value}
            onChange={(e) => handleChange(spec.key, e.target.value)}
            rows={3}
            placeholder={spec.placeholder || `请输入${spec.label}`}
            className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-all resize-none"
          />
        ) : (
          <input
            id={`setting-${spec.key}`}
            type="text"
            value={value}
            onChange={(e) => handleChange(spec.key, e.target.value)}
            placeholder={spec.placeholder || `请输入${spec.label}`}
            className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-all"
          />
        )}
        {desc && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            {desc}
          </p>
        )}
      </div>
    );
  };

  const renderToggleCard = (
    key: string,
    label: string,
    description?: string,
    isBackendNative?: boolean,
  ) => {
    const rawVal = draftValues[key] ?? 'false';
    const enabled = isTruthySetting(rawVal);
    const isDirty = (initialValues[key] ?? '') !== rawVal;

    return (
      <div
        key={key}
        className={`flex items-center justify-between gap-4 rounded-xl border p-3.5 transition-colors ${
          isDirty
            ? 'border-sky-300/90 dark:border-sky-500/40 bg-sky-50/40 dark:bg-sky-500/5'
            : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {label}
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              {key}
            </span>
            {isDirty && (
              <AdminBadge tone="sky" size="xs">
                待保存
              </AdminBadge>
            )}
            {isBackendNative === false && !rawMap[key] && (
              <AdminBadge tone="slate" size="xs">
                保存后初始化
              </AdminBadge>
            )}
          </div>
          {description && (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {description}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span
            className={`text-xs font-medium tabular-nums ${
              enabled
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {enabled ? '开启' : '关闭'}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={label}
            onClick={() => handleChange(key, enabled ? 'false' : 'true')}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 ${
              enabled ? 'bg-sky-600 dark:bg-sky-500' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>
    );
  };

  // Deduplicate feature toggle specs: show all 5 core specs (avoid showing confusing duplicate if both allow_register and user_registration_enabled exist—show both clearly with distinct labels!)
  const renderedFeatureToggles = useMemo(() => {
    const items: Array<{ key: string; label: string; description?: string; native: boolean }> =
      FEATURE_TOGGLE_SPECS.map((spec) => ({
        key: spec.key,
        label: spec.label,
        description: rawMap[spec.key]?.description || spec.description,
        native: Boolean(rawMap[spec.key]),
      }));

    for (const dyn of dynamicBooleanSettings) {
      items.push({
        key: dyn.key,
        label: dyn.description || dyn.key,
        description: `动态布尔配置项（type: ${dyn.type}）`,
        native: true,
      });
    }
    return items;
  }, [rawMap, dynamicBooleanSettings]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-20">
      <AdminPageHeader
        title="站点设置"
        subtitle="集中管理全局站点元信息、功能开关、SEO 配置及站长社交联系方式"
        badge={
          hasChanges ? (
            <AdminBadge tone="amber" dot>
              {changedKeys.length} 项未保存
            </AdminBadge>
          ) : (
            <AdminBadge tone="slate">
              共 {rawSettings.length} 项配置
            </AdminBadge>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="settings-export-snapshot-btn"
              onClick={handleExportRedactedSnapshot}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              📥 导出脱敏配置快照 (.json)
            </button>
            <button
              type="button"
              onClick={() => void fetchSettings(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {saving ? '保存中…' : '保存修改'}
            </button>
          </div>
        }
      />

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5" aria-busy="true">
          <div className="lg:col-span-7 space-y-5">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-80 rounded-xl" />
          </div>
          <div className="lg:col-span-5 space-y-5">
            <Skeleton className="h-96 rounded-xl" />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Site / SEO + Feature Toggles */}
          <div className="lg:col-span-7 space-y-5">
            {/* Site & SEO Card */}
            <AdminCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                    <Globe className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      站点基本信息与 SEO
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      站点标题、搜索引擎摘要与关键词配置
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-4">{SITE_FIELDS.map(renderTextField)}</div>
            </AdminCard>

            {/* Feature Toggles Card (Fixes missing groups.feature!) */}
            <AdminCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Sliders className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      功能开关（Feature Toggles）
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      即时控制评论、社区注册、邮箱校验与站长名片展示
                    </p>
                  </div>
                </div>
                <AdminBadge tone="indigo" size="xs">
                  {renderedFeatureToggles.length} 项开关
                </AdminBadge>
              </div>
              <div className="space-y-2.5">
                {renderedFeatureToggles.map((item) =>
                  renderToggleCard(item.key, item.label, item.description, item.native),
                )}
              </div>
            </AdminCard>
          </div>

          {/* Right Column: Social Links + Dynamic Extra Settings */}
          <div className="lg:col-span-5 space-y-5">
            <AdminCard padding="md" className="space-y-4">
              <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <MessageSquare className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      联系方式与社交矩阵
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      公开展示在站长名片与页脚的联系入口
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-4">{SOCIAL_FIELDS.map(renderTextField)}</div>
            </AdminCard>

            {dynamicOtherSettings.length > 0 && (
              <AdminCard padding="md" className="space-y-4">
                <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                      <Shield className="w-4 h-4" />
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        安全策略与扩展配置
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        后端动态返回的其他站点配置键值
                      </p>
                    </div>
                  </div>
                  <AdminBadge tone="slate" size="xs">
                    {dynamicOtherSettings.length}
                  </AdminBadge>
                </div>
                <div className="space-y-4">
                  {dynamicOtherSettings.map((item) => {
                    const meta = EXTRA_LABEL_MAP[item.key];
                    return renderTextField({
                      key: item.key,
                      label: meta?.label || item.description || item.key,
                      placeholder: meta?.placeholder,
                      description: item.description,
                      inputType:
                        item.key.includes('bio') || item.type === 'json' ? 'textarea' : 'text',
                    });
                  })}
                </div>
              </AdminCard>
            )}
          </div>
        </div>
      )}

      {/* Sticky Unsaved-Changes Bar */}
      {hasChanges && (
        <div className="sticky bottom-4 z-30">
          <div className="rounded-xl border border-slate-700/80 bg-slate-900/95 dark:bg-slate-900/95 text-slate-100 shadow-2xl backdrop-blur-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse motion-reduce:animate-none" />
              <span className="font-medium">
                有 <span className="font-semibold text-sky-400 tabular-nums">{changedKeys.length}</span> 项配置尚未保存
              </span>
              <span className="hidden md:inline text-xs text-slate-400 truncate max-w-md font-mono">
                ({changedKeys.slice(0, 4).join(', ')}
                {changedKeys.length > 4 ? ` +${changedKeys.length - 4}` : ''})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                放弃修改
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {saving ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {saving ? '保存中…' : '立即保存全部'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Keep SettingsIcon reference cleanly unused warning free if not needed - removed */}
    </div>
  );
};

export default Settings;
