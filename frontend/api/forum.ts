/**
 * 论坛相关 API（技术社区全量接口）
 */
import api, { PaginatedResponse } from './config';
import { invalidateCache, swrFetch } from '../utils/swrCache';

export type ForumSortMode = 'latest_activity' | 'latest' | 'hottest' | 'most_replies';
export type ForumSolvedFilter = 'all' | 'solved' | 'unsolved';

export interface ForumCategory {
  id: number;
  name: string;
  slug?: string | null;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  is_default?: boolean;
  sort_order?: number;
  is_active?: boolean;
  thread_count?: number;
}

export interface ForumThreadListItem {
  id: number;
  category_id: number;
  category_name?: string | null;
  category_slug?: string | null;

  title: string;

  reply_count: number;
  view_count: number;
  like_count: number;
  viewer_liked?: boolean;

  is_pinned?: boolean;
  is_locked?: boolean;
  is_featured?: boolean;
  is_solved?: boolean;
  is_hidden?: boolean;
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

export interface ForumThreadDetail {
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
  is_featured?: boolean;
  is_solved?: boolean;
  is_hidden?: boolean;
  accepted_post_id?: number | null;
  is_reported?: boolean;
  report_count?: number;

  last_post_at?: string | null;

  user_id?: number | null;
  username?: string | null;
  author_nickname: string;
  author_display_name?: string | null;
  author_avatar?: string | null;
  author_role?: string | null;

  edited_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface ForumPost {
  id: number;
  thread_id: number;
  parent_id?: number | null;
  floor: number;

  user_id?: number | null;
  username?: string | null;
  nickname: string;
  author_display_name?: string | null;
  author_avatar?: string | null;
  author_role?: string | null;

  content: string;

  is_admin_post: boolean;
  admin_display_name?: string | null;
  like_count: number;
  viewer_liked?: boolean;
  is_hidden?: boolean;
  is_reported?: boolean;
  report_count?: number;

  edited_at?: string | null;
  created_at: string;
}

export interface ForumCreateThreadBody {
  category_id: number;
  title: string;
  content: string;
  nickname?: string;
  email?: string;
  honeypot?: string;
}

export interface ForumReplyThreadBody {
  content: string;
  nickname?: string;
  email?: string;
  parent_id?: number;
  honeypot?: string;
}

export interface ForumUpdateThreadBody {
  title?: string;
  category_id?: number;
  content?: string;
}

export interface ForumAdminUpdateThreadBody extends ForumUpdateThreadBody {
  is_pinned?: boolean;
  is_locked?: boolean;
  is_featured?: boolean;
  is_hidden?: boolean;
}

export interface ForumReportBody {
  reason: string;
  description?: string;
}

export const getForumCategories = async (): Promise<ForumCategory[]> => {
  return swrFetch<ForumCategory[]>(
    'forum:categories',
    async () => {
      const res = await api.get<ForumCategory[]>('/forum/categories');
      return res.data;
    },
    3 * 60 * 1000,
  );
};

export const getForumThreads = async (params?: {
  page?: number;
  page_size?: number;
  category_id?: number;
  q?: string;
  sort?: ForumSortMode;
  solved?: ForumSolvedFilter;
  featured?: boolean;
}): Promise<PaginatedResponse<ForumThreadListItem>> => {
  if (!(params?.q && params.q.trim())) {
    const key = `forum:threads:${params?.page || 1}:${params?.page_size || 20}:${params?.category_id || ''}:${params?.sort || ''}:${params?.solved || ''}:${params?.featured ? '1' : '0'}`;
    return swrFetch<PaginatedResponse<ForumThreadListItem>>(
      key,
      async () => {
        const res = await api.get<PaginatedResponse<ForumThreadListItem>>('/forum/threads', { params });
        return res.data;
      },
      60 * 1000,
    );
  }
  const res = await api.get<PaginatedResponse<ForumThreadListItem>>('/forum/threads', { params });
  return res.data;
};

export const createForumThread = async (body: ForumCreateThreadBody): Promise<ForumThreadDetail> => {
  const res = await api.post<ForumThreadDetail>('/forum/threads', body);
  invalidateCache('forum:');
  return res.data;
};

export const getForumThread = async (threadId: number): Promise<ForumThreadDetail> => {
  const res = await api.get<ForumThreadDetail>(`/forum/threads/${threadId}`);
  return res.data;
};

export const getForumThreadPosts = async (
  threadId: number,
  params?: { page?: number; page_size?: number }
): Promise<PaginatedResponse<ForumPost>> => {
  const res = await api.get<PaginatedResponse<ForumPost>>(`/forum/threads/${threadId}/posts`, { params });
  return res.data;
};

export const replyForumThread = async (threadId: number, body: ForumReplyThreadBody): Promise<ForumPost> => {
  const res = await api.post<ForumPost>(`/forum/threads/${threadId}/posts`, body);
  invalidateCache('forum:threads:');
  return res.data;
};

export const toggleThreadLike = async (threadId: number): Promise<{ liked: boolean; like_count: number }> => {
  const res = await api.post<{ liked: boolean; like_count: number }>(`/forum/threads/${threadId}/like`);
  invalidateCache('forum:threads:');
  return res.data;
};

export const togglePostLike = async (postId: number): Promise<{ liked: boolean; like_count: number }> => {
  const res = await api.post<{ liked: boolean; like_count: number }>(`/forum/posts/${postId}/like`);
  return res.data;
};

export const acceptBestAnswer = async (
  threadId: number,
  postId: number | null
): Promise<{ thread_id: number; is_solved: boolean; accepted_post_id: number | null }> => {
  const res = await api.post<{ thread_id: number; is_solved: boolean; accepted_post_id: number | null }>(
    `/forum/threads/${threadId}/accept-post`,
    { post_id: postId }
  );
  invalidateCache('forum:threads:');
  return res.data;
};

export const reportThread = async (threadId: number, body: ForumReportBody): Promise<{ message: string }> => {
  const res = await api.post<{ message: string }>(`/forum/threads/${threadId}/report`, body);
  return res.data;
};

export const reportPost = async (postId: number, body: ForumReportBody): Promise<{ message: string }> => {
  const res = await api.post<{ message: string }>(`/forum/posts/${postId}/report`, body);
  return res.data;
};

export const updateForumThread = async (
  threadId: number,
  body: ForumUpdateThreadBody
): Promise<ForumThreadDetail> => {
  const res = await api.put<ForumThreadDetail>(`/forum/threads/${threadId}`, body);
  invalidateCache('forum:');
  return res.data;
};

export const deleteForumThread = async (threadId: number): Promise<{ message: string }> => {
  const res = await api.delete<{ message: string }>(`/forum/threads/${threadId}`);
  invalidateCache('forum:');
  return res.data;
};

export const updateForumPost = async (postId: number, content: string): Promise<ForumPost> => {
  const res = await api.put<ForumPost>(`/forum/posts/${postId}`, { content });
  return res.data;
};

export const deleteForumPost = async (postId: number): Promise<{ message: string }> => {
  const res = await api.delete<{ message: string }>(`/forum/posts/${postId}`);
  invalidateCache('forum:threads:');
  return res.data;
};

export const adminUpdateForumThread = async (
  threadId: number,
  body: ForumAdminUpdateThreadBody
): Promise<ForumThreadDetail> => {
  const res = await api.put<ForumThreadDetail>(`/forum/threads/${threadId}`, body);
  invalidateCache('forum:');
  return res.data;
};

export const adminHideForumThread = async (
  threadId: number,
  isHidden: boolean
): Promise<{ message: string; is_hidden: boolean }> => {
  const res = await api.put<{ message: string; is_hidden: boolean }>(`/forum/threads/${threadId}/hide`, {
    is_hidden: isHidden,
  });
  invalidateCache('forum:');
  return res.data;
};

export const adminHideForumPost = async (
  postId: number,
  isHidden: boolean
): Promise<{ message: string; is_hidden: boolean }> => {
  const res = await api.put<{ message: string; is_hidden: boolean }>(`/forum/posts/${postId}/hide`, {
    is_hidden: isHidden,
  });
  return res.data;
};
