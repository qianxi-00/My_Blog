import { useEffect, useRef } from 'react';

export const SITE_BRAND = 'DevLog';
export const DEFAULT_SITE_ORIGIN = 'https://blog.qianxi7988.me';
export const DEFAULT_SITE_TITLE = '千禧的个人博客 — AI 与大模型实战笔记';
export const DEFAULT_SITE_DESCRIPTION =
  '千禧的 AI / 大模型学习笔记：模型原理拆解、工程化部署实战、踩坑与思考。含提示词库、AIHOT 日报与站内 AI 问答。';

export interface PageMetaOptions {
  /** 页面短标题（自动拼接为 `<页面名> · DevLog`，若已含 DevLog 尾标则不重复拼接） */
  title: string;
  /** 页面 SEO 描述（同步写入 `meta[name="description"]`、`og:description` 与 `twitter:description`） */
  description?: string;
  /** 可选规范化路由路径覆盖（自动拼接至站点域名并剥离临时追踪参数） */
  canonicalPath?: string;
  /** 卸载时是否恢复进入页面前的标题与 meta（默认 true） */
  restoreOnUnmount?: boolean;
}

const BRAND_SUFFIX_RE = /(?:·|—|-|\|)\s*DevLog\s*$/i;

const PRIVATE_NOINDEX_PREFIXES = [
  '/admin',
  '/write',
  '/login',
  '/register',
  '/forgot-password',
  '/unsubscribe',
] as const;

const PRIVATE_NOINDEX_EXACT = new Set(['/user']);

/**
 * 判断规范化路由是否属于后台 / 鉴权 / 编辑私密页面，需要设置 `noindex, nofollow`。
 * 注意：`/user` 为当前登录用户中心（私密），而 `/user/:username` 为公开作者主页（允许索引）。
 */
export function isPrivateNoIndexRoute(pathname?: string | null): boolean {
  const canonicalUrl = buildCanonicalUrl(pathname || '/');
  let cleanPathname = '/';
  try {
    cleanPathname = new URL(canonicalUrl).pathname.toLowerCase();
  } catch {
    cleanPathname = '/';
  }
  if (PRIVATE_NOINDEX_EXACT.has(cleanPathname)) {
    return true;
  }
  return PRIVATE_NOINDEX_PREFIXES.some(
    (prefix) => cleanPathname === prefix || cleanPathname.startsWith(`${prefix}/`),
  );
}

const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'msclkid',
  'yclid',
  'igshid',
  'spm',
  'from',
  'ref',
  'share',
  'source',
  'si',
  '_ga',
  '_gl',
  'mc_cid',
  'mc_eid',
]);

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lower);
}

/**
 * 规范化 SPA 当前或显式指定的 Canonical URL：
 * - 固定输出 `https://blog.qianxi7988.me<cleanPath>`（可通过 `siteOrigin` 覆写便于单测）；
 * - 自动合并重复斜杠、移除非根路径尾斜杠、剥离 hash 与常见追踪参数（`utm_*` / `fbclid` / `gclid` 等）；
 * - 保留有语义的查询参数（如 `?issue=2026-W51`）并按 key 稳定排序；
 * - SSR / 无 `window` 环境安全返回规范化根地址或传入路径。
 */
export function buildCanonicalUrl(
  canonicalPath?: string | null,
  siteOrigin: string = DEFAULT_SITE_ORIGIN,
): string {
  const cleanOrigin = (siteOrigin || DEFAULT_SITE_ORIGIN).trim().replace(/\/+$/, '') || DEFAULT_SITE_ORIGIN;

  let rawTarget = '';
  if (typeof canonicalPath === 'string' && canonicalPath.trim()) {
    rawTarget = canonicalPath.trim();
  } else if (typeof window !== 'undefined' && window.location) {
    rawTarget = `${window.location.pathname || '/'}${window.location.search || ''}`;
  } else {
    rawTarget = '/';
  }

  let parsed: URL;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(rawTarget);
    if (hasScheme && !/^https?:\/\//i.test(rawTarget)) {
      return `${cleanOrigin}/`;
    }
    const normalizedInput = hasScheme
      ? rawTarget
      : `/${rawTarget.replace(/^\/+/, '')}`;
    parsed = new URL(normalizedInput, cleanOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      parsed = new URL('/', cleanOrigin);
    }
  } catch {
    parsed = new URL('/', cleanOrigin);
  }

  // 合并重复斜杠并去除非根路径尾斜杠
  let pathname = (parsed.pathname || '/').replace(/\/{2,}/g, '/');
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '');

  // 剥离临时追踪参数并稳定排序
  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  });
  keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));

  const cleanParams = new URLSearchParams();
  for (const [k, v] of keptParams) {
    cleanParams.append(k, v);
  }
  const query = cleanParams.toString();

  return `${cleanOrigin}${pathname}${query ? `?${query}` : ''}`;
}

/**
 * 规范化动态路由页面标题：始终产出简洁的 `<页面名> · DevLog` 格式，避免首页长标题串台或重复拼接。
 */
export function formatPageTitle(rawTitle?: string | null): string {
  const cleaned = (rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return DEFAULT_SITE_TITLE;
  }
  if (BRAND_SUFFIX_RE.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned} · ${SITE_BRAND}`;
}

function normalizeDescription(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > 160 ? `${cleaned.slice(0, 159).trimEnd()}…` : cleaned;
}

function ensureMetaElement(attr: 'name' | 'property', key: string): HTMLMetaElement | null {
  if (typeof document === 'undefined' || !document.head) return null;
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  return el;
}

function readMetaContent(attr: 'name' | 'property', key: string): string | null {
  if (typeof document === 'undefined' || !document.head) return null;
  const el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  return el ? el.getAttribute('content') : null;
}

function writeMetaContent(attr: 'name' | 'property', key: string, value: string): void {
  const el = ensureMetaElement(attr, key);
  if (el) {
    el.setAttribute('content', value);
  }
}

function restoreMetaContent(attr: 'name' | 'property', key: string, prev: string | null): void {
  if (typeof document === 'undefined' || !document.head) return;
  const el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (prev === null) {
    el?.remove();
    return;
  }
  writeMetaContent(attr, key, prev);
}

function ensureLinkElement(rel: string): HTMLLinkElement | null {
  if (typeof document === 'undefined' || !document.head) return null;
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  return el;
}

function readLinkHref(rel: string): string | null {
  if (typeof document === 'undefined' || !document.head) return null;
  const el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  return el ? el.getAttribute('href') : null;
}

function writeLinkHref(rel: string, href: string): void {
  const el = ensureLinkElement(rel);
  if (el) {
    el.setAttribute('href', href);
  }
}

function restoreLinkHref(rel: string, prev: string | null): void {
  if (typeof document === 'undefined' || !document.head) return;
  const el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (prev === null) {
    el?.remove();
    return;
  }
  writeLinkHref(rel, prev);
}

interface HeadMetaSnapshot {
  title: string;
  desc: string | null;
  canonical: string | null;
  ogTitle: string | null;
  ogDesc: string | null;
  ogUrl: string | null;
  twitterTitle: string | null;
  twitterDesc: string | null;
}

function captureHeadSnapshot(): HeadMetaSnapshot {
  return {
    title: document.title || DEFAULT_SITE_TITLE,
    desc: readMetaContent('name', 'description'),
    canonical: readLinkHref('canonical'),
    ogTitle: readMetaContent('property', 'og:title'),
    ogDesc: readMetaContent('property', 'og:description'),
    ogUrl: readMetaContent('property', 'og:url'),
    twitterTitle: readMetaContent('name', 'twitter:title'),
    twitterDesc: readMetaContent('name', 'twitter:description'),
  };
}

function restoreHeadSnapshot(snapshot: HeadMetaSnapshot): void {
  document.title = snapshot.title;
  restoreMetaContent('name', 'description', snapshot.desc);
  restoreLinkHref('canonical', snapshot.canonical);
  restoreMetaContent('property', 'og:title', snapshot.ogTitle);
  restoreMetaContent('property', 'og:description', snapshot.ogDesc);
  restoreMetaContent('property', 'og:url', snapshot.ogUrl);
  restoreMetaContent('name', 'twitter:title', snapshot.twitterTitle);
  restoreMetaContent('name', 'twitter:description', snapshot.twitterDesc);
}

function syncHeadMeta(options: Pick<PageMetaOptions, 'title' | 'description' | 'canonicalPath'>): void {
  const formattedTitle = formatPageTitle(options.title);
  const nextDesc = normalizeDescription(options.description);
  const canonicalUrl = buildCanonicalUrl(options.canonicalPath);

  document.title = formattedTitle;
  writeLinkHref('canonical', canonicalUrl);
  writeMetaContent('property', 'og:title', formattedTitle);
  writeMetaContent('property', 'og:url', canonicalUrl);
  writeMetaContent('name', 'twitter:title', formattedTitle);

  if (nextDesc) {
    writeMetaContent('name', 'description', nextDesc);
    writeMetaContent('property', 'og:description', nextDesc);
    writeMetaContent('name', 'twitter:description', nextDesc);
  }
}

export interface RouteSyncResult {
  canonicalUrl: string;
  robots: 'noindex, nofollow' | null;
}

/**
 * 路由级全局基线同步：
 * - 将 `<link rel="canonical">` 与 `<meta property="og:url">` 精确同步至 `https://blog.qianxi7988.me<cleanPathname>`；
 * - 若命中后台 / 编辑 / 鉴权等私密路由（如 `/admin`、`/admin/*`、`/write`），自动写入 `<meta name="robots" content="noindex, nofollow" />`；
 * - 切回公开路由时自动移除 `noindex` 标签，防止误隔离；
 * - 子页面随后调用带自定义 `canonicalPath` 的 `usePageMeta` 可正常覆盖且互不冲突。
 * 在 SSR / 无 `document` 环境安全空操作。
 */
export function syncRouteCanonicalAndRobots(
  pathname: string,
  siteOrigin: string = DEFAULT_SITE_ORIGIN,
): RouteSyncResult {
  const canonicalUrl = buildCanonicalUrl(pathname || '/', siteOrigin);
  const robots: 'noindex, nofollow' | null = isPrivateNoIndexRoute(pathname)
    ? 'noindex, nofollow'
    : null;

  if (typeof document === 'undefined' || !document.head) {
    return { canonicalUrl, robots };
  }

  writeLinkHref('canonical', canonicalUrl);
  writeMetaContent('property', 'og:url', canonicalUrl);

  if (robots) {
    writeMetaContent('name', 'robots', robots);
  } else {
    const existing = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (existing && /noindex/i.test(existing.getAttribute('content') || '')) {
      existing.remove();
    }
  }

  return { canonicalUrl, robots };
}

/**
 * 立即将页面标题、描述、Canonical 与 OpenGraph / Twitter Card 同步到 `document.head`。
 * 在 SSR / 无 `document` 环境安全空操作。
 */
export function applyPageMeta(options: PageMetaOptions): () => void {
  if (typeof document === 'undefined' || !document.head) {
    return () => {};
  }

  const snapshot = captureHeadSnapshot();
  syncHeadMeta(options);

  return () => {
    if (options.restoreOnUnmount === false) return;
    restoreHeadSnapshot(snapshot);
  };
}

/**
 * React 路由级动态 SEO `<title>` / Description / Canonical / OpenGraph / Twitter Card 管理器。
 *
 * - 挂载与参数/路由变化时同步更新 `document.title`、`link[rel="canonical"]`、
 *   `meta[name="description"]`、`og:title`、`og:description`、`og:url`、`twitter:title`、`twitter:description`；
 * - 组件真正卸载时再恢复挂载前快照，避免页内状态切换导致标题/元信息抖动。
 */
export function usePageMeta({
  title,
  description,
  canonicalPath,
  restoreOnUnmount = true,
}: PageMetaOptions): void {
  const snapshotRef = useRef<HeadMetaSnapshot | null>(null);
  const restoreFlagRef = useRef<boolean>(restoreOnUnmount);
  restoreFlagRef.current = restoreOnUnmount;

  const locationKey =
    typeof window !== 'undefined' && window.location
      ? `${window.location.pathname || ''}${window.location.search || ''}`
      : '';

  // 仅在组件首次挂载时捕获进入前的基线，并在真正卸载时恢复
  useEffect(() => {
    if (typeof document === 'undefined' || !document.head) return;
    snapshotRef.current = captureHeadSnapshot();
    return () => {
      if (!restoreFlagRef.current || !snapshotRef.current) return;
      restoreHeadSnapshot(snapshotRef.current);
    };
  }, []);

  // 标题、描述、显式 canonicalPath 或当前路由路径变更时实时同步
  useEffect(() => {
    if (typeof document === 'undefined' || !document.head) return;
    syncHeadMeta({ title, description, canonicalPath });
  }, [title, description, canonicalPath, locationKey]);
}
