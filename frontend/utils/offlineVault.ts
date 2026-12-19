/**
 * DevLog 离线飞行阅读仓（Offline Reading Vault）核心引擎
 *
 * 设计原则：
 * - Cache Storage（namespace: devlog-offline-vault-v1）存正文 JSON + 站内配图，
 *   localStorage 仅存轻量化元数据索引（devlog:offline-vault:index:v1），避免撑爆 5MB localStorage 配额。
 * - 若运行在无 Cache Storage 环境（如非 HTTPS 预览或隐私受限容器），自动降级到受控 localStorage 内容槽。
 * - 同时将原始详情写入 /content/{articles|hotspots}/{id}.json 与 /api/v1/{articles|hotspots}/{id}，
 *   与 public/sw.js 的 Network-First + VAULT_CACHE 回退无缝联动，实现全站断网直读。
 */
import { getArticleFast, type Article } from '../api/articles';
import {
  getHotspotDetailFast,
  type HotTopicDetail,
  type LearningPath,
} from '../api/hotspots';

export const OFFLINE_VAULT_CACHE_NAME = 'devlog-offline-vault-v1';
export const OFFLINE_VAULT_INDEX_KEY = 'devlog:offline-vault:index:v1';
export const OFFLINE_VAULT_FALLBACK_PREFIX = 'devlog:offline-vault:payload:v1:';
export const OFFLINE_VAULT_EVENT = 'devlog:open-offline-vault';
export const OFFLINE_VAULT_CHANGED_EVENT = 'devlog:offline-vault-changed';

export type OfflineVaultItemKind = 'article' | 'hotspot';

export interface OfflineVaultItemMeta {
  key: string;
  kind: OfflineVaultItemKind;
  id: number;
  title: string;
  slug?: string;
  summary?: string;
  category?: string;
  seriesKey?: string | null;
  seriesTitle?: string | null;
  lessonOrder?: number | null;
  publishedAt?: string | null;
  savedAt: string;
  sizeBytes: number;
  imageUrls: string[];
  routePath: string;
  cacheUrls: string[];
}

export interface OfflineVaultSourceRef {
  name?: string;
  title?: string;
  url?: string;
}

export interface OfflineVaultPayload {
  meta: OfflineVaultItemMeta;
  summary?: string;
  contentMd?: string;
  renderedHtml?: string | null;
  tags?: string[];
  sources?: OfflineVaultSourceRef[];
}

export interface SaveVaultItemInput {
  kind: OfflineVaultItemKind;
  id: number;
  title?: string;
  slug?: string;
  summary?: string;
  category?: string;
  contentMd?: string;
  renderedHtml?: string | null;
  seriesKey?: string | null;
  seriesTitle?: string | null;
  lessonOrder?: number | null;
  publishedAt?: string | null;
  tags?: string[];
  sources?: OfflineVaultSourceRef[];
  /** 可选：若调用方已拿到完整对象，可跳过二次网络拉取 */
  skipFetchIfContentPresent?: boolean;
}

export interface OpenOfflineVaultEventDetail {
  /** 支持嵌套 item 或扁平字段（兼容不同调用方） */
  item?: SaveVaultItemInput & { autoSave?: boolean };
  kind?: OfflineVaultItemKind;
  type?: OfflineVaultItemKind;
  id?: number;
  title?: string;
  slug?: string;
  summary?: string;
  category?: string;
  contentMd?: string;
  renderedHtml?: string | null;
  seriesKey?: string | null;
  seriesTitle?: string | null;
  lessonOrder?: number | null;
  publishedAt?: string | null;
  autoSave?: boolean;
  trackKey?: string;
  tab?: 'vault' | 'packs' | 'quick';
}

export interface CurriculumPackProgress {
  seriesKey: string;
  seriesTitle: string;
  total: number;
  completed: number;
  failed: number;
  currentTitle?: string;
}

export interface OfflineVaultStats {
  count: number;
  articleCount: number;
  hotspotCount: number;
  totalBytes: number;
  tracksCount: number;
  trackCounts: Record<string, number>;
}

export type OfflineVaultKindFilter = 'all' | OfflineVaultItemKind;

export interface StorageQuotaSnapshot {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
  usagePercent: number;
  vaultSharePercent: number;
}

export interface OfflineVaultSearchMatch {
  item: OfflineVaultItemMeta;
  matchedIn: 'title' | 'meta' | 'summary' | 'content' | 'all';
  snippet?: string;
}

export interface ExportVaultResult {
  ok: boolean;
  filename: string;
  content: string;
  mimeType: string;
  bytes: number;
}

/** 离线时兜底展示的一期 5 条 AI 教学专栏元信息（联网时以 /api/v1/hotspots/paths 实时数据为准） */
export const FALLBACK_CURRICULUM_TRACKS: ReadonlyArray<
  Pick<LearningPath, 'series_key' | 'title' | 'subtitle' | 'total_lessons' | 'primary_category'>
> = [
  {
    series_key: 'embodied-zero-to-vla',
    title: '具身智能从零到 VLA',
    subtitle: '从刚体控制、策略学习到视觉-语言-动作大模型',
    total_lessons: 12,
    primary_category: '前沿技术',
  },
  {
    series_key: 'agent-engineering',
    title: 'AI Agent 工程实战体系',
    subtitle: '工具调用、长程记忆、多智能体编排与沙箱安全',
    total_lessons: 12,
    primary_category: 'AI开发',
  },
  {
    series_key: 'llm-arch-inference',
    title: '大模型架构与高效推理',
    subtitle: 'MLA / MoE / FlashAttention / 量化与推理引擎优化',
    total_lessons: 11,
    primary_category: 'AI基础设施',
  },
  {
    series_key: 'rl-post-training',
    title: '强化学习与大模型后训练',
    subtitle: 'RLHF、PPO、DPO、GRPO 与可验证奖励推理演进',
    total_lessons: 11,
    primary_category: 'AI模型',
  },
  {
    series_key: 'multimodal-world-models',
    title: '多模态与世界模型演进',
    subtitle: '跨模态对齐、视频生成、DiT 与物理世界建模',
    total_lessons: 10,
    primary_category: 'AI模型',
  },
];

const MAX_MIRRORED_IMAGES_PER_ITEM = 8;

export function makeVaultKey(kind: OfflineVaultItemKind, id: number): string {
  return `${kind}:${Math.floor(Number(id) || 0)}`;
}

export function getVaultPayloadUrl(kind: OfflineVaultItemKind, id: number): string {
  return `/__offline_vault__/${kind}/${Math.floor(Number(id) || 0)}.json`;
}

export function getRoutePathForItem(kind: OfflineVaultItemKind, id: number): string {
  return kind === 'article' ? `/articles/${id}` : `/hotspots/${id}`;
}

export function estimateByteSize(value: string): number {
  if (!value) return 0;
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(value).byteLength;
    }
  } catch {
    // fallback below
  }
  return value.length * 2;
}

export function formatBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 从 Markdown / HTML 中提取值得随正文一起离线缓存的站内配图路径
 * （仅限同源 /uploads/mirror/*、/figures/*、/uploads/*，绝不拉取不可控外链）。
 */
export function extractCacheableAssetUrls(text?: string | null): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const regex = /(?:src=["']|\]\()((?:\/(?:uploads\/mirror|figures|uploads)\/[^"')\s?#]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const candidate = match[1]?.trim();
    if (candidate && candidate.startsWith('/') && !candidate.startsWith('//')) {
      found.add(candidate);
      if (found.size >= MAX_MIRRORED_IMAGES_PER_ITEM) break;
    }
  }
  return Array.from(found);
}

function hasCacheStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.caches !== 'undefined' && typeof window.caches.open === 'function';
  } catch {
    return false;
  }
}

function isValidMeta(raw: unknown): raw is OfflineVaultItemMeta {
  if (!raw || typeof raw !== 'object') return false;
  const item = raw as Partial<OfflineVaultItemMeta>;
  return (
    (item.kind === 'article' || item.kind === 'hotspot') &&
    typeof item.id === 'number' &&
    Number.isInteger(item.id) &&
    item.id > 0 &&
    typeof item.title === 'string' &&
    item.title.trim().length > 0 &&
    typeof item.key === 'string'
  );
}

export function readVaultIndex(): OfflineVaultItemMeta[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(OFFLINE_VAULT_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const dedup = new Map<string, OfflineVaultItemMeta>();
    for (const entry of parsed) {
      if (!isValidMeta(entry)) continue;
      dedup.set(entry.key, {
        ...entry,
        imageUrls: Array.isArray(entry.imageUrls) ? entry.imageUrls : [],
        cacheUrls: Array.isArray(entry.cacheUrls) ? entry.cacheUrls : [],
        routePath: entry.routePath || getRoutePathForItem(entry.kind, entry.id),
        sizeBytes: Math.max(0, Number(entry.sizeBytes) || 0),
        savedAt: entry.savedAt || new Date().toISOString(),
      });
    }
    return Array.from(dedup.values()).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch {
    return [];
  }
}

export function writeVaultIndex(items: OfflineVaultItemMeta[]): OfflineVaultItemMeta[] {
  const sorted = [...items].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(OFFLINE_VAULT_INDEX_KEY, JSON.stringify(sorted));
      window.dispatchEvent(
        new CustomEvent(OFFLINE_VAULT_CHANGED_EVENT, { detail: { items: sorted } }),
      );
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
  return sorted;
}

export function isItemInVault(kind: OfflineVaultItemKind, id: number): boolean {
  const key = makeVaultKey(kind, id);
  return readVaultIndex().some((item) => item.key === key);
}

export function getVaultStats(items?: OfflineVaultItemMeta[]): OfflineVaultStats {
  const list = items ?? readVaultIndex();
  let articleCount = 0;
  let hotspotCount = 0;
  let totalBytes = 0;
  const trackCounts: Record<string, number> = {};

  for (const item of list) {
    totalBytes += Math.max(0, Number(item.sizeBytes) || 0);
    if (item.kind === 'article') {
      articleCount += 1;
    } else {
      hotspotCount += 1;
    }
    if (item.seriesKey) {
      trackCounts[item.seriesKey] = (trackCounts[item.seriesKey] || 0) + 1;
    }
  }

  return {
    count: list.length,
    articleCount,
    hotspotCount,
    totalBytes,
    tracksCount: Object.keys(trackCounts).length,
    trackCounts,
  };
}

function buildJsonResponse(data: unknown): Response {
  const body = JSON.stringify(data);
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-DevLog-Offline-Vault': '1',
    },
  });
}

async function cacheInSiteImages(cache: Cache, imageUrls: string[]): Promise<number> {
  let extraBytes = 0;
  for (const imgUrl of imageUrls) {
    try {
      const existing = await cache.match(imgUrl);
      if (existing) {
        const cl = Number(existing.headers.get('content-length') || 0);
        extraBytes += cl > 0 ? cl : 24 * 1024;
        continue;
      }
      const res = await fetch(imgUrl, { method: 'GET', credentials: 'same-origin' });
      if (res && res.ok && res.status === 200) {
        const clone = res.clone();
        const cl = Number(res.headers.get('content-length') || 0);
        await cache.put(imgUrl, clone);
        extraBytes += cl > 0 ? cl : 24 * 1024;
      }
    } catch {
      // 单张配图拉取失败绝不阻断正文离线化
    }
  }
  return extraBytes;
}

/**
 * 将单篇文章或热点（及站内配图）完整存入离线飞行阅读仓。
 */
export async function saveItemToVault(input: SaveVaultItemInput): Promise<OfflineVaultItemMeta> {
  const id = Math.floor(Number(input.id) || 0);
  if (id <= 0) {
    throw new Error('无效的内容 ID，无法加入离线阅读仓');
  }

  let rawDetail: Article | HotTopicDetail | null = null;
  let title = (input.title || '').trim();
  let slug = input.slug;
  let summary = input.summary;
  let category = input.category;
  let contentMd = input.contentMd;
  let renderedHtml = input.renderedHtml ?? null;
  let seriesKey = input.seriesKey ?? null;
  let seriesTitle = input.seriesTitle ?? null;
  let lessonOrder = input.lessonOrder ?? null;
  let publishedAt = input.publishedAt ?? null;
  let tags = input.tags;
  let sources = input.sources;

  const hasContent = Boolean((contentMd && contentMd.trim()) || (renderedHtml && renderedHtml.trim()));
  if (!hasContent || !input.skipFetchIfContentPresent) {
    try {
      if (input.kind === 'article') {
        const article = await getArticleFast(id);
        rawDetail = article;
        title = title || article.title;
        slug = slug || article.slug;
        summary = summary || article.summary;
        category = category || article.category;
        contentMd = contentMd || article.content_md;
        renderedHtml = renderedHtml || article.rendered_html || article.content_html || null;
        publishedAt = publishedAt || article.published_at || article.created_at || null;
        tags = tags || (Array.isArray(article.tags) ? article.tags.map((t) => t.name) : []);
      } else {
        const hotspot = await getHotspotDetailFast(id);
        rawDetail = hotspot;
        title = title || hotspot.title;
        slug = slug || hotspot.slug;
        summary = summary || hotspot.summary;
        category = category || hotspot.primary_category;
        contentMd = contentMd || hotspot.analysis_md;
        renderedHtml = renderedHtml || hotspot.rendered_html || null;
        seriesKey = seriesKey ?? hotspot.series_key ?? hotspot.series_info?.series_key ?? null;
        seriesTitle = seriesTitle ?? hotspot.series_title ?? hotspot.series_info?.series_title ?? null;
        lessonOrder = lessonOrder ?? hotspot.lesson_order ?? hotspot.series_info?.current_order ?? null;
        publishedAt = publishedAt || hotspot.published_at || hotspot.topic_date || hotspot.created_at || null;
        tags = tags || (Array.isArray(hotspot.tags) ? hotspot.tags : []);
        sources =
          sources ||
          (Array.isArray(hotspot.sources)
            ? hotspot.sources.map((s) => ({
                name: s.source_name,
                title: s.original_title || s.source_name,
                url: s.source_url,
              }))
            : []);
      }
    } catch (err) {
      if (!hasContent) {
        throw err instanceof Error ? err : new Error('拉取内容失败，请检查网络连接');
      }
    }
  }

  title = title || (input.kind === 'article' ? `原创文章 #${id}` : `AI 热点 #${id}`);
  const key = makeVaultKey(input.kind, id);
  const payloadUrl = getVaultPayloadUrl(input.kind, id);
  const resourcePlural = input.kind === 'article' ? 'articles' : 'hotspots';
  const staticJsonUrl = `/content/${resourcePlural}/${id}.json`;
  const apiJsonUrl = `/api/v1/${resourcePlural}/${id}`;
  const imageUrls = extractCacheableAssetUrls(`${renderedHtml || ''}\n${contentMd || ''}`);
  const cacheUrls = [payloadUrl, staticJsonUrl, apiJsonUrl];

  const metaDraft: OfflineVaultItemMeta = {
    key,
    kind: input.kind,
    id,
    title,
    slug,
    summary,
    category,
    seriesKey,
    seriesTitle,
    lessonOrder,
    publishedAt,
    savedAt: new Date().toISOString(),
    sizeBytes: 0,
    imageUrls,
    routePath: getRoutePathForItem(input.kind, id),
    cacheUrls,
  };

  const payload: OfflineVaultPayload = {
    meta: metaDraft,
    summary,
    contentMd,
    renderedHtml,
    tags,
    sources,
  };

  const serializedPayload = JSON.stringify(payload);
  let totalBytes = estimateByteSize(serializedPayload);

  if (hasCacheStorage()) {
    const cache = await window.caches.open(OFFLINE_VAULT_CACHE_NAME);
    await cache.put(payloadUrl, buildJsonResponse(payload));

    if (rawDetail) {
      await cache.put(staticJsonUrl, buildJsonResponse(rawDetail));
      await cache.put(apiJsonUrl, buildJsonResponse(rawDetail));
    }

    if (imageUrls.length > 0) {
      totalBytes += await cacheInSiteImages(cache, imageUrls);
    }
  } else if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(`${OFFLINE_VAULT_FALLBACK_PREFIX}${key}`, serializedPayload);
    } catch {
      // ignore fallback quota overflow
    }
  }

  const finalMeta: OfflineVaultItemMeta = {
    ...metaDraft,
    sizeBytes: totalBytes,
  };

  const current = readVaultIndex().filter((item) => item.key !== key);
  writeVaultIndex([finalMeta, ...current]);
  return finalMeta;
}

/**
 * 从离线阅读仓读取完整正文负载（零网络请求）。
 */
export async function readVaultPayload(
  kind: OfflineVaultItemKind,
  id: number,
): Promise<OfflineVaultPayload | null> {
  const payloadUrl = getVaultPayloadUrl(kind, id);

  if (hasCacheStorage()) {
    try {
      const cache = await window.caches.open(OFFLINE_VAULT_CACHE_NAME);
      const match = await cache.match(payloadUrl);
      if (match) {
        const readable = typeof match.clone === 'function' ? match.clone() : match;
        const parsed = (await readable.json()) as OfflineVaultPayload;
        if (parsed && parsed.meta) return parsed;
      }
    } catch {
      // fall through to localStorage fallback
    }
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(
        `${OFFLINE_VAULT_FALLBACK_PREFIX}${makeVaultKey(kind, id)}`,
      );
      if (raw) {
        return JSON.parse(raw) as OfflineVaultPayload;
      }
    }
  } catch {
    // ignore corrupt fallback payload
  }

  return null;
}

export async function removeItemFromVault(
  kind: OfflineVaultItemKind,
  id: number,
): Promise<OfflineVaultItemMeta[]> {
  const key = makeVaultKey(kind, id);
  const current = readVaultIndex();
  const target = current.find((item) => item.key === key);

  if (hasCacheStorage()) {
    try {
      const cache = await window.caches.open(OFFLINE_VAULT_CACHE_NAME);
      const urlsToDelete = target?.cacheUrls?.length
        ? target.cacheUrls
        : [
            getVaultPayloadUrl(kind, id),
            `/content/${kind === 'article' ? 'articles' : 'hotspots'}/${id}.json`,
            `/api/v1/${kind === 'article' ? 'articles' : 'hotspots'}/${id}`,
          ];
      await Promise.all(urlsToDelete.map((u) => cache.delete(u)));
    } catch {
      // ignore cache delete errors
    }
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`${OFFLINE_VAULT_FALLBACK_PREFIX}${key}`);
    }
  } catch {
    // ignore
  }

  return writeVaultIndex(current.filter((item) => item.key !== key));
}

export async function clearOfflineVault(): Promise<void> {
  const current = readVaultIndex();
  if (hasCacheStorage()) {
    try {
      await window.caches.delete(OFFLINE_VAULT_CACHE_NAME);
    } catch {
      // ignore
    }
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (const item of current) {
        window.localStorage.removeItem(`${OFFLINE_VAULT_FALLBACK_PREFIX}${item.key}`);
      }
    }
  } catch {
    // ignore
  }
  writeVaultIndex([]);
}

/**
 * 一键批量将整条 AI 教学专栏（所有已发布讲次）预拉取存入离线阅读仓。
 * 采用受控并发（默认 3），支持中断取消与逐篇进度回调。
 */
export async function cacheCurriculumTrackToVault(
  track: Pick<LearningPath, 'series_key' | 'title' | 'primary_category' | 'lessons'>,
  options: {
    concurrency?: number;
    onProgress?: (progress: CurriculumPackProgress) => void;
    signal?: AbortSignal;
    saver?: (input: SaveVaultItemInput) => Promise<OfflineVaultItemMeta>;
  } = {},
): Promise<{ saved: OfflineVaultItemMeta[]; failedIds: number[]; cancelled: boolean }> {
  const lessons = Array.isArray(track.lessons) ? track.lessons : [];
  const total = lessons.length;
  const concurrency = Math.max(1, Math.min(4, Math.floor(options.concurrency || 3)));
  const saver = options.saver || saveItemToVault;

  const saved: OfflineVaultItemMeta[] = [];
  const failedIds: number[] = [];
  let completed = 0;
  let failed = 0;
  let nextIndex = 0;
  let cancelled = false;

  const report = (currentTitle?: string) => {
    options.onProgress?.({
      seriesKey: track.series_key,
      seriesTitle: track.title,
      total,
      completed,
      failed,
      currentTitle,
    });
  };

  report();

  const worker = async () => {
    while (nextIndex < lessons.length) {
      if (options.signal?.aborted) {
        cancelled = true;
        return;
      }
      const lesson = lessons[nextIndex];
      nextIndex += 1;
      if (!lesson || !lesson.id) continue;

      report(lesson.title);
      try {
        const meta = await saver({
          kind: 'hotspot',
          id: lesson.id,
          title: lesson.title,
          slug: lesson.slug,
          category: track.primary_category || undefined,
          seriesKey: track.series_key,
          seriesTitle: track.title,
          lessonOrder: lesson.lesson_order ?? null,
        });
        saved.push(meta);
        completed += 1;
      } catch {
        failedIds.push(lesson.id);
        failed += 1;
      }
      report(lesson.title);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => worker());
  await Promise.all(workers);

  return { saved, failedIds, cancelled };
}

/** 归一化外部派发的 devlog:open-offline-vault 事件参数（兼容嵌套 item 或扁平字段） */
export function normalizeOpenVaultEventDetail(
  detail?: OpenOfflineVaultEventDetail | null,
): {
  item?: SaveVaultItemInput & { autoSave?: boolean };
  trackKey?: string;
  tab?: 'vault' | 'packs' | 'quick';
} {
  if (!detail || typeof detail !== 'object') return {};

  if (detail.item && detail.item.id && (detail.item.kind === 'article' || detail.item.kind === 'hotspot')) {
    return {
      item: detail.item,
      trackKey: detail.trackKey,
      tab: detail.tab,
    };
  }

  const flatKind = detail.kind || detail.type;
  if ((flatKind === 'article' || flatKind === 'hotspot') && typeof detail.id === 'number' && detail.id > 0) {
    return {
      item: {
        kind: flatKind,
        id: detail.id,
        title: detail.title,
        slug: detail.slug,
        summary: detail.summary,
        category: detail.category,
        contentMd: detail.contentMd,
        renderedHtml: detail.renderedHtml,
        seriesKey: detail.seriesKey,
        seriesTitle: detail.seriesTitle,
        lessonOrder: detail.lessonOrder,
        publishedAt: detail.publishedAt,
        autoSave: detail.autoSave ?? true,
      },
      trackKey: detail.trackKey,
      tab: detail.tab,
    };
  }

  return {
    trackKey: detail.trackKey,
    tab: detail.tab,
  };
}

/** 从站内任意位置触发打开离线飞行阅读仓弹窗 */
export function dispatchOpenOfflineVault(detail?: OpenOfflineVaultEventDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OFFLINE_VAULT_EVENT, { detail }));
}

/* ------------------------------------------------------------------ */
/*  Wave 13: 离线仓全文检索 · 配额遥测 · 独立文件导出（.md / .html）  */
/* ------------------------------------------------------------------ */

/** 将 HTML 剥离标签并折叠空白，用于离线仓全文检索与纯文本兜底 */
export function stripHtmlForSearch(html?: string | null): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** 聚合单篇离线负载的可检索全文（含标签、摘要、Markdown 正文与预渲染正文） */
export function buildVaultSearchText(payload: OfflineVaultPayload): string {
  const parts: string[] = [];
  if (payload.meta.title) parts.push(payload.meta.title);
  if (payload.meta.category) parts.push(payload.meta.category);
  if (payload.meta.seriesTitle) parts.push(payload.meta.seriesTitle);
  if (payload.summary) parts.push(payload.summary);
  if (Array.isArray(payload.tags) && payload.tags.length > 0) {
    parts.push(payload.tags.join(' '));
  }
  if (payload.contentMd) parts.push(payload.contentMd);
  if (payload.renderedHtml) parts.push(stripHtmlForSearch(payload.renderedHtml));
  return parts.join('\n').replace(/\s+/g, ' ').trim();
}

/** 受控并发读取离线仓内所有已缓存篇目的可检索正文文本（零网络请求） */
export async function loadVaultSearchIndex(
  items: OfflineVaultItemMeta[],
  concurrency = 6,
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (!items.length) return result;
  const limit = Math.max(1, Math.min(12, Math.floor(concurrency) || 6));
  let cursor = 0;

  const worker = async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      if (!item) continue;
      try {
        const payload = await readVaultPayload(item.kind, item.id);
        if (payload) {
          result[item.key] = buildVaultSearchText(payload);
        }
      } catch {
        // 单篇读取失败不影响其它篇目检索
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return result;
}

/** 从命中文本中截取以关键词为中心的紧凑摘要片段 */
export function extractMatchSnippet(
  text: string,
  query: string,
  radius = 36,
): string | undefined {
  const cleanText = text.replace(/\s+/g, ' ').trim();
  const cleanQuery = query.trim();
  if (!cleanText || !cleanQuery) return undefined;

  const lowerText = cleanText.toLowerCase();
  const lowerQuery = cleanQuery.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx < 0) return undefined;

  const start = Math.max(0, idx - radius);
  const end = Math.min(cleanText.length, idx + cleanQuery.length + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleanText.length ? '…' : '';
  return `${prefix}${cleanText.slice(start, end).trim()}${suffix}`;
}

/** 离线仓内即时检索与分类筛选（标题 + 元信息 + 摘要 + 已缓存正文全文） */
export function searchVaultItems(
  items: OfflineVaultItemMeta[],
  query: string,
  kindFilter: OfflineVaultKindFilter = 'all',
  fullTextIndex?: Record<string, string>,
): OfflineVaultSearchMatch[] {
  const q = query.trim().toLowerCase();
  const matches: OfflineVaultSearchMatch[] = [];

  for (const item of items) {
    if (kindFilter !== 'all' && item.kind !== kindFilter) continue;
    if (!q) {
      matches.push({ item, matchedIn: 'all' });
      continue;
    }

    if (item.title.toLowerCase().includes(q)) {
      matches.push({ item, matchedIn: 'title' });
      continue;
    }

    const metaText = `${item.category || ''} ${item.seriesTitle || ''}`.toLowerCase();
    if (metaText.includes(q)) {
      matches.push({ item, matchedIn: 'meta' });
      continue;
    }

    if ((item.summary || '').toLowerCase().includes(q)) {
      matches.push({
        item,
        matchedIn: 'summary',
        snippet: extractMatchSnippet(item.summary || '', query),
      });
      continue;
    }

    const bodyText = fullTextIndex?.[item.key];
    if (bodyText && bodyText.toLowerCase().includes(q)) {
      matches.push({
        item,
        matchedIn: 'content',
        snippet: extractMatchSnippet(bodyText, query),
      });
    }
  }

  return matches;
}

/** 计算存储配额快照；当浏览器未提供有效 quota 时优雅回退为仅展示已缓存字节数 */
export function computeStorageQuotaSnapshot(
  vaultTotalBytes: number,
  estimate?: { usage?: number; quota?: number } | null,
): StorageQuotaSnapshot {
  const safeVaultBytes = Math.max(0, Number(vaultTotalBytes) || 0);
  const rawQuota = Number(estimate?.quota);
  const rawUsage = Number(estimate?.usage);

  if (!Number.isFinite(rawQuota) || rawQuota <= 0) {
    return {
      supported: false,
      usageBytes: safeVaultBytes,
      quotaBytes: 0,
      availableBytes: 0,
      usagePercent: 0,
      vaultSharePercent: 0,
    };
  }

  const quotaBytes = Math.max(0, rawQuota);
  const usageBytes = Math.max(safeVaultBytes, Number.isFinite(rawUsage) ? rawUsage : 0);
  const availableBytes = Math.max(0, quotaBytes - usageBytes);
  const usagePercent = Math.min(100, Math.max(0, (usageBytes / quotaBytes) * 100));
  const vaultSharePercent = Math.min(
    usagePercent,
    Math.max(0, (safeVaultBytes / quotaBytes) * 100),
  );

  return {
    supported: true,
    usageBytes,
    quotaBytes,
    availableBytes,
    usagePercent,
    vaultSharePercent,
  };
}

/** 安全读取 navigator.storage?.estimate?.()，异常或不支持时优雅降级 */
export async function readStorageQuotaEstimate(
  vaultTotalBytes: number,
): Promise<StorageQuotaSnapshot> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function') {
      const est = await navigator.storage.estimate();
      return computeStorageQuotaSnapshot(vaultTotalBytes, est);
    }
  } catch {
    // 隐私模式或受限容器降级
  }
  return computeStorageQuotaSnapshot(vaultTotalBytes, null);
}

/** 格式化配额占比，避免非零极小值被四舍五入误显为 0% */
export function formatQuotaPercent(percent: number, nonZeroValue = 0): string {
  const safe = Math.max(0, Number(percent) || 0);
  if (safe === 0) return nonZeroValue > 0 ? '<0.1%' : '0%';
  if (safe < 0.1) return '<0.1%';
  if (safe < 10) return `${safe.toFixed(1)}%`;
  return `${Math.round(safe)}%`;
}

/** 清洗并生成跨平台安全的离线导出文件名 */
export function sanitizeExportFilename(
  title: string,
  ext: 'md' | 'html',
  id?: number,
): string {
  const fallback = `devlog-offline-${Math.max(1, Math.floor(Number(id) || 1))}`;
  const cleaned = (title || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-\s]+|[.\-\s]+$/g, '')
    .slice(0, 64)
    .replace(/[.\-\s]+$/g, '');
  return `${cleaned || fallback}.${ext}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSafeUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (trimmed.startsWith('#')) return trimmed;
  return null;
}

function yamlQuote(value: string): string {
  return JSON.stringify(value.replace(/\r?\n/g, ' ').trim());
}

/** 生成独立可归档的 Markdown 文档（含 YAML Frontmatter 与离线参考信源） */
export function buildOfflineMarkdownDocument(payload: OfflineVaultPayload): string {
  const { meta } = payload;
  const frontmatter: string[] = [
    '---',
    `title: ${yamlQuote(meta.title)}`,
    `kind: ${meta.kind}`,
    `id: ${meta.id}`,
  ];

  if (meta.category) frontmatter.push(`category: ${yamlQuote(meta.category)}`);
  if (meta.seriesTitle) frontmatter.push(`series: ${yamlQuote(meta.seriesTitle)}`);
  if (meta.lessonOrder) frontmatter.push(`lesson_order: ${meta.lessonOrder}`);
  if (meta.publishedAt) frontmatter.push(`published_at: ${yamlQuote(meta.publishedAt)}`);
  frontmatter.push(`saved_at: ${yamlQuote(meta.savedAt)}`);
  frontmatter.push(`source_path: ${yamlQuote(meta.routePath)}`);
  if (Array.isArray(payload.tags) && payload.tags.length > 0) {
    frontmatter.push(`tags: [${payload.tags.map((t) => yamlQuote(t)).join(', ')}]`);
  }
  frontmatter.push('---', '');

  const lines: string[] = [...frontmatter, `# ${meta.title}`, ''];
  const summary = (payload.summary || meta.summary || '').trim();
  if (summary) {
    lines.push(`> ${summary.replace(/\r?\n/g, '\n> ')}`, '');
  }

  const bodyMd = (payload.contentMd || '').trim();
  if (bodyMd) {
    lines.push(bodyMd, '');
  } else if (payload.renderedHtml) {
    const plain = stripHtmlForSearch(payload.renderedHtml);
    lines.push(plain || '（暂无可导出的正文内容）', '');
  } else {
    lines.push('（暂无可导出的正文内容，请在联网状态下重新缓存）', '');
  }

  if (Array.isArray(payload.sources) && payload.sources.length > 0) {
    lines.push('## 参考信源（离线留档）', '');
    for (const src of payload.sources) {
      const label = (src.title || src.name || src.url || '参考来源').trim();
      const safeUrl = sanitizeSafeUrl(src.url);
      if (safeUrl && /^https?:\/\//i.test(safeUrl)) {
        lines.push(`- [${label}](${safeUrl})`);
      } else if (src.url) {
        lines.push(`- ${label} (${src.url})`);
      } else {
        lines.push(`- ${label}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

/** 清理导出 HTML 中的潜在危险标签、事件属性与非安全协议链接 */
function sanitizeExportHtml(rawHtml: string): string {
  const blockedTags = [
    'script',
    'iframe',
    'object',
    'embed',
    'form',
    'base',
    'meta',
    'link',
    'foreignobject',
  ];

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
      for (const tag of blockedTags) {
        doc.querySelectorAll(tag).forEach((el) => el.remove());
      }
      doc.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim();
          if (name.startsWith('on')) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (
            (name === 'href' ||
              name === 'src' ||
              name === 'xlink:href' ||
              name === 'action' ||
              name === 'formaction') &&
            /^(?:javascript|vbscript|data\s*:\s*text\/html)/i.test(val)
          ) {
            el.removeAttribute(attr.name);
          }
        }
      });
      return doc.body.innerHTML;
    } catch {
      // fall through to regex sanitizer
    }
  }

  let safe = rawHtml;
  for (const tag of blockedTags) {
    safe = safe.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, 'gi'), '');
    safe = safe.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }
  return safe
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"']*\2/gi, '');
}

function renderInlineMarkdownToHtml(text: string): string {
  let out = escapeHtml(text);
  // Inline code first via placeholder so bold/italic won't mutate code content
  const codeTokens: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const unescaped = url.replace(/&amp;/g, '&');
    const safeUrl = sanitizeSafeUrl(unescaped);
    if (!safeUrl) return label;
    const isExternal = /^https?:\/\//i.test(safeUrl);
    return `<a href="${escapeHtml(safeUrl)}"${
      isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''
    }>${label}</a>`;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  return out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeTokens[Number(idx)] || '');
}

function markdownToAcademicHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inCode = false;
  let codeLang = '';
  let codeBuf: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];
  let paraBuf: string[] = [];
  let tableRows: string[] = [];

  const flushPara = () => {
    if (paraBuf.length === 0) return;
    htmlParts.push(`<p>${paraBuf.map((l) => renderInlineMarkdownToHtml(l)).join('<br />')}</p>`);
    paraBuf = [];
  };

  const flushList = () => {
    if (!listType || listItems.length === 0) return;
    const inner = listItems.map((it) => `<li>${renderInlineMarkdownToHtml(it)}</li>`).join('');
    htmlParts.push(`<${listType}>${inner}</${listType}>`);
    listType = null;
    listItems = [];
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const parseCells = (row: string) =>
      row
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
    const headerCells = parseCells(tableRows[0]);
    const isSep = (row: string) => /^[\s|:-]+$/.test(row);
    const bodyStart = tableRows.length > 1 && isSep(tableRows[1]) ? 2 : 1;
    const thead = `<thead><tr>${headerCells
      .map((c) => `<th>${renderInlineMarkdownToHtml(c)}</th>`)
      .join('')}</tr></thead>`;
    const bodyRows = tableRows.slice(bodyStart).filter((r) => r.trim());
    const tbody =
      bodyRows.length > 0
        ? `<tbody>${bodyRows
            .map(
              (r) =>
                `<tr>${parseCells(r)
                  .map((c) => `<td>${renderInlineMarkdownToHtml(c)}</td>`)
                  .join('')}</tr>`,
            )
            .join('')}</tbody>`
        : '';
    htmlParts.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
    tableRows = [];
  };

  const flushAll = () => {
    flushPara();
    flushList();
    flushTable();
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      if (inCode) {
        const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
        htmlParts.push(`<pre><code${langAttr}>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
        codeBuf = [];
        codeLang = '';
        inCode = false;
      } else {
        flushAll();
        codeLang = trimmed.slice(3).trim().replace(/[^a-zA-Z0-9_-]/g, '');
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeBuf.push(rawLine);
      continue;
    }

    if (!trimmed) {
      flushAll();
      continue;
    }

    if (trimmed.includes('|') && /^\|?.+\|.+\|?$/.test(trimmed)) {
      flushPara();
      flushList();
      tableRows.push(trimmed);
      continue;
    }
    flushTable();

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushPara();
      flushList();
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${renderInlineMarkdownToHtml(headingMatch[2])}</h${level}>`);
      continue;
    }

    if (/^([-*_]){3,}$/.test(trimmed)) {
      flushAll();
      htmlParts.push('<hr />');
      continue;
    }

    if (trimmed.startsWith('> ')) {
      flushPara();
      flushList();
      htmlParts.push(`<blockquote>${renderInlineMarkdownToHtml(trimmed.slice(2))}</blockquote>`);
      continue;
    }

    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      flushPara();
      if (listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(ulMatch[1]);
      continue;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      flushPara();
      if (listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(olMatch[1]);
      continue;
    }

    flushList();
    paraBuf.push(trimmed);
  }

  if (inCode && codeBuf.length > 0) {
    const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
    htmlParts.push(`<pre><code${langAttr}>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
  }
  flushAll();
  return htmlParts.join('\n');
}

/** 生成零外部依赖、打印友好、亮暗自适应的自包含学术排版 HTML 文件 */
export function buildOfflineHtmlDocument(payload: OfflineVaultPayload): string {
  const { meta } = payload;
  const kindLabel = meta.kind === 'article' ? '原创深文' : '前沿热点 / 专栏';
  const savedDate = meta.savedAt ? meta.savedAt.slice(0, 16).replace('T', ' ') : '';
  const summary = (payload.summary || meta.summary || '').trim();

  const bodyHtml = payload.renderedHtml
    ? sanitizeExportHtml(payload.renderedHtml)
    : payload.contentMd
    ? markdownToAcademicHtml(payload.contentMd)
    : '<p>该离线条目暂无正文内容，请在联网状态下重新缓存。</p>';

  const badges: string[] = [`<span class="badge badge-kind">${escapeHtml(kindLabel)}</span>`];
  if (meta.seriesTitle) {
    const suffix = meta.lessonOrder ? ` · 第 ${meta.lessonOrder} 讲` : '';
    badges.push(
      `<span class="badge badge-series">${escapeHtml(meta.seriesTitle + suffix)}</span>`,
    );
  }
  if (meta.category) {
    badges.push(`<span class="meta-item">${escapeHtml(meta.category)}</span>`);
  }
  if (savedDate) {
    badges.push(`<span class="meta-item">离线归档于 ${escapeHtml(savedDate)}</span>`);
  }

  const tagsHtml =
    Array.isArray(payload.tags) && payload.tags.length > 0
      ? `<div class="tags">${payload.tags
          .map((t) => `<span class="tag"># ${escapeHtml(t)}</span>`)
          .join('')}</div>`
      : '';

  const sourcesHtml =
    Array.isArray(payload.sources) && payload.sources.length > 0
      ? `<section class="references">
<h2>参考信源（离线留档）</h2>
<ul>
${payload.sources
  .map((src) => {
    const label = escapeHtml((src.title || src.name || src.url || '参考来源').trim());
    const safeUrl = sanitizeSafeUrl(src.url);
    if (safeUrl && /^https?:\/\//i.test(safeUrl)) {
      return `<li><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a> <span class="ref-url">(${escapeHtml(safeUrl)})</span></li>`;
    }
    return `<li>${label}${src.url ? ` <span class="ref-url">(${escapeHtml(src.url)})</span>` : ''}</li>`;
  })
  .join('\n')}
</ul>
</section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(meta.title)} - DevLog 离线归档</title>
<style>
:root{color-scheme:light dark;--bg:#fcfcfd;--paper:#ffffff;--text:#18181b;--muted:#52525b;--border:#e4e4e7;--accent:#0284c7;--accent-soft:#e0f2fe;--code-bg:#0f172a;--code-fg:#e2e8f0;--inline-code:#f1f5f9;--quote-bg:#f8fafc}
@media (prefers-color-scheme:dark){:root{--bg:#09090b;--paper:#111318;--text:#e4e4e7;--muted:#a1a1aa;--border:#27272a;--accent:#38bdf8;--accent-soft:rgba(56,189,248,.14);--inline-code:#1e293b;--quote-bg:#181b22}}
*{box-sizing:border-box}
body{margin:0;padding:32px 16px 64px;background:var(--bg);color:var(--text);font-family:"Georgia","Songti SC","Noto Serif SC","PingFang SC","Microsoft YaHei",serif;font-size:16px;line-height:1.85;-webkit-font-smoothing:antialiased}
main.paper{max-width:780px;margin:0 auto;padding:40px 44px;background:var(--paper);border:1px solid var(--border);border-radius:16px;box-shadow:0 8px 30px rgba(15,23,42,.04)}
@media (max-width:640px){body{padding:12px 8px 40px}main.paper{padding:24px 18px;border-radius:12px}}
header.doc-header{padding-bottom:22px;margin-bottom:26px;border-bottom:2px solid var(--border)}
.meta-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;color:var(--muted);margin-bottom:14px}
.badge{display:inline-block;padding:2px 9px;border-radius:999px;font-weight:600}
.badge-kind{background:var(--accent-soft);color:var(--accent)}
.badge-series{background:rgba(99,102,241,.12);color:#6366f1}
h1.doc-title{margin:0 0 12px;font-size:28px;line-height:1.35;letter-spacing:-.01em}
.summary-box{margin:16px 0 0;padding:14px 18px;background:var(--quote-bg);border-left:3px solid var(--accent);border-radius:0 8px 8px 0;font-size:14.5px;color:var(--muted);line-height:1.7}
.tags{margin-top:12px;display:flex;flex-wrap:wrap;gap:6px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px}
.tag{padding:2px 8px;border-radius:6px;border:1px solid var(--border);color:var(--muted)}
article.content h1,article.content h2,article.content h3,article.content h4{margin:1.7em 0 .6em;line-height:1.4;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}
article.content h2{padding-bottom:6px;border-bottom:1px solid var(--border);font-size:21px}
article.content h3{font-size:17.5px}
article.content p{margin:0 0 1em}
article.content a{color:var(--accent);text-decoration:none;border-bottom:1px solid rgba(2,132,199,.35)}
article.content blockquote{margin:1.2em 0;padding:10px 16px;background:var(--quote-bg);border-left:3px solid var(--accent);color:var(--muted);border-radius:0 8px 8px 0}
article.content code{font-family:"JetBrains Mono","Fira Code",Consolas,monospace;font-size:.87em;background:var(--inline-code);padding:2px 6px;border-radius:5px}
article.content pre{margin:1.2em 0;padding:16px;background:var(--code-bg);color:var(--code-fg);border-radius:10px;overflow-x:auto;font-size:13px;line-height:1.6}
article.content pre code{background:transparent;padding:0;color:inherit;font-size:inherit}
article.content ul,article.content ol{padding-left:1.5em;margin:0 0 1em}
article.content li{margin-bottom:.35em}
article.content img,article.content svg{max-width:100%;height:auto;border-radius:8px;margin:12px auto;display:block}
.table-wrap{overflow-x:auto;margin:1.2em 0}
article.content table{width:100%;border-collapse:collapse;font-size:14px;margin:1.2em 0}
article.content th,article.content td{border:1px solid var(--border);padding:8px 12px;text-align:left}
article.content th{background:var(--quote-bg);font-weight:600}
article.content hr{border:none;border-top:1px solid var(--border);margin:2em 0}
section.references{margin-top:34px;padding-top:18px;border-top:1px solid var(--border);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;color:var(--muted)}
section.references h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;margin:0 0 10px}
section.references ul{margin:0;padding-left:1.2em}
section.references li{margin-bottom:6px;word-break:break-all}
section.references a{color:var(--accent)}
.ref-url{opacity:.75}
footer.doc-footer{margin-top:32px;padding-top:14px;border-top:1px dashed var(--border);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
@media print{body{background:#fff;color:#000;padding:0}main.paper{max-width:none;border:none;box-shadow:none;padding:0}.summary-box,article.content blockquote{background:#f8fafc}article.content pre{white-space:pre-wrap;word-break:break-word}}
</style>
</head>
<body>
<main class="paper">
<header class="doc-header">
<div class="meta-row">${badges.join('')}</div>
<h1 class="doc-title">${escapeHtml(meta.title)}</h1>
${summary ? `<p class="summary-box">${escapeHtml(summary)}</p>` : ''}
${tagsHtml}
</header>
<article class="content">
${bodyHtml}
</article>
${sourcesHtml}
<footer class="doc-footer">
<span>DevLog 离线飞行阅读仓 · 独立学术归档副本</span>
<span>原路径：${escapeHtml(meta.routePath)}</span>
</footer>
</main>
</body>
</html>`;
}

/** 触发单篇离线文件下载（.md 或自包含学术排版 .html） */
export function exportVaultPayloadToFile(
  payload: OfflineVaultPayload,
  format: 'md' | 'html',
): ExportVaultResult {
  const filename = sanitizeExportFilename(payload.meta.title, format, payload.meta.id);
  const content =
    format === 'md' ? buildOfflineMarkdownDocument(payload) : buildOfflineHtmlDocument(payload);
  const mimeType =
    format === 'md' ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8';
  const bytes = estimateByteSize(content);

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return { ok: false, filename, content, mimeType, bytes };
  }

  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return { ok: true, filename, content, mimeType, bytes };
  } finally {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
  }
}
