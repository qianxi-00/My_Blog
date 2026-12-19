import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession, ContextUsage } from '../api/agent';
import type { PipelineJobItem, PipelineOverview } from '../api/adminOps';
import type { AgentTurn } from '../components/agent/agentTypes';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetAgentSessions = vi.fn();
const mockGetAgentSession = vi.fn();
const mockGetAgentSag2Status = vi.fn();
const mockGetPipelineOverview = vi.fn();

vi.mock('../api/agent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/agent')>();
  return {
    ...actual,
    getAgentSessions: (...args: unknown[]) => mockGetAgentSessions(...args),
    getAgentSession: (...args: unknown[]) => mockGetAgentSession(...args),
    getAgentSag2Status: (...args: unknown[]) => mockGetAgentSag2Status(...args),
  };
});

vi.mock('../api/adminOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/adminOps')>();
  return {
    ...actual,
    getPipelineOverview: (...args: unknown[]) => mockGetPipelineOverview(...args),
  };
});

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' }),
}));

vi.mock('../pages/admin/QualityRadarPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-quality-radar' }, 'Radar'),
}));

vi.mock('recharts', () => {
  const Stub = () => React.createElement('div', { 'data-testid': 'recharts-stub' });
  const Wrap = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    ResponsiveContainer: Wrap,
    BarChart: Stub,
    Bar: Stub,
    CartesianGrid: Stub,
    ReferenceLine: Stub,
    Tooltip: Stub,
    XAxis: Stub,
    YAxis: Stub,
  };
});

import { ToastProvider } from '../components/Toast';
import AgentChat, {
  AGENT_RESEARCH_QUICK_PROMPTS,
  compileAgentResearchDigestMarkdown,
  filterAgentSessions,
} from '../pages/AgentChat';
import PipelineMonitor, {
  buildPipelineDiagnosticSnapshot,
  compilePipelineDiagnosticMarkdown,
  computePipelineBatchTelemetry,
  filterPipelineJobs,
} from '../pages/PipelineMonitor';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeSampleTurns(): AgentTurn[] {
  return [
    {
      key: 'u-1',
      user: '对比站内 RLHF vs GRPO vs DAPO 演进脉络',
      answer: 'GRPO 去除了独立 Critic 网络，DAPO 引入 Clip-Higher 抑制长思维链熵坍缩。',
      thinking: '先通过 SAG2 检索 GRPO 与 DAPO 相关热点，再归纳公式差异。',
      tools: [
        {
          id: 'tc-1',
          name: 'sag2_search',
          ok: true,
          status: 'ok',
          kind: 'sag2',
          summary: '命中 4 篇高分论文精读',
        },
      ],
      traces: [
        {
          query: 'RLHF GRPO DAPO',
          scorer_backend: 'jev-1.13-free',
          activated_bridge_terms: [{ term: 'Clip-Higher' }, 'Group Relative Advantage'],
          final_evidence: [
            {
              passage_id: 'p1',
              doc_type: 'hotspot',
              doc_id: 101,
              title: 'DAPO 长思维链强化学习拆解',
              url: '/hotspots/101',
              hop: 2,
              score: 0.94,
            },
          ],
        },
      ],
      webResults: [
        { title: 'DAPO arXiv Paper', url: 'https://arxiv.org/abs/2503.14476' },
      ],
      mode: 'sandbox',
      streaming: false,
      at: Date.UTC(2026, 11, 20, 2, 15, 0),
      elapsedMs: 3400,
    },
  ];
}

function makeSampleOverview(): PipelineOverview {
  const jobs: PipelineJobItem[] = [
    {
      id: 201,
      topic_id: 5001,
      title: 'DeepSeek MLA KV-Cache 压缩极限拆解',
      status: 'done',
      review_score: 92,
      scheduled_at: '2026-12-20T08:00:00',
      hot_topic_id: 901,
    },
    {
      id: 202,
      topic_id: 5002,
      title: 'GRPO 与 DAPO 后训练稳定性对比',
      status: 'done',
      review_score: 88,
      scheduled_at: '2026-12-20T09:00:00',
      hot_topic_id: 902,
    },
    {
      id: 203,
      topic_id: 5003,
      title: 'MoE 通信重叠与专家路由均衡实践',
      status: 'polishing',
      review_score: 81,
      scheduled_at: '2026-12-20T10:00:00',
    },
    {
      id: 204,
      topic_id: 5004,
      title: '端侧量化 FP4 算子性能基准测试',
      status: 'failed',
      review_score: 72,
      error: 'arXiv HTML fetch timeout after 3 retries',
      scheduled_at: '2026-12-20T11:00:00',
    },
    {
      id: 205,
      topic_id: 5005,
      title: '多模态世界模型视频预测基准综述',
      status: 'pending',
      scheduled_at: '2026-12-20T12:00:00',
    },
  ];
  return {
    today_cst: '2026-12-20',
    daily_quota: 50,
    schedule_window: '00:30–23:30 CST',
    today_counts: { pending: 1, running: 0, polishing: 1, done: 2, failed: 1, total: 5 },
    all_job_counts: { pending: 1, running: 0, polishing: 1, done: 100, failed: 3 },
    bank_counts: { pending: 160, used: 900, skipped: 12, total: 1072 },
    daily_7d: [{ date: '2026-12-20', done: 2, failed: 1 }],
    today_jobs: jobs,
    recent_jobs: jobs,
    rework_counts: { pending: 2, running: 0, done: 14, failed: 0, legacy_auto_today: 4, legacy_auto_cap: 10 },
    recent_rework_jobs: [],
  };
}

describe('Wave 17 AgentChat research digest compiler & session filter', () => {
  it('protects empty turns by returning an empty string', () => {
    expect(compileAgentResearchDigestMarkdown({ turns: [] })).toBe('');
  });

  it('compiles structured Markdown with optional collapsible thinking block, tool calls, SAG2 provenance & timestamps', () => {
    const session: AgentSession = {
      id: 'sess-rl-2026',
      title: 'RLHF/GRPO/DAPO 深度对比',
      created_at: '2026-12-20T02:00:00Z',
      updated_at: '2026-12-20T02:15:00Z',
    };
    const usage: ContextUsage = {
      prompt_tokens: 4200,
      completion_tokens: 1800,
      total_tokens: 6000,
      max_context_tokens: 500000,
      usage_ratio: 0.012,
    };

    const withThinking = compileAgentResearchDigestMarkdown({
      session,
      turns: makeSampleTurns(),
      includeThinking: true,
      runtimeMode: 'sandbox',
      contextUsage: usage,
      exportedAt: new Date('2026-12-20T03:00:00Z'),
    });

    expect(withThinking).toContain('# RLHF/GRPO/DAPO 深度对比');
    expect(withThinking).toContain('物理只读沙箱容器');
    expect(withThinking).toContain('2026-12-20 02:15:00 UTC');
    expect(withThinking).toContain('<details>');
    expect(withThinking).toContain('<summary>深度思考过程（点击展开）</summary>');
    expect(withThinking).toContain('先通过 SAG2 检索 GRPO 与 DAPO 相关热点');
    expect(withThinking).toContain('工具 `sag2_search` [OK]：命中 4 篇高分论文精读');
    expect(withThinking).toContain('排序引擎 jev-1.13-free');
    expect(withThinking).toContain('桥接词：Clip-Higher / Group Relative Advantage');
    expect(withThinking).toContain('[DAPO 长思维链强化学习拆解](/hotspots/101)');
    expect(withThinking).toContain('[DAPO arXiv Paper](https://arxiv.org/abs/2503.14476)');
    expect(withThinking).toContain('GRPO 去除了独立 Critic 网络');

    const withoutThinking = compileAgentResearchDigestMarkdown({
      session,
      turns: makeSampleTurns(),
      includeThinking: false,
      runtimeMode: 'fallback',
    });
    expect(withoutThinking).not.toContain('<details>');
    expect(withoutThinking).not.toContain('先通过 SAG2 检索 GRPO 与 DAPO');
    expect(withoutThinking).toContain('已省略');
    expect(withoutThinking).toContain('GRPO 去除了独立 Critic 网络');
  });

  it('filters historical sessions by keyword across title, id, and owner', () => {
    const list: AgentSession[] = [
      { id: 's-mla', title: 'MLA 注意力机制研读', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z' },
      { id: 's-dapo', title: 'DAPO 后训练笔记', owner_username: 'qianxi', created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z' },
    ];
    expect(filterAgentSessions(list, 'mla').map((s) => s.id)).toEqual(['s-mla']);
    expect(filterAgentSessions(list, 'qianxi').map((s) => s.id)).toEqual(['s-dapo']);
    expect(filterAgentSessions(list, '')).toHaveLength(2);
  });
});

describe('Wave 17 PipelineMonitor telemetry, quick-filter & diagnostic snapshot export', () => {
  it('computes pass rate, average review score, and polishing ratio accurately (including polish_pending)', () => {
    const jobs = makeSampleOverview().today_jobs!;
    const telemetry = computePipelineBatchTelemetry(jobs);
    // evaluated = done(2) + failed(1) + polishing(1) = 4 => passRate = 50%
    expect(telemetry.total).toBe(5);
    expect(telemetry.doneCount).toBe(2);
    expect(telemetry.polishingCount).toBe(1);
    expect(telemetry.failedCount).toBe(1);
    expect(telemetry.passRatePct).toBe(50);
    // avg of 92, 88, 81, 72 = 333 / 4 = 83.25 => 83.3
    expect(telemetry.avgReviewScore).toBe(83.3);
    expect(telemetry.scoredCount).toBe(4);
    // polishing ratio = 1 / 5 = 20%
    expect(telemetry.polishingRatioPct).toBe(20);

    const withPendingAlias = computePipelineBatchTelemetry([
      { id: 1, topic_id: 1, title: 'T', status: 'polish_pending', review_score: 80 },
    ]);
    expect(withPendingAlias.polishingCount).toBe(1);
    expect(withPendingAlias.polishingRatioPct).toBe(100);

    const empty = computePipelineBatchTelemetry([]);
    expect(empty.passRatePct).toBeNull();
    expect(empty.avgReviewScore).toBeNull();
    expect(empty.polishingRatioPct).toBe(0);
  });

  it('filters pipeline jobs by keyword and status and compiles diagnostic Markdown & JSON snapshots', () => {
    const overview = makeSampleOverview();
    const jobs = overview.today_jobs!;
    expect(filterPipelineJobs(jobs, 'MLA', 'all').map((j) => j.id)).toEqual([201]);
    expect(filterPipelineJobs(jobs, 'timeout', 'failed').map((j) => j.id)).toEqual([204]);
    expect(filterPipelineJobs(jobs, '', 'polishing').map((j) => j.id)).toEqual([203]);

    const snapshot = buildPipelineDiagnosticSnapshot({
      data: overview,
      jobs,
      scope: 'today',
      keyword: '',
      status: 'all',
      generatedAt: new Date('2026-12-20T04:00:00Z'),
    });
    expect(snapshot.today_cst).toBe('2026-12-20');
    expect(snapshot.telemetry.passRatePct).toBe(50);
    expect(snapshot.notable_jobs.map((j) => j.id)).toEqual([203, 204]);

    const md = compilePipelineDiagnosticMarkdown(snapshot);
    expect(md).toContain('# 高产热点流水线运行诊断快照 (2026-12-20)');
    expect(md).toContain('| 过审率 | 50% |');
    expect(md).toContain('| 平均审稿分 | 83.3 分 |');
    expect(md).toContain('| 待精修占比 | 20% |');
    expect(md).toContain('#204');
    expect(md).toContain('arXiv HTML fetch timeout');
  });
});

describe('Wave 17 AgentChat & PipelineMonitor interactive UI rendering', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    mockGetAgentSessions.mockReset();
    mockGetAgentSession.mockReset();
    mockGetAgentSag2Status.mockReset();
    mockGetPipelineOverview.mockReset();
    URL.createObjectURL = vi.fn(() => 'blob:mock-download');
    URL.revokeObjectURL = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        vi.runOnlyPendingTimers();
        root!.unmount();
      });
      root = null;
    }
    vi.clearAllTimers();
    vi.useRealTimers();
    container?.remove();
    container = null;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('renders AgentChat research toolbar, quick-prompt capsules, instant session search & Markdown export', async () => {
    const sessions: AgentSession[] = [
      { id: 'sess-1', title: 'MLA 与 MoE 论文研读', created_at: '2026-12-20T01:00:00Z', updated_at: '2026-12-20T01:30:00Z' },
      { id: 'sess-2', title: 'RLHF vs GRPO 演进', created_at: '2026-12-19T12:00:00Z', updated_at: '2026-12-19T12:30:00Z' },
    ];
    mockGetAgentSessions.mockResolvedValue(sessions);
    mockGetAgentSag2Status.mockResolvedValue({ mode: 'sandbox', sandbox_healthy: true, total_documents: 1200, passage_count: 9000 });
    mockGetAgentSession.mockResolvedValue({
      ...sessions[0],
      messages: [
        { id: 1, session_id: 'sess-1', role: 'user', content: '盘点 MLA', created_at: '2026-12-20T01:00:00Z' },
        { id: 2, session_id: 'sess-1', role: 'assistant', content: 'MLA 压缩 KV-Cache', thinking_content: '内部推理步骤', created_at: '2026-12-20T01:00:05Z' },
      ],
    });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/ai-agent'] },
          React.createElement(ToastProvider, null, React.createElement(AgentChat))
        )
      );
    });

    expect(container!.querySelector('[data-testid="agent-research-toolbar"]')).not.toBeNull();
    expect(AGENT_RESEARCH_QUICK_PROMPTS.length).toBeGreaterThanOrEqual(4);

    // Click 2026 quick prompt capsule -> fills textarea
    const capsule = container!.querySelector<HTMLButtonElement>('[data-testid="quick-prompt-mla-moe-90"]');
    expect(capsule).not.toBeNull();
    await act(async () => {
      capsule!.click();
    });
    const textarea = container!.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toContain('MLA/MoE');

    // Instant session search filters & renders match pill
    const searchInput = container!.querySelector<HTMLInputElement>('[data-testid="agent-session-quick-search"]')!;
    await act(async () => {
      setInputValue(searchInput, 'GRPO');
    });
    const resultsStrip = container!.querySelector('[data-testid="agent-session-search-results"]');
    expect(resultsStrip?.textContent).toContain('命中 1 条历史会话');
    expect(resultsStrip?.textContent).toContain('RLHF vs GRPO 演进');

    // Download Markdown digest
    const exportBtn = container!.querySelector<HTMLButtonElement>('[data-testid="agent-export-md-btn"]')!;
    expect(exportBtn.disabled).toBe(false);
    await act(async () => {
      exportBtn.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Toggle off thinking block and copy Markdown digest
    const thinkingToggle = container!.querySelector<HTMLInputElement>('[data-testid="agent-export-thinking-toggle"]')!;
    await act(async () => {
      thinkingToggle.click();
    });
    const copyBtn = container!.querySelector<HTMLButtonElement>('[data-testid="agent-copy-md-btn"]')!;
    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedMd = String(writeText.mock.calls[0][0]);
    expect(copiedMd).toContain('MLA 压缩 KV-Cache');
    expect(copiedMd).not.toContain('内部推理步骤');
  });

  it('renders PipelineMonitor telemetry pills, instant quick-filter bar, and .md/.json diagnostic snapshot downloads', async () => {
    mockGetPipelineOverview.mockResolvedValue(makeSampleOverview());
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/pipeline'] },
          React.createElement(ToastProvider, null, React.createElement(PipelineMonitor))
        )
      );
    });

    const pills = container!.querySelector('[data-testid="pipeline-telemetry-pills"]');
    expect(pills?.textContent).toContain('过审率');
    expect(pills?.textContent).toContain('50%');
    expect(pills?.textContent).toContain('83.3 分');
    expect(pills?.textContent).toContain('20%');

    // Quick-filter by status=done recalculates live batch telemetry to 100% pass rate & 90 avg score
    const doneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pipeline-quick-status-done"]')!;
    await act(async () => {
      doneBtn.click();
    });
    expect(container!.querySelector('[data-testid="pipeline-telemetry-pills"]')?.textContent).toContain('100%');
    expect(container!.querySelector('[data-testid="pipeline-telemetry-pills"]')?.textContent).toContain('90 分');

    // Instant keyword search narrows to MLA job
    const quickSearch = container!.querySelector<HTMLInputElement>('[data-testid="pipeline-quick-search"]')!;
    await act(async () => {
      setInputValue(quickSearch, 'MLA');
    });
    expect(container!.textContent).toContain('DeepSeek MLA KV-Cache 压缩极限拆解');
    expect(container!.textContent).not.toContain('GRPO 与 DAPO 后训练稳定性对比');

    // Trigger both .md and .json diagnostic snapshot downloads
    const mdBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pipeline-export-md-btn"]')!;
    const jsonBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pipeline-export-json-btn"]')!;
    let tick = 1797705700000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      tick += 10;
      return tick;
    });
    await act(async () => {
      mdBtn.click();
    });
    await act(async () => {
      jsonBtn.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });
});

describe('Wave 17 AST Rules-of-Hooks (React #310), zero-alert & layout guards', () => {
  const TARGETS = ['AgentChat.tsx', 'PipelineMonitor.tsx'];
  const HOOK_NAMES = new Set(['useState', 'useEffect', 'useMemo', 'useCallback', 'useRef', 'useContext', 'usePageMeta']);

  function scanHooksAst(fileName: string, source: string): string[] {
    const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const collectDirectHooks = (node: ts.Node, out: string[]) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && HOOK_NAMES.has(expr.text)) out.push(expr.text);
      }
      ts.forEachChild(node, (child) => collectDirectHooks(child, out));
    };

    const hasDirectReturn = (node: ts.Node): boolean => {
      let found = false;
      const walk = (n: ts.Node) => {
        if (found || ts.isFunctionLike(n) || ts.isClassLike(n)) return;
        if (ts.isReturnStatement(n)) { found = true; return; }
        ts.forEachChild(n, walk);
      };
      walk(node);
      return found;
    };

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !/^[A-Z]/.test(decl.name.text) || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) || !ts.isBlock(decl.initializer.body)) continue;
        let seenReturn = false;
        for (const s of decl.initializer.body.statements) {
          if (seenReturn) {
            const hooks: string[] = [];
            collectDirectHooks(s, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:after-return:${h}`);
          }
          if (ts.isIfStatement(s)) {
            const hooks: string[] = [];
            collectDirectHooks(s.thenStatement, hooks);
            if (s.elseStatement) collectDirectHooks(s.elseStatement, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:inside-if:${h}`);
            if (hasDirectReturn(s)) seenReturn = true;
          } else if (ts.isReturnStatement(s)) {
            seenReturn = true;
          }
        }
      }
    }
    return violations;
  }

  for (const filename of TARGETS) {
    it(`${filename} obeys Rules-of-Hooks, has zero native alert/confirm/prompt, and stays compact (<450 lines)`, () => {
      const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', filename), 'utf8');
      expect(scanHooksAst(filename, source)).toEqual([]);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)?alert\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)confirm\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)prompt\s*\(/);
      expect(source.split('\n').length).toBeLessThan(450);
    });
  }

  it('PipelineMonitor header action area enforces flex-wrap to prevent title squeezing', () => {
    const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'PipelineMonitor.tsx'), 'utf8');
    expect(source).toContain('actions={');
    expect(source).toContain('flex flex-wrap items-center gap-2');
  });
});
