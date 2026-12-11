import api, { PaginatedResponse } from './config';

export interface NotificationItem {
  id: number;
  actor_id?: number | null;
  actor_name?: string | null;
  actor_avatar?: string | null;
  type: string;
  target_type?: string | null;
  target_id?: number | null;
  title: string;
  snippet?: string | null;
  link?: string | null;
  is_read: boolean;
  created_at: string;
}

export const getNotifications = async (params?: {
  unread_only?: boolean;
  page?: number;
  page_size?: number;
}): Promise<PaginatedResponse<NotificationItem>> => {
  const response = await api.get('/users/me/notifications', {
    params: {
      unread_only: params?.unread_only ?? false,
      page: params?.page ?? 1,
      page_size: params?.page_size ?? 20,
    },
  });
  return response.data;
};

export const getUnreadNotificationCount = async (): Promise<{ unread_count: number }> => {
  const response = await api.get('/users/me/notifications/unread-count');
  return response.data;
};

export const markAllNotificationsRead = async (): Promise<{ message: string }> => {
  const response = await api.put('/users/me/notifications/read-all');
  return response.data;
};

export const markNotificationRead = async (
  id: number,
): Promise<{ message: string; id: number }> => {
  const response = await api.put(`/users/me/notifications/${id}/read`);
  return response.data;
};
