/**
 * 学术与工程多格式规范引用生成器
 * - 零外部依赖，纯 TypeScript 实现
 * - 自动从文章/热点元数据、正文或信源中识别 arXiv 编号与 DOI
 * - 支持 7 种规范格式：BibTeX / GB/T 7714-2015 / APA 7th / IEEE / RIS (Zotero) / CSL-JSON (Pandoc/Typst) / Markdown 学术脚注
 * - 支持全局事件 `devlog:open-citation` 跨组件零耦合唤起引用弹窗
 */

export type CitationFormat =
  | 'bibtex'
  | 'gbt7714'
  | 'apa'
  | 'ieee'
  | 'ris'
  | 'csljson'
  | 'markdown';

export type DownloadableCitationFormat = 'bibtex' | 'ris' | 'csljson';

export interface CitationSourceLink {
  source_url?: string | null;
  url?: string | null;
  source_name?: string | null;
  original_title?: string | null;
}

export interface CitationInput {
  title: string;
  type?: 'article' | 'hotspot' | 'paper';
  author?: string | string[] | null;
  authors?: string[] | null;
  publishedAt?: string | null;
  published_at?: string | null;
  date?: string | null;
  url?: string | null;
  id?: number | string;
  slug?: string | null;
  category?: string | null;
  tags?: string[] | null;
  venue?: string | null;
  arxivId?: string | null;
  doi?: string | null;
  summary?: string | null;
  content?: string | null;
  sources?: Array<CitationSourceLink | string> | null;
  accessedAt?: string | null;
}

export interface NormalizedCitationMeta {
  title: string;
  type: 'article' | 'hotspot' | 'paper';
  authors: string[];
  year: string;
  month?: string;
  day?: string;
  publishedDate: string;
  accessedDate: string;
  url: string;
  venue: string;
  arxivId: string | null;
  doi: string | null;
  citeKey: string;
}

export interface GeneratedCitations {
  meta: NormalizedCitationMeta;
  formats: Record<CitationFormat, string>;
}

export const OPEN_CITATION_EVENT = 'devlog:open-citation';
export const DEFAULT_SITE_ORIGIN = 'https://blog.qianxi7988.me';
export const DEFAULT_AUTHOR_NAME = 'QianXi';
export const DEFAULT_VENUE_NAME = 'DevLog';

export const CITATION_FORMAT_META: ReadonlyArray<{
  key: CitationFormat;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    key: 'bibtex',
    label: 'BibTeX',
    shortLabel: 'BibTeX',
    description: 'LaTeX / Overleaf / Zotero / JabRef 通用文献条目（支持 .bib 下载）',
  },
  {
    key: 'gbt7714',
    label: 'GB/T 7714-2015',
    shortLabel: 'GB/T 7714',
    description: '中国国家标准《信息与文献 参考文献著录规则》，适用于中文学位论文与期刊',
  },
  {
    key: 'apa',
    label: 'APA 7th',
    shortLabel: 'APA',
    description: '美国心理学会第七版著者-出版年引用规范',
  },
  {
    key: 'ieee',
    label: 'IEEE',
    shortLabel: 'IEEE',
    description: '电气电子工程师学会标准编号引用格式，适用于顶会与工程论文',
  },
  {
    key: 'ris',
    label: 'RIS (Zotero / EndNote)',
    shortLabel: 'RIS (Zotero)',
    description: '标准 RIS 文献交换格式，100% 兼容 Zotero / EndNote / Mendeley / Paperpile（支持 .ris 下载）',
  },
  {
    key: 'csljson',
    label: 'CSL-JSON (Pandoc / Typst)',
    shortLabel: 'CSL-JSON (Pandoc/Typst)',
    description: 'Citation Style Language 标准 JSON 数组格式，兼容 Pandoc / Quarto / Typst Hayagriva / Zotero（支持 .json 下载）',
  },
  {
    key: 'markdown',
    label: 'Markdown 学术脚注',
    shortLabel: 'Markdown',
    description: '可直接粘贴至技术博客、Obsidian、GitHub Issue 或 RFC 文档的脚注引用',
  },
];

const ARXIV_PATTERNS: RegExp[] = [
  // URL: https://arxiv.org/abs/2502.12345v2 or /pdf/2502.12345.pdf or /html/2502.12345v1
  /arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)(?:\.pdf)?/i,
  // Explicit prefix: arXiv:2502.12345v2 or arXiv: 2502.12345 or arXiv：cs/0601001
  /\barXiv\s*[:：]\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)/i,
];

const DOI_PATTERNS: RegExp[] = [
  // URL: https://doi.org/10.1145/3600006.3613165
  /(?:https?:\/\/)?(?:dx\.)?doi\.org\/(10\.\d{4,9}\/[^\s<>"'`)\]}]+)/i,
  // Explicit prefix: doi: 10.48550/arXiv.2502.12345
  /\bdoi\s*[:：]\s*(10\.\d{4,9}\/[^\s<>"'`)\]}]+)/i,
  // Bare DOI token
  /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/,
];

const MONTH_NAMES_EN = [
  'Jan.',
  'Feb.',
  'Mar.',
  'Apr.',
  'May',
  'Jun.',
  'Jul.',
  'Aug.',
  'Sep.',
  'Oct.',
  'Nov.',
  'Dec.',
];

const MONTH_NAMES_APA = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const BIBTEX_MONTH_ABBR = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

function cleanMatchedDoi(raw: string): string {
  let doi = raw.trim();
  // Trim trailing punctuation commonly attached in prose/markdown
  doi = doi.replace(/[.,;:!?。，；：！？'"`]+$/g, '');
  // Trim unmatched trailing closing parentheses/brackets
  while (doi.endsWith(')') && (doi.match(/\(/g)?.length || 0) < (doi.match(/\)/g)?.length || 0)) {
    doi = doi.slice(0, -1);
  }
  while (doi.endsWith(']') && (doi.match(/\[/g)?.length || 0) < (doi.match(/\]/g)?.length || 0)) {
    doi = doi.slice(0, -1);
  }
  return doi.replace(/[.,;:]+$/g, '');
}

/**
 * 从任意文本片段中提取首个合法 arXiv 编号（如 `2502.12345` 或 `2502.12345v2`）。
 */
export function extractArxivId(text?: string | null): string | null {
  if (!text) return null;
  for (const pattern of ARXIV_PATTERNS) {
    const match = text.match(pattern);
    if (match && match[1]) {
      return match[1].trim().replace(/\.pdf$/i, '');
    }
  }
  return null;
}

/**
 * 从任意文本片段中提取首个合法 DOI（如 `10.1145/3600006.3613165`）。
 */
export function extractDoi(text?: string | null): string | null {
  if (!text) return null;
  for (const pattern of DOI_PATTERNS) {
    const match = text.match(pattern);
    if (match && match[1]) {
      const cleaned = cleanMatchedDoi(match[1]);
      if (/^10\.\d{4,9}\/\S+/.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return null;
}

function collectSearchableTexts(input: CitationInput): string[] {
  const texts: string[] = [];
  if (input.sources && Array.isArray(input.sources)) {
    for (const src of input.sources) {
      if (typeof src === 'string') {
        texts.push(src);
      } else if (src && typeof src === 'object') {
        if (src.source_url) texts.push(src.source_url);
        if (src.url) texts.push(src.url);
        if (src.original_title) texts.push(src.original_title);
      }
    }
  }
  if (input.url) texts.push(input.url);
  if (input.title) texts.push(input.title);
  if (input.summary) texts.push(input.summary);
  if (input.content) texts.push(input.content);
  return texts;
}

function normalizeAuthors(input: CitationInput): string[] {
  const rawList: string[] = [];
  if (Array.isArray(input.authors)) {
    rawList.push(...input.authors);
  }
  if (Array.isArray(input.author)) {
    rawList.push(...input.author);
  } else if (typeof input.author === 'string' && input.author.trim()) {
    // Support comma / Chinese comma / semicolon / ' and ' separated authors
    rawList.push(
      ...input.author
        .split(/\s*(?:,|，|;|；|\band\b|&)\s*/i)
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(clean);
  }
  return deduped.length > 0 ? deduped : [DEFAULT_AUTHOR_NAME];
}

function formatTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateParts(raw?: string | null): {
  year: string;
  month?: string;
  day?: string;
  ymd: string;
} {
  const fallbackYmd = formatTodayYmd();
  if (!raw || !raw.trim()) {
    return {
      year: fallbackYmd.slice(0, 4),
      month: fallbackYmd.slice(5, 7),
      day: fallbackYmd.slice(8, 10),
      ymd: fallbackYmd,
    };
  }

  const trimmed = raw.trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    const year = ymdMatch[1];
    const month = ymdMatch[2].padStart(2, '0');
    const day = ymdMatch[3].padStart(2, '0');
    return { year, month, day, ymd: `${year}-${month}-${day}` };
  }

  const ymMatch = trimmed.match(/^(\d{4})-(\d{1,2})$/);
  if (ymMatch) {
    const year = ymMatch[1];
    const month = ymMatch[2].padStart(2, '0');
    return { year, month, ymd: `${year}-${month}` };
  }

  const yMatch = trimmed.match(/^(\d{4})$/);
  if (yMatch) {
    return { year: yMatch[1], ymd: yMatch[1] };
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const year = String(parsed.getFullYear());
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return { year, month, day, ymd: `${year}-${month}-${day}` };
  }

  return {
    year: fallbackYmd.slice(0, 4),
    month: fallbackYmd.slice(5, 7),
    day: fallbackYmd.slice(8, 10),
    ymd: fallbackYmd,
  };
}

function resolveCanonicalUrl(input: CitationInput): string {
  const raw = (input.url || '').trim();
  if (raw) {
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/')) {
      const origin =
        typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
          ? window.location.origin
          : DEFAULT_SITE_ORIGIN;
      return `${origin}${raw}`;
    }
  }
  const origin =
    typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? window.location.origin
      : DEFAULT_SITE_ORIGIN;

  if (input.id !== undefined && input.id !== null && String(input.id).trim()) {
    const prefix = input.type === 'hotspot' ? '/hotspots/' : '/articles/';
    return `${origin}${prefix}${encodeURIComponent(String(input.id))}`;
  }
  if (input.slug) {
    const prefix = input.type === 'hotspot' ? '/hotspots/' : '/article/';
    return `${origin}${prefix}${encodeURIComponent(input.slug)}`;
  }
  return origin;
}

function slugAscii(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['the', 'and', 'for', 'with', 'from', 'into', 'that'].includes(w))[0] || '';
}

function buildCiteKey(
  authors: string[],
  year: string,
  title: string,
  arxivId: string | null,
  id?: number | string,
): string {
  const firstAuthor = authors[0] || DEFAULT_AUTHOR_NAME;
  // Extract surname (last ASCII word) or fallback to 'qianxi'
  const authorParts = firstAuthor
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const authorSlug = (authorParts.length > 0 ? authorParts[authorParts.length - 1] : 'qianxi')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  const titleToken =
    slugAscii(title) ||
    (arxivId ? `arxiv${arxivId.replace(/[^a-z0-9]/gi, '')}` : '') ||
    (id !== undefined && id !== null ? `post${String(id).replace(/[^a-z0-9]/gi, '')}` : 'devlog');

  return `${authorSlug || 'qianxi'}${year}${titleToken}`.slice(0, 48);
}

function escapeBibtexValue(value: string): string {
  return value
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%#$])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function sanitizeRisValue(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .replace(/[\r\n\u2028\u2029\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectCitationKeywords(input: CitationInput): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (raw?: string | null) => {
    const clean = sanitizeRisValue(raw);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(clean);
  };
  if (Array.isArray(input.tags)) {
    for (const tag of input.tags) {
      push(tag);
    }
  }
  push(input.category);
  return result;
}

function parseNumericDateParts(ymd?: string | null): number[] | null {
  if (!ymd) return null;
  const match = ymd.trim().match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/);
  if (!match) return null;
  const year = Number(match[1]);
  if (!Number.isInteger(year)) return null;
  const parts: number[] = [year];
  if (match[2]) {
    const month = Number(match[2]);
    if (Number.isInteger(month) && month >= 1 && month <= 12) {
      parts.push(month);
      if (match[3]) {
        const day = Number(match[3]);
        if (Number.isInteger(day) && day >= 1 && day <= 31) {
          parts.push(day);
        }
      }
    }
  }
  return parts;
}

function buildRisCitation(meta: NormalizedCitationMeta, input: CitationInput): string {
  const isScholarly = Boolean(meta.arxivId || meta.doi || meta.type === 'paper');
  const lines: string[] = [
    `TY  - ${isScholarly ? 'JOUR' : 'ELEC'}`,
    `ID  - ${sanitizeRisValue(meta.citeKey)}`,
    `TI  - ${sanitizeRisValue(meta.title)}`,
  ];

  for (const author of meta.authors) {
    const cleanAuthor = sanitizeRisValue(author);
    if (cleanAuthor) lines.push(`AU  - ${cleanAuthor}`);
  }

  lines.push(`PY  - ${sanitizeRisValue(meta.year)}`);
  const risDate = sanitizeRisValue(meta.publishedDate.replace(/-/g, '/'));
  if (risDate) {
    lines.push(`DA  - ${risDate}`);
  }
  lines.push('T2  - DevLog AI Research OS');
  if (isScholarly && meta.venue) {
    const cleanVenue = sanitizeRisValue(meta.venue);
    if (cleanVenue) lines.push(`JO  - ${cleanVenue}`);
  }
  if (meta.doi) {
    const cleanDoi = sanitizeRisValue(meta.doi);
    if (cleanDoi) lines.push(`DO  - ${cleanDoi}`);
  }
  if (meta.url) {
    const cleanUrl = sanitizeRisValue(meta.url);
    if (cleanUrl) lines.push(`UR  - ${cleanUrl}`);
  }
  const abstract = sanitizeRisValue(input.summary);
  if (abstract) {
    lines.push(`AB  - ${abstract}`);
  }
  for (const kw of collectCitationKeywords(input)) {
    lines.push(`KW  - ${kw}`);
  }
  if (meta.arxivId) {
    const cleanArxiv = sanitizeRisValue(meta.arxivId);
    if (cleanArxiv) lines.push(`N1  - arXiv:${cleanArxiv}`);
  }
  const accessDate = sanitizeRisValue(meta.accessedDate.replace(/-/g, '/'));
  if (accessDate) {
    lines.push(`Y2  - ${accessDate}`);
  }
  lines.push('ER  - ');
  return lines.join('\n');
}

function buildCslJsonCitation(meta: NormalizedCitationMeta, input: CitationInput): string {
  const isScholarly = Boolean(meta.arxivId || meta.doi || meta.type === 'paper');
  const issuedParts = parseNumericDateParts(meta.publishedDate) || [Number(meta.year)];
  const accessedParts = parseNumericDateParts(meta.accessedDate);
  const abstract = sanitizeRisValue(input.summary);
  const keywords = collectCitationKeywords(input);

  const entry: Record<string, unknown> = {
    id: meta.citeKey,
    type: isScholarly ? 'article-journal' : 'webpage',
    title: meta.title,
    author: meta.authors.map((literal) => ({ literal })),
    issued: { 'date-parts': [issuedParts] },
    'container-title': DEFAULT_VENUE_NAME,
    URL: meta.url,
  };

  if (accessedParts) {
    entry.accessed = { 'date-parts': [accessedParts] };
  }
  if (meta.doi) {
    entry.DOI = meta.doi;
  }
  if (meta.arxivId) {
    entry.note = `arXiv:${meta.arxivId}`;
  }
  if (abstract) {
    entry.abstract = abstract;
  }
  if (keywords.length > 0) {
    entry.keyword = keywords.join(', ');
  }

  return JSON.stringify([entry], null, 2);
}

/**
 * 归一化文章/热点输入，自动提取 arXiv / DOI、作者、日期与 BibTeX CiteKey。
 */
export function normalizeCitationMeta(input: CitationInput): NormalizedCitationMeta {
  const title = (input.title || 'Untitled').replace(/\s+/g, ' ').trim();
  const texts = collectSearchableTexts(input);

  let arxivId: string | null = input.arxivId?.trim() || null;
  if (arxivId) {
    // Allow callers to pass either `2502.12345` or `arXiv:2502.12345` or full URL
    arxivId = extractArxivId(arxivId) || arxivId.replace(/^arXiv\s*[:：]\s*/i, '').trim() || null;
  } else {
    for (const chunk of texts) {
      const hit = extractArxivId(chunk);
      if (hit) {
        arxivId = hit;
        break;
      }
    }
  }

  let doi: string | null = input.doi?.trim() || null;
  if (doi) {
    doi = extractDoi(doi) || cleanMatchedDoi(doi) || null;
  } else {
    for (const chunk of texts) {
      const hit = extractDoi(chunk);
      if (hit) {
        doi = hit;
        break;
      }
    }
  }

  const authors = normalizeAuthors(input);
  const pubParts = parseDateParts(input.publishedAt || input.published_at || input.date);
  const accParts = parseDateParts(input.accessedAt || formatTodayYmd());
  const url = resolveCanonicalUrl(input);
  const type: 'article' | 'hotspot' | 'paper' =
    input.type || (arxivId || doi ? 'paper' : 'article');
  const venue =
    input.venue?.trim() ||
    (arxivId
      ? `arXiv preprint arXiv:${arxivId}`
      : input.category?.trim()
        ? `${DEFAULT_VENUE_NAME} · ${input.category.trim()}`
        : DEFAULT_VENUE_NAME);

  const citeKey = buildCiteKey(authors, pubParts.year, title, arxivId, input.id);

  return {
    title,
    type,
    authors,
    year: pubParts.year,
    month: pubParts.month,
    day: pubParts.day,
    publishedDate: pubParts.ymd,
    accessedDate: accParts.ymd,
    url,
    venue,
    arxivId,
    doi,
    citeKey,
  };
}

function formatGbtAuthors(authors: string[]): string {
  if (authors.length <= 3) return authors.join(', ');
  const hasCjk = /[\u4e00-\u9fff]/.test(authors[0]);
  return `${authors.slice(0, 3).join(', ')}, ${hasCjk ? '等' : 'et al.'}`;
}

function formatIeeeAuthors(authors: string[]): string {
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return `${authors[0]} and ${authors[1]}`;
  if (authors.length <= 6) {
    return `${authors.slice(0, -1).join(', ')}, and ${authors[authors.length - 1]}`;
  }
  return `${authors[0]} et al.`;
}

function formatApaAuthors(authors: string[]): string {
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return `${authors[0]}, & ${authors[1]}`;
  if (authors.length <= 20) {
    return `${authors.slice(0, -1).join(', ')}, & ${authors[authors.length - 1]}`;
  }
  return `${authors.slice(0, 19).join(', ')}, ... ${authors[authors.length - 1]}`;
}

export function formatBibtex(meta: NormalizedCitationMeta): string {
  const isScholarly = Boolean(meta.arxivId || meta.doi || meta.type === 'paper');
  const entryType = isScholarly ? 'article' : 'misc';
  const monthIdx = meta.month ? Number(meta.month) - 1 : -1;
  const bibMonth =
    monthIdx >= 0 && monthIdx < BIBTEX_MONTH_ABBR.length ? BIBTEX_MONTH_ABBR[monthIdx] : null;

  const lines: string[] = [
    `@${entryType}{${meta.citeKey},`,
    `  author       = {${escapeBibtexValue(meta.authors.join(' and '))}},`,
    `  title        = {{${escapeBibtexValue(meta.title)}}},`,
  ];

  if (isScholarly) {
    lines.push(`  journal      = {${escapeBibtexValue(meta.venue)}},`);
  } else {
    lines.push(`  howpublished = {\\url{${meta.url}}},`);
    lines.push(`  publisher    = {${escapeBibtexValue(meta.venue)}},`);
  }

  lines.push(`  year         = {${meta.year}},`);
  if (bibMonth) {
    lines.push(`  month        = ${bibMonth},`);
  }
  if (meta.arxivId) {
    lines.push(`  eprint       = {${meta.arxivId}},`);
    lines.push(`  archivePrefix = {arXiv},`);
  }
  if (meta.doi) {
    lines.push(`  doi          = {${meta.doi}},`);
  }
  lines.push(`  url          = {${meta.url}},`);
  lines.push(`  note         = {Accessed: ${meta.accessedDate}}`);
  lines.push('}');

  return lines.join('\n');
}

export function formatGbt7714(meta: NormalizedCitationMeta): string {
  const authorStr = formatGbtAuthors(meta.authors);
  if (meta.arxivId || meta.doi) {
    const idTail = [
      meta.doi ? `DOI:${meta.doi}` : null,
      meta.url,
    ]
      .filter(Boolean)
      .join('. ');
    return `[1] ${authorStr}. ${meta.title}[J/OL]. ${meta.venue}, ${meta.year} (${meta.publishedDate})[${meta.accessedDate}]. ${idTail}.`;
  }
  return `[1] ${authorStr}. ${meta.title}[EB/OL]. (${meta.publishedDate})[${meta.accessedDate}]. ${meta.url}.`;
}

export function formatIeee(meta: NormalizedCitationMeta): string {
  const authorStr = formatIeeeAuthors(meta.authors);
  const monthIdx = meta.month ? Number(meta.month) - 1 : -1;
  const dateLabel =
    monthIdx >= 0 && monthIdx < MONTH_NAMES_EN.length
      ? `${MONTH_NAMES_EN[monthIdx]} ${meta.year}`
      : meta.year;
  const parts: string[] = [
    `[1] ${authorStr}, "${meta.title}," ${meta.venue}, ${dateLabel}.`,
  ];
  if (meta.doi) {
    parts.push(`doi: ${meta.doi}.`);
  } else if (meta.arxivId) {
    parts.push(`arXiv:${meta.arxivId}.`);
  }
  parts.push(`[Online]. Available: ${meta.url}`);
  return parts.join(' ');
}

export function formatApa7(meta: NormalizedCitationMeta): string {
  const authorStr = formatApaAuthors(meta.authors);
  const monthIdx = meta.month ? Number(meta.month) - 1 : -1;
  let dateSegment = meta.year;
  if (monthIdx >= 0 && monthIdx < MONTH_NAMES_APA.length) {
    const dayNum = meta.day ? Number(meta.day) : NaN;
    dateSegment = Number.isFinite(dayNum)
      ? `${meta.year}, ${MONTH_NAMES_APA[monthIdx]} ${dayNum}`
      : `${meta.year}, ${MONTH_NAMES_APA[monthIdx]}`;
  }
  const tailLink = meta.doi
    ? `https://doi.org/${meta.doi}`
    : meta.arxivId
      ? `https://arxiv.org/abs/${meta.arxivId}`
      : meta.url;
  const extraUrl = tailLink !== meta.url ? ` (${meta.url})` : '';
  return `${authorStr}. (${dateSegment}). ${meta.title}. ${meta.venue}. ${tailLink}${extraUrl}`;
}

export function formatMarkdownFootnote(meta: NormalizedCitationMeta): string {
  const authorStr = formatGbtAuthors(meta.authors);
  const badges: string[] = [`[原文链接](${meta.url})`];
  if (meta.arxivId) {
    badges.push(`[arXiv:${meta.arxivId}](https://arxiv.org/abs/${meta.arxivId})`);
  }
  if (meta.doi) {
    badges.push(`[DOI:${meta.doi}](https://doi.org/${meta.doi})`);
  }
  return `[^${meta.citeKey}]: ${authorStr} (${meta.publishedDate}). *${meta.title}*. ${meta.venue}. ${badges.join(' · ')}`;
}

/**
 * 生成标准 RIS 文献管理格式（兼容 Zotero / EndNote / Mendeley / Paperpile）。
 */
export function formatRisCitation(input: CitationInput): string {
  return buildRisCitation(normalizeCitationMeta(input), input);
}

/**
 * 生成标准 CSL-JSON 数组格式（兼容 Pandoc / Quarto / Typst Hayagriva / Zotero CSL 导入）。
 */
export function formatCslJsonCitation(input: CitationInput): string {
  return buildCslJsonCitation(normalizeCitationMeta(input), input);
}

/**
 * 一次性生成全部 7 种学术/工程引用格式与归一化元信息。
 */
export function generateAllCitations(input: CitationInput): GeneratedCitations {
  const meta = normalizeCitationMeta(input);
  return {
    meta,
    formats: {
      bibtex: formatBibtex(meta),
      gbt7714: formatGbt7714(meta),
      apa: formatApa7(meta),
      ieee: formatIeee(meta),
      ris: buildRisCitation(meta, input),
      csljson: buildCslJsonCitation(meta, input),
      markdown: formatMarkdownFootnote(meta),
    },
  };
}

const CITATION_DOWNLOAD_SPECS: Record<
  DownloadableCitationFormat,
  { ext: string; mime: string }
> = {
  bibtex: { ext: '.bib', mime: 'application/x-bibtex;charset=utf-8' },
  ris: { ext: '.ris', mime: 'application/x-research-info-systems;charset=utf-8' },
  csljson: { ext: '.json', mime: 'application/vnd.citationstyles.csl+json;charset=utf-8' },
};

export function buildBibtexFilename(meta: NormalizedCitationMeta): string {
  const safeKey = (meta.citeKey || 'citation').replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `${safeKey}.bib`;
}

export function buildCitationFilename(
  meta: NormalizedCitationMeta,
  format: DownloadableCitationFormat,
): string {
  const safeKey = (meta.citeKey || 'citation').replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `${safeKey}${CITATION_DOWNLOAD_SPECS[format].ext}`;
}

export function downloadCitationFile(
  filename: string,
  content: string,
  format: DownloadableCitationFormat,
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const spec = CITATION_DOWNLOAD_SPECS[format];
    const blob = new Blob([content], { type: spec.mime });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename.endsWith(spec.ext) ? filename : `${filename}${spec.ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  } catch {
    return false;
  }
}

export function downloadBibtexFile(filename: string, content: string): boolean {
  return downloadCitationFile(filename, content, 'bibtex');
}

/**
 * 跨页面零耦合唤起全局 CitationModal。
 */
export function openCitationModal(input: CitationInput): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<CitationInput>(OPEN_CITATION_EVENT, { detail: input }));
}
