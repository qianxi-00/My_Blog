import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatSlotTime,
  formatUtcTimestamp,
} from '../components/pipeline/pipelineUtils';
import {
  AgentTurn,
  buildTurnsFromMessages,
  isSessionReadOnly,
  mergeUniqueWebResults,
} from '../components/agent/agentTypes';
import {
  applyAgentStreamEvent,
  extractStreamSideEffects,
} from '../components/agent/agentStream';
import {
  STAR_STORAGE_KEY,
  buildAiSummaryQuestion,
  normalizeFeedItem,
  normalizeHotStory,
  normalizeTopicsPayload,
} from '../components/aihot/aihotUtils';
import AiHotHub from '../pages/AiHotHub';
import AgentChat from '../pages/AgentChat';
import { ToastProvider } from '../components/Toast';

vi.mock('../api/agent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/agent')>();
  return {
    ...actual,
    getAgentSessions: vi.fn().mockResolvedValue([]),
    getAgentSag2Status: vi.fn().mockResolvedValue({
      mode: 'sandbox',
      sandbox_healthy: true,
      total_documents: 1200,
      passage_count: 8500,
    }),
    getAgentSession: vi.fn().mockResolvedValue({
      id: 'sess-1',
      title: 'Test Session',
      messages: [],
    }),
  };
});

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Wave 6 godfile refactor line-budget & architecture gates', () => {
  const pagesDir = path.resolve(__dirname, '../pages');

  it('keeps all three refactored page containers strictly under their line limits', () => {
    const pipelineLines = fs.readFileSync(path.join(pagesDir, 'PipelineMonitor.tsx'), 'utf8').split('\n').length;
    const agentLines = fs.readFileSync(path.join(pagesDir, 'AgentChat.tsx'), 'utf8').split('\n').length;
    const aihotLines = fs.readFileSync(path.join(pagesDir, 'AiHotHub.tsx'), 'utf8').split('\n').length;

    expect(pipelineLines).toBeLessThan(450);
    expect(agentLines).toBeLessThan(450);
    expect(aihotLines).toBeLessThan(400);
  });

  it('preserves QualityRadarPanel integration in PipelineMonitor without altering its interface', () => {
    const src = fs.readFileSync(path.join(pagesDir, 'PipelineMonitor.tsx'), 'utf8');
    expect(src).toContain("import QualityRadarPanel from './admin/QualityRadarPanel'");
    expect(src).toContain('反 Slop 质量雷达');
    expect(src).toContain('<QualityRadarPanel onDispatched={handleSilentRefresh} />');
  });
});

describe('Pipeline modular utilities', () => {
  it('formats CST slot strings and UTC timestamps safely', () => {
    expect(formatSlotTime('2026-12-19T08:30:00')).toBe('12-19 08:30');
    expect(formatSlotTime(null)).toBe('—');
    expect(formatUtcTimestamp(undefined)).toBe('—');
    expect(formatUtcTimestamp('not-a-date')).toBe('not-a-date');
  });
});

describe('AgentChat modular utilities, SSE protocol & ?prefill=', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    window.localStorage.clear();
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

  it('reconstructs turns from persisted messages with tool_trace, thinking, and context usage', () => {
    const { turns, latestUsage } = buildTurnsFromMessages([
      {
        id: 1,
        session_id: 'sess-1',
        role: 'user',
        content: '分析 SAG2 架构',
        created_at: '2026-12-19T10:00:00Z',
      },
      {
        id: 2,
        session_id: 'sess-1',
        role: 'assistant',
        content: '这是总结答案',
        thinking_content: '先检索超图节点',
        tool_trace: [
          {
            tool_call_id: 'call-1',
            name: 'mcp__sag2__sag2_search',
            arguments: { query: 'SAG2' },
            ok: true,
          },
        ],
        token_usage: {
          prompt_tokens: 1200,
          completion_tokens: 300,
          total_tokens: 1500,
          max_context_tokens: 500000,
          usage_ratio: 0.003,
        },
        created_at: '2026-12-19T10:00:05Z',
      },
    ]);

    expect(turns).toHaveLength(1);
    expect(turns[0].thinking).toBe('先检索超图节点');
    expect(turns[0].answer).toBe('这是总结答案');
    expect(turns[0].tools[0].name).toBe('sag2_search');
    expect(turns[0].tools[0].kind).toBe('sag2');
    expect(latestUsage?.total_tokens).toBe(1500);
  });

  it('applies sandbox SSE stream events faithfully and extracts side effects synchronously', () => {
    const initial: AgentTurn[] = [
      {
        key: 'k1',
        user: 'hi',
        answer: '',
        thinking: '',
        tools: [],
        traces: [],
        webResults: [],
        streaming: true,
        at: 1000,
      },
    ];

    const readyFx = extractStreamSideEffects(
      { type: 'ready', data: { session_id: 's-new', mode: 'sandbox' } },
      null
    );
    expect(readyFx.nextSessionId).toBe('s-new');
    expect(readyFx.runtimeMode).toBe('sandbox');

    let state = applyAgentStreamEvent(initial, 'k1', { type: 'ready', data: { mode: 'sandbox' } }, 1000);
    state = applyAgentStreamEvent(state, 'k1', { type: 'thinking', data: { content: '思考中' } }, 1000);
    state = applyAgentStreamEvent(
      state,
      'k1',
      { type: 'tool_start', data: { tool_call_id: 'tc1', name: 'mcp__sag2__sag2_lookup' } },
      1000
    );
    state = applyAgentStreamEvent(
      state,
      'k1',
      { type: 'tool_result', data: { tool_call_id: 'tc1', name: 'sag2_lookup', ok: true, summary: '命中 3 篇' } },
      1000
    );
    state = applyAgentStreamEvent(state, 'k1', { type: 'text', data: { content: '最终回复' } }, 1000);
    state = applyAgentStreamEvent(state, 'k1', { type: 'done', data: { session_id: 's-new', mode: 'sandbox' } }, 1000);

    expect(state[0].mode).toBe('sandbox');
    expect(state[0].thinking).toBe('思考中');
    expect(state[0].tools[0].status).toBe('ok');
    expect(state[0].answer).toBe('最终回复');
    expect(state[0].streaming).toBe(false);

    expect(isSessionReadOnly({ id: '1', title: 't', source: 'community_chat' } as any)).toBe(true);
    expect(
      mergeUniqueWebResults(
        [{ title: 'A', url: 'https://a.test' }],
        [
          { title: 'A dup', url: 'https://a.test' },
          { title: 'B', url: 'https://b.test' },
        ]
      )
    ).toHaveLength(2);
  });

  it('auto-prefills textarea from ?prefill= and clears query param from history URL', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/ai-agent?prefill=%E8%AF%B7%E6%80%BB%E7%BB%93SAG2'] },
          React.createElement(ToastProvider, null, React.createElement(AgentChat))
        )
      );
    });

    const textarea = container.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(textarea?.value).toBe('请总结SAG2');
    expect(replaceSpy).toHaveBeenCalled();
    replaceSpy.mockRestore();
  });
});

describe('AiHotHub modular normalizers, filtering, starred persistence & poro-ask', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    window.localStorage.clear();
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
    vi.restoreAllMocks();
  });

  it('normalizes feed items, hot stories, topics, and builds AI summary prompt', () => {
    const item = normalizeFeedItem(
      { id: 'f1', title: 'DeepSeek V4 发布', category: 'models', source: { name: 'Official' }, score: 92 },
      0
    );
    expect(item.categoryKey).toBe('model');
    expect(item.sourceName).toBe('Official');

    const story = normalizeHotStory(
      {
        storyPublicId: 'st1',
        rank: 1,
        title: '推理模型全面开源',
        story: { digest: { summary: '摘要内容', keyPoints: ['要点 1'] }, reports: [{ id: 'r1', title: '报道 A' }] },
      },
      0
    );
    expect(story.digest).toBe('摘要内容');
    expect(story.timeline).toHaveLength(1);

    const topics = normalizeTopicsPayload({
      companies: [{ id: 'c-ds', name: 'DeepSeek', items: [{ id: 'x', title: '新闻' }] }],
    });
    expect(topics).toHaveLength(1);
    expect(buildAiSummaryQuestion(['条目 A'])).toContain('1. 条目 A');
  });

  it('sets document.title, filters feed live, persists starred items, and dispatches poro-ask', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          updated_at: '2026-12-19T12:00:00Z',
          selected: [
            {
              id: 'feed-1',
              title: 'Agentic SAG2 零向量检索突破',
              summary: '超图检索性能提升',
              category: 'paper',
              sourceName: 'arXiv',
              score: 90,
            },
            {
              id: 'feed-2',
              title: '量子计算芯片新进展',
              summary: '硬件发布',
              category: 'industry',
              sourceName: 'TechNews',
              score: 80,
            },
          ],
          all: [],
        }),
      })
    );

    const poroEvents: string[] = [];
    const onPoroAsk = (e: Event) => {
      poroEvents.push((e as CustomEvent<{ question: string }>).detail?.question || '');
    };
    window.addEventListener('poro-ask', onPoroAsk);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/aihot/feed'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/aihot/:tab', element: React.createElement(AiHotHub) })
          )
        )
      );
    });

    expect(document.title).toBe('AI 实时情报中枢 · DevLog');
    expect(container.textContent).toContain('Agentic SAG2 零向量检索突破');
    expect(container.textContent).toContain('量子计算芯片新进展');

    // Star the first item and verify localStorage persistence
    const starButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.getAttribute('aria-label') === '收藏到稍后精读'
    );
    expect(starButtons.length).toBe(2);
    await act(async () => {
      starButtons[0].click();
    });
    const savedRaw = window.localStorage.getItem(STAR_STORAGE_KEY);
    expect(savedRaw).toContain('feed-1');

    // Live keyword filtering
    const searchInput = container.querySelector(
      'input[placeholder*="搜索标题"]'
    ) as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'SAG2');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain('Agentic SAG2 零向量检索突破');
    expect(container.textContent).not.toContain('量子计算芯片新进展');

    // Dispatch poro-ask from AI summary button
    const aiBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('AI 提炼今日情报脉络')
    );
    expect(aiBtn).toBeDefined();
    await act(async () => {
      aiBtn!.click();
    });
    expect(poroEvents).toHaveLength(1);
    expect(poroEvents[0]).toContain('Agentic SAG2 零向量检索突破');

    window.removeEventListener('poro-ask', onPoroAsk);
  });
});
