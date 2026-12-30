import api, { PaginatedResponse } from './config';
import {
  fetchStaticJson,
  getCachedValue,
  invalidateCache,
  prefetch,
  swrFetch,
} from '../utils/swrCache';

export type HotspotStatus = 'draft' | 'published' | 'hidden' | 'scheduled';
export type HotspotSort = 'latest' | 'hottest' | 'lesson';

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export interface AdjacentHotspotItem {
  id: number;
  title: string;
  slug?: string;
}

export interface SeriesLessonItem {
  id: number;
  title: string;
  slug: string;
  lesson_order?: number | null;
  difficulty_level?: string | null;
}

export interface SeriesInfo {
  series_key: string;
  series_title: string;
  total_lessons: number;
  published_count: number;
  current_order?: number | null;
  lessons: SeriesLessonItem[];
  prev_lesson?: SeriesLessonItem | null;
  next_lesson?: SeriesLessonItem | null;
}

export interface RelatedHotspotItem {
  id: number;
  title: string;
  slug: string;
  primary_category?: string | null;
  topic_tag?: string | null;
}

export interface LearningPath {
  series_key: string;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  phase?: string;
  phase_label?: string;
  difficulty_level?: string | null;
  beginner_friendly?: boolean;
  primary_category?: string | null;
  total_lessons: number;
  published_count: number;
  completed: boolean;
  lessons: SeriesLessonItem[];
}

export interface LearningPathOverview {
  phase: string;
  total_tracks: number;
  total_lessons: number;
  published_lessons: number;
  phase1_completed: boolean;
  tracks: LearningPath[];
}

export interface HotTopicSource {
  id: number;
  source_type: string;
  source_name: string;
  source_domain?: string;
  source_url: string;
  original_title?: string;
  published_at?: string;
  content_snippet?: string;
}

export interface HotTopicListItem {
  id: number;
  topic_date: string;
  title: string;
  slug: string;
  summary?: string;
  heat_score: number;
  status: HotspotStatus;
  primary_category?: string;
  /** 十六期：LLM 归一主题标签（归档页按主题分组用） */
  topic_tag?: string | null;
  series_key?: string | null;
  series_title?: string | null;
  lesson_order?: number | null;
  difficulty_level?: string | null;
  review_score?: number | null;
  published_at?: string;
  article_id?: number;
  source_count: number;
  comment_count?: number;
  tags: string[];
  source_type?: string;
  source_types?: string[];
  source_domains?: string[];
  created_at?: string;
}

export interface HotTopicDetail extends HotTopicListItem {
  analysis_md?: string;
  /** 方案 A 发布期预渲染并消毒后的静态 HTML/SVG */
  rendered_html?: string | null;
  /** 预提取目录树 */
  toc?: TocItem[];
  /** 内嵌来源列表（消除重复 /sources 请求） */
  sources?: HotTopicSource[];
  /** 内嵌上一篇（更新的已发布热点）与下一篇（更早的已发布热点） */
  prev?: AdjacentHotspotItem | null;
  next?: AdjacentHotspotItem | null;
  /** 教学专栏上下文与目录 */
  series_info?: SeriesInfo | null;
  /** 站内关联历史好文 */
  related_hotspots?: RelatedHotspotItem[];
  key_points_json?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface HotTopicFacetCount {
  name: string;
  count: number;
}

export interface HotTopicArchiveCount {
  month: string;
  count: number;
}

export interface HotTopicMeta {
  total_published: number;
  featured_ids: number[];
  category_counts: HotTopicFacetCount[];
  tag_counts: HotTopicFacetCount[];
  topic_tag_counts?: HotTopicFacetCount[];
  source_type_counts: HotTopicFacetCount[];
  source_domain_counts: HotTopicFacetCount[];
  archive_month_counts: HotTopicArchiveCount[];
}

export interface HotspotUpsertPayload {
  title?: string;
  summary?: string;
  analysis_md?: string;
  status?: HotspotStatus;
  tags?: string[];
  heat_score?: number;
  primary_category?: string;
  published_at?: string;
}

export interface HotspotSourceCreateInput {
  source_type?: 'rss' | 'api' | 'manual';
  source_name: string;
  source_url: string;
  source_domain?: string;
  original_title?: string;
  published_at?: string;
  content_snippet?: string;
  quality_score?: number;
}

export interface HotspotCreatePayload {
  topic_date: string;
  title: string;
  slug: string;
  summary?: string;
  analysis_md?: string;
  key_points_json?: Record<string, unknown>;
  heat_score?: number;
  primary_category?: string;
  tag_names?: string[];
  sources?: HotspotSourceCreateInput[];
  status?: HotspotStatus;
  published_at?: string;
  auto_publish?: boolean;
  upsert_strategy?: 'error' | 'update';
}

export type HotspotSortBy =
  | 'published_at'
  | 'heat_score'
  | 'review_score'
  | 'created_at'
  | 'lesson_order';
export type HotspotSortOrder = 'asc' | 'desc';

export interface HotspotListParams {
  page?: number;
  page_size?: number;
  status?: HotspotStatus;
  search?: string;
  tag?: string;
  topic_tag?: string;
  series_key?: string;
  series_slug?: string;
  curriculum_only?: boolean;
  published_today?: boolean;
  source?: string;
  source_type?: string;
  source_domain?: string;
  topic_date?: string;
  topic_date_from?: string;
  topic_date_to?: string;
  from?: string;
  to?: string;
  primary_category?: string;
  sort?: HotspotSort;
  sort_by?: HotspotSortBy;
  sort_order?: HotspotSortOrder;
  admin?: boolean;
}

export interface HotspotAdminStats {
  total: number;
  published: number;
  scheduled?: number;
  draft: number;
  hidden: number;
  today_published: number;
  curriculum_count: number;
  avg_review_score?: number | null;
  categories: Array<{ name: string; count: number }>;
  source_domains: Array<{ domain: string; count: number }>;
  series: Array<{ slug: string; title: string; count: number }>;
}

export type HotspotBatchAction = 'publish' | 'hide' | 'draft' | 'delete';

export interface HotspotBatchResult {
  action: HotspotBatchAction | string;
  affected: number;
  affected_ids: number[];
  not_found_ids: number[];
  message: string;
}

export const getHotspots = async (params: HotspotListParams = {}): Promise<PaginatedResponse<HotTopicListItem>> => {
  const query: Record<string, unknown> = { ...params };

  if (!params.admin && !params.status) {
    query.status = 'published';
  }

  if (params.source_type && !params.source) {
    query.source = params.source_type;
  }

  if (params.topic_date_from && !(query as any).from) {
    (query as any).from = params.topic_date_from;
  }

  if (params.topic_date_to && !(query as any).to) {
    (query as any).to = params.topic_date_to;
  }

  const response = await api.get('/hotspots', { params: query });
  return response.data;
};

export const getHotspotAdminStats = async (): Promise<HotspotAdminStats> => {
  const response = await api.get<HotspotAdminStats>('/hotspots/admin/stats');
  return response.data;
};

export const batchHotspots = async (
  ids: number[],
  action: HotspotBatchAction,
): Promise<HotspotBatchResult> => {
  const response = await api.post<HotspotBatchResult>('/hotspots/admin/batch', {
    ids,
    action,
  });
  invalidateCache('hotspots:');
  invalidateCache('site:home-bootstrap');
  ids.forEach((id) => invalidateCache(hotspotDetailCacheKey(id)));
  return response.data;
};

/** 获取一期 AI 系统教学路径与各专栏发布进度 */
export const getLearningPaths = async (): Promise<LearningPathOverview> => {
  return swrFetch<LearningPathOverview>(
    'hotspots:paths:phase1',
    async () => {
      const response = await api.get('/hotspots/paths');
      return response.data as LearningPathOverview;
    },
    3 * 60 * 1000,
  );
};

/**
 * 获取热点聚合元信息（分类、来源、月归档、LLM 主题计数）。
 * 未带筛选条件时优先读静态物化 /data/hotspots-meta.json，失败秒级降级到 /api/v1/hotspots/meta。
 */
export const getHotspotsMeta = async (params?: {
  search?: string;
  from?: string;
  to?: string;
}): Promise<HotTopicMeta> => {
  const hasFilters = Boolean(params?.search || params?.from || params?.to);
  const cacheKey = hasFilters
    ? `hotspots:meta:${params?.search || ''}:${params?.from || ''}:${params?.to || ''}`
    : 'hotspots:meta:global';

  return swrFetch<HotTopicMeta>(
    cacheKey,
    async () => {
      if (!hasFilters) {
        const staticData = await fetchStaticJson<HotTopicMeta>('/data/hotspots-meta.json');
        if (staticData && typeof staticData.total_published === 'number') {
          return staticData;
        }
      }
      const response = await api.get('/hotspots/meta', { params });
      return response.data as HotTopicMeta;
    },
    3 * 60 * 1000,
  );
};

export const getFeaturedHotspots = async (limit = 3): Promise<HotTopicListItem[]> => {
  return swrFetch<HotTopicListItem[]>(
    `hotspots:featured:${limit}`,
    async () => {
      try {
        const response = await api.get('/hotspots/featured', {
          params: { limit },
        });

        const payload = response.data;
        const data = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];

        return data
          .filter((item: HotTopicListItem) => item?.status === 'published')
          .slice(0, limit);
      } catch (error: any) {
        const status = error?.response?.status;
        if (status && status !== 404 && status !== 405) {
          throw error;
        }

        const fallback = await getHotspots({
          page: 1,
          page_size: Math.max(limit, 3),
          status: 'published',
          sort: 'hottest',
          admin: false,
        });

        return (fallback.data || [])
          .filter((item) => item.status === 'published')
          .sort((a, b) => Number(b.heat_score || 0) - Number(a.heat_score || 0))
          .slice(0, limit);
      }
    },
    2 * 60 * 1000,
  );
};

const normalizeMarkdownPayload = (value?: string) => {
  if (!value) return value;

  const hasRealLineBreaks = /\r|\n/.test(value);
  const hasEscapedLineBreaks = /\\r|\\n/.test(value);

  if (!hasRealLineBreaks && hasEscapedLineBreaks) {
    return value
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\n');
  }

  return value;
};

const normalizeHotspotDetail = (data: HotTopicDetail): HotTopicDetail => ({
  ...data,
  analysis_md: normalizeMarkdownPayload(data.analysis_md),
});

export const getHotspotDetail = async (id: number): Promise<HotTopicDetail> => {
  const response = await api.get(`/hotspots/${id}`);
  return normalizeHotspotDetail(response.data as HotTopicDetail);
};

const hotspotDetailCacheKey = (id: number) => `hotspot:detail:${id}`;

/** 同步读取已预取的热点详情（命中则 0ms 瞬开，无骨架闪烁） */
export const getCachedHotspotDetail = (id: number): HotTopicDetail | undefined =>
  getCachedValue<HotTopicDetail>(hotspotDetailCacheKey(id));

const reconcileSeriesSiblingCache = (detail: HotTopicDetail) => {
  const sInfo = detail.series_info;
  if (!sInfo || !sInfo.series_key || !Array.isArray(sInfo.lessons) || sInfo.lessons.length === 0) {
    return;
  }
  const latestIds = sInfo.lessons.map((l) => l.id).join(',');
  for (const lesson of sInfo.lessons) {
    if (lesson.id === detail.id) continue;
    const cachedSib = getCachedValue<HotTopicDetail>(hotspotDetailCacheKey(lesson.id));
    if (!cachedSib?.series_info) continue;
    const sibIds = (cachedSib.series_info.lessons || []).map((l) => l.id).join(',');
    if (
      (cachedSib.series_info.published_count || 0) < (sInfo.published_count || 0) ||
      sibIds !== latestIds
    ) {
      invalidateCache(hotspotDetailCacheKey(lesson.id));
    }
  }
};

/**
 * 极速读取公开热点详情：
 * 优先读发布期静态物化 JSON（/content/hotspots/{id}.json，带 rendered_html/toc/sources/prev/next），
 * 缺失或异常时无缝降级到 GET /api/v1/hotspots/{id}，并走 5 分钟客户端 SWR 内存缓存。
 */
export const getHotspotDetailFast = async (id: number): Promise<HotTopicDetail> => {
  const detail = await swrFetch<HotTopicDetail>(
    hotspotDetailCacheKey(id),
    async () => {
      const staticData = await fetchStaticJson<HotTopicDetail>(`/content/hotspots/${id}.json`);
      if (staticData && typeof staticData.id === 'number' && staticData.status === 'published') {
        return normalizeHotspotDetail(staticData);
      }
      return getHotspotDetail(id);
    },
    5 * 60 * 1000,
  );
  reconcileSeriesSiblingCache(detail);
  return detail;
};

/** 悬停/聚焦静默预取热点详情 */
export const prefetchHotspotDetail = (id: number): void => {
  if (!Number.isFinite(id) || id <= 0) return;
  prefetch(
    hotspotDetailCacheKey(id),
    async () => {
      const staticData = await fetchStaticJson<HotTopicDetail>(`/content/hotspots/${id}.json`);
      if (staticData && typeof staticData.id === 'number' && staticData.status === 'published') {
        return normalizeHotspotDetail(staticData);
      }
      return getHotspotDetail(id);
    },
    5 * 60 * 1000,
  );
};

export const createHotspot = async (data: HotspotCreatePayload): Promise<HotTopicDetail> => {
  const payload = {
    ...data,
    tag_names: data.tag_names || [],
  };
  const response = await api.post('/hotspots', payload);
  invalidateCache('hotspots:');
  invalidateCache('site:home-bootstrap');
  return response.data;
};

export const updateHotspot = async (id: number, data: HotspotUpsertPayload): Promise<HotTopicDetail> => {
  const payload: Record<string, unknown> = { ...data };
  if ('tags' in payload) {
    payload.tag_names = payload.tags;
    delete payload.tags;
  }
  const response = await api.put(`/hotspots/${id}`, payload);
  invalidateCache(hotspotDetailCacheKey(id));
  invalidateCache('hotspots:');
  invalidateCache('site:home-bootstrap');
  return response.data;
};

export const publishHotspot = async (id: number): Promise<HotTopicDetail> => {
  const response = await api.post(`/hotspots/${id}/publish`, {});
  invalidateCache(hotspotDetailCacheKey(id));
  invalidateCache('hotspots:');
  invalidateCache('site:home-bootstrap');
  return response.data;
};

export const hideHotspot = async (id: number): Promise<HotTopicDetail> => {
  const response = await api.post(`/hotspots/${id}/hide`, {});
  invalidateCache(hotspotDetailCacheKey(id));
  invalidateCache('hotspots:');
  invalidateCache('site:home-bootstrap');
  return response.data;
};

export const deleteHotspot = async (id: number): Promise<{ message: string }> => {
  const response = await api.delete(`/hotspots/${id}`);
  invalidateCache(hotspotDetailCacheKey(id));
  invalidateCache('hotspots:');
  invalidateCache('site:home-bootstrap');
  return response.data;
};

export const getHotspotSources = async (id: number): Promise<HotTopicSource[]> => {
  const response = await api.get(`/hotspots/${id}/sources`);
  return response.data;
};
