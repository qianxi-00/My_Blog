/**
 * 轻量客户端内存 SWR 缓存 + 并发请求去重 + 悬停预取工具
 * 配合后端 Nginx/Cloudflare 缓存与静态物化 JSON，让站内页面切换达到 < 16ms 瞬开体感。
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 分钟
const MAX_ENTRIES = 200;

const cacheStore = new Map<string, CacheEntry<unknown>>();
const inFlightStore = new Map<string, Promise<unknown>>();

const pruneIfNeeded = () => {
  if (cacheStore.size <= MAX_ENTRIES) return;
  const now = Date.now();
  for (const [key, entry] of cacheStore.entries()) {
    if (entry.expiresAt <= now) {
      cacheStore.delete(key);
    }
  }
  while (cacheStore.size > MAX_ENTRIES) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey === undefined) break;
    cacheStore.delete(oldestKey);
  }
};

/** 同步读取未过期的缓存值（用于首帧瞬开避免骨架闪烁） */
export function getCachedValue<T>(key: string): T | undefined {
  const entry = cacheStore.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cacheStore.delete(key);
    return undefined;
  }
  return entry.value as T;
}

/** 写入缓存 */
export function setCachedValue<T>(key: string, value: T, ttlMs = DEFAULT_TTL_MS): void {
  cacheStore.set(key, { value, expiresAt: Date.now() + ttlMs });
  pruneIfNeeded();
}

/** 按精确 key 或前缀清理缓存（例如发布/编辑后失效） */
export function invalidateCache(keyOrPrefix?: string): void {
  if (!keyOrPrefix) {
    cacheStore.clear();
    return;
  }
  for (const key of Array.from(cacheStore.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      cacheStore.delete(key);
    }
  }
}

/**
 * 带 TTL 缓存与并发去重的异步请求封装：
 * - 命中有效缓存直接返回
 * - 相同 key 正在请求中则复用同一个 Promise（消灭双发）
 */
export async function swrFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs = DEFAULT_TTL_MS,
): Promise<T> {
  const cached = getCachedValue<T>(key);
  if (cached !== undefined) {
    return cached;
  }

  const pending = inFlightStore.get(key);
  if (pending) {
    return pending as Promise<T>;
  }

  const promise = fetcher()
    .then((result) => {
      setCachedValue(key, result, ttlMs);
      return result;
    })
    .finally(() => {
      inFlightStore.delete(key);
    });

  inFlightStore.set(key, promise);
  return promise;
}

/**
 * 悬停/聚焦静默预取：已在缓存或正在加载中时直接跳过，异常静默吞掉
 */
export function prefetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs = DEFAULT_TTL_MS,
): void {
  if (getCachedValue<T>(key) !== undefined || inFlightStore.has(key)) {
    return;
  }
  void swrFetch(key, fetcher, ttlMs).catch(() => {});
}

/**
 * 拉取静态物化 JSON（严格校验 HTTP 200 且 Content-Type 为 JSON，
 * 避免 Nginx SPA fallback 返回 200 HTML 误当作成功响应）。
 */
export async function fetchStaticJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json') && !contentType.includes('+json')) {
      return null;
    }
    const data = (await res.json()) as T;
    if (data === null || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}
