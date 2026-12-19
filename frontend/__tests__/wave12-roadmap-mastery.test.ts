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
  RoadmapTrack,
  RoadmapsApiResponse,
  buildRoadmapAchievementPosterPayload,
  computeRoadmapMasteryStats,
  computeRoadmapNodeDependencies,
  findNextRecommendedNode,
  getStageSelfCheckQuestions,
} from '../utils/studyCalendar';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeWave12SampleTrack(): RoadmapTrack {
  return {
    id: 'rl-post-training-mastery',
    code: 'LINE 01',
    title: '强化学习与大模型后训练通关',
    subtitle: '从 MDP 到 GRPO 与 RLVR',
    description: '跨语料强化学习技能树测试数据',
    icon: 'Target',
    accent: 'violet',
    difficulty: '入门 → 硬核',
    badge: {
      id: 'badge-rl-master',
      title: '策略大师 · RLVR 领航员',
      icon: 'Trophy',
      description: '掌握 Bellman 到 GRPO 完整后训练闭环',
    },
    series_keys: ['rl-post-training'],
    stats: {
      total_nodes: 5,
      article_count: 1,
      curriculum_count: 3,
      curriculum_published: 2,
      hotspot_count: 0,
      lab_count: 1,
      forum_count: 0,
      estimated_minutes: 108,
      estimated_hours: 1.8,
    },
    stages: [
      {
        stage_id: 'rl-post-training-mastery:stage-1',
        stage_number: 1,
        stage_key: 'foundations',
        title: 'Stage 1 · 数学与直觉基石',
        subtitle: 'MDP 与贝尔曼方程',
        node_count: 2,
        estimated_minutes: 42,
        nodes: [
          {
            node_id: 'article:101',
            kind: 'article',
            entity_id: 101,
            title: '马尔可夫决策过程与贝尔曼方程手算',
            summary: '原创数学推导长文，含完整矩阵展开',
            url: '/articles/101',
            badge: '原创长文',
            category: '强化学习',
            tags: ['RL', 'MDP'],
            published: true,
            estimated_minutes: 24,
            difficulty_level: 'beginner',
            series_key: null,
            lesson_order: null,
            progress_key: 'article:101',
          },
          {
            node_id: 'curriculum:rl-post-training:1',
            kind: 'curriculum',
            entity_id: 501,
            title: '强化学习直觉入门：MDP 五元组与折扣回报手算',
            summary: '第 1 讲系统教学专栏',
            url: '/hotspots/501',
            badge: '专栏第 1 讲',
            category: '强化学习与大模型后训练决策',
            tags: ['RL', 'MDP'],
            published: true,
            estimated_minutes: 18,
            difficulty_level: 'beginner',
            series_key: 'rl-post-training',
            lesson_order: 1,
            progress_key: 'rl-post-training:1',
          },
        ],
      },
      {
        stage_id: 'rl-post-training-mastery:stage-2',
        stage_number: 2,
        stage_key: 'algorithms',
        title: 'Stage 2 · 核心算法拆解',
        subtitle: 'PPO 到 GRPO 组内相对优势',
        node_count: 2,
        estimated_minutes: 46,
        nodes: [
          {
            node_id: 'curriculum:rl-post-training:6',
            kind: 'curriculum',
            entity_id: 506,
            title: 'PPO 裁剪目标与 KL 护栏精解',
            summary: '第 6 讲系统教学专栏',
            url: '/hotspots/506',
            badge: '专栏第 6 讲',
            category: '强化学习与大模型后训练决策',
            tags: ['RL', 'PPO'],
            published: true,
            estimated_minutes: 26,
            difficulty_level: 'intermediate',
            series_key: 'rl-post-training',
            lesson_order: 6,
            progress_key: 'rl-post-training:6',
          },
          {
            node_id: 'curriculum:rl-post-training:8',
            kind: 'curriculum',
            entity_id: null,
            title: 'GRPO 组内相对优势手算推演：省掉一半显存',
            summary: '第 8 讲系统教学专栏',
            url: '/constellation?view=curriculum&track=rl-post-training',
            badge: '专栏第 8 讲',
            category: '强化学习与大模型后训练决策',
            tags: ['GRPO', 'PPO'],
            published: false,
            estimated_minutes: 20,
            difficulty_level: 'intermediate',
            series_key: 'rl-post-training',
            lesson_order: 8,
            progress_key: 'rl-post-training:8',
          },
        ],
      },
      {
        stage_id: 'rl-post-training-mastery:stage-3',
        stage_number: 3,
        stage_key: 'systems',
        title: 'Stage 3 · 系统扩展与前沿变体',
        subtitle: 'RLVR 推理涌现',
        node_count: 0,
        estimated_minutes: 0,
        nodes: [],
      },
      {
        stage_id: 'rl-post-training-mastery:stage-4',
        stage_number: 4,
        stage_key: 'practice',
        title: 'Stage 4 · 动手实验与闪卡巩固',
        subtitle: 'GridWorld & GRPO 实验',
        node_count: 1,
        estimated_minutes: 20,
        nodes: [
          {
            node_id: 'lab:grpo-vs-ppo',
            kind: 'lab',
            entity_id: null,
            title: 'GRPO 无 Critic vs PPO 仿真实验',
            summary: '调节组大小 G 观察方差收敛',
            url: '/lab?preset=grpo-vs-ppo',
            badge: '交互实验',
            category: '算法交互实验室',
            tags: ['GRPO', '实验'],
            published: true,
            estimated_minutes: 20,
            difficulty_level: 'intermediate',
            series_key: null,
            lesson_order: null,
            progress_key: 'lab:grpo-vs-ppo',
          },
        ],
      },
    ],
  };
}

describe('Wave 12 studyCalendar: Dependency graph, next target, mastery stats & poster payload', () => {
  it('resolves prerequisites and unlocks cleanly across stages (skipping empty stages)', () => {
    const track = makeWave12SampleTrack();

    // Entry node has no prerequisites and unlocks next nodes
    const firstDeps = computeRoadmapNodeDependencies(track, 'article:101');
    expect(firstDeps).not.toBeNull();
    expect(firstDeps!.prerequisiteIds).toEqual([]);
    expect(firstDeps!.unlockIds).toContain('curriculum:rl-post-training:1');
    expect(firstDeps!.unlockIds.length).toBeLessThanOrEqual(3);

    // Stage 2 node links back to Stage 1 foundations & forward to Stage 2/4 unlocks
    const midDeps = computeRoadmapNodeDependencies(track, 'curriculum:rl-post-training:6');
    expect(midDeps).not.toBeNull();
    expect(midDeps!.prerequisiteIds).toContain('curriculum:rl-post-training:1');
    expect(midDeps!.unlockIds).toContain('curriculum:rl-post-training:8');
    expect(midDeps!.unlockIds).toContain('lab:grpo-vs-ppo');

    // Stage 4 capstone bridges over empty Stage 3 back to Stage 2 and has no unlocks
    const lastDeps = computeRoadmapNodeDependencies(track, 'lab:grpo-vs-ppo');
    expect(lastDeps).not.toBeNull();
    expect(lastDeps!.prerequisiteIds).toContain('curriculum:rl-post-training:8');
    expect(lastDeps!.unlockIds).toEqual([]);

    expect(computeRoadmapNodeDependencies(track, 'unknown:node')).toBeNull();
  });

  it('finds the next recommended uncompleted node (preferring published) and returns null when mastered', () => {
    const track = makeWave12SampleTrack();

    const first = findNextRecommendedNode(track, [], []);
    expect(first?.node.node_id).toBe('article:101');
    expect(first?.stageNumber).toBe(1);
    expect(first?.remainingCount).toBe(5);

    // After Stage 1 + Stage 2 lesson 6 completed, skips unpublished lesson 8 in favor of published Stage 4 lab
    const nextPub = findNextRecommendedNode(
      track,
      ['rl-post-training:1', 'rl-post-training:6'],
      ['article:101'],
    );
    expect(nextPub?.node.node_id).toBe('lab:grpo-vs-ppo');

    // Once all published nodes done, falls back to remaining unpublished node
    const lastUnpub = findNextRecommendedNode(
      track,
      ['rl-post-training:1', 'rl-post-training:6'],
      ['article:101', 'lab:grpo-vs-ppo'],
    );
    expect(lastUnpub?.node.node_id).toBe('curriculum:rl-post-training:8');

    // Full mastery -> null
    const noneLeft = findNextRecommendedNode(
      track,
      ['rl-post-training:1', 'rl-post-training:6', 'rl-post-training:8'],
      ['article:101', 'lab:grpo-vs-ppo'],
    );
    expect(noneLeft).toBeNull();
  });

  it('computes stage milestones, cumulative hours, and achievement poster payloads for all tiers', () => {
    const track = makeWave12SampleTrack();

    // 1) Initial 0% progress -> midnight commemorative card
    const card0 = buildRoadmapAchievementPosterPayload(track, [], []);
    expect(card0.title).toContain(track.title);
    expect(card0.subtitle).toContain('0/5');
    expect(card0.theme).toBe('midnight');
    expect(card0.metrics.some((m) => m.value.includes('0/5'))).toBe(true);

    // 2) Complete Stage 1 (article:101 24m + curriculum:1 18m = 42m = 0.7h) -> milestone unlocked!
    const statsStage1 = computeRoadmapMasteryStats(track, ['rl-post-training:1'], ['article:101']);
    expect(statsStage1.completedStageCount).toBe(1);
    expect(statsStage1.totalActiveStages).toBe(3);
    expect(statsStage1.completedMinutes).toBe(42);
    expect(statsStage1.completedHours).toBe(0.7);
    expect(statsStage1.milestoneUnlocked).toBe(true);

    const cardStage1 = buildRoadmapAchievementPosterPayload(
      track,
      ['rl-post-training:1'],
      ['article:101'],
      { focusStageTitle: 'Stage 1 · 数学与直觉基石' },
    );
    expect(cardStage1.theme).toBe('academic');
    expect(cardStage1.title).toContain(track.title);
    expect(cardStage1.subtitle).toContain('40%');
    expect(cardStage1.subtitle).toContain(track.badge.title);
    expect(cardStage1.quote).toContain('Stage 1 · 数学与直觉基石');
    expect(cardStage1.metrics.find((m) => m.label === '预计累计学时')?.value).toContain('0.7h');

    // 3) Complete all nodes -> amber full mastery certificate
    const cardMaster = buildRoadmapAchievementPosterPayload(
      track,
      ['rl-post-training:1', 'rl-post-training:6', 'rl-post-training:8'],
      ['article:101', 'lab:grpo-vs-ppo'],
    );
    expect(cardMaster.theme).toBe('amber');
    expect(cardMaster.category).toContain('全线通关证书');
    expect(cardMaster.metrics.find((m) => m.label === '节点完成率')?.value).toBe('5/5 (100%)');
    expect(cardMaster.metrics.find((m) => m.label === '解锁勋章称号')?.value).toContain(track.badge.title);
  });

  it('provides curated self-check questions for all 6 tracks and falls back cleanly for custom tracks', () => {
    const allTrackIds = [
      'rl-post-training-mastery',
      'optimizers-distributed-systems',
      'attention-inference-engine',
      'multimodal-world-models-path',
      'production-agent-sag2',
      'embodied-zero-to-vla-path',
    ];
    const stageKeys = ['foundations', 'algorithms', 'systems', 'practice'];

    for (const trackId of allTrackIds) {
      for (let i = 0; i < stageKeys.length; i += 1) {
        const questions = getStageSelfCheckQuestions(trackId, {
          stage_id: `${trackId}:stage-${i + 1}`,
          stage_key: stageKeys[i],
          stage_number: i + 1,
          title: `Stage ${i + 1}`,
          subtitle: 'Sub',
          nodes: [],
        });
        expect(questions.length).toBeGreaterThanOrEqual(1);
        for (const q of questions) {
          expect(q.question.length).toBeGreaterThan(10);
          expect(q.keyPoint.length).toBeGreaterThan(10);
        }
      }
    }

    const fallback = getStageSelfCheckQuestions('custom-track-xyz', {
      stage_id: 'custom:stage-1',
      stage_key: 'custom-stage',
      stage_number: 1,
      title: 'Stage 1 · 自定义阶段',
      subtitle: '核心原理',
      nodes: [],
    });
    expect(fallback.length).toBe(2);
    expect(fallback[0].question).toContain('Stage 1 · 自定义阶段');
  });
});

describe('Wave 12 ResearchRoadmaps.tsx: Dependency highlighting, next-node locator, self-check & poster dispatch', () => {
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

  it('highlights prereqs/unlocks on click, locates next target, expands self-check, and dispatches achievement poster event', async () => {
    const sampleTrack = makeWave12SampleTrack();
    const mockResp: RoadmapsApiResponse = {
      summary: {
        total_tracks: 1,
        total_nodes: 5,
        total_articles_in_corpus: 57,
        fused_article_count: 1,
        fused_curriculum_count: 3,
        published_curriculum_count: 2,
        fused_hotspot_count: 0,
        fused_forum_count: 0,
        total_hotspots_in_corpus: 1044,
        total_estimated_hours: 1.8,
      },
      tracks: [sampleTrack],
      generated_at: '2026-12-19T16:30:00Z',
    };

    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: mockResp } as never);

    const posterEvents: Array<Record<string, unknown>> = [];
    const onPoster = (e: Event) => {
      posterEvents.push((e as CustomEvent).detail as Record<string, unknown>);
    };
    const poroEvents: Array<Record<string, unknown>> = [];
    const onPoro = (e: Event) => {
      poroEvents.push((e as CustomEvent).detail as Record<string, unknown>);
    };
    window.addEventListener('devlog:open-share-poster', onPoster);
    window.addEventListener('poro-ask', onPoro);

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

      // 1. Click a Stage 2 node to pin dependency focus
      const stage2Node = host.querySelector(
        '[data-roadmap-node="curriculum:rl-post-training:6"]',
      ) as HTMLElement;
      expect(stage2Node).not.toBeNull();
      await act(async () => {
        stage2Node.click();
      });

      expect(stage2Node.getAttribute('data-dependency-role')).toBe('focused');
      const prereqNode = host.querySelector(
        '[data-roadmap-node="curriculum:rl-post-training:1"]',
      ) as HTMLElement;
      const unlockNode = host.querySelector(
        '[data-roadmap-node="curriculum:rl-post-training:8"]',
      ) as HTMLElement;
      expect(prereqNode.getAttribute('data-dependency-role')).toBe('prerequisite');
      expect(unlockNode.getAttribute('data-dependency-role')).toBe('unlock');

      const focusBanner = host.querySelector('[data-testid="dependency-focus-banner"]');
      expect(focusBanner?.textContent).toContain('⬅ 建议先修基石节点');
      expect(focusBanner?.textContent).toContain('➡ 解锁后续高阶节点');

      // 2. Complete Stage 1 (both nodes), then locate next recommended node -> jumps to Stage 2 lesson 6
      const toggleArt = host.querySelector('[data-toggle-node="article:101"]') as HTMLButtonElement;
      const toggleCurr1 = host.querySelector(
        '[data-toggle-node="curriculum:rl-post-training:1"]',
      ) as HTMLButtonElement;
      await act(async () => {
        toggleArt.click();
        toggleCurr1.click();
      });

      // Stage 1 milestone completed -> stage poster button appears!
      const stage1PosterBtn = host.querySelector(
        '[data-stage-poster-btn="rl-post-training-mastery:stage-1"]',
      ) as HTMLButtonElement;
      expect(stage1PosterBtn).not.toBeNull();

      // Clear focus, click locate next recommended node button -> pins curriculum:rl-post-training:6
      const clearBtn = host.querySelector(
        '[data-testid="clear-dependency-focus-btn"]',
      ) as HTMLButtonElement;
      await act(async () => {
        clearBtn.click();
      });
      const locateBtn = host.querySelector(
        '[data-testid="locate-next-node-btn"]',
      ) as HTMLButtonElement;
      await act(async () => {
        locateBtn.click();
      });
      expect(
        host
          .querySelector('[data-roadmap-node="curriculum:rl-post-training:6"]')
          ?.getAttribute('data-dependency-role'),
      ).toBe('focused');

      // 3. Click track achievement poster button -> dispatches devlog:open-share-poster with track/ratio/hours/badge
      const posterBtn = host.querySelector(
        '[data-testid="open-roadmap-poster-btn"]',
      ) as HTMLButtonElement;
      expect(posterBtn).not.toBeNull();
      await act(async () => {
        posterBtn.click();
      });
      expect(posterEvents.length).toBe(1);
      expect(String(posterEvents[0].title)).toContain('强化学习与大模型后训练通关');
      expect(String(posterEvents[0].subtitle)).toContain('2/5');
      expect(String(posterEvents[0].subtitle)).toContain('策略大师 · RLVR 领航员');
      expect(JSON.stringify(posterEvents[0].metrics)).toContain('0.7h');

      // 4. Expand Stage 1 self-check collapsible card and trigger Poro quiz
      const selfCheckToggle = host.querySelector(
        '[data-toggle-selfcheck="rl-post-training-mastery:stage-1"]',
      ) as HTMLButtonElement;
      expect(selfCheckToggle).not.toBeNull();
      expect(selfCheckToggle.getAttribute('aria-expanded')).toBe('false');
      await act(async () => {
        selfCheckToggle.click();
      });
      expect(selfCheckToggle.getAttribute('aria-expanded')).toBe('true');
      const selfCheckCard = host.querySelector(
        '[data-stage-selfcheck="rl-post-training-mastery:stage-1"]',
      );
      expect(selfCheckCard?.textContent).toContain('贝尔曼期望方程');
      expect(selfCheckCard?.textContent).toContain('通关核对要点');

      const askPoroStageBtn = Array.from(selfCheckCard?.querySelectorAll('button') ?? []).find((b) =>
        b.textContent?.includes('让小魄罗抽考本阶段'),
      ) as HTMLButtonElement;
      expect(askPoroStageBtn).toBeDefined();
      await act(async () => {
        askPoroStageBtn.click();
      });
      expect(poroEvents.length).toBe(1);
      expect(String(poroEvents[0].question)).toContain('Stage 1 · 数学与直觉基石');
    } finally {
      window.removeEventListener('devlog:open-share-poster', onPoster);
      window.removeEventListener('poro-ask', onPoro);
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('keeps all React hooks strictly above every early return in ResearchRoadmaps.tsx', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/ResearchRoadmaps.tsx'), 'utf-8');
    const lines = src.split(/\r?\n/);
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SearchParams)\s*(?:<[^>]*>)?\s*\(/;

    const mainCompStart = lines.findIndex((line) =>
      /^const\s+ResearchRoadmaps\s*:\s*React\.FC/.test(line),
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
          `React Error #310 hazard at line ${i + 1}: "${line.trim()}" after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
    expect(firstEarlyReturnLine).toBeGreaterThan(mainCompStart);
  });
});
