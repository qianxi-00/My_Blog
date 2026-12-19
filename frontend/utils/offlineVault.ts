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
        const parsed = (await match.json()) as OfflineVaultPayload;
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
