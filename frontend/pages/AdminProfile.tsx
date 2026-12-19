import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  Mail,
  Save,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Tv,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { AdminInfo, updatePassword, updateProfile } from '../api/auth';
import { uploadAvatar } from '../api/users';
import { getFileUrl } from '../api/config';
import { errorText } from '../utils/errors';
import { Icons } from '../components/Icons';
import PasswordInput from '../components/PasswordInput';
import { useToast } from '../components/Toast';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
} from '../components/admin/AdminPrimitives';

export type PasswordStrengthTier = 'empty' | 'weak' | 'medium' | 'strong' | 'military';

export interface PasswordEntropyResult {
  tier: PasswordStrengthTier;
  label: '未输入' | '弱' | '中' | '强' | '军工级';
  entropyBits: number;
  percent: number;
  isCommonWeak: boolean;
  warnings: string[];
  checks: {
    minLength12: boolean;
    hasLower: boolean;
    hasUpper: boolean;
    hasDigit: boolean;
    hasSymbol: boolean;
    noCommonWeak: boolean;
  };
}

const COMMON_WEAK_PASSWORDS = [
  'password',
  'passw0rd',
  'p@ssword',
  '123456',
  '12345678',
  '123456789',
  'qwerty',
  'admin',
  'admin123',
  'root',
  'letmein',
  'welcome',
  'iloveyou',
  'abc123',
  '111111',
  '000000',
  'dragon',
  'monkey',
  'qianxi',
  'devlog',
];

const SEQUENTIAL_OR_REPEAT_RE =
  /(.)\1{3,}|012345|123456|234567|345678|456789|abcdef|qwerty/i;

/**
 * 0ms 管理员密码熵值与安全强度评估（纯函数，不改变后端提交接口契约）
 */
export function evaluateAdminPasswordEntropy(password: string): PasswordEntropyResult {
  const pwd = password || '';
  if (!pwd) {
    return {
      tier: 'empty',
      label: '未输入',
      entropyBits: 0,
      percent: 0,
      isCommonWeak: false,
      warnings: [],
      checks: {
        minLength12: false,
        hasLower: false,
        hasUpper: false,
        hasDigit: false,
        hasSymbol: false,
        noCommonWeak: true,
      },
    };
  }

  const hasLower = /[a-z]/.test(pwd);
  const hasUpper = /[A-Z]/.test(pwd);
  const hasDigit = /\d/.test(pwd);
  const hasSymbol = /[^A-Za-z0-9\s]/.test(pwd);
  const hasNonAscii = /[^\x00-\x7F]/.test(pwd);
  const minLength12 = pwd.length >= 12;

  const lowerPwd = pwd.toLowerCase();
  const matchedCommon = COMMON_WEAK_PASSWORDS.some((w) => lowerPwd.includes(w));
  const hasPattern = SEQUENTIAL_OR_REPEAT_RE.test(pwd);
  const isCommonWeak = matchedCommon || hasPattern;

  let poolSize = 0;
  if (hasLower) poolSize += 26;
  if (hasUpper) poolSize += 26;
  if (hasDigit) poolSize += 10;
  if (hasSymbol) poolSize += 32;
  if (hasNonAscii) poolSize += 100;
  if (poolSize === 0) poolSize = 10;

  const uniqueChars = new Set(pwd).size;
  const repeatFactor = 0.45 + 0.55 * (uniqueChars / pwd.length);
  let entropyBits = Math.round(pwd.length * Math.log2(poolSize) * repeatFactor);
  if (isCommonWeak) {
    entropyBits = Math.min(entropyBits, 28);
  }

  const classCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  const warnings: string[] = [];
  if (matchedCommon) warnings.push('检测到常见弱口令片段，极易被字典攻击破解');
  if (hasPattern) warnings.push('检测到连续字符或 4 位以上重复字符，熵值已降权');
  if (pwd.length < 8) warnings.push('长度不足 8 位，不满足后端最低要求');
  else if (!minLength12) warnings.push('建议提升至 12 位及以上以抵御离线暴力破解');

  let tier: PasswordStrengthTier;
  let label: PasswordEntropyResult['label'];
  let percent: number;

  if (isCommonWeak || pwd.length < 8 || entropyBits < 36) {
    tier = 'weak';
    label = '弱';
    percent = Math.min(25, Math.max(12, Math.round((entropyBits / 36) * 25)));
  } else if (entropyBits < 56) {
    tier = 'medium';
    label = '中';
    percent = 50;
  } else if (
    minLength12 &&
    entropyBits >= 76 &&
    (classCount === 4 || (pwd.length >= 16 && classCount >= 3))
  ) {
    tier = 'military';
    label = '军工级';
    percent = 100;
  } else {
    tier = 'strong';
    label = '强';
    percent = 75;
  }

  return {
    tier,
    label,
    entropyBits,
    percent,
    isCommonWeak,
    warnings,
    checks: {
      minLength12,
      hasLower,
      hasUpper,
      hasDigit,
      hasSymbol,
      noCommonWeak: !isCommonWeak,
    },
  };
}

const inputClass =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 disabled:opacity-60 transition-colors';

const AdminProfile: React.FC = () => {
  const { admin, refreshAdmin } = useAuth();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '个人资料 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [profileData, setProfileData] = useState<Partial<AdminInfo>>({});
  const [passwordData, setPasswordData] = useState({
    oldPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const passwordEntropy = useMemo(
    () => evaluateAdminPasswordEntropy(passwordData.newPassword),
    [passwordData.newPassword],
  );
  const confirmMatches =
    passwordData.confirmPassword.length > 0 &&
    passwordData.newPassword === passwordData.confirmPassword;
  const profileCompletion = useMemo(() => {
    const fields = [
      profileData.display_name,
      profileData.email,
      profileData.avatar_url,
      profileData.bio,
      profileData.website,
      profileData.github,
    ];
    const filled = fields.filter((v) => Boolean(v && String(v).trim())).length;
    return Math.round((filled / fields.length) * 100);
  }, [profileData]);

  useEffect(() => {
    if (admin) {
      setProfileData({
        display_name: admin.display_name || '',
        email: admin.email || '',
        avatar_url: admin.avatar_url || '',
        bio: admin.bio || '',
        website: admin.website || '',
        qq: admin.qq || '',
        wechat: admin.wechat || '',
        github: admin.github || '',
        bilibili: admin.bilibili || '',
      });
    }
  }, [admin]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingAvatar(true);
    try {
      const uploaded = await uploadAvatar(file);
      setProfileData((prev) => ({ ...prev, avatar_url: uploaded.url }));
      await updateProfile({ avatar_url: uploaded.url });
      await refreshAdmin();
      showToast('头像已上传并同步更新', 'success');
    } catch (error: any) {
      showToast(`头像上传失败：${errorText(error, '请检查图片格式与大小')}`, 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleProfileUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const payload: Partial<AdminInfo> = {
        display_name: profileData.display_name?.trim() || undefined,
        email: profileData.email?.trim() || undefined,
        avatar_url: profileData.avatar_url?.trim() || undefined,
        bio: profileData.bio ?? '',
        website: profileData.website?.trim() || undefined,
        qq: profileData.qq?.trim() || undefined,
        wechat: profileData.wechat?.trim() || undefined,
        github: profileData.github?.trim() || undefined,
        bilibili: profileData.bilibili?.trim() || undefined,
      };
      await updateProfile(payload);
      await refreshAdmin();
      showToast('个人资料已保存', 'success');
    } catch (error: any) {
      showToast(errorText(error, '保存资料失败'), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordData.newPassword.length < 8) {
      showToast('新密码长度至少需要 8 位字符', 'error');
      return;
    }
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      showToast('两次输入的新密码不一致', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await updatePassword({
        old_password: passwordData.oldPassword,
        new_password: passwordData.newPassword,
      });
      showToast('密码已更新，请牢记新密码', 'success');
      setPasswordData({ oldPassword: '', newPassword: '', confirmPassword: '' });
    } catch (error: any) {
      showToast(errorText(error, '密码修改失败'), 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const displayName = (profileData.display_name || admin?.display_name || admin?.username || 'Admin').trim();
  const initial = (displayName[0] || 'A').toUpperCase();
  const isSuperAdmin = admin?.role === 'super_admin';

  const socialItems = [
    {
      key: 'github',
      label: 'GitHub',
      value: profileData.github?.trim(),
      icon: <Icons.Github className="w-4 h-4" />,
    },
    {
      key: 'bilibili',
      label: 'Bilibili',
      value: profileData.bilibili?.trim(),
      icon: <Tv className="w-4 h-4" />,
    },
    {
      key: 'website',
      label: '个人主页',
      value: profileData.website?.trim(),
      icon: <Globe className="w-4 h-4" />,
    },
    {
      key: 'email',
      label: '联系邮箱',
      value: profileData.email?.trim(),
      icon: <Mail className="w-4 h-4" />,
    },
    {
      key: 'qq',
      label: 'QQ',
      value: profileData.qq?.trim(),
      icon: <Icons.QQ className="w-4 h-4" />,
    },
    {
      key: 'wechat',
      label: '微信',
      value: profileData.wechat?.trim(),
      icon: <Icons.WeChat className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-10">
      <AdminPageHeader
        eyebrow="ACCOUNT & PROFILE"
        title="站长个人设置"
        subtitle="实时维护前台公开作者名片、社交矩阵与管理员账号安全"
        badge={
          <AdminBadge tone={isSuperAdmin ? 'indigo' : 'sky'} dot>
            {isSuperAdmin ? '超级管理员' : '管理员'}
          </AdminBadge>
        }
        actions={
          admin?.username ? (
            <Link
              to={`/user/${encodeURIComponent(admin.username)}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
            >
              <span>查看公开主页</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          ) : null
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左侧：实时公开作者名片预览 */}
        <div className="lg:col-span-4 lg:sticky lg:top-20 space-y-4">
          <AdminCard padding="none" className="overflow-hidden">
            {/* 极简工程顶部横条 */}
            <div className="h-20 bg-slate-100 dark:bg-slate-800/70 border-b border-slate-200/80 dark:border-slate-800 relative">
              <div className="absolute right-3 top-3">
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 px-2 py-0.5 text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                  公开名片实时预览
                </span>
              </div>
            </div>

            <div className="px-5 pb-5">
              {/* 可点击直传头像 */}
              <div className="-mt-10 mb-3 flex items-end justify-between">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  title="点击上传并更换头像"
                  className="group relative w-20 h-20 rounded-2xl overflow-hidden border-4 border-white dark:border-slate-900 bg-slate-100 dark:bg-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  {profileData.avatar_url ? (
                    <img
                      src={getFileUrl(profileData.avatar_url)}
                      alt={displayName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-slate-900 dark:bg-slate-700 text-white text-2xl font-semibold">
                      {initial}
                    </div>
                  )}
                  <div
                    className={`absolute inset-0 bg-slate-950/55 flex flex-col items-center justify-center text-white text-[11px] font-medium transition-opacity ${
                      uploadingAvatar ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <Camera className="w-4 h-4 mb-0.5" />
                    <span>{uploadingAvatar ? '上传中…' : '更换头像'}</span>
                  </div>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  className="px-2.5 py-1 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-sky-400 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 transition-colors"
                >
                  {uploadingAvatar ? '上传中…' : '上传头像'}
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {displayName}
                  </h2>
                  {admin?.email_verified && (
                    <span
                      title="邮箱已验证"
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      已验证
                    </span>
                  )}
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  @{admin?.username || 'admin'}
                </p>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 pt-1 min-h-[2.5rem] whitespace-pre-wrap break-words">
                  {profileData.bio?.trim() || '还没有填写个人简介，在右侧输入后将在此实时预览。'}
                </p>
              </div>

              {/* 社交图标矩阵 */}
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-400 dark:text-slate-500 mb-2.5">
                  社交名片矩阵
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {socialItems.map((item) => {
                    const configured = Boolean(item.value);
                    return (
                      <div
                        key={item.key}
                        title={configured ? `${item.label}: ${item.value}` : `${item.label}（未填写）`}
                        className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-center transition-colors ${
                          configured
                            ? 'border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100'
                            : 'border-dashed border-slate-200/70 dark:border-slate-800 text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        {item.icon}
                        <span className="text-[10.5px] font-medium truncate max-w-full">
                          {item.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {admin?.username && (
                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <Link
                    to={`/user/${encodeURIComponent(admin.username)}`}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <span>打开前台公开作者页</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
            </div>
          </AdminCard>

          <AdminCard padding="sm" className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
            <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
              <Shield className="w-3.5 h-3.5 text-emerald-500" />
              隐私展示说明
            </div>
            <p className="leading-relaxed">
              头像支持 JPG / PNG / WebP / GIF（≤ 5MB），点击头像即可上传并保存。前台公开作者页仅展示昵称、简介、GitHub、B站与个人主页，不会泄露私密联系方式。
            </p>
          </AdminCard>
        </div>

        {/* 右侧：资料表单 + 安全改密表单 */}
        <div className="lg:col-span-8 space-y-6">
          {/* 基本信息与社交表单 */}
          <AdminCard padding="md">
            <div className="flex items-center gap-2 pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
              <UserIcon className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  基本资料与社交账号
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  修改后会同步刷新站长公开信息缓存
                </p>
              </div>
            </div>

            <form onSubmit={handleProfileUpdate} className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    显示名称
                  </label>
                  <input
                    type="text"
                    value={profileData.display_name || ''}
                    onChange={(e) => setProfileData({ ...profileData, display_name: e.target.value })}
                    className={inputClass}
                    placeholder="例如：千禧"
                    maxLength={100}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    联系邮箱
                  </label>
                  <input
                    type="email"
                    value={profileData.email || ''}
                    onChange={(e) => setProfileData({ ...profileData, email: e.target.value })}
                    className={inputClass}
                    placeholder="admin@example.com"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  个人网站 / 主页链接
                </label>
                <input
                  type="url"
                  value={profileData.website || ''}
                  onChange={(e) => setProfileData({ ...profileData, website: e.target.value })}
                  className={inputClass}
                  placeholder="https://blog.qianxi7988.me"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  个人简介
                </label>
                <textarea
                  rows={4}
                  value={profileData.bio || ''}
                  onChange={(e) => setProfileData({ ...profileData, bio: e.target.value })}
                  className={`${inputClass} resize-none`}
                  placeholder="写一句简短的技术方向与个人介绍…"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  社交账号链接
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                      GitHub
                    </label>
                    <input
                      type="text"
                      value={profileData.github || ''}
                      onChange={(e) => setProfileData({ ...profileData, github: e.target.value })}
                      className={inputClass}
                      placeholder="GitHub 用户名或链接"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                      Bilibili
                    </label>
                    <input
                      type="text"
                      value={profileData.bilibili || ''}
                      onChange={(e) => setProfileData({ ...profileData, bilibili: e.target.value })}
                      className={inputClass}
                      placeholder="B站主页链接或 UID"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                      QQ
                    </label>
                    <input
                      type="text"
                      value={profileData.qq || ''}
                      onChange={(e) => setProfileData({ ...profileData, qq: e.target.value })}
                      className={inputClass}
                      placeholder="QQ 号码"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                      微信
                    </label>
                    <input
                      type="text"
                      value={profileData.wechat || ''}
                      onChange={(e) => setProfileData({ ...profileData, wechat: e.target.value })}
                      className={inputClass}
                      placeholder="微信号"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingProfile ? '保存中…' : '保存个人资料'}
                </button>
              </div>
            </form>
          </AdminCard>

          {/* 安全与密码设置 */}
          <AdminCard padding="md">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    账号安全与修改密码
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    建议使用 12 位以上包含大小写字母、数字与特殊符号的强密码（后端最低 8 位）
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <AdminBadge tone={admin?.email_verified ? 'emerald' : 'amber'} size="xs" dot>
                  {admin?.email_verified ? '邮箱已验证' : '邮箱待验证'}
                </AdminBadge>
                <AdminBadge tone="slate" size="xs">
                  资料完整度 {profileCompletion}%
                </AdminBadge>
              </div>
            </div>

            <form onSubmit={handlePasswordUpdate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  当前密码
                </label>
                <PasswordInput
                  required
                  value={passwordData.oldPassword}
                  onChange={(e) =>
                    setPasswordData({ ...passwordData, oldPassword: e.target.value })
                  }
                  placeholder="请输入当前登录密码"
                  autoComplete="current-password"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    新密码
                  </label>
                  <PasswordInput
                    required
                    minLength={8}
                    value={passwordData.newPassword}
                    onChange={(e) =>
                      setPasswordData({ ...passwordData, newPassword: e.target.value })
                    }
                    placeholder="建议 ≥ 12 位字符"
                    autoComplete="new-password"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    确认新密码
                  </label>
                  <PasswordInput
                    required
                    minLength={8}
                    value={passwordData.confirmPassword}
                    onChange={(e) =>
                      setPasswordData({ ...passwordData, confirmPassword: e.target.value })
                    }
                    placeholder="再次输入新密码"
                    autoComplete="new-password"
                  />
                  {passwordData.confirmPassword.length > 0 && (
                    <p
                      data-testid="password-confirm-status"
                      className={`mt-1.5 text-[11px] font-medium ${
                        confirmMatches
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {confirmMatches ? '两次新密码一致' : '两次新密码不一致'}
                    </p>
                  )}
                </div>
              </div>

              <div
                data-testid="password-entropy-meter"
                className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                    {passwordEntropy.tier === 'military' ? (
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    ) : passwordEntropy.tier === 'weak' ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                    ) : (
                      <Shield className="w-3.5 h-3.5 text-sky-500" />
                    )}
                    <span>密码熵值与安全强度评估</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      估计熵值：{passwordEntropy.entropyBits} bits
                    </span>
                    <span data-testid="password-strength-label">
                      <AdminBadge
                        tone={
                          passwordEntropy.tier === 'military'
                            ? 'emerald'
                            : passwordEntropy.tier === 'strong'
                              ? 'sky'
                              : passwordEntropy.tier === 'medium'
                                ? 'amber'
                                : passwordEntropy.tier === 'weak'
                                  ? 'rose'
                                  : 'slate'
                        }
                        size="xs"
                      >
                        {passwordEntropy.label}
                      </AdminBadge>
                    </span>
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-label="密码安全强度"
                  aria-valuenow={passwordEntropy.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
                >
                  <div
                    data-testid="password-entropy-bar"
                    className={`h-full rounded-full transition-all duration-200 ${
                      passwordEntropy.tier === 'military'
                        ? 'bg-emerald-500'
                        : passwordEntropy.tier === 'strong'
                          ? 'bg-sky-500'
                          : passwordEntropy.tier === 'medium'
                            ? 'bg-amber-500'
                            : passwordEntropy.tier === 'weak'
                              ? 'bg-rose-500'
                              : 'bg-transparent'
                    }`}
                    style={{ width: `${passwordEntropy.percent}%` }}
                  />
                </div>

                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                  {[
                    { ok: passwordEntropy.checks.minLength12, text: '长度 ≥ 12 位' },
                    { ok: passwordEntropy.checks.hasUpper, text: '含大写字母' },
                    { ok: passwordEntropy.checks.hasLower, text: '含小写字母' },
                    { ok: passwordEntropy.checks.hasDigit, text: '含数字' },
                    { ok: passwordEntropy.checks.hasSymbol, text: '含特殊符号' },
                    { ok: passwordEntropy.checks.noCommonWeak, text: '无常见弱口令/重复' },
                  ].map((item) => (
                    <span
                      key={item.text}
                      className={`inline-flex items-center gap-1 ${
                        item.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      <Check className={`w-3 h-3 ${item.ok ? 'opacity-100' : 'opacity-35'}`} />
                      {item.text}
                    </span>
                  ))}
                </div>

                {passwordEntropy.warnings.length > 0 && (
                  <div
                    data-testid="password-weak-warnings"
                    className="space-y-1 pt-1 border-t border-slate-200/60 dark:border-slate-800/80"
                  >
                    {passwordEntropy.warnings.map((warn) => (
                      <p
                        key={warn}
                        className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{warn}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {savingPassword ? '更新中…' : '更新登录密码'}
                </button>
              </div>
            </form>
          </AdminCard>
        </div>
      </div>
    </div>
  );
};

export default AdminProfile;
