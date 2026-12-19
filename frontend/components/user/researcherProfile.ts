/**
 * 公开研究者主页纯函数引擎（零 PII 守卫、社交链接净化、学术影响力聚合、过滤排序与名片海报载荷）
 */
import type { PublicAuthorArticle, PublicUserProfile } from '../../api/users';
import type { SharePosterPayload } from '../SharePosterModal';
import { formatCompactNumber } from '../../utils/helpers';

export type ArticleSortMode = 'latest' | 'popular' | 'likes';
export type ThreadFilterMode = 'all' | 'solved';

export interface PublicResearcherArticle extends PublicAuthorArticle {
  slug?: string;
  tags?: Array<string | { id?: number; name: string; slug?: string }>;
  read_time_minutes?: number;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  is_pinned?: boolean;
  created_at?: string;
}

export interface PublicResearcherThread {
  id: number;
  category_id: number;
  category_name?: string | null;
  title: string;
  reply_count: number;
  view_count: number;
  like_count: number;
  is_solved: boolean;
  created_at: string;
  last_post_at?: string | null;
}

export interface PublicResearcherPrompt {
  id: number;
  title: string;
  description?: string | null;
  category: string;
  use_count?: number;
  like_count?: number;
  created_at?: string;
}

/** 经零 PII 白名单过滤后的公开研究者资料 */
export interface SanitizedPublicProfile {
  id: number;
  username: string;
  display_name: string;
  avatar_url?: string;
  bio?: string;
  role: string;
  github?: string;
  bilibili?: string;
  website?: string;
  created_at?: string;
  articles: PublicResearcherArticle[];
  threads: PublicResearcherThread[];
  prompts: PublicResearcherPrompt[];
  stats: {
    articles: number;
    threads: number;
    prompts: number;
  };
}

export interface NormalizedSocialLink {
  key: 'github' | 'bilibili' | 'website';
  label: string;
  href: string;
  display: string;
}

export interface ResearcherImpactSummary {
  articleCount: number;
  threadCount: number;
  promptCount: number;
  solvedThreadCount: number;
  totalViews: number;
  totalLikes: number;
  totalReplies: number;
  promptUses: number;
  topCategories: string[];
  roleLabel: string;
}

/** 公开主页绝不允许透传或渲染的 PII 字段黑名单 */
export const PII_FIELD_DENYLIST = [
  'email',
  'email_verified',
  'qq',
  'wechat',
  'phone',
  'mobile',
  'tel',
  'password',
  'password_hash',
  'hashed_password',
  'last_login_at',
  'last_login_ip',
  'ip_address',
  'access_token',
] as const;

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const CN_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/g;

/** 脱敏文本中偶发出现的邮箱或手机号，防止写入 SEO meta 或分享海报 */
export function redactPiiText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(EMAIL_PATTERN, '[已隐藏联系信息]')
    .replace(CN_MOBILE_PATTERN, '[已隐藏号码]')
    .replace(/\s+/g, ' ')
    .trim();
}

function asOptionalCleanString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asNonNegativeInt(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** 提取文章标签名列表 */
export function extractArticleTagNames(article: PublicResearcherArticle): string[] {
  if (!Array.isArray(article.tags)) return [];
  const names: string[] = [];
  for (const tag of article.tags) {
    const name = typeof tag === 'string' ? tag.trim() : (tag?.name || '').trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * 零 PII 公开资料白名单净化器：
 * 即使后端或历史缓存响应意外携带 email / qq / wechat / phone / password_hash 等字段，
 * 也仅白名单提取公开安全字段，彻底阻断 PII 进入前端状态树、DOM、Meta 与海报载荷。
 */
export function sanitizePublicProfile(
  raw: PublicUserProfile & Record<string, unknown>,
): SanitizedPublicProfile {
  const username = asOptionalCleanString(raw.username) || 'researcher';
  const displayName = asOptionalCleanString(raw.display_name) || username;

  const rawArticles: unknown[] = Array.isArray(raw.articles) ? raw.articles : [];
  const articles: PublicResearcherArticle[] = rawArticles
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const a = item as unknown as PublicResearcherArticle;
      return {
        id: Number(a.id) || 0,
        title: asOptionalCleanString(a.title) || '未命名文章',
        slug: asOptionalCleanString(a.slug),
        summary: asOptionalCleanString(a.summary),
        category: asOptionalCleanString(a.category),
        tags: Array.isArray(a.tags) ? a.tags : [],
        cover_image: asOptionalCleanString(a.cover_image),
        published_at: asOptionalCleanString(a.published_at),
        created_at: asOptionalCleanString(a.created_at),
        read_time_minutes: asNonNegativeInt(a.read_time_minutes) || undefined,
        view_count: asNonNegativeInt(a.view_count),
        like_count: asNonNegativeInt(a.like_count),
        comment_count: asNonNegativeInt(a.comment_count),
        is_pinned: Boolean(a.is_pinned),
      };
    })
    .filter((a) => a.id > 0);

  const rawThreads = Array.isArray(raw.threads) ? raw.threads : [];
  const threads: PublicResearcherThread[] = rawThreads
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const t = item as unknown as PublicResearcherThread;
      return {
        id: Number(t.id) || 0,
        category_id: Number(t.category_id) || 0,
        category_name: asOptionalCleanString(t.category_name) ?? null,
        title: asOptionalCleanString(t.title) || '未命名讨论',
        reply_count: asNonNegativeInt(t.reply_count),
        view_count: asNonNegativeInt(t.view_count),
        like_count: asNonNegativeInt(t.like_count),
        is_solved: Boolean(t.is_solved),
        created_at: asOptionalCleanString(t.created_at) || '',
        last_post_at: asOptionalCleanString(t.last_post_at) ?? null,
      };
    })
    .filter((t) => t.id > 0);

  const rawPrompts = Array.isArray(raw.prompts) ? raw.prompts : [];
  const prompts: PublicResearcherPrompt[] = rawPrompts
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const p = item as unknown as PublicResearcherPrompt;
      return {
        id: Number(p.id) || 0,
        title: asOptionalCleanString(p.title) || '未命名 Prompt',
        description: asOptionalCleanString(p.description) ?? null,
        category: asOptionalCleanString(p.category) || '通用',
        use_count: asNonNegativeInt(p.use_count),
        like_count: asNonNegativeInt(p.like_count),
        created_at: asOptionalCleanString(p.created_at),
      };
    })
    .filter((p) => p.id > 0);

  const rawStats =
    raw.stats && typeof raw.stats === 'object' ? (raw.stats as Record<string, unknown>) : {};

  return {
    id: Number(raw.id) || 0,
    username,
    display_name: displayName,
    avatar_url: asOptionalCleanString(raw.avatar_url),
    bio: asOptionalCleanString(raw.bio),
    role: asOptionalCleanString(raw.role) || 'user',
    github: asOptionalCleanString(raw.github),
    bilibili: asOptionalCleanString(raw.bilibili),
    website: asOptionalCleanString(raw.website),
    created_at: asOptionalCleanString(raw.created_at),
    articles,
    threads,
    prompts,
    stats: {
      articles: asNonNegativeInt(rawStats.articles) || articles.length,
      threads: asNonNegativeInt(rawStats.threads) || threads.length,
      prompts: asNonNegativeInt(rawStats.prompts) || prompts.length,
    },
  };
}

/** 仅允许 https/http 协议，拦截 javascript:/data:/vbscript: 注入 */
function toSafeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 规范化公开主页外链（GitHub / Bilibili / 个人站点），屏蔽危险协议 */
export function normalizeSocialLinks(profile: Pick<SanitizedPublicProfile, 'github' | 'bilibili' | 'website'>): NormalizedSocialLink[] {
  const links: NormalizedSocialLink[] = [];

  if (profile.github) {
    const raw = profile.github.trim();
    const safeFull = toSafeHttpUrl(raw);
    if (safeFull) {
      links.push({
        key: 'github',
        label: 'GitHub',
        href: safeFull,
        display: safeFull.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/+$/, '') || 'GitHub',
      });
    } else if (/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(raw)) {
      links.push({
        key: 'github',
        label: 'GitHub',
        href: `https://github.com/${encodeURIComponent(raw)}`,
        display: raw,
      });
    }
  }

  if (profile.bilibili) {
    const raw = profile.bilibili.trim();
    const safeFull = toSafeHttpUrl(raw);
    if (safeFull) {
      links.push({
        key: 'bilibili',
        label: 'Bilibili',
        href: safeFull,
        display: 'Bilibili',
      });
    } else if (/^\d{1,16}$/.test(raw)) {
      links.push({
        key: 'bilibili',
        label: 'Bilibili',
        href: `https://space.bilibili.com/${raw}`,
        display: `UID ${raw}`,
      });
    }
  }

  if (profile.website) {
    const safeSite = toSafeHttpUrl(profile.website);
    if (safeSite) {
      links.push({
        key: 'website',
        label: '个人站点',
        href: safeSite,
        display: safeSite.replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
      });
    }
  }

  return links;
}

export function getResearcherRoleLabel(role?: string, articleCount = 0): string {
  if (role === 'super_admin') return '首席架构师 / 站长';
  if (role === 'admin') return '核心编委';
  if (articleCount >= 5) return '高产研究者';
  if (articleCount >= 1) return '专栏作者';
  return '社区研究者';
}

/** 汇总学术影响力统计胶囊数据 */
export function computeResearcherImpact(profile: SanitizedPublicProfile): ResearcherImpactSummary {
  const articleCount = Math.max(profile.stats.articles, profile.articles.length);
  const threadCount = Math.max(profile.stats.threads, profile.threads.length);
  const promptCount = Math.max(profile.stats.prompts, profile.prompts.length);

  let totalViews = 0;
  let totalLikes = 0;
  let totalReplies = 0;
  let solvedThreadCount = 0;
  let promptUses = 0;

  const domainCounts = new Map<string, number>();

  for (const a of profile.articles) {
    totalViews += a.view_count ?? 0;
    totalLikes += a.like_count ?? 0;
    if (a.category) {
      domainCounts.set(a.category, (domainCounts.get(a.category) ?? 0) + 2);
    }
    for (const tag of extractArticleTagNames(a)) {
      domainCounts.set(tag, (domainCounts.get(tag) ?? 0) + 1);
    }
  }

  for (const t of profile.threads) {
    totalViews += t.view_count ?? 0;
    totalLikes += t.like_count ?? 0;
    totalReplies += t.reply_count ?? 0;
    if (t.is_solved) solvedThreadCount += 1;
    if (t.category_name) {
      domainCounts.set(t.category_name, (domainCounts.get(t.category_name) ?? 0) + 1);
    }
  }

  for (const p of profile.prompts) {
    totalLikes += p.like_count ?? 0;
    promptUses += p.use_count ?? 0;
  }

  const topCategories = Array.from(domainCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, 4)
    .map(([name]) => name);

  return {
    articleCount,
    threadCount,
    promptCount,
    solvedThreadCount,
    totalViews,
    totalLikes,
    totalReplies,
    promptUses,
    topCategories,
    roleLabel: getResearcherRoleLabel(profile.role, articleCount),
  };
}

function getArticleTimestamp(a: PublicResearcherArticle): number {
  const raw = a.published_at || a.created_at;
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

/** 按关键词、分类与排序模式快速过滤原创文章 */
export function filterAndSortArticles(
  articles: PublicResearcherArticle[],
  options: {
    query?: string;
    category?: string;
    sort?: ArticleSortMode;
  },
): PublicResearcherArticle[] {
  const q = (options.query || '').trim().toLowerCase();
  const cat = (options.category || 'all').trim();
  const sort = options.sort || 'latest';

  const filtered = articles.filter((article) => {
    if (cat && cat !== 'all' && (article.category || '') !== cat) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      article.title,
      article.summary || '',
      article.category || '',
      ...extractArticleTagNames(article),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  return [...filtered].sort((a, b) => {
    if (sort === 'popular') {
      const diff = (b.view_count ?? 0) - (a.view_count ?? 0);
      if (diff !== 0) return diff;
    } else if (sort === 'likes') {
      const diff = (b.like_count ?? 0) - (a.like_count ?? 0);
      if (diff !== 0) return diff;
    }
    const timeDiff = getArticleTimestamp(b) - getArticleTimestamp(a);
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });
}

/** 过滤社区技术讨论（支持关键词与已解决筛选） */
export function filterThreads(
  threads: PublicResearcherThread[],
  options: { query?: string; filter?: ThreadFilterMode },
): PublicResearcherThread[] {
  const q = (options.query || '').trim().toLowerCase();
  const filter = options.filter || 'all';

  return threads.filter((thread) => {
    if (filter === 'solved' && !thread.is_solved) return false;
    if (!q) return true;
    const haystack = `${thread.title} ${thread.category_name || ''}`.toLowerCase();
    return haystack.includes(q);
  });
}

/** 构建用于 `devlog:open-share-poster` 的研究者学术名片海报载荷（严格零 PII） */
export function buildResearcherSharePosterPayload(
  profile: SanitizedPublicProfile,
  impact: ResearcherImpactSummary,
  canonicalUrl?: string,
): SharePosterPayload {
  const safeBio = redactPiiText(profile.bio);
  const fallbackQuote =
    impact.articleCount > 0 || impact.threadCount > 0
      ? `在 DevLog 累计发布 ${impact.articleCount} 篇原创深度笔记、发起 ${impact.threadCount} 场极客技术讨论${
          impact.promptCount > 0 ? `，贡献 ${impact.promptCount} 条精选 Prompt` : ''
        }。`
      : `DevLog AI 与大模型工程研究者主页，持续记录模型架构拆解与工程实战。`;

  const tags = Array.from(
    new Set([
      ...impact.topCategories.slice(0, 3),
      `@${profile.username}`,
    ]),
  ).slice(0, 4);

  const metrics: Array<{ label: string; value: string | number }> = [
    { label: '原创文章', value: impact.articleCount },
    { label: '技术讨论', value: impact.threadCount },
    { label: '累计阅读', value: formatCompactNumber(impact.totalViews) },
    { label: '获赞认可', value: formatCompactNumber(impact.totalLikes) },
  ];

  let joinedText = 'DevLog 研究者';
  if (profile.created_at) {
    const parsed = new Date(profile.created_at);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      joinedText = `${y}-${m} 加入`;
    }
  }

  return {
    title: `${profile.display_name} · 研究者学术名片`,
    subtitle: `@${profile.username} · ${impact.roleLabel}`,
    quote: safeBio || fallbackQuote,
    category: 'RESEARCHER CARD',
    tags,
    author: profile.display_name,
    publishedAt: joinedText,
    url: canonicalUrl || `/user/${encodeURIComponent(profile.username)}`,
    metrics,
    theme: 'midnight',
  };
}
