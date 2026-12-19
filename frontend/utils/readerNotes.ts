/**
 * 沉浸式科研阅读器偏好 & 本地随文笔记存储 + Obsidian / Notion Markdown 导出工具
 * - 纯前端 localStorage 持久化，零后端写库开销
 * - 支持文章 / 热点双类型按 docKey 独立管理随文推导笔记与划词高亮书签
 * - 导出标准 YAML Frontmatter + Obsidian Callout Markdown (.md)
 */

export type ReaderDocType = 'article' | 'hotspot';
export type ReaderFontSize = 'standard' | 'comfortable' | 'large';
export type ReaderPaperTheme = 'default' | 'sepia' | 'oled';
export type ReaderNoteKind = 'note' | 'quote';

export interface ReaderPreferences {
  fontSize: ReaderFontSize;
  paperTheme: ReaderPaperTheme;
}

export interface ReaderNoteItem {
  id: string;
  kind: ReaderNoteKind;
  content: string;
  quote?: string;
  heading?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ObsidianExportMeta {
  title: string;
  docType: ReaderDocType;
  docId: number;
  url: string;
  category?: string | null;
  tags?: string[];
  summary?: string | null;
  exportedAt?: string;
}

export const READER_PREFS_STORAGE_KEY = 'devlog_reader_prefs_v1';
export const READER_NOTES_STORAGE_KEY = 'devlog_reader_notes_v1';

export const DEFAULT_READER_PREFS: ReaderPreferences = {
  fontSize: 'standard',
  paperTheme: 'default',
};

const VALID_FONT_SIZES = new Set<ReaderFontSize>(['standard', 'comfortable', 'large']);
const VALID_PAPER_THEMES = new Set<ReaderPaperTheme>(['default', 'sepia', 'oled']);

export function makeReaderDocKey(docType: ReaderDocType, docId: number): string {
  return `${docType}:${docId}`;
}

export function readReaderPrefs(): ReaderPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_READER_PREFS };
  try {
    const raw = window.localStorage.getItem(READER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_READER_PREFS };
    const parsed = JSON.parse(raw) as Partial<ReaderPreferences> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_READER_PREFS };
    return {
      fontSize: VALID_FONT_SIZES.has(parsed.fontSize as ReaderFontSize)
        ? (parsed.fontSize as ReaderFontSize)
        : DEFAULT_READER_PREFS.fontSize,
      paperTheme: VALID_PAPER_THEMES.has(parsed.paperTheme as ReaderPaperTheme)
        ? (parsed.paperTheme as ReaderPaperTheme)
        : DEFAULT_READER_PREFS.paperTheme,
    };
  } catch {
    return { ...DEFAULT_READER_PREFS };
  }
}

export function writeReaderPrefs(prefs: ReaderPreferences): ReaderPreferences {
  const normalized: ReaderPreferences = {
    fontSize: VALID_FONT_SIZES.has(prefs.fontSize) ? prefs.fontSize : DEFAULT_READER_PREFS.fontSize,
    paperTheme: VALID_PAPER_THEMES.has(prefs.paperTheme) ? prefs.paperTheme : DEFAULT_READER_PREFS.paperTheme,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(READER_PREFS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage quota errors
    }
  }
  return normalized;
}

type NotesStore = Record<string, ReaderNoteItem[]>;

function readAllNotesStore(): NotesStore {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(READER_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const store: NotesStore = {};
    for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(val)) continue;
      store[k] = val.filter(
        (item): item is ReaderNoteItem =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ReaderNoteItem).id === 'string' &&
          ((item as ReaderNoteItem).kind === 'note' || (item as ReaderNoteItem).kind === 'quote') &&
          typeof (item as ReaderNoteItem).content === 'string',
      );
    }
    return store;
  } catch {
    return {};
  }
}

function writeAllNotesStore(store: NotesStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(READER_NOTES_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

function generateNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function readDocNotes(docType: ReaderDocType, docId: number): ReaderNoteItem[] {
  const store = readAllNotesStore();
  return store[makeReaderDocKey(docType, docId)] || [];
}

export function addDocNote(
  docType: ReaderDocType,
  docId: number,
  input: {
    kind: ReaderNoteKind;
    content: string;
    quote?: string;
    heading?: string;
  },
): ReaderNoteItem[] {
  const trimmedContent = (input.content || '').trim();
  const trimmedQuote = (input.quote || '').trim();
  if (input.kind === 'note' && !trimmedContent) {
    return readDocNotes(docType, docId);
  }
  if (input.kind === 'quote' && !trimmedQuote && !trimmedContent) {
    return readDocNotes(docType, docId);
  }

  const now = new Date().toISOString();
  const nextItem: ReaderNoteItem = {
    id: generateNoteId(),
    kind: input.kind,
    content: trimmedContent,
    ...(trimmedQuote ? { quote: trimmedQuote } : {}),
    ...(input.heading?.trim() ? { heading: input.heading.trim() } : {}),
    createdAt: now,
    updatedAt: now,
  };

  const store = readAllNotesStore();
  const key = makeReaderDocKey(docType, docId);
  const updated = [nextItem, ...(store[key] || [])];
  store[key] = updated;
  writeAllNotesStore(store);
  return updated;
}

export function updateDocNote(
  docType: ReaderDocType,
  docId: number,
  noteId: string,
  content: string,
): ReaderNoteItem[] {
  const store = readAllNotesStore();
  const key = makeReaderDocKey(docType, docId);
  const existing = store[key] || [];
  const now = new Date().toISOString();
  const updated = existing.map((item) =>
    item.id === noteId
      ? { ...item, content: content.trim(), updatedAt: now }
      : item,
  );
  store[key] = updated;
  writeAllNotesStore(store);
  return updated;
}

export function deleteDocNote(
  docType: ReaderDocType,
  docId: number,
  noteId: string,
): ReaderNoteItem[] {
  const store = readAllNotesStore();
  const key = makeReaderDocKey(docType, docId);
  const existing = store[key] || [];
  const updated = existing.filter((item) => item.id !== noteId);
  if (updated.length > 0) {
    store[key] = updated;
  } else {
    delete store[key];
  }
  writeAllNotesStore(store);
  return updated;
}

export function clearDocNotes(docType: ReaderDocType, docId: number): ReaderNoteItem[] {
  const store = readAllNotesStore();
  delete store[makeReaderDocKey(docType, docId)];
  writeAllNotesStore(store);
  return [];
}

function escapeYamlScalar(value: string): string {
  const clean = (value || '').replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
  return `"${clean}"`;
}

function formatReadableTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return iso;
  }
}

/**
 * 构造兼容 Obsidian / Notion 的结构化研究笔记 Markdown（含 YAML Frontmatter、原文链接、高亮摘录与个人批注）。
 */
export function buildObsidianMarkdown(
  meta: ObsidianExportMeta,
  notes: readonly ReaderNoteItem[],
): string {
  const exportedAt = meta.exportedAt || new Date().toISOString();
  const cleanTags = Array.from(
    new Set(
      (meta.tags || [])
        .map((t) => String(t || '').trim().replace(/^#+/, ''))
        .filter(Boolean),
    ),
  );

  const frontmatterLines = [
    '---',
    `title: ${escapeYamlScalar(meta.title)}`,
    `source_url: ${escapeYamlScalar(meta.url)}`,
    `source_type: ${escapeYamlScalar(meta.docType)}`,
    `source_id: ${meta.docId}`,
    ...(meta.category ? [`category: ${escapeYamlScalar(meta.category)}`] : []),
    ...(cleanTags.length > 0
      ? ['tags:', ...cleanTags.map((tag) => `  - ${escapeYamlScalar(tag)}`)]
      : ['tags: []']),
    `exported_at: ${escapeYamlScalar(exportedAt)}`,
    `note_count: ${notes.length}`,
    '---',
  ];

  const quotes = notes.filter((n) => n.kind === 'quote');
  const thoughts = notes.filter((n) => n.kind === 'note');

  const bodyLines: string[] = [
    '',
    `# ${meta.title}`,
    '',
    `> [!info] 文献信息`,
    `> - 原文链接：[${meta.title}](${meta.url})`,
    ...(meta.category ? [`> - 所属领域：${meta.category}`] : []),
    ...(cleanTags.length > 0 ? [`> - 技术标签：${cleanTags.map((t) => `#${t}`).join(' ')}`] : []),
    `> - 导出时间：${formatReadableTimestamp(exportedAt)}`,
  ];

  if (meta.summary?.trim()) {
    bodyLines.push('', '## 核心摘要', '', meta.summary.trim());
  }

  if (quotes.length > 0) {
    bodyLines.push('', '## 高亮摘录', '');
    quotes.forEach((item, idx) => {
      const headingLabel = item.heading ? ` · ${item.heading}` : '';
      bodyLines.push(`### 摘录 ${idx + 1}${headingLabel}`);
      if (item.quote) {
        bodyLines.push('> [!quote]');
        item.quote.split(/\r?\n/).forEach((line) => {
          bodyLines.push(`> ${line}`);
        });
      }
      if (item.content) {
        bodyLines.push('', `**批注**：${item.content}`);
      }
      bodyLines.push('', `*记录于 ${formatReadableTimestamp(item.createdAt)}*`, '');
    });
  }

  if (thoughts.length > 0) {
    bodyLines.push('', '## 个人推导与随文批注', '');
    thoughts.forEach((item, idx) => {
      const headingLabel = item.heading ? ` · ${item.heading}` : '';
      bodyLines.push(`### 笔记 ${idx + 1}${headingLabel}`, '', item.content, '', `*记录于 ${formatReadableTimestamp(item.createdAt)}*`, '');
    });
  }

  if (quotes.length === 0 && thoughts.length === 0) {
    bodyLines.push('', '## 研究笔记', '', '*暂无个人批注，可在此补充你的推导与复现记录。*', '');
  }

  return `${frontmatterLines.join('\n')}\n${bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

export function buildExportFilename(title: string, docType: ReaderDocType, docId: number): string {
  const slug = (title || 'notes')
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  return `notes-${docType}-${docId}${slug ? `-${slug}` : ''}.md`;
}

export function downloadMarkdownFile(filename: string, content: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  } catch {
    return false;
  }
}

const TAG_PLACEHOLDERS = new Set(['无', '无标签', '暂无标签', '-', 'none', 'null', 'n/a']);

/**
 * 客户端兜底合并热点规范技术标签（与后端 _merged_topic_tags 保持一致，兼容历史静态物化 JSON）。
 */
export function resolveDisplayHotspotTags(hotspot: {
  tags?: string[] | null;
  topic_tag?: string | null;
  primary_category?: string | null;
  key_points_json?: Record<string, unknown> | null;
}): string[] {
  const candidates: string[] = [];

  for (const tag of hotspot.tags || []) {
    if (tag) candidates.push(String(tag));
  }

  const kp = hotspot.key_points_json;
  if (kp && typeof kp === 'object') {
    for (const field of ['tags', 'keywords']) {
      const raw = kp[field];
      if (Array.isArray(raw)) {
        raw.forEach((v) => {
          if (v) candidates.push(String(v));
        });
      } else if (typeof raw === 'string' && raw.trim()) {
        raw.split(/[,，]/).forEach((part) => {
          if (part.trim()) candidates.push(part.trim());
        });
      }
    }
  }

  if (hotspot.topic_tag) {
    candidates.push(String(hotspot.topic_tag));
  }

  const seen = new Set<string>();
  let merged: string[] = [];
  for (const item of candidates) {
    const cleaned = item.trim().replace(/^#+/, '').trim();
    if (!cleaned || TAG_PLACEHOLDERS.has(cleaned.toLowerCase())) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cleaned);
  }

  if (merged.length > 1) {
    const filtered = merged.filter((t) => t.toLowerCase() !== 'ai');
    if (filtered.length > 0) merged = filtered;
  }

  if (merged.length === 0 && hotspot.primary_category) {
    const fallback = hotspot.primary_category.trim();
    if (fallback && !TAG_PLACEHOLDERS.has(fallback.toLowerCase())) {
      merged.push(fallback);
    }
  }

  return merged;
}

const LAB_KEYWORD_RE =
  /(?:强化学习|\brl\b|rlhf|grpo|ppo|dpo|gspo|reward|策略梯度|价值函数|优化器|optimizer|muon|adamw?|sgd|soap|shampoo|学习率|梯度裁剪|推理|inference|kv[\s-]?cache|flash[\s-]?attention|attention|注意力|mla|gqa|moe|speculative|投机采样|量化|quantization|fp8|int4|vllm|sglang|transformer|rope|softmax|token|并行|tensor\s+parallel|prefill|decode)/i;

/**
 * 判断当前文章或热点是否属于强化学习 / 优化器 / 推理架构等适合前往 `/lab` 交互实验的主题。
 */
export function isLabRelevantTopic(input: {
  title?: string | null;
  category?: string | null;
  topicTag?: string | null;
  tags?: readonly string[] | null;
  summary?: string | null;
}): boolean {
  const corpus = [
    input.title || '',
    input.category || '',
    input.topicTag || '',
    ...(input.tags || []),
    input.summary || '',
  ].join(' ');
  return LAB_KEYWORD_RE.test(corpus);
}

/**
 * 构造跳转到极客论坛发起专题思辨的链接（含 ref_type / ref_id / ref_title 参数）。
 */
export function buildForumDiscussionUrl(
  refType: ReaderDocType,
  refId: number,
  refTitle: string,
): string {
  const params = new URLSearchParams({
    ref_type: refType,
    ref_id: String(refId),
    ref_title: refTitle.slice(0, 120),
  });
  return `/forum/new?${params.toString()}`;
}
