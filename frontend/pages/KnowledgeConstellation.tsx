import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Circle,
  Compass,
  Cpu,
  Download,
  ExternalLink,
  Focus,
  GraduationCap,
  Layers,
  LocateFixed,
  Maximize2,
  Network,
  RotateCcw,
  Route,
  Search,
  Sparkles,
  Tag as TagIcon,
  Target,
  TrendingUp,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import api from '../api/config';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/Toast';
import {
  RollingNumber,
  SpotlightCard,
  animateNumericValue,
  evalEditorialEase,
  useMotion,
} from '../components/motion';
import { Skeleton } from '../components/Skeleton';
import { formatCompactNumber } from '../utils/helpers';
import {
  LEARNING_PROGRESS_EVENT,
  clearLearningProgress,
  computeOverallLearningProgress,
  computeTrackProgress,
  isLessonCompleted,
  readCompletedLessonKeys,
  toggleLessonCompleted,
} from '../utils/learningProgress';
import {
  EgoFocusMode,
  EgoSubgraphResult,
  FrontierRecommendation,
  buildSubgraphPlanFilename,
  buildSubgraphReadingPlanMarkdown,
  collectMasteredNodeIds,
  computeEgoSubgraph,
  recommendNextFrontierNodes,
} from '../utils/constellationRecommender';
import { downloadMarkdownFile } from '../utils/readerNotes';
import { usePageMeta } from '../utils/pageMeta';

export type ConstellationNodeKind = 'domain' | 'tag' | 'article' | 'curriculum' | 'hotspot';

export interface ConstellationNode {
  id: string;
  kind: ConstellationNodeKind;
  entity_id?: number | null;
  title: string;
  summary?: string;
  url: string;
  domain: string;
  category?: string;
  color?: string;
  raw_tag?: string;
  tags?: string[];
  key_points?: string[];
  series_key?: string | null;
  series_title?: string | null;
  lesson_order?: number | null;
  lesson_index?: number | null;
  difficulty_level?: string | null;
  view_count?: number;
  like_count?: number;
  read_time_minutes?: number | null;
  review_score?: number | null;
  heat_score?: number;
  count?: number;
  published_at?: string | null;
  weight: number;
}

export interface ConstellationEdge {
  source: string;
  target: string;
  kind: 'curriculum_seq' | 'belongs_domain' | 'shared_tag' | 'domain_tag' | 'semantic_link' | string;
  weight: number;
  label?: string;
}

export interface DomainSpec {
  key: string;
  label: string;
  color: string;
  description: string;
}

export interface CurriculumLessonItem {
  external_id: string;
  series_key: string;
  lesson_order?: number;
  lesson_index: number;
  difficulty_level: string;
  title: string;
  catalog_title?: string;
  learning_goal?: string;
  published: boolean;
  hotspot_id?: number | null;
  node_id?: string | null;
  url?: string | null;
  summary: string;
  review_score?: number | null;
  published_at?: string | null;
}

export interface CurriculumTrackItem {
  series_key: string;
  series_title: string;
  subtitle: string;
  description: string;
  difficulty_range: string;
  beginner_friendly: boolean;
  primary_category: string;
  topic_tag: string;
  icon: string;
  total_lessons: number;
  published_count: number;
  completion_pct: number;
  lessons: CurriculumLessonItem[];
}

export interface KnowledgeGraphPayload {
  nodes: ConstellationNode[];
  edges: ConstellationEdge[];
  domains: DomainSpec[];
  curriculum_tracks: CurriculumTrackItem[];
  meta: {
    total_nodes: number;
    total_edges: number;
    counts: Record<string, number>;
    curriculum_total_planned: number;
    curriculum_total_published: number;
    generated_at: string;
  };
}

export interface PositionedNode extends ConstellationNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  colorHex: string;
}

export type KindFilter = 'all' | 'article' | 'curriculum' | 'hotspot';
type ActiveView = 'constellation' | 'curriculum';

const DEFAULT_DOMAIN_COLORS: Record<string, string> = {
  AI模型: '#0ea5e9',
  AI应用: '#8b5cf6',
  AI基础设施: '#10b981',
  AI行业: '#f59e0b',
  AI政策与安全: '#f43f5e',
};

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function getNodeRadius(node: ConstellationNode): number {
  switch (node.kind) {
    case 'domain':
      return 20;
    case 'tag':
      return 10.5;
    case 'article':
      return Math.min(12.5, Math.max(8.5, 6.5 + (node.weight || 1.5) * 2.1));
    case 'curriculum':
      return 8.5;
    case 'hotspot':
    default:
      return Math.min(8.5, Math.max(5.5, 4.8 + (node.weight || 1.0) * 1.5));
  }
}

/**
 * 确定性径向星系初始坐标计算（可单测、无 NaN/Infinity、按 5 大领域自然分簇）
 */
export function computeConstellationLayout(
  nodes: ReadonlyArray<ConstellationNode>,
  domains: ReadonlyArray<DomainSpec>,
): PositionedNode[] {
  const colorMap: Record<string, string> = { ...DEFAULT_DOMAIN_COLORS };
  domains.forEach((d) => {
    if (d.key && d.color) colorMap[d.key] = d.color;
  });

  const domainKeys =
    domains.length > 0 ? domains.map((d) => d.key) : Object.keys(DEFAULT_DOMAIN_COLORS);
  const clusterRadius = 290;
  const domainCenters = new Map<string, { x: number; y: number; angle: number }>();

  domainKeys.forEach((key, idx) => {
    const angle = -Math.PI / 2 + (idx * Math.PI * 2) / Math.max(1, domainKeys.length);
    domainCenters.set(key, {
      x: Math.cos(angle) * clusterRadius,
      y: Math.sin(angle) * clusterRadius,
      angle,
    });
  });

  const bucketCounts = new Map<string, number>();

  return nodes.map((node) => {
    const center = domainCenters.get(node.domain) || { x: 0, y: 0, angle: 0 };
    const colorHex = node.color || colorMap[node.domain] || '#0ea5e9';
    const radius = getNodeRadius(node);

    if (node.kind === 'domain') {
      return { ...node, x: center.x, y: center.y, vx: 0, vy: 0, radius, colorHex };
    }

    const bucketKey = `${node.domain}:${node.kind}`;
    const idx = bucketCounts.get(bucketKey) || 0;
    bucketCounts.set(bucketKey, idx + 1);

    const jitter = (hashSeed(node.id) - 0.5) * 0.45;

    if (node.kind === 'tag') {
      const a = center.angle + Math.PI + (idx - 1.5) * 0.65 + jitter * 0.4;
      const r = 92 + (idx % 2) * 28;
      return {
        ...node,
        x: center.x * 0.62 + Math.cos(a) * r,
        y: center.y * 0.62 + Math.sin(a) * r,
        vx: 0,
        vy: 0,
        radius,
        colorHex,
      };
    }

    if (node.kind === 'curriculum') {
      // 课程节点沿清晰弧形星轨排列，讲序一目了然
      const order = Math.max(1, node.lesson_order || node.lesson_index || idx + 1);
      const trackOffset = (hashSeed(node.series_key || node.id) - 0.5) * 0.8;
      const baseAngle = center.angle - 0.95 + trackOffset + order * 0.16;
      const orbitR = 110 + (order % 3) * 16 + Math.floor(order / 6) * 18;
      return {
        ...node,
        x: center.x + Math.cos(baseAngle) * orbitR,
        y: center.y + Math.sin(baseAngle) * orbitR,
        vx: 0,
        vy: 0,
        radius,
        colorHex,
      };
    }

    if (node.kind === 'article') {
      // 原创恒星处于领域内环黄金位置
      const goldenAngle = idx * 2.399963 + center.angle + jitter * 0.25;
      const ringR = 72 + Math.sqrt(idx + 1) * 26;
      return {
        ...node,
        x: center.x + Math.cos(goldenAngle) * ringR,
        y: center.y + Math.sin(goldenAngle) * ringR,
        vx: 0,
        vy: 0,
        radius,
        colorHex,
      };
    }

    // 前沿卫星位于星系外环
    const satAngle = idx * 2.399963 + center.angle + 0.5 + jitter;
    const satR = 128 + Math.sqrt(idx + 1) * 24;
    return {
      ...node,
      x: center.x + Math.cos(satAngle) * satR,
      y: center.y + Math.sin(satAngle) * satR,
      vx: 0,
      vy: 0,
      radius,
      colorHex,
    };
  });
}

/**
 * 纯函数过滤器：支持按 5 大领域、内容类型与关键词过滤节点与关联边
 */
export function filterConstellationGraph(
  nodes: ReadonlyArray<ConstellationNode>,
  edges: ReadonlyArray<ConstellationEdge>,
  options: {
    domain: string;
    kind: KindFilter;
    query: string;
  },
): {
  visibleNodeIds: Set<string>;
  matchedNodeIds: Set<string>;
  visibleEdges: ConstellationEdge[];
} {
  const { domain, kind, query } = options;
  const q = query.trim().toLowerCase();

  const visibleNodeIds = new Set<string>();
  const matchedNodeIds = new Set<string>();

  for (const node of nodes) {
    const domainPass = domain === 'all' || node.domain === domain;
    const kindPass =
      kind === 'all' ||
      node.kind === kind ||
      node.kind === 'domain' ||
      (kind !== 'curriculum' && node.kind === 'tag');

    if (domainPass && kindPass) {
      visibleNodeIds.add(node.id);
    }

    if (q) {
      const haystack = `${node.title} ${node.summary || ''} ${node.domain} ${node.series_title || ''} ${(node.tags || []).join(' ')}`.toLowerCase();
      if (haystack.includes(q) && visibleNodeIds.has(node.id)) {
        matchedNodeIds.add(node.id);
      }
    }
  }

  const visibleEdges = edges.filter(
    (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target),
  );

  return { visibleNodeIds, matchedNodeIds, visibleEdges };
}

export interface KnowledgeBridgePathResult {
  found: boolean;
  startId: string;
  endId: string;
  nodeIds: string[];
  nodes: ConstellationNode[];
  edges: ConstellationEdge[];
  hops: number;
  edgeKeys: Set<string>;
  nodeIdSet: Set<string>;
}

const EDGE_KIND_PRIORITY: Record<string, number> = {
  curriculum_seq: 5,
  semantic_link: 4,
  shared_tag: 3,
  domain_tag: 2,
  belongs_domain: 1,
};

export function makeUndirectedEdgeKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export function getEdgeKindLabel(kind?: string): string {
  switch (kind) {
    case 'curriculum_seq':
      return '课程递进';
    case 'semantic_link':
      return '语义关联';
    case 'shared_tag':
      return '共同标签';
    case 'domain_tag':
      return '领域枢纽';
    case 'belongs_domain':
      return '同属星系';
    default:
      return '概念连接';
  }
}

/**
 * 纯前端无向图广度优先搜索（BFS）：计算任意两节点间的最短知识演化桥接路径。
 * 同跳数下优先探索 curriculum_seq / semantic_link / shared_tag 等强语义边。
 */
export function findShortestKnowledgePath(
  nodes: ReadonlyArray<ConstellationNode>,
  edges: ReadonlyArray<ConstellationEdge>,
  startId: string,
  endId: string,
): KnowledgeBridgePathResult {
  const empty: KnowledgeBridgePathResult = {
    found: false,
    startId,
    endId,
    nodeIds: [],
    nodes: [],
    edges: [],
    hops: -1,
    edgeKeys: new Set<string>(),
    nodeIdSet: new Set<string>(),
  };

  if (!startId || !endId) return empty;
  const nodeMap = new Map<string, ConstellationNode>();
  for (const n of nodes) nodeMap.set(n.id, n);

  const startNode = nodeMap.get(startId);
  const endNode = nodeMap.get(endId);
  if (!startNode || !endNode) return empty;

  if (startId === endId) {
    return {
      found: true,
      startId,
      endId,
      nodeIds: [startId],
      nodes: [startNode],
      edges: [],
      hops: 0,
      edgeKeys: new Set<string>(),
      nodeIdSet: new Set<string>([startId]),
    };
  }

  const adj = new Map<string, Array<{ peerId: string; edge: ConstellationEdge }>>();
  const edgePriority = (e: ConstellationEdge) =>
    (EDGE_KIND_PRIORITY[e.kind] || 0) * 100 + (e.weight || 0);

  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    if (!adj.has(edge.source)) adj.set(edge.source, []);
    if (!adj.has(edge.target)) adj.set(edge.target, []);
    adj.get(edge.source)!.push({ peerId: edge.target, edge });
    adj.get(edge.target)!.push({ peerId: edge.source, edge });
  }

  for (const list of adj.values()) {
    list.sort((a, b) => edgePriority(b.edge) - edgePriority(a.edge));
  }

  const visited = new Set<string>([startId]);
  const parent = new Map<string, { prevId: string; edge: ConstellationEdge }>();
  const queue: string[] = [startId];
  let head = 0;
  let found = false;

  while (head < queue.length) {
    const cur = queue[head++];
    if (cur === endId) {
      found = true;
      break;
    }
    const neighbors = adj.get(cur);
    if (!neighbors) continue;
    for (const { peerId, edge } of neighbors) {
      if (visited.has(peerId)) continue;
      visited.add(peerId);
      parent.set(peerId, { prevId: cur, edge });
      queue.push(peerId);
    }
  }

  if (!found) return empty;

  const nodeIds: string[] = [];
  const pathEdges: ConstellationEdge[] = [];
  let cursor = endId;
  while (cursor !== startId) {
    nodeIds.push(cursor);
    const step = parent.get(cursor);
    if (!step) return empty;
    pathEdges.push(step.edge);
    cursor = step.prevId;
  }
  nodeIds.push(startId);
  nodeIds.reverse();
  pathEdges.reverse();

  const edgeKeys = new Set<string>();
  for (let i = 0; i < nodeIds.length - 1; i += 1) {
    edgeKeys.add(makeUndirectedEdgeKey(nodeIds[i], nodeIds[i + 1]));
  }

  return {
    found: true,
    startId,
    endId,
    nodeIds,
    nodes: nodeIds.map((id) => nodeMap.get(id)!),
    edges: pathEdges,
    hops: Math.max(0, nodeIds.length - 1),
    edgeKeys,
    nodeIdSet: new Set(nodeIds),
  };
}

export function buildBridgePoroPrompt(pathNodes: ReadonlyArray<ConstellationNode>): string {
  if (pathNodes.length === 0) {
    return '请帮我梳理站内核心 AI 知识节点之间的演进脉络。';
  }
  if (pathNodes.length === 1) {
    return `请帮我深度解读《${pathNodes[0].title}》的核心原理与前置/进阶关联。`;
  }
  const start = pathNodes[0];
  const end = pathNodes[pathNodes.length - 1];
  const chain = pathNodes.map((n, i) => `${i + 1}.《${n.title}》`).join(' → ');
  return `请帮我串联讲解从《${start.title}》演进到《${end.title}》的知识桥接链路（共 ${pathNodes.length - 1} 步跃迁）：${chain}。请重点解释每一步为什么能衔接下一步、关键概念变化以及推荐阅读顺序。`;
}

export function pickDefaultBridgePair(
  nodes: ReadonlyArray<ConstellationNode>,
  edges: ReadonlyArray<ConstellationEdge>,
): [string, string] | null {
  const contentNodes = nodes.filter((n) => n.kind !== 'domain' && n.kind !== 'tag');
  const pool = contentNodes.length >= 2 ? contentNodes : nodes;
  if (pool.length < 2) return null;

  const findMatch = (keywords: string[]) =>
    pool.find((n) => {
      const text = `${n.title} ${n.summary || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
      return keywords.some((kw) => text.includes(kw));
    });

  const preferredStart =
    findMatch(['贝尔曼', 'bellman']) ||
    findMatch(['强化学习', 'mdp']) ||
    pool.find((n) => n.kind === 'curriculum') ||
    pool[0];
  const preferredEnd =
    findMatch(['grpo']) ||
    findMatch(['deepseek-v4', 'deepseek']) ||
    findMatch(['ppo']) ||
    pool.find((n) => n.id !== preferredStart.id && n.domain !== preferredStart.domain) ||
    pool.find((n) => n.id !== preferredStart.id);

  if (preferredStart && preferredEnd && preferredStart.id !== preferredEnd.id) {
    const check = findShortestKnowledgePath(nodes, edges, preferredStart.id, preferredEnd.id);
    if (check.found) return [preferredStart.id, preferredEnd.id];
  }

  for (let i = 0; i < Math.min(pool.length, 10); i += 1) {
    for (let j = pool.length - 1; j > i && j >= Math.max(0, pool.length - 10); j -= 1) {
      const check = findShortestKnowledgePath(nodes, edges, pool[i].id, pool[j].id);
      if (check.found && check.hops >= 2) {
        return [pool[i].id, pool[j].id];
      }
    }
  }

  return [pool[0].id, pool[1].id];
}

function getKindMeta(kind: ConstellationNodeKind): { label: string; badgeClass: string } {
  switch (kind) {
    case 'article':
      return {
        label: '原创恒星',
        badgeClass:
          'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
      };
    case 'curriculum':
      return {
        label: '课程星轨',
        badgeClass:
          'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
      };
    case 'hotspot':
      return {
        label: '前沿卫星',
        badgeClass:
          'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
      };
    case 'domain':
      return {
        label: '领域枢纽',
        badgeClass:
          'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white',
      };
    case 'tag':
    default:
      return {
        label: '技术标签',
        badgeClass:
          'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
      };
  }
}

function getDifficultyBadge(level?: string | null): { text: string; cls: string } {
  const key = (level || '').toLowerCase();
  if (key === 'beginner') {
    return {
      text: '零基础',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    };
  }
  if (key === 'advanced') {
    return {
      text: '进阶深入',
      cls: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
    };
  }
  return {
    text: '中阶实战',
    cls: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  };
}

function renderTrackIcon(iconName: string, className = 'w-4 h-4') {
  switch (iconName) {
    case 'Bot':
      return <Bot className={className} />;
    case 'Workflow':
      return <Workflow className={className} />;
    case 'Cpu':
      return <Cpu className={className} />;
    case 'TrendingUp':
      return <TrendingUp className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

export interface SnapshotExportOptions {
  title?: string;
  domainLabel: string;
  visibleCount: number;
  isDark: boolean;
  dateLabel?: string;
}

/**
 * 将当前 Canvas2D 星图合成带标题与水印的高清导出画布（纯 DOM Canvas 逻辑，零外部依赖）
 */
export function exportConstellationSnapshotCanvas(
  sourceCanvas: HTMLCanvasElement,
  options: SnapshotExportOptions,
): HTMLCanvasElement {
  const srcW = Math.max(1, sourceCanvas.width || 1280);
  const srcH = Math.max(1, sourceCanvas.height || 720);
  const upscale = srcW < 1600 ? 2 : 1;
  const outW = Math.min(3840, srcW * upscale);
  const outH = Math.min(2160, Math.round((outW * srcH) / srcW));

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  const isDark = options.isDark;
  ctx.fillStyle = isDark ? '#070B14' : '#F8FAFC';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(sourceCanvas, 0, 0, outW, outH);

  // 顶部与底部柔和标题水印条
  const s = Math.max(1, outW / 1400);
  const pad = Math.round(28 * s);
  const titleText = options.title || 'DevLog · 神经知识星图';
  const dateText = options.dateLabel || new Date().toISOString().slice(0, 10);
  const subtitleText = `${options.domainLabel} · ${options.visibleCount} 个知识节点 · ${dateText}`;
  const brandText = 'blog.qianxi7988.me/constellation';

  ctx.save();
  const barW = Math.min(outW - pad * 2, Math.round(460 * s));
  const barH = Math.round(66 * s);
  const radius = Math.round(14 * s);

  // 左上角标题胶囊
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(pad, pad, barW, barH, radius);
  else ctx.rect(pad, pad, barW, barH);
  ctx.fillStyle = isDark ? 'rgba(11, 15, 23, 0.84)' : 'rgba(255, 255, 255, 0.88)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, s);
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(15, 23, 42, 0.12)';
  ctx.stroke();

  ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
  ctx.font = `700 ${Math.round(22 * s)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(titleText, pad + Math.round(18 * s), pad + Math.round(12 * s));

  ctx.fillStyle = isDark ? '#94A3B8' : '#475569';
  ctx.font = `500 ${Math.round(13 * s)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillText(subtitleText, pad + Math.round(18 * s), pad + Math.round(41 * s));

  // 右下角极简来源水印
  ctx.font = `600 ${Math.round(14 * s)}px ui-monospace, SFMono-Regular, monospace`;
  const brandW = Math.ceil(ctx.measureText(brandText).width) + Math.round(28 * s);
  const brandH = Math.round(34 * s);
  const bx = outW - pad - brandW;
  const by = outH - pad - brandH;

  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(bx, by, brandW, brandH, Math.round(10 * s));
  else ctx.rect(bx, by, brandW, brandH);
  ctx.fillStyle = isDark ? 'rgba(11, 15, 23, 0.78)' : 'rgba(255, 255, 255, 0.86)';
  ctx.fill();
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.1)';
  ctx.stroke();

  ctx.fillStyle = isDark ? '#CBD5E1' : '#334155';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(brandText, bx + brandW / 2, by + brandH / 2 + 0.5);
  ctx.restore();

  return out;
}

const KnowledgeConstellation: React.FC = () => {
  const { theme } = useTheme();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialView: ActiveView =
    searchParams.get('view') === 'curriculum' ? 'curriculum' : 'constellation';
  const initialTrack = searchParams.get('track') || '';

  const [activeView, setActiveView] = useState<ActiveView>(initialView);
  usePageMeta({
    title: activeView === 'curriculum' ? 'AI 课程矩阵' : '神经知识星图',
    description:
      '以 5 大 AI 技术星系串联原创深度长文、一至四期 20 条 236 讲系统教学专栏与前沿论文精读，支持 60fps Canvas 星图漫游与本地学习进度打卡。',
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<KnowledgeGraphPayload | null>(null);

  // 星图交互筛选状态
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number>(100);

  // 知识桥接 BFS 寻路仪状态
  const [bridgeStartId, setBridgeStartId] = useState<string>('');
  const [bridgeEndId, setBridgeEndId] = useState<string>('');

  // Wave 16: 邻域子图聚焦 + 已掌握星轨着色叠加状态
  const [egoFocusMode, setEgoFocusMode] = useState<EgoFocusMode>('all');
  const [showMasteredOverlay, setShowMasteredOverlay] = useState<boolean>(true);
  const [masteredSyncTick, setMasteredSyncTick] = useState<number>(0);

  // 课程打卡状态（localStorage 实时同步）
  const [completedKeys, setCompletedKeys] = useState<string[]>(() => readCompletedLessonKeys());
  const [activeTrackKey, setActiveTrackKey] = useState<string>(initialTrack);
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  // Canvas & 仿真 refs
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<PositionedNode[]>([]);
  const nodeMapRef = useRef<Map<string, PositionedNode>>(new Map());
  const camRef = useRef({ x: 0, y: 0, scale: 0.72 });
  const camAnimCancelRef = useRef<(() => void) | null>(null);
  const { effectiveLevel } = useMotion();

  useEffect(() => {
    return () => {
      camAnimCancelRef.current?.();
      camAnimCancelRef.current = null;
    };
  }, []);

  const animateCameraTo = useCallback(
    (targetX: number, targetY: number, targetScale: number, durationMs = 340) => {
      camAnimCancelRef.current?.();
      camAnimCancelRef.current = null;
      const start = { ...camRef.current };
      if (effectiveLevel === 'off' || durationMs <= 0) {
        camRef.current = { x: targetX, y: targetY, scale: targetScale };
        setZoomPercent(Math.round(targetScale * 100));
        needsDrawRef.current = true;
        return;
      }
      camAnimCancelRef.current = animateNumericValue(
        0,
        1,
        durationMs,
        (t) => {
          const nextX = start.x + (targetX - start.x) * t;
          const nextY = start.y + (targetY - start.y) * t;
          const nextScale = start.scale + (targetScale - start.scale) * t;
          camRef.current = { x: nextX, y: nextY, scale: nextScale };
          setZoomPercent(Math.round(nextScale * 100));
          needsDrawRef.current = true;
        },
        evalEditorialEase,
      );
    },
    [effectiveLevel],
  );
  const dragRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    nodeId: string | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({ mode: 'none', nodeId: null, startX: 0, startY: 0, lastX: 0, lastY: 0, moved: false });
  const rafRef = useRef<number | null>(null);
  const simTicksRef = useRef<number>(0);
  const needsDrawRef = useRef<boolean>(true);

  const isDark = theme === 'dark';

  // 加载知识星图数据
  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<KnowledgeGraphPayload>('/stats/knowledge-graph');
      const data = res.data;
      setPayload(data);
      if (data.curriculum_tracks?.length) {
        setActiveTrackKey((prev) =>
          prev && data.curriculum_tracks.some((t) => t.series_key === prev)
            ? prev
            : data.curriculum_tracks[0].series_key,
        );
      }
    } catch {
      setError('星图数据加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  // 跨标签/组件同步学习进度（含课程打卡与路线图扩展进度）
  useEffect(() => {
    const sync = () => {
      setCompletedKeys(readCompletedLessonKeys());
      setMasteredSyncTick((t) => t + 1);
    };
    window.addEventListener(LEARNING_PROGRESS_EVENT, sync);
    window.addEventListener('devlog-roadmap-progress-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, sync);
      window.removeEventListener('devlog-roadmap-progress-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // 同步 URL query
  useEffect(() => {
    const viewParam = searchParams.get('view');
    if (viewParam === 'curriculum' || viewParam === 'constellation') {
      setActiveView(viewParam);
    }
    const trackParam = searchParams.get('track');
    if (trackParam) {
      setActiveTrackKey(trackParam);
    }
  }, [searchParams]);

  const switchView = (next: ActiveView) => {
    setActiveView(next);
    const params = new URLSearchParams(searchParams);
    params.set('view', next);
    setSearchParams(params, { replace: true });
  };

  // 初始化确定性布局
  useEffect(() => {
    if (!payload) return;
    const positioned = computeConstellationLayout(payload.nodes, payload.domains);
    simNodesRef.current = positioned;
    const map = new Map<string, PositionedNode>();
    positioned.forEach((n) => map.set(n.id, n));
    nodeMapRef.current = map;
    simTicksRef.current = 120;
    needsDrawRef.current = true;
  }, [payload]);

  // 计算过滤集合
  const filtered = useMemo(() => {
    if (!payload) {
      return {
        visibleNodeIds: new Set<string>(),
        matchedNodeIds: new Set<string>(),
        visibleEdges: [] as ConstellationEdge[],
      };
    }
    return filterConstellationGraph(payload.nodes, payload.edges, {
      domain: domainFilter,
      kind: kindFilter,
      query: searchQuery,
    });
  }, [payload, domainFilter, kindFilter, searchQuery]);

  // Wave 16: 只读聚合已掌握/已研读节点集合 + 图拓扑下一跳前沿推荐 Top 3
  const masteredNodeIds = useMemo<Set<string>>(() => {
    if (!payload) return new Set<string>();
    return collectMasteredNodeIds(payload.nodes, completedKeys);
  }, [payload, completedKeys, masteredSyncTick]);

  const frontierRecommendations = useMemo<FrontierRecommendation[]>(() => {
    if (!payload) return [];
    return recommendNextFrontierNodes(payload.nodes, payload.edges, masteredNodeIds, 3);
  }, [payload, masteredNodeIds]);

  const frontierNodeIdSet = useMemo(
    () => new Set(frontierRecommendations.map((r) => r.node.id)),
    [frontierRecommendations],
  );

  // 当前邻域聚焦中心节点（优先选中节点，回退到首个前沿推荐或内容节点）
  const egoCenterId = useMemo<string | null>(() => {
    if (!payload || egoFocusMode === 'all') return null;
    if (selectedNodeId && payload.nodes.some((n) => n.id === selectedNodeId)) {
      return selectedNodeId;
    }
    return (
      frontierRecommendations[0]?.node.id ??
      payload.nodes.find((n) => n.kind !== 'domain' && n.kind !== 'tag')?.id ??
      payload.nodes[0]?.id ??
      null
    );
  }, [payload, egoFocusMode, selectedNodeId, frontierRecommendations]);

  // 计算 1-Hop / 2-Hop 邻域子图（Ego-Network）
  const egoSubgraph = useMemo<EgoSubgraphResult | null>(() => {
    if (!payload || egoFocusMode === 'all' || !egoCenterId) return null;
    return computeEgoSubgraph(
      payload.nodes,
      payload.edges,
      egoCenterId,
      egoFocusMode === '2-hop' ? 2 : 1,
    );
  }, [payload, egoFocusMode, egoCenterId]);

  // 生效的可见子图：全图走原有 filterConstellationGraph；1-Hop/2-Hop 走邻域子图
  const effectiveGraph = useMemo(() => {
    if (!egoSubgraph || !egoSubgraph.centerNode) return filtered;
    const matchedInEgo = new Set<string>();
    filtered.matchedNodeIds.forEach((id) => {
      if (egoSubgraph.nodeIds.has(id)) matchedInEgo.add(id);
    });
    return {
      visibleNodeIds: egoSubgraph.nodeIds,
      matchedNodeIds: matchedInEgo,
      visibleEdges: egoSubgraph.edges,
    };
  }, [filtered, egoSubgraph]);

  // 邻接索引（悬停/选中高亮 + 抽屉关联推荐）
  const adjacencyMap = useMemo(() => {
    const map = new Map<string, Array<{ peerId: string; edge: ConstellationEdge; direction: 'prev' | 'next' | 'peer' }>>();
    if (!payload) return map;
    for (const edge of payload.edges) {
      if (!map.has(edge.source)) map.set(edge.source, []);
      if (!map.has(edge.target)) map.set(edge.target, []);
      if (edge.kind === 'curriculum_seq') {
        map.get(edge.source)!.push({ peerId: edge.target, edge, direction: 'next' });
        map.get(edge.target)!.push({ peerId: edge.source, edge, direction: 'prev' });
      } else {
        map.get(edge.source)!.push({ peerId: edge.target, edge, direction: 'peer' });
        map.get(edge.target)!.push({ peerId: edge.source, edge, direction: 'peer' });
      }
    }
    return map;
  }, [payload]);

  const searchMatches = useMemo(() => {
    if (!payload || !searchQuery.trim()) return [];
    return payload.nodes
      .filter((n) => filtered.matchedNodeIds.has(n.id))
      .slice(0, 8);
  }, [payload, searchQuery, filtered.matchedNodeIds]);

  const selectedNode = useMemo(() => {
    if (!payload || !selectedNodeId) return null;
    return payload.nodes.find((n) => n.id === selectedNodeId) || null;
  }, [payload, selectedNodeId]);

  const selectedNeighbors = useMemo(() => {
    if (!selectedNode || !payload) {
      return { prev: [] as ConstellationNode[], next: [] as ConstellationNode[], related: [] as ConstellationNode[] };
    }
    const lookup = new Map(payload.nodes.map((n) => [n.id, n]));
    const links = adjacencyMap.get(selectedNode.id) || [];
    const prev: ConstellationNode[] = [];
    const next: ConstellationNode[] = [];
    const related: ConstellationNode[] = [];
    const seen = new Set<string>();

    for (const item of links) {
      const peer = lookup.get(item.peerId);
      if (!peer || seen.has(peer.id)) continue;
      seen.add(peer.id);
      if (item.direction === 'prev') prev.push(peer);
      else if (item.direction === 'next') next.push(peer);
      else related.push(peer);
    }

    related.sort((a, b) => (b.weight || 0) - (a.weight || 0));
    return { prev, next, related: related.slice(0, 6) };
  }, [selectedNode, payload, adjacencyMap]);

  // 知识桥接 BFS 最短路径结果
  const bridgeResult = useMemo<KnowledgeBridgePathResult | null>(() => {
    if (!payload || !bridgeStartId || !bridgeEndId) return null;
    return findShortestKnowledgePath(payload.nodes, payload.edges, bridgeStartId, bridgeEndId);
  }, [payload, bridgeStartId, bridgeEndId]);

  const bridgeActive = Boolean(bridgeResult?.found && bridgeResult.nodeIds.length >= 2);

  // 按类型分组的可选寻路节点（优先展示课程与原创长文）
  const bridgeOptionGroups = useMemo(() => {
    if (!payload) return [];
    const groups: Array<{ label: string; items: ConstellationNode[] }> = [
      { label: '课程星轨', items: [] },
      { label: '原创恒星', items: [] },
      { label: '前沿卫星', items: [] },
      { label: '技术标签与星系', items: [] },
    ];
    for (const n of payload.nodes) {
      if (n.kind === 'curriculum') groups[0].items.push(n);
      else if (n.kind === 'article') groups[1].items.push(n);
      else if (n.kind === 'hotspot') groups[2].items.push(n);
      else groups[3].items.push(n);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [payload]);

  // 当计算出新桥接路径时，自动缩放平移镜头以完整框住金色光轨
  useEffect(() => {
    if (!bridgeResult?.found || bridgeResult.nodeIds.length === 0) return;
    const pts = bridgeResult.nodeIds
      .map((id) => nodeMapRef.current.get(id))
      .filter((n): n is PositionedNode => Boolean(n));
    if (pts.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const spanX = Math.max(220, maxX - minX + 180);
    const spanY = Math.max(220, maxY - minY + 180);
    const rect = canvasRef.current?.getBoundingClientRect();
    const viewW = rect?.width || 800;
    const viewH = rect?.height || 520;
    const fitScale = Math.min(1.6, Math.max(0.45, Math.min(viewW / spanX, viewH / spanY) * 0.85));

    animateCameraTo(-centerX, -centerY, fitScale, 360);
  }, [bridgeResult, animateCameraTo]);

  // 当切换或重算邻域子图时，自动框选缩放聚焦该星团
  useEffect(() => {
    if (!egoSubgraph || !egoSubgraph.centerNode || egoSubgraph.nodes.length === 0) return;
    const pts = egoSubgraph.nodes
      .map((n) => nodeMapRef.current.get(n.id))
      .filter((n): n is PositionedNode => Boolean(n));
    if (pts.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const spanX = Math.max(200, maxX - minX + 180);
    const spanY = Math.max(200, maxY - minY + 180);
    const rect = canvasRef.current?.getBoundingClientRect();
    const viewW = rect?.width || 800;
    const viewH = rect?.height || 520;
    const fitScale = Math.min(1.65, Math.max(0.5, Math.min(viewW / spanX, viewH / spanY) * 0.85));

    animateCameraTo(-centerX, -centerY, fitScale, 360);
  }, [egoSubgraph, animateCameraTo]);

  // 标记需要重绘
  useEffect(() => {
    needsDrawRef.current = true;
  }, [
    isDark,
    domainFilter,
    kindFilter,
    searchQuery,
    selectedNodeId,
    hoveredNodeId,
    activeView,
    completedKeys,
    bridgeResult,
    egoFocusMode,
    egoSubgraph,
    showMasteredOverlay,
    masteredNodeIds,
    frontierNodeIdSet,
  ]);

  // 居中聚焦指定节点
  const focusNode = useCallback(
    (nodeId: string, openDrawer = true) => {
      const target = nodeMapRef.current.get(nodeId);
      if (target) {
        const nextScale = Math.max(camRef.current.scale, 1.18);
        animateCameraTo(-target.x, -target.y, nextScale, 360);
      }
      if (openDrawer) {
        setSelectedNodeId(nodeId);
      }
    },
    [animateCameraTo],
  );

  const resetCamera = useCallback(() => {
    animateCameraTo(0, 0, 0.72, 340);
  }, [animateCameraTo]);

  const stepZoom = useCallback(
    (factor: number) => {
      const next = Math.min(3.2, Math.max(0.35, camRef.current.scale * factor));
      animateCameraTo(camRef.current.x, camRef.current.y, next, 240);
    },
    [animateCameraTo],
  );

  // 坐标转换（屏幕 <-> 星图世界）
  const screenToWorld = useCallback((sx: number, sy: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const { x, y, scale } = camRef.current;
    return {
      x: (sx - cx) / scale - x,
      y: (sy - cy) / scale - y,
    };
  }, []);

  const hitTestNode = useCallback(
    (sx: number, sy: number): PositionedNode | null => {
      const world = screenToWorld(sx, sy);
      const nodes = simNodesRef.current;
      const hitPadding = 7 / Math.max(0.5, camRef.current.scale);
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        const n = nodes[i];
        if (!effectiveGraph.visibleNodeIds.has(n.id)) continue;
        const dx = world.x - n.x;
        const dy = world.y - n.y;
        const r = n.radius + hitPadding;
        if (dx * dx + dy * dy <= r * r) {
          return n;
        }
      }
      return null;
    },
    [effectiveGraph.visibleNodeIds, screenToWorld],
  );

  // Canvas 60fps 渲染 + 有限帧力导引收敛循环
  useEffect(() => {
    if (activeView !== 'constellation' || !payload) return;
    const canvas = canvasRef.current;
    const wrap = canvasWrapRef.current;
    if (!canvas || !wrap) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const completedSet = new Set(completedKeys);

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      needsDrawRef.current = true;
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(wrap);

    const stepSimulation = () => {
      const nodes = simNodesRef.current;
      const edges = payload.edges;
      const map = nodeMapRef.current;
      const nLen = nodes.length;
      if (nLen === 0) return;

      // 1. 节点间轻排斥力（避免星点重叠）
      for (let i = 0; i < nLen; i += 1) {
        const a = nodes[i];
        if (a.kind === 'domain') continue;
        for (let j = i + 1; j < nLen; j += 1) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy + 1;
          if (distSq > 7200) continue;
          const dist = Math.sqrt(distSq);
          const minDist = a.radius + b.radius + 16;
          if (dist < minDist) {
            const push = ((minDist - dist) / dist) * 0.28;
            const fx = dx * push;
            const fy = dy * push;
            a.vx += fx;
            a.vy += fy;
            if (b.kind !== 'domain') {
              b.vx -= fx;
              b.vy -= fy;
            }
          }
        }
      }

      // 2. 弹簧引力（维持星系凝聚与课程轨道连贯）
      for (let i = 0; i < edges.length; i += 1) {
        const e = edges[i];
        const a = map.get(e.source);
        const b = map.get(e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const ideal =
          e.kind === 'curriculum_seq'
            ? 56
            : e.kind === 'belongs_domain'
              ? 135
              : e.kind === 'domain_tag'
                ? 110
                : 95;
        const strength = e.kind === 'curriculum_seq' ? 0.045 : 0.014;
        const force = (dist - ideal) * strength;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (a.kind !== 'domain' && dragRef.current.nodeId !== a.id) {
          a.vx += fx;
          a.vy += fy;
        }
        if (b.kind !== 'domain' && dragRef.current.nodeId !== b.id) {
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      // 3. 积分与阻尼收敛
      for (let i = 0; i < nLen; i += 1) {
        const n = nodes[i];
        if (n.kind === 'domain' || dragRef.current.nodeId === n.id) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.82;
        n.vy *= 0.82;
        n.x += Math.max(-10, Math.min(10, n.vx));
        n.y += Math.max(-10, Math.min(10, n.vy));
      }
    };

    const draw = (nowMs = 0) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = canvas.width / Math.max(1, rect.width);
      const width = rect.width;
      const height = rect.height;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 背景底色 + 细腻工程点阵网格
      ctx.fillStyle = isDark ? '#070B14' : '#F8FAFC';
      ctx.fillRect(0, 0, width, height);

      const { x: camX, y: camY, scale } = camRef.current;
      const gridGap = 40 * scale;
      if (gridGap >= 16) {
        const ox = ((width / 2 + camX * scale) % gridGap + gridGap) % gridGap;
        const oy = ((height / 2 + camY * scale) % gridGap + gridGap) % gridGap;
        ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.11)' : 'rgba(15, 23, 42, 0.07)';
        for (let gx = ox; gx < width; gx += gridGap) {
          for (let gy = oy; gy < height; gy += gridGap) {
            ctx.fillRect(gx, gy, 1.2, 1.2);
          }
        }
      }

      ctx.translate(width / 2, height / 2);
      ctx.scale(scale, scale);
      ctx.translate(camX, camY);

      const activeFocusId = hoveredNodeId || selectedNodeId;
      const focusNeighborSet = new Set<string>();
      if (activeFocusId) {
        focusNeighborSet.add(activeFocusId);
        (adjacencyMap.get(activeFocusId) || []).forEach((item) => focusNeighborSet.add(item.peerId));
      }

      const hasBridgePath = Boolean(bridgeResult?.found && bridgeResult.nodeIds.length >= 2);
      const bridgeNodeSet = bridgeResult?.nodeIdSet || null;
      const bridgeEdgeKeys = bridgeResult?.edgeKeys || null;
      const pulse = 0.5 + 0.5 * Math.sin(nowMs / 320);

      const hasSearch = searchQuery.trim().length > 0;
      const map = nodeMapRef.current;
      const isEgoActive = Boolean(egoSubgraph?.centerNode);

      // 领域星系背景柔光晕
      for (const n of simNodesRef.current) {
        if (n.kind !== 'domain' || !effectiveGraph.visibleNodeIds.has(n.id)) continue;
        const grad = ctx.createRadialGradient(n.x, n.y, 12, n.x, n.y, 185);
        const dimFactor = hasBridgePath && !bridgeNodeSet?.has(n.id) ? 0.35 : 1;
        grad.addColorStop(0, `${n.colorHex}${isDark ? (dimFactor < 1 ? '0d' : '24') : dimFactor < 1 ? '08' : '16'}`);
        grad.addColorStop(1, `${n.colorHex}00`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(n.x, n.y, 185, 0, Math.PI * 2);
        ctx.fill();
      }

      // 绘制边（普通层；金色桥接光轨在独立顶层绘制以防止被遮挡）
      for (const edge of effectiveGraph.visibleEdges) {
        const a = map.get(edge.source);
        const b = map.get(edge.target);
        if (!a || !b) continue;

        if (hasBridgePath && bridgeEdgeKeys?.has(makeUndirectedEdgeKey(edge.source, edge.target))) {
          continue;
        }

        const isFocusedEdge =
          !hasBridgePath &&
          activeFocusId !== null &&
          (edge.source === activeFocusId || edge.target === activeFocusId);
        const isMasteredTrailEdge =
          showMasteredOverlay &&
          !hasBridgePath &&
          masteredNodeIds.has(edge.source) &&
          masteredNodeIds.has(edge.target);

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);

        if (isMasteredTrailEdge) {
          ctx.strokeStyle = isDark ? 'rgba(16, 185, 129, 0.78)' : 'rgba(5, 150, 105, 0.72)';
          ctx.lineWidth = 2.2 / scale;
        } else if (edge.kind === 'curriculum_seq') {
          ctx.strokeStyle = isFocusedEdge
            ? '#8b5cf6'
            : hasBridgePath
              ? isDark
                ? 'rgba(139, 92, 246, 0.08)'
                : 'rgba(139, 92, 246, 0.1)'
              : activeFocusId && !isEgoActive
                ? isDark
                  ? 'rgba(139, 92, 246, 0.14)'
                  : 'rgba(139, 92, 246, 0.16)'
                : isDark
                  ? 'rgba(167, 139, 250, 0.62)'
                  : 'rgba(124, 58, 237, 0.45)';
          ctx.lineWidth = isFocusedEdge ? 2.4 / scale : 1.5 / scale;
        } else if (isFocusedEdge) {
          ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.85)' : 'rgba(2, 132, 199, 0.78)';
          ctx.lineWidth = 1.9 / scale;
        } else {
          const dimmed = hasBridgePath || (!isEgoActive && activeFocusId !== null) || hasSearch;
          ctx.strokeStyle = isDark
            ? dimmed
              ? 'rgba(148, 163, 184, 0.045)'
              : isEgoActive
                ? 'rgba(56, 189, 248, 0.28)'
                : 'rgba(148, 163, 184, 0.17)'
            : dimmed
              ? 'rgba(100, 116, 139, 0.06)'
              : isEgoActive
                ? 'rgba(2, 132, 199, 0.28)'
                : 'rgba(100, 116, 139, 0.22)';
          ctx.lineWidth = (isEgoActive ? 1.25 : 0.9) / scale;
        }
        ctx.stroke();
      }

      // 独立高亮层：BFS 金色脉冲桥接光轨 + 流动光子
      if (hasBridgePath && bridgeResult) {
        const ids = bridgeResult.nodeIds;
        const travelPhase = (nowMs / 950) % 1;
        for (let i = 0; i < ids.length - 1; i += 1) {
          const a = map.get(ids[i]);
          const b = map.get(ids[i + 1]);
          if (!a || !b) continue;

          ctx.save();
          // 外层金色呼吸辉光
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = isDark
            ? `rgba(251, 191, 36, ${(0.22 + 0.16 * pulse).toFixed(3)})`
            : `rgba(245, 158, 11, ${(0.24 + 0.16 * pulse).toFixed(3)})`;
          ctx.lineWidth = (9 + 3.5 * pulse) / scale;
          ctx.lineCap = 'round';
          ctx.stroke();

          // 内层高锐度金色光轨
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = isDark ? '#fbbf24' : '#d97706';
          ctx.lineWidth = 3.2 / scale;
          ctx.lineCap = 'round';
          ctx.stroke();

          // 虚线流光
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.setLineDash([7 / scale, 9 / scale]);
          ctx.lineDashOffset = -(nowMs / 40) / scale;
          ctx.strokeStyle = isDark ? '#fef3c7' : '#ffffff';
          ctx.lineWidth = 1.4 / scale;
          ctx.stroke();
          ctx.setLineDash([]);

          // 沿 A -> B 行进的脉冲光子
          const px = a.x + (b.x - a.x) * travelPhase;
          const py = a.y + (b.y - a.y) * travelPhase;
          ctx.beginPath();
          ctx.arc(px, py, 3.8 / scale, 0, Math.PI * 2);
          ctx.fillStyle = '#fef3c7';
          ctx.shadowColor = '#f59e0b';
          ctx.shadowBlur = 10;
          ctx.fill();
          ctx.restore();
        }
      }

      // 绘制节点
      const bridgeOrderMap = new Map<string, number>();
      if (hasBridgePath && bridgeResult) {
        bridgeResult.nodeIds.forEach((id, idx) => bridgeOrderMap.set(id, idx));
      }

      for (const n of simNodesRef.current) {
        const isBridgeNode = hasBridgePath && Boolean(bridgeNodeSet?.has(n.id));
        if (!effectiveGraph.visibleNodeIds.has(n.id) && !isBridgeNode) continue;

        const isSelected = n.id === selectedNodeId;
        const isHovered = n.id === hoveredNodeId;
        const isNeighbor = activeFocusId ? focusNeighborSet.has(n.id) : true;
        const isSearchHit = hasSearch && effectiveGraph.matchedNodeIds.has(n.id);
        const isEgoCenter = isEgoActive && egoSubgraph?.centerId === n.id;
        const isEgoHop2 = isEgoActive && Boolean(egoSubgraph?.hop2NodeIds.has(n.id));
        const isMasteredNode = showMasteredOverlay && masteredNodeIds.has(n.id);
        const isFrontierTarget = !hasBridgePath && frontierNodeIdSet.has(n.id);
        const bridgeStepIdx = bridgeOrderMap.get(n.id);
        const isBridgeEndpoint =
          isBridgeNode &&
          bridgeResult !== null &&
          (n.id === bridgeResult.startId || n.id === bridgeResult.endId);

        let alpha = 1;
        if (hasBridgePath && !isBridgeNode) alpha = 0.14;
        else if (!hasBridgePath && isEgoActive && isEgoHop2 && !isSelected && !isHovered) alpha = 0.82;
        else if (!hasBridgePath && !isEgoActive && activeFocusId && !isNeighbor) alpha = 0.2;
        else if (!hasBridgePath && hasSearch && !isSearchHit && n.kind !== 'domain') alpha = 0.22;

        ctx.save();
        ctx.globalAlpha = alpha;

        // 金色脉冲桥接节点光晕 / 已掌握星轨翠绿光环 / 邻域中心环 / 前沿推荐虚线环
        if (isBridgeNode) {
          ctx.beginPath();
          ctx.arc(
            n.x,
            n.y,
            n.radius + (isBridgeEndpoint ? 9 + 4 * pulse : 6 + 3 * pulse),
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = isDark
            ? `rgba(251, 191, 36, ${(isBridgeEndpoint ? 0.42 : 0.28).toFixed(2)})`
            : `rgba(245, 158, 11, ${(isBridgeEndpoint ? 0.34 : 0.24).toFixed(2)})`;
          ctx.fill();
        } else {
          if (isMasteredNode) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.radius + 6.5, 0, Math.PI * 2);
            ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(16, 185, 129, 0.22)';
            ctx.fill();
          } else if (n.kind === 'domain' || n.kind === 'article' || isSelected || isHovered || isSearchHit || isEgoCenter) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.radius + (isSelected || isSearchHit || isEgoCenter ? 7 : 4.5), 0, Math.PI * 2);
            ctx.fillStyle = `${n.colorHex}${isSelected || isSearchHit || isEgoCenter ? '44' : '26'}`;
            ctx.fill();
          }

          if (isEgoCenter) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.radius + 9, 0, Math.PI * 2);
            ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.9)' : 'rgba(2, 132, 199, 0.85)';
            ctx.lineWidth = 2 / scale;
            ctx.stroke();
          } else if (isFrontierTarget) {
            ctx.save();
            ctx.beginPath();
            ctx.setLineDash([4 / scale, 3 / scale]);
            ctx.arc(n.x, n.y, n.radius + 7, 0, Math.PI * 2);
            ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.82)' : 'rgba(14, 165, 233, 0.78)';
            ctx.lineWidth = 1.6 / scale;
            ctx.stroke();
            ctx.restore();
          }
        }

        // 节点本体形状
        ctx.beginPath();
        if (n.kind === 'tag') {
          // 菱形技术标签枢纽
          const r = n.radius;
          ctx.moveTo(n.x, n.y - r);
          ctx.lineTo(n.x + r, n.y);
          ctx.lineTo(n.x, n.y + r);
          ctx.lineTo(n.x - r, n.y);
          ctx.closePath();
          ctx.fillStyle = isBridgeNode ? '#fbbf24' : isDark ? '#1e293b' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = isBridgeNode ? 2.4 : 1.6;
          ctx.strokeStyle = isBridgeNode ? (isDark ? '#fef3c7' : '#b45309') : n.colorHex;
          ctx.stroke();
        } else {
          ctx.arc(n.x, n.y, isBridgeEndpoint ? n.radius + 2 : n.radius, 0, Math.PI * 2);
          ctx.fillStyle = isBridgeEndpoint
            ? '#f59e0b'
            : isBridgeNode
              ? '#fbbf24'
              : n.colorHex;
          ctx.fill();

          if (isBridgeNode) {
            ctx.lineWidth = isBridgeEndpoint ? 3 : 2.2;
            ctx.strokeStyle = isDark ? '#fef3c7' : '#78350f';
            ctx.stroke();
          } else if (n.kind === 'domain') {
            ctx.lineWidth = 2.4;
            ctx.strokeStyle = isDark ? '#0f172a' : '#ffffff';
            ctx.stroke();
          } else if (isMasteredNode) {
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = '#10b981';
            ctx.stroke();
          } else if (n.kind === 'curriculum') {
            const done =
              showMasteredOverlay &&
              Boolean(n.series_key && (n.lesson_index || n.lesson_order)) &&
              isLessonCompleted(n.series_key!, (n.lesson_index || n.lesson_order)!, completedSet);
            ctx.lineWidth = done ? 2.4 : 1.5;
            ctx.strokeStyle = done ? '#22c55e' : isDark ? '#e2e8f0' : '#ffffff';
            ctx.stroke();
          } else if (isSelected || isHovered || isSearchHit) {
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = isDark ? '#ffffff' : '#0f172a';
            ctx.stroke();
          }
        }

        // 桥接路径序号徽标（A / 1 / 2 / ... / B）
        if (isBridgeNode && bridgeStepIdx !== undefined && bridgeResult) {
          const badge =
            n.id === bridgeResult.startId
              ? 'A'
              : n.id === bridgeResult.endId
                ? 'B'
                : String(bridgeStepIdx);
          ctx.fillStyle = isDark ? '#0f172a' : '#ffffff';
          ctx.font = '800 9px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badge, n.x, n.y + 0.5);
        } else if (n.kind === 'curriculum' && (n.lesson_index || n.lesson_order) && scale >= 0.65) {
          ctx.fillStyle = '#ffffff';
          ctx.font = '700 8px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(n.lesson_index || n.lesson_order), n.x, n.y + 0.5);
        }

        // 节点文字标签（桥接路径与邻域中心/1-Hop 节点优先显示标签）
        const showLabel =
          isBridgeNode ||
          isEgoCenter ||
          n.kind === 'domain' ||
          isSelected ||
          isHovered ||
          isSearchHit ||
          (!hasBridgePath && isEgoActive && Boolean(egoSubgraph?.hop1NodeIds.has(n.id))) ||
          (!hasBridgePath && activeFocusId !== null && isNeighbor && scale >= 0.72) ||
          (!hasBridgePath && n.kind === 'tag' && scale >= 0.68) ||
          (!hasBridgePath && n.kind === 'article' && scale >= 1.05) ||
          (!hasBridgePath && scale >= 1.55);

        if (showLabel) {
          const maxChars = n.kind === 'domain' ? 12 : isHovered || isSelected || isBridgeNode ? 24 : 15;
          const label = n.title.length > maxChars ? `${n.title.slice(0, maxChars)}…` : n.title;
          const fontSize = n.kind === 'domain' ? 12.5 : isHovered || isSelected || isBridgeNode ? 11.5 : 10;
          ctx.font = `${n.kind === 'domain' || isSelected || isHovered || isBridgeNode ? '700' : '500'} ${fontSize}px system-ui, -apple-system, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const textY = n.y + (isBridgeEndpoint ? n.radius + 2 : n.radius) + 5;

          // 文字微底衬提升对比度
          const textW = ctx.measureText(label).width;
          ctx.fillStyle = isBridgeNode
            ? isDark
              ? 'rgba(69, 26, 3, 0.9)'
              : 'rgba(255, 251, 235, 0.96)'
            : isDark
              ? 'rgba(7, 11, 20, 0.78)'
              : 'rgba(248, 250, 252, 0.86)';
          ctx.fillRect(n.x - textW / 2 - 4, textY - 1.5, textW + 8, fontSize + 4);
          if (isBridgeNode) {
            ctx.strokeStyle = isDark ? 'rgba(251, 191, 36, 0.55)' : 'rgba(217, 119, 6, 0.45)';
            ctx.lineWidth = 1;
            ctx.strokeRect(n.x - textW / 2 - 4, textY - 1.5, textW + 8, fontSize + 4);
          }

          ctx.fillStyle = isBridgeNode
            ? isDark
              ? '#fef3c7'
              : '#78350f'
            : isSelected || isHovered
              ? isDark
                ? '#ffffff'
                : '#0f172a'
              : n.kind === 'domain'
                ? isDark
                  ? '#f8fafc'
                  : '#0f172a'
                : isDark
                  ? '#cbd5e1'
                  : '#334155';
          ctx.fillText(label, n.x, textY);
        }

        ctx.restore();
      }

      ctx.restore();
    };

    const tick = (nowMs: number) => {
      if (simTicksRef.current > 0) {
        stepSimulation();
        simTicksRef.current -= 1;
        needsDrawRef.current = true;
      }
      if (bridgeActive) {
        needsDrawRef.current = true;
      }
      if (needsDrawRef.current) {
        needsDrawRef.current = false;
        draw(nowMs);
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      ro?.disconnect();
    };
  }, [
    activeView,
    payload,
    effectiveGraph,
    adjacencyMap,
    isDark,
    hoveredNodeId,
    selectedNodeId,
    searchQuery,
    completedKeys,
    bridgeResult,
    bridgeActive,
    egoSubgraph,
    showMasteredOverlay,
    masteredNodeIds,
    frontierNodeIdSet,
  ]);

  // 滚轮缩放（以指针为中心）
  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);

    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextScale = Math.min(3.2, Math.max(0.35, camRef.current.scale * factor));
    camRef.current.scale = nextScale;

    const cx = rect.width / 2;
    const cy = rect.height / 2;
    camRef.current.x = (sx - cx) / nextScale - before.x;
    camRef.current.y = (sy - cy) / nextScale - before.y;

    setZoomPercent(Math.round(nextScale * 100));
    needsDrawRef.current = true;
  };

  // Pointer 拖拽 / 点击选中
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const hit = hitTestNode(sx, sy);

    if (hit && hit.kind !== 'domain') {
      dragRef.current = {
        mode: 'node',
        nodeId: hit.id,
        startX: sx,
        startY: sy,
        lastX: sx,
        lastY: sy,
        moved: false,
      };
    } else {
      dragRef.current = {
        mode: 'pan',
        nodeId: hit ? hit.id : null,
        startX: sx,
        startY: sy,
        lastX: sx,
        lastY: sy,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const drag = dragRef.current;
    if (drag.mode === 'pan') {
      const dx = sx - drag.lastX;
      const dy = sy - drag.lastY;
      if (Math.hypot(sx - drag.startX, sy - drag.startY) > 4) {
        drag.moved = true;
      }
      camRef.current.x += dx / camRef.current.scale;
      camRef.current.y += dy / camRef.current.scale;
      drag.lastX = sx;
      drag.lastY = sy;
      needsDrawRef.current = true;
      return;
    }

    if (drag.mode === 'node' && drag.nodeId) {
      if (Math.hypot(sx - drag.startX, sy - drag.startY) > 4) {
        drag.moved = true;
      }
      const target = nodeMapRef.current.get(drag.nodeId);
      if (target) {
        const world = screenToWorld(sx, sy);
        target.x = world.x;
        target.y = world.y;
        simTicksRef.current = Math.max(simTicksRef.current, 18);
        needsDrawRef.current = true;
      }
      drag.lastX = sx;
      drag.lastY = sy;
      return;
    }

    const hit = hitTestNode(sx, sy);
    const nextHover = hit ? hit.id : null;
    if (nextHover !== hoveredNodeId) {
      setHoveredNodeId(nextHover);
      canvas.style.cursor = nextHover ? 'pointer' : 'grab';
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    const rect = canvas?.getBoundingClientRect();
    const sx = rect ? e.clientX - rect.left : 0;
    const sy = rect ? e.clientY - rect.top : 0;

    if (!dragRef.current.moved) {
      const hit = hitTestNode(sx, sy);
      setSelectedNodeId(hit ? hit.id : null);
    }
    dragRef.current.mode = 'none';
    dragRef.current.nodeId = null;
  };

  // Esc 关闭抽屉
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedNodeId) {
        setSelectedNodeId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNodeId]);

  const handleAskPoro = (title: string, extra?: string) => {
    const question = extra
      ? `请帮我深度解读《${title}》（${extra}）的核心原理、关键取舍与实战要点。`
      : `请帮我深度解读站内主题《${title}》的核心原理与关联技术脉络。`;
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
  };

  const handleSwapBridge = () => {
    setBridgeStartId(bridgeEndId);
    setBridgeEndId(bridgeStartId);
  };

  const handleClearBridge = () => {
    setBridgeStartId('');
    setBridgeEndId('');
    needsDrawRef.current = true;
  };

  const handleDemoBridge = () => {
    if (!payload) return;
    const pair = pickDefaultBridgePair(payload.nodes, payload.edges);
    if (!pair) {
      showToast('当前星图节点不足，无法演示路径寻路', 'info');
      return;
    }
    setBridgeStartId(pair[0]);
    setBridgeEndId(pair[1]);
    setSelectedNodeId(null);
  };

  const handleAskPoroBridge = () => {
    if (!bridgeResult) return;
    const question =
      bridgeResult.found && bridgeResult.nodes.length > 0
        ? buildBridgePoroPrompt(bridgeResult.nodes)
        : (() => {
            const s = payload?.nodes.find((n) => n.id === bridgeStartId);
            const e = payload?.nodes.find((n) => n.id === bridgeEndId);
            return `站内知识星图中《${s?.title || bridgeStartId}》与《${e?.title || bridgeEndId}》暂无直接连边，请帮我补全二者之间的概念演化桥梁与推荐过渡阅读顺序。`;
          })();
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
  };

  const handleToggleLesson = (seriesKey: string, lessonIndex: number, title: string) => {
    const wasDone = isLessonCompleted(seriesKey, lessonIndex, completedKeys);
    const updated = toggleLessonCompleted(seriesKey, lessonIndex);
    setCompletedKeys(updated);
    showToast(
      wasDone ? `已取消第 ${lessonIndex} 讲打卡` : `已完成打卡：第 ${lessonIndex} 讲 · ${title.slice(0, 18)}`,
      wasDone ? 'info' : 'success',
    );
  };

  const handleResetProgress = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      window.setTimeout(() => setConfirmReset(false), 3500);
      return;
    }
    setCompletedKeys(clearLearningProgress());
    setConfirmReset(false);
    showToast(`已清空本地 ${overallProgress.total || 236} 讲学习打卡进度`, 'info');
  };

  const tracks = payload?.curriculum_tracks || [];
  const overallProgress = useMemo(
    () => computeOverallLearningProgress(tracks, completedKeys),
    [tracks, completedKeys],
  );
  const selectedTrack = useMemo(
    () => tracks.find((t) => t.series_key === activeTrackKey) || tracks[0] || null,
    [tracks, activeTrackKey],
  );
  const completedKeySet = useMemo(() => new Set(completedKeys), [completedKeys]);

  const visibleContentCount = useMemo(() => {
    if (!payload) return 0;
    return payload.nodes.filter(
      (n) => effectiveGraph.visibleNodeIds.has(n.id) && n.kind !== 'domain' && n.kind !== 'tag',
    ).length;
  }, [payload, effectiveGraph.visibleNodeIds]);

  const handleChangeEgoMode = useCallback(
    (nextMode: EgoFocusMode) => {
      setEgoFocusMode(nextMode);
      if (nextMode === 'all') {
        needsDrawRef.current = true;
        return;
      }
      if (!selectedNodeId && payload) {
        const fallbackId =
          frontierRecommendations[0]?.node.id ??
          payload.nodes.find((n) => n.kind !== 'domain' && n.kind !== 'tag')?.id ??
          payload.nodes[0]?.id ??
          null;
        if (fallbackId) {
          setSelectedNodeId(fallbackId);
        }
      }
    },
    [selectedNodeId, payload, frontierRecommendations],
  );

  const handleFocusRecommendation = useCallback(
    (rec: FrontierRecommendation) => {
      focusNode(rec.node.id, true);
      showToast(`已在星图中定位：${rec.node.title.slice(0, 20)}`, 'info');
    },
    [focusNode, showToast],
  );

  const handleExportSubgraphPlan = useCallback(() => {
    if (!payload) {
      showToast('星图数据尚未加载完成，请稍后重试', 'info');
      return;
    }
    const centerNode =
      egoSubgraph?.centerNode ??
      selectedNode ??
      frontierRecommendations[0]?.node ??
      null;
    const targetNodes =
      egoSubgraph && egoSubgraph.nodes.length > 0
        ? egoSubgraph.nodes
        : payload.nodes.filter((n) => effectiveGraph.visibleNodeIds.has(n.id));

    const markdown = buildSubgraphReadingPlanMarkdown(
      centerNode,
      targetNodes,
      frontierRecommendations,
      {
        hops: egoFocusMode === '1-hop' ? 1 : egoFocusMode === '2-hop' ? 2 : 'all',
        density: egoSubgraph?.density,
      },
    );
    const filename = buildSubgraphPlanFilename(centerNode, egoFocusMode);
    const ok = downloadMarkdownFile(filename, markdown);
    if (ok) {
      showToast('已导出专题邻域研读清单 (.md)', 'success');
    } else {
      showToast('导出研读清单失败，请稍后重试', 'error');
    }
  }, [
    payload,
    egoSubgraph,
    selectedNode,
    frontierRecommendations,
    effectiveGraph.visibleNodeIds,
    egoFocusMode,
    showToast,
  ]);

  const handleExportSnapshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || loading || !payload) {
      showToast('星图尚未渲染完成，请稍后重试', 'info');
      return;
    }
    try {
      const domainLabel =
        domainFilter === 'all'
          ? '全部 5 大星系'
          : payload.domains.find((d) => d.key === domainFilter)?.label || domainFilter;
      const dateStr = new Date().toISOString().slice(0, 10);
      const outCanvas = exportConstellationSnapshotCanvas(canvas, {
        title: 'DevLog · 神经知识星图',
        domainLabel,
        visibleCount: visibleContentCount,
        isDark,
        dateLabel: dateStr,
      });
      const filename = `devlog-constellation-${dateStr}.png`;
      const triggerDownload = (href: string, shouldRevoke: boolean) => {
        const a = document.createElement('a');
        a.href = href;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (shouldRevoke) {
          window.setTimeout(() => URL.revokeObjectURL(href), 1500);
        }
      };

      if (typeof outCanvas.toBlob === 'function') {
        outCanvas.toBlob((blob) => {
          if (blob) {
            triggerDownload(URL.createObjectURL(blob), true);
            showToast('已导出高清星系快照 (.png)', 'success');
          } else {
            triggerDownload(outCanvas.toDataURL('image/png'), false);
            showToast('已导出高清星系快照 (.png)', 'success');
          }
        }, 'image/png');
      } else {
        triggerDownload(outCanvas.toDataURL('image/png'), false);
        showToast('已导出高清星系快照 (.png)', 'success');
      }
    } catch {
      showToast('导出快照失败，请稍后重试', 'error');
    }
  }, [loading, payload, domainFilter, visibleContentCount, isDark, showToast]);

  return (
    <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6 overflow-x-clip">
      {/* ===== 刊头与双视图切换 ===== */}
      <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] editorial-grid-bg p-4 sm:p-6 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 min-w-0">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-[11px] font-mono font-semibold tracking-wider uppercase">
                <Network className="w-3.5 h-3.5 text-sky-400 dark:text-sky-600" />
                NEURAL CONSTELLATION
              </span>
              <Link
                to="/observatory"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
              >
                <Activity className="w-3 h-3 text-emerald-500" />
                <span>工程观测台</span>
              </Link>
              <Link
                to="/collections"
                data-constellation-nav="collections"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-400 no-underline hover:no-underline transition-colors"
              >
                <BookOpen className="w-3 h-3 text-amber-500" />
                <span>专著书架</span>
              </Link>
              <Link
                to="/roadmaps"
                data-constellation-nav="roadmaps"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-400 no-underline hover:no-underline transition-colors"
              >
                <Workflow className="w-3 h-3 text-violet-500" />
                <span>通关路线图</span>
              </Link>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight break-words">
              神经知识星图 <span className="text-slate-300 dark:text-slate-700 font-normal">/</span>{' '}
              <span className="text-primary-600 dark:text-primary-400">
                {payload?.meta.curriculum_total_planned ?? 236} 讲 AI 学习矩阵
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              以 5 大 AI 技术星系串联原创深度长文、系统教学专栏与高分前沿论文，支持 60fps 星图漫游、邻接链路洞察与本地学习进度打卡。
            </p>
          </div>

          {/* 双视图切换器 */}
          <div
            role="tablist"
            aria-label="知识视图切换"
            className="inline-grid grid-cols-2 sm:inline-flex items-center p-1 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900/90 shrink-0 w-full sm:w-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'constellation'}
              onClick={() => switchView('constellation')}
              className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
                activeView === 'constellation'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Compass className="w-4 h-4 text-sky-500 shrink-0" />
              <span className="truncate">神经知识星图</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'curriculum'}
              onClick={() => switchView('curriculum')}
              className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
                activeView === 'curriculum'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <GraduationCap className="w-4 h-4 text-violet-500 shrink-0" />
              <span className="truncate">AI 课程矩阵</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-violet-500/10 text-violet-600 dark:text-violet-300 tabular-nums">
                {overallProgress.percent}%
              </span>
            </button>
          </div>
        </div>

        {/* 顶栏实时 KPI 胶囊 */}
        <div className="mt-4 pt-4 border-t border-slate-200/70 dark:border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-3.5 py-2.5 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">高信噪比节点</div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {loading ? '—' : <RollingNumber value={payload?.meta.total_nodes ?? 0} />}
            </div>
          </SpotlightCard>
          <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-3.5 py-2.5 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">语义与课程序边</div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {loading ? '—' : <RollingNumber value={payload?.meta.total_edges ?? 0} />}
            </div>
          </SpotlightCard>
          <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-3.5 py-2.5 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">专栏已发布讲次</div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {loading ? (
                '—'
              ) : (
                <>
                  <RollingNumber value={payload?.meta.curriculum_total_published ?? 0} /> /{' '}
                  {payload?.meta.curriculum_total_planned ?? 236}
                </>
              )}
            </div>
          </SpotlightCard>
          <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-3.5 py-2.5 min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">我的打卡进度</div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                <RollingNumber value={overallProgress.completed} />/{overallProgress.total || 236}
              </span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                (<RollingNumber value={overallProgress.percent} suffix="%" />)
              </span>
            </div>
          </SpotlightCard>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 p-4 flex items-center justify-between gap-3">
          <span className="text-sm text-rose-700 dark:text-rose-300">{error}</span>
          <button
            type="button"
            onClick={() => void loadGraph()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 transition-colors"
          >
            重试加载
          </button>
        </div>
      )}

      {/* ==================== 视图 1：神经知识星图 ==================== */}
      {activeView === 'constellation' && (
        <section className="space-y-4 min-w-0">
          {/* 控制栏：领域筛选 + 类型过滤 + 关键词定位 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3 min-w-0">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
              {/* 领域筛选 */}
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setDomainFilter('all')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    domainFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  全部星系
                </button>
                {(payload?.domains || []).map((d) => {
                  const active = domainFilter === d.key;
                  return (
                    <button
                      key={d.key}
                      type="button"
                      onClick={() => setDomainFilter(active ? 'all' : d.key)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                          : 'bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: d.color }}
                      />
                      <span>{d.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* 关键词定位输入框 */}
              <div className="relative w-full md:w-64 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchMatches.length > 0) {
                      focusNode(searchMatches[0].id, true);
                    }
                  }}
                  placeholder="定位节点（如 MLA / VLA / Agent）..."
                  className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {searchMatches.length > 0 && (
                  <div className="absolute right-0 left-0 top-full mt-1.5 z-30 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1 max-h-60 overflow-y-auto">
                    {searchMatches.map((node) => (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => focusNode(node.id, true)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 transition-colors"
                      >
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                          {node.title}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {getKindMeta(node.kind).label}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 第二行：内容类型过滤 + 图例 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: '全类型' },
                    { key: 'article', label: '原创恒星' },
                    { key: 'curriculum', label: '课程星轨' },
                    { key: 'hotspot', label: '前沿卫星' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setKindFilter(item.key)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                      kindFilter === item.key
                        ? 'bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-500/30'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500 ring-2 ring-sky-500/25" />
                  原创恒星
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-violet-500 ring-1 ring-white dark:ring-slate-300" />
                  课程星轨
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  前沿卫星
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rotate-45 border border-amber-500 inline-block" />
                  技术标签
                </span>
                <span className="font-mono tabular-nums text-slate-400">
                  当前显示 {visibleContentCount} 篇
                </span>
                <button
                  type="button"
                  data-export-constellation-png="1"
                  onClick={handleExportSnapshot}
                  disabled={loading || !payload}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <Camera className="w-3.5 h-3.5 text-sky-500" />
                  <span>导出高清星系快照 (.png)</span>
                </button>
              </div>
            </div>

            {/* Wave 16: 邻域子图聚焦（全图 / 1-Hop 核心邻域 / 2-Hop 扩展星团）+ 已掌握星轨着色叠加 */}
            <div
              data-ego-toolbar="1"
              className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 min-w-0"
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 shrink-0">
                  <Focus className="w-3.5 h-3.5 text-sky-500" />
                  <span>邻域子图聚焦</span>
                </span>
                <div
                  role="group"
                  aria-label="邻域子图聚焦模式"
                  className="inline-flex items-center p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70"
                >
                  {(
                    [
                      { key: 'all', label: '全图' },
                      { key: '1-hop', label: '1-Hop 核心邻域' },
                      { key: '2-hop', label: '2-Hop 扩展星团' },
                    ] as const
                  ).map((item) => {
                    const active = egoFocusMode === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-ego-mode={item.key}
                        aria-pressed={active}
                        disabled={loading || !payload}
                        onClick={() => handleChangeEgoMode(item.key)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors disabled:opacity-50 ${
                          active
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                {egoSubgraph && egoSubgraph.centerNode && (
                  <span
                    data-ego-stats="1"
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-mono bg-sky-50/90 dark:bg-sky-500/10 text-sky-800 dark:text-sky-200 border border-sky-200/80 dark:border-sky-500/30 max-w-full truncate"
                  >
                    <span className="truncate max-w-[140px]">
                      中心：{egoSubgraph.centerNode.title}
                    </span>
                    <span className="text-sky-400">·</span>
                    <span className="tabular-nums shrink-0">{egoSubgraph.nodes.length} 节点</span>
                    <span className="text-sky-400">·</span>
                    <span className="tabular-nums shrink-0">
                      密度 {Math.round(egoSubgraph.density * 100)}%
                    </span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-mastered-overlay-toggle="1"
                  aria-pressed={showMasteredOverlay}
                  onClick={() => {
                    setShowMasteredOverlay((prev) => {
                      const next = !prev;
                      showToast(
                        next ? '已开启「已掌握星轨」翠绿着色叠加' : '已关闭「已掌握星轨」着色叠加',
                        'info',
                      );
                      return next;
                    });
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                    showMasteredOverlay
                      ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300/80 dark:border-emerald-500/40'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-700 hover:border-emerald-400'
                  }`}
                >
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${showMasteredOverlay ? 'text-emerald-500' : 'text-slate-400'}`}
                  />
                  <span>已掌握星轨着色叠加</span>
                  <span className="px-1 py-0.2 rounded text-[10px] font-mono tabular-nums bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    {masteredNodeIds.size}
                  </span>
                </button>
              </div>
            </div>

            {/* 第三行：知识桥接寻路仪（Shortest Knowledge Bridge BFS） */}
            <div
              data-bridge-toolbar="1"
              className="flex flex-col lg:flex-row lg:items-center gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80"
            >
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                <Route className="w-3.5 h-3.5 text-amber-500" />
                <span>知识桥接寻路仪 (BFS)</span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-amber-500 text-white text-[10px] font-mono font-bold shrink-0">
                    A
                  </span>
                  <select
                    aria-label="选择知识桥接起点节点 A"
                    data-bridge-start="1"
                    value={bridgeStartId}
                    onChange={(e) => {
                      setBridgeStartId(e.target.value);
                      if (e.target.value && bridgeEndId) setSelectedNodeId(null);
                    }}
                    disabled={loading || !payload}
                    className="w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 disabled:opacity-60"
                  >
                    <option value="">选择起点 A（如贝尔曼公式 / 基础课程）...</option>
                    {bridgeOptionGroups.map((group) => (
                      <optgroup key={group.label} label={group.label}>
                        {group.items.map((node) => (
                          <option key={node.id} value={node.id}>
                            {node.title}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleSwapBridge}
                  disabled={!bridgeStartId && !bridgeEndId}
                  aria-label="交换起点与终点"
                  title="交换起点与终点"
                  className="self-center inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-500 hover:text-amber-600 hover:border-amber-400 disabled:opacity-40 transition-colors shrink-0"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>

                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-amber-600 text-white text-[10px] font-mono font-bold shrink-0">
                    B
                  </span>
                  <select
                    aria-label="选择知识桥接终点节点 B"
                    data-bridge-end="1"
                    value={bridgeEndId}
                    onChange={(e) => {
                      setBridgeEndId(e.target.value);
                      if (bridgeStartId && e.target.value) setSelectedNodeId(null);
                    }}
                    disabled={loading || !payload}
                    className="w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 disabled:opacity-60"
                  >
                    <option value="">选择终点 B（如 GRPO / DeepSeek-V4）...</option>
                    {bridgeOptionGroups.map((group) => (
                      <optgroup key={group.label} label={group.label}>
                        {group.items.map((node) => (
                          <option key={node.id} value={node.id}>
                            {node.title}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!bridgeStartId && !bridgeEndId ? (
                  <button
                    type="button"
                    data-bridge-demo="1"
                    onClick={handleDemoBridge}
                    disabled={loading || !payload || payload.nodes.length < 2}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-amber-300/80 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 disabled:opacity-50 transition-colors"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>示例桥接</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-bridge-clear="1"
                    onClick={handleClearBridge}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:text-rose-600 hover:border-rose-300 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    <span>清除路径</span>
                  </button>
                )}
                {bridgeResult && (
                  <span
                    data-bridge-hops={bridgeResult.found ? String(bridgeResult.hops) : 'none'}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold tabular-nums ${
                      bridgeResult.found
                        ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-300/70 dark:border-amber-500/40'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {bridgeResult.found ? `${bridgeResult.hops} 步跃迁` : '未连通'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Wave 16: 紧凑「智能下一跳前沿推荐 (Top 3)」卡片栏 + 一键导出子图研读清单 (.md) */}
          {!loading && payload && frontierRecommendations.length > 0 && (
            <div
              data-frontier-panel="1"
              className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3 min-w-0"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Target className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    <span>智能下一跳前沿推荐 (Top {frontierRecommendations.length})</span>
                  </span>
                  <span
                    data-frontier-mode={frontierRecommendations[0]?.isColdStart ? 'cold-start' : 'frontier'}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border ${
                      frontierRecommendations[0]?.isColdStart
                        ? 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30'
                        : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/30'
                    }`}
                  >
                    {frontierRecommendations[0]?.isColdStart
                      ? '冷启动 · 全图奠基基石'
                      : `已掌握 ${masteredNodeIds.size} 节点 · 知识图谱前沿`}
                  </span>
                </div>

                <button
                  type="button"
                  data-export-subgraph-md="1"
                  onClick={handleExportSubgraphPlan}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-sky-500" />
                  <span>导出当前子图研读清单 (.md)</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 min-w-0">
                {frontierRecommendations.map((rec, idx) => (
                  <div
                    key={rec.node.id}
                    data-frontier-card={rec.node.id}
                    className={`rounded-xl border p-3 flex flex-col justify-between gap-2 transition-colors min-w-0 ${
                      selectedNodeId === rec.node.id
                        ? 'border-sky-400 dark:border-sky-500 bg-sky-50/50 dark:bg-sky-500/10'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-sky-300 dark:hover:border-sky-500/50'
                    }`}
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-sky-600 text-white text-[10px] font-mono font-bold shrink-0">
                            {idx + 1}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border truncate ${
                              getKindMeta(rec.node.kind).badgeClass
                            }`}
                          >
                            {getKindMeta(rec.node.kind).label}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                          {rec.node.review_score
                            ? `${rec.node.review_score}分`
                            : `度 ${rec.degree}`}
                        </span>
                      </div>

                      <button
                        type="button"
                        data-frontier-focus={rec.node.id}
                        onClick={() => handleFocusRecommendation(rec)}
                        className="w-full text-left text-xs font-bold text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 leading-snug line-clamp-2 transition-colors"
                      >
                        {rec.node.title}
                      </button>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                        {rec.reason}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => handleFocusRecommendation(rec)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        <LocateFixed className="w-3 h-3" />
                        <span>星图定位</span>
                      </button>
                      <Link
                        to={rec.node.url}
                        data-frontier-read={rec.node.id}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline"
                      >
                        <span>直达阅读</span>
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Canvas 画布容器 + 可选桥接阶梯侧栏 */}
          <div className={bridgeResult ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-w-0' : 'min-w-0'}>
          <div className={`relative rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-[#070B14] shadow-sm ${bridgeResult ? 'lg:col-span-8 min-w-0' : ''}`}>
            {loading ? (
              <div className="h-[460px] sm:h-[580px] lg:h-[640px] flex flex-col items-center justify-center gap-3 p-6">
                <Skeleton className="w-16 h-16 rounded-full" />
                <Skeleton className="w-48 h-4" />
                <Skeleton className="w-64 h-3" />
              </div>
            ) : (
              <div
                ref={canvasWrapRef}
                className="relative w-full h-[460px] sm:h-[580px] lg:h-[640px] select-none touch-none"
              >
                <canvas
                  ref={canvasRef}
                  onWheel={handleWheel}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="block w-full h-full cursor-grab active:cursor-grabbing"
                  aria-label="神经知识星图交互画布"
                />

                {/* 左下角交互提示 */}
                <div className="pointer-events-none absolute left-3 bottom-3 hidden sm:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/85 dark:bg-slate-900/85 backdrop-blur border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>滚轮缩放 · 拖拽平移/微调节点 · 点击节点打开洞察抽屉</span>
                </div>

                {/* 左上角缩放控件 */}
                <div className="absolute left-3 top-3 flex items-center gap-1 p-1 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur border border-slate-200/80 dark:border-slate-800 shadow-sm">
                  <button
                    type="button"
                    onClick={() => stepZoom(1.2)}
                    aria-label="放大星图"
                    className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 min-w-[42px] text-center">
                    {zoomPercent}%
                  </span>
                  <button
                    type="button"
                    onClick={() => stepZoom(0.83)}
                    aria-label="缩小星图"
                    className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={resetCamera}
                    aria-label="重置星图视角"
                    title="重置视角"
                    className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* 右侧（移动端底部）滑出详情抽屉 */}
                {selectedNode && (
                  <aside
                    aria-label="节点详情抽屉"
                    className="absolute inset-x-2 bottom-2 sm:inset-x-auto sm:top-3 sm:right-3 sm:bottom-3 sm:w-[360px] max-h-[78%] sm:max-h-none z-20 rounded-2xl border border-slate-200/90 dark:border-slate-700/90 bg-white/[0.97] dark:bg-slate-900/[0.97] backdrop-blur shadow-2xl flex flex-col overflow-hidden"
                  >
                    <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 flex items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                              getKindMeta(selectedNode.kind).badgeClass
                            }`}
                          >
                            {getKindMeta(selectedNode.kind).label}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{
                                backgroundColor:
                                  selectedNode.color ||
                                  DEFAULT_DOMAIN_COLORS[selectedNode.domain] ||
                                  '#0ea5e9',
                              }}
                            />
                            {selectedNode.domain}
                          </span>
                          {selectedNode.review_score ? (
                            <span className="px-1.5 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 tabular-nums">
                              {selectedNode.review_score}分
                            </span>
                          ) : null}
                        </div>
                        <h2 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug break-words">
                          {selectedNode.title}
                        </h2>
                        {selectedNode.series_title && (
                          <div className="text-[11px] text-violet-600 dark:text-violet-400 font-medium">
                            {selectedNode.series_title} · 第 {selectedNode.lesson_index || selectedNode.lesson_order} 讲
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedNodeId(null)}
                        aria-label="关闭节点抽屉"
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 space-y-4">
                      {/* 摘要 */}
                      {selectedNode.summary && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {selectedNode.summary}
                        </p>
                      )}

                      {/* 课程节点快捷打卡 */}
                      {selectedNode.kind === 'curriculum' &&
                        selectedNode.series_key &&
                        (selectedNode.lesson_index || selectedNode.lesson_order) && (
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleLesson(
                                selectedNode.series_key!,
                                (selectedNode.lesson_index || selectedNode.lesson_order)!,
                                selectedNode.title,
                              )
                            }
                            className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                              isLessonCompleted(
                                selectedNode.series_key,
                                (selectedNode.lesson_index || selectedNode.lesson_order)!,
                                completedKeySet,
                              )
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/40'
                                : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                            }`}
                          >
                            {isLessonCompleted(
                              selectedNode.series_key,
                              (selectedNode.lesson_index || selectedNode.lesson_order)!,
                              completedKeySet,
                            ) ? (
                              <>
                                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                                <span>已打卡学完（点击可取消）</span>
                              </>
                            ) : (
                              <>
                                <Circle className="w-4 h-4 text-slate-400" />
                                <span>标记本讲为「已学完」</span>
                              </>
                            )}
                          </button>
                        )}

                      {/* 核心要点 */}
                      {selectedNode.key_points && selectedNode.key_points.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            核心要点
                          </h3>
                          <ul className="space-y-1.5">
                            {selectedNode.key_points.map((pt, i) => (
                              <li
                                key={i}
                                className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed"
                              >
                                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-primary-500 shrink-0" />
                                <span>{pt}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* 标签与元信息 */}
                      {selectedNode.tags && selectedNode.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedNode.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <TagIcon className="w-2.5 h-2.5 text-slate-400" />
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* 前置/后继课程节点 */}
                      {(selectedNeighbors.prev.length > 0 || selectedNeighbors.next.length > 0) && (
                        <div className="space-y-2">
                          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            课程星轨前后衔接
                          </h3>
                          <div className="space-y-1.5">
                            {selectedNeighbors.prev.map((peer) => (
                              <button
                                key={peer.id}
                                type="button"
                                onClick={() => focusNode(peer.id, true)}
                                className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200/70 dark:border-slate-800 hover:border-violet-400 bg-slate-50/70 dark:bg-slate-950/60 transition-colors"
                              >
                                <div className="text-[10px] font-mono text-violet-600 dark:text-violet-400">
                                  ← 前置 · 第 {peer.lesson_index || peer.lesson_order} 讲
                                </div>
                                <div className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-1 mt-0.5">
                                  {peer.title}
                                </div>
                              </button>
                            ))}
                            {selectedNeighbors.next.map((peer) => (
                              <button
                                key={peer.id}
                                type="button"
                                onClick={() => focusNode(peer.id, true)}
                                className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200/70 dark:border-slate-800 hover:border-violet-400 bg-slate-50/70 dark:bg-slate-950/60 transition-colors"
                              >
                                <div className="text-[10px] font-mono text-violet-600 dark:text-violet-400">
                                  → 后继 · 第 {peer.lesson_index || peer.lesson_order} 讲
                                </div>
                                <div className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-1 mt-0.5">
                                  {peer.title}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 强关联推荐节点 */}
                      {selectedNeighbors.related.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            邻接关联星点
                          </h3>
                          <div className="space-y-1">
                            {selectedNeighbors.related.map((peer) => (
                              <button
                                key={peer.id}
                                type="button"
                                onClick={() => focusNode(peer.id, true)}
                                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left transition-colors"
                              >
                                <span className="text-xs text-slate-700 dark:text-slate-200 truncate">
                                  {peer.title}
                                </span>
                                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                  {getKindMeta(peer.kind).label}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 底部行动按钮 */}
                    <div className="p-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-col gap-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEgoFocusMode(egoFocusMode === '1-hop' ? 'all' : '1-hop');
                          }}
                          className={`inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                            egoFocusMode === '1-hop'
                              ? 'border-sky-500 bg-sky-600 text-white'
                              : 'border-sky-300/80 dark:border-sky-500/35 bg-sky-50/80 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/20'
                          }`}
                        >
                          <Focus className="w-3 h-3" />
                          <span>{egoFocusMode === '1-hop' ? '退出 1-Hop' : '聚焦 1-Hop'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEgoFocusMode(egoFocusMode === '2-hop' ? 'all' : '2-hop');
                          }}
                          className={`inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                            egoFocusMode === '2-hop'
                              ? 'border-sky-500 bg-sky-600 text-white'
                              : 'border-sky-300/80 dark:border-sky-500/35 bg-sky-50/80 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/20'
                          }`}
                        >
                          <Focus className="w-3 h-3" />
                          <span>{egoFocusMode === '2-hop' ? '退出 2-Hop' : '聚焦 2-Hop'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setBridgeStartId(selectedNode.id);
                            showToast(`已设为桥接起点 A：${selectedNode.title.slice(0, 14)}`, 'info');
                          }}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold border border-amber-300/80 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 transition-colors"
                        >
                          <span>设为起点 A</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBridgeEndId(selectedNode.id);
                            showToast(`已设为桥接终点 B：${selectedNode.title.slice(0, 14)}`, 'info');
                          }}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold border border-amber-300/80 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 transition-colors"
                        >
                          <span>设为终点 B</span>
                        </button>
                      </div>
                      <Link
                        to={selectedNode.url}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 no-underline hover:no-underline transition-colors"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>立即阅读</span>
                        <ExternalLink className="w-3 h-3 opacity-70" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleAskPoro(selectedNode.title, selectedNode.domain)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-primary-200 dark:border-primary-500/30 bg-primary-50/80 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/20 transition-colors"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>让小魄罗解读此主题</span>
                      </button>
                    </div>
                  </aside>
                )}
              </div>
            )}
          </div>

          {/* 知识桥接阅读阶梯侧栏（桌面右侧并排、移动端自然堆叠于画布下方） */}
          {bridgeResult && (
            <aside
              data-bridge-panel="1"
              aria-label="最短知识桥接阅读阶梯"
              className="lg:col-span-4 rounded-2xl border border-amber-300/80 dark:border-amber-500/35 bg-white dark:bg-slate-900 shadow-sm flex flex-col overflow-hidden min-w-0 lg:max-h-[640px]"
            >
              <div className="p-4 border-b border-amber-200/70 dark:border-amber-500/20 bg-amber-50/70 dark:bg-amber-500/10 flex items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-900 dark:text-amber-200">
                      <Route className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      <span>知识桥接阅读阶梯</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500 text-white tabular-nums">
                      {bridgeResult.found ? `${bridgeResult.hops} 步跃迁` : '未连通'}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-200/75 leading-relaxed">
                    {bridgeResult.found
                      ? bridgeResult.hops === 0
                        ? '起点与终点为同一知识节点，可换选另一节点探索演化链路。'
                        : `BFS 已定位从 A 通往 B 的 ${bridgeResult.hops} 步最短概念演化路径，星图已点亮金色脉冲光轨。`
                      : '当前图谱中这两个节点位于不连通分量，可尝试换选相近枢纽或让小魄罗跨领域串讲。'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleClearBridge}
                  aria-label="关闭桥接寻路结果"
                  className="p-1 rounded-lg text-amber-700/70 dark:text-amber-300/70 hover:bg-amber-200/50 dark:hover:bg-amber-500/20 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-1">
                {bridgeResult.found ? (
                  bridgeResult.nodes.map((stepNode, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === bridgeResult.nodes.length - 1;
                    const edgeAfter = bridgeResult.edges[idx];
                    return (
                      <div key={stepNode.id} className="space-y-1">
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-amber-400/80 p-3 transition-colors">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-mono font-bold shrink-0 ${
                                  isFirst || isLast
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200'
                                }`}
                              >
                                {isFirst ? 'A' : isLast ? 'B' : idx}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                  getKindMeta(stepNode.kind).badgeClass
                                }`}
                              >
                                {getKindMeta(stepNode.kind).label}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => focusNode(stepNode.id, false)}
                              title="在星图中聚焦"
                              className="p-1 rounded text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 shrink-0"
                            >
                              <LocateFixed className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <Link
                            to={stepNode.url}
                            className="block text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-amber-600 dark:hover:text-amber-400 leading-snug break-words"
                          >
                            {stepNode.title}
                          </Link>
                          <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{
                                backgroundColor:
                                  stepNode.color || DEFAULT_DOMAIN_COLORS[stepNode.domain] || '#0ea5e9',
                              }}
                            />
                            <span className="truncate">{stepNode.domain}</span>
                          </div>
                        </div>

                        {edgeAfter && (
                          <div className="flex items-center gap-2 pl-5 py-0.5 text-[10px] font-mono text-amber-700/80 dark:text-amber-300/80">
                            <span className="w-px h-4 bg-amber-400/70" />
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/25">
                              ↓ {edgeAfter.label || getEdgeKindLabel(edgeAfter.kind)}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                    <p>未检测到从起点 A 到终点 B 的连通路径。</p>
                    <button
                      type="button"
                      onClick={handleDemoBridge}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>切换为可连通示例</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                <button
                  type="button"
                  data-bridge-ask-poro="1"
                  onClick={handleAskPoroBridge}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white shadow-sm transition-colors"
                >
                  <Bot className="w-4 h-4" />
                  <span>让小魄罗串讲这条知识演进链路</span>
                </button>
              </div>
            </aside>
          )}
          </div>
        </section>
      )}

      {/* ==================== 视图 2：AI 课程学习矩阵 ==================== */}
      {activeView === 'curriculum' && (
        <section className="space-y-5 min-w-0">
          {/* 总学习进度仪表条 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-violet-500 shrink-0" />
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    AI 工程课程学习打卡台（一至四期）
                  </h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  学习记录自动保存在本机浏览器中（零登录门槛），已完成{' '}
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {overallProgress.completed} / {overallProgress.total || 236}
                  </span>{' '}
                  讲，通关{' '}
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {overallProgress.completedTracks} / {overallProgress.totalTracks || 20}
                  </span>{' '}
                  条完整路线。
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xl font-bold font-mono tabular-nums text-violet-600 dark:text-violet-400">
                  {overallProgress.percent}%
                </span>
                {overallProgress.completed > 0 && (
                  <button
                    type="button"
                    onClick={handleResetProgress}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      confirmReset
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400'
                    }`}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{confirmReset ? '再点一次确认清空' : '重置打卡'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 via-violet-500 to-emerald-500 transition-all duration-300"
                style={{ width: `${overallProgress.percent}%` }}
              />
            </div>
          </div>

          {/* 专栏路径卡片选择器 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 min-w-0">
            {loading
              ? Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
                  >
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-5 w-full" />
                    <Skeleton className="h-2 w-full" />
                  </div>
                ))
              : tracks.map((track) => {
                  const prog = computeTrackProgress(
                    track.series_key,
                    track.total_lessons,
                    completedKeySet,
                  );
                  const isActive = selectedTrack?.series_key === track.series_key;
                  const domainColor = DEFAULT_DOMAIN_COLORS[track.primary_category] || '#0ea5e9';
                  return (
                    <button
                      key={track.series_key}
                      type="button"
                      onClick={() => setActiveTrackKey(track.series_key)}
                      className={`text-left rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-all min-w-0 ${
                        isActive
                          ? 'border-primary-500 bg-primary-50/40 dark:bg-primary-500/10 ring-1 ring-primary-500/30'
                          : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="space-y-2 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0"
                            style={{ backgroundColor: domainColor }}
                          >
                            {renderTrackIcon(track.icon, 'w-3.5 h-3.5')}
                          </span>
                          {track.beginner_friendly && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                              零基础友好
                            </span>
                          )}
                        </div>
                        <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2">
                          {track.series_title}
                        </h3>
                      </div>

                      <div className="space-y-1.5 w-full">
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                          <span className="text-slate-500 dark:text-slate-400">
                            打卡 {prog.completed}/{prog.total}
                          </span>
                          <span className="font-semibold text-primary-600 dark:text-primary-400">
                            {prog.percent}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${prog.percent}%`,
                              backgroundColor: domainColor,
                            }}
                          />
                        </div>
                        <div className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                          已上线 {track.published_count} / {track.total_lessons} 讲
                        </div>
                      </div>
                    </button>
                  );
                })}
          </div>

          {/* 当前选中专栏的完整讲次路线图 */}
          {selectedTrack && (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="p-4 sm:p-6 border-b border-slate-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      {selectedTrack.primary_category}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      {selectedTrack.difficulty_range}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      已发布 {selectedTrack.published_count}/{selectedTrack.total_lessons} 讲
                    </span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                    {selectedTrack.series_title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
                    {selectedTrack.description}
                  </p>
                </div>

                {(() => {
                  const tp = computeTrackProgress(
                    selectedTrack.series_key,
                    selectedTrack.total_lessons,
                    completedKeySet,
                  );
                  return (
                    <div className="shrink-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-4 py-3 min-w-[150px] text-left md:text-right">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">本路径打卡</div>
                      <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {tp.completed} / {tp.total}{' '}
                        <span className="text-xs text-primary-600 dark:text-primary-400">
                          ({tp.percent}%)
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {selectedTrack.lessons.map((lesson) => {
                  const done = isLessonCompleted(
                    lesson.series_key,
                    lesson.lesson_index,
                    completedKeySet,
                  );
                  const diff = getDifficultyBadge(lesson.difficulty_level);
                  return (
                    <div
                      key={lesson.external_id}
                      className={`p-4 sm:px-6 flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors ${
                        done ? 'bg-emerald-50/35 dark:bg-emerald-500/[0.04]' : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {/* 打卡复选按钮 */}
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleLesson(lesson.series_key, lesson.lesson_index, lesson.title)
                          }
                          aria-label={done ? `取消第 ${lesson.lesson_index} 讲打卡` : `标记第 ${lesson.lesson_index} 讲为已学完`}
                          aria-pressed={done}
                          className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                            done
                              ? 'bg-emerald-500 border-emerald-500 text-white'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-transparent hover:border-emerald-400'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-semibold text-primary-600 dark:text-primary-400 tabular-nums">
                              第 {String(lesson.lesson_index).padStart(2, '0')} 讲
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${diff.cls}`}>
                              {diff.text}
                            </span>
                            {lesson.published ? (
                              lesson.review_score ? (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 tabular-nums">
                                  评审 {lesson.review_score}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                  已发布
                                </span>
                              )
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                                排期撰写中
                              </span>
                            )}
                          </div>

                          <h4
                            className={`text-sm font-semibold leading-snug break-words ${
                              done
                                ? 'text-slate-500 dark:text-slate-400 line-through decoration-emerald-500/50'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {lesson.title}
                          </h4>

                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                            {lesson.summary || lesson.learning_goal}
                          </p>
                        </div>
                      </div>

                      {/* 右侧快捷操作 */}
                      <div className="flex flex-wrap items-center gap-1.5 pl-9 sm:pl-0 shrink-0">
                        {lesson.node_id && (
                          <button
                            type="button"
                            onClick={() => {
                              switchView('constellation');
                              window.setTimeout(() => focusNode(lesson.node_id!, true), 60);
                            }}
                            title="在星图中定位"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                          >
                            <LocateFixed className="w-3.5 h-3.5" />
                            <span>星图定位</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAskPoro(lesson.title, selectedTrack.series_title)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300 transition-colors"
                        >
                          <Bot className="w-3.5 h-3.5" />
                          <span>问小魄罗</span>
                        </button>
                        {lesson.published && lesson.url ? (
                          <Link
                            to={lesson.url}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 no-underline hover:no-underline transition-colors"
                          >
                            <span>开始学习</span>
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed">
                            敬请期待
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 底部跨域探索引导条 */}
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <Layers className="w-4 h-4 text-primary-500 shrink-0" />
          <span>
            想查看全站 SAG2 零向量检索引擎、Anti-Slop v3 质量分布与开放订阅协议状态？
          </span>
        </div>
        <Link
          to="/observatory"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline shrink-0"
        >
          <span>进入 AI 工程透明观测台</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
};

export default KnowledgeConstellation;
