/**
 * 神经知识星图 3.0：邻域子图（Ego-Network）抽取、图拓扑下一跳智能推荐与研读清单导出引擎
 *
 * 设计原则：
 * - 纯前端零外部依赖，兼容 SSR / Vitest jsdom / 隐私模式；
 * - 严格只读读取本地学习进度与阅读历史（learningProgress / readingPosition / commandHistory / roadmapExtra），
 *   任何损坏 JSON 或存储受限均静默降级，绝不写库、绝不修改本地进度数据；
 * - 1-Hop / 2-Hop 子图严格满足单调包含关系（ego1 ⊆ ego2），对孤立节点与无效 ID 完全容错。
 */

import type {
  ConstellationEdge,
  ConstellationNode,
} from '../pages/KnowledgeConstellation';
import { readRecentVisits } from './commandHistory';
import { isLessonCompleted, readCompletedLessonKeys } from './learningProgress';
import { readAllReadingPositions } from './readingPosition';

export type EgoHops = 1 | 2;
export type EgoFocusMode = 'all' | '1-hop' | '2-hop';

export interface EgoHubSummary {
  node: ConstellationNode;
  degree: number;
}

export interface EgoSubgraphResult {
  centerId: string;
  centerNode: ConstellationNode | null;
  hops: EgoHops;
  nodeIds: Set<string>;
  hop1NodeIds: Set<string>;
  hop2NodeIds: Set<string>;
  nodes: ConstellationNode[];
  edges: ConstellationEdge[];
  /** 无向子图边密度 = 2*|E_unique| / (|V|*(|V|-1))，范围 [0, 1] */
  density: number;
  /** 子图内核心枢纽节点（除中心外按子图度数与权重降序 Top 3） */
  hubNodes: EgoHubSummary[];
}

export interface FrontierRecommendation {
  node: ConstellationNode;
  score: number;
  masteredConnectionCount: number;
  degree: number;
  isColdStart: boolean;
  connectedMasteredTitles: string[];
  reason: string;
}

const ROADMAP_EXTRA_STORAGE_KEY = 'devlog:roadmap-extra-progress:v1';

const EDGE_WEIGHT_BOOST: Record<string, number> = {
  curriculum_seq: 1.5,
  semantic_link: 1.35,
  shared_tag: 1.15,
  domain_tag: 0.9,
  belongs_domain: 0.75,
};

function makePairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export function isContentNode(node: ConstellationNode): boolean {
  return node.kind === 'article' || node.kind === 'curriculum' || node.kind === 'hotspot';
}

function getKindDisplayName(kind: ConstellationNode['kind']): string {
  switch (kind) {
    case 'article':
      return '原创恒星';
    case 'curriculum':
      return '课程星轨';
    case 'hotspot':
      return '前沿卫星';
    case 'domain':
      return '领域枢纽';
    case 'tag':
    default:
      return '技术标签';
  }
}

/**
 * 容错读取路线图扩展打卡键（只读，绝不写入）。
 */
function readRoadmapExtraKeysSafe(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(ROADMAP_EXTRA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
  } catch {
    return [];
  }
}

function normalizeUrlPath(url?: string | null): string {
  if (!url) return '';
  const trimmed = String(url).trim();
  const qIdx = trimmed.indexOf('?');
  const hIdx = trimmed.indexOf('#');
  let end = trimmed.length;
  if (qIdx >= 0) end = Math.min(end, qIdx);
  if (hIdx >= 0) end = Math.min(end, hIdx);
  return trimmed.slice(0, end).replace(/\/+$/, '') || '/';
}

/**
 * 只读同步读者已掌握 / 已研读的知识星图节点 ID 集合：
 * 1. 56 讲专栏打卡（learningProgress.ts）
 * 2. 路线图扩展打卡（devlog:roadmap-extra-progress:v1）
 * 3. 长文阅读进度记录（readingPosition.ts）与最近浏览记录（commandHistory.ts）
 */
export function collectMasteredNodeIds(
  nodes: ReadonlyArray<ConstellationNode>,
  completedLessonKeys?: Iterable<string>,
): Set<string> {
  const mastered = new Set<string>();
  if (nodes.length === 0) return mastered;

  const lessonKeySet = new Set<string>(
    completedLessonKeys !== undefined ? completedLessonKeys : readCompletedLessonKeys(),
  );

  // 只读收集阅读位置记录（如 article:12 / hotspot:34）
  const readDocKeys = new Set<string>();
  try {
    for (const entry of readAllReadingPositions()) {
      if (entry.key) readDocKeys.add(entry.key);
    }
  } catch {
    // 损坏 JSON 或受限环境容错
  }

  // 只读收集路线图额外打卡键
  const extraKeys = new Set<string>(readRoadmapExtraKeysSafe());

  // 只读收集最近浏览路径（如 /articles/12、/hotspots/34）
  const visitedPaths = new Set<string>();
  try {
    for (const item of readRecentVisits()) {
      if (item.type === 'article' || item.type === 'hotspot') {
        visitedPaths.add(normalizeUrlPath(item.path));
      }
    }
  } catch {
    // 容错
  }

  for (const node of nodes) {
    if (!isContentNode(node)) continue;

    // 1. 专栏打卡同步
    if (node.kind === 'curriculum' && node.series_key) {
      const order = node.lesson_index || node.lesson_order;
      if (order && isLessonCompleted(node.series_key, order, lessonKeySet)) {
        mastered.add(node.id);
        continue;
      }
    }

    // 2. 路线图额外打卡键匹配
    if (
      extraKeys.has(node.id) ||
      (node.entity_id != null &&
        (extraKeys.has(`${node.kind}:${node.entity_id}`) ||
          extraKeys.has(`hotspot:${node.entity_id}`) && node.kind === 'curriculum'))
    ) {
      mastered.add(node.id);
      continue;
    }

    // 3. 阅读位置记忆匹配
    if (
      readDocKeys.has(node.id) ||
      (node.entity_id != null &&
        (readDocKeys.has(`${node.kind}:${node.entity_id}`) ||
          (node.kind === 'curriculum' && readDocKeys.has(`hotspot:${node.entity_id}`))))
    ) {
      mastered.add(node.id);
      continue;
    }

    // 4. 最近浏览历史路径匹配
    const normUrl = normalizeUrlPath(node.url);
    if (normUrl && visitedPaths.has(normUrl)) {
      mastered.add(node.id);
    }
  }

  return mastered;
}

/**
 * 以任意选中节点为中心，BFS 抽取 1-Hop（直接邻接）或 2-Hop（扩展专题邻域）诱导子图，
 * 同时计算无向子图密度与核心枢纽节点。
 */
export function computeEgoSubgraph(
  nodes: ReadonlyArray<ConstellationNode>,
  edges: ReadonlyArray<ConstellationEdge>,
  centerId: string,
  hops: EgoHops = 1,
): EgoSubgraphResult {
  const normalizedHops: EgoHops = hops === 2 ? 2 : 1;
  const nodeMap = new Map<string, ConstellationNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const centerNode = centerId ? nodeMap.get(centerId) ?? null : null;
  if (!centerNode) {
    return {
      centerId,
      centerNode: null,
      hops: normalizedHops,
      nodeIds: new Set<string>(),
      hop1NodeIds: new Set<string>(),
      hop2NodeIds: new Set<string>(),
      nodes: [],
      edges: [],
      density: 0,
      hubNodes: [],
    };
  }

  // 构建无向去重邻接表（忽略自环与悬空端点）
  const adj = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!edge || edge.source === edge.target) continue;
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    let srcSet = adj.get(edge.source);
    if (!srcSet) {
      srcSet = new Set<string>();
      adj.set(edge.source, srcSet);
    }
    let dstSet = adj.get(edge.target);
    if (!dstSet) {
      dstSet = new Set<string>();
      adj.set(edge.target, dstSet);
    }
    srcSet.add(edge.target);
    dstSet.add(edge.source);
  }

  const depthMap = new Map<string, number>([[centerNode.id, 0]]);
  const queue: string[] = [centerNode.id];
  const hop1NodeIds = new Set<string>();
  const hop2NodeIds = new Set<string>();
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    const curDepth = depthMap.get(cur) ?? 0;
    if (curDepth >= normalizedHops) continue;

    const neighbors = adj.get(cur);
    if (!neighbors) continue;
    for (const peerId of neighbors) {
      if (depthMap.has(peerId)) continue;
      const nextDepth = curDepth + 1;
      depthMap.set(peerId, nextDepth);
      if (nextDepth === 1) hop1NodeIds.add(peerId);
      else if (nextDepth === 2) hop2NodeIds.add(peerId);
      queue.push(peerId);
    }
  }

  const nodeIds = new Set<string>(depthMap.keys());
  const subNodes: ConstellationNode[] = [];
  for (const n of nodes) {
    if (nodeIds.has(n.id)) subNodes.push(n);
  }

  // 诱导子图边集 + 唯一无向边与子图度数统计
  const subEdges: ConstellationEdge[] = [];
  const uniqueSubEdgePairs = new Set<string>();
  const subDegreeMap = new Map<string, number>();

  for (const edge of edges) {
    if (!edge || edge.source === edge.target) continue;
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    subEdges.push(edge);
    const pairKey = makePairKey(edge.source, edge.target);
    if (!uniqueSubEdgePairs.has(pairKey)) {
      uniqueSubEdgePairs.add(pairKey);
      subDegreeMap.set(edge.source, (subDegreeMap.get(edge.source) || 0) + 1);
      subDegreeMap.set(edge.target, (subDegreeMap.get(edge.target) || 0) + 1);
    }
  }

  const vCount = subNodes.length;
  const maxPossibleEdges = (vCount * (vCount - 1)) / 2;
  const density =
    maxPossibleEdges > 0
      ? Math.min(1, Number((uniqueSubEdgePairs.size / maxPossibleEdges).toFixed(4)))
      : 0;

  // 核心枢纽节点（不含中心本身；按子图度数优先，其次按权重与标题排序）
  const hubCandidates = subNodes
    .filter((n) => n.id !== centerNode.id)
    .map((node) => ({
      node,
      degree: subDegreeMap.get(node.id) || 0,
    }))
    .filter((item) => item.degree > 0);

  hubCandidates.sort((a, b) => {
    if (b.degree !== a.degree) return b.degree - a.degree;
    const wDiff = (b.node.weight || 0) - (a.node.weight || 0);
    if (Math.abs(wDiff) > 1e-6) return wDiff;
    return a.node.id.localeCompare(b.node.id);
  });

  return {
    centerId: centerNode.id,
    centerNode,
    hops: normalizedHops,
    nodeIds,
    hop1NodeIds,
    hop2NodeIds,
    nodes: subNodes,
    edges: subEdges,
    density,
    hubNodes: hubCandidates.slice(0, 3),
  };
}

/**
 * 图拓扑下一跳智能推荐引擎：
 * - 有已掌握节点时：优先推荐位于知识图谱前沿边界（与已掌握节点直接连接度最高、存在课程后继衔接、
 *   评分高且尚未研读）的 Top N 节点；绝不重复推荐任何已掌握节点。
 * - 冷启动（0 已读/已掌握）时：自动推荐全图度中心性与质量评分最高的 Top N 奠基基石节点。
 */
export function recommendNextFrontierNodes(
  nodes: ReadonlyArray<ConstellationNode>,
  edges: ReadonlyArray<ConstellationEdge>,
  masteredIds: Iterable<string> | ReadonlySet<string>,
  limit = 3,
): FrontierRecommendation[] {
  const safeLimit = Math.max(0, Math.floor(limit));
  if (safeLimit === 0 || nodes.length === 0) return [];

  const masteredSet = masteredIds instanceof Set ? masteredIds : new Set<string>(masteredIds);
  const nodeMap = new Map<string, ConstellationNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  // 构建无向邻接表 + 边语义映射 + 课程有向后继边
  const adjPeers = new Map<string, Set<string>>();
  const adjEdgeWeight = new Map<string, number>();
  const curriculumNextTargets = new Set<string>();

  for (const edge of edges) {
    if (!edge || edge.source === edge.target) continue;
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;

    let sPeers = adjPeers.get(edge.source);
    if (!sPeers) {
      sPeers = new Set<string>();
      adjPeers.set(edge.source, sPeers);
    }
    let tPeers = adjPeers.get(edge.target);
    if (!tPeers) {
      tPeers = new Set<string>();
      adjPeers.set(edge.target, tPeers);
    }
    sPeers.add(edge.target);
    tPeers.add(edge.source);

    const pairKey = makePairKey(edge.source, edge.target);
    const boost = EDGE_WEIGHT_BOOST[edge.kind] ?? 1.0;
    const edgeScore = Math.max(0.5, edge.weight || 1) * boost;
    const prevScore = adjEdgeWeight.get(pairKey) || 0;
    if (edgeScore > prevScore) {
      adjEdgeWeight.set(pairKey, edgeScore);
    }

    if (edge.kind === 'curriculum_seq' && masteredSet.has(edge.source) && !masteredSet.has(edge.target)) {
      curriculumNextTargets.add(edge.target);
    }
  }

  // 有效已掌握内容节点（真实存在于当前图中）
  const activeMasteredIds = new Set<string>();
  for (const id of masteredSet) {
    const n = nodeMap.get(id);
    if (n && isContentNode(n)) {
      activeMasteredIds.add(id);
    }
  }

  // 候选池：仅未掌握的内容节点（严禁推荐已掌握节点）
  const candidates = nodes.filter((n) => isContentNode(n) && !masteredSet.has(n.id));
  if (candidates.length === 0) return [];

  const isColdStart = activeMasteredIds.size === 0;

  if (isColdStart) {
    const scored = candidates.map((node) => {
      const degree = adjPeers.get(node.id)?.size || 0;
      const reviewScore = typeof node.review_score === 'number' && Number.isFinite(node.review_score)
        ? node.review_score
        : 0;
      const weightScore = (Number.isFinite(node.weight) ? node.weight : 1) * 5;
      const foundationBonus =
        node.kind === 'curriculum' && (node.lesson_index === 1 || node.lesson_order === 1)
          ? 8
          : node.kind === 'article'
            ? 3
            : 0;
      const qualityBonus = reviewScore > 0 ? Math.max(0, reviewScore - 70) * 1.15 : 0;
      const score = Number((degree * 12 + qualityBonus + weightScore + foundationBonus).toFixed(2));

      const scoreTag = reviewScore > 0 ? ` · 评审 ${reviewScore} 分` : '';
      const reason =
        degree > 0
          ? `全图奠基基石 · 枢纽度 ${degree}${scoreTag}`
          : `领域高分入门起点${scoreTag || ` · ${node.domain}`}`;

      return {
        node,
        score,
        masteredConnectionCount: 0,
        degree,
        isColdStart: true,
        connectedMasteredTitles: [],
        reason,
      } satisfies FrontierRecommendation;
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.degree !== a.degree) return b.degree - a.degree;
      const rDiff = (b.node.review_score || 0) - (a.node.review_score || 0);
      if (rDiff !== 0) return rDiff;
      return a.node.id.localeCompare(b.node.id);
    });

    return scored.slice(0, safeLimit);
  }

  // 预计算与已掌握节点相连的标签/领域桥接节点（2-Hop 语义兜底）
  const masteredBridgeTags = new Set<string>();
  const masteredDomains = new Set<string>();
  for (const mId of activeMasteredIds) {
    const mNode = nodeMap.get(mId);
    if (mNode?.domain) masteredDomains.add(mNode.domain);
    const peers = adjPeers.get(mId);
    if (!peers) continue;
    for (const pId of peers) {
      const pNode = nodeMap.get(pId);
      if (pNode && pNode.kind === 'tag') {
        masteredBridgeTags.add(pId);
      }
    }
  }

  const scored = candidates.map((node) => {
    const peers = adjPeers.get(node.id) || new Set<string>();
    const degree = peers.size;
    const directMasteredNodes: ConstellationNode[] = [];
    let directEdgeAffinity = 0;
    let sharedTagBridgeCount = 0;

    for (const pId of peers) {
      if (activeMasteredIds.has(pId)) {
        const mNode = nodeMap.get(pId);
        if (mNode) directMasteredNodes.push(mNode);
        directEdgeAffinity += adjEdgeWeight.get(makePairKey(node.id, pId)) || 1;
      } else if (masteredBridgeTags.has(pId)) {
        sharedTagBridgeCount += 1;
      }
    }

    const masteredConnectionCount = directMasteredNodes.length;
    const isSeqNext = curriculumNextTargets.has(node.id);
    const reviewScore =
      typeof node.review_score === 'number' && Number.isFinite(node.review_score)
        ? node.review_score
        : 0;
    const qualityBonus = reviewScore > 0 ? Math.max(0, reviewScore - 70) * 0.95 : 0;
    const weightScore = (Number.isFinite(node.weight) ? node.weight : 1) * 3.5;
    const sameDomainBonus = masteredDomains.has(node.domain) ? 3 : 0;

    const score = Number(
      (
        masteredConnectionCount * 40 +
        directEdgeAffinity * 6 +
        (isSeqNext ? 24 : 0) +
        sharedTagBridgeCount * 10 +
        qualityBonus +
        degree * 3 +
        weightScore +
        sameDomainBonus
      ).toFixed(2),
    );

    const connectedMasteredTitles = directMasteredNodes.slice(0, 2).map((m) => m.title);
    let reason: string;
    if (masteredConnectionCount > 0) {
      const titlesHint = connectedMasteredTitles
        .map((t) => `《${t.length > 14 ? `${t.slice(0, 14)}…` : t}》`)
        .join('、');
      reason = isSeqNext
        ? `衔接 ${masteredConnectionCount} 篇已学（${titlesHint}）· 课程下一讲`
        : `直连 ${masteredConnectionCount} 篇已掌握节点（${titlesHint}）`;
    } else if (sharedTagBridgeCount > 0) {
      reason = `经 ${sharedTagBridgeCount} 个共同技术标签延伸 · 枢纽度 ${degree}`;
    } else {
      reason = `${node.domain} 高价值进阶节点 · 枢纽度 ${degree}`;
    }

    return {
      node,
      score,
      masteredConnectionCount,
      degree,
      isColdStart: false,
      connectedMasteredTitles,
      reason,
    } satisfies FrontierRecommendation;
  });

  scored.sort((a, b) => {
    // 严格保证直接边界前沿（masteredConnectionCount > 0）排在无直连节点之前
    const aDirect = a.masteredConnectionCount > 0 ? 1 : 0;
    const bDirect = b.masteredConnectionCount > 0 ? 1 : 0;
    if (bDirect !== aDirect) return bDirect - aDirect;
    if (b.score !== a.score) return b.score - a.score;
    if (b.masteredConnectionCount !== a.masteredConnectionCount) {
      return b.masteredConnectionCount - a.masteredConnectionCount;
    }
    const rDiff = (b.node.review_score || 0) - (a.node.review_score || 0);
    if (rDiff !== 0) return rDiff;
    if (b.degree !== a.degree) return b.degree - a.degree;
    return a.node.id.localeCompare(b.node.id);
  });

  return scored.slice(0, safeLimit);
}

/**
 * 将当前聚焦的邻域子图与下一跳智能推荐导出为结构化《专题邻域研读清单 (.md)》。
 */
export function buildSubgraphReadingPlanMarkdown(
  centerNode: ConstellationNode | null | undefined,
  egoNodes: ReadonlyArray<ConstellationNode>,
  recommendations: ReadonlyArray<FrontierRecommendation>,
  options?: {
    hops?: EgoHops | 'all';
    density?: number;
    siteOrigin?: string;
    exportedAt?: string;
  },
): string {
  const origin = (options?.siteOrigin || 'https://blog.qianxi7988.me').replace(/\/+$/, '');
  const exportedDate = (options?.exportedAt || new Date().toISOString()).slice(0, 10);
  const toFullUrl = (url?: string) => {
    if (!url) return `${origin}/constellation`;
    if (/^https?:\/\//i.test(url)) return url;
    return `${origin}${url.startsWith('/') ? url : `/${url}`}`;
  };

  const scopeLabel =
    options?.hops === 1
      ? '1-Hop 核心邻域'
      : options?.hops === 2
        ? '2-Hop 扩展星团'
        : '知识星图专题子图';

  const contentEgoNodes = egoNodes.filter(
    (n) => isContentNode(n) && (!centerNode || n.id !== centerNode.id),
  );

  const lines: string[] = [
    `# 专题邻域研读清单：${centerNode ? centerNode.title : '全站神经知识星图'}`,
    '',
    `> 导出日期：${exportedDate} · 聚焦范围：${scopeLabel} · 子图节点：${egoNodes.length} 个` +
      (typeof options?.density === 'number'
        ? ` · 子图密度：${Math.round(options.density * 100)}%`
        : ''),
    '',
  ];

  if (centerNode) {
    lines.push(
      '## 1. 核心焦点节点',
      '',
      `- **主题**：[${centerNode.title}](${toFullUrl(centerNode.url)})`,
      `- **类型 / 领域**：${getKindDisplayName(centerNode.kind)} · ${centerNode.domain}`,
    );
    if (centerNode.review_score) {
      lines.push(`- **质量评审**：${centerNode.review_score} 分`);
    }
    if (centerNode.summary) {
      lines.push(`- **核心导览**：${centerNode.summary}`);
    }
    lines.push('');
  }

  lines.push('## 2. 推荐下一跳解锁顺序（Frontier Top）', '');
  if (recommendations.length === 0) {
    lines.push('- 暂无待解锁前沿节点，恭喜你已覆盖当前图谱核心知识！', '');
  } else {
    recommendations.forEach((rec, idx) => {
      const scoreText = rec.node.review_score ? ` · 评审 ${rec.node.review_score} 分` : '';
      lines.push(
        `${idx + 1}. - [ ] **[${rec.node.title}](${toFullUrl(rec.node.url)})**（${getKindDisplayName(rec.node.kind)} · ${rec.node.domain}${scoreText}）`,
        `   - 推荐依据：${rec.reason}`,
      );
    });
    lines.push('');
  }

  lines.push('## 3. 邻域专题精读清单', '');
  if (contentEgoNodes.length === 0) {
    lines.push('- 当前邻域暂无其他扩展文献节点，可切换至 `2-Hop 扩展星团` 或全图探索。', '');
  } else {
    const sorted = [...contentEgoNodes].sort((a, b) => {
      const scoreDiff = (b.review_score || 0) - (a.review_score || 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.weight || 0) - (a.weight || 0);
    });
    for (const node of sorted) {
      const metaParts = [getKindDisplayName(node.kind), node.domain];
      if (node.review_score) metaParts.push(`${node.review_score}分`);
      if (node.series_title && (node.lesson_index || node.lesson_order)) {
        metaParts.push(`${node.series_title} 第 ${node.lesson_index || node.lesson_order} 讲`);
      }
      lines.push(`- [ ] [${node.title}](${toFullUrl(node.url)}) — *${metaParts.join(' · ')}*`);
    }
    lines.push('');
  }

  lines.push(
    '---',
    `*由 [DevLog 神经知识星图 3.0](${origin}/constellation) 自动生成*`,
    '',
  );

  return lines.join('\n');
}

export function buildSubgraphPlanFilename(
  centerNode: ConstellationNode | null | undefined,
  mode: EgoFocusMode = 'all',
  dateLabel?: string,
): string {
  const dateStr = (dateLabel || new Date().toISOString()).slice(0, 10);
  const slug = (centerNode?.title || 'constellation')
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `devlog-ego-plan-${mode}-${slug || 'graph'}-${dateStr}.md`;
}
