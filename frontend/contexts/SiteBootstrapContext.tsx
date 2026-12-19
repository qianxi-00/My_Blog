import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  getArchivesOverview,
  getHomeBootstrap,
  getPublicOverviewStats,
  getPublicSettings,
  HomeAssetCounts,
  HomeBootstrapData,
  PublicSettings,
} from '../api/stats';
import type { ArticleListItem, Tag } from '../api/articles';
import type { HotTopicListItem } from '../api/hotspots';

interface SiteBootstrapContextValue {
  settings: PublicSettings | null;
  articles: ArticleListItem[];
  hotspots: HotTopicListItem[];
  tags: Tag[];
  counts: HomeAssetCounts | null;
  loading: boolean;
}

const SiteBootstrapContext = createContext<SiteBootstrapContextValue>({
  settings: null,
  articles: [],
  hotspots: [],
  tags: [],
  counts: null,
  loading: true,
});

const extractBootstrapCounts = (payload: HomeBootstrapData | null): HomeAssetCounts | null => {
  const raw = payload?.counts;
  if (!raw) return null;
  const articles = Number(raw.articles ?? raw.articles_count ?? 0);
  const hotspots = Number(raw.hotspots ?? raw.hotspots_count ?? 0);
  const curriculum_lessons = Number(raw.curriculum_lessons ?? 0);
  const prompts = Number(raw.prompts ?? raw.prompts_count ?? 0);
  if (articles > 0 || hotspots > 0 || prompts > 0) {
    return { articles, hotspots, curriculum_lessons, prompts };
  }
  return null;
};

/**
 * 全站公共布局与首页共享的 1-RTT 启动上下文：
 * - 优先拉取 /data/home-bootstrap.json（失败自动降级 GET /api/v1/stats/home-bootstrap）
 * - PublicLayout 与 Home 共享同一份 settings / articles / hotspots / tags / counts
 */
export const SiteBootstrapProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [data, setData] = useState<HomeBootstrapData | null>(null);
  const [fallbackSettings, setFallbackSettings] = useState<PublicSettings | null>(null);
  const [counts, setCounts] = useState<HomeAssetCounts | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;

    const loadDynamicCounts = () => {
      getArchivesOverview()
        .then((overview) => {
          if (!alive || !overview?.counts) return;
          setCounts({
            articles: Number(overview.counts.articles || 0),
            hotspots: Number(overview.counts.hotspots || 0),
            curriculum_lessons: Number(overview.counts.curriculum_lessons || 0),
            prompts: Number(overview.counts.prompts || 0),
          });
        })
        .catch(() =>
          getPublicOverviewStats()
            .then((overview) => {
              if (!alive || !overview) return;
              setCounts({
                articles: Number(overview.articles_count || 0),
                hotspots: Number(overview.hotspots_count || 0),
                curriculum_lessons: 0,
                prompts: Number(overview.prompts_count || 0),
              });
            })
            .catch(() => {}),
        );
    };

    getHomeBootstrap()
      .then((payload) => {
        if (!alive) return;
        setData(payload);
        const embeddedCounts = extractBootstrapCounts(payload);
        if (embeddedCounts) {
          setCounts(embeddedCounts);
        } else {
          loadDynamicCounts();
        }
        if (payload?.settings?.site_title && document.title.startsWith('千禧的个人博客')) {
          document.title = `${payload.settings.site_title} - ${payload.settings.site_description || '个人技术博客'}`;
        }
      })
      .catch(() => {
        loadDynamicCounts();
        // 极端兜底：如果聚合接口也失败，至少拉一次公开站点配置保证导航栏标题正常
        return getPublicSettings()
          .then((s) => {
            if (!alive) return;
            setFallbackSettings(s);
            if (s.site_title && document.title.startsWith('千禧的个人博客')) {
              document.title = `${s.site_title} - ${s.site_description || '个人技术博客'}`;
            }
          })
          .catch(() => {});
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  const value: SiteBootstrapContextValue = {
    settings: data?.settings ?? fallbackSettings,
    articles: data?.articles ?? [],
    hotspots: data?.hotspots ?? [],
    tags: data?.tags ?? [],
    counts,
    loading,
  };

  return (
    <SiteBootstrapContext.Provider value={value}>
      {children}
    </SiteBootstrapContext.Provider>
  );
};

export const useSiteBootstrap = () => useContext(SiteBootstrapContext);
