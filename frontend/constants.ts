// 表格密度令牌（后台管理表格统一引用，配合 tbody 行斑马纹使用）
export const TH =
  'px-3 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap';
export const TD = 'px-3 py-2.5 align-top';

export type SidebarBadgeKey = 'comments' | 'articles' | 'prompts' | 'forum_reports';

export interface SidebarNavItem {
  label: string;
  path: string;
  icon: string;
  badgeKey?: SidebarBadgeKey;
  keywords?: string[];
}

export interface SidebarGroup {
  id: string;
  label: string;
  items: SidebarNavItem[];
}

export const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    id: 'overview',
    label: '概览',
    items: [
      {
        label: '仪表盘',
        path: '/admin',
        icon: 'LayoutDashboard',
        keywords: ['dashboard', 'home', 'stats', '概览', '数据'],
      },
    ],
  },
  {
    id: 'content',
    label: '内容与社区',
    items: [
      {
        label: '文章管理',
        path: '/admin/posts',
        icon: 'FileText',
        badgeKey: 'articles',
        keywords: ['posts', 'articles', 'blog', '文章', '投稿'],
      },
      {
        label: '热点管理',
        path: '/admin/hotspots',
        icon: 'TrendingUp',
        keywords: ['hotspots', 'hot', 'news', '热点', '资讯'],
      },
      {
        label: '评论审核',
        path: '/admin/comments',
        icon: 'MessageCircle',
        badgeKey: 'comments',
        keywords: ['comments', 'review', '评论', '审核'],
      },
      {
        label: '论坛治理',
        path: '/admin/forum',
        icon: 'MessagesSquare',
        badgeKey: 'forum_reports',
        keywords: ['forum', 'reports', 'threads', 'categories', '论坛', '举报', '版块'],
      },
      {
        label: 'Prompt 管理',
        path: '/admin/prompts',
        icon: 'Bot',
        badgeKey: 'prompts',
        keywords: ['prompts', 'ai', '提示词'],
      },
    ],
  },
  {
    id: 'automation',
    label: '自动化与 AI',
    items: [
      {
        label: '高产流水线',
        path: '/admin/pipeline',
        icon: 'Activity',
        keywords: ['pipeline', 'bulk', 'jobs', 'arxiv', '流水线', '任务', '42'],
      },
      {
        label: 'AI 助手',
        path: '/admin/ai-agent',
        icon: 'Sparkles',
        keywords: ['agent', 'assistant', 'chat', 'ai', '助手'],
      },
    ],
  },
  {
    id: 'system',
    label: '系统与运维',
    items: [
      {
        label: '用户与权限',
        path: '/admin/users',
        icon: 'Users',
        keywords: ['users', 'admins', 'roles', '用户', '权限', '管理员'],
      },
      {
        label: '订阅管理',
        path: '/admin/subscribers',
        icon: 'Mail',
        keywords: ['subscribers', 'newsletter', '订阅', '邮件'],
      },
      {
        label: '站点设置',
        path: '/admin/settings',
        icon: 'Settings',
        keywords: ['settings', 'config', '站点', '配置'],
      },
      {
        label: '运维与诊断',
        path: '/admin/ops',
        icon: 'Server',
        keywords: ['ops', 'health', 'smtp', 'cache', 'db', '运维', '诊断', '缓存'],
      },
    ],
  },
];

// 向后兼容的扁平侧栏导出
export const SIDEBAR_ITEMS: SidebarNavItem[] = SIDEBAR_GROUPS.flatMap((group) => group.items);