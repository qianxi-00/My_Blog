/**
 * Prompt 相关 API
 */
import api, { PaginatedResponse } from './config';

export type PromptCategory =
  | 'Dev'
  | 'Writing'
  | 'Business'
  | 'Academic'
  | 'Thinking'
  | 'Growth'
  | 'Other';

export type PromptStatus = 'pending' | 'approved' | 'rejected';
export type PromptAdminStatusFilter = 'all' | PromptStatus;
export type PromptAdminSort = 'latest' | 'popular' | 'likes';
export type PromptSource = 'coze' | 'admin' | 'user' | 'import' | string;

export interface PromptAuthor {
  id: number;
  username: string;
  display_name?: string;
}

export interface Prompt {
  id: number;
  title: string;
  description?: string;
  content: string;
  category: PromptCategory;
  author?: PromptAuthor;
  submitted_by?: string;
  source?: PromptSource;
  status: PromptStatus;
  use_count: number;
  usage_count?: number;
  like_count: number;
  created_at: string;
  updated_at: string;
}

export interface PromptCreate {
  title: string;
  description?: string;
  content: string;
  category: PromptCategory;
}

export interface PromptUpdatePayload extends Partial<PromptCreate> {
  use_count?: number;
  like_count?: number;
  status?: PromptStatus;
}

export interface PromptUserSubmit {
  title: string;
  description?: string;
  content: string;
  category: PromptCategory;
  submitted_by?: string;
}

export interface PromptAdminStats {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  coze_synced: number;
  total_usage: number;
  total_likes: number;
  categories: Array<{ name: string; count: number }>;
}

export type PromptBatchAction = 'approve' | 'reject' | 'delete';

export interface PromptBatchResult {
  action: PromptBatchAction | string;
  affected: number;
  affected_ids: number[];
  not_found_ids: number[];
  message: string;
}

// 获取已审核的 Prompt 列表（前台）
export const getPrompts = async (params?: {
  page?: number;
  page_size?: number;
  category?: PromptCategory;
  search?: string;
}): Promise<PaginatedResponse<Prompt>> => {
  const response = await api.get('/prompts', { params });
  return response.data;
};

// 获取待审核的 Prompt（兼容旧调用）
export const getPendingPrompts = async (params?: {
  page?: number;
  page_size?: number;
}): Promise<PaginatedResponse<Prompt>> => {
  const response = await api.get('/prompts/pending', { params });
  return response.data;
};

export type PromptAdminSourceFilter = 'all' | 'coze' | 'admin' | 'user' | 'import';

// 管理员无缓存列表（全状态、来源、搜索、分类、排序）
export const getAdminPrompts = async (params?: {
  status?: PromptAdminStatusFilter;
  source?: PromptAdminSourceFilter;
  category?: string;
  search?: string;
  sort?: PromptAdminSort;
  page?: number;
  page_size?: number;
}): Promise<PaginatedResponse<Prompt>> => {
  const response = await api.get<PaginatedResponse<Prompt>>('/prompts/admin/list', { params });
  return response.data;
};

// 管理员聚合统计（无缓存）
export const getPromptAdminStats = async (): Promise<PromptAdminStats> => {
  const response = await api.get<PromptAdminStats>('/prompts/admin/stats');
  return response.data;
};

// 管理员批量审核/删除
export const batchPrompts = async (
  ids: number[],
  action: PromptBatchAction,
): Promise<PromptBatchResult> => {
  const response = await api.post<PromptBatchResult>('/prompts/admin/batch', { ids, action });
  return response.data;
};

// 获取单个 Prompt
export const getPrompt = async (id: number): Promise<Prompt> => {
  const response = await api.get(`/prompts/${id}`);
  return response.data;
};

// 创建 Prompt（管理员）
export const createPrompt = async (data: PromptCreate): Promise<Prompt> => {
  const response = await api.post('/prompts', data);
  return response.data;
};

// 用户提交 Prompt
export const submitPrompt = async (data: PromptUserSubmit): Promise<Prompt> => {
  const response = await api.post('/prompts/submit', data);
  return response.data;
};

// 更新 Prompt
export const updatePrompt = async (id: number, data: PromptUpdatePayload): Promise<Prompt> => {
  const response = await api.put(`/prompts/${id}`, data);
  return response.data;
};

// 删除 Prompt
export const deletePrompt = async (id: number): Promise<void> => {
  await api.delete(`/prompts/${id}`);
};

// 审核通过
export const approvePrompt = async (id: number): Promise<Prompt> => {
  const response = await api.put(`/prompts/${id}/approve`);
  return response.data;
};

// 拒绝 Prompt
export const rejectPrompt = async (id: number): Promise<Prompt> => {
  const response = await api.put(`/prompts/${id}/reject`);
  return response.data;
};

// 记录使用
export const recordPromptUsage = async (id: number): Promise<void> => {
  await api.post(`/prompts/${id}/use`);
};

// 点赞 Prompt
export const likePrompt = async (id: number): Promise<{ like_count: number }> => {
  const response = await api.post(`/prompts/${id}/like`);
  return response.data;
};

// 取消点赞 Prompt
export const unlikePrompt = async (id: number): Promise<{ like_count: number }> => {
  const response = await api.post(`/prompts/${id}/unlike`);
  return response.data;
};
