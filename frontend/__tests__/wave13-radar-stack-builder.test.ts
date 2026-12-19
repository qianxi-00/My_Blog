import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../api/config', () => ({
  default: {
    get: vi.fn(() =>
      Promise.resolve({
        data: {
          summary: {
            total_blips: 32,
            total_articles: 57,
            total_hotspots: 1264,
            recent_30d_total: 148,
            avg_review_score: 90.4,
            ring_counts: { adopt: 10, trial: 10, assess: 8, hold: 4 },
            quadrant_stats: {
              architecture: { doc_count: 320, article_count: 16, hotspot_count: 304, recent_30d: 40, blip_count: 8, avg_review_score: 91.0 },
              inference: { doc_count: 295, article_count: 14, hotspot_count: 281, recent_30d: 35, blip_count: 8, avg_review_score: 90.5 },
              alignment: { doc_count: 310, article_count: 12, hotspot_count: 298, recent_30d: 36, blip_count: 8, avg_review_score: 90.2 },
              agents: { doc_count: 396, article_count: 15, hotspot_count: 381, recent_30d: 37, blip_count: 8, avg_review_score: 89.9 },
            },
          },
          blips: {},
          monthly_trends: [],
          milestone_links: {},
          top_tags: [],
          generated_at: '2026-12-19T00:00:00Z',
        },
      }),
    ),
  },
}));

import { ToastProvider } from '../components/Toast';
import TechRadar from '../pages/TechRadar';
import {
  RADAR_BLIPS,
  RADAR_STACK_PRESETS,
  RADAR_STACK_STORAGE_KEY,
  buildStackAdrMarkdown,
  buildStackPoroPrompt,
  evaluateRadarStack,
  loadRadarStackFromStorage,
  sanitizeRadarStackIds,
  saveRadarStackToStorage,
} from '../utils/radarData';

describe('Wave 13 radarData: Team AI Tech Stack Evaluator, Risk Engine & ADR Export', () => {
  it('provides 3 valid high-robustness reference stack presets with zero HOLD blips', () => {
    expect(RADAR_STACK_PRESETS).toHaveLength(3);
    const names = RADAR_STACK_PRESETS.map((p) => p.name);
    expect(names).toEqual([
      '高性价比推理服务栈',
      '前沿大模型后训练研发栈',
      '企业级零幻觉安全 Agent 栈',
    ]);

    const blipMap = new Map(RADAR_BLIPS.map((b) => [b.id, b]));
    for (const preset of RADAR_STACK_PRESETS) {
      expect(preset.blipIds.length).toBeGreaterThanOrEqual(5);
      for (const id of preset.blipIds) {
        expect(blipMap.has(id)).toBe(true);
        expect(blipMap.get(id)?.ring).not.toBe('hold');
      }
      const ev = evaluateRadarStack(preset.blipIds);
      expect(ev.matchedPresetId).toBe(preset.id);
      expect(ev.criticalCount).toBe(0);
      expect(ev.robustnessScore).toBeGreaterThanOrEqual(85);
      expect(ev.grade).toBe('S');
    }
  });

  it('handles empty selection, sanitizes unknown/duplicate IDs, and scores balanced stacks accurately', () => {
    const empty = evaluateRadarStack([]);
    expect(empty.totalCount).toBe(0);
    expect(empty.robustnessScore).toBe(0);
    expect(empty.grade).toBe('empty');
    expect(empty.quadrantBalanceScore).toBe(0);
    expect(empty.risks).toEqual([]);

    const cleaned = sanitizeRadarStackIds([
      'gqa-mla',
      'unknown-blip-id',
      'gqa-mla',
      'mcp-tool-protocol',
    ]);
    expect(cleaned).toEqual(['gqa-mla', 'mcp-tool-protocol']);

    // Perfectly balanced 4-quadrant ADOPT stack -> 100 balance & 100 robustness
    const balanced = evaluateRadarStack([
      'gqa-mla',
      'continuous-batching-chunked-prefill',
      'grpo-rlvr',
      'mcp-tool-protocol',
    ]);
    expect(balanced.coveredQuadrants).toBe(4);
    expect(balanced.quadrantBalanceScore).toBe(100);
    expect(balanced.robustnessScore).toBe(100);
    expect(balanced.risks).toHaveLength(0);
  });

  it('detects HOLD blips, missing sandbox on autonomous execution, missing harness, duplication & frontier overload', () => {
    // 1. Autonomous GUI execution without MCP sandbox + HOLD anti-pattern
    const risky = evaluateRadarStack([
      'computer-use-gui-agent',
      'unpruned-prompt-stuffing',
      'dense-vector-db-bloat',
      'agentic-sag2',
    ]);
    const riskIds = risky.risks.map((r) => r.id);
    expect(riskIds).toContain('hold-ring-selected');
    expect(riskIds).toContain('autonomous-agent-without-sandbox');
    expect(riskIds).toContain('agent-without-deterministic-harness');
    expect(riskIds).toContain('retrieval-stack-duplication');
    expect(risky.criticalCount).toBe(2);
    expect(risky.robustnessScore).toBeLessThan(30);
    expect(risky.grade).toBe('C');

    // Adding MCP sandbox & Agent Harness resolves both agent safety alerts
    const hardened = evaluateRadarStack([
      'computer-use-gui-agent',
      'agentic-sag2',
      'mcp-tool-protocol',
      'structured-agent-harness',
    ]);
    const hardenedRiskIds = hardened.risks.map((r) => r.id);
    expect(hardenedRiskIds).not.toContain('autonomous-agent-without-sandbox');
    expect(hardenedRiskIds).not.toContain('agent-without-deterministic-harness');
    expect(hardened.criticalCount).toBe(0);

    // 2. Excessive ASSESS ratio + PD disaggregation without Chunked Prefill
    const frontierHeavy = evaluateRadarStack([
      'test-time-lora',
      'ssm-hybrid',
      'diffusion-world-models',
      'pd-disaggregation',
    ]);
    const fIds = frontierHeavy.risks.map((r) => r.id);
    expect(fIds).toContain('excessive-assess-ratio');
    expect(fIds).toContain('pd-disaggregation-without-chunked-prefill');

    // 3. Single-quadrant blindspot info notice
    const singleQuad = evaluateRadarStack([
      'flash-attention',
      'gqa-mla',
      'sparse-moe',
    ]);
    expect(singleQuad.coveredQuadrants).toBe(1);
    expect(singleQuad.risks.map((r) => r.id)).toContain('single-quadrant-blindspot');
  });

  it('persists and loads stack state cleanly via devlog:radar-stack:v1 with corruption guards', () => {
    expect(RADAR_STACK_STORAGE_KEY).toBe('devlog:radar-stack:v1');

    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };

    expect(saveRadarStackToStorage(['gqa-mla', 'invalid-id', 'mcp-tool-protocol'], '测试栈', fakeStorage)).toBe(true);
    const raw = mem.get(RADAR_STACK_STORAGE_KEY);
    expect(raw).toBeTruthy();

    const loaded = loadRadarStackFromStorage(fakeStorage);
    expect(loaded.blipIds).toEqual(['gqa-mla', 'mcp-tool-protocol']);
    expect(loaded.stackName).toBe('测试栈');

    // Corrupted JSON degrades safely
    mem.set(RADAR_STACK_STORAGE_KEY, '{broken json');
    expect(loadRadarStackFromStorage(fakeStorage)).toEqual({ blipIds: [], stackName: '' });

    // Legacy plain array degrades cleanly
    mem.set(RADAR_STACK_STORAGE_KEY, JSON.stringify(['grpo-rlvr', 'bogus']));
    expect(loadRadarStackFromStorage(fakeStorage)).toEqual({ blipIds: ['grpo-rlvr'], stackName: '' });

    // Null storage (SSR) degrades cleanly
    expect(loadRadarStackFromStorage(null)).toEqual({ blipIds: [], stackName: '' });
    expect(saveRadarStackToStorage(['gqa-mla'], 'x', null)).toBe(false);
  });

  it('generates standard ADR Markdown report & CTO poro-ask architecture review prompt', () => {
    const ev = evaluateRadarStack([
      'gqa-mla',
      'continuous-batching-chunked-prefill',
      'computer-use-gui-agent',
      'unpruned-prompt-stuffing',
    ]);
    const md = buildStackAdrMarkdown(ev, {
      stackName: '企业研发提效底座',
      date: '2026-12-19',
      origin: 'https://blog.qianxi7988.me',
    });

    expect(md).toContain('# Architecture Decision Record (ADR)：2026 团队 AI 技术栈选型评估报告');
    expect(md).toContain('ADR-20261219-AI-STACK');
    expect(md).toContain('企业研发提效底座');
    expect(md).toContain('Needs Revision');
    expect(md).toContain('GQA / DeepSeek MLA 低秩注意力');
    expect(md).toContain('引入自主执行能力却缺少安全沙箱隔离');
    expect(md).toContain('强制整改与替代清退（HOLD 谨慎避坑）');
    expect(md).toContain('https://blog.qianxi7988.me/radar');

    const prompt = buildStackPoroPrompt(ev, '企业研发提效底座');
    expect(prompt).toContain('企业研发提效底座');
    expect(prompt).toContain('成熟度稳健分');
    expect(prompt).toContain('引入自主执行能力却缺少安全沙箱隔离');
    expect(prompt).toContain('30/60/90');
  });
});

describe('Wave 13 TechRadar UI: Stack Builder, Presets, Quick-Fix, ADR Download & Poro Review', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders Stack Builder panel safely during SSR', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/radar'] },
        React.createElement(ToastProvider, null, React.createElement(TechRadar)),
      ),
    );
    expect(html).toContain('data-radar-stack-builder="1"');
    expect(html).toContain('团队 AI 技术栈组合构建与风险评估器');
    expect(html).toContain('高性价比推理服务栈');
    expect(html).toContain('前沿大模型后训练研发栈');
    expect(html).toContain('企业级零幻觉安全 Agent 栈');
  });

  it('supports applying presets, localStorage persistence, risk alerts, quick-fix, ADR download & poro-ask', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    let askedQuestion = '';
    const onPoroAsk = (ev: Event) => {
      askedQuestion = (ev as CustomEvent<{ question: string }>).detail?.question || '';
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const createObjectURLSpy = vi.fn(() => 'blob:mock-adr');
    const revokeObjectURLSpy = vi.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURLSpy;
    URL.revokeObjectURL = revokeObjectURLSpy;
    let downloadedName = '';
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download;
    });

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/radar?blip=computer-use-gui-agent'] },
          React.createElement(ToastProvider, null, React.createElement(TechRadar)),
        ),
      );
    });

    // 1. Toggle selected blip (computer-use-gui-agent) via verdict card -> triggers missing sandbox critical risk
    const verdictToggle = host.querySelector('[data-verdict-stack-toggle="1"]') as HTMLButtonElement | null;
    expect(verdictToggle).not.toBeNull();
    await act(async () => {
      verdictToggle!.click();
    });

    expect(host.querySelector('[data-stack-risk-id="autonomous-agent-without-sandbox"]')).not.toBeNull();
    expect(host.querySelector('[data-blip-id="computer-use-gui-agent"]')?.getAttribute('data-in-stack')).toBe('1');

    // Verify localStorage persistence immediately
    const storedAfterToggle = JSON.parse(window.localStorage.getItem(RADAR_STACK_STORAGE_KEY) || '{}');
    expect(storedAfterToggle.blipIds).toContain('computer-use-gui-agent');

    // 2. Click quick-fix button to add MCP read-only sandbox -> resolves critical risk
    const quickFixBtn = host.querySelector(
      '[data-stack-quick-fix="autonomous-agent-without-sandbox"]',
    ) as HTMLButtonElement | null;
    expect(quickFixBtn).not.toBeNull();
    await act(async () => {
      quickFixBtn!.click();
    });
    expect(host.querySelector('[data-stack-risk-id="autonomous-agent-without-sandbox"]')).toBeNull();
    expect(host.querySelector('[data-stack-chip="mcp-tool-protocol"]')).not.toBeNull();

    // 3. Apply one-click preset: 企业级零幻觉安全 Agent 栈
    const presetBtn = host.querySelector(
      '[data-stack-preset="enterprise-safe-agent"]',
    ) as HTMLButtonElement | null;
    expect(presetBtn).not.toBeNull();
    await act(async () => {
      presetBtn!.click();
    });

    const scoreEl = host.querySelector('[data-stack-robustness-score="1"]');
    expect(Number(scoreEl?.textContent || '0')).toBeGreaterThanOrEqual(90);

    // 4. Preview ADR inline & trigger ADR download
    const previewBtn = host.querySelector('[data-stack-preview-adr="1"]') as HTMLButtonElement | null;
    expect(previewBtn).not.toBeNull();
    await act(async () => {
      previewBtn!.click();
    });
    const previewText = host.querySelector('[data-stack-adr-preview-content="1"]')?.textContent || '';
    expect(previewText).toContain('Architecture Decision Record (ADR)');
    expect(previewText).toContain('企业级零幻觉安全 Agent 栈');

    const downloadBtn = host.querySelector('[data-stack-download-adr="1"]') as HTMLButtonElement | null;
    expect(downloadBtn).not.toBeNull();
    await act(async () => {
      downloadBtn!.click();
    });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-adr');
    expect(downloadedName).toMatch(/^ADR-\d{8}-ai-tech-stack\.md$/);

    // 5. Ask Poro for CTO architecture review
    const poroStackBtn = host.querySelector('[data-stack-poro-ask="1"]') as HTMLButtonElement | null;
    expect(poroStackBtn).not.toBeNull();
    await act(async () => {
      poroStackBtn!.click();
    });
    expect(askedQuestion).toContain('企业级零幻觉安全 Agent 栈');
    expect(askedQuestion).toContain('MCP + 只读沙箱');

    // 6. Unmount & remount -> hydrates persisted stack from localStorage
    await act(async () => {
      root.unmount();
    });
    const root2 = createRoot(host);
    await act(async () => {
      root2.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/radar'] },
          React.createElement(ToastProvider, null, React.createElement(TechRadar)),
        ),
      );
    });
    expect(host.querySelector('[data-stack-chip="agentic-sag2"]')).not.toBeNull();

    // Cleanup
    clickSpy.mockRestore();
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root2.unmount();
    });
    host.remove();
  });
});
