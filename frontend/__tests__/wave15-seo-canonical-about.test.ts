import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../contexts/SiteBootstrapContext', () => ({
  useSiteBootstrap: () => ({
    settings: {
      site_title: 'DevLog',
      site_description: 'AI 与大模型实战笔记',
      admin_bio: '专注强化学习、训练动力学与单机高可靠 AI 系统工程。',
      contact: {
        github: 'https://github.com/qianxi-00/My_Blog',
      },
    },
    articles: [],
    hotspots: [],
    tags: [],
    counts: {
      articles: 62,
      hotspots: 1120,
      curriculum_lessons: 56,
      prompts: 40,
    },
    loading: false,
  }),
}));

import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import AboutPlatform, { V6_MILESTONE_PILLARS } from '../pages/AboutPlatform';
import WeeklyBriefings, {
  BriefingIssue,
  BriefingIssuesResponse,
  escapeBriefingHtml,
  formatBriefingEmailHtml,
  formatBriefingImMessage,
} from '../pages/WeeklyBriefings';
import {
  DEFAULT_SITE_DESCRIPTION,
  DEFAULT_SITE_ORIGIN,
  DEFAULT_SITE_TITLE,
  applyPageMeta,
  buildCanonicalUrl,
  usePageMeta,
} from '../utils/pageMeta';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeBriefingIssue(overrides?: Partial<BriefingIssue>): BriefingIssue {
  return {
    issue_number: 15,
    issue_code: 'ISSUE #15',
    week_key: '2026-W51',
    iso_year: 2026,
    iso_week: 51,
    title: 'DevLog AI Engineering Briefing · 第 #15 期',
    editorial_dek: '覆盖 PD 分离推理、投机解码与零拷贝 ETag 304 架构演进。',
    week_start: '2026-12-14',
    week_end: '2026-12-20',
    date_range_label: '2026.12.14 — 2026.12.20',
    lead_story: {
      item_key: 'article:201',
      id: 201,
      kind: 'article',
      title: 'PD 分离推理架构与 KV-Cache 跨机传输实测',
      slug: 'pd-disagg-kv',
      summary: '量化 Prefill/Decode 解耦下的带宽瓶颈、RDMA 拓扑与尾延迟改善。',
      url: '/articles/201',
      category: 'AI基础设施',
      domain: 'AI基础设施',
      tags: ['PD分离', 'KV-Cache'],
      word_count: 8200,
      read_time_minutes: 16,
      review_score: 96,
      is_pinned: true,
      is_hall_of_fame: true,
      editorial_badge: '镇刊深读',
    },
    originals: [
      {
        item_key: 'article:202',
        id: 202,
        kind: 'article',
        title: 'Weak ETag 304 与 SQLite data_version 零拷贝缓存',
        slug: 'weak-etag-sqlite',
        summary: '单机百万级读吞吐下的极简缓存失效协议。',
        url: '/articles/202',
        category: 'AI基础设施',
        domain: 'AI基础设施',
        tags: ['ETag', 'SQLite'],
        word_count: 5400,
        read_time_minutes: 12,
        review_score: 90,
        is_pinned: false,
        is_hall_of_fame: true,
        editorial_badge: '原创深读',
      },
    ],
    frontier_picks: [
      {
        item_key: 'hotspot:601',
        id: 601,
        kind: 'hotspot',
        title: 'MTP 与 EAGLE 树状投机解码加速比拆解',
        slug: 'mtp-eagle',
        summary: '分析接收率与草稿头深度对 Decode 吞吐的帕累托边界。',
        url: '/hotspots/601',
        category: 'AI模型',
        domain: 'AI模型',
        tags: ['MTP', 'EAGLE'],
        word_count: 6800,
        read_time_minutes: 15,
        review_score: 94,
        heat_score: 98,
        is_pinned: false,
        is_hall_of_fame: true,
        editorial_badge: '94 分殿堂精读',
      },
      {
        item_key: 'hotspot:602',
        id: 602,
        kind: 'hotspot',
        title: 'Radix 前缀共享在多轮 Agent 中的显存回收策略',
        slug: 'radix-prefix-agent',
        summary: '对比 LRU 驱逐与引用计数锁定策略。',
        url: '/hotspots/602',
        category: 'AI应用',
        domain: 'AI应用',
        tags: ['Radix', 'Agent'],
        word_count: 6100,
        read_time_minutes: 14,
        review_score: 92,
        heat_score: 95,
        is_pinned: false,
        is_hall_of_fame: true,
        editorial_badge: '92 分殿堂精读',
      },
      {
        item_key: 'hotspot:603',
        id: 603,
        kind: 'hotspot',
        title: 'FP8 与 NF4/BitNet 全精度量化精度-吞吐权衡',
        slug: 'quant-tradeoffs',
        summary: '在长上下文评测集上的 PPL 与吞吐对比。',
        url: '/hotspots/603',
        category: 'AI基础设施',
        domain: 'AI基础设施',
        tags: ['FP8', 'Quantization'],
        word_count: 5900,
        read_time_minutes: 13,
        review_score: 89,
        heat_score: 91,
        is_pinned: false,
        is_hall_of_fame: false,
        editorial_badge: '89 分精读',
      },
      {
        item_key: 'hotspot:604',
        id: 604,
        kind: 'hotspot',
        title: '超过五条上限的第六篇备选条目',
        slug: 'sixth-item',
        summary: '不应出现在 IM 晨报 Top 5 核心看点中。',
        url: '/hotspots/604',
        category: 'AI行业',
        domain: 'AI行业',
        tags: ['Industry'],
        word_count: 4200,
        read_time_minutes: 10,
        review_score: 82,
        heat_score: 80,
        is_pinned: false,
        is_hall_of_fame: false,
        editorial_badge: '82 分精选',
      },
    ],
    domain_highlights: [
      {
        domain: 'AI模型',
        english_label: 'Models & Reasoning',
        tagline: '前沿推理模型与投机解码',
        count: 1,
        items: [
          {
            item_key: 'hotspot:601',
            id: 601,
            kind: 'hotspot',
            title: 'MTP 与 EAGLE 树状投机解码加速比拆解',
            slug: 'mtp-eagle',
            summary: '分析接收率与草稿头深度对 Decode 吞吐的帕累托边界。',
            url: '/hotspots/601',
            category: 'AI模型',
            domain: 'AI模型',
            tags: ['MTP', 'EAGLE'],
            word_count: 6800,
            read_time_minutes: 15,
            review_score: 94,
            is_pinned: false,
            is_hall_of_fame: true,
            editorial_badge: '94 分殿堂精读',
          },
        ],
      },
    ],
    forum_discussions: [
      {
        id: 99,
        title: '单机 Weak ETag 304 能否替代 Redis 热点缓存？',
        url: '/forum/99',
        category: '架构思辨',
        thread_kind: 'debate',
        author_nickname: '千禧',
        reply_count: 12,
        view_count: 420,
        like_count: 27,
        is_featured: true,
        is_solved: true,
      },
    ],
    top_tags: [
      { name: 'PD分离', count: 4, weight: 5 },
      { name: 'ETag304', count: 3, weight: 4 },
    ],
    stats: {
      curated_count: 6,
      total_published_in_week: 28,
      original_count: 2,
      curated_original_count: 2,
      hotspot_count: 26,
      curated_hotspot_count: 4,
      hall_of_fame_count: 3,
      forum_count: 1,
      curated_forum_count: 1,
      avg_review_score: 91.2,
      estimated_word_count: 36600,
      estimated_word_label: '3.7 万字',
      estimated_read_minutes: 76,
    },
    ...overrides,
  };
}

function makeIssuesResponse(issue: BriefingIssue): BriefingIssuesResponse {
  return {
    summary: {
      total_issues: 1,
      returned_issues: 1,
      latest_issue_number: issue.issue_number,
      latest_week_key: issue.week_key,
      total_curated_items: issue.stats.curated_count,
      total_hall_of_fame_papers: issue.stats.hall_of_fame_count,
      total_original_articles: issue.stats.original_count,
      total_forum_discussions: issue.stats.forum_count,
      total_estimated_words: issue.stats.estimated_word_count,
      total_estimated_words_label: issue.stats.estimated_word_label,
    },
    issues: [issue],
    generated_at: '2026-12-19T18:00:00Z',
  };
}

describe('Wave 15 pageMeta.ts: dynamic Canonical, OpenGraph, Twitter Card & SSR safety', () => {
  const originalTitle = document.title;

  beforeEach(() => {
    document.head.innerHTML = '';
    document.title = DEFAULT_SITE_TITLE;
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (typeof document !== 'undefined') {
      document.title = originalTitle;
    }
  });

  it('normalizes canonical URLs, strips tracking params & hashes, and preserves semantic query params', () => {
    expect(buildCanonicalUrl('/about/')).toBe(`${DEFAULT_SITE_ORIGIN}/about`);
    expect(buildCanonicalUrl('//articles//42/?utm_source=wechat&utm_medium=social&fbclid=abc#sec1')).toBe(
      `${DEFAULT_SITE_ORIGIN}/articles/42`,
    );
    expect(
      buildCanonicalUrl('/briefings?utm_campaign=w15&issue=2026-W51&gclid=xyz&spm=a1&ref=feed'),
    ).toBe(`${DEFAULT_SITE_ORIGIN}/briefings?issue=2026-W51`);
    expect(buildCanonicalUrl('/')).toBe(`${DEFAULT_SITE_ORIGIN}/`);
    expect(buildCanonicalUrl('javascript:alert(1)')).toBe(`${DEFAULT_SITE_ORIGIN}/`);
  });

  it('dynamically creates, updates, and restores canonical, og:* and twitter:* tags via applyPageMeta', () => {
    const cleanup = applyPageMeta({
      title: '架构宣言',
      description: 'DevLog v6 全景架构蓝图与双 AST 防线。',
      canonicalPath: '/about/?utm_source=test',
    });

    expect(document.title).toBe('架构宣言 · DevLog');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/about',
    );
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
      'DevLog v6 全景架构蓝图与双 AST 防线。',
    );
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      '架构宣言 · DevLog',
    );
    expect(
      document.head.querySelector('meta[property="og:description"]')?.getAttribute('content'),
    ).toBe('DevLog v6 全景架构蓝图与双 AST 防线。');
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/about',
    );
    expect(document.head.querySelector('meta[name="twitter:title"]')?.getAttribute('content')).toBe(
      '架构宣言 · DevLog',
    );
    expect(
      document.head.querySelector('meta[name="twitter:description"]')?.getAttribute('content'),
    ).toBe('DevLog v6 全景架构蓝图与双 AST 防线。');

    cleanup();
    expect(document.title).toBe(DEFAULT_SITE_TITLE);
    // Tags that did not exist before mounting are cleanly removed on restore
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    expect(document.head.querySelector('meta[property="og:url"]')).toBeNull();
    expect(document.head.querySelector('meta[name="twitter:title"]')).toBeNull();
  });

  it('updates head metadata smoothly across route changes in usePageMeta and restores baseline on unmount', async () => {
    const descMeta = document.createElement('meta');
    descMeta.setAttribute('name', 'description');
    descMeta.setAttribute('content', DEFAULT_SITE_DESCRIPTION);
    document.head.appendChild(descMeta);

    const Probe: React.FC<{ title: string; description: string; path: string }> = ({
      title,
      description,
      path: routePath,
    }) => {
      usePageMeta({ title, description, canonicalPath: routePath });
      return React.createElement('div', null, title);
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(Probe, {
          title: '论文详情 A',
          description: '第一篇描述',
          path: '/hotspots/101?utm_source=twitter',
        }),
      );
    });
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/hotspots/101',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/hotspots/101',
    );
    expect(document.head.querySelector('meta[name="twitter:title"]')?.getAttribute('content')).toBe(
      '论文详情 A · DevLog',
    );

    // Switch route & title without unmounting
    await act(async () => {
      root.render(
        React.createElement(Probe, {
          title: '精读周刊 #15',
          description: '第二篇描述',
          path: '/briefings?issue=2026-W51&fbclid=xyz',
        }),
      );
    });
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/briefings?issue=2026-W51',
    );
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      '精读周刊 #15 · DevLog',
    );
    expect(
      document.head.querySelector('meta[name="twitter:description"]')?.getAttribute('content'),
    ).toBe('第二篇描述');

    // Unmount restores baseline description & cleans newly inserted tags
    await act(async () => {
      root.unmount();
    });
    host.remove();
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
      DEFAULT_SITE_DESCRIPTION,
    );
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });

  it('no-ops safely when document and window are unavailable (SSR)', () => {
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('window', undefined);

    expect(buildCanonicalUrl()).toBe(`${DEFAULT_SITE_ORIGIN}/`);
    expect(buildCanonicalUrl('/observatory?utm_source=ssr')).toBe(
      `${DEFAULT_SITE_ORIGIN}/observatory`,
    );
    const cleanup = applyPageMeta({ title: 'SSR Test', description: 'Safe no-op' });
    expect(typeof cleanup).toBe('function');
    expect(() => cleanup()).not.toThrow();
  });
});

describe('Wave 15 AboutPlatform.tsx: DevLog v6 manifesto & zero-leakage security guard', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    document.head.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('renders DevLog v6 milestones (Weak ETag 304, 16-module matrix, Dual AST guards) and sets canonical /about', async () => {
    expect(V6_MILESTONE_PILLARS).toHaveLength(3);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/about'] },
          React.createElement(ToastProvider, null, React.createElement(AboutPlatform)),
        ),
      );
    });

    const panelText = host.querySelector('[data-testid="v6-milestones-panel"]')?.textContent || '';
    expect(panelText).toContain('HTTP Weak ETag 304');
    expect(panelText).toContain('PRAGMA data_version');
    expect(panelText).toContain('mtime_ns');
    expect(panelText).toContain('16 大极客科研生态矩阵');
    expect(panelText).toContain('8 透镜大模型机理显微镜');
    expect(panelText).toContain('PD 分离');
    expect(panelText).toContain('80 词条概念血缘词典');
    expect(panelText).toContain('Overleaf LaTeX booktabs');
    expect(panelText).toContain('Zotero .ris');
    expect(panelText).toContain('61 页 React Rules-of-Hooks #310');
    expect(panelText).toContain('qianxi-agent-sandbox');

    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/about',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/about',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('keeps ZERO IPv4 literals, internal ports, private paths, or secret env names in AboutPlatform.tsx', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/AboutPlatform.tsx'), 'utf-8');
    expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    expect(src).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
  });
});

describe('Wave 15 WeeklyBriefings.tsx: Feishu/Slack IM digest & XSS-safe standalone HTML newsletter', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    document.head.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('formats concise Top-5 IM morning briefing with scores and direct absolute URLs', () => {
    const issue = makeBriefingIssue();
    const msg = formatBriefingImMessage(issue, 'https://blog.qianxi7988.me');

    expect(msg).toContain('DevLog AI 团队晨报 | ISSUE #15');
    expect(msg).toContain('1. [96分殿堂] PD 分离推理架构与 KV-Cache 跨机传输实测');
    expect(msg).toContain('https://blog.qianxi7988.me/articles/201');
    expect(msg).toContain('MTP 与 EAGLE 树状投机解码加速比拆解');
    expect(msg).toContain('https://blog.qianxi7988.me/hotspots/601');
    expect(msg).toContain('https://blog.qianxi7988.me/hotspots/603');
    // Strictly capped at 5 core highlights
    expect(msg).not.toContain('超过五条上限的第六篇备选条目');
    expect(msg).not.toContain('6. ');
    expect(msg).toContain('https://blog.qianxi7988.me/briefings?issue=2026-W51');
  });

  it('strictly escapes XSS payloads and blocks dangerous URL schemes in standalone HTML email export', () => {
    expect(escapeBriefingHtml('<script>x("1") & \'2\'</script>')).toBe(
      '&lt;script&gt;x(&quot;1&quot;) &amp; &#39;2&#39;&lt;/script&gt;',
    );

    const maliciousIssue = makeBriefingIssue({
      title: '周刊 <script>evil()</script>',
      editorial_dek: '<img src=x onerror="steal()"> 导语',
      lead_story: {
        ...makeBriefingIssue().lead_story!,
        title: '标题" onclick="boom()',
        summary: '<svg/onload=bad()>',
        url: 'javascript:bad()',
      },
      forum_discussions: [
        {
          id: 1,
          title: '<b>论坛注入</b>',
          url: 'data:text/html,<script>x</script>',
          category: '安全"><script>',
          thread_kind: 'debate',
          author_nickname: 'Tester <1>',
          reply_count: 1,
          view_count: 2,
          like_count: 3,
          is_featured: false,
          is_solved: false,
        },
      ],
    });

    const html = formatBriefingEmailHtml(maliciousIssue, 'https://blog.qianxi7988.me');

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).not.toContain('<script>evil()</script>');
    expect(html).not.toContain('<img src=x onerror=');
    expect(html).not.toContain('onclick="boom()"');
    expect(html).not.toContain('<svg/onload=bad()>');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="data:');
    expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=&quot;steal()&quot;&gt;');
    expect(html).toContain('标题&quot; onclick=&quot;boom()');
    expect(html).toContain('Tester &lt;1&gt;');
  });

  it('copies IM morning briefing and downloads standalone HTML email via UI buttons with Toast feedback', async () => {
    const issue = makeBriefingIssue();
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: makeIssuesResponse(issue) } as never);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const createObjectUrlMock = vi.fn(() => 'blob:devlog-html-email');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectUrlMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectUrlMock,
    });

    const clickedDownloads: string[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clickedDownloads.push(this.download);
      });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/briefings?issue=2026-W51'] },
          React.createElement(ToastProvider, null, React.createElement(WeeklyBriefings)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const imBtn = host.querySelector('[data-testid="copy-briefing-im"]') as HTMLButtonElement;
    expect(imBtn).not.toBeNull();
    await act(async () => {
      imBtn.click();
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('DevLog AI 团队晨报 | ISSUE #15');
    expect(document.body.textContent).toContain('团队 IM 晨报');

    const htmlBtn = host.querySelector('[data-testid="download-briefing-html"]') as HTMLButtonElement;
    expect(htmlBtn).not.toBeNull();
    await act(async () => {
      htmlBtn.click();
    });
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(clickedDownloads).toEqual(['devlog-briefing-2026-w51.html']);
    expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:devlog-html-email');
    expect(clickSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});
