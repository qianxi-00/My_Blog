import React, { createContext, useContext, useEffect, useState } from 'react';
import { getHomeBootstrap, getPublicSettings, HomeBootstrapData, PublicSettings } from '../api/stats';
import type { ArticleListItem, Tag } from '../api/articles';
import type { HotTopicListItem } from '../api/hotspots';

interface SiteBootstrapContextValue {
  settings: PublicSettings | null;
  articles: ArticleListItem[];
  hotspots: HotTopicListItem[];
  tags: Tag[];
  loading: boolean;
}

const SiteBootstrapContext = createContext<SiteBootstrapContextValue>({
  settings: null,
  articles: [],
  hotspots: [],
  tags: [],
  loading: true,
});

/**
 * 全站公共布局与首页共享的 1-RTT 启动上下文：
 * - 优先拉取 /data/home-bootstrap.json（失败自动降级 GET /api/v1/stats/home-bootstrap）
 * - PublicLayout 与 Home 共享同一份 settings / articles / hotspots / tags，彻底消灭重复的 getPublicSettings() 调用
 */
export const SiteBootstrapProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [data, setData] = useState<HomeBootstrapData | null>(null);
  const [fallbackSettings, setFallbackSettings] = useState<PublicSettings | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;

    getHomeBootstrap()
      .then((payload) => {
        if (!alive) return;
        setData(payload);
        if (payload?.settings?.site_title && document.title.startsWith('千禧的个人博客')) {
          document.title = `${payload.settings.site_title} - ${payload.settings.site_description || '个人技术博客'}`;
        }
      })
      .catch(() => {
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
    loading,
  };

  return (
    <SiteBootstrapContext.Provider value={value}>
      {children}
    </SiteBootstrapContext.Provider>
  );
};

export const useSiteBootstrap = () => useContext(SiteBootstrapContext);
