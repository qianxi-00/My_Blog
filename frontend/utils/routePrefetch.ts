/**
 * 路由级 Chunk + 首屏数据并发预取中心
 * - 鼠标悬停/聚焦导航项时，同时预热目标页面的 JS Chunk 与首屏 SWR 数据，消除「Chunk 瀑布 + API 瀑布」双段等待；
 * - 严格去重，避免重复触发网络请求。
 */
import { getArticles, getTags } from '../api/articles';
import { getHotspots, getHotspotsMeta } from '../api/hotspots';
import { getArchivesOverview } from '../api/stats';
import { getPrompts } from '../api/prompts';
import { getForumCategories, getForumThreads } from '../api/forum';
import { getAiDailyIndex } from '../api/aiDaily';

const prefetchedChunks = new Set<string>();
const prefetchedDataAt = new Map<string, number>();
const DATA_PREFETCH_COOLDOWN_MS = 45_000;

const preloadChunkOnce = (key: string, loader: () => Promise<unknown>): void => {
  if (prefetchedChunks.has(key)) return;
  prefetchedChunks.add(key);
  void loader().catch(() => {
    prefetchedChunks.delete(key);
  });
};

const prefetchDataThrottled = (key: string, runner: () => Promise<unknown>): void => {
  const last = prefetchedDataAt.get(key) || 0;
  if (Date.now() - last < DATA_PREFETCH_COOLDOWN_MS) return;
  prefetchedDataAt.set(key, Date.now());
  void runner().catch(() => {
    prefetchedDataAt.delete(key);
  });
};

export function prefetchRoute(rawPath: string): void {
  const path = (rawPath || '/').split('?')[0].split('#')[0];

  if (path === '/articles') {
    preloadChunkOnce('/articles', () => import('../pages/ArticleList'));
    prefetchDataThrottled('/articles', () =>
      Promise.all([
        getArticles({ page: 1, page_size: 12, status: 'published' }),
        getTags(),
      ])
    );
    return;
  }

  if (path === '/hotspots') {
    preloadChunkOnce('/hotspots', () => import('../pages/HotspotsList'));
    prefetchDataThrottled('/hotspots', () =>
      Promise.all([
        getHotspotsMeta(),
        getHotspots({ page: 1, page_size: 20, status: 'published', sort: 'latest', admin: false }),
      ])
    );
    return;
  }

  if (path === '/archives') {
    preloadChunkOnce('/archives', () => import('../pages/Archives'));
    prefetchDataThrottled('/archives', () =>
      Promise.all([
        getArchivesOverview(),
        getHotspotsMeta(),
        getAiDailyIndex(),
      ])
    );
    return;
  }

  if (path === '/prompts') {
    preloadChunkOnce('/prompts', () => import('../pages/PromptLibrary'));
    prefetchDataThrottled('/prompts', () => getPrompts({ page: 1, page_size: 24 }));
    return;
  }

  if (path === '/forum') {
    preloadChunkOnce('/forum', () => import('../pages/ForumHome'));
    prefetchDataThrottled('/forum', () =>
      Promise.all([
        getForumCategories(),
        getForumThreads({ page: 1, page_size: 20, sort: 'latest_activity' }),
      ])
    );
    return;
  }

  if (path.startsWith('/aihot') || path === '/ai-daily' || path === '/ai-weekly' || path === '/leaderboard' || path === '/ai-resets') {
    preloadChunkOnce('/aihot', () => import('../pages/AiHotHub'));
    prefetchDataThrottled('/aihot', () => getAiDailyIndex());
    return;
  }

  if (path === '/user') {
    preloadChunkOnce('/user', () => import('../pages/UserCenter'));
    return;
  }

  // 管理后台常见页面 Chunk 预加载
  if (path === '/admin') {
    preloadChunkOnce('/admin', () => import('../pages/AdminDashboard'));
  } else if (path === '/admin/posts') {
    preloadChunkOnce('/admin/posts', () => import('../pages/ArticleManager'));
  } else if (path === '/admin/hotspots') {
    preloadChunkOnce('/admin/hotspots', () => import('../pages/HotspotManager'));
  } else if (path === '/admin/ai-agent') {
    preloadChunkOnce('/admin/ai-agent', () => import('../pages/AgentChat'));
  } else if (path === '/admin/comments') {
    preloadChunkOnce('/admin/comments', () => import('../pages/CommentManager'));
  } else if (path === '/admin/forum') {
    preloadChunkOnce('/admin/forum', () => import('../pages/ForumManager'));
  } else if (path === '/admin/prompts') {
    preloadChunkOnce('/admin/prompts', () => import('../pages/PromptManager'));
  } else if (path === '/admin/pipeline') {
    preloadChunkOnce('/admin/pipeline', () => import('../pages/PipelineMonitor'));
  } else if (path === '/admin/users') {
    preloadChunkOnce('/admin/users', () => import('../pages/AdminAccounts'));
  } else if (path === '/admin/subscribers') {
    preloadChunkOnce('/admin/subscribers', () => import('../pages/SubscriberManager'));
  } else if (path === '/admin/settings') {
    preloadChunkOnce('/admin/settings', () => import('../pages/Settings'));
  } else if (path === '/admin/ops') {
    preloadChunkOnce('/admin/ops', () => import('../pages/AdminOps'));
  }
}

/** 浏览器空闲时静默预热最高频的 3 个轻量前台路由 Chunk（不拉取 markdown-heavy 重包） */
export function warmCommonPublicChunks(): void {
  preloadChunkOnce('/articles', () => import('../pages/ArticleList'));
  preloadChunkOnce('/hotspots', () => import('../pages/HotspotsList'));
  preloadChunkOnce('/archives', () => import('../pages/Archives'));
}
