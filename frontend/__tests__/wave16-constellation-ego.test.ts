import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      }),
    });
  }
});

const MOCK_GRAPH_NODES = [
  {
    id: 'domain:AI模型',
    kind: 'domain' as const,
    title: 'AI模型',
    url: '/hotspots?category=AI%E6%A8%A1%E5%9E%8B',
    domain: 'AI模型',
    color: '#0ea5e9',
    weight: 4.5,
  },
  {
    id: 'tag:RL',
    kind: 'tag' as const,
    title: '强化学习',
    url: '/hotspots?tag=RL',
    domain: 'AI模型',
    color: '#f59e0b',
    weight: 2.5,
  },
  {
    id: 'curr:rl-1',
    kind: 'curriculum' as const,
    entity_id: 101,
    title: '第1讲：MDP 与贝尔曼最优方程',
    summary: '强化学习基础框架与值迭代推导',
    url: '/hotspots/101',
    domain: 'AI模型',
    series_key: 'rl-post-training',
    series_title: 'RL 后训练实战',
    lesson_index: 1,
    lesson_order: 1,
    review_score: 94,
    weight: 3.0,
  },
  {
    id: 'curr:rl-2',
    kind: 'curriculum' as const,
    entity_id: 102,
    title: '第2讲：PPO 截断目标与 GAE 优势估计',
    summary: '策略梯度稳定性核心机制',
    url: '/hotspots/102',
    domain: 'AI模型',
    series_key: 'rl-post-training',
    series_title: 'RL 后训练实战',
    lesson_index: 2,
    lesson_order: 2,
    review_score: 95,
    weight: 3.1,
  },
  {
    id: 'article:grpo',
    kind: 'article' as const,
    entity_id: 201,
    title: '手算 GRPO 组内相对优势',
    summary: '移除 Critic 网络的群体相对策略优化',
    url: '/articles/201',
    domain: 'AI模型',
    review_score: 96,
    weight: 3.4,
  },
  {
    id: 'hotspot:dsv4',
    kind: 'hotspot' as const,
    entity_id: 301,
    title: 'DeepSeek-V4 推理扩展与 MLA',
    summary: '低秩 KV Cache 压缩与推理算力缩放',
    url: '/hotspots/301',
    domain: 'AI基础设施',
    review_score: 92,
    weight: 2.8,
  },
  {
    id: 'hotspot:vla',
    kind: 'hotspot' as const,
    entity_id: 302,
    title: 'VLA 具身动作分块微调',
    summary: '跨视觉语言动作端到端控制',
    url: '/hotspots/302',
    domain: 'AI应用',
    review_score: 89,
    weight: 2.2,
  },
  {
    id: 'hotspot:isolated',
    kind: 'hotspot' as const,
    entity_id: 999,
    title: '孤立前瞻备忘录节点',
    summary: '无任何连边的孤立测试节点',
    url: '/hotspots/999',
    domain: 'AI行业',
    review_score: 86,
    weight: 1.2,
  },
];

const MOCK_GRAPH_EDGES = [
  { source: 'curr:rl-1', target: 'curr:rl-2', kind: 'curriculum_seq', weight: 3.0 },
  { source: 'curr:rl-1', target: 'article:grpo', kind: 'semantic_link', weight: 2.4 },
  { source: 'curr:rl-2', target: 'article:grpo', kind: 'semantic_link', weight: 2.8 },
  { source: 'article:grpo', target: 'hotspot:dsv4', kind: 'shared_tag', weight: 2.2 },
  { source: 'hotspot:dsv4', target: 'hotspot:vla', kind: 'shared_tag', weight: 1.8 },
  { source: 'curr:rl-1', target: 'tag:RL', kind: 'shared_tag', weight: 1.5 },
  { source: 'curr:rl-2', target: 'tag:RL', kind: 'shared_tag', weight: 1.5 },
  { source: 'article:grpo', target: 'domain:AI模型', kind: 'belongs_domain', weight: 1.0 },
];

vi.mock('../api/config', () => ({
  API_BASE_URL: '',
  default: {
    get: vi.fn((url: string) => {
      if (url.includes('/stats/knowledge-graph')) {
        return Promise.resolve({
          data: {
            nodes: MOCK_GRAPH_NODES,
            edges: MOCK_GRAPH_EDGES,
            domains: [
              { key: 'AI模型', label: 'AI模型', color: '#0ea5e9', description: '基础模型与算法' },
              { key: 'AI基础设施', label: 'AI基础设施', color: '#10b981', description: '推理与算力' },
              { key: 'AI应用', label: 'AI应用', color: '#8b5cf6', description: 'Agent 与具身' },
            ],
            curriculum_tracks: [],
            meta: {
              total_nodes: MOCK_GRAPH_NODES.length,
              total_edges: MOCK_GRAPH_EDGES.length,
              counts: { domain: 1, tag: 1, curriculum: 2, article: 1, hotspot: 3 },
              curriculum_total_planned: 56,
              curriculum_total_published: 56,
              generated_at: '2026-12-20T00:00:00Z',
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    }),
  },
}));

import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';
import KnowledgeConstellation from '../pages/KnowledgeConstellation';
import {
  buildSubgraphPlanFilename,
  buildSubgraphReadingPlanMarkdown,
  collectMasteredNodeIds,
  computeEgoSubgraph,
  recommendNextFrontierNodes,
} from '../utils/constellationRecommender';
import { LEARNING_PROGRESS_STORAGE_KEY, setLessonCompleted } from '../utils/learningProgress';
import { READING_POS_STORAGE_KEY, saveReadingPosition } from '../utils/readingPosition';
import { RECENT_VISITS_KEY } from '../utils/commandHistory';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 16: Ego-Network Subgraph & Frontier Recommender Engine', () => {
  it('enforces 1-Hop ⊆ 2-Hop monotonic containment, density bounds, hub ranking, and orphan safety', () => {
    const ego1 = computeEgoSubgraph(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, 'curr:rl-1', 1);
    const ego2 = computeEgoSubgraph(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, 'curr:rl-1', 2);

    // 1-Hop 包含中心与直接邻接，不包含 2-Hop 外的 hotspot:dsv4 / hotspot:vla
    expect(ego1.centerNode?.id).toBe('curr:rl-1');
    expect(ego1.nodeIds.has('curr:rl-1')).toBe(true);
    expect(ego1.nodeIds.has('curr:rl-2')).toBe(true);
    expect(ego1.nodeIds.has('article:grpo')).toBe(true);
    expect(ego1.nodeIds.has('tag:RL')).toBe(true);
    expect(ego1.nodeIds.has('hotspot:dsv4')).toBe(false);
    expect(ego1.nodeIds.has('hotspot:isolated')).toBe(false);

    // 2-Hop 严格单调包含 1-Hop 的所有节点与边，且扩展到 2-Hop 节点（hotspot:dsv4 / domain:AI模型）
    for (const id of ego1.nodeIds) {
      expect(ego2.nodeIds.has(id)).toBe(true);
    }
    expect(ego2.nodeIds.size).toBeGreaterThan(ego1.nodeIds.size);
    expect(ego2.edges.length).toBeGreaterThanOrEqual(ego1.edges.length);
    expect(ego2.hop2NodeIds.has('hotspot:dsv4')).toBe(true);
    expect(ego2.nodeIds.has('hotspot:vla')).toBe(false); // 3-Hop 节点不被纳入 2-Hop

    // 子图密度合法且核心枢纽有效
    expect(ego1.density).toBeGreaterThan(0);
    expect(ego1.density).toBeLessThanOrEqual(1);
    expect(ego1.hubNodes.length).toBeGreaterThan(0);
    expect(ego1.hubNodes.every((h) => h.node.id !== 'curr:rl-1')).toBe(true);

    // 孤立节点安全返回仅自身，无边、密度 0
    const orphanEgo = computeEgoSubgraph(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, 'hotspot:isolated', 2);
    expect(orphanEgo.centerNode?.id).toBe('hotspot:isolated');
    expect(orphanEgo.nodes).toHaveLength(1);
    expect(orphanEgo.edges).toHaveLength(0);
    expect(orphanEgo.density).toBe(0);
    expect(orphanEgo.hubNodes).toEqual([]);

    // 无效中心 ID 安全兜底
    const missing = computeEgoSubgraph(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, 'does-not-exist', 1);
    expect(missing.centerNode).toBeNull();
    expect(missing.nodes).toEqual([]);
    expect(missing.edges).toEqual([]);
    expect(missing.density).toBe(0);
  });

  it('recommends cornerstone hubs in cold-start and frontier nodes without duplicates when partially mastered', () => {
    // 1. 冷启动（0 已掌握）：返回全图度中心性与评分最高的 3 篇基石内容节点
    const cold = recommendNextFrontierNodes(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, new Set(), 3);
    expect(cold).toHaveLength(3);
    expect(cold.every((r) => r.isColdStart)).toBe(true);
    expect(cold.every((r) => r.node.kind !== 'domain' && r.node.kind !== 'tag')).toBe(true);
    // article:grpo (degree=4, score=96) 和 curr:rl-1 (degree=3, 第1讲, score=94) 应位列基石前三
    const coldIds = cold.map((r) => r.node.id);
    expect(coldIds).toContain('article:grpo');
    expect(coldIds).toContain('curr:rl-1');

    // 2. 已掌握部分节点：优先推荐与已掌握节点直连度最高且含课程下一讲的未读节点，绝不重复推荐已读节点
    const mastered = new Set<string>(['curr:rl-1']);
    const frontier = recommendNextFrontierNodes(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, mastered, 3);
    expect(frontier).toHaveLength(3);
    expect(frontier.every((r) => !mastered.has(r.node.id))).toBe(true);
    expect(frontier.every((r) => !r.isColdStart)).toBe(true);
    // curr:rl-2 是 curr:rl-1 的 curriculum_seq 下一讲，article:grpo 与 curr:rl-1 直连且高分，二者应稳居前二
    expect(frontier[0].node.id).toBe('curr:rl-2');
    expect(frontier[0].masteredConnectionCount).toBe(1);
    expect(frontier[1].node.id).toBe('article:grpo');
    expect(frontier[1].masteredConnectionCount).toBe(1);

    // 3. 已掌握两篇（curr:rl-1 + curr:rl-2）：article:grpo 与 2 篇已掌握节点直连，必须排第一且不重复推荐已读项
    const masteredTwo = new Set<string>(['curr:rl-1', 'curr:rl-2']);
    const nextAfterTwo = recommendNextFrontierNodes(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, masteredTwo, 3);
    expect(nextAfterTwo.every((r) => !masteredTwo.has(r.node.id))).toBe(true);
    expect(nextAfterTwo[0].node.id).toBe('article:grpo');
    expect(nextAfterTwo[0].masteredConnectionCount).toBe(2);
    expect(nextAfterTwo[0].connectedMasteredTitles.length).toBe(2);
  });

  it('collects mastered node IDs read-only from learningProgress & reading history and survives corrupted JSON', () => {
    // 写入损坏 JSON 验证完全容错
    localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, '{broken_json');
    localStorage.setItem(READING_POS_STORAGE_KEY, 'not-an-array');
    localStorage.setItem(RECENT_VISITS_KEY, '{{{');
    const safeEmpty = collectMasteredNodeIds(MOCK_GRAPH_NODES);
    expect(safeEmpty.size).toBe(0);

    // 合法课程打卡 + 阅读进度同步
    localStorage.clear();
    setLessonCompleted('rl-post-training', 1, true);
    saveReadingPosition('article:201', 45, { title: '手算 GRPO 组内相对优势' });
    const synced = collectMasteredNodeIds(MOCK_GRAPH_NODES);
    expect(synced.has('curr:rl-1')).toBe(true);
    expect(synced.has('article:grpo')).toBe(true);
    expect(synced.has('curr:rl-2')).toBe(false);
  });

  it('builds structured Markdown reading plan for current ego subgraph and recommendations', () => {
    const ego = computeEgoSubgraph(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, 'curr:rl-1', 1);
    const recs = recommendNextFrontierNodes(MOCK_GRAPH_NODES, MOCK_GRAPH_EDGES, new Set(['curr:rl-1']), 3);
    const md = buildSubgraphReadingPlanMarkdown(ego.centerNode, ego.nodes, recs, {
      hops: 1,
      density: ego.density,
      exportedAt: '2026-12-20T10:00:00Z',
    });

    expect(md).toContain('# 专题邻域研读清单：第1讲：MDP 与贝尔曼最优方程');
    expect(md).toContain('1-Hop 核心邻域');
    expect(md).toContain('## 1. 核心焦点节点');
    expect(md).toContain('## 2. 推荐下一跳解锁顺序（Frontier Top）');
    expect(md).toContain('- [ ] **[第2讲：PPO 截断目标与 GAE 优势估计]');
    expect(md).toContain('## 3. 邻域专题精读清单');
    expect(md).toContain('https://blog.qianxi7988.me/articles/201');

    const filename = buildSubgraphPlanFilename(ego.centerNode, '1-hop', '2026-12-20');
    expect(filename).toMatch(/^devlog-ego-plan-1-hop-.*-2026-12-20\.md$/);
  });
});

describe('Wave 16: KnowledgeConstellation Ego Focus, Frontier UI & AST Safety', () => {
  it('supports 1-Hop / 2-Hop toggling, mastered overlay toggle, recommendation click-to-focus, and .md export', async () => {
    const createObjectURLSpy = vi.fn(() => 'blob:wave16-plan');
    const revokeObjectURLSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { writable: true, value: createObjectURLSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: revokeObjectURLSpy });
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(ToastProvider, null, React.createElement(KnowledgeConstellation)),
          ),
        ),
      );
    });

    // 确认既有 Wave 3/9/12 关键 data-* 零回归
    expect(container.querySelector('[data-export-constellation-png="1"]')).not.toBeNull();
    expect(container.querySelector('[data-bridge-toolbar="1"]')).not.toBeNull();
    expect(container.querySelector('[data-constellation-nav="collections"]')).not.toBeNull();
    expect(container.querySelector('[data-constellation-nav="roadmaps"]')).not.toBeNull();

    // 确认 Wave 16 新控件存在
    expect(container.querySelector('[data-ego-toolbar="1"]')).not.toBeNull();
    const frontierPanel = container.querySelector('[data-frontier-panel="1"]');
    expect(frontierPanel).not.toBeNull();
    const cards = container.querySelectorAll('[data-frontier-card]');
    expect(cards.length).toBe(3);

    // 点击第一条前沿推荐卡片，立即定位并弹出右侧节点详情抽屉
    const firstCardId = cards[0].getAttribute('data-frontier-card')!;
    const focusBtn = container.querySelector(`[data-frontier-focus="${firstCardId}"]`) as HTMLButtonElement;
    expect(focusBtn).not.toBeNull();

    await act(async () => {
      focusBtn.click();
    });

    const drawer = container.querySelector('aside[aria-label="节点详情抽屉"]');
    expect(drawer).not.toBeNull();
    const focusedNode = MOCK_GRAPH_NODES.find((n) => n.id === firstCardId)!;
    expect(drawer?.textContent).toContain(focusedNode.title);

    // 切换至 1-Hop 核心邻域，确认显示子图统计胶囊
    const hop1Btn = container.querySelector('[data-ego-mode="1-hop"]') as HTMLButtonElement;
    const hop2Btn = container.querySelector('[data-ego-mode="2-hop"]') as HTMLButtonElement;
    const allBtn = container.querySelector('[data-ego-mode="all"]') as HTMLButtonElement;
    expect(hop1Btn).not.toBeNull();
    expect(hop2Btn).not.toBeNull();

    await act(async () => {
      hop1Btn.click();
    });
    expect(hop1Btn.getAttribute('aria-pressed')).toBe('true');
    const stats1 = container.querySelector('[data-ego-stats="1"]');
    expect(stats1).not.toBeNull();
    expect(stats1?.textContent).toContain('节点');
    expect(stats1?.textContent).toContain('密度');

    // 切换至 2-Hop 扩展星团
    await act(async () => {
      hop2Btn.click();
    });
    expect(hop2Btn.getAttribute('aria-pressed')).toBe('true');
    const stats2 = container.querySelector('[data-ego-stats="1"]');
    expect(stats2).not.toBeNull();

    // 切换「已掌握星轨着色叠加」开关
    const masteredToggle = container.querySelector('[data-mastered-overlay-toggle="1"]') as HTMLButtonElement;
    expect(masteredToggle.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      masteredToggle.click();
    });
    expect(masteredToggle.getAttribute('aria-pressed')).toBe('false');

    // 点击「导出当前子图研读清单 (.md)」按钮触发下载
    const exportMdBtn = container.querySelector('[data-export-subgraph-md="1"]') as HTMLButtonElement;
    expect(exportMdBtn).not.toBeNull();
    await act(async () => {
      exportMdBtn.click();
    });
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);

    // 切回全图模式
    await act(async () => {
      allBtn.click();
    });
    expect(allBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-ego-stats="1"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('passes TypeScript AST audit: zero native alert() calls and zero conditional/nested React Hook calls', () => {
    const files = [
      path.resolve(__dirname, '../pages/KnowledgeConstellation.tsx'),
      path.resolve(__dirname, '../utils/constellationRecommender.ts'),
    ];
    const alertReceivers = new Set(['window', 'globalThis', 'self', 'frames']);

    for (const filePath of files) {
      const source = fs.readFileSync(filePath, 'utf-8');
      const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);

      const alertViolations: string[] = [];
      const hookViolations: string[] = [];

      const isAlertExpr = (expr: ts.Expression): boolean => {
        if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
          return isAlertExpr(expr.expression);
        }
        if (ts.isIdentifier(expr) && expr.text === 'alert') return true;
        if (
          ts.isPropertyAccessExpression(expr) &&
          expr.name.text === 'alert' &&
          ts.isIdentifier(expr.expression) &&
          alertReceivers.has(expr.expression.text)
        ) {
          return true;
        }
        return false;
      };

      const visit = (node: ts.Node, inConditionalOrLoop: boolean) => {
        if (ts.isCallExpression(node)) {
          if (isAlertExpr(node.expression)) {
            alertViolations.push(node.getText(sf));
          }
          const calleeName = ts.isIdentifier(node.expression)
            ? node.expression.text
            : ts.isPropertyAccessExpression(node.expression)
              ? node.expression.name.text
              : '';
          if (/^use[A-Z]/.test(calleeName) && inConditionalOrLoop) {
            hookViolations.push(node.getText(sf));
          }
        }
        const nextCond =
          inConditionalOrLoop ||
          ts.isIfStatement(node) ||
          ts.isConditionalExpression(node) ||
          ts.isForStatement(node) ||
          ts.isForOfStatement(node) ||
          ts.isForInStatement(node) ||
          ts.isWhileStatement(node) ||
          ts.isSwitchStatement(node);

        ts.forEachChild(node, (child) => visit(child, nextCond));
      };

      visit(sf, false);
      expect(alertViolations).toEqual([]);
      expect(hookViolations).toEqual([]);
    }
  });
});
