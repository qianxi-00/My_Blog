import { useEffect, useRef } from 'react';

export const SITE_BRAND = 'DevLog';
export const DEFAULT_SITE_TITLE = '千禧的个人博客 — AI 与大模型实战笔记';
export const DEFAULT_SITE_DESCRIPTION =
  '千禧的 AI / 大模型学习笔记：模型原理拆解、工程化部署实战、踩坑与思考。含提示词库、AIHOT 日报与站内 AI 问答。';

export interface PageMetaOptions {
  /** 页面短标题（自动拼接为 `<页面名> · DevLog`，若已含 DevLog 尾标则不重复拼接） */
  title: string;
  /** 页面 SEO 描述（同步写入 `meta[name="description"]` 与 `meta[property="og:description"]`） */
  description?: string;
  /** 卸载时是否恢复进入页面前的标题与 meta（默认 true） */
  restoreOnUnmount?: boolean;
}

const BRAND_SUFFIX_RE = /(?:·|—|-|\|)\s*DevLog\s*$/i;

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

/**
 * 立即将页面标题与描述同步到 `document.title`、`meta[name="description"]`、
 * `meta[property="og:title"]` 与 `meta[property="og:description"]`。
 */
export function applyPageMeta(options: PageMetaOptions): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const prevTitle = document.title || DEFAULT_SITE_TITLE;
  const prevDesc = readMetaContent('name', 'description') ?? DEFAULT_SITE_DESCRIPTION;
  const prevOgTitle = readMetaContent('property', 'og:title') ?? prevTitle;
  const prevOgDesc = readMetaContent('property', 'og:description') ?? prevDesc;

  const formattedTitle = formatPageTitle(options.title);
  const nextDesc = normalizeDescription(options.description);

  document.title = formattedTitle;
  writeMetaContent('property', 'og:title', formattedTitle);
  if (nextDesc) {
    writeMetaContent('name', 'description', nextDesc);
    writeMetaContent('property', 'og:description', nextDesc);
  }

  return () => {
    if (options.restoreOnUnmount === false) return;
    document.title = prevTitle;
    writeMetaContent('property', 'og:title', prevOgTitle);
    writeMetaContent('name', 'description', prevDesc);
    writeMetaContent('property', 'og:description', prevOgDesc);
  };
}

/**
 * React 路由级动态 SEO `<title>` / Description / OG 管理器。
 *
 * - 挂载与参数变化时同步更新 `document.title`、`meta[name="description"]`、`meta[property="og:title"]`、`meta[property="og:description"]`；
 * - 组件真正卸载时再恢复挂载前的默认值，避免页内状态切换（如切换 Tab/预设）导致标题抖动。
 */
export function usePageMeta({
  title,
  description,
  restoreOnUnmount = true,
}: PageMetaOptions): void {
  const snapshotRef = useRef<{
    title: string;
    desc: string;
    ogTitle: string;
    ogDesc: string;
  } | null>(null);
  const restoreFlagRef = useRef<boolean>(restoreOnUnmount);
  restoreFlagRef.current = restoreOnUnmount;

  // 仅在组件首次挂载时捕获进入前的基线，并在真正卸载时恢复
  useEffect(() => {
    if (typeof document === 'undefined') return;
    snapshotRef.current = {
      title: document.title || DEFAULT_SITE_TITLE,
      desc: readMetaContent('name', 'description') ?? DEFAULT_SITE_DESCRIPTION,
      ogTitle: readMetaContent('property', 'og:title') ?? (document.title || DEFAULT_SITE_TITLE),
      ogDesc: readMetaContent('property', 'og:description') ?? DEFAULT_SITE_DESCRIPTION,
    };
    return () => {
      if (!restoreFlagRef.current || !snapshotRef.current) return;
      document.title = snapshotRef.current.title;
      writeMetaContent('property', 'og:title', snapshotRef.current.ogTitle);
      writeMetaContent('name', 'description', snapshotRef.current.desc);
      writeMetaContent('property', 'og:description', snapshotRef.current.ogDesc);
    };
  }, []);

  // 标题或描述变更时实时同步
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const formattedTitle = formatPageTitle(title);
    const nextDesc = normalizeDescription(description);
    document.title = formattedTitle;
    writeMetaContent('property', 'og:title', formattedTitle);
    if (nextDesc) {
      writeMetaContent('name', 'description', nextDesc);
      writeMetaContent('property', 'og:description', nextDesc);
    }
  }, [title, description]);
}
