import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import OfflineVaultModal from '../components/OfflineVaultModal';
import {
  cacheCurriculumTrackToVault,
  clearOfflineVault,
  dispatchOpenOfflineVault,
  extractCacheableAssetUrls,
  formatBytes,
  getVaultPayloadUrl,
  getVaultStats,
  isItemInVault,
  makeVaultKey,
  normalizeOpenVaultEventDetail,
  OFFLINE_VAULT_CACHE_NAME,
  OFFLINE_VAULT_INDEX_KEY,
  readVaultIndex,
  readVaultPayload,
  removeItemFromVault,
  saveItemToVault,
  type CurriculumPackProgress,
} from '../utils/offlineVault';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

class MockHeaders {
  private map = new Map<string, string>();
  constructor(init?: Record<string, string>) {
    if (init) {
      for (const [k, v] of Object.entries(init)) {
        this.map.set(k.toLowerCase(), v);
      }
    }
  }
  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null;
  }
  has(name: string): boolean {
    return this.map.has(name.toLowerCase());
  }
}

class MockRequest {
  url: string;
  method: string;
  mode: string;
  headers: MockHeaders;
  constructor(
    url: string,
    init: { method?: string; mode?: string; headers?: Record<string, string> } = {},
  ) {
    this.url = url.startsWith('http') ? url : `https://blog.qianxi7988.me${url}`;
    this.method = (init.method || 'GET').toUpperCase();
    this.mode = init.mode || 'cors';
    this.headers = new MockHeaders(init.headers);
  }
}

class MockResponse {
  body: string;
  status: number;
  ok: boolean;
  headers: MockHeaders;
  constructor(body = '', init: { status?: number; headers?: Record<string, string> } = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.ok = this.status >= 200 && this.status < 300;
    this.headers = new MockHeaders(init.headers);
  }
  clone(): MockResponse {
    const rawHeaders: Record<string, string> = {};
    const ct = this.headers.get('content-type');
    if (ct) rawHeaders['content-type'] = ct;
    const cl = this.headers.get('content-length');
    if (cl) rawHeaders['content-length'] = cl;
    return new MockResponse(this.body, { status: this.status, headers: rawHeaders });
  }
  async text(): Promise<string> {
    return this.body;
  }
  async json(): Promise<unknown> {
    return JSON.parse(this.body);
  }
}

class MockCache {
  store = new Map<string, MockResponse>();
  private keyOf(req: string | MockRequest): string {
    if (typeof req === 'string') {
      return req.startsWith('http') ? req : `https://blog.qianxi7988.me${req}`;
    }
    return req.url;
  }
  async match(req: string | MockRequest): Promise<MockResponse | undefined> {
    return this.store.get(this.keyOf(req));
  }
  async put(req: string | MockRequest, res: MockResponse): Promise<void> {
    const key = this.keyOf(req);
    // Preserve insertion order for FIFO trimming
    this.store.delete(key);
    this.store.set(key, res);
  }
  async delete(req: string | MockRequest): Promise<boolean> {
    return this.store.delete(this.keyOf(req));
  }
  async keys(): Promise<MockRequest[]> {
    return Array.from(this.store.keys()).map((url) => new MockRequest(url));
  }
}

class MockCacheStorage {
  caches = new Map<string, MockCache>();
  async open(name: string): Promise<MockCache> {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new MockCache();
      this.caches.set(name, cache);
    }
    return cache;
  }
  async keys(): Promise<string[]> {
    return Array.from(this.caches.keys());
  }
  async delete(name: string): Promise<boolean> {
    return this.caches.delete(name);
  }
}

function createSwSandbox(fetchImpl: (req: string | MockRequest) => Promise<MockResponse>) {
  const swSource = fs.readFileSync(path.join(FRONTEND_ROOT, 'public/sw.js'), 'utf-8');
  const listeners = new Map<string, Array<(event: any) => void>>();
  const cacheStorage = new MockCacheStorage();
  const skipWaiting = vi.fn().mockResolvedValue(undefined);
  const claim = vi.fn().mockResolvedValue(undefined);

  const selfObj: any = {
    location: new URL('https://blog.qianxi7988.me/sw.js'),
    skipWaiting,
    clients: { claim },
    addEventListener(type: string, fn: (event: any) => void) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const sandbox = {
    self: selfObj,
    caches: cacheStorage,
    fetch: vi.fn(fetchImpl),
    Request: MockRequest,
    Response: MockResponse,
    URL,
    Promise,
    Set,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(swSource, sandbox, { filename: 'public/sw.js' });

  const dispatchFetch = (req: MockRequest) => {
    let respondedWith: Promise<MockResponse> | null = null;
    const event = {
      request: req,
      respondWith(promise: Promise<MockResponse>) {
        respondedWith = promise;
      },
    };
    for (const fn of listeners.get('fetch') || []) {
      fn(event);
    }
    return respondedWith;
  };

  const dispatchLifecycle = async (type: 'install' | 'activate') => {
    const waits: Promise<unknown>[] = [];
    const event = {
      waitUntil(p: Promise<unknown>) {
        waits.push(p);
      },
    };
    for (const fn of listeners.get(type) || []) {
      fn(event);
    }
    await Promise.all(waits);
  };

  return {
    cacheStorage,
    fetchMock: sandbox.fetch,
    skipWaiting,
    claim,
    dispatchFetch,
    dispatchLifecycle,
  };
}

describe('PWA assets & index.html integration', () => {
  it('provides a crisp cyber vector logo.svg strictly under 2KB', () => {
    const logoPath = path.join(FRONTEND_ROOT, 'public/logo.svg');
    expect(fs.existsSync(logoPath)).toBe(true);
    const stat = fs.statSync(logoPath);
    expect(stat.size).toBeGreaterThan(200);
    expect(stat.size).toBeLessThan(2048);

    const svg = fs.readFileSync(logoPath, 'utf-8');
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 512 512"');
  });

  it('ships a valid installable manifest.webmanifest referencing logo.svg', () => {
    const manifestPath = path.join(FRONTEND_ROOT, 'public/manifest.webmanifest');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

    expect(manifest.name).toContain('DevLog');
    expect(manifest.short_name).toBe('DevLog');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.theme_color).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(
      manifest.icons.some(
        (icon: { src: string; type: string }) =>
          icon.src === '/logo.svg' && icon.type === 'image/svg+xml',
      ),
    ).toBe(true);
  });

  it('wires manifest, logo.svg favicon, theme-color, and prod-only SW registration in index.html', () => {
    const html = fs.readFileSync(path.join(FRONTEND_ROOT, 'index.html'), 'utf-8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="icon" href="/logo.svg" type="image/svg+xml" />');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain("navigator.serviceWorker");
    expect(html).toContain("register('/sw.js'");
    expect(html).toContain("loc.protocol !== 'https:'");
    expect(html).toContain("loc.pathname.indexOf('/admin/') === 0");
  });
});

describe('Zero-Stale-Risk Smart Service Worker (public/sw.js)', () => {
  it('strictly bypasses mutations, Authorization headers, /admin, AI chat/agent, SSE streams, and cross-origin requests', () => {
    const sw = createSwSandbox(async () => new MockResponse('ok'));

    const bypassCases = [
      new MockRequest('/api/v1/articles', { method: 'POST' }),
      new MockRequest('/api/v1/articles/1', { method: 'PUT' }),
      new MockRequest('/api/v1/articles/1', { method: 'DELETE' }),
      new MockRequest('/api/v1/articles/1', {
        headers: { Authorization: 'Bearer secret-jwt-token' },
      }),
      new MockRequest('/admin', { mode: 'navigate' }),
      new MockRequest('/admin/dashboard', { mode: 'navigate' }),
      new MockRequest('/api/v1/admin/ops/overview'),
      new MockRequest('/api/v1/chat/message/agentic'),
      new MockRequest('/api/v1/chat/prompt-lab/stream'),
      new MockRequest('/api/v1/agent/sessions'),
      new MockRequest('/api/v1/articles/1', {
        headers: { Accept: 'text/event-stream' },
      }),
      new MockRequest('https://cdn.other-domain.example/script.js'),
      new MockRequest('/sw.js'),
    ];

    for (const req of bypassCases) {
      const responsePromise = sw.dispatchFetch(req);
      expect(responsePromise).toBeNull();
    }
  });

  it('uses Network-First for HTML navigation and falls back to cached shell when offline', async () => {
    let online = true;
    const sw = createSwSandbox(async () => {
      if (!online) throw new Error('Network offline');
      return new MockResponse('<html><body>Fresh V5 HTML</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    });

    const navReq = new MockRequest('/articles/42', {
      mode: 'navigate',
      headers: { Accept: 'text/html' },
    });

    const firstRes = await sw.dispatchFetch(navReq)!;
    expect(await firstRes.text()).toContain('Fresh V5 HTML');

    // Go offline: navigating to another SPA route still boots from cached shell '/'
    online = false;
    const offlineReq = new MockRequest('/hotspots/999', {
      mode: 'navigate',
      headers: { Accept: 'text/html' },
    });
    const offlineRes = await sw.dispatchFetch(offlineReq)!;
    expect(offlineRes.status).toBe(200);
    expect(await offlineRes.text()).toContain('Fresh V5 HTML');
  });

  it('uses Network-First for public read-only JSON and falls back to Offline Vault cache when offline', async () => {
    let online = true;
    const sw = createSwSandbox(async () => {
      if (!online) throw new Error('Offline');
      return new MockResponse(JSON.stringify({ id: 1059, title: 'Live Online Version' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const req = new MockRequest('/api/v1/hotspots/1059');
    const liveRes = await sw.dispatchFetch(req)!;
    expect((await liveRes.json()) as { title: string }).toEqual({
      id: 1059,
      title: 'Live Online Version',
    });

    // Put a pinned version into Offline Vault and simulate going offline
    const vault = await sw.cacheStorage.open(OFFLINE_VAULT_CACHE_NAME);
    await vault.put(
      '/api/v1/hotspots/2048',
      new MockResponse(JSON.stringify({ id: 2048, title: 'Pinned Offline Lesson' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    online = false;
    const fallbackRes = await sw.dispatchFetch(new MockRequest('/api/v1/hotspots/2048'))!;
    expect((await fallbackRes.json()) as { title: string }).toEqual({
      id: 2048,
      title: 'Pinned Offline Lesson',
    });
  });

  it('uses Cache-First for /assets/* & /uploads/mirror/*, blocks HTML-as-chunk poisoning, and trims at 80 entries', async () => {
    let networkCalls = 0;
    const sw = createSwSandbox(async (req) => {
      networkCalls += 1;
      const url = typeof req === 'string' ? req : req.url;
      if (url.includes('poisoned-chunk.js')) {
        return new MockResponse('<!DOCTYPE html><html>SPA fallback</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new MockResponse(`asset-body-${networkCalls}`, {
        status: 200,
        headers: { 'content-type': 'application/javascript' },
      });
    });

    const assetReq = new MockRequest('/assets/index-Hash123.js');
    const first = await sw.dispatchFetch(assetReq)!;
    expect(await first.text()).toBe('asset-body-1');
    const second = await sw.dispatchFetch(assetReq)!;
    expect(await second.text()).toBe('asset-body-1');
    expect(networkCalls).toBe(1);

    // Anti-white-screen guard: 200 text/html for /assets/*.js must NEVER be cached
    const poisonedReq = new MockRequest('/assets/poisoned-chunk.js');
    await sw.dispatchFetch(poisonedReq)!;
    const assetCache = await sw.cacheStorage.open('devlog-sw-assets-v1');
    expect(await assetCache.match(poisonedReq)).toBeUndefined();

    // Eviction cap: caching 86 distinct mirrored images must trim cache to <= 80 entries
    for (let i = 1; i <= 86; i += 1) {
      await sw.dispatchFetch(new MockRequest(`/uploads/mirror/fig-${i}.png`))!;
    }
    const keys = await assetCache.keys();
    expect(keys.length).toBeLessThanOrEqual(80);
  });

  it('runs skipWaiting on install, cleans stale devlog-sw-* caches on activate, and preserves Offline Vault', async () => {
    const sw = createSwSandbox(async () => new MockResponse('ok'));
    await sw.cacheStorage.open('devlog-sw-pages-v0');
    await sw.cacheStorage.open('devlog-sw-assets-old');
    await sw.cacheStorage.open(OFFLINE_VAULT_CACHE_NAME);

    await sw.dispatchLifecycle('install');
    expect(sw.skipWaiting).toHaveBeenCalled();

    await sw.dispatchLifecycle('activate');
    expect(sw.claim).toHaveBeenCalled();

    const remainingKeys = await sw.cacheStorage.keys();
    expect(remainingKeys).not.toContain('devlog-sw-pages-v0');
    expect(remainingKeys).not.toContain('devlog-sw-assets-old');
    expect(remainingKeys).toContain(OFFLINE_VAULT_CACHE_NAME);
  });
});

describe('Offline Reading Vault engine (utils/offlineVault.ts)', () => {
  let mockCaches: MockCacheStorage;

  beforeEach(() => {
    localStorage.clear();
    mockCaches = new MockCacheStorage();
    Object.defineProperty(window, 'caches', {
      value: mockCaches,
      configurable: true,
      writable: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new MockResponse('svg-image-bytes', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml', 'content-length': '4096' },
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('extracts only safe same-origin in-site image URLs for offline caching', () => {
    const sample = `
      ![chart](/figures/grpo-flow.svg)
      <img src="/uploads/mirror/paper-fig1.png" />
      <img src="https://evil.example.com/tracker.png" />
      <img src="//cdn.example.com/x.png" />
    `;
    const urls = extractCacheableAssetUrls(sample);
    expect(urls).toEqual(['/figures/grpo-flow.svg', '/uploads/mirror/paper-fig1.png']);
  });

  it('saves, reads, removes, and clears offline items with accurate size estimation', async () => {
    const saved = await saveItemToVault({
      kind: 'hotspot',
      id: 888,
      title: 'GRPO 组内相对策略优化深度拆解',
      summary: '无需 Critic 网络的强化学习后训练范式',
      category: 'AI模型',
      seriesKey: 'rl-post-training',
      seriesTitle: '强化学习与大模型后训练',
      lessonOrder: 6,
      contentMd: '# GRPO 核心原理\n\n![图](/figures/grpo.svg)\n\n组内相对优势估计。',
      renderedHtml: '<h1>GRPO 核心原理</h1><img src="/figures/grpo.svg" />',
      skipFetchIfContentPresent: true,
    });

    expect(saved.key).toBe(makeVaultKey('hotspot', 888));
    expect(saved.sizeBytes).toBeGreaterThan(4096);
    expect(saved.imageUrls).toEqual(['/figures/grpo.svg']);
    expect(isItemInVault('hotspot', 888)).toBe(true);

    const index = readVaultIndex();
    expect(index).toHaveLength(1);
    expect(index[0].title).toBe('GRPO 组内相对策略优化深度拆解');

    const stats = getVaultStats();
    expect(stats.count).toBe(1);
    expect(stats.hotspotCount).toBe(1);
    expect(stats.trackCounts['rl-post-training']).toBe(1);

    // Cache Storage must contain canonical payload + mirrored figure
    const vaultCache = await mockCaches.open(OFFLINE_VAULT_CACHE_NAME);
    expect(await vaultCache.match(getVaultPayloadUrl('hotspot', 888))).toBeDefined();
    expect(await vaultCache.match('/figures/grpo.svg')).toBeDefined();

    const payload = await readVaultPayload('hotspot', 888);
    expect(payload?.meta.id).toBe(888);
    expect(payload?.contentMd).toContain('组内相对优势估计');

    await removeItemFromVault('hotspot', 888);
    expect(isItemInVault('hotspot', 888)).toBe(false);
    expect(await readVaultPayload('hotspot', 888)).toBeNull();

    // Save again and test clearOfflineVault
    await saveItemToVault({
      kind: 'article',
      id: 12,
      title: '原创文章离线测试',
      contentMd: '正文内容',
      skipFetchIfContentPresent: true,
    });
    expect(readVaultIndex()).toHaveLength(1);
    await clearOfflineVault();
    expect(readVaultIndex()).toHaveLength(0);
    expect(localStorage.getItem(OFFLINE_VAULT_INDEX_KEY)).toBe('[]');
  });

  it('batch-packs an entire AI curriculum track with progress reporting and partial failure tolerance', async () => {
    const progressEvents: CurriculumPackProgress[] = [];
    const track = {
      series_key: 'rl-post-training',
      title: '强化学习与大模型后训练',
      primary_category: 'AI模型',
      lessons: Array.from({ length: 5 }, (_, idx) => ({
        id: 1000 + idx + 1,
        title: `第 ${idx + 1} 讲：策略优化进阶`,
        slug: `rl-lesson-${idx + 1}`,
        lesson_order: idx + 1,
      })),
    };

    const result = await cacheCurriculumTrackToVault(track, {
      concurrency: 2,
      onProgress: (p) => progressEvents.push(p),
      saver: async (input) => {
        if (input.id === 1003) {
          throw new Error('Simulated timeout');
        }
        return saveItemToVault({
          ...input,
          contentMd: `离线讲义正文 ${input.title}`,
          skipFetchIfContentPresent: true,
        });
      },
    });

    expect(result.cancelled).toBe(false);
    expect(result.saved).toHaveLength(4);
    expect(result.failedIds).toEqual([1003]);
    expect(progressEvents.length).toBeGreaterThanOrEqual(5);
    expect(getVaultStats().trackCounts['rl-post-training']).toBe(4);
  });

  it('normalizes both nested and flat devlog:open-offline-vault event details and formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');

    const flat = normalizeOpenVaultEventDetail({
      type: 'article',
      id: 42,
      title: '扁平事件兼容',
    });
    expect(flat.item?.kind).toBe('article');
    expect(flat.item?.id).toBe(42);
    expect(flat.item?.autoSave).toBe(true);

    const nested = normalizeOpenVaultEventDetail({
      trackKey: 'rl-post-training',
      tab: 'packs',
    });
    expect(nested.trackKey).toBe('rl-post-training');
    expect(nested.tab).toBe('packs');
  });

  it('opens OfflineVaultModal via global devlog:open-offline-vault event and renders offline direct reader preview', async () => {
    await saveItemToVault({
      kind: 'article',
      id: 77,
      title: 'FlashAttention 离线精读测试篇',
      summary: '离线摘要内容',
      contentMd: '## 片上 SRAM 分块\n\n这是断网也能直接阅读的正文段落。',
      skipFetchIfContentPresent: true,
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    await act(async () => {
      root.render(React.createElement(OfflineVaultModal));
    });

    // Initially closed
    expect(document.body.textContent).not.toContain('离线飞行阅读仓');

    // Open via global event
    await act(async () => {
      dispatchOpenOfflineVault();
    });

    expect(document.body.textContent).toContain('离线飞行阅读仓');
    expect(document.body.textContent).toContain('FlashAttention 离线精读测试篇');
    expect(document.querySelector('[data-testid="vault-network-indicator"]')).not.toBeNull();

    // Trigger offline event and verify status updates to airplane mode
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(document.querySelector('[data-testid="vault-network-indicator"]')?.textContent).toContain(
      '离线飞行模式',
    );
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });

    // Click "离线直读" to open built-in offline reader preview
    const readBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('离线直读'),
    );
    expect(readBtn).toBeTruthy();

    await act(async () => {
      readBtn!.click();
    });

    expect(document.body.textContent).toContain('离线本地直读');
    expect(document.body.textContent).toContain('这是断网也能直接阅读的正文段落');

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
