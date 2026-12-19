/**
 * 个人中心 Tab 6: 个人资料与学术名片（昵称 / 一次性正式用户名 / 简介 / 公开链接 / 零 PII 隐私保护说明）
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, IdCard, Lock, Save, ShieldCheck } from 'lucide-react';
import { useToast } from '../Toast';
import { UserSession } from '../../contexts/AuthContext';
import { ProfileUpdate, updateCurrentUser, updateMyUsername } from '../../api/users';
import { errorText } from '../../utils/errors';
import { USER_INPUT_CLASS } from './UserShared';

const ProfileTab: React.FC<{
  user: UserSession;
  onAuthError: (e: any) => boolean;
  onSaved: () => Promise<void>;
}> = ({ user, onAuthError, onSaved }) => {
  const { showToast } = useToast();
  const [profileData, setProfileData] = useState<ProfileUpdate>({});
  const [savingProfile, setSavingProfile] = useState(false);
  const [newUsername, setNewUsername] = useState(user.username || '');
  const [savingUsername, setSavingUsername] = useState(false);

  useEffect(() => {
    setProfileData({
      display_name: user.display_name || '',
      bio: user.bio || '',
      github: user.github || '',
      bilibili: user.bilibili || '',
      website: user.website || '',
    });
    setNewUsername(user.username || '');
  }, [user]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData.display_name?.trim()) {
      showToast('显示昵称不能为空', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateCurrentUser({
        display_name: profileData.display_name.trim(),
        bio: profileData.bio ?? '',
        github: profileData.github?.trim() || '',
        bilibili: profileData.bilibili?.trim() || '',
        website: profileData.website?.trim() || '',
      });
      await onSaved();
      showToast('个人资料已保存', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '保存失败'), 'error');
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newUsername.trim();
    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(cleaned)) {
      showToast('用户名仅支持 3–30 位字母、数字、下划线或连字符', 'error');
      return;
    }
    setSavingUsername(true);
    try {
      await updateMyUsername(cleaned);
      await onSaved();
      showToast('正式用户名已设置', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '设置用户名失败'), 'error');
      }
    } finally {
      setSavingUsername(false);
    }
  };

  const canCustomizeUsername = user.username_customized === false;
  const publicProfilePath = `/user/${encodeURIComponent(user.username || '')}`;

  return (
    <div className="space-y-5">
      {/* 公开赛博学术名片快捷跳转卡 */}
      <div
        data-testid="profile-public-card"
        className="rounded-2xl border border-sky-200/80 dark:border-sky-500/25 bg-gradient-to-r from-sky-50/80 via-indigo-50/40 to-white dark:from-sky-950/35 dark:via-slate-950/70 dark:to-slate-900 p-4 sm:p-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-sky-100/90 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 shrink-0">
              <IdCard className="w-5 h-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                公开赛博学术名片
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 break-all">
                预览对外展示的研究者主页：<span className="font-mono text-sky-700 dark:text-sky-300">/user/{user.username}</span>
                （仅展示昵称、简介、公开社交链接与已发布作品）
              </p>
            </div>
          </div>

          <Link
            to={publicProfilePath}
            data-testid="profile-public-card-link"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors shrink-0 w-fit"
          >
            <span>预览我的公开学术名片</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* 零 PII 隐私保护说明 */}
      <div
        data-testid="profile-zero-pii-notice"
        className="rounded-2xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 flex items-start gap-3"
      >
        <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5">
          <ShieldCheck className="w-4 h-4" />
        </span>
        <div className="min-w-0 space-y-1">
          <h3 className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
            零 PII 隐私保护说明
          </h3>
          <p className="text-xs leading-relaxed text-emerald-800/90 dark:text-emerald-300/90">
            你的绑定邮箱、密码状态与登录安全验证字段仅对你本人可见，绝不会出现在公开研究者主页（
            <span className="font-mono">/user/{user.username}</span>
            ）、RSS / JSON Feed 或任何开放协议接口中。
          </p>
        </div>
      </div>

      {/* 用户名设置卡 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">用户名</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-all">
              用于个人公开主页地址 <span className="font-mono">/user/{user.username}</span>
            </p>
          </div>
          {!canCustomizeUsername && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
              <Lock className="w-3 h-3" />
              已锁定
            </span>
          )}
        </div>

        {canCustomizeUsername ? (
          <form onSubmit={handleSaveUsername} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="3–30 位字母、数字、下划线或连字符"
              className={`${USER_INPUT_CLASS} font-mono sm:flex-1`}
              required
            />
            <button
              type="submit"
              disabled={savingUsername}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
            >
              {savingUsername ? '提交中…' : '确认设置（仅一次）'}
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm">
            <span className="font-mono text-slate-700 dark:text-slate-200">@{user.username}</span>
            <span className="text-xs text-slate-400 dark:text-slate-500">
              正式用户名仅支持一次性自定义设置
            </span>
          </div>
        )}
      </div>

      {/* 基本资料表单 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            公开资料与社交链接
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            这些信息将展示在你的公开作者页与社区名片中
          </p>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                显示昵称
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={profileData.display_name || ''}
                onChange={(e) => setProfileData({ ...profileData, display_name: e.target.value })}
                className={USER_INPUT_CLASS}
                placeholder="对外展示的昵称"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                个人主页
              </label>
              <input
                type="url"
                value={profileData.website || ''}
                onChange={(e) => setProfileData({ ...profileData, website: e.target.value })}
                className={USER_INPUT_CLASS}
                placeholder="https://example.com"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                GitHub
              </label>
              <input
                type="text"
                value={profileData.github || ''}
                onChange={(e) => setProfileData({ ...profileData, github: e.target.value })}
                className={USER_INPUT_CLASS}
                placeholder="GitHub 用户名或链接"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Bilibili
              </label>
              <input
                type="text"
                value={profileData.bilibili || ''}
                onChange={(e) => setProfileData({ ...profileData, bilibili: e.target.value })}
                className={USER_INPUT_CLASS}
                placeholder="B站链接或 UID"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              个人简介
            </label>
            <textarea
              rows={4}
              value={profileData.bio || ''}
              onChange={(e) => setProfileData({ ...profileData, bio: e.target.value })}
              className={`${USER_INPUT_CLASS} resize-none`}
              placeholder="介绍一下你的技术栈、研究方向或关注领域…"
            />
          </div>

          <div className="flex flex-wrap justify-end pt-2">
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
      </div>
    </div>
  );
};

export default ProfileTab;
