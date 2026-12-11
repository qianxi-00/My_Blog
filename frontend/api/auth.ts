/**
 * 认证相关 API
 */
import api from './config';

export interface LoginRequest {
    username: string;
    password: string;
}

export interface EmailLoginCodeVerifyRequest {
    email: string;
    code: string;
}

export interface LoginResponse {
    access_token: string;
    token_type: string;
    expires_in?: number;
    /** 登录响应附带当前用户对象（后端 AdminLoginResponse.admin，字段与 AdminInfo 一致，role 放宽） */
    admin?: LoginUserInfo;
    is_new_user?: boolean;
    has_password?: boolean;
    username_customized?: boolean;
}

/** 登录/注册响应里的用户对象：管理员与注册用户共用 */
export interface LoginUserInfo extends Omit<AdminInfo, 'role' | 'is_active'> {
    role: 'super_admin' | 'admin' | 'user';
    is_active?: boolean;
}

export interface AdminInfo {
    id: number;
    username: string;
    email?: string;
    display_name?: string;
    avatar_url?: string;
    bio?: string;
    role: 'super_admin' | 'admin';
    is_active: boolean;
    email_verified?: boolean;
    has_password?: boolean;
    username_customized?: boolean;
    created_at: string;
    updated_at?: string;
    qq?: string;
    wechat?: string;
    github?: string;
    bilibili?: string;
    website?: string;
}

// 账号/邮箱 + 密码登录
export const login = async (data: LoginRequest): Promise<LoginResponse> => {
    const response = await api.post<LoginResponse>('/auth/login', data);
    return response.data;
};

// 发送邮箱免密登录验证码
export const sendLoginCode = async (email: string): Promise<{ message: string; expires_in: number }> => {
    const response = await api.post<{ message: string; expires_in: number }>('/auth/login/code', { email });
    return response.data;
};

// 邮箱验证码免密登录 / 自动建号
export const verifyLoginCode = async (data: EmailLoginCodeVerifyRequest): Promise<LoginResponse> => {
    const response = await api.post<LoginResponse>('/auth/login/code/verify', data);
    return response.data;
};

// 登出
export const logout = async (): Promise<void> => {
    await api.post('/auth/logout');
    localStorage.removeItem('access_token');
    localStorage.removeItem('admin');
};

// 获取当前用户信息
export const getCurrentAdmin = async (): Promise<AdminInfo> => {
    const response = await api.get<AdminInfo>('/auth/me');
    return response.data;
};

// 更新个人资料
export const updateProfile = async (data: Partial<AdminInfo>): Promise<AdminInfo> => {
    const response = await api.put<AdminInfo>('/auth/me', data);
    return response.data;
};

// 修改密码
export const updatePassword = async (data: any): Promise<any> => {
    const response = await api.put('/auth/password', data);
    return response.data;
};

// 保存登录状态
export const saveLoginState = (token: string, admin: AdminInfo) => {
    localStorage.setItem('access_token', token);
    localStorage.setItem('admin', JSON.stringify(admin));
};

// 获取本地存储的管理员信息
export const getStoredAdmin = (): AdminInfo | null => {
    const adminStr = localStorage.getItem('admin');
    if (adminStr) {
        try {
            return JSON.parse(adminStr);
        } catch {
            return null;
        }
    }
    return null;
};

// 检查是否已登录
export const isLoggedIn = (): boolean => {
    return !!localStorage.getItem('access_token');
};

// ===== 邮箱验证码注册与重置密码 =====

// 发送注册验证码（可选带 username 做唯一性预检）
export const sendRegisterCode = async (
    email: string,
    username?: string,
): Promise<{ message: string; expires_in: number }> => {
    const payload: { email: string; username?: string } = { email };
    if (username && username.trim()) {
        payload.username = username.trim();
    }
    const response = await api.post('/auth/register/code', payload);
    return response.data;
};

// 发起自助重置密码（发送验证码；邮箱不存在也返回成功，防枚举）
export const sendResetCode = async (email: string): Promise<{ message: string }> => {
    const response = await api.post('/auth/password/reset/code', { email });
    return response.data;
};

// 自助重置密码（第二步）
export const resetPassword = async (data: {
    email: string;
    code: string;
    new_password: string;
}): Promise<{ message: string }> => {
    const response = await api.post('/auth/password/reset', data);
    return response.data;
};
