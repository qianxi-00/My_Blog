export interface InternalCitation {
  /** 归一后的站内 SPA 路径（以 / 开头） */
  path: string;
  /** 展示标题 */
  label: string;
  /** 简洁类型徽标 */
  kindLabel: string;
}

const KNOWN_SITE_HOSTS = new Set([
  'blog.qianxi7988.me',
  'www.blog.qianxi7988.me',
]);

/** 不应被 SPA 路由拦截的静态资源 / API 路径前缀 */
const NON_SPA_PREFIX_RE = /^\/(?:api|uploads|images|assets|data|\.well-known|live2d)(?:\/|$)/i;

const DANGEROUS_PROTOCOL_RE = /^\s*(?:javascript|data|vbscript|mailto|tel|blob):/i;

function normalizeLegacyHash(pathWithHash: string): string {
  if (pathWithHash.startsWith('/#/')) return pathWithHash.slice(2);
  if (pathWithHash.startsWith('#/')) return pathWithHash.slice(1);
  return pathWithHash;
}

/**
 * 判断一个链接是否为本站可无刷新 SPA 跳转的内部路径。
 * - 支持站内相对路径（`/articles/42`、`/hotspots/1059#sec`）
 * - 支持旧式 Hash 路径（`/#/hotspots/1059`、`#/articles/42`）
 * - 支持生产域名 `blog.qianxi7988.me` 或当前同源完整 URL
 * - 拒绝外链、危险协议与 `/api/` `/uploads/` 等非 SPA 静态资源路径
 */
export function resolveInternalSitePath(
  rawHref?: string | null,
  currentOrigin?: string,
): string | null {
  if (!rawHref) return null;
  const href = rawHref.trim();
  if (!href || DANGEROUS_PROTOCOL_RE.test(href)) return null;

  // 纯页内锚点（非 #/ 路由）不跨页跳转
  if (href.startsWith('#') && !href.startsWith('#/')) return null;

  // 拒绝协议相对外链 `//evil.com/...`
  if (href.startsWith('//')) return null;

  // 相对路径或旧式 #/ 路由
  if (href.startsWith('/') || href.startsWith('#/')) {
    const normalized = normalizeLegacyHash(href);
    if (!normalized.startsWith('/') || normalized.startsWith('//')) return null;
    if (NON_SPA_PREFIX_RE.test(normalized)) return null;
    return normalized;
  }

  // 完整 http/https 链接：校验是否为本站域名或当前 origin
  if (/^https?:\/\//i.test(href)) {
    try {
      const parsed = new URL(href);
      const hostname = parsed.hostname.toLowerCase();
      let sameOrigin = KNOWN_SITE_HOSTS.has(hostname);
      if (!sameOrigin && currentOrigin) {
        try {
          const originUrl = new URL(currentOrigin);
          sameOrigin = parsed.origin.toLowerCase() === originUrl.origin.toLowerCase();
        } catch {
          sameOrigin = false;
        }
      }
      if (!sameOrigin) return null;

      let candidate = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      if (parsed.pathname === '/' && parsed.hash.startsWith('#/')) {
        candidate = parsed.hash.slice(1);
      } else {
        candidate = normalizeLegacyHash(candidate);
      }

      if (!candidate.startsWith('/') || NON_SPA_PREFIX_RE.test(candidate)) return null;
      return candidate;
    } catch {
      return null;
    }
  }

  return null;
}

export function classifyInternalPath(path: string): { kindLabel: string; fallbackTitle: string } {
  const clean = path.split(/[?#]/)[0];
  if (/^\/(?:articles\/\d+|article\/[^/]+)/.test(clean)) {
    return { kindLabel: '文章', fallbackTitle: '阅读站内文章' };
  }
  if (/^\/hotspots\/\d+/.test(clean)) {
    return { kindLabel: '热点', fallbackTitle: '阅读热点精读' };
  }
  if (/^\/prompts(?:\/|$)/.test(clean)) {
    return { kindLabel: 'Prompt', fallbackTitle: '打开提示词模板' };
  }
  if (/^\/forum(?:\/|$)/.test(clean)) {
    return { kindLabel: '论坛', fallbackTitle: '查看社区讨论' };
  }
  if (/^\/(?:papers|deconstruct)(?:\/|$)/.test(clean)) {
    return { kindLabel: '论文', fallbackTitle: '打开论文专题' };
  }
  if (/^\/(?:roadmaps|collections|deck)(?:\/|$)/.test(clean)) {
    return { kindLabel: '路线', fallbackTitle: '打开学习路线' };
  }
  if (/^\/(?:lab|calculators|inspector|benchmarks|compare|radar|studio|glossary)(?:\/|$)/.test(clean)) {
    return { kindLabel: '工具', fallbackTitle: '打开工程工具' };
  }
  if (/^\/(?:aihot|ai-daily|ai-weekly|ai-resets|briefings|digest|leaderboard)(?:\/|$)/.test(clean)) {
    return { kindLabel: '情报', fallbackTitle: '查看前沿情报' };
  }
  return { kindLabel: '站内', fallbackTitle: clean === '/' ? '返回首页' : clean };
}

function stripTrailingUrlPunctuation(url: string): string {
  return url.replace(/[.,;:!?)\]}>。，；：！？）】》」』]+$/g, '');
}

function sanitizeCitationLabel(rawLabel: string, path: string): string {
  const cleaned = rawLabel
    .replace(/[*_`~]/g, '')
    .replace(/^《|》$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || /^https?:\/\//i.test(cleaned) || cleaned === path) {
    return classifyInternalPath(path).fallbackTitle;
  }
  return cleaned.length > 34 ? `${cleaned.slice(0, 33).trim()}…` : cleaned;
}

/**
 * 从 AI 回答 Markdown 中提取去重后的站内引用链接（支持 [标题](url) 与裸同域 URL），
 * 自动忽略围栏代码块、行内代码与图片语法，用于渲染无刷新 SPA 直达胶囊。
 */
export function extractInternalCitations(
  markdown: string,
  currentOrigin?: string,
  maxItems = 6,
): InternalCitation[] {
  if (!markdown) return [];

  // 移除围栏代码块与行内代码，防止把示例代码中的路由误识别为引用
  const scrubbed = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');

  const seen = new Set<string>();
  const citations: InternalCitation[] = [];

  const pushIfInternal = (rawHref: string, rawLabel?: string) => {
    if (citations.length >= maxItems) return;
    const internalPath = resolveInternalSitePath(rawHref, currentOrigin);
    if (!internalPath || internalPath === '/') return;

    const dedupeKey = internalPath.split('#')[0];
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const { kindLabel } = classifyInternalPath(internalPath);
    const label = sanitizeCitationLabel(rawLabel || '', internalPath);
    citations.push({ path: internalPath, label, kindLabel });
  };

  // 1) Markdown 链接：[label](href)，排除图片 ![alt](src)
  const mdLinkRe = /(!?)\[([^\]\n]{1,160})\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdLinkRe.exec(scrubbed)) !== null) {
    if (match[1] === '!') continue;
    pushIfInternal(match[3], match[2]);
  }

  // 2) 裸生产同域 URL：https://blog.qianxi7988.me/...（仅匹配合法 ASCII URL 字符，不吞入后续中文正文）
  const bareUrlRe = /https?:\/\/(?:www\.)?blog\.qianxi7988\.me\/[A-Za-z0-9\-._~:/?#@!$&'*+,;=%]+/gi;
  while ((match = bareUrlRe.exec(scrubbed)) !== null) {
    const cleanUrl = stripTrailingUrlPunctuation(match[0]);
    pushIfInternal(cleanUrl);
  }

  return citations;
}

/**
 * 清理 AI 回答用于一键复制的干净 Markdown 文本。
 */
export function cleanMarkdownForCopy(content: string): string {
  return (content || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
