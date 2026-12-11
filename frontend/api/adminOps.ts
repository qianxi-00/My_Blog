/**
 * 管理端运维监控、高产流水线、SMTP 诊断与论坛治理 API
 */
import axios from 'axios';
import api, { PaginatedResponse } from './config';

// ====================================
// 1. Admin Ops & Pipeline Monitor
// ====================================

export interface PendingSummary {
  pending_comments: number;
  pending_articles: number;
  pending_prompts: number;
  pending_forum_reports: number;
  total_pending: number;
}

export interface PipelineTodayCounts {
  pending: number;
  running: number;
  done: number;
  failed: number;
  total: number;
}

export interface PipelineAllJobCounts {
  pending: number;
  running: number;
  done: number;
  failed: number;
}

export interface PipelineBankCounts {
  pending: number;
  used: number;
  skipped: number;
  total: number;
}

export interface PipelineDailyStat {
  date: string;
  done: number;
  failed: number;
}

export interface PipelineJobItem {
  id: number;
  topic_id: number;
  title: string;
  status: 'pending' | 'running' | 'done' | 'failed' | string;
  scheduled_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  error?: string | null;
  hot_topic_id?: number | null;
  hotspot_id?: number | null;
  attempts?: number;
  worker?: string | null;
}

export interface PipelineOverview {
  today_cst: string;
  daily_quota: number;
  today_counts: PipelineTodayCounts;
  all_job_counts: PipelineAllJobCounts;
  bank_counts: PipelineBankCounts;
  daily_7d: PipelineDailyStat[];
  recent_jobs: PipelineJobItem[];
}

export interface EmailStatusResponse {
  configured: boolean;
  host: string;
  port: number;
  from_email: string;
  from_name: string;
  mode: string;
  user_masked: string;
}

export interface SystemHealthResponse {
  db_size_bytes: number;
  db_journal_mode: string;
  prerendered_articles: number;
  total_published_articles: number;
  prerendered_hotspots: number;
  total_published_hotspots: number;
  cache_backend: string;
  smtp?: EmailStatusResponse;
}

export interface CacheRefreshResponse {
  message: string;
  refreshed_at: string;
}

export interface PublicOverviewCounts {
  articles_count: number;
  hotspots_count: number;
  prompts_count: number;
  threads_count: number;
}

export const getAdminPendingSummary = async (): Promise<PendingSummary> => {
  const res = await api.get('/admin/ops/pending-summary');
  return res.data;
};

export const getPipelineOverview = async (): Promise<PipelineOverview> => {
  const res = await api.get('/admin/ops/pipeline-overview');
  return res.data;
};

export const requeuePipelineJob = async (
  jobId: number
): Promise<PipelineJobItem & { message?: string }> => {
  const res = await api.post(`/admin/ops/pipeline-jobs/${jobId}/requeue`);
  return res.data;
};

export const getSystemHealth = async (): Promise<SystemHealthResponse> => {
  const res = await api.get('/admin/ops/system-health');
  return res.data;
};

export const refreshSiteCache = async (): Promise<CacheRefreshResponse> => {
  const res = await api.post('/admin/ops/cache/refresh');
  return res.data;
};

export const getPublicOverviewCounts = async (): Promise<PublicOverviewCounts> => {
  const res = await api.get('/stats/public-overview');
  return res.data;
};

// ====================================
// 2. SMTP Email Diagnostics
// ====================================

export const getEmailStatus = async (): Promise<EmailStatusResponse> => {
  const res = await api.get('/settings/email/status');
  return res.data;
};

export const sendTestEmail = async (to_email: string): Promise<{ message: string }> => {
  const res = await api.post('/settings/email/test', { to_email });
  return res.data;
};

// ====================================
// 3. Forum Admin Governance
// ====================================

export interface AdminForumCategory {
  id: number;
  name: string;
  slug?: string | null;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  is_default: boolean;
  sort_order: number;
  is_active: boolean;
  thread_count: number;
}

export interface AdminForumCategoryCreate {
  name: string;
  slug?: string | null;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  is_default?: boolean;
  sort_order?: number;
}

export interface AdminForumCategoryUpdate {
  name?: string;
  slug?: string | null;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  is_default?: boolean;
  sort_order?: number;
  is_active?: boolean;
}

export interface AdminForumThreadItem {
  id: number;
  category_id: number;
  category_name?: string | null;
  category_slug?: string | null;
  title: string;
  reply_count: number;
  view_count: number;
  like_count: number;
  viewer_liked?: boolean;
  is_pinned: boolean;
  is_locked: boolean;
  is_featured: boolean;
  is_solved: boolean;
  is_hidden: boolean;
  accepted_post_id?: number | null;
  last_post_at?: string | null;
  user_id?: number | null;
  username?: string | null;
  author_nickname: string;
  author_display_name?: string | null;
  author_avatar?: string | null;
  author_role?: string | null;
  edited_at?: string | null;
  created_at: string;
}

export interface AdminForumThreadUpdatePayload {
  title?: string;
  category_id?: number;
  content?: string;
  is_pinned?: boolean;
  is_locked?: boolean;
  is_featured?: boolean;
  is_hidden?: boolean;
}

export interface ForumReportItem {
  id: number;
  target_type: 'thread' | 'post' | string;
  target_id: number;
  user_id?: number | null;
  reason: string;
  description?: string | null;
  status: string;
  created_at: string;
}

export interface ForumReportedTarget {
  target_type: 'thread' | 'post';
  target_id: number;
  thread_id: number;
  thread_title: string;
  floor?: number | null;
  author_name: string;
  content_preview: string;
  is_hidden: boolean;
  report_count: number;
  reports: ForumReportItem[];
}

export const getAdminForumThreads = async (params?: {
  page?: number;
  page_size?: number;
  category_id?: number;
  q?: string;
  is_hidden?: boolean;
  is_reported?: boolean;
}): Promise<PaginatedResponse<AdminForumThreadItem>> => {
  const res = await api.get('/forum/admin/threads', { params });
  return res.data;
};

export const getForumReports = async (): Promise<ForumReportedTarget[]> => {
  const res = await api.get('/forum/reports');
  return res.data;
};

export const dismissForumReport = async (
  targetType: 'thread' | 'post' | string,
  targetId: number
): Promise<{ message: string }> => {
  const res = await api.put(`/forum/reports/${targetType}/${targetId}/dismiss`);
  return res.data;
};

export const confirmForumReport = async (
  targetType: 'thread' | 'post' | string,
  targetId: number,
  action: 'hide' | 'delete'
): Promise<{ message: string }> => {
  const res = await api.put(`/forum/reports/${targetType}/${targetId}/confirm`, { action });
  return res.data;
};

export const adminUpdateForumThread = async (
  threadId: number,
  payload: AdminForumThreadUpdatePayload
): Promise<AdminForumThreadItem> => {
  const res = await api.put(`/forum/threads/${threadId}`, payload);
  return res.data;
};

export const adminDeleteForumThread = async (
  threadId: number
): Promise<{ message: string }> => {
  const res = await api.delete(`/forum/threads/${threadId}`);
  return res.data;
};

export const adminHideForumThread = async (
  threadId: number,
  is_hidden: boolean
): Promise<{ message: string; is_hidden: boolean }> => {
  const res = await api.put(`/forum/threads/${threadId}/hide`, { is_hidden });
  return res.data;
};

export const getAdminForumCategories = async (): Promise<AdminForumCategory[]> => {
  const res = await api.get('/forum/categories', { params: { include_inactive: true } });
  return res.data;
};

export const createForumCategory = async (
  payload: AdminForumCategoryCreate
): Promise<AdminForumCategory> => {
  const res = await api.post('/forum/categories', payload);
  return res.data;
};

export const updateForumCategory = async (
  id: number,
  payload: AdminForumCategoryUpdate
): Promise<AdminForumCategory> => {
  const res = await api.put(`/forum/categories/${id}`, payload);
  return res.data;
};

export const deleteForumCategory = async (id: number): Promise<{ message: string }> => {
  const res = await api.delete(`/forum/categories/${id}`);
  return res.data;
};

// ====================================
// 4. Shared Error Extraction Helper
// ====================================

export const extractApiError = (err: unknown, fallback = '操作失败，请稍后重试'): string => {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0];
      if (first && typeof first.msg === 'string') {
        return first.msg;
      }
    }
    const msg = err.response?.data?.message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
};

/** 触发管理端侧栏待办计数立即刷新 */
export const notifyAdminPendingUpdated = (): void => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('admin:pending-updated'));
  }
};
