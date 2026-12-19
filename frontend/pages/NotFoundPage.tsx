import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calculator,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  Home,
  Library,
  Loader2,
  MessageSquare,
  Network,
  Search,
  Shuffle,
  Sparkles,
  Terminal,
  WifiOff,
  X,
} from 'lucide-react';
import api from '../api/config';
import { getRandomPick } from '../api/stats';
import { useToast } from '../components/Toast';

export type SuggestionConfidence = 'exact-alias' | 'singular-plural' | 'fuzzy';

export interface RouteSuggestion {
  path: string;
  label: string;
  reason: string;
  confidence: SuggestionConfidence;
  isStatic?: boolean;
  score?: number;
}

export interface RescueSearchItem {
  id: string;
  docType: 'article' | 'hotspot' | 'prompt' | 'forum';
  title: string;
  url: string;
  snippet: string;
  category?: string;
  score?: number;
}

interface CanonicalRoute {
  prefix: string;
  label: string;
  preserveSuffix?: boolean;
  isStatic?: boolean;
}

const CANONICAL_ROUTES: CanonicalRoute[] = [
  { prefix: '/articles', label: '原创文章', preserveSuffix: true },
  { prefix: '/hotspots', label: 'AI 热点', preserveSuffix: true },
  { prefix: '/prompts', label: '提示词工作台', preserveSuffix: true },
  { prefix: '/papers', label: '论文库' },
  { prefix: '/calculators', label: '系统计算器' },
  { prefix: '/collections', label: '专题合集与书单' },
  { prefix: '/constellation', label: '知识星图' },
  { prefix: '/lab', label: '代码实验室' },
  { prefix: '/roadmaps', label: '研究路线图' },
  { prefix: '/benchmarks', label: '基准竞技场' },
  { prefix: '/digest', label: '定制订阅与 RSS' },
  { prefix: '/glossary', label: '术语百科' },
  { prefix: '/archives', label: '全站归档' },
  { prefix: '/observatory', label: '观测台' },
  { prefix: '/compare', label: '技术对比' },
  { prefix: '/deck', label: '记忆卡片' },
  { prefix: '/radar', label: '技术雷达' },
  { prefix: '/deconstruct', label: '论文拆解台' },
  { prefix: '/studio', label: '图表公式工坊' },
  { prefix: '/workspace', label: '研究工作区' },
  { prefix: '/inspector', label: '模型检视器' },
  { prefix: '/briefings', label: '每周简报' },
  { prefix: '/about', label: '关于平台' },
  { prefix: '/forum', label: '技术论坛' },
  { prefix: '/aihot', label: 'AIHot 情报站', preserveSuffix: true },
  { prefix: '/ai-daily', label: 'AI 日报' },
  { prefix: '/ai-weekly', label: 'AI 周报' },
  { prefix: '/leaderboard', label: '模型排行榜' },
  { prefix: '/ai-resets', label: '额度重置日历' },
  { prefix: '/user', label: '用户中心', preserveSuffix: true },
  { prefix: '/write', label: '创作中心' },
  { prefix: '/login', label: '登录' },
  { prefix: '/register', label: '注册' },
  { prefix: '/llms.txt', label: 'LLMs 索引', isStatic: true },
];

const ROUTE_BY_SEGMENT = new Map<string, CanonicalRoute>(
  CANONICAL_ROUTES.map((route) => [route.prefix.slice(1), route]),
);

interface AliasRule {
  target: string;
  label: string;
  confidence: 'exact-alias' | 'singular-plural';
  reason: string;
  preserveSuffix?: boolean;
  isStatic?: boolean;
}

const MULTI_SEGMENT_ALIASES: Record<string, AliasRule> = {
  'forum/thread': {
    target: '/forum/threads',
    label: '论坛帖子',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
    preserveSuffix: true,
  },
  'ai/daily': {
    target: '/ai-daily',
    label: 'AI 日报',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  'ai/weekly': {
    target: '/ai-weekly',
    label: 'AI 周报',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  'ai/resets': {
    target: '/ai-resets',
    label: '额度重置日历',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
};

const SEGMENT_ALIASES: Record<string, AliasRule> = {
  // 单复数纠偏
  hotspot: {
    target: '/hotspots',
    label: 'AI 热点',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
    preserveSuffix: true,
  },
  prompt: {
    target: '/prompts',
    label: '提示词工作台',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
    preserveSuffix: true,
  },
  paper: {
    target: '/papers',
    label: '论文库',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  roadmap: {
    target: '/roadmaps',
    label: '研究路线图',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  benchmark: {
    target: '/benchmarks',
    label: '基准竞技场',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  archive: {
    target: '/archives',
    label: '全站归档',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  collection: {
    target: '/collections',
    label: '专题合集与书单',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  calculator: {
    target: '/calculators',
    label: '系统计算器',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  briefing: {
    target: '/briefings',
    label: '每周简报',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  forums: {
    target: '/forum',
    label: '技术论坛',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  users: {
    target: '/user',
    label: '用户中心',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
    preserveSuffix: true,
  },
  posts: {
    target: '/articles',
    label: '原创文章',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    preserveSuffix: true,
  },
  post: {
    target: '/articles',
    label: '原创文章',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    preserveSuffix: true,
  },
  blog: {
    target: '/articles',
    label: '原创文章',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    preserveSuffix: true,
  },
  // 核心板块别名
  calc: {
    target: '/calculators',
    label: '系统计算器',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  calcs: {
    target: '/calculators',
    label: '系统计算器',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  book: {
    target: '/collections',
    label: '专题合集与书单',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  books: {
    target: '/collections',
    label: '专题合集与书单',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  series: {
    target: '/collections',
    label: '专题合集与书单',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  graph: {
    target: '/constellation',
    label: '知识星图',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  kg: {
    target: '/constellation',
    label: '知识星图',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  sandbox: {
    target: '/lab',
    label: '代码实验室',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  playground: {
    target: '/lab',
    label: '代码实验室',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  codelab: {
    target: '/lab',
    label: '代码实验室',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  rss: {
    target: '/digest',
    label: '定制订阅与 RSS',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  feed: {
    target: '/digest',
    label: '定制订阅与 RSS',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  subscribe: {
    target: '/digest',
    label: '定制订阅与 RSS',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  wiki: {
    target: '/glossary',
    label: '术语百科',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  dict: {
    target: '/glossary',
    label: '术语百科',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  terms: {
    target: '/glossary',
    label: '术语百科',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  bench: {
    target: '/benchmarks',
    label: '基准竞技场',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  arena: {
    target: '/benchmarks',
    label: '基准竞技场',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  arxiv: {
    target: '/papers',
    label: '论文库',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  daily: {
    target: '/ai-daily',
    label: 'AI 日报',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  weekly: {
    target: '/ai-weekly',
    label: 'AI 周报',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  resets: {
    target: '/ai-resets',
    label: '额度重置日历',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  'ai-hot': {
    target: '/aihot',
    label: 'AIHot 情报站',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    preserveSuffix: true,
  },
  rank: {
    target: '/leaderboard',
    label: '模型排行榜',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  ranking: {
    target: '/leaderboard',
    label: '模型排行榜',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  community: {
    target: '/forum',
    label: '技术论坛',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  author: {
    target: '/user',
    label: '作者主页',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    preserveSuffix: true,
  },
  profile: {
    target: '/user',
    label: '用户中心',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    preserveSuffix: true,
  },
  cards: {
    target: '/deck',
    label: '记忆卡片',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  flashcards: {
    target: '/deck',
    label: '记忆卡片',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  srs: {
    target: '/deck',
    label: '记忆卡片',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  vs: {
    target: '/compare',
    label: '技术对比',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  diagram: {
    target: '/studio',
    label: '图表公式工坊',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  formula: {
    target: '/studio',
    label: '图表公式工坊',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  model: {
    target: '/inspector',
    label: '模型检视器',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  models: {
    target: '/inspector',
    label: '模型检视器',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  notes: {
    target: '/workspace',
    label: '研究工作区',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  home: {
    target: '/',
    label: '首页',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  index: {
    target: '/',
    label: '首页',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  signin: {
    target: '/login',
    label: '登录',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  signup: {
    target: '/register',
    label: '注册',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  // Wave 19 极客拼写与快捷入口别名
  radra: {
    target: '/radar',
    label: '技术雷达',
    confidence: 'exact-alias',
    reason: '拼写纠错别名',
  },
  'tech-radar': {
    target: '/radar',
    label: '技术雷达',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  techradar: {
    target: '/radar',
    label: '技术雷达',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  promtp: {
    target: '/prompts',
    label: '提示词工作台',
    confidence: 'exact-alias',
    reason: '拼写纠错别名',
    preserveSuffix: true,
  },
  exam: {
    target: '/deck?mode=exam',
    label: '模拟考场 · 记忆卡片',
    confidence: 'exact-alias',
    reason: '快捷模式直达',
  },
  cert: {
    target: '/deck?mode=exam',
    label: '模拟考场 · 记忆卡片',
    confidence: 'exact-alias',
    reason: '快捷模式直达',
  },
  quiz: {
    target: '/deck?mode=exam',
    label: '模拟考场 · 记忆卡片',
    confidence: 'exact-alias',
    reason: '快捷模式直达',
  },
  monograph: {
    target: '/collections',
    label: '专题合集与书单',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  monographs: {
    target: '/collections',
    label: '专题合集与书单',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  stars: {
    target: '/constellation',
    label: '知识星图',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  star: {
    target: '/constellation',
    label: '知识星图',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  'llm.txt': {
    target: '/llms.txt',
    label: 'LLMs 索引',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    isStatic: true,
  },
  llms: {
    target: '/llms.txt',
    label: 'LLMs 索引',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    isStatic: true,
  },
  llmstxt: {
    target: '/llms.txt',
    label: 'LLMs 索引',
    confidence: 'exact-alias',
    reason: '常见别名映射',
    isStatic: true,
  },
  article: {
    target: '/articles',
    label: '原创文章',
    confidence: 'singular-plural',
    reason: '单复数路径纠偏',
  },
  dissect: {
    target: '/deconstruct',
    label: '论文拆解台',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  metrics: {
    target: '/observatory',
    label: '观测台',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  stats: {
    target: '/observatory',
    label: '观测台',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  vitals: {
    target: '/observatory',
    label: '观测台',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  tokenizer: {
    target: '/inspector',
    label: '模型检视器',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  newsletter: {
    target: '/briefings',
    label: '每周简报',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
  bio: {
    target: '/about',
    label: '关于平台',
    confidence: 'exact-alias',
    reason: '常见别名映射',
  },
};

function sanitizeSuffix(segments: string[]): string {
  if (segments.length === 0) return '';
  const cleaned: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return '';
    if (!/^[a-zA-Z0-9._\u4e00-\u9fa5-]+$/.test(seg)) return '';
    cleaned.push(seg);
  }
  return `/${cleaned.join('/')}`;
}

function buildTargetPath(base: string, restSegments: string[], preserveSuffix?: boolean): string {
  if (!preserveSuffix || restSegments.length === 0) return base;
  const suffix = sanitizeSuffix(restSegments);
  if (!suffix) return base;
  return `${base}${suffix}`;
}

/**
 * 最优字符串对齐（Damerau-Levenshtein）编辑距离：
 * 相邻字符换位（如 radra <-> radar、promtp <-> prompt）记为 1 次编辑。
 */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function similarityScore(a: string, b: string, dist: number): number {
  const maxLen = Math.max(a.length, b.length, 1);
  return Math.max(0, 1 - dist / maxLen);
}

function normalizePathname(raw: string): string[] {
  const stripped = (raw || '').split(/[?#]/)[0];
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    decoded = stripped;
  }
  return decoded
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg.length > 0);
}

function isStaticTarget(path: string, flag?: boolean): boolean {
  return Boolean(flag || /\.txt$/i.test(path));
}

function sanitizeInternalUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
}

function pushUniqueSuggestion(
  results: RouteSuggestion[],
  seenPaths: Set<string>,
  normalizedInput: string,
  item: RouteSuggestion,
): void {
  if (!item.path || item.path === normalizedInput || seenPaths.has(item.path)) return;
  seenPaths.add(item.path);
  results.push(item);
}

/**
 * 计算 Top-N（默认 3）最可能的目标路由建议。
 * 优先级：多段别名 → 首段别名/单复数 → 有效前缀收敛 → 通用单复数 → Damerau-Levenshtein 模糊匹配。
 */
export function suggestTopRoutes(pathname: string, limit = 3): RouteSuggestion[] {
  if (limit <= 0) return [];
  const segments = normalizePathname(pathname);
  if (segments.length === 0) return [];

  const first = segments[0].toLowerCase();
  const rest = segments.slice(1);
  const normalizedInput = `/${segments.join('/')}`;
  const results: RouteSuggestion[] = [];
  const seenPaths = new Set<string>();

  // 1. 多段常见别名（如 /forum/thread/42 -> /forum/threads/42）
  if (segments.length >= 2) {
    const pairKey = `${first}/${segments[1].toLowerCase()}`;
    const multiRule = MULTI_SEGMENT_ALIASES[pairKey];
    if (multiRule) {
      const path = buildTargetPath(multiRule.target, segments.slice(2), multiRule.preserveSuffix);
      pushUniqueSuggestion(results, seenPaths, normalizedInput, {
        path,
        label: multiRule.label,
        reason: multiRule.reason,
        confidence: multiRule.confidence,
        isStatic: isStaticTarget(path, multiRule.isStatic),
        score: 1,
      });
    }
  }

  // 2. 首段单复数与高频别名映射
  const aliasRule = SEGMENT_ALIASES[first];
  if (aliasRule) {
    const path = buildTargetPath(aliasRule.target, rest, aliasRule.preserveSuffix);
    pushUniqueSuggestion(results, seenPaths, normalizedInput, {
      path,
      label: aliasRule.label,
      reason: aliasRule.reason,
      confidence: aliasRule.confidence,
      isStatic: isStaticTarget(path, aliasRule.isStatic),
      score: 1,
    });
  }

  // 3. 若首段已是有效路由但附带了多余无效子路径，收敛回有效路由
  const existingRoute = ROUTE_BY_SEGMENT.get(first);
  if (existingRoute) {
    if (segments.length > 1) {
      const candidate =
        existingRoute.preserveSuffix && segments.length > 2
          ? buildTargetPath(existingRoute.prefix, [segments[1]], true)
          : existingRoute.prefix;
      pushUniqueSuggestion(results, seenPaths, normalizedInput, {
        path: candidate,
        label: existingRoute.label,
        reason: '路径层级收敛',
        confidence: 'exact-alias',
        isStatic: isStaticTarget(candidate, existingRoute.isStatic),
        score: 0.98,
      });
    }
    if (results.length === 0) return [];
  }

  // 4. 通用单复数后缀检查（防止未来新增路由漏配别名）
  if (!existingRoute) {
    const singularPluralCandidates = [first.endsWith('s') ? first.slice(0, -1) : `${first}s`];
    for (const cand of singularPluralCandidates) {
      const matched = ROUTE_BY_SEGMENT.get(cand);
      if (matched) {
        const path = buildTargetPath(matched.prefix, rest, matched.preserveSuffix);
        pushUniqueSuggestion(results, seenPaths, normalizedInput, {
          path,
          label: matched.label,
          reason: '单复数路径纠偏',
          confidence: 'singular-plural',
          isStatic: isStaticTarget(path, matched.isStatic),
          score: 0.96,
        });
      }
    }
  }

  if (results.length >= limit || first.length < 3) {
    return results.slice(0, limit);
  }

  // 5. Damerau-Levenshtein 拼写近似推断（兼顾主路由与长别名，严控阈值防误报）
  interface FuzzyCandidate {
    suggestion: RouteSuggestion;
    dist: number;
    score: number;
  }
  const fuzzyBestByPath = new Map<string, FuzzyCandidate>();

  const considerCandidate = (
    slug: string,
    targetPath: string,
    label: string,
    maxDist: number,
    isStatic?: boolean,
  ) => {
    if (targetPath === normalizedInput || seenPaths.has(targetPath)) return;
    if (maxDist < 1) return;
    const dist = levenshtein(first, slug);
    const isPrefixMatch =
      first.length >= 4 &&
      slug.length >= 4 &&
      Math.abs(first.length - slug.length) <= 4 &&
      (slug.startsWith(first) || first.startsWith(slug));
    if (dist === 0 || (dist > maxDist && !isPrefixMatch)) return;
    const effectiveDist = dist <= maxDist ? dist : maxDist + 0.5;
    const score = isPrefixMatch
      ? Math.max(similarityScore(first, slug, dist), 0.55)
      : similarityScore(first, slug, dist);
    const prev = fuzzyBestByPath.get(targetPath);
    if (!prev || effectiveDist < prev.dist || (effectiveDist === prev.dist && score > prev.score)) {
      fuzzyBestByPath.set(targetPath, {
        dist: effectiveDist,
        score,
        suggestion: {
          path: targetPath,
          label,
          reason: '拼写近似推断',
          confidence: 'fuzzy',
          isStatic: isStaticTarget(targetPath, isStatic),
          score: Number(score.toFixed(2)),
        },
      });
    }
  };

  for (const route of CANONICAL_ROUTES) {
    const slug = route.prefix.slice(1).toLowerCase();
    const maxDist = Math.min(2, Math.floor(Math.max(first.length, slug.length) / 3));
    const targetPath = buildTargetPath(route.prefix, rest, route.preserveSuffix);
    considerCandidate(slug, targetPath, route.label, maxDist, route.isStatic);
  }

  // 仅对长度 >= 4 的别名做距离 <= 1 的近似纠偏，避免短缩写误报
  for (const [aliasKey, rule] of Object.entries(SEGMENT_ALIASES)) {
    if (aliasKey.length < 4) continue;
    const targetPath = buildTargetPath(rule.target, rest, rule.preserveSuffix);
    considerCandidate(aliasKey, targetPath, rule.label, 1, rule.isStatic);
  }

  const ranked = Array.from(fuzzyBestByPath.values()).sort((a, b) => {
    if (a.dist !== b.dist) return a.dist - b.dist;
    if (a.score !== b.score) return b.score - a.score;
    return a.suggestion.path.localeCompare(b.suggestion.path);
  });

  for (const entry of ranked) {
    if (results.length >= limit) break;
    pushUniqueSuggestion(results, seenPaths, normalizedInput, entry.suggestion);
  }

  return results.slice(0, limit);
}

export function suggestClosestRoute(pathname: string): RouteSuggestion | null {
  return suggestTopRoutes(pathname, 1)[0] ?? null;
}

const PATH_NOISE_TOKENS = new Set([
  'blog',
  'post',
  'posts',
  'article',
  'articles',
  'hotspot',
  'hotspots',
  'prompt',
  'prompts',
  'forum',
  'thread',
  'threads',
  'user',
  'users',
  'page',
  'pages',
  'tag',
  'tags',
  'category',
  'categories',
  'archive',
  'archives',
  'doc',
  'docs',
  'api',
  'v1',
  'v2',
  'en',
  'zh',
  'index',
  'detail',
  'details',
  'view',
  'old',
  'legacy',
  'new',
  'static',
  'public',
  'www',
  'http',
  'https',
  'html',
  'htm',
  'md',
  'php',
  'aspx',
  'jsp',
  '404',
  'null',
  'undefined',
]);

/**
 * 从失效 URL 路径中提取有价值的检索词元，预填到页内 SAG2 救援搜索框。
 * 例：/blog/deepseek-mla-attention -> "deepseek mla attention"
 */
export function extractQueryFromPath(pathname: string): string {
  const segments = normalizePathname(pathname);
  if (segments.length === 0) return '';

  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const seg of segments) {
    const withoutExt = seg.replace(/\.(?:html?|md|php|aspx|jsp|txt)$/i, '');
    const parts = withoutExt.split(/[-_.\s+:]+/);
    for (const part of parts) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (PATH_NOISE_TOKENS.has(lower)) continue;
      // 跳过纯数字 ID / 年份 / 月份
      if (/^\d+$/.test(cleaned)) continue;
      // 至少包含一个字母或汉字，且长度 >= 2
      if (cleaned.length < 2 || !/[a-zA-Z\u4e00-\u9fa5]/.test(cleaned)) continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      tokens.push(cleaned);
      if (tokens.length >= 5) break;
    }
    if (tokens.length >= 5) break;
  }

  return tokens.join(' ').slice(0, 80).trim();
}

function normalizeRescueResults(payload: Record<string, unknown>, maxItems = 5): RescueSearchItem[] {
  const collected: RescueSearchItem[] = [];
  const pickList = (key: string): Record<string, unknown>[] =>
    Array.isArray(payload[key]) ? (payload[key] as Record<string, unknown>[]) : [];

  for (const item of pickList('articles')) {
    const id = String(item.id ?? item.slug ?? '');
    if (!id || typeof item.title !== 'string') continue;
    collected.push({
      id: `article-${id}`,
      docType: 'article',
      title: item.title,
      url: sanitizeInternalUrl(item.url, `/articles/${id}`),
      snippet: String(item.snippet ?? item.summary ?? ''),
      category: typeof item.category === 'string' ? item.category : undefined,
      score: typeof item.score === 'number' ? item.score : 0,
    });
  }

  for (const item of pickList('hotspots')) {
    const id = String(item.id ?? '');
    if (!id || typeof item.title !== 'string') continue;
    collected.push({
      id: `hotspot-${id}`,
      docType: 'hotspot',
      title: item.title,
      url: sanitizeInternalUrl(item.url, `/hotspots/${id}`),
      snippet: String(item.snippet ?? item.summary ?? ''),
      category: typeof item.primary_category === 'string'
        ? item.primary_category
        : typeof item.category === 'string'
          ? item.category
          : undefined,
      score: typeof item.score === 'number' ? item.score : 0,
    });
  }

  for (const item of pickList('prompts')) {
    const id = String(item.id ?? '');
    if (!id || typeof item.title !== 'string') continue;
    collected.push({
      id: `prompt-${id}`,
      docType: 'prompt',
      title: item.title,
      url: sanitizeInternalUrl(item.url, `/prompts/${id}`),
      snippet: String(item.snippet ?? item.description ?? ''),
      category: typeof item.category === 'string' ? item.category : undefined,
      score: typeof item.score === 'number' ? item.score : 0,
    });
  }

  for (const item of pickList('threads')) {
    const id = String(item.id ?? '');
    if (!id || typeof item.title !== 'string') continue;
    collected.push({
      id: `forum-${id}`,
      docType: 'forum',
      title: item.title,
      url: sanitizeInternalUrl(item.url, `/forum/threads/${id}`),
      snippet: String(item.snippet ?? ''),
      category: typeof item.category_name === 'string' ? item.category_name : undefined,
      score: typeof item.score === 'number' ? item.score : 0,
    });
  }

  // 有分数按 BM25 分数降序排列；同分时按 原创 > 热点 > 提示词 > 论坛 排布
  const typePriority: Record<RescueSearchItem['docType'], number> = {
    article: 0,
    hotspot: 1,
    prompt: 2,
    forum: 3,
  };
  collected.sort((a, b) => {
    const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return typePriority[a.docType] - typePriority[b.docType];
  });

  return collected.slice(0, maxItems);
}

const CORE_SECTIONS = [
  {
    path: '/articles',
    title: '原创文章',
    desc: '深度工程复盘、系统架构与实战拆解',
    icon: FileText,
    badge: 'DEEP DIVE',
  },
  {
    path: '/hotspots',
    title: 'AI 热点',
    desc: 'arXiv 前沿论文精读与系统化教学专栏',
    icon: Flame,
    badge: 'LIVE',
  },
  {
    path: '/prompts',
    title: '提示词工作台',
    desc: '精选模板、变量填槽与 SSE 流式实验室',
    icon: Sparkles,
    badge: 'PROMPT LAB',
  },
  {
    path: '/papers',
    title: '论文库',
    desc: '检索前沿论文、结构拆解与研究路线图',
    icon: BookOpen,
    badge: 'RESEARCH',
  },
];

const QUICK_TOOLS = [
  { path: '/constellation', label: '知识星图', icon: Network },
  { path: '/lab', label: '代码实验室', icon: Terminal },
  { path: '/calculators', label: '系统计算器', icon: Calculator },
  { path: '/collections', label: '合集与书单', icon: Library },
  { path: '/glossary', label: '术语百科', icon: Compass },
];

const CONFIDENCE_BADGE: Record<SuggestionConfidence, string> = {
  'exact-alias': '别名直达',
  'singular-plural': '单复数纠偏',
  fuzzy: '拼写纠错',
};

const DOC_TYPE_META: Record<
  RescueSearchItem['docType'],
  { label: string; icon: React.ComponentType<{ className?: string }>; badgeClass: string }
> = {
  article: {
    label: '原创',
    icon: FileText,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900/70',
  },
  hotspot: {
    label: '热点',
    icon: Flame,
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900/70',
  },
  prompt: {
    label: '提示词',
    icon: Sparkles,
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-900/70',
  },
  forum: {
    label: '论坛',
    icon: MessageSquare,
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900/70',
  },
};

function decodeBasicHtmlEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (match, entity: string) => {
    switch (entity.toLowerCase()) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case '#39':
      case '#x27':
        return "'";
      default:
        return match;
    }
  });
}

/**
 * 安全分片渲染 `/api/v1/search` 返回的高亮摘要（纯 JSX 文本节点，零原始 HTML 注入）：
 * 仅将 `<mark>...</mark>` 片段包裹为 React 高亮元素，其余字符（含解码后的 `<script>`/`<img>` 等）
 * 始终作为纯 React 文本子节点渲染，天然免疫 XSS。
 */
export function renderHighlightedSnippet(snippet: string): React.ReactNode {
  if (!snippet) return null;

  const nodes: React.ReactNode[] = [];
  const markRe = /<mark>([\s\S]*?)<\/mark>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = markRe.exec(snippet)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(decodeBasicHtmlEntities(snippet.slice(lastIndex, match.index)));
    }
    const innerText = decodeBasicHtmlEntities(match[1]);
    nodes.push(
      <mark
        key={`m-${keyIdx}`}
        className="rounded bg-amber-100 px-0.5 font-medium text-amber-900 dark:bg-amber-500/25 dark:text-amber-200"
      >
        {innerText}
      </mark>,
    );
    keyIdx += 1;
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < snippet.length) {
    nodes.push(decodeBasicHtmlEntities(snippet.slice(lastIndex)));
  }

  return nodes;
}

const NotFoundPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [roaming, setRoaming] = useState(false);

  // 所有 Hook 严格置于顶层（零早返回，杜绝 React #310）
  const initialQuery = useMemo(
    () => extractQueryFromPath(location.pathname),
    [location.pathname],
  );
  const [rescueQuery, setRescueQuery] = useState<string>(initialQuery);
  const [rescueItems, setRescueItems] = useState<RescueSearchItem[]>([]);
  const [rescueLoading, setRescueLoading] = useState<boolean>(false);
  const [rescueOffline, setRescueOffline] = useState<boolean>(false);
  const [rescueMeta, setRescueMeta] = useState<{ tookMs: number; engine: string } | null>(null);
  const [rescueHasSearched, setRescueHasSearched] = useState<boolean>(false);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '页面未找到 (404) · DevLog';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  // 当失效路径变化时自动重新预填词元
  useEffect(() => {
    setRescueQuery(initialQuery);
  }, [initialQuery]);

  // 220ms 防抖页内 SAG2 全文救援检索（GET /api/v1/search?q=...&limit=5），离线优雅降级
  useEffect(() => {
    const trimmed = rescueQuery.trim();
    if (!trimmed) {
      setRescueItems([]);
      setRescueLoading(false);
      setRescueOffline(false);
      setRescueMeta(null);
      setRescueHasSearched(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setRescueLoading(true);
    setRescueOffline(false);

    const timer = window.setTimeout(async () => {
      try {
        const res = await api.get('/search', {
          params: { q: trimmed, limit: 5 },
          signal: controller.signal,
        });
        if (cancelled || controller.signal.aborted) return;
        const payload = (res?.data?.data ?? res?.data ?? {}) as Record<string, unknown>;
        const normalized = normalizeRescueResults(payload, 5);
        setRescueItems(normalized);
        setRescueMeta({
          tookMs: typeof payload.took_ms === 'number' ? payload.took_ms : 0,
          engine: typeof payload.engine === 'string' ? payload.engine : 'sag2_fts5',
        });
        setRescueOffline(false);
        setRescueHasSearched(true);
      } catch (err: unknown) {
        if (cancelled || controller.signal.aborted) return;
        const errName = (err as { name?: string; code?: string })?.name;
        const errCode = (err as { code?: string })?.code;
        if (errName === 'CanceledError' || errName === 'AbortError' || errCode === 'ERR_CANCELED') {
          return;
        }
        setRescueItems([]);
        setRescueMeta(null);
        setRescueOffline(true);
        setRescueHasSearched(true);
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setRescueLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [rescueQuery]);

  const topSuggestions = useMemo(
    () => suggestTopRoutes(location.pathname, 3),
    [location.pathname],
  );
  const suggestion = topSuggestions[0] ?? null;
  const secondarySuggestions = topSuggestions.slice(1);

  const handleOpenSearch = () => {
    window.dispatchEvent(new CustomEvent('cmd-palette-open'));
  };

  const handleRandomRoam = async () => {
    if (roaming) return;
    setRoaming(true);
    try {
      const picked = await getRandomPick();
      const targetUrl =
        picked.url ||
        (picked.type === 'article' ? `/articles/${picked.id}` : `/hotspots/${picked.id}`);
      showToast(`随机漫游：${picked.title}`, 'info');
      navigate(targetUrl);
    } catch {
      showToast('随机漫游暂不可用，请稍后重试', 'error');
    } finally {
      setRoaming(false);
    }
  };

  const requestedPath = `${location.pathname}${location.search || ''}`;

  const renderSuggestionAction = (target: RouteSuggestion, className: string, children: React.ReactNode) =>
    target.isStatic ? (
      <a href={target.path} className={className}>
        {children}
      </a>
    ) : (
      <Link to={target.path} className={className}>
        {children}
      </Link>
    );

  return (
    <div className="min-h-[calc(100vh-10rem)] py-10 sm:py-16 px-4 sm:px-6 flex flex-col items-center justify-center">
      <div className="w-full max-w-4xl space-y-6">
        {/* 赛博终端主面板 */}
        <section className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          {/* 顶部装饰细线 */}
          <div className="h-px w-full bg-gradient-to-r from-transparent via-primary-500/70 to-transparent" />

          {/* 终端标题栏 */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex gap-1.5 shrink-0" aria-hidden="true">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-400/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/80" />
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 truncate">
                route-resolver — devlog
              </span>
            </div>
            <span className="shrink-0 rounded-full border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-rose-600 dark:text-rose-300">
              HTTP 404 · ROUTE_MISS
            </span>
          </div>

          {/* 终端主体 */}
          <div className="p-5 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="font-mono text-xs uppercase tracking-widest text-primary-600 dark:text-primary-400">
                  $ resolve --path &quot;{location.pathname}&quot;
                </p>
                <h1 className="text-4xl sm:text-6xl font-bold tracking-tight text-slate-900 dark:text-white flex items-baseline gap-3">
                  <span className="font-mono text-primary-600 dark:text-primary-400">404</span>
                  <span className="text-xl sm:text-2xl font-semibold text-slate-700 dark:text-slate-200">
                    页面未找到
                  </span>
                </h1>
              </div>
              <p className="font-mono text-xs text-slate-500 dark:text-slate-400 break-all sm:text-right max-w-full sm:max-w-xs">
                ERR_NO_ROUTE: {requestedPath}
              </p>
            </div>

            {/* 智能纠偏高亮横幅（Top 1 + 次选 Top 2/3） */}
            {suggestion ? (
              <div className="space-y-2.5">
                <div
                  data-testid="route-suggestion-banner"
                  className="rounded-xl border border-primary-300 dark:border-primary-700/80 bg-primary-50/90 dark:bg-primary-950/40 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                        🎯 你是不是想访问：
                      </span>
                      <code className="rounded-md bg-white dark:bg-slate-900 border border-primary-200 dark:border-primary-800 px-2 py-0.5 font-mono text-sm font-semibold text-primary-700 dark:text-primary-300 break-all">
                        {suggestion.path}
                      </code>
                      <span className="rounded-full bg-primary-100 dark:bg-primary-900/70 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:text-primary-300">
                        {CONFIDENCE_BADGE[suggestion.confidence]}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                      已通过{suggestion.reason}匹配至「{suggestion.label}」
                    </p>
                  </div>
                  {renderSuggestionAction(
                    suggestion,
                    'shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 dark:bg-primary-500 dark:hover:bg-primary-400 px-4 py-2.5 text-sm font-medium text-white dark:text-slate-950 transition-colors',
                    <>
                      <span>一键直达</span>
                      {suggestion.isStatic ? (
                        <ExternalLink className="w-4 h-4" />
                      ) : (
                        <ArrowRight className="w-4 h-4" />
                      )}
                    </>,
                  )}
                </div>

                {secondarySuggestions.length > 0 && (
                  <div
                    data-testid="route-suggestion-alternates"
                    className="flex flex-wrap items-center gap-2 px-1"
                  >
                    <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                      也可能想找:
                    </span>
                    {secondarySuggestions.map((alt) =>
                      renderSuggestionAction(
                        alt,
                        'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-primary-400 dark:hover:border-primary-500 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-200 transition-colors',
                        <>
                          <code className="font-mono font-medium text-primary-600 dark:text-primary-400">
                            {alt.path}
                          </code>
                          <span className="text-slate-500 dark:text-slate-400">{alt.label}</span>
                          <span className="rounded bg-slate-200/70 dark:bg-slate-700/70 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                            {CONFIDENCE_BADGE[alt.confidence]}
                          </span>
                        </>,
                      ),
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
                未匹配到近似路由。你可以直接在下方救援检索框查找文献，或按{' '}
                <kbd className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:text-slate-200">
                  Cmd+K
                </kbd>{' '}
                全局检索目标内容。
              </div>
            )}

            {/* 页内嵌入式 SAG2 实时全文救援搜索框 */}
            <div
              data-testid="rescue-search-panel"
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <Search className="w-3.5 h-3.5 text-primary-500" />
                  <span>SAG2 实时全文救援检索</span>
                  {initialQuery && (
                    <span className="hidden sm:inline-block rounded bg-primary-50 dark:bg-primary-950/60 px-1.5 py-0.5 font-mono text-[10px] text-primary-600 dark:text-primary-400">
                      已从 URL 提取词元
                    </span>
                  )}
                </div>
                {rescueLoading ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    检索中…
                  </span>
                ) : rescueOffline ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-600 dark:text-amber-400">
                    <WifiOff className="w-3 h-3" />
                    离线降级模式
                  </span>
                ) : rescueMeta ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    <Clock className="w-3 h-3" />
                    {rescueMeta.tookMs > 0 ? `${rescueMeta.tookMs.toFixed(1)}ms` : '<35ms'} · {rescueMeta.engine}
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                    GET /api/v1/search
                  </span>
                )}
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  data-testid="rescue-search-input"
                  value={rescueQuery}
                  onChange={(e) => setRescueQuery(e.target.value)}
                  placeholder="输入论文关键词、架构术语或提示词标题（如 deepseek mla、kv cache）…"
                  aria-label="SAG2 站内全文救援搜索"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-9 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors"
                />
                {rescueQuery && (
                  <button
                    type="button"
                    aria-label="清空救援检索词"
                    onClick={() => setRescueQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {rescueOffline && (
                <div
                  data-testid="rescue-search-offline"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <WifiOff className="w-3.5 h-3.5 shrink-0" />
                    当前搜索服务暂不可用或处于离线状态，已自动优雅降级。你仍可使用上方纠偏入口或下方核心导航。
                  </span>
                </div>
              )}

              {!rescueOffline && rescueItems.length > 0 && (
                <div data-testid="rescue-search-results" className="grid grid-cols-1 gap-2">
                  {rescueItems.map((item) => {
                    const meta = DOC_TYPE_META[item.docType];
                    const TypeIcon = meta.icon;
                    return (
                      <Link
                        key={item.id}
                        to={item.url}
                        className="group flex items-start justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-400 dark:hover:border-primary-500 px-3.5 py-2.5 transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
                            >
                              <TypeIcon className="w-3 h-3" />
                              {meta.label}
                            </span>
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                              {item.title}
                            </span>
                          </div>
                          {item.snippet && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                              {renderHighlightedSnippet(item.snippet)}
                            </p>
                          )}
                        </div>
                        <ArrowRight className="w-4 h-4 shrink-0 mt-1 text-slate-400 group-hover:text-primary-500 group-hover:translate-x-0.5 transition-all" />
                      </Link>
                    );
                  })}
                </div>
              )}

              {!rescueOffline && !rescueLoading && rescueHasSearched && rescueItems.length === 0 && rescueQuery.trim() && (
                <p
                  data-testid="rescue-search-empty"
                  className="text-xs text-slate-500 dark:text-slate-400 px-1"
                >
                  未命中与「{rescueQuery.trim()}」相关的公开文献，建议缩短关键词或按{' '}
                  <kbd className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-1 py-0.5 font-mono text-[10px]">
                    ⌘K
                  </kbd>{' '}
                  全局检索。
                </p>
              )}
            </div>

            {/* 主操作按钮组 */}
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 pt-1">
              <button
                type="button"
                onClick={handleOpenSearch}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 text-sm font-medium transition-colors"
              >
                <Search className="w-4 h-4" />
                <span>全站检索</span>
                <kbd className="hidden sm:inline-block rounded bg-white/15 dark:bg-slate-900/10 px-1.5 py-0.5 font-mono text-[11px]">
                  ⌘K
                </kbd>
              </button>

              <button
                type="button"
                onClick={handleRandomRoam}
                disabled={roaming}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-primary-400 dark:hover:border-primary-500 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-60"
              >
                {roaming ? (
                  <Loader2 className="w-4 h-4 animate-spin text-primary-500" />
                ) : (
                  <Shuffle className="w-4 h-4 text-primary-500" />
                )}
                <span>{roaming ? '正在漫游…' : '随机漫游一篇好文'}</span>
              </button>

              <Link
                to="/"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-600 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors"
              >
                <Home className="w-4 h-4" />
                <span>返回首页</span>
              </Link>

              <button
                type="button"
                onClick={() => navigate(-1)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>上一页</span>
              </button>
            </div>
          </div>
        </section>

        {/* 四大核心板块直达 */}
        <section aria-label="核心板块导航" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {CORE_SECTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.path}
                to={item.path}
                className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-primary-400 dark:hover:border-primary-500 transition-colors flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary-50 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400">
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="font-mono text-[10px] tracking-wider text-slate-400 dark:text-slate-500">
                      {item.badge}
                    </span>
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                      {item.title}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 font-mono text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                  <span>{item.path}</span>
                  <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            );
          })}
        </section>

        {/* 常用研究工具速览 */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 mr-1">
            快捷入口:
          </span>
          {QUICK_TOOLS.map((tool) => {
            const Icon = tool.icon;
            return (
              <Link
                key={tool.path}
                to={tool.path}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1 text-xs text-slate-600 dark:text-slate-300 hover:border-primary-400 dark:hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default NotFoundPage;
