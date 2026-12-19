/**
 * DevLog Zero-Stale-Risk Smart Service Worker (Wave 5)
 *
 * 硬性安全铁律：
 * 1. 直接 return 放行（零拦截）：
 *    - 所有非 GET 请求（POST / PUT / PATCH / DELETE）
 *    - 任何携带 Authorization 请求头的请求
 *    - 任何 /admin、/api/v1/admin、/api/v1/chat/、/api/v1/agent/、/api/v1/auth/、/api/v1/users/me、/api/v1/notifications
 *    - 任何 SSE 流式请求（Accept: text/event-stream）
 *    - 跨域请求及 /sw.js 本身
 * 2. HTML 导航与公开只读 JSON（/data/*、/content/*、公开文章/热点/专栏/统计 API）：
 *    - Network-First（带超时回退缓存）：在线始终拿最新，断网飞行模式秒回退本地缓存与离线阅读仓。
 * 3. 带 Hash 的不可变静态产物（/assets/*）与站内镜像配图（/uploads/mirror/*、/figures/*）：
 *    - Cache-First + 容量上限裁剪（最多 80 条自动淘汰最旧条目），且严禁把 SPA HTML 回退页错当成 JS/CSS 缓存。
 * 4. 生命周期：skipWaiting() + clients.claim()，activate 时仅清理过期 devlog-sw-* 缓存，
 *    绝对保留用户的离线飞行阅读仓 devlog-offline-vault-v1！
 */

const SW_VERSION = 'v1';
const DEVLOG_CACHE_PREFIX = 'devlog-sw-';
const PAGES_CACHE = `${DEVLOG_CACHE_PREFIX}pages-${SW_VERSION}`;
const DATA_CACHE = `${DEVLOG_CACHE_PREFIX}data-${SW_VERSION}`;
const ASSETS_CACHE = `${DEVLOG_CACHE_PREFIX}assets-${SW_VERSION}`;
const VAULT_CACHE = 'devlog-offline-vault-v1';

const ACTIVE_SW_CACHES = new Set([PAGES_CACHE, DATA_CACHE, ASSETS_CACHE]);
const MAX_ASSETS_ENTRIES = 80;
const MAX_DATA_ENTRIES = 60;
const MAX_PAGES_ENTRIES = 25;
const NETWORK_TIMEOUT_MS = 4500;

const CORE_PRECACHE_URLS = ['/', '/logo.svg', '/manifest.webmanifest'];

const PUBLIC_READONLY_API_PREFIXES = [
  '/api/v1/articles',
  '/api/v1/hotspots',
  '/api/v1/stats/home-bootstrap',
  '/api/v1/stats/overview',
  '/api/v1/stats/archives',
  '/api/v1/prompts',
  '/api/v1/deck/cards',
];

function isBypassPath(pathname) {
  if (!pathname) return true;
  if (pathname === '/sw.js') return true;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return true;
  if (pathname.startsWith('/api/v1/admin')) return true;
  if (pathname.includes('/admin/')) return true;
  if (pathname === '/api/v1/chat' || pathname.startsWith('/api/v1/chat/')) return true;
  if (pathname === '/api/v1/agent' || pathname.startsWith('/api/v1/agent/')) return true;
  if (pathname.startsWith('/api/v1/auth/')) return true;
  if (pathname.startsWith('/api/v1/users/me')) return true;
  if (pathname.startsWith('/api/v1/notifications')) return true;
  return false;
}

function shouldBypassRequest(request, url) {
  if (!request || !url) return true;
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.origin !== self.location.origin) return true;

  if (request.headers && request.headers.has('Authorization')) {
    return true;
  }

  const accept = (request.headers && request.headers.get('Accept')) || '';
  if (accept.toLowerCase().includes('text/event-stream')) {
    return true;
  }

  if (isBypassPath(url.pathname)) {
    return true;
  }

  return false;
}

function isImmutableAssetPath(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/uploads/mirror/') ||
    pathname.startsWith('/figures/') ||
    pathname === '/logo.svg' ||
    pathname === '/logo.png' ||
    pathname === '/manifest.webmanifest'
  );
}

function isPublicReadonlyDataPath(pathname) {
  if (pathname.startsWith('/data/')) return true;
  if (pathname.startsWith('/content/articles/') || pathname.startsWith('/content/hotspots/')) {
    return true;
  }
  return PUBLIC_READONLY_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function classifyRequest(request, url) {
  if (shouldBypassRequest(request, url)) {
    return 'bypass';
  }
  if (isImmutableAssetPath(url.pathname)) {
    return 'assets';
  }
  if (isPublicReadonlyDataPath(url.pathname)) {
    return 'data';
  }
  const accept = (request.headers && request.headers.get('Accept')) || '';
  if (request.mode === 'navigate' || accept.includes('text/html')) {
    return 'navigation';
  }
  return 'bypass';
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i += 1) {
      await cache.delete(keys[i]);
    }
  } catch {
    // Cache trimming failure must never break request handling
  }
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('SW_NETWORK_TIMEOUT'));
      }
    }, timeoutMs);

    fetch(request)
      .then((response) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(response);
        }
      })
      .catch((error) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      });
  });
}

function isHtmlResponse(response) {
  const ct = (response && response.headers && response.headers.get('content-type')) || '';
  return ct.toLowerCase().includes('text/html');
}

function isEventStreamResponse(response) {
  const ct = (response && response.headers && response.headers.get('content-type')) || '';
  return ct.toLowerCase().includes('text/event-stream');
}

async function handleCacheFirstAsset(request, url) {
  const assetCache = await caches.open(ASSETS_CACHE);
  const cached = await assetCache.match(request);
  if (cached) return cached;

  // Also check user offline vault for mirrored figures cached alongside articles
  const vaultCache = await caches.open(VAULT_CACHE);
  const vaultHit = await vaultCache.match(request);
  if (vaultHit) return vaultHit;

  const response = await fetch(request);
  if (response && response.ok && response.status === 200 && !isEventStreamResponse(response)) {
    // 防止 Nginx SPA fallback 返回的 200 text/html 被误存成 /assets/* JS/CSS chunk（白屏元凶）
    const isHashedCodeAsset = url.pathname.startsWith('/assets/');
    if (!isHashedCodeAsset || !isHtmlResponse(response)) {
      await assetCache.put(request, response.clone());
      await trimCache(ASSETS_CACHE, MAX_ASSETS_ENTRIES);
    }
  }
  return response;
}

async function handleNetworkFirstData(request) {
  try {
    const response = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS);
    if (
      response &&
      response.ok &&
      response.status === 200 &&
      !isEventStreamResponse(response) &&
      !isHtmlResponse(response)
    ) {
      const dataCache = await caches.open(DATA_CACHE);
      await dataCache.put(request, response.clone());
      await trimCache(DATA_CACHE, MAX_DATA_ENTRIES);
    }
    return response;
  } catch (error) {
    // 断网飞行模式：优先读用户离线飞行阅读仓，再读 SW 数据缓存
    const vaultCache = await caches.open(VAULT_CACHE);
    const vaultMatch = await vaultCache.match(request);
    if (vaultMatch) return vaultMatch;

    const dataCache = await caches.open(DATA_CACHE);
    const dataMatch = await dataCache.match(request);
    if (dataMatch) return dataMatch;

    throw error;
  }
}

async function handleNetworkFirstNavigation(request) {
  try {
    const response = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS);
    if (response && response.ok && response.status === 200 && isHtmlResponse(response)) {
      const pagesCache = await caches.open(PAGES_CACHE);
      await pagesCache.put(request, response.clone());
      // 同步刷新 '/' 应用壳，确保断网时访问任意 SPA 子路由都能启动 React App
      await pagesCache.put(new Request('/'), response.clone());
      await trimCache(PAGES_CACHE, MAX_PAGES_ENTRIES);
    }
    return response;
  } catch {
    const pagesCache = await caches.open(PAGES_CACHE);
    const exactMatch = await pagesCache.match(request);
    if (exactMatch) return exactMatch;

    const shellMatch = await pagesCache.match('/');
    if (shellMatch) return shellMatch;

    return new Response(
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DevLog 离线模式</title></head><body style="font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center"><div><h1 style="font-size:20px;margin:0 0 8px">当前处于离线状态</h1><p style="font-size:14px;color:#94a3b8;margin:0">网络连接恢复后请刷新页面；已加入离线阅读仓的文章可在联网访问首页后离线直读。</p></div></body></html>',
      {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      },
    );
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(PAGES_CACHE)
      .then((cache) =>
        Promise.allSettled(
          CORE_PRECACHE_URLS.map((url) =>
            fetch(url)
              .then((res) => (res && res.ok ? cache.put(url, res) : undefined))
              .catch(() => undefined),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key === VAULT_CACHE) return undefined;
            if (key.startsWith(DEVLOG_CACHE_PREFIX) && !ACTIVE_SW_CACHES.has(key)) {
              return caches.delete(key);
            }
            return undefined;
          }),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'CLEAR_SW_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(DEVLOG_CACHE_PREFIX))
            .map((key) => caches.delete(key)),
        ),
      ),
    );
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  const strategy = classifyRequest(request, url);
  if (strategy === 'bypass') {
    return;
  }

  if (strategy === 'assets') {
    event.respondWith(handleCacheFirstAsset(request, url));
    return;
  }

  if (strategy === 'data') {
    event.respondWith(handleNetworkFirstData(request));
    return;
  }

  if (strategy === 'navigation') {
    event.respondWith(handleNetworkFirstNavigation(request));
  }
});
