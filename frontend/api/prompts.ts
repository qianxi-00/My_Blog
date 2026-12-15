/**
 * Prompt 相关 API
 */
import api, { PaginatedResponse } from './config';
import { invalidateCache, swrFetch } from '../utils/swrCache';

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

export type PromptPublicSort = 'popular' | 'latest' | 'likes';

export interface PromptPublicStats {
  total: number;
  total_uses: number;
  total_likes: number;
  categories: Array<{ name: string; count: number }>;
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

// 获取已审核的 Prompt 列表（前台，无搜索词时走 2 分钟 SWR 缓存）
export const getPrompts = async (params?: {
  page?: number;
  page_size?: number;
  category?: PromptCategory;
  search?: string;
  sort?: PromptPublicSort;
}): Promise<PaginatedResponse<Prompt>> => {
  if (!(params?.search && params.search.trim())) {
    const key = `prompts:list:${params?.page || 1}:${params?.page_size || 20}:${params?.category || ''}:${params?.sort || 'popular'}`;
    return swrFetch<PaginatedResponse<Prompt>>(
      key,
      async () => {
        const response = await api.get('/prompts', { params });
        return response.data;
      },
      2 * 60 * 1000,
    );
  }
  const response = await api.get('/prompts', { params });
  return response.data;
};

// 获取前台全库已审核 Prompt 聚合统计（120s SWR 缓存，带安全回退）
export const getPromptPublicStats = async (): Promise<PromptPublicStats> => {
  return swrFetch<PromptPublicStats>(
    'prompts:public-stats',
    async () => {
      try {
        const response = await api.get<PromptPublicStats>('/prompts/public-stats');
        const data = response.data;
        return {
          total: Number(data?.total ?? 0),
          total_uses: Number(data?.total_uses ?? 0),
          total_likes: Number(data?.total_likes ?? 0),
          categories: Array.isArray(data?.categories) ? data.categories : [],
        };
      } catch {
        return {
          total: 0,
          total_uses: 0,
          total_likes: 0,
          categories: [],
        };
      }
    },
    2 * 60 * 1000,
  );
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
  invalidateCache('prompts:');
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
  invalidateCache('prompts:');
  return response.data;
};

// 用户提交 Prompt
export const submitPrompt = async (data: PromptUserSubmit): Promise<Prompt> => {
  const response = await api.post('/prompts/submit', data);
  invalidateCache('prompts:');
  return response.data;
};

// 更新 Prompt
export const updatePrompt = async (id: number, data: PromptUpdatePayload): Promise<Prompt> => {
  const response = await api.put(`/prompts/${id}`, data);
  invalidateCache('prompts:');
  return response.data;
};

// 删除 Prompt
export const deletePrompt = async (id: number): Promise<void> => {
  await api.delete(`/prompts/${id}`);
  invalidateCache('prompts:');
};

// 审核通过
export const approvePrompt = async (id: number): Promise<Prompt> => {
  const response = await api.put(`/prompts/${id}/approve`);
  invalidateCache('prompts:');
  return response.data;
};

// 拒绝 Prompt
export const rejectPrompt = async (id: number): Promise<Prompt> => {
  const response = await api.put(`/prompts/${id}/reject`);
  invalidateCache('prompts:');
  return response.data;
};

// 记录使用
export const recordPromptUsage = async (id: number): Promise<void> => {
  await api.post(`/prompts/${id}/use`);
  invalidateCache('prompts:public-stats');
};

// 点赞 Prompt
export const likePrompt = async (id: number): Promise<{ like_count: number }> => {
  const response = await api.post(`/prompts/${id}/like`);
  invalidateCache('prompts:public-stats');
  return response.data;
};

// 取消点赞 Prompt
export const unlikePrompt = async (id: number): Promise<{ like_count: number }> => {
  const response = await api.post(`/prompts/${id}/unlike`);
  invalidateCache('prompts:public-stats');
  return response.data;
};
