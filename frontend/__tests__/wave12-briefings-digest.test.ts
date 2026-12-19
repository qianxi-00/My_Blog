import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import WeeklyBriefings, {
  BRIEFING_AUDIO_RATES,
  BriefingIssue,
  BriefingIssuesResponse,
  buildBriefingAudioScript,
  estimateBriefingAudioMinutes,
  extractArchiveHotKeywords,
  issueMatchesArchiveQuery,
} from '../pages/WeeklyBriefings';
import CustomDigest, {
  buildFeedPollingSnippet,
  buildReaderDeepLinks,
} from '../pages/CustomDigest';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeSampleIssuesResponse(): BriefingIssuesResponse {
  const issue14: BriefingIssue = {
    issue_number: 14,
    issue_code: 'ISSUE #14',
    week_key: '2026-W51',
    iso_year: 2026,
    iso_week: 51,
    title: 'DevLog AI Engineering Briefing · 第 #14 期',
    editorial_dek:
      '本期镇刊由原创长文《DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析》领衔，横跨 AI基础设施与 AI应用两大方向。',
    week_start: '2026-12-14',
    week_end: '2026-12-20',
    date_range_label: '2026.12.14 — 2026.12.20',
    lead_story: {
      item_key: 'article:101',
      id: 101,
      kind: 'article',
      title: 'DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析',
      slug: 'deepseek-v41-mla',
      summary: '从 HBM 带宽墙量化 MLA 矩阵吸收收益与 Decode 加速上限。',
      url: '/articles/101',
      category: 'AI基础设施',
      domain: 'AI基础设施',
      topic_tag: null,
      series_key: null,
      series_title: null,
      tags: ['MLA', 'DeepSeek', 'vLLM'],
      word_count: 8600,
      read_time_minutes: 18,
      review_score: null,
      heat_score: null,
      view_count: 4200,
      like_count: 160,
      is_pinned: true,
      is_hall_of_fame: false,
      editorial_badge: '本期镇刊原创',
      published_at: '2026-12-16T10:00:00Z',
    },
    originals: [],
    frontier_picks: [],
    domain_highlights: [
      {
        domain: 'AI基础设施',
        english_label: 'Systems, Kernels & Inference Infra',
        tagline: '推理引擎与 GPU 算子内核',
        count: 1,
        items: [
          {
            item_key: 'hotspot:501',
            id: 501,
            kind: 'hotspot',
            title: 'FlashMLA-3 内核分块与 FP8 稀疏注意力加速实测',
            slug: 'flashmla-3',
            summary: '在 H800 上实现 1.9x Decode 吞吐提升。',
            url: '/hotspots/501',
            category: 'AI基础设施',
            domain: 'AI基础设施',
            topic_tag: '推理与部署',
            tags: ['FlashMLA', 'FP8'],
            word_count: 7400,
            read_time_minutes: 17,
            review_score: 95,
            heat_score: 96.5,
            is_pinned: false,
            is_hall_of_fame: true,
            editorial_badge: '95 分殿堂精读',
            published_at: '2026-12-16T08:00:00Z',
          },
        ],
      },
      {
        domain: 'AI应用',
        english_label: 'Agents & Retrieval',
        tagline: '智能体编排与超图检索',
        count: 1,
        items: [
          {
            item_key: 'hotspot:502',
            id: 502,
            kind: 'hotspot',
            title: 'Agentic-SAG2：零向量超图多跳检索架构论文精读',
            slug: 'agentic-sag2',
            summary: '基于 BM25 与超图结构替代稠密向量库。',
            url: '/hotspots/502',
            category: 'AI应用',
            domain: 'AI应用',
            topic_tag: 'Agent与工具',
            tags: ['SAG2', 'BM25'],
            word_count: 6200,
            read_time_minutes: 14,
            review_score: 92,
            heat_score: 94.0,
            is_pinned: false,
            is_hall_of_fame: true,
            editorial_badge: '92 分殿堂精读',
            published_at: '2026-12-16T06:00:00Z',
          },
        ],
      },
    ],
    forum_discussions: [],
    top_tags: [
      { name: '推理与部署', count: 5, weight: 5 },
      { name: 'SAG2', count: 3, weight: 4 },
    ],
    stats: {
      curated_count: 3,
      total_published_in_week: 24,
      original_count: 1,
      curated_original_count: 1,
      hotspot_count: 23,
      curated_hotspot_count: 2,
      hall_of_fame_count: 2,
      forum_count: 0,
      curated_forum_count: 0,
      avg_review_score: 93.5,
      estimated_word_count: 22200,
      estimated_word_label: '2.2 万字',
      estimated_read_minutes: 49,
    },
  };

  const issue13: BriefingIssue = {
    issue_number: 13,
    issue_code: 'ISSUE #13',
    week_key: '2026-W50',
    iso_year: 2026,
    iso_week: 50,
    title: 'DevLog AI Engineering Briefing · 第 #13 期',
    editorial_dek: '本期聚焦 SGLang RadixAttention 前缀树缓存原理与多轮推理优化。',
    week_start: '2026-12-07',
    week_end: '2026-12-13',
    date_range_label: '2026.12.07 — 2026.12.13',
    lead_story: {
      item_key: 'hotspot:490',
      id: 490,
      kind: 'hotspot',
      title: 'SGLang RadixAttention 前缀树缓存原理',
      slug: 'sglang-radix',
      summary: '前缀复用将多轮 Agent 推理 TTFT 降低 60%。',
      url: '/hotspots/490',
      category: 'AI基础设施',
      domain: 'AI基础设施',
      topic_tag: '推理与部署',
      tags: ['SGLang', 'KV-Cache'],
      word_count: 6400,
      read_time_minutes: 15,
      review_score: 94,
      heat_score: 95.0,
      is_pinned: false,
      is_hall_of_fame: true,
      editorial_badge: '镇刊 · 94分殿堂论文',
      published_at: '2026-12-09T10:00:00Z',
    },
    originals: [],
    frontier_picks: [],
    domain_highlights: [],
    forum_discussions: [],
    top_tags: [
      { name: 'SGLang', count: 4, weight: 5 },
      { name: '推理与部署', count: 2, weight: 4 },
    ],
    stats: {
      curated_count: 1,
      total_published_in_week: 12,
      original_count: 0,
      curated_original_count: 0,
      hotspot_count: 12,
      curated_hotspot_count: 1,
      hall_of_fame_count: 1,
      forum_count: 0,
      curated_forum_count: 0,
      avg_review_score: 94.0,
      estimated_word_count: 6400,
      estimated_word_label: '6,400 字',
      estimated_read_minutes: 15,
    },
  };

  return {
    summary: {
      total_issues: 2,
      returned_issues: 2,
      latest_issue_number: 14,
      latest_week_key: '2026-W51',
      total_curated_items: 4,
      total_hall_of_fame_papers: 3,
      total_original_articles: 1,
      total_forum_discussions: 0,
      total_estimated_words: 28600,
      total_estimated_words_label: '2.9 万字',
    },
    issues: [issue14, issue13],
    generated_at: '2026-12-19T16:26:00Z',
  };
}

function setNativeInputValue(el: HTMLInputElement, val: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, val);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Wave 12 pure helpers: WeeklyBriefings audio script & archive search + CustomDigest readers & code snippets', () => {
  it('builds sequential audio briefing script covering intro, lead story, and domain breakthroughs', () => {
    const sample = makeSampleIssuesResponse();
    const segments = buildBriefingAudioScript(sample.issues[0]);

    expect(BRIEFING_AUDIO_RATES).toEqual([1, 1.25, 1.5]);
    expect(segments.length).toBe(5);
    expect(segments[0].label).toBe('本期导语');
    expect(segments[0].text).toContain('第 14 期');
    expect(segments[1].label).toBe('镇刊深读');
    expect(segments[1].text).toContain('DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析');
    expect(segments[1].text).toContain('HBM 带宽墙');
    expect(segments[2].label).toBe('AI基础设施突破');
    expect(segments[2].text).toContain('FlashMLA-3');
    expect(segments[3].label).toBe('AI应用突破');
    expect(segments[3].text).toContain('Agentic-SAG2');
    expect(segments[4].label).toBe('晨报结语');

    expect(estimateBriefingAudioMinutes([], 1)).toBe(0);
    expect(estimateBriefingAudioMinutes(segments, 1)).toBeGreaterThanOrEqual(1);
    expect(estimateBriefingAudioMinutes(segments, 1.5)).toBeLessThanOrEqual(
      estimateBriefingAudioMinutes(segments, 1),
    );
  });

  it('filters archive issues across keywords and extracts deduplicated hot keywords', () => {
    const { issues } = makeSampleIssuesResponse();

    expect(issueMatchesArchiveQuery(issues[0], '')).toBe(true);
    expect(issueMatchesArchiveQuery(issues[0], 'FlashMLA FP8')).toBe(true);
    expect(issueMatchesArchiveQuery(issues[0], 'sglang')).toBe(false);
    expect(issueMatchesArchiveQuery(issues[1], 'SGLang 2026-W50')).toBe(true);

    const hotKeywords = extractArchiveHotKeywords(issues, 4);
    expect(hotKeywords[0]).toEqual({ name: '推理与部署', count: 7 });
    expect(hotKeywords.map((k) => k.name)).toContain('SGLang');
    expect(hotKeywords.map((k) => k.name)).toContain('SAG2');
  });

  it('builds one-click reader deep links (Follow/Feedly/Inoreader/NetNewsWire) and cURL/Python polling snippets', () => {
    const rssUrl = 'https://blog.qianxi7988.me/api/v1/feeds/custom.xml?min_score=90&categories=AI%E6%A8%A1%E5%9E%8B';
    const jsonUrl = 'https://blog.qianxi7988.me/api/v1/feeds/custom.json?min_score=90';

    const links = buildReaderDeepLinks(rssUrl);
    expect(links.map((l) => l.id)).toEqual(['follow', 'feedly', 'inoreader', 'netnewswire']);

    const byId = Object.fromEntries(links.map((l) => [l.id, l]));
    expect(byId.follow.href).toBe(`follow://add?url=${encodeURIComponent(rssUrl)}`);
    expect(byId.follow.externalWeb).toBe(false);
    expect(byId.feedly.href).toBe(
      `https://feedly.com/i/subscription/feed/${encodeURIComponent(rssUrl)}`,
    );
    expect(byId.feedly.externalWeb).toBe(true);
    expect(byId.inoreader.href).toBe(
      `https://www.inoreader.com/?add_feed=${encodeURIComponent(rssUrl)}`,
    );
    expect(byId.netnewswire.href).toBe(`feed:${rssUrl}`);
    expect(byId.netnewswire.externalWeb).toBe(false);

    const curlCode = buildFeedPollingSnippet(jsonUrl, 'curl');
    expect(curlCode).toContain('curl -sSL');
    expect(curlCode).toContain(jsonUrl);
    expect(curlCode).toContain('jq');

    const pyCode = buildFeedPollingSnippet(jsonUrl, 'python');
    expect(pyCode).toContain('urllib.request');
    expect(pyCode).toContain(jsonUrl);
    expect(pyCode).toContain('feed.get("items", [])');
  });
});

describe('Wave 12 UI integration: WeeklyBriefings speechSynthesis & archive filter + CustomDigest readers & snippets', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('plays, chains, pauses, resumes, changes speed, cancels on unmount, and filters archive in WeeklyBriefings', async () => {
    const sample = makeSampleIssuesResponse();
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: sample } as never);

    const spokenUtterances: Array<{
      text: string;
      lang: string;
      rate: number;
      onend: (() => void) | null;
      onerror: ((ev: Event) => void) | null;
    }> = [];

    class MockSpeechSynthesisUtterance {
      text: string;
      lang = '';
      rate = 1;
      onend: (() => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    const speakMock = vi.fn((u: MockSpeechSynthesisUtterance) => {
      spokenUtterances.push(u);
    });
    const pauseMock = vi.fn();
    const resumeMock = vi.fn();
    const cancelMock = vi.fn();

    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: MockSpeechSynthesisUtterance,
    });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: speakMock,
        pause: pauseMock,
        resume: resumeMock,
        cancel: cancelMock,
      },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/briefings'] },
          React.createElement(ToastProvider, null, React.createElement(WeeklyBriefings)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Start audio morning briefing
    const playBtn = host.querySelector('[data-testid="briefing-audio-play-btn"]') as HTMLButtonElement;
    expect(playBtn).not.toBeNull();
    expect(playBtn.textContent).toContain('听本期周刊语音简报');

    await act(async () => {
      playBtn.click();
    });
    expect(speakMock).toHaveBeenCalledTimes(1);
    expect(spokenUtterances[0].lang).toBe('zh-CN');
    expect(spokenUtterances[0].rate).toBe(1);
    expect(spokenUtterances[0].text).toContain('第 14 期');
    expect(playBtn.textContent).toContain('暂停播报');

    // Chain to segment 2 when segment 1 finishes
    await act(async () => {
      spokenUtterances[0].onend?.();
    });
    expect(speakMock).toHaveBeenCalledTimes(2);
    expect(spokenUtterances[1].text).toContain('DeepSeek-V4.1');

    // Switch playback rate to 1.5x while playing -> replays active segment at 1.5x
    const rate15Btn = host.querySelector('[data-audio-rate="1.5"]') as HTMLButtonElement;
    expect(rate15Btn).not.toBeNull();
    await act(async () => {
      rate15Btn.click();
    });
    expect(speakMock).toHaveBeenCalledTimes(3);
    expect(spokenUtterances[2].rate).toBe(1.5);

    // Pause & Resume
    await act(async () => {
      playBtn.click();
    });
    expect(pauseMock).toHaveBeenCalledTimes(1);
    expect(playBtn.textContent).toContain('继续播报');

    await act(async () => {
      playBtn.click();
    });
    expect(resumeMock).toHaveBeenCalledTimes(1);
    expect(playBtn.textContent).toContain('暂停播报');

    // 2. Cross-issue archive keyword & hot-keyword quick filter
    const searchInput = host.querySelector('[data-testid="archive-search-input"]') as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    await act(async () => {
      setNativeInputValue(searchInput, 'SGLang');
    });
    expect(host.querySelector('[data-select-issue="2026-W50"]')).not.toBeNull();
    expect(host.querySelector('[data-select-issue="2026-W51"]')).toBeNull();

    const clearBtn = host.querySelector('[data-testid="archive-search-clear"]') as HTMLButtonElement;
    await act(async () => {
      clearBtn.click();
    });
    expect(host.querySelector('[data-select-issue="2026-W51"]')).not.toBeNull();
    expect(host.querySelector('[data-select-issue="2026-W50"]')).not.toBeNull();

    // Hot keyword quick filter chip
    const sglangChip = host.querySelector('[data-archive-hotword="SGLang"]') as HTMLButtonElement;
    expect(sglangChip).not.toBeNull();
    await act(async () => {
      sglangChip.click();
    });
    expect(host.querySelector('[data-select-issue="2026-W50"]')).not.toBeNull();
    expect(host.querySelector('[data-select-issue="2026-W51"]')).toBeNull();

    // 3. Unmount automatically calls speechSynthesis.cancel()
    const cancelCountBeforeUnmount = cancelMock.mock.calls.length;
    await act(async () => {
      root.unmount();
    });
    expect(cancelMock.mock.calls.length).toBeGreaterThan(cancelCountBeforeUnmount);
  });

  it('renders reader deep-link buttons and switchable/copyable cURL & Python Agent snippets in CustomDigest', async () => {
    vi.spyOn(api, 'get').mockImplementation((url: string) => {
      if (url === '/hotspots/meta') {
        return Promise.resolve({
          data: { category_counts: [], topic_tag_counts: [] },
        }) as never;
      }
      if (url === '/hotspots/learning-paths') {
        return Promise.resolve({ data: { tracks: [] } }) as never;
      }
      return Promise.resolve({
        data: {
          version: 'https://jsonfeed.org/version/1.1',
          title: 'DevLog Custom Digest',
          home_page_url: 'https://blog.qianxi7988.me',
          feed_url: 'https://blog.qianxi7988.me/api/v1/feeds/custom.json?min_score=88',
          description: 'Custom digest',
          items: [],
          _devlog_meta: { total_items: 0, filter_summary: '≥88分' },
        },
      }) as never;
    });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/digest?min_score=90'] },
          React.createElement(ToastProvider, null, React.createElement(CustomDigest)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Reader deep-link buttons reflect custom RSS URL
    const followLink = host.querySelector('[data-reader-link="follow"]') as HTMLAnchorElement;
    const feedlyLink = host.querySelector('[data-reader-link="feedly"]') as HTMLAnchorElement;
    const inoreaderLink = host.querySelector('[data-reader-link="inoreader"]') as HTMLAnchorElement;
    const nnwLink = host.querySelector('[data-reader-link="netnewswire"]') as HTMLAnchorElement;

    expect(followLink?.getAttribute('href')).toMatch(/^follow:\/\/add\?url=.*min_score%3D90/);
    expect(feedlyLink?.getAttribute('href')).toMatch(
      /^https:\/\/feedly\.com\/i\/subscription\/feed\/.*min_score%3D90/,
    );
    expect(inoreaderLink?.getAttribute('href')).toMatch(
      /^https:\/\/www\.inoreader\.com\/\?add_feed=.*min_score%3D90/,
    );
    expect(nnwLink?.getAttribute('href')).toMatch(/^feed:.*\/api\/v1\/feeds\/custom\.xml\?min_score=90/);

    // 2. Developer cURL / Python Agent code card switches cleanly & copies
    const codeBox = host.querySelector('[data-testid="developer-snippet-code"]');
    expect(codeBox?.textContent).toContain('curl -sSL');
    expect(codeBox?.textContent).toContain('min_score=90');

    const pyTab = host.querySelector('[data-snippet-tab="python"]') as HTMLButtonElement;
    expect(pyTab).not.toBeNull();
    await act(async () => {
      pyTab.click();
    });
    expect(codeBox?.textContent).toContain('import urllib.request');
    expect(codeBox?.textContent).toContain('min_score=90');

    const copyBtn = host.querySelector('[data-testid="copy-snippet-btn"]') as HTMLButtonElement;
    await act(async () => {
      copyBtn.click();
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('import urllib.request');

    await act(async () => {
      root.unmount();
    });
  });

  it('enforces React Error #310 Hooks-Order Guard on both WeeklyBriefings.tsx and CustomDigest.tsx', () => {
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SearchParams)\s*(?:<[^>]*>)?\s*\(/;

    for (const [relPath, compPattern] of [
      ['pages/WeeklyBriefings.tsx', /^const\s+WeeklyBriefings\s*:\s*React\.FC/],
      ['pages/CustomDigest.tsx', /^const\s+CustomDigest\s*:\s*React\.FC/],
    ] as const) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf-8');
      const lines = src.split(/\r?\n/);
      const compStart = lines.findIndex((line) => compPattern.test(line));
      expect(compStart).toBeGreaterThanOrEqual(0);

      let firstEarlyReturnLine = -1;
      for (let i = compStart + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^};/.test(line)) break;

        if (firstEarlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
          const snippet = lines.slice(i, i + 4).join('\n');
          if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
            firstEarlyReturnLine = i;
            continue;
          }
        }

        if (firstEarlyReturnLine !== -1 && HOOK_CALL_RE.test(line)) {
          throw new Error(
            `React Error #310 hazard in ${relPath}:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
          );
        }
      }
    }
  });
});
