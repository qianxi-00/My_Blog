/**
 * 用户与权限管理页
 * 两个页签：「全站用户」（统计 + 多维筛选 + Portal 详情抽屉）/「管理员与权限」（仅超管）
 */
import React, { useEffect, useState } from 'react';
import { Shield, Users } from 'lucide-react';
import { AdminAccountsPanel, AdminUserPanel } from '../components/UserAdminPanels';
import { AdminPageHeader, AdminTabs } from '../components/admin/AdminPrimitives';

type AccountsTab = 'users' | 'admins';

const AdminAccounts: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AccountsTab>('users');

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '用户与权限 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="SYSTEM / ACCOUNTS"
        title="用户与权限"
        subtitle="普通用户、管理员与超级管理员三级权限治理；点击任意用户行可在右侧抽屉查看文章、论坛帖、提示词与评论活动。"
      />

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
