import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calculator,
  Compass,
  FileText,
  Flame,
  Home,
  Library,
  Loader2,
  Network,
  Search,
  Shuffle,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { getRandomPick } from '../api/stats';
import { useToast } from '../components/Toast';

export type SuggestionConfidence = 'exact-alias' | 'singular-plural' | 'fuzzy';

export interface RouteSuggestion {
  path: string;
  label: string;
  reason: string;
  confidence: SuggestionConfidence;
}

interface CanonicalRoute {
  prefix: string;
  label: string;
  preserveSuffix?: boolean;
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

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    const curr = [i];
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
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

export function suggestClosestRoute(pathname: string): RouteSuggestion | null {
  const segments = normalizePathname(pathname);
  if (segments.length === 0) return null;

  const first = segments[0].toLowerCase();
  const normalizedInput = `/${segments.join('/')}`;

  // 1. 多段常见别名（如 /forum/thread/42 -> /forum/threads/42）
  if (segments.length >= 2) {
    const pairKey = `${first}/${segments[1].toLowerCase()}`;
    const multiRule = MULTI_SEGMENT_ALIASES[pairKey];
    if (multiRule) {
      const path = buildTargetPath(multiRule.target, segments.slice(2), multiRule.preserveSuffix);
      if (path !== normalizedInput) {
        return {
          path,
          label: multiRule.label,
          reason: multiRule.reason,
          confidence: multiRule.confidence,
        };
      }
    }
  }

  // 2. 首段单复数与高频别名映射
  const aliasRule = SEGMENT_ALIASES[first];
  if (aliasRule) {
    const path = buildTargetPath(aliasRule.target, segments.slice(1), aliasRule.preserveSuffix);
    if (path !== normalizedInput) {
      return {
        path,
        label: aliasRule.label,
        reason: aliasRule.reason,
        confidence: aliasRule.confidence,
      };
    }
  }

  // 3. 若首段已是有效路由但附带了多余无效子路径，收敛回有效路由
  const existingRoute = ROUTE_BY_SEGMENT.get(first);
  if (existingRoute) {
    if (segments.length > 1) {
      const candidate =
        existingRoute.preserveSuffix && segments.length > 2
          ? buildTargetPath(existingRoute.prefix, [segments[1]], true)
          : existingRoute.prefix;
      if (candidate !== normalizedInput) {
        return {
          path: candidate,
          label: existingRoute.label,
          reason: '路径层级收敛',
          confidence: 'exact-alias',
        };
      }
    }
    return null;
  }

  // 4. 通用单复数后缀检查（防止未来新增路由漏配别名）
  const singularPluralCandidates = [first.endsWith('s') ? first.slice(0, -1) : `${first}s`];
  for (const cand of singularPluralCandidates) {
    const matched = ROUTE_BY_SEGMENT.get(cand);
    if (matched) {
      const path = buildTargetPath(matched.prefix, segments.slice(1), matched.preserveSuffix);
      if (path !== normalizedInput) {
        return {
          path,
          label: matched.label,
          reason: '单复数路径纠偏',
          confidence: 'singular-plural',
        };
      }
    }
  }

  // 5. 拼写近似推断（Levenshtein 距离，严控阈值防误报）
  if (first.length < 3) return null;
  let best: { route: CanonicalRoute; dist: number } | null = null;
  for (const route of CANONICAL_ROUTES) {
    const slug = route.prefix.slice(1);
    const maxDist = Math.min(2, Math.floor(Math.max(first.length, slug.length) / 3));
    if (maxDist < 1) continue;
    const dist = levenshtein(first, slug);
    if (dist > 0 && dist <= maxDist && (!best || dist < best.dist)) {
      best = { route, dist };
    }
  }

  if (!best) return null;
  const targetPath = buildTargetPath(best.route.prefix, segments.slice(1), best.route.preserveSuffix);
  if (targetPath === normalizedInput) return null;
  return {
    path: targetPath,
    label: best.route.label,
    reason: '拼写近似推断',
    confidence: 'fuzzy',
  };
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

const NotFoundPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [roaming, setRoaming] = useState(false);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '页面未找到 (404) · DevLog';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const suggestion = useMemo(
    () => suggestClosestRoute(location.pathname),
    [location.pathname],
  );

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

            {/* 智能纠偏高亮横幅 */}
            {suggestion ? (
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
                <Link
                  to={suggestion.path}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 dark:bg-primary-500 dark:hover:bg-primary-400 px-4 py-2.5 text-sm font-medium text-white dark:text-slate-950 transition-colors"
                >
                  <span>一键直达</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
                未匹配到近似路由。你可以按{' '}
                <kbd className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:text-slate-200">
                  Cmd+K
                </kbd>{' '}
                全局检索目标内容，或从下方核心板块重新出发。
              </div>
            )}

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
