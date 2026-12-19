import type { MarkdownHeadingItem } from './headings';

export interface MindMapNode {
  id: string;
  headingId: string | null;
  text: string;
  level: number;
  depth: number;
  branchIndex: number;
  children: MindMapNode[];
}

export interface MindMapLayoutNode {
  id: string;
  headingId: string | null;
  text: string;
  displayText: string;
  level: number;
  depth: number;
  branchIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  collapsed: boolean;
  childCount: number;
  descendantCount: number;
  hasChildren: boolean;
}

export interface MindMapLayoutEdge {
  id: string;
  fromId: string;
  toId: string;
  branchIndex: number;
  path: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MindMapLayout {
  nodes: MindMapLayoutNode[];
  edges: MindMapLayoutEdge[];
  width: number;
  height: number;
  totalNodeCount: number;
  visibleNodeCount: number;
  maxDepth: number;
}

export interface MindMapLayoutOptions {
  collapsedIds?: ReadonlySet<string>;
}

export interface MindMapStudioBridge {
  url: string;
  tooLong: boolean;
  encodedLength: number;
}

export const MINDMAP_ZOOM_PRESETS = [0.75, 1, 1.25, 1.5] as const;
export type MindMapZoomLevel = (typeof MINDMAP_ZOOM_PRESETS)[number];
export const DEFAULT_MINDMAP_ZOOM: MindMapZoomLevel = 1;
export const MAX_MINDMAP_STUDIO_URL_LENGTH = 6000;

const ROOT_NODE_ID = 'mindmap-root';
const PADDING_X = 36;
const PADDING_Y = 32;
const LEVEL_GAP = 64;
const NODE_V_GAP = 14;
const BRANCH_V_GAP = 10;

const roundCoord = (n: number): number => Math.round(n * 10) / 10;

const normalizeSingleLine = (raw: string): string =>
  String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isWideChar = (code: number): boolean =>
  (code >= 0x1100 && code <= 0x115f) ||
  (code >= 0x2e80 && code <= 0x9fff) ||
  (code >= 0xac00 && code <= 0xd7a3) ||
  (code >= 0xf900 && code <= 0xfaff) ||
  (code >= 0xfe10 && code <= 0xfe6f) ||
  (code >= 0xff00 && code <= 0xff60) ||
  code >= 0x1f300;

/** 按中英文字符视觉宽度截断卡片文本，避免 SVG 节点溢出或互相重叠 */
const truncateVisualText = (text: string, maxUnits: number): { display: string; visualUnits: number } => {
  let units = 0;
  let out = '';
  for (const ch of text) {
    const w = isWideChar(ch.codePointAt(0) ?? 0) ? 1.8 : 1;
    if (units + w > maxUnits) {
      return { display: `${out.trimEnd()}…`, visualUnits: units + 1.2 };
    }
    out += ch;
    units += w;
  }
  return { display: out, visualUnits: Math.max(4, units) };
};

const measureNodeBox = (
  text: string,
  depth: number,
  hasChildren: boolean,
): { displayText: string; width: number; height: number } => {
  const maxUnits = depth === 0 ? 32 : depth === 1 ? 26 : 24;
  const { display, visualUnits } = truncateVisualText(text, maxUnits);
  const charPx = depth === 0 ? 7.9 : depth === 1 ? 7.4 : 7.0;
  const padX = depth === 0 ? 30 : depth === 1 ? 24 : 20;
  const badgeExtra = hasChildren && depth > 0 ? 22 : 0;
  const minW = depth === 0 ? 136 : depth === 1 ? 112 : 96;
  const maxW = depth === 0 ? 284 : depth === 1 ? 256 : 238;
  const height = depth === 0 ? 44 : depth === 1 ? 36 : 32;
  const rawW = visualUnits * charPx + padX + badgeExtra;
  return {
    displayText: display,
    width: roundCoord(Math.max(minW, Math.min(maxW, rawW))),
    height,
  };
};

/**
 * 将扁平的 H1–H6 标题序列稳健构建为层级脑图树。
 * 使用单调栈归并任意跳级标题（如 H2 -> H4、H4 -> H2），保证零空指针、无孤立节点。
 */
export function buildMindMapTree(title: string, headings: readonly MarkdownHeadingItem[]): MindMapNode {
  const rootText = normalizeSingleLine(title) || '文章脉络';
  const root: MindMapNode = {
    id: ROOT_NODE_ID,
    headingId: null,
    text: rootText,
    level: 0,
    depth: 0,
    branchIndex: -1,
    children: [],
  };

  if (!Array.isArray(headings) || headings.length === 0) {
    return root;
  }

  const stack: MindMapNode[] = [root];
  const usedIds = new Set<string>([ROOT_NODE_ID]);

  for (let i = 0; i < headings.length; i += 1) {
    const item = headings[i];
    if (!item) continue;
    const text = normalizeSingleLine(item.text);
    if (!text) continue;

    const rawLevel = Number(item.level);
    const level = Number.isFinite(rawLevel) ? Math.max(1, Math.min(6, Math.floor(rawLevel))) : 2;

    while (stack.length > 1 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    const headingId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null;
    const baseNodeId = headingId || `node-${i + 1}`;
    let nodeId = baseNodeId;
    let suffix = 2;
    while (usedIds.has(nodeId)) {
      nodeId = `${baseNodeId}__${suffix}`;
      suffix += 1;
    }
    usedIds.add(nodeId);

    const branchIndex = parent === root ? root.children.length : parent.branchIndex;
    const node: MindMapNode = {
      id: nodeId,
      headingId,
      text,
      level,
      depth: parent.depth + 1,
      branchIndex,
      children: [],
    };

    parent.children.push(node);
    stack.push(node);
  }

  return root;
}

/** 统计整棵脑图树的节点总数（含根节点） */
export function countMindMapNodes(tree: MindMapNode): number {
  let count = 1;
  for (const child of tree.children) {
    count += countMindMapNodes(child);
  }
  return count;
}

/** 收集所有可折叠的非根分支节点 ID（供「收起分支 / 展开全部」使用） */
export function collectCollapsibleIds(tree: MindMapNode, minDepth = 1): string[] {
  const ids: string[] = [];
  const walk = (node: MindMapNode) => {
    if (node.depth >= minDepth && node.children.length > 0) {
      ids.push(node.id);
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(tree);
  return ids;
}

/**
 * 纯前端水平树状 SVG 布局引擎：
 * - 自动计算卡片尺寸、子树垂直包络与居中对齐；
 * - 支持任意分支折叠/展开；
 * - 为每条父子连线生成平滑三次贝塞尔曲线（M x1 y1 C ... x2 y2）。
 */
export function computeMindMapLayout(
  tree: MindMapNode,
  options: MindMapLayoutOptions = {},
): MindMapLayout {
  const collapsedIds = options.collapsedIds ?? new Set<string>();
  const descendantMap = new Map<string, number>();
  const boxMap = new Map<string, { displayText: string; width: number; height: number }>();
  const spanMap = new Map<string, number>();

  const measurePass = (node: MindMapNode): { descendants: number; span: number } => {
    const hasChildren = node.children.length > 0;
    const box = measureNodeBox(node.text, node.depth, hasChildren);
    boxMap.set(node.id, box);

    let descendants = 0;
    const isCollapsed = hasChildren && collapsedIds.has(node.id);
    let childrenSpan = 0;

    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i];
      const childStats = measurePass(child);
      descendants += 1 + childStats.descendants;
      if (!isCollapsed) {
        if (i > 0) {
          childrenSpan += node.depth === 0 ? NODE_V_GAP + BRANCH_V_GAP : NODE_V_GAP;
        }
        childrenSpan += childStats.span;
      }
    }

    descendantMap.set(node.id, descendants);
    const span = Math.max(box.height, childrenSpan);
    spanMap.set(node.id, span);
    return { descendants, span };
  };

  measurePass(tree);

  const nodes: MindMapLayoutNode[] = [];
  const edges: MindMapLayoutEdge[] = [];
  let maxRight = PADDING_X;
  let maxBottom = PADDING_Y;
  let maxDepth = 0;

  const placePass = (node: MindMapNode, x: number, topY: number): MindMapLayoutNode => {
    const box = boxMap.get(node.id)!;
    const span = spanMap.get(node.id) ?? box.height;
    const hasChildren = node.children.length > 0;
    const isCollapsed = hasChildren && collapsedIds.has(node.id);
    const visibleChildren = isCollapsed ? [] : node.children;

    let cy = topY + span / 2;

    if (visibleChildren.length > 0) {
      let totalChildrenSpan = 0;
      for (let i = 0; i < visibleChildren.length; i += 1) {
        if (i > 0) {
          totalChildrenSpan += node.depth === 0 ? NODE_V_GAP + BRANCH_V_GAP : NODE_V_GAP;
        }
        totalChildrenSpan += spanMap.get(visibleChildren[i].id) ?? 32;
      }

      let cursorY = topY + (span - totalChildrenSpan) / 2;
      const childX = roundCoord(x + box.width + LEVEL_GAP);
      const placedChildren: MindMapLayoutNode[] = [];

      for (let i = 0; i < visibleChildren.length; i += 1) {
        const child = visibleChildren[i];
        const childSpan = spanMap.get(child.id) ?? 32;
        const placedChild = placePass(child, childX, cursorY);
        placedChildren.push(placedChild);
        cursorY += childSpan + (node.depth === 0 ? NODE_V_GAP + BRANCH_V_GAP : NODE_V_GAP);
      }

      const firstChild = placedChildren[0];
      const lastChild = placedChildren[placedChildren.length - 1];
      cy = (firstChild.cy + lastChild.cy) / 2;

      const parentAnchorX = roundCoord(x + box.width);
      const parentAnchorY = roundCoord(cy);

      for (const childNode of placedChildren) {
        const x1 = parentAnchorX;
        const y1 = parentAnchorY;
        const x2 = roundCoord(childNode.x);
        const y2 = roundCoord(childNode.cy);
        const ctrlOffset = roundCoord(Math.max(20, (x2 - x1) * 0.52));
        edges.push({
          id: `${node.id}->${childNode.id}`,
          fromId: node.id,
          toId: childNode.id,
          branchIndex: childNode.branchIndex,
          x1,
          y1,
          x2,
          y2,
          path: `M ${x1} ${y1} C ${roundCoord(x1 + ctrlOffset)} ${y1}, ${roundCoord(x2 - ctrlOffset)} ${y2}, ${x2} ${y2}`,
        });
      }
    }

    const y = roundCoord(cy - box.height / 2);
    const layoutNode: MindMapLayoutNode = {
      id: node.id,
      headingId: node.headingId,
      text: node.text,
      displayText: box.displayText,
      level: node.level,
      depth: node.depth,
      branchIndex: node.branchIndex,
      x: roundCoord(x),
      y,
      width: box.width,
      height: box.height,
      cx: roundCoord(x + box.width / 2),
      cy: roundCoord(cy),
      collapsed: isCollapsed,
      childCount: node.children.length,
      descendantCount: descendantMap.get(node.id) ?? 0,
      hasChildren,
    };

    nodes.push(layoutNode);
    maxRight = Math.max(maxRight, layoutNode.x + layoutNode.width);
    maxBottom = Math.max(maxBottom, layoutNode.y + layoutNode.height);
    maxDepth = Math.max(maxDepth, layoutNode.depth);
    return layoutNode;
  };

  placePass(tree, PADDING_X, PADDING_Y);

  // 确保所有节点 y >= PADDING_Y（稳健保底）
  const totalNodeCount = 1 + (descendantMap.get(tree.id) ?? 0);

  return {
    nodes,
    edges,
    width: Math.max(360, Math.ceil(maxRight + PADDING_X)),
    height: Math.max(160, Math.ceil(maxBottom + PADDING_Y)),
    totalNodeCount,
    visibleNodeCount: nodes.length,
    maxDepth,
  };
}

/** 清理并安全包裹 Mermaid mindmap 节点标签（兼容 Mermaid 10.9.5 NSTR 双引号语法） */
const sanitizeMermaidMindmapLabel = (raw: string): string => {
  const cleaned = normalizeSingleLine(raw)
    .replace(/"/g, "'")
    .replace(/`/g, "'");
  return cleaned || '未命名节点';
};

/**
 * 格式 1：编译为标准 Mermaid `mindmap` 语法。
 * 所有节点标签统一使用双引号安全包裹，避免括号 `()`、方括号 `[]`、花括号 `{}` 或引号破坏解析。
 */
export function compileMermaidMindmap(tree: MindMapNode): string {
  const lines: string[] = ['mindmap'];
  const rootLabel = sanitizeMermaidMindmapLabel(tree.text);
  lines.push(`  root(("${rootLabel}"))`);

  let seq = 0;
  const walk = (node: MindMapNode, indentLevel: number) => {
    const indent = '  '.repeat(indentLevel);
    for (const child of node.children) {
      seq += 1;
      const label = sanitizeMermaidMindmapLabel(child.text);
      if (child.depth === 1) {
        lines.push(`${indent}n${seq}("${label}")`);
      } else {
        lines.push(`${indent}n${seq}["${label}"]`);
      }
      if (child.children.length > 0) {
        walk(child, indentLevel + 1);
      }
    }
  };

  walk(tree, 2);
  return lines.join('\n');
}

/** UTF-8 安全的 URL-Safe Base64 编码（`u:` 前缀，与 `/studio` `decodeStudioSource` 100% 互通） */
export function encodeMindMapForStudio(src: string): string {
  const bytes = new TextEncoder().encode(src);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  const urlSafe = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `u:${urlSafe}`;
}

/** 构造「在 /studio 打开脑图」直达链接（`/studio?mode=mermaid&src=u:...`） */
export function buildMindMapStudioBridge(
  mermaidSource: string,
  maxUrlLength: number = MAX_MINDMAP_STUDIO_URL_LENGTH,
): MindMapStudioBridge {
  const trimmed = (mermaidSource || '').trim();
  if (!trimmed) {
    return {
      url: '/studio?mode=mermaid',
      tooLong: false,
      encodedLength: 0,
    };
  }

  const params = new URLSearchParams();
  params.set('mode', 'mermaid');
  params.set('src', encodeMindMapForStudio(trimmed));
  const fullUrl = `/studio?${params.toString()}`;

  if (fullUrl.length > maxUrlLength) {
    return {
      url: '/studio?mode=mermaid',
      tooLong: true,
      encodedLength: fullUrl.length,
    };
  }

  return {
    url: fullUrl,
    tooLong: false,
    encodedLength: fullUrl.length,
  };
}

/** 校验并清洗外部链接，仅允许 http(s) 协议，阻断 javascript:/data: 等注入 */
const sanitizeHttpUrl = (rawUrl?: string): string => {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
};

const stripUrlHash = (safeUrl: string): string => safeUrl.replace(/#.*$/, '');

/**
 * 格式 2：编译为兼容 Markmap / Obsidian Mind Map / XMind Markdown 导入的层级 `# / ## / -` 大纲文档。
 */
export function compileMarkmapMarkdown(tree: MindMapNode, url?: string): string {
  const safeUrl = sanitizeHttpUrl(url);
  const lines: string[] = [`# ${normalizeSingleLine(tree.text) || '文章脉络'}`];

  if (safeUrl) {
    lines.push('');
    lines.push(`> 原文链接：${safeUrl}`);
  }

  const walk = (node: MindMapNode) => {
    for (const child of node.children) {
      const text = normalizeSingleLine(child.text) || '未命名节点';
      if (child.depth === 1) {
        lines.push('');
        lines.push(`## ${text}`);
      } else {
        const indent = '  '.repeat(Math.max(0, child.depth - 2));
        lines.push(`${indent}- ${text}`);
      }
      if (child.children.length > 0) {
        walk(child);
      }
    }
  };

  walk(tree);
  return `${lines.join('\n')}\n`;
}

/** 严格 XML 1.0 字符清洗与实体转义，防止任意属性逃逸或 XML 注入 */
export function escapeXml(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 格式 3：编译为兼容 XMind / MindNode / OmniOutliner 的标准 OPML 2.0（`.opml`）思维导图文档。
 */
export function compileMindMapOpml(tree: MindMapNode, url?: string): string {
  const safeUrl = sanitizeHttpUrl(url);
  const baseUrl = safeUrl ? stripUrlHash(safeUrl) : '';
  const rootTitle = normalizeSingleLine(tree.text) || '文章脉络';
  const createdUtc = new Date().toUTCString();

  const renderOutline = (node: MindMapNode, indentLevel: number): string[] => {
    const indent = '  '.repeat(indentLevel);
    const label = normalizeSingleLine(node.text) || '未命名节点';
    const attrs: string[] = [`text="${escapeXml(label)}"`];

    if (baseUrl) {
      const targetUrl = node.headingId
        ? `${baseUrl}#${encodeURIComponent(node.headingId)}`
        : baseUrl;
      attrs.push(`url="${escapeXml(targetUrl)}"`);
    }

    if (node.children.length === 0) {
      return [`${indent}<outline ${attrs.join(' ')} />`];
    }

    const out: string[] = [`${indent}<outline ${attrs.join(' ')}>`];
    for (const child of node.children) {
      out.push(...renderOutline(child, indentLevel + 1));
    }
    out.push(`${indent}</outline>`);
    return out;
  };

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(rootTitle)}</title>`,
    `    <dateCreated>${escapeXml(createdUtc)}</dateCreated>`,
    '    <docs>http://opml.org/spec2.opml</docs>',
    '  </head>',
    '  <body>',
    ...renderOutline(tree, 2),
    '  </body>',
    '</opml>',
  ];

  return `${lines.join('\n')}\n`;
}

/** 将缩放倍率钳制在 [0.75, 1.5] 范围内 */
export function clampMindMapZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_MINDMAP_ZOOM;
  return Math.round(Math.max(0.75, Math.min(1.5, zoom)) * 100) / 100;
}

/** 按预设缩放档位（75% / 100% / 125% / 150%）步进 */
export function stepMindMapZoom(current: number, direction: 'in' | 'out'): MindMapZoomLevel {
  if (direction === 'in') {
    for (const preset of MINDMAP_ZOOM_PRESETS) {
      if (preset > current + 0.001) return preset;
    }
    return MINDMAP_ZOOM_PRESETS[MINDMAP_ZOOM_PRESETS.length - 1];
  }
  for (let i = MINDMAP_ZOOM_PRESETS.length - 1; i >= 0; i -= 1) {
    if (MINDMAP_ZOOM_PRESETS[i] < current - 0.001) return MINDMAP_ZOOM_PRESETS[i];
  }
  return MINDMAP_ZOOM_PRESETS[0];
}

/** 生成跨平台安全下载文件名 */
export function sanitizeMindMapFilename(title: string, ext: 'opml' | 'md'): string {
  const cleaned = normalizeSingleLine(title)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${cleaned || 'article-outline'}-mindmap.${ext}`;
}
