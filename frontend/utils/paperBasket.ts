/**
 * 文献综述篮（Literature Review Basket）核心纯函数与本地持久化模块
 *
 * 能力覆盖：
 * 1. `localStorage['devlog:paper-basket:v1']` 持久化管理（最多 30 篇，自动去重与容错校验）；
 * 2. 一键导出 Overleaf / LaTeX 标准 `.bib` 参考文献合集（复用 `citations.ts` 并保证全局唯一 citation key）；
 * 3. 一键生成 Related Work 文献综述对比 Markdown 表（标题 / ArXiv ID / GitHub 仓库 / 核心结论 / 标签）；
 * 4. 取前 4 篇构造 `/compare?ids=...` 横向比武链接（复用 `comparePresets.ts`）；
 * 5. 构造并派发 `poro-ask` 事件，唤起小魄罗撰写篮内文献的 Related Work 方法演进综述。
 */

import {
  CitationSourceLink,
  DEFAULT_SITE_ORIGIN,
  downloadBibtexFile,
  formatBibtex,
  normalizeCitationMeta,
} from './citations';
import { serializeCompareIdsParam } from './comparePresets';

export const PAPER_BASKET_STORAGE_KEY = 'devlog:paper-basket:v1';
export const PAPER_BASKET_MAX_ITEMS = 30;
export const PAPER_BASKET_COMPARE_LIMIT = 4;

export interface PaperBasketInput {
  id: number;
  title: string;
  slug?: string | null;
  url?: string | null;
  original_title?: string | null;
  summary?: string | null;
  core_takeaway?: string | null;
  arxiv_id?: string | null;
  arxiv_url?: string | null;
  github_url?: string | null;
  github_repo?: string | null;
  hf_url?: string | null;
  hf_repo?: string | null;
  review_score?: number | null;
  category?: string | null;
  tags?: string[] | null;
  topic_date?: string | null;
  published_at?: string | null;
  sources?: CitationSourceLink[] | null;
}

export interface PaperBasketItem {
  id: number;
  title: string;
  slug: string;
  url: string;
  original_title: string | null;
  summary: string;
  core_takeaway: string;
  arxiv_id: string | null;
  arxiv_url: string | null;
  github_url: string | null;
  github_repo: string | null;
  hf_url: string | null;
  hf_repo: string | null;
  review_score: number | null;
  category: string;
  tags: string[];
  topic_date: string | null;
  published_at: string | null;
  sources: CitationSourceLink[];
  added_at: string;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function sanitizeString(val: unknown, maxLen = 400): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeOptionalString(val: unknown, maxLen = 300): string | null {
  const cleaned = sanitizeString(val, maxLen);
  return cleaned || null;
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    const clean = sanitizeString(t, 48);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

function sanitizeSources(raw: unknown): CitationSourceLink[] {
  if (!Array.isArray(raw)) return [];
  const out: CitationSourceLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as CitationSourceLink;
    const sourceUrl = sanitizeOptionalString(rec.source_url || rec.url, 500);
    if (!sourceUrl) continue;
    out.push({
      source_url: sourceUrl,
      source_name: sanitizeOptionalString(rec.source_name, 80),
      original_title: sanitizeOptionalString(rec.original_title, 240),
    });
    if (out.length >= 5) break;
  }
  return out;
}

export function toPaperBasketItem(input: PaperBasketInput): PaperBasketItem {
  const id = Math.trunc(Number(input.id));
  const title = sanitizeString(input.title, 240) || `论文 #${id}`;
  const slug = sanitizeString(input.slug, 160) || `hotspot-${id}`;
  const url = sanitizeString(input.url, 240) || `/hotspots/${id}`;
  const arxivId = sanitizeOptionalString(input.arxiv_id, 48);
  const arxivUrl =
    sanitizeOptionalString(input.arxiv_url, 240) ||
    (arxivId ? `https://arxiv.org/abs/${arxivId}` : null);
  const githubUrl = sanitizeOptionalString(input.github_url, 240);
  const githubRepo = sanitizeOptionalString(input.github_repo, 120);
  const hfUrl = sanitizeOptionalString(input.hf_url, 240);
  const hfRepo = sanitizeOptionalString(input.hf_repo, 120);
  const rawScore = input.review_score;
  const reviewScore =
    typeof rawScore === 'number' && Number.isFinite(rawScore)
      ? Math.max(0, Math.min(100, Math.round(rawScore)))
      : null;

  return {
    id,
    title,
    slug,
    url,
    original_title: sanitizeOptionalString(input.original_title, 260),
    summary: sanitizeString(input.summary, 360),
    core_takeaway: sanitizeString(input.core_takeaway || input.summary, 280),
    arxiv_id: arxivId,
    arxiv_url: arxivUrl,
    github_url: githubUrl,
    github_repo: githubRepo,
    hf_url: hfUrl,
    hf_repo: hfRepo,
    review_score: reviewScore,
    category: sanitizeString(input.category, 32) || 'AI模型',
    tags: sanitizeTags(input.tags),
    topic_date: sanitizeOptionalString(input.topic_date, 32),
    published_at: sanitizeOptionalString(input.published_at, 64),
    sources: sanitizeSources(input.sources),
    added_at: new Date().toISOString(),
  };
}

function normalizeStoredItem(raw: unknown): PaperBasketItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const id = Number(rec.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const base = toPaperBasketItem({
    id,
    title: typeof rec.title === 'string' ? rec.title : '',
    slug: typeof rec.slug === 'string' ? rec.slug : undefined,
    url: typeof rec.url === 'string' ? rec.url : undefined,
    original_title: typeof rec.original_title === 'string' ? rec.original_title : null,
    summary: typeof rec.summary === 'string' ? rec.summary : '',
    core_takeaway: typeof rec.core_takeaway === 'string' ? rec.core_takeaway : '',
    arxiv_id: typeof rec.arxiv_id === 'string' ? rec.arxiv_id : null,
    arxiv_url: typeof rec.arxiv_url === 'string' ? rec.arxiv_url : null,
    github_url: typeof rec.github_url === 'string' ? rec.github_url : null,
    github_repo: typeof rec.github_repo === 'string' ? rec.github_repo : null,
    hf_url: typeof rec.hf_url === 'string' ? rec.hf_url : null,
    hf_repo: typeof rec.hf_repo === 'string' ? rec.hf_repo : null,
    review_score: typeof rec.review_score === 'number' ? rec.review_score : null,
    category: typeof rec.category === 'string' ? rec.category : 'AI模型',
    tags: Array.isArray(rec.tags) ? (rec.tags as string[]) : [],
    topic_date: typeof rec.topic_date === 'string' ? rec.topic_date : null,
    published_at: typeof rec.published_at === 'string' ? rec.published_at : null,
    sources: Array.isArray(rec.sources) ? (rec.sources as CitationSourceLink[]) : [],
  });
  if (typeof rec.added_at === 'string' && rec.added_at.trim()) {
    base.added_at = rec.added_at.trim().slice(0, 64);
  }
  return base;
}

export function loadPaperBasket(storage?: StorageLike | null): PaperBasketItem[] {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return [];
  try {
    const raw = store.getItem(PAPER_BASKET_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<number>();
    const out: PaperBasketItem[] = [];
    for (const entry of parsed) {
      const normalized = normalizeStoredItem(entry);
      if (!normalized || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      out.push(normalized);
      if (out.length >= PAPER_BASKET_MAX_ITEMS) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function savePaperBasket(
  items: ReadonlyArray<PaperBasketItem>,
  storage?: StorageLike | null,
): boolean {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return false;
  try {
    const trimmed = items.slice(0, PAPER_BASKET_MAX_ITEMS);
    if (trimmed.length === 0) {
      store.removeItem(PAPER_BASKET_STORAGE_KEY);
    } else {
      store.setItem(PAPER_BASKET_STORAGE_KEY, JSON.stringify(trimmed));
    }
    return true;
  } catch {
    return false;
  }
}

export function addToPaperBasket(
  current: ReadonlyArray<PaperBasketItem>,
  input: PaperBasketInput,
): { items: PaperBasketItem[]; added: boolean; limitReached: boolean } {
  const id = Math.trunc(Number(input.id));
  if (!Number.isInteger(id) || id <= 0) {
    return { items: [...current], added: false, limitReached: false };
  }
  if (current.some((it) => it.id === id)) {
    return { items: [...current], added: false, limitReached: false };
  }
  if (current.length >= PAPER_BASKET_MAX_ITEMS) {
    return { items: [...current], added: false, limitReached: true };
  }
  return {
    items: [...current, toPaperBasketItem(input)],
    added: true,
    limitReached: false,
  };
}

export function removeFromPaperBasket(
  current: ReadonlyArray<PaperBasketItem>,
  id: number,
): PaperBasketItem[] {
  return current.filter((it) => it.id !== id);
}

export function togglePaperBasketItem(
  current: ReadonlyArray<PaperBasketItem>,
  input: PaperBasketInput,
): { items: PaperBasketItem[]; inBasket: boolean; limitReached: boolean } {
  if (current.some((it) => it.id === input.id)) {
    return {
      items: removeFromPaperBasket(current, input.id),
      inBasket: false,
      limitReached: false,
    };
  }
  const res = addToPaperBasket(current, input);
  return {
    items: res.items,
    inBasket: res.added,
    limitReached: res.limitReached,
  };
}

export function clearPaperBasket(storage?: StorageLike | null): PaperBasketItem[] {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (store) {
    try {
      store.removeItem(PAPER_BASKET_STORAGE_KEY);
    } catch {
      // ignore storage failure
    }
  }
  return [];
}

/**
 * 为批量导出的 BibTeX 条目分配全局唯一、Overleaf 合法的 citation key。
 */
export function resolveUniqueBibtexKey(
  baseKey: string,
  usedKeys: Set<string>,
  itemId: number,
  arxivId?: string | null,
): string {
  const cleanBase =
    baseKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44) || `devlog${itemId}`;
  if (!usedKeys.has(cleanBase)) {
    usedKeys.add(cleanBase);
    return cleanBase;
  }

  if (arxivId) {
    const arxivSuffix = arxivId.replace(/[^a-zA-Z0-9]/g, '').slice(-5);
    const withArxiv = `${cleanBase}_${arxivSuffix}`.slice(0, 52);
    if (!usedKeys.has(withArxiv)) {
      usedKeys.add(withArxiv);
      return withArxiv;
    }
  }

  const withId = `${cleanBase}_p${itemId}`.slice(0, 52);
  if (!usedKeys.has(withId)) {
    usedKeys.add(withId);
    return withId;
  }

  let seq = 2;
  while (usedKeys.has(`${cleanBase}_${seq}`)) {
    seq += 1;
  }
  const fallback = `${cleanBase}_${seq}`;
  usedKeys.add(fallback);
  return fallback;
}

export interface BasketBibtexExportResult {
  content: string;
  keys: string[];
  count: number;
}

/**
 * 将综述篮内全部论文批量生成无重复 citation key 的标准 Overleaf BibTeX 合集。
 */
export function exportBasketBibtexWithKeys(
  items: ReadonlyArray<PaperBasketItem>,
  accessedAt?: string,
): BasketBibtexExportResult {
  if (items.length === 0) {
    return { content: '', keys: [], count: 0 };
  }

  const usedKeys = new Set<string>();
  const keys: string[] = [];
  const entries: string[] = [];

  for (const paper of items) {
    const sourceLinks: CitationSourceLink[] = [
      ...(paper.sources || []),
      ...(paper.arxiv_url ? [{ source_url: paper.arxiv_url, source_name: 'arXiv' }] : []),
      ...(paper.github_url ? [{ source_url: paper.github_url, source_name: 'GitHub' }] : []),
    ];
    const meta = normalizeCitationMeta({
      title: paper.original_title || paper.title,
      type: paper.arxiv_id ? 'paper' : 'hotspot',
      id: paper.id,
      slug: paper.slug,
      url: paper.url || `/hotspots/${paper.id}`,
      publishedAt: paper.published_at || paper.topic_date || undefined,
      category: paper.category,
      arxivId: paper.arxiv_id || undefined,
      summary: paper.core_takeaway || paper.summary,
      sources: sourceLinks,
      accessedAt,
    });
    const uniqueKey = resolveUniqueBibtexKey(
      meta.citeKey,
      usedKeys,
      paper.id,
      meta.arxivId || paper.arxiv_id,
    );
    keys.push(uniqueKey);
    entries.push(formatBibtex({ ...meta, citeKey: uniqueKey }));
  }

  const headerDate = (accessedAt || new Date().toISOString()).slice(0, 10);
  const header = [
    `% DevLog Literature Review Basket — ${entries.length} entries`,
    `% Exported: ${headerDate} | Compatible with Overleaf / LaTeX / Zotero / JabRef`,
    `% Cite keys: ${keys.join(', ')}`,
    '',
  ].join('\n');

  return {
    content: `${header}${entries.join('\n\n')}\n`,
    keys,
    count: entries.length,
  };
}

export function exportBasketBibtex(
  items: ReadonlyArray<PaperBasketItem>,
  accessedAt?: string,
): string {
  return exportBasketBibtexWithKeys(items, accessedAt).content;
}

export function buildBasketBibtexFilename(count: number, dateStr?: string): string {
  const ymd = (dateStr || new Date().toISOString().slice(0, 10)).replace(/[^0-9]/g, '').slice(0, 8);
  const safeCount = Math.max(1, Math.trunc(count));
  return `devlog-related-work-${safeCount}papers-${ymd || 'export'}.bib`;
}

export function downloadBasketBibtex(
  items: ReadonlyArray<PaperBasketItem>,
  filename?: string,
): boolean {
  if (items.length === 0) return false;
  const content = exportBasketBibtex(items);
  if (!content) return false;
  return downloadBibtexFile(filename || buildBasketBibtexFilename(items.length), content);
}

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, '\\|').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
}

function resolveCanonicalPaperUrl(paper: PaperBasketItem): string {
  const raw = (paper.url || `/hotspots/${paper.id}`).trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  const origin =
    typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? window.location.origin
      : DEFAULT_SITE_ORIGIN;
  return `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

/**
 * 一键生成 Related Work 文献综述对比 Markdown 表格
 * 列：# | 标题 | ArXiv ID | GitHub 仓库 | 核心结论 | 标签
 */
export function exportBasketRelatedWorkMarkdown(items: ReadonlyArray<PaperBasketItem>): string {
  if (items.length === 0) return '';

  const withCode = items.filter((it) => Boolean(it.github_url)).length;
  const withArxiv = items.filter((it) => Boolean(it.arxiv_id)).length;
  const lines: string[] = [
    `# Related Work 文献综述对比表（共 ${items.length} 篇）`,
    '',
    `> 收录自 DevLog 前沿论文与开源代码库 · ArXiv 预印本 ${withArxiv}/${items.length} 篇 · 附 GitHub 开源代码 ${withCode}/${items.length} 篇`,
    '',
    '| # | 标题 | ArXiv ID | GitHub 仓库 | 核心结论 | 标签 |',
    '| :---: | :--- | :--- | :--- | :--- | :--- |',
  ];

  items.forEach((paper, idx) => {
    const canonicalUrl = resolveCanonicalPaperUrl(paper);
    const titleDisplay = paper.original_title && paper.original_title !== paper.title
      ? `[${escapeMdCell(paper.title)}](${canonicalUrl}) (${escapeMdCell(paper.original_title)})`
      : `[${escapeMdCell(paper.title)}](${canonicalUrl})`;

    const arxivCell = paper.arxiv_id
      ? `[arXiv:${escapeMdCell(paper.arxiv_id)}](${paper.arxiv_url || `https://arxiv.org/abs/${paper.arxiv_id}`})`
      : '—';

    const githubCell = paper.github_url
      ? `[${escapeMdCell(paper.github_repo || 'GitHub')}](${paper.github_url})`
      : '—';

    const takeawayCell = escapeMdCell(paper.core_takeaway || paper.summary || '详见站内深度精读');
    const tagsCell =
      paper.tags.length > 0
        ? paper.tags
            .slice(0, 5)
            .map((t) => `\`${escapeMdCell(t)}\``)
            .join(' ')
        : `\`${escapeMdCell(paper.category || 'AI')}\``;

    lines.push(
      `| ${idx + 1} | ${titleDisplay} | ${arxivCell} | ${githubCell} | ${takeawayCell} | ${tagsCell} |`,
    );
  });

  lines.push('');
  return lines.join('\n');
}

/**
 * 取篮内前 4 篇构造 `/compare?ids=h:...,h:...` 横向比武路径。
 */
export function buildBasketComparePath(items: ReadonlyArray<PaperBasketItem>): string {
  const sliced = items.slice(0, PAPER_BASKET_COMPARE_LIMIT).map((it) => `h:${it.id}`);
  const serialized = serializeCompareIdsParam(sliced);
  return serialized ? `/compare?ids=${serialized}` : '/compare';
}

/**
 * 构造发送给小魄罗（`poro-ask`）的 Related Work 方法演进综述提示词。
 */
export function buildBasketPoroPrompt(items: ReadonlyArray<PaperBasketItem>): string {
  if (items.length === 0) return '';

  const detailed = items.slice(0, 15);
  const bulletList = detailed.map((paper, idx) => {
    const metaParts: string[] = [];
    if (paper.arxiv_id) metaParts.push(`arXiv:${paper.arxiv_id}`);
    if (paper.github_repo) metaParts.push(`GitHub:${paper.github_repo}`);
    if (typeof paper.review_score === 'number') metaParts.push(`审稿${paper.review_score}分`);
    if (paper.tags.length > 0) metaParts.push(`标签:${paper.tags.slice(0, 4).join('/')}`);
    const metaSuffix = metaParts.length > 0 ? ` [${metaParts.join(' | ')}]` : '';
    const takeaway = paper.core_takeaway ? `\n   核心结论：${paper.core_takeaway}` : '';
    return `${idx + 1}. 《${paper.title}》${metaSuffix}${takeaway}`;
  });

  const overflowNote =
    items.length > detailed.length
      ? `\n（综述篮共 ${items.length} 篇，以上列出前 ${detailed.length} 篇核心文献。）`
      : '';

  return [
    `请基于我文献综述篮中的以下 ${items.length} 篇前沿论文，帮我撰写一份学术级的 Related Work 方法演进综述：`,
    '',
    ...bulletList,
    overflowNote,
    '',
    '请按以下结构输出：',
    '1. **方法演进脉络与分类树**：按核心技术路线/范式对这组文献分组，梳理每代方法解决的瓶颈；',
    '2. **横向架构与工程取舍**：对比各方案的复杂度、显存/推理开销及开源复现成熟度；',
    '3. **可直接引用的 Related Work 段落草稿**：给出凝练连贯的学术综述段落，并指出当前尚未完全解决的开放研究问题。',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export function dispatchBasketPoroAsk(items: ReadonlyArray<PaperBasketItem>): string | null {
  const question = buildBasketPoroPrompt(items);
  if (!question) return null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
  }
  return question;
}
