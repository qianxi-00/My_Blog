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
import ResearchRoadmaps from '../pages/ResearchRoadmaps';
import {
  SPRINT_EXAM_URL,
  SPRINT_WEEKLY_TIERS,
  SprintWeeklyHours,
  buildSprintChecklistMarkdown,
  buildSprintPlan,
} from '../utils/sprintPlanner';
import {
  RoadmapNode,
  RoadmapTrack,
  RoadmapsApiResponse,
  computeRoadmapNodeDependencies,
} from '../utils/studyCalendar';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeNode(
  nodeId: string,
  title: string,
  minutes: number,
  kind: RoadmapNode['kind'] = 'article',
  opts: Partial<RoadmapNode> = {},
): RoadmapNode {
  return {
    node_id: nodeId,
    kind,
    entity_id: opts.entity_id ?? null,
    title,
    summary: `${title} 摘要`,
    url: opts.url ?? `/articles/${nodeId.replace(/[^a-z0-9]/gi, '')}`,
    badge: opts.badge ?? (kind === 'curriculum' ? '教学专栏' : '原创长文'),
    category: opts.category ?? 'LLM 系统与推理',
    tags: opts.tags ?? ['LLM', 'Inference'],
    published: opts.published ?? true,
    estimated_minutes: minutes,
    difficulty_level: opts.difficulty_level ?? 'intermediate',
    series_key: opts.series_key ?? null,
    lesson_order: opts.lesson_order ?? null,
    progress_key: opts.progress_key ?? nodeId,
  };
}

/**
 * 构造总时长 1800 分钟（30 小时）的 4 阶段跨语料路线图，
 * 在 4h/8h/14h/20h 四档下分别产生严格递减的 9 > 5 > 3 > 2 周冲刺排期。
 */
function makeLongSprintTrack(): RoadmapTrack {
  const stage1Nodes = [
    makeNode('article:1', 'Transformer 计算量与算术强度推导', 180, 'article', {
      url: '/articles/1',
      tags: ['Transformer', 'FLOPs'],
    }),
    makeNode('curriculum:llm-arch-inference:1', '专栏第 1 讲：KV Cache 显存账本', 180, 'curriculum', {
      url: '/hotspots/101',
      badge: '专栏第 1 讲',
      series_key: 'llm-arch-inference',
      lesson_order: 1,
      progress_key: 'llm-arch-inference:1',
    }),
    makeNode('article:2', 'RoPE 旋转位置编码与外推直觉', 180, 'article', {
      url: '/articles/2',
      tags: ['RoPE', 'Attention'],
    }),
  ];

  const stage2Nodes = [
    makeNode('curriculum:llm-arch-inference:2', '专栏第 2 讲：GQA 与 MLA 压缩机制', 210, 'curriculum', {
      url: '/hotspots/102',
      badge: '专栏第 2 讲',
      series_key: 'llm-arch-inference',
      lesson_order: 2,
      progress_key: 'llm-arch-inference:2',
    }),
    makeNode('article:3', 'FlashAttention 分块在线 Softmax 证明', 210, 'article', {
      url: '/articles/3',
      tags: ['FlashAttention', 'CUDA'],
    }),
  ];

  const stage3Nodes = [
    makeNode('curriculum:llm-arch-inference:3', '专栏第 3 讲：PagedAttention 与 Radix 前缀共享', 210, 'curriculum', {
      url: '/hotspots/103',
      badge: '专栏第 3 讲',
      series_key: 'llm-arch-inference',
      lesson_order: 3,
      progress_key: 'llm-arch-inference:3',
    }),
    makeNode('hotspot:201', 'PD 分离与 Mooncake 传输调度精读', 210, 'hotspot', {
      url: '/hotspots/201',
      badge: '前沿精读',
      tags: ['PD', 'Mooncake'],
    }),
  ];

  const stage4Nodes = [
    makeNode('lab:1', '推理显存与 PD 分离交互计算器实操', 210, 'lab', {
      url: '/calculators?tab=pd-disagg',
      badge: '交互实验',
    }),
    makeNode('deck:1', '全栈推理核心概念 SRS 闪卡通关', 210, 'deck', {
      url: '/deck',
      badge: '闪卡巩固',
    }),
  ];

  const totalMinutes = 1800;
  return {
    id: 'llm-inference-sprint',
    code: 'LINE 03',
    title: '大模型架构与高并发推理引擎通关',
    subtitle: '从 FLOPs 账本到 PagedAttention 与 PD 分离',
    description: '用于验证拓扑感知冲刺排期算法的完整 30h 测试路线图',
    icon: 'Cpu',
    accent: 'indigo',
    difficulty: '进阶 → 硬核',
    badge: {
      id: 'badge-inference-arch',
      title: '推理架构师 · 显存炼金术士',
      icon: 'Trophy',
      description: '精通注意力加速、量化与在线推理系统调度',
    },
    series_keys: ['llm-arch-inference'],
    stats: {
      total_nodes: 9,
      article_count: 3,
      curriculum_count: 3,
      curriculum_published: 3,
      hotspot_count: 1,
      lab_count: 2,
      forum_count: 0,
      estimated_minutes: totalMinutes,
      estimated_hours: 30,
    },
    stages: [
      {
        stage_id: 's1',
        stage_number: 1,
        stage_key: 'foundations',
        title: 'Stage 1 · 架构与显存基础',
        subtitle: 'Roofline 与 KV Cache',
        node_count: stage1Nodes.length,
        estimated_minutes: 540,
        nodes: stage1Nodes,
      },
      {
        stage_id: 's2',
        stage_number: 2,
        stage_key: 'attention',
        title: 'Stage 2 · 注意力与内核加速',
        subtitle: 'MLA 与 FlashAttention',
        node_count: stage2Nodes.length,
        estimated_minutes: 420,
        nodes: stage2Nodes,
      },
      {
        stage_id: 's3',
        stage_number: 3,
        stage_key: 'serving',
        title: 'Stage 3 · 在线服务与 PD 分离',
        subtitle: 'PagedAttention 与调度',
        node_count: stage3Nodes.length,
        estimated_minutes: 420,
        nodes: stage3Nodes,
      },
      {
        stage_id: 's4',
        stage_number: 4,
        stage_key: 'practice',
        title: 'Stage 4 · 仿真实验与闪卡巩固',
        subtitle: '计算器与 SRS 闭环',
        node_count: stage4Nodes.length,
        estimated_minutes: 420,
        nodes: stage4Nodes,
      },
    ],
  };
}

function collectAllNodeIds(track: RoadmapTrack): string[] {
  return track.stages.flatMap((s) => s.nodes.map((n) => n.node_id));
}

describe('Wave 16 sprintPlanner.ts pure engine', () => {
  it('exposes exactly 4 weekly effort tiers (4h / 8h / 14h / 20h)', () => {
    expect(SPRINT_WEEKLY_TIERS.map((t) => t.hours)).toEqual([4, 8, 14, 20]);
    expect(SPRINT_WEEKLY_TIERS.map((t) => t.label)).toEqual([
      '4h/周 轻松业余',
      '8h/周 稳健进阶',
      '14h/周 高强冲刺',
      '20h/周 全脱产集训',
    ]);
  });

  it('produces monotonically decreasing totalWeeks as weeklyHours increases', () => {
    const track = makeLongSprintTrack();
    const tiers: SprintWeeklyHours[] = [4, 8, 14, 20];
    const plans = tiers.map((hours) =>
      buildSprintPlan({
        track,
        masteredIds: [],
        weeklyHours: hours,
        startDate: '2026-12-20',
        baseUrl: 'https://blog.qianxi7988.me',
      }),
    );

    const weekCounts = plans.map((p) => p.totalWeeks);
    expect(weekCounts[0]).toBeGreaterThan(weekCounts[1]);
    expect(weekCounts[1]).toBeGreaterThan(weekCounts[2]);
    expect(weekCounts[2]).toBeGreaterThan(weekCounts[3]);
    expect(weekCounts[3]).toBeGreaterThanOrEqual(2);

    // Finish dates also strictly decrease
    expect(plans[0].estimatedFinishDate > plans[1].estimatedFinishDate).toBe(true);
    expect(plans[1].estimatedFinishDate > plans[2].estimatedFinishDate).toBe(true);
    expect(plans[2].estimatedFinishDate > plans[3].estimatedFinishDate).toBe(true);
  });

  it('skips mastered nodes automatically and preserves topological prerequisite ordering', () => {
    const track = makeLongSprintTrack();
    const mastered = new Set(['article:1', 'curriculum:llm-arch-inference:1']);
    const plan = buildSprintPlan({
      track,
      masteredIds: mastered,
      weeklyHours: 8,
      startDate: '2026-12-21',
      baseUrl: 'https://blog.qianxi7988.me',
    });

    expect(plan.isGraduated).toBe(false);
    expect(plan.masteredCount).toBe(2);
    expect(plan.remainingCount).toBe(7);
    expect(plan.totalRemainingMinutes).toBe(1800 - 180 - 180);
    expect(plan.totalRemainingHours).toBe(24);

    const scheduledIds = plan.weeks.flatMap((w) => w.items.map((i) => i.nodeId));
    expect(scheduledIds).not.toContain('article:1');
    expect(scheduledIds).not.toContain('curriculum:llm-arch-inference:1');
    expect(scheduledIds).toHaveLength(7);

    // Topological invariant: every unmastered prerequisite appears at or before its dependent
    const position = new Map<string, number>();
    scheduledIds.forEach((id, idx) => position.set(id, idx));
    for (const id of scheduledIds) {
      const dep = computeRoadmapNodeDependencies(track, id);
      for (const prereqId of dep?.prerequisiteIds ?? []) {
        if (mastered.has(prereqId)) continue;
        expect(position.get(prereqId)).toBeLessThan(position.get(id)!);
      }
    }
  });

  it('handles 100% graduated boundary state with congratulation & exam CTA', () => {
    const track = makeLongSprintTrack();
    const allIds = collectAllNodeIds(track);
    const plan = buildSprintPlan({
      track,
      masteredIds: allIds,
      weeklyHours: 8,
      startDate: '2026-12-25',
      baseUrl: 'https://blog.qianxi7988.me',
    });

    expect(plan.isGraduated).toBe(true);
    expect(plan.remainingCount).toBe(0);
    expect(plan.totalRemainingMinutes).toBe(0);
    expect(plan.totalRemainingHours).toBe(0);
    expect(plan.totalWeeks).toBe(0);
    expect(plan.weeks).toHaveLength(0);
    expect(plan.estimatedFinishDate).toBe('2026-12-25');
    expect(plan.examUrl).toBe(SPRINT_EXAM_URL);
    expect(plan.graduationMessage).toContain('恭喜全线通关');
    expect(plan.graduationMessage).toContain(track.badge.title);

    const md = buildSprintChecklistMarkdown(plan);
    expect(md).toContain('满级毕业达成');
    expect(md).toContain('- [x] 全线通关达成');
    expect(md).toContain('https://blog.qianxi7988.me/deck?mode=exam');
  });

  it('generates valid GFM checklist markdown with mastered [x] and weekly [ ] tasks', () => {
    const track = makeLongSprintTrack();
    const plan = buildSprintPlan({
      track,
      masteredIds: ['article:1'],
      weeklyHours: 14,
      startDate: '2026-12-20',
      baseUrl: 'https://blog.qianxi7988.me',
    });

    const md = buildSprintChecklistMarkdown(plan);
    expect(md).toContain('# LINE 03 · 大模型架构与高并发推理引擎通关 — 周度冲刺打卡清单');
    expect(md).toContain('14h/周 高强冲刺');
    expect(md).toContain(
      '- [x] 已掌握先修: [Transformer 计算量与算术强度推导](https://blog.qianxi7988.me/articles/1)',
    );
    expect(md).toContain('- [ ] Week 1: [专栏第 1 讲：KV Cache 显存账本](https://blog.qianxi7988.me/hotspots/101)');
    expect(md).toContain('里程碑目标：');
    expect(md).toContain('https://blog.qianxi7988.me/deck?mode=exam');
  });
});

describe('Wave 16 ResearchRoadmaps.tsx Sprint Planner integration & static guards', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    host.remove();
  });

  function makeMockResponse(track: RoadmapTrack): RoadmapsApiResponse {
    return {
      summary: {
        total_tracks: 1,
        total_nodes: track.stats.total_nodes,
        total_articles_in_corpus: 57,
        fused_article_count: track.stats.article_count,
        fused_curriculum_count: track.stats.curriculum_count,
        published_curriculum_count: track.stats.curriculum_published,
        fused_hotspot_count: track.stats.hotspot_count,
        fused_forum_count: track.stats.forum_count,
        total_hotspots_in_corpus: 1044,
        total_estimated_hours: track.stats.estimated_hours,
      },
      tracks: [track],
      generated_at: '2026-12-20T00:00:00Z',
    };
  }

  it('expands Sprint Planner panel, switches weekly tiers dynamically, copies GFM checklist, and shows graduation banner at 100%', async () => {
    const track = makeLongSprintTrack();
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: makeMockResponse(track) } as never);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/roadmaps'] },
            React.createElement(ToastProvider, null, React.createElement(ResearchRoadmaps)),
          ),
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      const panel = host.querySelector('[data-testid="sprint-planner-panel"]');
      expect(panel).not.toBeNull();

      // Expand collapsible Sprint Planner
      const toggleBtn = host.querySelector('[data-testid="sprint-planner-toggle"]') as HTMLButtonElement;
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      await act(async () => {
        toggleBtn.click();
      });
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

      // Switch between 4h and 20h tiers -> week count drops sharply
      const tier4 = host.querySelector('[data-sprint-tier="4"]') as HTMLButtonElement;
      const tier20 = host.querySelector('[data-sprint-tier="20"]') as HTMLButtonElement;
      await act(async () => {
        tier4.click();
      });
      const weeks4Text = host.querySelector('[data-testid="sprint-total-weeks"]')?.textContent ?? '';
      const weeks4Num = parseInt(weeks4Text, 10);

      await act(async () => {
        tier20.click();
      });
      const weeks20Text = host.querySelector('[data-testid="sprint-total-weeks"]')?.textContent ?? '';
      const weeks20Num = parseInt(weeks20Text, 10);
      expect(weeks4Num).toBeGreaterThan(weeks20Num);

      // Copy GFM checklist to clipboard
      const copyBtn = host.querySelector('[data-testid="copy-sprint-md-btn"]') as HTMLButtonElement;
      expect(copyBtn).not.toBeNull();
      await act(async () => {
        copyBtn.click();
      });
      expect(writeTextMock).toHaveBeenCalledTimes(1);
      expect(writeTextMock.mock.calls[0][0]).toContain('- [ ] Week 1:');
      expect(writeTextMock.mock.calls[0][0]).toContain('20h/周 全脱产集训');

      // Toggle all nodes mastered -> graduation banner + /deck?mode=exam CTA appear
      for (const nodeId of collectAllNodeIds(track)) {
        const nodeToggle = host.querySelector(`[data-toggle-node="${nodeId}"]`) as HTMLButtonElement;
        expect(nodeToggle).not.toBeNull();
        await act(async () => {
          nodeToggle.click();
        });
      }

      const gradBanner = host.querySelector('[data-testid="sprint-graduated-banner"]');
      expect(gradBanner).not.toBeNull();
      expect(gradBanner?.textContent).toContain('满级毕业达成');

      const examCta = host.querySelector('[data-testid="sprint-exam-cta"]') as HTMLAnchorElement;
      expect(examCta).not.toBeNull();
      expect(examCta.getAttribute('href')).toBe('/deck?mode=exam');
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('passes strict React Error #310 Rules-of-Hooks and zero alert() static checks', () => {
    const pageSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/ResearchRoadmaps.tsx'), 'utf-8');
    const utilSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'utils/sprintPlanner.ts'), 'utf-8');

    // Zero native alert()
    expect(/\balert\s*\(/.test(pageSrc)).toBe(false);
    expect(/\balert\s*\(/.test(utilSrc)).toBe(false);

    // Every hook in ResearchRoadmaps strictly precedes the first early return
    const lines = pageSrc.split(/\r?\n/);
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SearchParams)\s*(?:<[^>]*>)?\s*\(/;
    const compStart = lines.findIndex((line) => /^const\s+ResearchRoadmaps\s*:\s*React\.FC/.test(line));
    expect(compStart).toBeGreaterThanOrEqual(0);

    let firstEarlyReturn = -1;
    for (let i = compStart + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^};/.test(line)) break;
      if (firstEarlyReturn === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
        const snippet = lines.slice(i, i + 4).join('\n');
        if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
          firstEarlyReturn = i;
          continue;
        }
      }
      if (firstEarlyReturn !== -1 && HOOK_CALL_RE.test(line)) {
        throw new Error(
          `React Error #310 violation at ResearchRoadmaps.tsx:${i + 1}: "${line.trim()}" after early return at line ${firstEarlyReturn + 1}`,
        );
      }
    }
    expect(firstEarlyReturn).toBeGreaterThan(compStart);
  });
});
