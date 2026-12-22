import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../api/aiLeaderboard', () => ({
  getLeaderboard: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T08:00:00Z',
    sourceUrl: 'https://aihot.news/leaderboard',
    run: { generatedAt: '2026-12-19T08:00:00Z', fx: { rate: 7.25 } },
    models: {
      'deepseek-v4-1': {
        name: 'DeepSeek-V4.1',
        provider: 'DeepSeek',
        releasedAt: '2026-12-14',
        contextWindowTokens: 128000,
        price: { inputCny: 2, outputCny: 8 },
      },
      'claude-opus-4-1': {
        name: 'Claude Opus 4.1',
        provider: 'Anthropic',
        releasedAt: '2026-11-20',
        contextWindowTokens: 200000,
        price: { inputCny: 108, outputCny: 540 },
      },
      'qwen3-235b': {
        name: 'Qwen3-235B-A22B',
        provider: 'Alibaba',
        releasedAt: '2026-10-12',
        contextWindowTokens: 131072,
        price: { inputCny: 3, outputCny: 12 },
      },
    },
    boards: [
      {
        key: 'overall',
        name: '综合榜',
        title: 'AI 大模型综合实测榜',
        entries: [
          { slug: 'deepseek-v4-1', rank: 1, score: 94.8 },
          { slug: 'claude-opus-4-1', rank: 2, score: 94.2 },
          { slug: 'qwen3-235b', rank: 3, score: 91.5 },
        ],
      },
    ],
  }),
}));

vi.mock('../api/aiExtras', () => ({
  getAiResets: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T09:00:00Z',
    sourceUrl: 'https://aihot.news/codex-reset',
    sources: [
      {
        key: 'claude',
        label: 'Claude',
        checkedAt: '2026-12-19T09:00:00Z',
        events: [
          {
            id: 'evt-claude-1',
            status: 'confirmed',
            title: 'Claude Code 周度配额重置确认',
            updatedAt: '2026-12-19T08:30:00Z',
            url: 'https://aihot.news/claude-reset',
          },
        ],
      },
      {
        key: 'codex',
        label: 'Codex',
        checkedAt: '2026-12-19T09:00:00Z',
        events: [
          {
            id: 'evt-codex-1',
            status: 'announced',
            title: 'Codex 重置卡发放预告',
            updatedAt: '2026-12-19T07:00:00Z',
            url: 'https://aihot.news/codex-reset',
          },
        ],
      },
    ],
  }),
}));

vi.mock('../api/aiDaily', () => ({
  getAiDaily: vi.fn().mockResolvedValue({
    date: '2026-12-19',
    fetchedAt: '2026-12-19T09:30:00Z',
    lead: {
      title: 'MLA 与 FP8 稀疏注意力成为冬季工程焦点',
      leadParagraph: '开源权重推理延迟进一步逼近闭源旗舰，端侧多模态 Agent 工具链加速成熟。',
    },
    sections: [
      {
        label: '开源模型与推理引擎',
        items: [
          {
            title: 'DeepSeek-V4.1 发布新一代 MLA KV 压缩内核',
            summary: '128K 长上下文下 KV Cache 显存下降 93%，Decode 吞吐提升 2.1×。',
            sourceName: 'DeepSeek Blog',
            sourceUrl: 'https://example.com/deepseek-mla',
          },
          {
            title: 'vLLM 0.9 引入异步分块 Prefill 调度器',
            summary: '混合长短请求 P99 TTFT 显著收敛。',
            sourceName: 'vLLM Release',
            sourceUrl: 'https://example.com/vllm-09',
          },
        ],
      },
      {
        label: 'Agent 与开发工具',
        items: [
          {
            title: 'Claude Code 沙箱只读执行模式实践',
            summary: '通过隔离卷与白名单 MCP 工具消除误删与越权风险。',
            sourceName: 'Anthropic Engineering',
            sourceUrl: 'https://example.com/claude-sandbox',
          },
        ],
      },
    ],
    flashes: [
      {
        title: 'FlashMLA 开源 Triton 实现合并主线',
        sourceName: 'GitHub',
        sourceUrl: 'https://example.com/flashmla',
      },
    ],
  }),
  getAiDailyIndex: vi.fn().mockResolvedValue({
    total: 1,
    months: [
      {
        month: '2026-12',
        label: '2026 年 12 月',
        count: 1,
        days: [{ date: '2026-12-19', label: '12-19', path: '/data/ai-daily.json' }],
      },
    ],
  }),
  getAiSelected: vi.fn().mockResolvedValue({
    total: 0,
    categories: [],
    items: [],
  }),
}));

import { ToastProvider } from '../components/Toast';
import Leaderboard from '../pages/Leaderboard';
import AiResets from '../pages/AiResets';
import AiDaily from '../pages/AiDaily';
import {
  PINNED_RESETS_STORAGE_KEY,
  QUOTA_RESET_CATALOG,
  buildAiDailyMorningBrief,
  buildBenchmarkDuelUrl,
  buildComparePageUrl,
  buildDailyPoroSignalsPrompt,
  buildLeaderboardCsv,
  buildLeaderboardMarkdown,
  buildQuotaResetIcs,
  classifyModelOpenness,
  extractLeaderboardProviders,
  filterDailyFlashes,
  filterDailySections,
  filterLeaderboardRows,
  readPinnedResetKeys,
  resolveBenchmarkModelId,
  sanitizeCsvCell,
  togglePinnedResetKey,
  writePinnedResetKeys,
} from '../utils/aihotTools';

describe('Wave 17: Leaderboard openness intelligence, CSV formula-injection defense & links', () => {
  it('classifies 2026-12 open-weight families vs commercial closed models accurately', () => {
    expect(classifyModelOpenness({ name: 'DeepSeek-V4.1 Flash', provider: 'DeepSeek' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Qwen4-35B-A3B', provider: 'Alibaba' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Qwen3.8-Flash-Next', provider: 'Alibaba' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Llama-4-Maverick', provider: 'Meta' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Mistral 5 Flash', provider: 'Mistral' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Gemma-4-26B-A4B', provider: 'Google' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Kimi K3.1 Pro', provider: 'Moonshot' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'GLM-5.4', provider: 'Zhipu' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Muse Glimmer 1.5', provider: 'Muse' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'Nemotron-3 Ultra', provider: 'NVIDIA' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'HY-4 Preview', provider: 'Tencent' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'MiMo-V2.6 Pro', provider: 'Xiaomi' }).openness).toBe('open');
    expect(classifyModelOpenness({ name: 'gpt-oss-120b', provider: 'OpenAI' }).openness).toBe('open');

    expect(classifyModelOpenness({ name: 'Claude Opus 5.6', provider: 'Anthropic' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'Claude Fable 5.2', provider: 'Anthropic' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'GPT-6.3 Astra', provider: 'OpenAI' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'Gemini 4 Neon', provider: 'Google' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'Gemini Helium', provider: 'Google' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'Grok-3', provider: 'xAI' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'Qwen4-Max', provider: 'Alibaba' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'MiniMax-M4', provider: 'MiniMax' }).openness).toBe('closed');
    expect(classifyModelOpenness({ name: 'Step-5', provider: 'StepFun' }).openness).toBe('closed');

    // Explicit weightsUrl always forces open classification
    const withWeights = classifyModelOpenness({
      name: 'Custom-Closed-Like-Name',
      provider: 'CustomLab',
      access: { weightsUrl: 'https://huggingface.co/custom/model' },
    });
    expect(withWeights.openness).toBe('open');
    expect(withWeights.source).toBe('weights-url');
  });

  it('neutralizes CSV formula injection payloads (= + - @ tab) and preserves RFC 4180 quoting', () => {
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(sanitizeCsvCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeCsvCell('   =IMPORTXML("x")')).toBe('"\'   =IMPORTXML(""x"")"');
    expect(sanitizeCsvCell('Alpha, "Pro"')).toBe('"Alpha, ""Pro"""');
    expect(sanitizeCsvCell('DeepSeek-V4.1')).toBe('DeepSeek-V4.1');

    const rows = [
      {
        slug: 'evil-model',
        rank: 1,
        score: 99.1,
        openSource: false,
        priceTier: 'budget' as const,
        model: {
          name: '=HYPERLINK("https://evil.example","Click")',
          provider: '+MaliciousVendor',
          contextWindowTokens: 128000,
          price: { inputCny: 2, outputCny: 6 },
          releasedAt: '2026-12-01',
        },
      },
    ];
    const csv = buildLeaderboardCsv(rows, {
      boardName: '综合榜',
      updatedAt: '2026-12-19',
    });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=HYPERLINK(""https://evil.example"",""Click"")"');
    expect(csv).toContain("'+MaliciousVendor");
    expect(csv).not.toMatch(/,=[A-Z]/);

    const md = buildLeaderboardMarkdown(rows, {
      boardName: '综合榜',
      updatedAt: '2026-12-19',
      filterSummary: '开源权重',
    });
    expect(md).toContain('# AI 模型榜单快照 · 综合榜');
    expect(md).toContain('| 排名 | 模型 | 厂商 | 生态 |');
    expect(md).toContain('开源权重');
  });

  it('extracts providers, filters multi-dimensionally, and builds valid /benchmarks & /compare URLs', () => {
    const rows = [
      {
        slug: 'deepseek-v4-1',
        rank: 1,
        score: 95,
        openSource: true,
        ecosystem: 'DeepSeek Open',
        priceTier: 'budget' as const,
        model: { name: 'DeepSeek-V4.1', provider: 'DeepSeek' },
      },
      {
        slug: 'claude-opus-4-1',
        rank: 2,
        score: 94,
        openSource: false,
        ecosystem: 'Anthropic Claude',
        priceTier: 'premium' as const,
        model: { name: 'Claude Opus 4.1', provider: 'Anthropic' },
      },
    ];

    expect(extractLeaderboardProviders(rows)).toHaveLength(2);
    expect(filterLeaderboardRows(rows, { openness: 'open', provider: 'DeepSeek' })).toHaveLength(1);
    expect(filterLeaderboardRows(rows, { query: 'claude', openness: 'open' })).toHaveLength(0);

    expect(
      buildBenchmarkDuelUrl(['deepseek-v4-1-flash', 'claude-opus-5-6'], {
        'deepseek-v4-1-flash': { name: 'DeepSeek-V4.1 Flash' },
        'claude-opus-5-6': { name: 'Claude Opus 5.6' },
      }),
    ).toBe('/benchmarks?duel=deepseek-v4-1-flash%2Cclaude-opus-5-6#radar-duel');

    expect(resolveBenchmarkModelId('Claude Fable 5.2')).toBe('claude-fable-5-2');
    expect(resolveBenchmarkModelId('GPT-6.3 Astra')).toBe('gpt-6-3-astra');
    expect(resolveBenchmarkModelId('Gemini 4 Neon')).toBe('gemini-4-neon');
    expect(resolveBenchmarkModelId('Gemini Helium')).toBe('gemini-helium');
    expect(resolveBenchmarkModelId('Qwen4-Max')).toBe('qwen4-max');
    expect(resolveBenchmarkModelId('Qwen4-35B-A3B')).toBe('qwen4-35b-a3b');
    expect(resolveBenchmarkModelId('Gemma-4-26B-A4B')).toBe('gemma-4-26b-a4b');
    expect(resolveBenchmarkModelId('Gemma-4-31B')).toBe('gemma-4-31b');
    expect(resolveBenchmarkModelId('Kimi K3.1 Pro')).toBe('kimi-k3-1-pro');
    expect(resolveBenchmarkModelId('GLM-5.4')).toBe('glm-5-4');
    expect(resolveBenchmarkModelId('MiniMax-M4')).toBe('minimax-m4');
    expect(resolveBenchmarkModelId('Mistral 5 Flash')).toBe('mistral-5-flash');

    expect(buildBenchmarkDuelUrl([], {})).toBe('/benchmarks#radar-duel');
    expect(buildComparePageUrl('overall')).toBe('/compare');
    expect(buildComparePageUrl('coding')).toBe('/compare?preset=attention-kv');
  });
});

describe('Wave 17: Quota Reset pinning tolerance & RFC 5545 .ics calendar generator', () => {
  it('tolerates corrupt JSON / non-array localStorage and persists pinned tools cleanly', () => {
    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };

    mem.set(PINNED_RESETS_STORAGE_KEY, '{corrupt-json!!!');
    expect(readPinnedResetKeys(fakeStorage)).toEqual([]);

    mem.set(PINNED_RESETS_STORAGE_KEY, JSON.stringify({ notAnArray: true }));
    expect(readPinnedResetKeys(fakeStorage)).toEqual([]);

    mem.set(PINNED_RESETS_STORAGE_KEY, JSON.stringify(['Claude', 'cursor', 'claude', '', 123, 'bad key!']));
    expect(readPinnedResetKeys(fakeStorage)).toEqual(['claude', 'cursor']);

    const afterAdd = togglePinnedResetKey('windsurf', ['claude', 'cursor'], fakeStorage);
    expect(afterAdd).toEqual(['claude', 'cursor', 'windsurf']);
    expect(readPinnedResetKeys(fakeStorage)).toEqual(['claude', 'cursor', 'windsurf']);

    const afterRemove = togglePinnedResetKey('cursor', afterAdd, fakeStorage);
    expect(afterRemove).toEqual(['claude', 'windsurf']);
    expect(writePinnedResetKeys([], fakeStorage)).toEqual([]);
  });

  it('compiles RFC 5545 compliant VCALENDAR/VEVENT .ics with CRLF and <=75-octet folding', () => {
    const fixedNow = new Date('2026-12-19T02:00:00Z');
    const pinnedIcs = buildQuotaResetIcs({
      selectedKeys: ['claude', 'cursor', 'copilot'],
      now: fixedNow,
    });

    expect(pinnedIcs).toContain('BEGIN:VCALENDAR\r\n');
    expect(pinnedIcs).toContain('VERSION:2.0\r\n');
    expect(pinnedIcs).toContain('BEGIN:VTIMEZONE\r\nTZID:Asia/Shanghai\r\n');
    expect(pinnedIcs).toContain('END:VCALENDAR\r\n');

    const veventMatches = pinnedIcs.match(/BEGIN:VEVENT\r\n/g) || [];
    expect(veventMatches).toHaveLength(3);
    expect(pinnedIcs).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO');
    expect(pinnedIcs).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=1');
    expect(pinnedIcs).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\n');

    // Every physical line must respect RFC 5545 75-octet folding limit
    const physicalLines = pinnedIcs.split('\r\n').filter((l) => l.length > 0);
    for (const line of physicalLines) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }

    // Full catalog export covers all mainstream AI coding/chat tools
    const allIcs = buildQuotaResetIcs({ now: fixedNow });
    const allEvents = allIcs.match(/BEGIN:VEVENT\r\n/g) || [];
    expect(allEvents.length).toBe(QUOTA_RESET_CATALOG.length);
    for (const key of ['claude', 'chatgpt', 'gemini', 'cursor', 'windsurf', 'copilot']) {
      expect(allIcs).toContain(`devlog-quota-reset-${key}-`);
    }
  });
});

describe('Wave 17: AI Daily morning brief synthesizer & Poro engineering signals', () => {
  const sampleDaily = {
    date: '2026-12-19',
    lead: {
      title: 'MLA 压缩与沙箱安全',
      leadParagraph: '开源推理效率与 Agent 安全边界双线演进。',
    },
    sections: [
      {
        label: '开源模型',
        items: [
          {
            title: 'DeepSeek-V4.1 MLA 内核开源',
            summary: 'KV 显存直降 93%。',
            sourceName: 'DeepSeek',
            sourceUrl: 'https://example.com/ds',
          },
        ],
      },
      {
        label: 'Agent 工具',
        items: [
          {
            title: 'Claude Code 只读沙箱架构',
            summary: '物理隔离保障生产零写库。',
            sourceName: 'Anthropic',
            sourceUrl: 'https://example.com/cc',
          },
        ],
      },
    ],
    flashes: [
      {
        title: 'FlashMLA 合并主线',
        sourceName: 'GitHub',
      },
    ],
  };

  it('filters sections/flashes instantaneously and synthesizes Markdown + Feishu/Slack briefs', () => {
    expect(filterDailySections(sampleDaily.sections, 'MLA')).toHaveLength(1);
    expect(filterDailySections(sampleDaily.sections, '不存在的关键词')).toHaveLength(0);
    expect(filterDailyFlashes(sampleDaily.flashes, 'FlashMLA')).toHaveLength(1);

    const md = buildAiDailyMorningBrief(sampleDaily, { format: 'markdown' });
    expect(md).toContain('# 今日 AI 前沿情报极速晨报 · 2026-12-19');
    expect(md).toContain('## 开源模型');
    expect(md).toContain('[DeepSeek-V4.1 MLA 内核开源](https://example.com/ds)');
    expect(md).toContain('## 今日快讯');

    const im = buildAiDailyMorningBrief(sampleDaily, { format: 'im', query: 'MLA' });
    expect(im).toContain('【今日 AI 前沿情报极速晨报｜2026-12-19】');
    expect(im).toContain('关键词聚焦：MLA');
    expect(im).toContain('DeepSeek-V4.1 MLA 内核开源');
    expect(im).not.toContain('Claude Code 只读沙箱架构');

    const prompt = buildDailyPoroSignalsPrompt(sampleDaily);
    expect(prompt).toContain('3 条硬核工程信号');
    expect(prompt).toContain('DeepSeek-V4.1 MLA 内核开源');
  });
});

describe('Wave 17: SSR + interactive DOM rendering across Leaderboard, AiResets, AiDaily', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  async function flushAsync() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('supports SSR renderToStaticMarkup without throwing on all 3 pages', () => {
    const htmlLeaderboard = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(MemoryRouter, null, React.createElement(Leaderboard, { embedded: false })),
      ),
    );
    const htmlResets = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(MemoryRouter, null, React.createElement(AiResets, { embedded: false })),
      ),
    );
    const htmlDaily = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(MemoryRouter, null, React.createElement(AiDaily, { embedded: false })),
      ),
    );
    expect(htmlLeaderboard).toContain('大模型实测榜单');
    expect(htmlResets).toContain('额度重置监控');
    expect(htmlDaily.length).toBeGreaterThan(20);
  });

  it('renders Leaderboard filters, openness smart classification, CSV/MD export, and /benchmarks#radar-duel + /compare links', async () => {
    await act(async () => {
      root!.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(MemoryRouter, null, React.createElement(Leaderboard, { embedded: false })),
        ),
      );
    });
    await flushAsync();

    // Open-weight models (DeepSeek-V4.1 & Qwen3-235B) recognized as open even without weightsUrl
    expect(container!.textContent).toContain('开源权重2');
    expect(container!.textContent).toContain('闭源商用1');

    expect(container!.querySelector('[data-leaderboard-provider-filter="1"]')).not.toBeNull();
    expect(container!.querySelector('[data-leaderboard-export-md="1"]')).not.toBeNull();
    expect(container!.querySelector('[data-leaderboard-export-csv="1"]')).not.toBeNull();

    const radarLink = container!.querySelector<HTMLAnchorElement>('[data-leaderboard-radar-duel="1"]');
    const compareLink = container!.querySelector<HTMLAnchorElement>('[data-leaderboard-compare-link="1"]');
    expect(radarLink?.getAttribute('href')).toBe('/benchmarks#radar-duel');
    expect(compareLink?.getAttribute('href')).toBe('/compare');
  });

  it('renders AiResets with Wave 2 freshness badge, pin persistence, and .ics export action', async () => {
    window.localStorage.setItem(PINNED_RESETS_STORAGE_KEY, '{corrupt-json');

    await act(async () => {
      root!.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(MemoryRouter, null, React.createElement(AiResets, { embedded: false })),
        ),
      );
    });
    await flushAsync();

    // Wave 2 honesty freshness badge remains present
    expect(container!.textContent).toMatch(/实时同步|天前更新|历史快照/);
    expect(container!.querySelector('[data-resets-calendar-panel="1"]')).not.toBeNull();

    const cursorPinBtn = container!.querySelector<HTMLButtonElement>('[data-reset-pin-key="cursor"]');
    expect(cursorPinBtn).not.toBeNull();
    await act(async () => {
      cursorPinBtn!.click();
    });

    expect(readPinnedResetKeys()).toContain('cursor');
    expect(cursorPinBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(container!.querySelector('[data-resets-export-ics-pinned="1"]')).not.toBeNull();
  });

  it('renders AiDaily instant filter, morning brief actions, and dispatches poro-ask event', async () => {
    const receivedQuestions: string[] = [];
    const onPoroAsk = (e: Event) => {
      const detail = (e as CustomEvent<{ question?: string }>).detail;
      if (detail?.question) receivedQuestions.push(detail.question);
    };
    window.addEventListener('poro-ask', onPoroAsk);

    try {
      await act(async () => {
        root!.render(
          React.createElement(
            ToastProvider,
            null,
            React.createElement(MemoryRouter, null, React.createElement(AiDaily, { embedded: false })),
          ),
        );
      });
      await flushAsync();

      expect(container!.querySelector('[data-daily-brief-toolbar="1"]')).not.toBeNull();
      expect(container!.querySelector('[data-daily-export-md="1"]')).not.toBeNull();
      expect(container!.querySelector('[data-daily-copy-im="1"]')).not.toBeNull();

      const poroBtn = container!.querySelector<HTMLButtonElement>('[data-daily-poro-ask="1"]');
      expect(poroBtn).not.toBeNull();
      await act(async () => {
        poroBtn!.click();
      });

      expect(receivedQuestions.length).toBe(1);
      expect(receivedQuestions[0]).toContain('3 条硬核工程信号');
      expect(receivedQuestions[0]).toContain('DeepSeek-V4.1');
    } finally {
      window.removeEventListener('poro-ask', onPoroAsk);
    }
  });
});

describe('Wave 17: AST React #310 Hook Order & Zero alert() guard', () => {
  it('enforces zero alert() calls and strict top-level hook order across all Wave 17 files', () => {
    const targets = [
      path.resolve(__dirname, '../utils/aihotTools.ts'),
      path.resolve(__dirname, '../pages/Leaderboard.tsx'),
      path.resolve(__dirname, '../pages/AiResets.tsx'),
      path.resolve(__dirname, '../pages/AiDaily.tsx'),
    ];

    const alertViolations: string[] = [];
    const hookViolations: string[] = [];

    for (const filePath of targets) {
      const src = fs.readFileSync(filePath, 'utf8');
      const sf = ts.createSourceFile(
        filePath,
        src,
        ts.ScriptTarget.Latest,
        true,
        filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );

      const checkAlerts = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          if (ts.isIdentifier(expr) && expr.text === 'alert') {
            alertViolations.push(`${path.basename(filePath)}:alert`);
          }
          if (
            ts.isPropertyAccessExpression(expr) &&
            expr.name.text === 'alert' &&
            ts.isIdentifier(expr.expression) &&
            (expr.expression.text === 'window' || expr.expression.text === 'globalThis')
          ) {
            alertViolations.push(`${path.basename(filePath)}:${expr.expression.text}.alert`);
          }
        }
        ts.forEachChild(node, checkAlerts);
      };
      checkAlerts(sf);

      if (filePath.endsWith('.tsx')) {
        const getHookName = (expr: ts.Expression): string | null => {
          if (ts.isIdentifier(expr) && /^use[A-Z]/.test(expr.text)) return expr.text;
          if (
            ts.isPropertyAccessExpression(expr) &&
            ts.isIdentifier(expr.expression) &&
            expr.expression.text === 'React' &&
            /^use[A-Z]/.test(expr.name.text)
          ) {
            return `React.${expr.name.text}`;
          }
          return null;
        };

        const containsDirectReturn = (node: ts.Node): boolean => {
          let found = false;
          const walk = (cur: ts.Node) => {
            if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
            if (ts.isReturnStatement(cur)) {
              found = true;
              return;
            }
            ts.forEachChild(cur, walk);
          };
          walk(node);
          return found;
        };

        const findHooksInSubtree = (node: ts.Node): string[] => {
          const hits: string[] = [];
          const walk = (cur: ts.Node) => {
            if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
            if (ts.isCallExpression(cur)) {
              const name = getHookName(cur.expression);
              if (name) {
                const line = sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1;
                hits.push(`${path.basename(filePath)}:${name}@L${line}`);
              }
            }
            ts.forEachChild(cur, walk);
          };
          walk(node);
          return hits;
        };

        const checkComponentBody = (body: ts.Block) => {
          let sawReturn = false;
          for (const stmt of body.statements) {
            if (sawReturn) {
              for (const h of findHooksInSubtree(stmt)) {
                hookViolations.push(`after-early-return:${h}`);
              }
            }
            if (ts.isIfStatement(stmt)) {
              for (const h of findHooksInSubtree(stmt.thenStatement)) {
                hookViolations.push(`inside-if:${h}`);
              }
              if (stmt.elseStatement) {
                for (const h of findHooksInSubtree(stmt.elseStatement)) {
                  hookViolations.push(`inside-else:${h}`);
                }
              }
            }
            if (ts.isReturnStatement(stmt) || containsDirectReturn(stmt)) {
              sawReturn = true;
            }
          }
        };

        const visitComponents = (node: ts.Node) => {
          if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            /^[A-Z]/.test(node.name.text) &&
            node.initializer &&
            ts.isArrowFunction(node.initializer) &&
            ts.isBlock(node.initializer.body)
          ) {
            checkComponentBody(node.initializer.body);
          }
          ts.forEachChild(node, visitComponents);
        };
        visitComponents(sf);
      }
    }

    expect(alertViolations).toEqual([]);
    expect(hookViolations).toEqual([]);
  });
});
