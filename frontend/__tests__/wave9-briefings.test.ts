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
  BriefingIssue,
  BriefingIssuesResponse,
  formatBriefingMarkdown,
  formatBriefingWordsLabel,
  validateSubscriberEmail,
} from '../pages/WeeklyBriefings';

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
      '本期镇刊由原创长文《DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析》领衔；横跨 AI基础设施、AI应用 等 2 大前沿方向。',
    week_start: '2026-12-14',
    week_end: '2026-12-20',
    date_range_label: '2026.12.14 — 2026.12.20',
    lead_story: {
      item_key: 'article:101',
      id: 101,
      kind: 'article',
      title: 'DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析',
      slug: 'deepseek-v41-mla',
      summary: '从 HBM 带宽墙出发量化 MLA 矩阵吸收收益与 Decode 加速上限。',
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
    originals: [
      {
        item_key: 'article:101',
        id: 101,
        kind: 'article',
        title: 'DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析',
        slug: 'deepseek-v41-mla',
        summary: '从 HBM 带宽墙出发量化 MLA 矩阵吸收收益与 Decode 加速上限。',
        url: '/articles/101',
        category: 'AI基础设施',
        domain: 'AI基础设施',
        tags: ['MLA', 'DeepSeek', 'vLLM'],
        word_count: 8600,
        read_time_minutes: 18,
        is_pinned: true,
        is_hall_of_fame: false,
        editorial_badge: '镇刊原创',
        published_at: '2026-12-16T10:00:00Z',
      },
      {
        item_key: 'article:102',
        id: 102,
        kind: 'article',
        title: '从 PPO 到 GRPO：可验证奖励后训练工程实践',
        slug: 'ppo-to-grpo',
        summary: '无 Critic 组内相对优势收敛与超参复盘。',
        url: '/articles/102',
        category: 'AI模型',
        domain: 'AI模型',
        tags: ['GRPO', 'RLVR'],
        word_count: 5600,
        read_time_minutes: 14,
        is_pinned: false,
        is_hall_of_fame: false,
        editorial_badge: '原创深读',
        published_at: '2026-12-15T10:00:00Z',
      },
    ],
    frontier_picks: [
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
        series_key: 'llm-arch-inference',
        series_title: '大模型架构与高效推理',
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
      {
        item_key: 'hotspot:502',
        id: 502,
        kind: 'hotspot',
        title: 'Agentic-SAG2：零向量超图多跳检索架构论文精读',
        slug: 'agentic-sag2',
        summary: '基于 BM25 与超图结构替代传统稠密向量库。',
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
    domain_highlights: [
      {
        domain: 'AI基础设施',
        english_label: 'Systems, Kernels & Inference Infra',
        tagline: '推理引擎、GPU 算子内核、KV-Cache 与分布式系统',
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
            series_key: 'llm-arch-inference',
            series_title: '大模型架构与高效推理',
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
        english_label: 'Agents, Retrieval & Engineering Apps',
        tagline: '智能体编排、RAG/SAG2 检索、编程助手与具身应用',
        count: 1,
        items: [
          {
            item_key: 'hotspot:502',
            id: 502,
            kind: 'hotspot',
            title: 'Agentic-SAG2：零向量超图多跳检索架构论文精读',
            slug: 'agentic-sag2',
            summary: '基于 BM25 与超图结构替代传统稠密向量库。',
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
    forum_discussions: [
      {
        id: 88,
        title: '中小团队落地 SAG2 零向量检索 vs Milvus 的真实运维成本对比',
        url: '/forum/88',
        category: '工程架构思辨',
        thread_kind: 'debate',
        author_nickname: '架构师小李',
        reply_count: 18,
        view_count: 640,
        like_count: 34,
        is_featured: true,
        is_solved: true,
        created_at: '2026-12-16T12:00:00Z',
      },
    ],
    top_tags: [
      { name: '推理与部署', count: 5, weight: 5 },
      { name: 'SAG2', count: 3, weight: 4 },
      { name: 'GRPO', count: 2, weight: 3 },
    ],
    stats: {
      curated_count: 5,
      total_published_in_week: 24,
      original_count: 2,
      curated_original_count: 2,
      hotspot_count: 21,
      curated_hotspot_count: 2,
      hall_of_fame_count: 2,
      forum_count: 1,
      curated_forum_count: 1,
      avg_review_score: 93.5,
      estimated_word_count: 27800,
      estimated_word_label: '2.8 万字',
      estimated_read_minutes: 60,
    },
  };

  const issue13: BriefingIssue = {
    issue_number: 13,
    issue_code: 'ISSUE #13',
    week_key: '2026-W50',
    iso_year: 2026,
    iso_week: 50,
    title: 'DevLog AI Engineering Briefing · 第 #13 期',
    editorial_dek: '本期头条聚焦《SGLang RadixAttention 前缀树缓存原理》（94 分殿堂精读）。',
    week_start: '2026-12-07',
    week_end: '2026-12-13',
    date_range_label: '2026.12.07 — 2026.12.13',
    lead_story: {
      item_key: 'hotspot:490',
      id: 490,
      kind: 'hotspot',
      title: 'SGLang RadixAttention 前缀树缓存原理',
      slug: 'sglang-radix',
      summary: '前缀复用如何降低多轮 Agent 推理 TTFT 60%。',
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
    frontier_picks: [
      {
        item_key: 'hotspot:490',
        id: 490,
        kind: 'hotspot',
        title: 'SGLang RadixAttention 前缀树缓存原理',
        slug: 'sglang-radix',
        summary: '前缀复用如何降低多轮 Agent 推理 TTFT 60%。',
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
        editorial_badge: '94 分殿堂精读',
        published_at: '2026-12-09T10:00:00Z',
      },
    ],
    domain_highlights: [
      {
        domain: 'AI基础设施',
        english_label: 'Systems, Kernels & Inference Infra',
        tagline: '推理引擎、GPU 算子内核、KV-Cache 与分布式系统',
        count: 1,
        items: [
          {
            item_key: 'hotspot:490',
            id: 490,
            kind: 'hotspot',
            title: 'SGLang RadixAttention 前缀树缓存原理',
            slug: 'sglang-radix',
            summary: '前缀复用如何降低多轮 Agent 推理 TTFT 60%。',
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
            editorial_badge: '94 分殿堂精读',
            published_at: '2026-12-09T10:00:00Z',
          },
        ],
      },
    ],
    forum_discussions: [],
    top_tags: [{ name: 'SGLang', count: 3, weight: 5 }],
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
      total_curated_items: 6,
      total_hall_of_fame_papers: 3,
      total_original_articles: 2,
      total_forum_discussions: 1,
      total_estimated_words: 34200,
      total_estimated_words_label: '3.4 万字',
    },
    issues: [issue14, issue13],
    generated_at: '2026-12-19T15:25:00Z',
  };
}

describe('Wave 9 WeeklyBriefings pure helpers: email validation & Markdown team briefing export', () => {
  it('validates and normalizes subscriber email addresses cleanly', () => {
    expect(validateSubscriberEmail('').valid).toBe(false);
    expect(validateSubscriberEmail('not-an-email').valid).toBe(false);
    expect(validateSubscriberEmail('bad@domain').valid).toBe(false);
    expect(validateSubscriberEmail('  Lead.Eng@Company.AI  ')).toEqual({
      valid: true,
      normalized: 'lead.eng@company.ai',
    });
  });

  it('formats word counts and exports structured Markdown team briefing ready for Feishu/Slack', () => {
    expect(formatBriefingWordsLabel(27800)).toBe('2.8 万字');
    expect(formatBriefingWordsLabel(6400)).toBe('6,400 字');

    const sample = makeSampleIssuesResponse();
    const md = formatBriefingMarkdown(sample.issues[0], 'https://blog.qianxi7988.me');

    expect(md).toContain('# DevLog AI Engineering Briefing · 第 #14 期');
    expect(md).toContain('ISSUE #14（2026-W51 · 2026.12.14 — 2026.12.20）');
    expect(md).toContain('## 🏆 本期镇刊深读（Lead Story）');
    expect(md).toContain('[DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析](https://blog.qianxi7988.me/articles/101)');
    expect(md).toContain('## ✍️ 本周原创深度长文');
    expect(md).toContain('[从 PPO 到 GRPO：可验证奖励后训练工程实践](https://blog.qianxi7988.me/articles/102)');
    expect(md).toContain('## 🔬 本周五大领域突破精选');
    expect(md).toContain('🏅 95分殿堂');
    expect(md).toContain('## 💬 焦点思辨与社区热议');
    expect(md).toContain('[中小团队落地 SAG2 零向量检索 vs Milvus 的真实运维成本对比](https://blog.qianxi7988.me/forum/88)');
    expect(md).toContain('## 📊 本周研究热词');
    expect(md).toContain('#推理与部署(5)');
    expect(md).toContain('https://blog.qianxi7988.me/digest');
  });
});

describe('Wave 9 WeeklyBriefings.tsx UI integration & React Error #310 Hooks-Order Guard', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('sets exact page title, renders archive & editorial layout, switches issues, copies Markdown, and submits newsletter subscription', async () => {
    const sample = makeSampleIssuesResponse();
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: sample } as never);
    const postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: { success: true, message: '订阅成功！确认邮件已发送，请查收。' },
    } as never);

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
          { initialEntries: ['/briefings'] },
          React.createElement(ToastProvider, null, React.createElement(WeeklyBriefings)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Exact SEO title & latest issue rendered
    expect(document.title).toBe('AI 工程精读周刊 · DevLog');
    expect(host.querySelector('[data-testid="active-issue-title"]')?.textContent).toBe(
      'DevLog AI Engineering Briefing · 第 #14 期',
    );
    expect(host.textContent).toContain('DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析');
    expect(host.textContent).toContain('FlashMLA-3 内核分块与 FP8 稀疏注意力加速实测');
    expect(host.textContent).toContain('中小团队落地 SAG2 零向量检索 vs Milvus 的真实运维成本对比');

    // Direct /digest RSS button present
    const digestLink = host.querySelector('[data-testid="jump-custom-digest"]') as HTMLAnchorElement;
    expect(digestLink?.getAttribute('href')).toBe('/digest');

    // 2. Copy Markdown team briefing & preview toggle
    const copyBtn = host.querySelector('[data-testid="copy-briefing-markdown"]') as HTMLButtonElement;
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn.click();
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('DevLog AI Engineering Briefing · 第 #14 期');

    const previewBtn = host.querySelector('[data-testid="toggle-markdown-preview"]') as HTMLButtonElement;
    await act(async () => {
      previewBtn.click();
    });
    expect(host.querySelector('[data-testid="markdown-preview-box"]')?.textContent).toContain(
      '🏆 本期镇刊深读',
    );

    // 3. Switch to previous issue (#13 / 2026-W50) via left directory
    const issue13Btn = host.querySelector('[data-select-issue="2026-W50"]') as HTMLButtonElement;
    expect(issue13Btn).not.toBeNull();
    await act(async () => {
      issue13Btn.click();
    });
    expect(host.querySelector('[data-testid="active-issue-title"]')?.textContent).toBe(
      'DevLog AI Engineering Briefing · 第 #13 期',
    );
    expect(host.textContent).toContain('SGLang RadixAttention 前缀树缓存原理');

    // 4. Embedded email subscription: invalid email blocked locally, valid email calls POST /subscribe
    const emailInput = host.querySelector('[data-testid="subscribe-email-input"]') as HTMLInputElement;
    const submitBtn = host.querySelector('[data-testid="subscribe-submit-btn"]') as HTMLButtonElement;
    expect(emailInput).not.toBeNull();
    expect(submitBtn).not.toBeNull();

    const setNativeInputValue = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => {
      setNativeInputValue(emailInput, 'invalid-email');
    });
    await act(async () => {
      submitBtn.click();
    });
    expect(postSpy).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="subscribe-feedback"]')?.textContent).toContain(
      '邮箱格式不正确',
    );

    await act(async () => {
      setNativeInputValue(emailInput, 'cto@devlog.ai');
    });
    await act(async () => {
      submitBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(postSpy).toHaveBeenCalledWith('/subscribe', { email: 'cto@devlog.ai' });
    expect(host.querySelector('[data-testid="subscribe-feedback"]')?.textContent).toContain(
      '订阅成功',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('ensures NO top-level React hook appears after any early return in WeeklyBriefings.tsx', () => {
    const fullPath = path.join(FRONTEND_ROOT, 'pages/WeeklyBriefings.tsx');
    const src = fs.readFileSync(fullPath, 'utf-8');
    const lines = src.split(/\r?\n/);

    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SearchParams)\s*(?:<[^>]*>)?\s*\(/;

    const mainCompStart = lines.findIndex((line) =>
      /^const\s+WeeklyBriefings\s*:\s*React\.FC/.test(line),
    );
    expect(mainCompStart).toBeGreaterThanOrEqual(0);

    let firstEarlyReturnLine = -1;
    for (let i = mainCompStart + 1; i < lines.length; i += 1) {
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
          `React Error #310 hazard in WeeklyBriefings.tsx:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});
