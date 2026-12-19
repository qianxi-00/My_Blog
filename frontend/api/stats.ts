/**
 * 统计和站点配置相关 API
 */
import api, { API_BASE_URL } from './config';
import type { ArticleListItem, Tag } from './articles';
import type { HotTopicListItem } from './hotspots';
import { fetchStaticJson, swrFetch } from '../utils/swrCache';

export interface StatsOverview {
    today_views: number;
    today_visitors: number;
    total_articles: number;
    total_comments: number;
    pending_comments: number;
    today_ai_calls: number;
    total_ai_calls: number;
}

export interface DailyStat {
    date: string;
    total_views: number;
    unique_visitors: number;
    article_views: number;
    new_comments: number;
    ai_api_calls: number;
}

export interface PopularArticle {
    id: number;
    title: string;
    view_count: number;
}

export interface SiteSetting {
    id: number;
    key: string;
    value?: string;
    type: string;
    description?: string;
}

export interface ContactInfo {
    email?: string;
    github?: string;
    bilibili?: string;
    qq?: string;
    wechat?: string;
    douyin?: string;
    twitter?: string;
}

export interface PublicSettings {
    site_title?: string;
    site_description?: string;
    admin_avatar?: string;
    admin_bio?: string;
    contact: ContactInfo;
}

export interface HomeAssetCounts {
    articles: number;
    hotspots: number;
    curriculum_lessons: number;
    prompts: number;
}

export interface HomeBootstrapData {
    settings: PublicSettings;
    articles: ArticleListItem[];
    hotspots: HotTopicListItem[];
    tags: Tag[];
    counts?: Partial<HomeAssetCounts> & {
        articles_count?: number;
        hotspots_count?: number;
        prompts_count?: number;
    };
}

export interface PublicOverviewStats {
    articles_count: number;
    hotspots_count: number;
    prompts_count: number;
    threads_count: number;
}

export interface ArchivesHeatmapDay {
    date: string;
    count: number;
    articles: number;
    hotspots: number;
}

export interface ArchivesYearBucket {
    year: number;
    total: number;
    articles: number;
    hotspots: number;
}

export interface ArchivesDomainCounts {
    articles: number;
    hotspots: number;
    curriculum_lessons: number;
    prompts: number;
    forum_threads: number;
    ai_daily_days: number;
    total: number;
}

export interface ArchivesOverviewResponse {
    counts: ArchivesDomainCounts;
    heatmap: ArchivesHeatmapDay[];
    years: ArchivesYearBucket[];
    streak_days: number;
    active_days_365: number;
}

export interface RandomPickResponse {
    type: 'article' | 'hotspot';
    id: number;
    slug?: string | null;
    title: string;
    url?: string | null;
    category?: string | null;
    summary?: string | null;
    published_at?: string | null;
}

/**
 * 首页与 PublicLayout 共享的 1-RTT 启动聚合数据：
 * 优先读静态物化 /data/home-bootstrap.json（CF 边缘命中），失败自动降级到 GET /api/v1/stats/home-bootstrap。
 */
export const getHomeBootstrap = async (): Promise<HomeBootstrapData> => {
    return swrFetch<HomeBootstrapData>(
        'site:home-bootstrap',
        async () => {
            const staticData = await fetchStaticJson<HomeBootstrapData>('/data/home-bootstrap.json');
            if (staticData && staticData.settings && Array.isArray(staticData.articles)) {
                return staticData;
            }
            const response = await api.get('/stats/home-bootstrap');
            return response.data as HomeBootstrapData;
        },
        3 * 60 * 1000,
    );
};

/**
 * 零阻塞浏览量上报：走 navigator.sendBeacon('/api/v1/stats/beacon')，
 * 让 GET /articles/{id} 和 GET /hotspots/{id} 保持 100% 纯只读可缓存。
 */
export const sendViewBeacon = (targetType: 'article' | 'hotspot' | 'page', targetId = 1): void => {
    if (!Number.isFinite(targetId) || targetId <= 0) return;
    const url = `${API_BASE_URL}/api/v1/stats/beacon`;
    const payload = JSON.stringify({ target_type: targetType, target_id: targetId });

    try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            const blob = new Blob([payload], { type: 'application/json' });
            if (navigator.sendBeacon(url, blob)) {
                return;
            }
        }
    } catch {
        // fallback to keepalive fetch
    }

    try {
        void fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
        }).catch(() => {});
    } catch {
        // ignore network errors for analytics beacon
    }
};

// 记录页面访问
export const recordPageView = async (data: {
    page_path: string;
    article_id?: number;
    referer?: string;
}): Promise<void> => {
    await api.post('/stats/page-view', data);
};

// 获取统计概览（管理员）
export const getStatsOverview = async (): Promise<StatsOverview> => {
    const response = await api.get('/stats/overview');
    return response.data;
};

// 获取每日统计（管理员）
export const getDailyStats = async (days?: number): Promise<DailyStat[]> => {
    const response = await api.get('/stats/daily', { params: { days } });
    return response.data;
};

// 获取热门文章（管理员）
export const getPopularArticles = async (limit?: number): Promise<PopularArticle[]> => {
    const response = await api.get('/stats/popular-articles', { params: { limit } });
    return response.data;
};

// 获取公开站点设置
export const getPublicSettings = async (): Promise<PublicSettings> => {
    return swrFetch<PublicSettings>(
        'settings:public',
        async () => {
            const response = await api.get('/settings/public');
            return response.data;
        },
        5 * 60 * 1000,
    );
};

// 获取所有设置（管理员）
export const getAllSettings = async (): Promise<SiteSetting[]> => {
    const response = await api.get('/settings');
    return response.data;
};

// 更新单个设置
export const updateSetting = async (key: string, value: string): Promise<SiteSetting> => {
    const response = await api.put(`/settings/${key}`, { value });
    return response.data;
};

// 批量更新设置
export const batchUpdateSettings = async (settings: Record<string, string>): Promise<SiteSetting[]> => {
    const response = await api.put('/settings/batch', { settings });
    return response.data;
};

export const getPublicOverviewStats = async (): Promise<PublicOverviewStats> => {
    return swrFetch<PublicOverviewStats>(
        'stats:public-overview',
        async () => {
            const response = await api.get<PublicOverviewStats>('/stats/public-overview');
            return response.data;
        },
        2 * 60 * 1000,
    );
};

/**
 * 知识档案馆聚合概览：6 大知识域计数 + 365 天创作活跃热力图 + 年度分桶 + 连续活跃天数。
 */
export const getArchivesOverview = async (): Promise<ArchivesOverviewResponse> => {
    return swrFetch<ArchivesOverviewResponse>(
        'stats:archives-overview',
        async () => {
            const response = await api.get<ArchivesOverviewResponse>('/stats/archives-overview');
            return response.data;
        },
        2 * 60 * 1000,
    );
};

/**
 * 手气不错 · 随机漫游：随机抽取一篇已发布文章或高质热点（无客户端缓存，确保每次点击新鲜）。
 */
export const getRandomPick = async (): Promise<RandomPickResponse> => {
    const response = await api.get<RandomPickResponse>('/stats/random-pick', {
        params: { _t: Date.now() },
    });
    return response.data;
};
