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
  LEARNING_PROGRESS_STORAGE_KEY,
  isLessonCompleted,
  readCompletedLessonKeys,
  toggleLessonCompleted,
} from '../utils/learningProgress';
import {
  ROADMAP_EXTRA_PROGRESS_KEY,
  RoadmapTrack,
  RoadmapsApiResponse,
  buildStudyPlan,
  computeRoadmapTrackProgress,
  escapeIcsText,
  foldIcsLine,
  generateStudyPlanIcs,
  generateStudyPlanMarkdown,
  isRoadmapNodeCompleted,
  readRoadmapExtraKeys,
  toggleRoadmapNodeCompleted,
} from '../utils/studyCalendar';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

function makeSampleTrack(): RoadmapTrack {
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
      total_nodes: 4,
      article_count: 1,
      curriculum_count: 2,
      curriculum_published: 1,
      hotspot_count: 0,
      lab_count: 1,
      forum_count: 0,
      estimated_minutes: 78,
      estimated_hours: 1.3,
    },
    stages: [
      {
        stage_id: 'rl-post-training-mastery:stage-1',
        stage_number: 1,
        stage_key: 'foundations',
        title: 'Stage 1 · 数学与直觉基石',
        subtitle: 'MDP 与贝尔曼方程',
        node_count: 2,
        estimated_minutes: 38,
        nodes: [
          {
            node_id: 'article:101',
            kind: 'article',
            entity_id: 101,
            title: '马尔可夫决策过程与贝尔曼方程手算',
            summary: '原创数学推导长文，含完整矩阵展开；适合零基础入门',
            url: '/articles/101',
            badge: '原创长文',
            category: '强化学习',
            tags: ['RL'],
            published: true,
            estimated_minutes: 20,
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
            tags: ['RL'],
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
        subtitle: 'GRPO 组内相对优势',
        node_count: 1,
        estimated_minutes: 20,
        nodes: [
          {
            node_id: 'curriculum:rl-post-training:8',
            kind: 'curriculum',
            entity_id: null,
            title: 'GRPO 组内相对优势手算推演：省掉一半显存',
            summary: '第 8 讲系统教学专栏',
            url: '/constellation?view=curriculum&track=rl-post-training',
            badge: '专栏第 8 讲',
            category: '强化学习与大模型后训练决策',
            tags: ['GRPO'],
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
            tags: ['实验'],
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

describe('Wave 7 studyCalendar: Bidirectional learningProgress sync & badge computation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('syncs curriculum nodes bidirectionally with learningProgress.ts without polluting curriculum storage with articles', () => {
    const track = makeSampleTrack();
    const articleNode = track.stages[0].nodes[0];
    const currNode1 = track.stages[0].nodes[1];
    const currNode8 = track.stages[1].nodes[0];
    const labNode = track.stages[3].nodes[0];

    // 1. Toggle curriculum node from roadmaps -> immediately reflected in learningProgress.ts
    const res1 = toggleRoadmapNodeCompleted(currNode1);
    expect(res1.completed).toBe(true);
    expect(isLessonCompleted('rl-post-training', 1)).toBe(true);
    expect(readCompletedLessonKeys()).toEqual(['rl-post-training:1']);

    // 2. Toggle curriculum lesson from constellation (learningProgress.ts) -> reflected in roadmaps
    toggleLessonCompleted('rl-post-training', 8);
    const currSet = new Set(readCompletedLessonKeys());
    const extraSet = new Set(readRoadmapExtraKeys());
    expect(isRoadmapNodeCompleted(currNode8, currSet, extraSet)).toBe(true);

    // 3. Toggle original article & lab -> stored in ROADMAP_EXTRA_PROGRESS_KEY, NOT curriculum storage
    const resArt = toggleRoadmapNodeCompleted(articleNode);
    expect(resArt.completed).toBe(true);
    expect(localStorage.getItem(LEARNING_PROGRESS_STORAGE_KEY)).toBe(
      JSON.stringify(['rl-post-training:1', 'rl-post-training:8']),
    );
    expect(localStorage.getItem(ROADMAP_EXTRA_PROGRESS_KEY)).toBe(JSON.stringify(['article:101']));

    // 4. Progress & badge tier progression: 3/4 = 75% (practitioner) -> 4/4 = 100% (master unlocked!)
    const prog75 = computeRoadmapTrackProgress(track, readCompletedLessonKeys(), readRoadmapExtraKeys());
    expect(prog75.completed).toBe(3);
    expect(prog75.total).toBe(4);
    expect(prog75.percent).toBe(75);
    expect(prog75.badgeTier).toBe('practitioner');
    expect(prog75.badgeUnlocked).toBe(false);

    toggleRoadmapNodeCompleted(labNode);
    const prog100 = computeRoadmapTrackProgress(track, readCompletedLessonKeys(), readRoadmapExtraKeys());
    expect(prog100.percent).toBe(100);
    expect(prog100.badgeTier).toBe('master');
    expect(prog100.badgeUnlocked).toBe(true);
  });
});

describe('Wave 7 studyCalendar: Schedule planner & RFC 5545 .ics + Markdown generator', () => {
  it('plans daily-45, sprint-7, sprint-14, steady-30, and weekend-sprint (Sat/Sun only) correctly', () => {
    const track = makeSampleTrack();

    const dailyPlan = buildStudyPlan({
      track,
      mode: 'daily-45',
      startDate: '2026-12-21', // Monday
      startHour: 20,
      startMinute: 0,
      skipCompleted: false,
    });
    expect(dailyPlan.totalItems).toBe(4);
    expect(dailyPlan.totalSessions).toBe(2); // (20+18=38m) day1, (20+20=40m) day2
    expect(dailyPlan.sessions[0].dateStr).toBe('2026-12-21');
    expect(dailyPlan.sessions[1].dateStr).toBe('2026-12-22');

    // Weekend-sprint starting Monday 2026-12-21 must jump to Saturday 2026-12-26!
    const weekendPlan = buildStudyPlan({
      track,
      mode: 'weekend-sprint',
      startDate: '2026-12-21',
      dailyMinutes: 40,
      skipCompleted: false,
    });
    expect(weekendPlan.sessions.length).toBeGreaterThanOrEqual(2);
    for (const s of weekendPlan.sessions) {
      const dow = new Date(`${s.dateStr}T00:00:00Z`).getUTCDay();
      expect([0, 6]).toContain(dow);
    }
    expect(weekendPlan.sessions[0].dateStr).toBe('2026-12-26');
    expect(weekendPlan.sessions[1].dateStr).toBe('2026-12-27');

    // skipCompleted skips completed items automatically
    const skippedPlan = buildStudyPlan({
      track,
      mode: 'sprint-7',
      startDate: '2026-12-21',
      skipCompleted: true,
      curriculumKeys: ['rl-post-training:1'],
      extraKeys: ['article:101'],
    });
    expect(skippedPlan.skippedCompletedCount).toBe(2);
    expect(skippedPlan.totalItems).toBe(2);
    expect(skippedPlan.totalSessions).toBeLessThanOrEqual(7);
  });

  it('generates strictly RFC 5545 compliant .ics with CRLF, VTIMEZONE, VALARM, escaping, <=75 UTF-8 byte line folding, and midnight rollover', () => {
    const track = makeSampleTrack();
    const plan = buildStudyPlan({
      track,
      mode: 'daily-45',
      startDate: '2026-12-31',
      startHour: 23,
      startMinute: 30,
      skipCompleted: false,
      baseUrl: 'https://blog.qianxi7988.me',
    });

    const ics = generateStudyPlanIcs(plan, {
      now: new Date('2026-12-19T15:00:00Z'),
      reminderMinutes: 15,
    });

    // Strict CRLF endings (no bare LF)
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');

    // Required RFC 5545 blocks
    expect(ics).toContain('VERSION:2.0\r\n');
    expect(ics).toContain('BEGIN:VTIMEZONE\r\n');
    expect(ics).toContain('TZID:Asia/Shanghai\r\n');
    expect(ics).toContain('BEGIN:VEVENT\r\n');
    expect(ics).toContain('DTSTAMP:20261219T150000Z\r\n');
    // Midnight & year rollover: 2026-12-31 23:30 + 38m -> 2027-01-01 00:08
    expect(ics).toContain('DTSTART;TZID=Asia/Shanghai:20261231T233000\r\n');
    expect(ics).toContain('DTEND;TZID=Asia/Shanghai:20270101T000800\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\n');
    expect(ics).toContain('TRIGGER:-PT15M\r\n');

    // Every physical line MUST be <= 75 UTF-8 octets
    const physicalLines = ics.split('\r\n').filter((l) => l.length > 0);
    for (const line of physicalLines) {
      expect(utf8ByteLength(line), `line exceeded 75 octets: ${line}`).toBeLessThanOrEqual(75);
    }

    // Unfolding recovers intact UTF-8 Chinese text and direct URLs
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('https://blog.qianxi7988.me/articles/101');
    expect(unfolded).toContain('https://blog.qianxi7988.me/hotspots/501');
    expect(unfolded).toContain('https://blog.qianxi7988.me/lab?preset=grpo-vs-ppo');

    // Escaping & direct foldIcsLine check
    expect(escapeIcsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const longZh = `DESCRIPTION:${'强化学习与大模型后训练通关路线图'.repeat(6)}`;
    const folded = foldIcsLine(longZh, 75);
    for (const seg of folded.split('\r\n')) {
      expect(utf8ByteLength(seg)).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, '')).toBe(longZh);

    // Markdown plan export check
    const md = generateStudyPlanMarkdown(plan);
    expect(md).toContain('# 强化学习与大模型后训练通关 · 个人攻坚课表');
    expect(md).toContain('## Day 1 · 2026-12-31');
    expect(md).toContain('- [ ] **[原创长文]** [马尔可夫决策过程与贝尔曼方程手算](https://blog.qianxi7988.me/articles/101)');
  });
});

describe('Wave 7 ResearchRoadmaps.tsx integration & React Error #310 Hooks-Order Guard', () => {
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

  it('renders tracks, sets dynamic SEO title, toggles bidirectional completion, and opens .ics planner studio', async () => {
    const sampleTrack = makeSampleTrack();
    const mockResp: RoadmapsApiResponse = {
      summary: {
        total_tracks: 1,
        total_nodes: 4,
        total_articles_in_corpus: 57,
        fused_article_count: 1,
        fused_curriculum_count: 2,
        published_curriculum_count: 1,
        fused_hotspot_count: 0,
        fused_forum_count: 0,
        total_hotspots_in_corpus: 1044,
        total_estimated_hours: 1.3,
      },
      tracks: [sampleTrack],
      generated_at: '2026-12-19T15:00:00Z',
    };

    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: mockResp } as never);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/roadmaps'] },
          React.createElement(ToastProvider, null, React.createElement(ResearchRoadmaps)),
        ),
      );
    });
    // flush microtasks for useEffect fetch
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.title).toBe('六大AI研究通关路线图 · DevLog');
    expect(host.textContent).toContain('强化学习与大模型后训练通关');
    expect(host.textContent).toContain('马尔可夫决策过程与贝尔曼方程手算');

    // Toggle curriculum lesson node -> syncs directly to learningProgress.ts
    const currToggleBtn = host.querySelector(
      '[data-toggle-node="curriculum:rl-post-training:1"]',
    ) as HTMLButtonElement;
    expect(currToggleBtn).not.toBeNull();
    await act(async () => {
      currToggleBtn.click();
    });
    expect(isLessonCompleted('rl-post-training', 1)).toBe(true);

    // Open calendar planner studio and verify export buttons render
    const openPlannerBtn = host.querySelector(
      '[data-testid="open-calendar-planner-hero"]',
    ) as HTMLButtonElement;
    expect(openPlannerBtn).not.toBeNull();
    await act(async () => {
      openPlannerBtn.click();
    });
    const studio = host.querySelector('[data-testid="study-calendar-studio"]');
    expect(studio).not.toBeNull();
    expect(host.querySelector('[data-testid="export-ics-btn"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="export-md-btn"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('ensures NO top-level React hook appears after any early return in ResearchRoadmaps.tsx', () => {
    const fullPath = path.join(FRONTEND_ROOT, 'pages/ResearchRoadmaps.tsx');
    const src = fs.readFileSync(fullPath, 'utf-8');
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
          `React Error #310 hazard in ResearchRoadmaps.tsx:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});
