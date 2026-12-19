import { beforeEach, describe, expect, it } from 'vitest';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  clearLearningProgress,
  computeOverallLearningProgress,
  computeTrackProgress,
  isLessonCompleted,
  makeLessonProgressKey,
  readCompletedLessonKeys,
  setLessonCompleted,
  toggleLessonCompleted,
} from '../utils/learningProgress';
import {
  ConstellationEdge,
  ConstellationNode,
  DomainSpec,
  computeConstellationLayout,
  filterConstellationGraph,
} from '../pages/KnowledgeConstellation';

describe('learningProgress localStorage 56-lesson tracker', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('toggles, sets, deduplicates, and clears completed curriculum lessons', () => {
    expect(readCompletedLessonKeys()).toEqual([]);

    const afterFirst = toggleLessonCompleted('embodied-zero-to-vla', 1);
    expect(afterFirst).toEqual(['embodied-zero-to-vla:1']);
    expect(isLessonCompleted('embodied-zero-to-vla', 1)).toBe(true);
    expect(isLessonCompleted('embodied-zero-to-vla', 2)).toBe(false);

    // Setting same lesson again remains deduplicated
    const afterDup = setLessonCompleted('embodied-zero-to-vla', 1, true);
    expect(afterDup).toEqual(['embodied-zero-to-vla:1']);

    // Toggle off removes entry
    const afterToggleOff = toggleLessonCompleted('embodied-zero-to-vla', 1);
    expect(afterToggleOff).toEqual([]);

    setLessonCompleted('agent-engineering', 3, true);
    setLessonCompleted('llm-arch-inference', 2, true);
    expect(readCompletedLessonKeys()).toHaveLength(2);

    clearLearningProgress();
    expect(readCompletedLessonKeys()).toEqual([]);
  });

  it('recovers gracefully from malformed JSON and filters invalid keys', () => {
    localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, '{corrupted json');
    expect(readCompletedLessonKeys()).toEqual([]);

    localStorage.setItem(
      LEARNING_PROGRESS_STORAGE_KEY,
      JSON.stringify(['valid-track:1', 'bad-no-colon', 'zero-order:0', 'neg:-2', 42, 'valid-track:1']),
    );
    expect(readCompletedLessonKeys()).toEqual(['valid-track:1']);
  });

  it('computes per-track and 56-lesson overall progress accurately', () => {
    const tracks = [
      { series_key: 'embodied-zero-to-vla', total_lessons: 12 },
      { series_key: 'agent-engineering', total_lessons: 12 },
      { series_key: 'llm-arch-inference', total_lessons: 11 },
      { series_key: 'rl-post-training', total_lessons: 11 },
      { series_key: 'multimodal-world-models', total_lessons: 10 },
    ];

    const keys = [
      ...Array.from({ length: 10 }, (_, i) => makeLessonProgressKey('multimodal-world-models', i + 1)),
      makeLessonProgressKey('embodied-zero-to-vla', 1),
      makeLessonProgressKey('embodied-zero-to-vla', 2),
      makeLessonProgressKey('embodied-zero-to-vla', 99), // out-of-range ignored
    ];

    const t1 = computeTrackProgress('embodied-zero-to-vla', 12, keys);
    expect(t1).toEqual({
      seriesKey: 'embodied-zero-to-vla',
      completed: 2,
      total: 12,
      percent: 17,
    });

    const t5 = computeTrackProgress('multimodal-world-models', 10, keys);
    expect(t5.percent).toBe(100);

    const overall = computeOverallLearningProgress(tracks, keys);
    expect(overall).toEqual({
      completed: 12,
      total: 56,
      percent: 21,
      completedTracks: 1,
      totalTracks: 5,
    });
  });
});

describe('KnowledgeConstellation deterministic layout & graph filtering', () => {
  const domains: DomainSpec[] = [
    { key: 'AI模型', label: 'AI模型', color: '#0ea5e9', description: '模型' },
    { key: 'AI应用', label: 'AI应用', color: '#8b5cf6', description: '应用' },
    { key: 'AI基础设施', label: 'AI基础设施', color: '#10b981', description: '基础设施' },
  ];

  const sampleNodes: ConstellationNode[] = [
    {
      id: 'domain:AI模型',
      kind: 'domain',
      entity_id: null,
      title: 'AI模型',
      summary: '模型枢纽',
      url: '/hotspots?category=AI模型',
      domain: 'AI模型',
      category: 'AI模型',
      color: '#0ea5e9',
      tags: [],
      key_points: [],
      weight: 3.6,
    },
    {
      id: 'domain:AI应用',
      kind: 'domain',
      entity_id: null,
      title: 'AI应用',
      summary: '应用枢纽',
      url: '/hotspots?category=AI应用',
      domain: 'AI应用',
      category: 'AI应用',
      color: '#8b5cf6',
      tags: [],
      key_points: [],
      weight: 3.6,
    },
    {
      id: 'article:1',
      kind: 'article',
      entity_id: 1,
      title: 'DeepSeek MLA 深度拆解',
      summary: 'KV Cache 低秩压缩',
      url: '/articles/1',
      domain: 'AI模型',
      category: 'AI模型',
      tags: ['MLA', 'KV-Cache'],
      key_points: [],
      weight: 2.1,
    },
    {
      id: 'curriculum:10',
      kind: 'curriculum',
      entity_id: 10,
      title: 'ReAct Agent 状态机',
      summary: '推理行动循环',
      url: '/hotspots/10',
      domain: 'AI应用',
      category: 'AI应用',
      tags: ['Agent'],
      key_points: ['终止条件'],
      series_key: 'agent-engineering',
      lesson_order: 1,
      lesson_index: 1,
      weight: 1.9,
    },
    {
      id: 'hotspot:20',
      kind: 'hotspot',
      entity_id: 20,
      title: 'FlashAttention-4 论文解读',
      summary: 'GPU 异步流水线',
      url: '/hotspots/20',
      domain: 'AI基础设施',
      category: 'AI基础设施',
      tags: ['GPU'],
      key_points: ['Warp 重叠'],
      weight: 1.5,
    },
  ];

  const sampleEdges: ConstellationEdge[] = [
    { source: 'article:1', target: 'domain:AI模型', kind: 'belongs_domain', weight: 0.72 },
    { source: 'curriculum:10', target: 'domain:AI应用', kind: 'belongs_domain', weight: 0.72 },
    { source: 'article:1', target: 'curriculum:10', kind: 'semantic_link', weight: 0.6 },
  ];

  it('produces finite, deterministic coordinates for all node kinds', () => {
    const first = computeConstellationLayout(sampleNodes, domains);
    const second = computeConstellationLayout(sampleNodes, domains);

    expect(first).toHaveLength(sampleNodes.length);
    for (let i = 0; i < first.length; i += 1) {
      expect(Number.isFinite(first[i].x)).toBe(true);
      expect(Number.isFinite(first[i].y)).toBe(true);
      expect(first[i].radius).toBeGreaterThan(0);
      expect(first[i].x).toBe(second[i].x);
      expect(first[i].y).toBe(second[i].y);
    }
  });

  it('filters nodes and edges by domain, kind, and search keyword without dangling edges', () => {
    const byDomain = filterConstellationGraph(sampleNodes, sampleEdges, {
      domain: 'AI模型',
      kind: 'all',
      query: '',
    });
    expect(byDomain.visibleNodeIds.has('article:1')).toBe(true);
    expect(byDomain.visibleNodeIds.has('curriculum:10')).toBe(false);
    expect(byDomain.visibleEdges).toHaveLength(1);

    const byKindAndQuery = filterConstellationGraph(sampleNodes, sampleEdges, {
      domain: 'all',
      kind: 'curriculum',
      query: 'react',
    });
    expect(byKindAndQuery.visibleNodeIds.has('curriculum:10')).toBe(true);
    expect(byKindAndQuery.visibleNodeIds.has('article:1')).toBe(false);
    expect(byKindAndQuery.matchedNodeIds.has('curriculum:10')).toBe(true);
  });
});
