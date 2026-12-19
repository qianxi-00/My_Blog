import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import OfflineVaultModal from '../components/OfflineVaultModal';
import {
  buildOfflineHtmlDocument,
  buildOfflineMarkdownDocument,
  buildVaultSearchText,
  computeStorageQuotaSnapshot,
  dispatchOpenOfflineVault,
  exportVaultPayloadToFile,
  extractMatchSnippet,
  formatQuotaPercent,
  loadVaultSearchIndex,
  readStorageQuotaEstimate,
  readVaultIndex,
  sanitizeExportFilename,
  saveItemToVault,
  searchVaultItems,
  stripHtmlForSearch,
  type OfflineVaultPayload,
} from '../utils/offlineVault';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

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
    return new MockResponse(this.body, { status: this.status });
  }
  async json(): Promise<unknown> {
    return JSON.parse(this.body);
  }
}

class MockCache {
  store = new Map<string, MockResponse>();
  async match(req: string): Promise<MockResponse | undefined> {
    return this.store.get(req);
  }
  async put(req: string, res: MockResponse): Promise<void> {
    this.store.set(req, res);
  }
  async delete(req: string): Promise<boolean> {
    return this.store.delete(req);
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
  async delete(name: string): Promise<boolean> {
    return this.caches.delete(name);
  }
}

const samplePayload: OfflineVaultPayload = {
  meta: {
    key: 'hotspot:2026',
    kind: 'hotspot',
    id: 2026,
    title: 'MLA 多头潜注意力机制: 工程推演 / 显存压缩',
    summary: '通过低秩联合压缩将 KV Cache 降至传统 MHA 的极小比例。',
    category: 'AI基础设施',
    seriesKey: 'llm-arch-inference',
    seriesTitle: '大模型架构与高效推理',
    lessonOrder: 3,
    publishedAt: '2026-12-10T08:00:00Z',
    savedAt: '2026-12-19T12:30:00Z',
    sizeBytes: 8192,
    imageUrls: [],
    routePath: '/hotspots/2026',
    cacheUrls: ['/__offline_vault__/hotspot/2026.json'],
  },
  summary: '通过低秩联合压缩将 KV Cache 降至传统 MHA 的极小比例。',
  contentMd: [
    '## 核心动机',
    '',
    '长上下文场景下 `KV Cache` 成为推理显存瓶颈，可借助 **RMSNorm** 与低秩投影 `W_DKV` 缓解。',
    '',
    '- 压缩维度 dc 远小于 d_model',
    '- 解耦 RoPE 保持位置编码兼容性',
    '',
    '| 机制 | KV 占用 | 解码延迟 |',
    '| --- | --- | --- |',
    '| MHA | 100% | 高 |',
    '| MLA | 7% | 低 |',
    '',
    '```python',
    'c_kv = x @ W_dkv',
    '```',
  ].join('\n'),
  tags: ['MLA', 'KV Cache', '推理优化'],
  sources: [
    { name: 'DeepSeek-V2 Paper', title: 'DeepSeek-V2', url: 'https://arxiv.org/abs/2405.04434' },
    { name: 'Bad Link', title: 'Unsafe', url: 'javascript:alert(1)' },
  ],
};

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Wave 13 offline vault helpers', () => {
  let mockCaches: MockCacheStorage;

  beforeEach(() => {
    localStorage.clear();
    mockCaches = new MockCacheStorage();
    Object.defineProperty(window, 'caches', {
      value: mockCaches,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('strips HTML safely and builds full-text search index from cached payloads', async () => {
    expect(
      stripHtmlForSearch(
        '<style>.a{color:red}</style><script>alert(1)</script><p>Hello &amp; <b>Triton</b>&nbsp;Kernel</p>',
      ),
    ).toBe('Hello & Triton Kernel');

    const text = buildVaultSearchText({
      ...samplePayload,
      renderedHtml: '<div><p>包含特殊算子 FlashDecodingPlus</p></div>',
    });
    expect(text).toContain('MLA');
    expect(text).toContain('RMSNorm');
    expect(text).toContain('FlashDecodingPlus');

    const snippet = extractMatchSnippet('前置描述内容非常长用于测试片段居中截取 RMSNorm 低秩投影 与后续总结', 'RMSNorm', 8);
    expect(snippet).toContain('RMSNorm');
    expect(snippet).toMatch(/^….*…$/);

    await saveItemToVault({
      kind: 'article',
      id: 101,
      title: '原创架构笔记',
      summary: '摘要不含目标关键词',
      contentMd: '正文中深埋了 PagedAttention 块表管理策略。',
      skipFetchIfContentPresent: true,
    });
    await saveItemToVault({
      kind: 'hotspot',
      id: 202,
      title: '具身智能 VLA 快报',
      summary: '视觉语言动作模型最新进展',
      seriesKey: 'embodied-zero-to-vla',
      seriesTitle: '具身智能从零到 VLA',
      contentMd: '动作分块 ActionChunking 提升高频控制稳定性。',
      skipFetchIfContentPresent: true,
    });

    const items = readVaultIndex();
    const index = await loadVaultSearchIndex(items);
    expect(index['article:101']).toContain('PagedAttention');
    expect(index['hotspot:202']).toContain('ActionChunking');

    const byContent = searchVaultItems(items, 'pagedattention', 'all', index);
    expect(byContent).toHaveLength(1);
    expect(byContent[0].item.key).toBe('article:101');
    expect(byContent[0].matchedIn).toBe('content');
    expect(byContent[0].snippet).toContain('PagedAttention');

    const onlyArticles = searchVaultItems(items, '', 'article', index);
    expect(onlyArticles.map((m) => m.item.key)).toEqual(['article:101']);

    const onlyHotspots = searchVaultItems(items, '', 'hotspot', index);
    expect(onlyHotspots.map((m) => m.item.key)).toEqual(['hotspot:202']);
  });

  it('computes storage quota snapshots with graceful fallback and precision formatting', async () => {
    const normal = computeStorageQuotaSnapshot(1024 * 1024, {
      usage: 5 * 1024 * 1024,
      quota: 100 * 1024 * 1024,
    });
    expect(normal.supported).toBe(true);
    expect(normal.usagePercent).toBeCloseTo(5, 2);
    expect(normal.vaultSharePercent).toBeCloseTo(1, 2);
    expect(normal.availableBytes).toBe(95 * 1024 * 1024);

    const overQuota = computeStorageQuotaSnapshot(200, { usage: 300, quota: 100 });
    expect(overQuota.availableBytes).toBe(0);
    expect(overQuota.usagePercent).toBe(100);

    const fallback = computeStorageQuotaSnapshot(4096, { usage: 0, quota: 0 });
    expect(fallback.supported).toBe(false);
    expect(fallback.usageBytes).toBe(4096);

    expect(formatQuotaPercent(0.002, 100)).toBe('<0.1%');
    expect(formatQuotaPercent(0, 0)).toBe('0%');
    expect(formatQuotaPercent(4.26, 100)).toBe('4.3%');
    expect(formatQuotaPercent(42.4, 100)).toBe('42%');

    const origStorage = (navigator as any).storage;
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: vi.fn().mockRejectedValue(new Error('denied')),
      },
      configurable: true,
    });
    const degraded = await readStorageQuotaEstimate(2048);
    expect(degraded.supported).toBe(false);
    expect(degraded.usageBytes).toBe(2048);
    Object.defineProperty(navigator, 'storage', { value: origStorage, configurable: true });
  });

  it('generates safe standalone Markdown and academic self-contained HTML exports', () => {
    expect(sanitizeExportFilename('MLA: 显存/压缩*实战? "v2"', 'html', 2026)).toBe(
      'MLA-显存-压缩-实战-v2.html',
    );
    expect(sanitizeExportFilename('///:::', 'md', 99)).toBe('devlog-offline-99.md');

    const md = buildOfflineMarkdownDocument(samplePayload);
    expect(md).toContain('---');
    expect(md).toContain('series: "大模型架构与高效推理"');
    expect(md).toContain('lesson_order: 3');
    expect(md).toContain('# MLA 多头潜注意力机制');
    expect(md).toContain('c_kv = x @ W_dkv');
    expect(md).toContain('[DeepSeek-V2](https://arxiv.org/abs/2405.04434)');
    expect(md).not.toContain('](javascript:alert(1))');

    const html = buildOfflineHtmlDocument(samplePayload);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('@media print');
    expect(html).toContain('prefers-color-scheme:dark');
    expect(html).toContain('<table>');
    expect(html).toContain('language-python');
    expect(html).toContain('https://arxiv.org/abs/2405.04434');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="javascript:alert(1)"');

    // XSS sanitization on renderedHtml
    const hostileHtml = buildOfflineHtmlDocument({
      ...samplePayload,
      renderedHtml:
        '<div><h2>安全标题</h2><script>window.__xss=1</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(2)" onclick="evil()">点我</a><p>正常正文</p></div>',
    });
    expect(hostileHtml).toContain('安全标题');
    expect(hostileHtml).toContain('正常正文');
    expect(hostileHtml).not.toContain('<script');
    expect(hostileHtml).not.toContain('<iframe');
    expect(hostileHtml).not.toContain('onclick=');
    expect(hostileHtml).not.toContain('javascript:alert(2)');

    // Fallback Markdown export when only renderedHtml exists
    const htmlOnlyMd = buildOfflineMarkdownDocument({
      ...samplePayload,
      contentMd: undefined,
      renderedHtml: '<h2>仅 HTML 缓存</h2><p>仍可导出可读文本。</p>',
    });
    expect(htmlOnlyMd).toContain('仅 HTML 缓存');
    expect(htmlOnlyMd).toContain('仍可导出可读文本');
  });

  it('triggers file download via Blob URL when exporting payload', () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createSpy = vi.fn(() => 'blob:offline-export-test');
    const revokeSpy = vi.fn();
    URL.createObjectURL = createSpy as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeSpy;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      const res = exportVaultPayloadToFile(samplePayload, 'html');
      expect(res.ok).toBe(true);
      expect(res.filename.endsWith('.html')).toBe(true);
      expect(res.mimeType).toBe('text/html;charset=utf-8');
      expect(res.bytes).toBeGreaterThan(500);
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('Wave 13 OfflineVaultModal 2.0 integration', () => {
  let mockCaches: MockCacheStorage;
  let origStorage: unknown;
  let origCreate: typeof URL.createObjectURL;
  let origRevoke: typeof URL.revokeObjectURL;

  beforeEach(() => {
    localStorage.clear();
    mockCaches = new MockCacheStorage();
    Object.defineProperty(window, 'caches', {
      value: mockCaches,
      configurable: true,
      writable: true,
    });
    origStorage = (navigator as any).storage;
    origCreate = URL.createObjectURL;
    origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:vault-modal-export') as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'storage', { value: origStorage, configurable: true });
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('supports full-text search, category filters, quota gauge, and .md/.html exports inside reader', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: {
        estimate: vi.fn().mockResolvedValue({
          usage: 2 * 1024 * 1024,
          quota: 100 * 1024 * 1024,
        }),
      },
      configurable: true,
    });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await saveItemToVault({
      kind: 'article',
      id: 301,
      title: '原创：推理引擎深度剖析',
      summary: '端到端系统设计笔记',
      contentMd: '## 调度核心\n\n内部采用独特的 ContinuousBatchingTokenQueue 零拷贝队列。',
      skipFetchIfContentPresent: true,
    });
    await saveItemToVault({
      kind: 'hotspot',
      id: 402,
      title: '前沿：GRPO 策略优化',
      summary: '无 Critic 训练方案',
      seriesKey: 'rl-post-training',
      seriesTitle: '强化学习与大模型后训练',
      lessonOrder: 4,
      contentMd: '组内归一化优势估计有效降低了训练方差。',
      skipFetchIfContentPresent: true,
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(React.createElement(OfflineVaultModal));
      });

      await act(async () => {
        dispatchOpenOfflineVault();
      });
      // Flush async quota estimate + full-text index load
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // Storage quota gauge displays percentage & available capacity
      const meterText = document.querySelector('[data-testid="vault-quota-meter"]')?.textContent || '';
      expect(meterText).toContain('2.00 MB');
      expect(meterText).toContain('100.00 MB');
      expect(meterText).toContain('2.0%');
      expect(meterText).toContain('可用 98.00 MB');

      // Category filter labels match Wave 13 spec
      expect(document.querySelector('[data-testid="vault-filter-all"]')?.textContent).toContain('全部 (2)');
      expect(document.querySelector('[data-testid="vault-filter-article"]')?.textContent).toContain('原创深文 (1)');
      expect(document.querySelector('[data-testid="vault-filter-hotspot"]')?.textContent).toContain('前沿与专栏 (1)');

      // Filter to hotspot only
      await act(async () => {
        (document.querySelector('[data-testid="vault-filter-hotspot"]') as HTMLButtonElement).click();
      });
      expect(document.querySelector('[data-testid="vault-item-hotspot:402"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="vault-item-article:301"]')).toBeNull();

      // Reset filter to all and search by deep body-only keyword
      await act(async () => {
        (document.querySelector('[data-testid="vault-filter-all"]') as HTMLButtonElement).click();
        setNativeInputValue(
          document.querySelector('[data-testid="vault-search-input"]') as HTMLInputElement,
          'ContinuousBatchingTokenQueue',
        );
      });
      expect(document.querySelector('[data-testid="vault-item-article:301"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="vault-item-hotspot:402"]')).toBeNull();
      expect(document.querySelector('[data-testid="vault-item-article:301"]')?.textContent).toContain('正文命中');
      expect(document.querySelector('[data-testid="vault-item-article:301"]')?.textContent).toContain(
        'ContinuousBatchingTokenQueue',
      );

      // Open built-in offline reader and trigger both .md and .html exports
      const readBtn = document.querySelector('[data-testid="vault-item-article:301"] button') as HTMLButtonElement;
      await act(async () => {
        readBtn.click();
      });

      await act(async () => {
        (document.querySelector('[data-testid="vault-export-md"]') as HTMLButtonElement).click();
      });
      expect(document.querySelector('[data-testid="vault-reader-notice"]')?.textContent).toContain('.md');

      await act(async () => {
        (document.querySelector('[data-testid="vault-export-html"]') as HTMLButtonElement).click();
      });
      expect(document.querySelector('[data-testid="vault-reader-notice"]')?.textContent).toContain('.html');
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('gracefully falls back to cached byte count when storage.estimate is unavailable', async () => {
    Object.defineProperty(navigator, 'storage', {
      value: undefined,
      configurable: true,
    });

    await saveItemToVault({
      kind: 'article',
      id: 505,
      title: '无配额接口兜底测试',
      contentMd: '正文内容测试',
      skipFetchIfContentPresent: true,
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);

    try {
      await act(async () => {
        root.render(React.createElement(OfflineVaultModal, { initialOpen: true }));
      });
      await act(async () => {
        await Promise.resolve();
      });

      const meterText = document.querySelector('[data-testid="vault-quota-meter"]')?.textContent || '';
      expect(meterText).toContain('已缓存');
      expect(meterText).toContain('未提供配额估算');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
