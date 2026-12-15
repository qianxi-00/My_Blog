import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import {
  fetchStaticJson,
  getCachedValue,
  invalidateCache,
  swrFetch,
} from '../utils/swrCache';
import { buildHeadingIdFromText, extractHeadingsFromMarkdown } from '../utils/headings';
import PreRenderedArticle from '../components/PreRenderedArticle';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  invalidateCache();
  vi.restoreAllMocks();
});

describe('swrCache', () => {
  it('deduplicates concurrent in-flight requests and caches result within TTL', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { ok: true, n: calls };
    };

    const [a, b] = await Promise.all([
      swrFetch('test:key', fetcher, 5000),
      swrFetch('test:key', fetcher, 5000),
    ]);

    expect(calls).toBe(1);
    expect(a).toEqual({ ok: true, n: 1 });
    expect(b).toEqual({ ok: true, n: 1 });
    expect(getCachedValue('test:key')).toEqual({ ok: true, n: 1 });

    // 再次请求走缓存
    const c = await swrFetch('test:key', fetcher, 5000);
    expect(calls).toBe(1);
    expect(c).toEqual({ ok: true, n: 1 });

    // 失效后重新拉取
    invalidateCache('test:');
    expect(getCachedValue('test:key')).toBeUndefined();
    const d = await swrFetch('test:key', fetcher, 5000);
    expect(calls).toBe(2);
    expect(d).toEqual({ ok: true, n: 2 });
  });

  it('fetchStaticJson rejects HTML SPA fallback responses cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        json: async () => ({ shouldNotBeCalled: true }),
      }),
    );

    const result = await fetchStaticJson('/content/hotspots/99999.json');
    expect(result).toBeNull();
  });

  it('fetchStaticJson returns parsed object for valid JSON responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 1059, title: 'Test' }),
      }),
    );

    const result = await fetchStaticJson<{ id: number; title: string }>('/content/hotspots/1059.json');
    expect(result).toEqual({ id: 1059, title: 'Test' });
  });
});

describe('headings utility', () => {
  it('extracts headings while ignoring fenced code block comments', () => {
    const md = [
      '## 第一节：架构概览',
      '```python',
      '# 这不是标题',
      'print("hello")',
      '```',
      '### 1.1 关键设计',
    ].join('\n');

    const headings = extractHeadingsFromMarkdown(md);
    expect(headings).toEqual([
      { level: 2, text: '第一节：架构概览', id: buildHeadingIdFromText('第一节：架构概览') },
      { level: 3, text: '1.1 关键设计', id: buildHeadingIdFromText('1.1 关键设计') },
    ]);
  });
});

describe('PreRenderedArticle', () => {
  it('renders pre-rendered HTML and copies sibling code text on data-code-copy="1" click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const html = `
      <h2 id="intro">简介</h2>
      <div class="code-block-wrapper">
        <div class="code-header">
          <button type="button" class="code-copy-btn" data-code-copy="1">📋 复制</button>
        </div>
        <pre><code class="language-python">print("hello world")\n</code></pre>
      </div>
      <div class="mermaid-chart-container"><svg class="bm-mermaid-svg"><text>Flow</text></svg></div>
    `;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(PreRenderedArticle, { html }));
    });

    expect(container.querySelector('#intro')?.textContent).toBe('简介');
    expect(container.querySelector('svg.bm-mermaid-svg')).not.toBeNull();

    const copyBtn = container.querySelector<HTMLButtonElement>('[data-code-copy="1"]');
    expect(copyBtn).not.toBeNull();

    await act(async () => {
      copyBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith('print("hello world")');

    await act(async () => root.unmount());
    container.remove();
  });

  it('injects visible zoom buttons on images and Mermaid SVGs and opens zoomable MediaLightbox', async () => {
    const html = `
      <figure><img src="https://example.com/demo.svg" alt="闭环架构图" /></figure>
      <div class="mermaid-chart-container"><svg class="bm-mermaid-svg" viewBox="0 0 1200 140"><defs><marker id="bm-d1-arrow"></marker></defs><path marker-end="url(#bm-d1-arrow)" /><text>10Hz 闭环</text></svg></div>
    `;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(PreRenderedArticle, { html }));
    });

    const imgZoomBtn = container.querySelector<HTMLButtonElement>('[data-media-zoom="img"]');
    const svgZoomBtn = container.querySelector<HTMLButtonElement>('[data-media-zoom="svg"]');
    expect(imgZoomBtn).not.toBeNull();
    expect(svgZoomBtn).not.toBeNull();

    // 点击 Mermaid 图表「放大查看」按钮 -> 弹出灯箱且 SVG id 加上 lb- 前缀防冲突
    await act(async () => {
      svgZoomBtn?.click();
    });

    const svgDialog = document.body.querySelector<HTMLElement>('[data-testid="media-lightbox"]');
    expect(svgDialog).not.toBeNull();
    expect(svgDialog?.querySelector('svg #lb-bm-d1-arrow')).not.toBeNull();

    // 测试灯箱放大/缩小按钮
    const zoomInBtn = svgDialog?.querySelector<HTMLButtonElement>('button[aria-label="放大"]');
    const resetBtn = svgDialog?.querySelector<HTMLButtonElement>('button[aria-label="重置缩放"]');
    const beforePct = resetBtn?.textContent;
    await act(async () => {
      zoomInBtn?.click();
    });
    expect(resetBtn?.textContent).not.toBe(beforePct);

    // 按 ESC 关闭灯箱
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.body.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // 点击图片「放大」按钮 -> 弹出图片灯箱
    await act(async () => {
      imgZoomBtn?.click();
    });
    const imgDialog = document.body.querySelector<HTMLElement>('[data-testid="media-lightbox"]');
    expect(imgDialog).not.toBeNull();
    expect(imgDialog?.querySelector('img')?.getAttribute('src')).toBe('https://example.com/demo.svg');

    // 点击关闭按钮关闭
    const closeBtn = imgDialog?.querySelector<HTMLButtonElement>('button[aria-label="关闭预览"]');
    await act(async () => {
      closeBtn?.click();
    });
    expect(document.body.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });
});
