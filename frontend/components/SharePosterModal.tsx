import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  Image as ImageIcon,
  Link2,
  Quote,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../utils/helpers';

export const OPEN_SHARE_POSTER_EVENT = 'devlog:open-share-poster';
export const POSTER_THEME_STORAGE_KEY = 'devlog:poster-theme:v1';
export const MAX_POSTER_QUOTE_LENGTH = 220;

export type CanonicalPosterThemeId = 'cyber-dark' | 'mit-paper' | 'emerald-matrix' | 'amber-keynote';
export type LegacyPosterThemeId = 'midnight' | 'academic' | 'amber';
export type SharePosterThemeId = CanonicalPosterThemeId | LegacyPosterThemeId;

export interface SharePosterMetric {
  label: string;
  value: string | number;
}

export interface SharePosterPayload {
  title: string;
  subtitle?: string;
  quote?: string;
  category?: string;
  tags?: string[];
  url?: string;
  author?: string;
  publishedAt?: string;
  metrics?: SharePosterMetric[] | Record<string, string | number | undefined>;
  theme?: SharePosterThemeId;
}

export interface SharePosterModalProps {
  /** 受控打开状态（省略时自动监听全局 `devlog:open-share-poster` 事件） */
  isOpen?: boolean;
  /** 受控关闭回调 */
  onClose?: () => void;
  /** 受控传入的海报数据 */
  payload?: SharePosterPayload | null;
}

export interface PosterThemeSpec {
  id: CanonicalPosterThemeId;
  name: string;
  shortDesc: string;
  badge: string;
  isLight: boolean;
  patternStyle: 'grid-dots' | 'academic-paper' | 'matrix-grid' | 'keynote-glow';
  titleFont: string;
  quoteFont: string;
  bgTop: string;
  bgBottom: string;
  glowA: string;
  glowB: string;
  gridDot: string;
  frameStroke: string;
  innerFrameStroke?: string;
  cornerStroke: string;
  brandPillBg: string;
  brandPillText: string;
  categoryBg: string;
  categoryBorder: string;
  categoryText: string;
  titleColor: string;
  mutedColor: string;
  dividerStart: string;
  dividerEnd: string;
  quoteBg: string;
  quoteBorder: string;
  quoteAccent: string;
  quoteText: string;
  quoteGlyphColor: string;
  metricBg: string;
  metricBorder: string;
  metricLabel: string;
  metricValue: string;
  tagBg: string;
  tagBorder: string;
  tagText: string;
  footerBg: string;
  footerBorder: string;
  fpCellOn: string;
  fpCellOff: string;
  fpFinder: string;
  swatchClass: string;
}

export interface ResolvedPosterData {
  title: string;
  quote: string;
  category: string;
  tags: string[];
  metrics: SharePosterMetric[];
  author: string;
  publishedAt: string;
  fullUrl: string;
  shortDisplay: string;
  hashCode: string;
}

const LOGICAL_W = 600;
const LOGICAL_H = 840;
const RETINA_SCALE = 2;

const SANS_FONT = "'PingFang SC', 'Microsoft YaHei', 'Inter', system-ui, -apple-system, sans-serif";
const SERIF_FONT = "'Songti SC', 'Noto Serif SC', 'STSong', Georgia, 'Times New Roman', serif";
const MONO_FONT = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

export const POSTER_THEMES: Record<CanonicalPosterThemeId, PosterThemeSpec> = {
  'cyber-dark': {
    id: 'cyber-dark',
    name: '暗夜赛博极客',
    shortDesc: '黑曜石底 · 霓虹青蓝网格',
    badge: 'CYBER EDITORIAL',
    isLight: false,
    patternStyle: 'grid-dots',
    titleFont: SANS_FONT,
    quoteFont: SANS_FONT,
    bgTop: '#050A17',
    bgBottom: '#0D1930',
    glowA: 'rgba(56, 189, 248, 0.24)',
    glowB: 'rgba(129, 140, 248, 0.19)',
    gridDot: 'rgba(148, 163, 184, 0.15)',
    frameStroke: 'rgba(56, 189, 248, 0.24)',
    cornerStroke: '#38BDF8',
    brandPillBg: '#38BDF8',
    brandPillText: '#04101F',
    categoryBg: 'rgba(56, 189, 248, 0.12)',
    categoryBorder: 'rgba(56, 189, 248, 0.34)',
    categoryText: '#7DD3FC',
    titleColor: '#F8FAFC',
    mutedColor: '#94A3B8',
    dividerStart: '#38BDF8',
    dividerEnd: 'rgba(129, 140, 248, 0.16)',
    quoteBg: 'rgba(15, 23, 42, 0.74)',
    quoteBorder: 'rgba(148, 163, 184, 0.22)',
    quoteAccent: '#38BDF8',
    quoteText: '#E2E8F0',
    quoteGlyphColor: 'rgba(56, 189, 248, 0.15)',
    metricBg: 'rgba(15, 23, 42, 0.8)',
    metricBorder: 'rgba(56, 189, 248, 0.22)',
    metricLabel: '#94A3B8',
    metricValue: '#38BDF8',
    tagBg: 'rgba(30, 41, 59, 0.9)',
    tagBorder: 'rgba(148, 163, 184, 0.24)',
    tagText: '#CBD5E1',
    footerBg: 'rgba(7, 12, 24, 0.88)',
    footerBorder: 'rgba(56, 189, 248, 0.22)',
    fpCellOn: '#38BDF8',
    fpCellOff: 'rgba(148, 163, 184, 0.14)',
    fpFinder: '#E0F2FE',
    swatchClass: 'from-slate-950 via-sky-950 to-indigo-950 border-sky-400/60',
  },
  'mit-paper': {
    id: 'mit-paper',
    name: 'MIT 顶会学术白纸',
    shortDesc: '暖米白纸张 · 衬线墨黑印刷',
    badge: 'MIT PROCEEDINGS',
    isLight: true,
    patternStyle: 'academic-paper',
    titleFont: SERIF_FONT,
    quoteFont: SERIF_FONT,
    bgTop: '#FCF9F2',
    bgBottom: '#F3EDE0',
    glowA: 'rgba(153, 27, 27, 0.05)',
    glowB: 'rgba(30, 58, 138, 0.05)',
    gridDot: 'rgba(30, 41, 59, 0.07)',
    frameStroke: 'rgba(17, 24, 39, 0.32)',
    innerFrameStroke: 'rgba(17, 24, 39, 0.12)',
    cornerStroke: '#991B1B',
    brandPillBg: '#111827',
    brandPillText: '#FAF7F0',
    categoryBg: 'rgba(153, 27, 27, 0.07)',
    categoryBorder: 'rgba(153, 27, 27, 0.28)',
    categoryText: '#991B1B',
    titleColor: '#111827',
    mutedColor: '#4B5563',
    dividerStart: '#111827',
    dividerEnd: 'rgba(17, 24, 39, 0.12)',
    quoteBg: 'rgba(255, 253, 248, 0.94)',
    quoteBorder: 'rgba(17, 24, 39, 0.16)',
    quoteAccent: '#991B1B',
    quoteText: '#1F2937',
    quoteGlyphColor: 'rgba(153, 27, 27, 0.12)',
    metricBg: '#FFFDF8',
    metricBorder: 'rgba(17, 24, 39, 0.16)',
    metricLabel: '#6B7280',
    metricValue: '#111827',
    tagBg: '#FFFDF8',
    tagBorder: 'rgba(17, 24, 39, 0.18)',
    tagText: '#374151',
    footerBg: 'rgba(255, 253, 248, 0.96)',
    footerBorder: 'rgba(17, 24, 39, 0.2)',
    fpCellOn: '#111827',
    fpCellOff: 'rgba(17, 24, 39, 0.09)',
    fpFinder: '#991B1B',
    swatchClass: 'from-amber-50 via-stone-50 to-stone-200 border-stone-400',
  },
  'emerald-matrix': {
    id: 'emerald-matrix',
    name: '翡翠内核终端',
    shortDesc: '深林墨绿 · 代码流极客质感',
    badge: 'KERNEL MATRIX',
    isLight: false,
    patternStyle: 'matrix-grid',
    titleFont: MONO_FONT,
    quoteFont: SANS_FONT,
    bgTop: '#04120C',
    bgBottom: '#082519',
    glowA: 'rgba(16, 185, 129, 0.25)',
    glowB: 'rgba(52, 211, 153, 0.15)',
    gridDot: 'rgba(52, 211, 153, 0.16)',
    frameStroke: 'rgba(16, 185, 129, 0.28)',
    cornerStroke: '#10B981',
    brandPillBg: '#10B981',
    brandPillText: '#03120B',
    categoryBg: 'rgba(16, 185, 129, 0.12)',
    categoryBorder: 'rgba(52, 211, 153, 0.36)',
    categoryText: '#6EE7B7',
    titleColor: '#ECFDF5',
    mutedColor: '#86BFA8',
    dividerStart: '#10B981',
    dividerEnd: 'rgba(16, 185, 129, 0.12)',
    quoteBg: 'rgba(6, 28, 19, 0.82)',
    quoteBorder: 'rgba(52, 211, 153, 0.24)',
    quoteAccent: '#34D399',
    quoteText: '#D1FAE5',
    quoteGlyphColor: 'rgba(52, 211, 153, 0.16)',
    metricBg: 'rgba(5, 24, 16, 0.86)',
    metricBorder: 'rgba(16, 185, 129, 0.26)',
    metricLabel: '#86BFA8',
    metricValue: '#34D399',
    tagBg: 'rgba(6, 36, 24, 0.9)',
    tagBorder: 'rgba(52, 211, 153, 0.28)',
    tagText: '#A7F3D0',
    footerBg: 'rgba(3, 18, 12, 0.9)',
    footerBorder: 'rgba(16, 185, 129, 0.28)',
    fpCellOn: '#10B981',
    fpCellOff: 'rgba(52, 211, 153, 0.12)',
    fpFinder: '#D1FAE5',
    swatchClass: 'from-emerald-950 via-teal-950 to-green-950 border-emerald-400/60',
  },
  'amber-keynote': {
    id: 'amber-keynote',
    name: '琥珀主题演讲',
    shortDesc: '暖金炭灰渐变 · 发布会层次',
    badge: 'KEYNOTE EDITION',
    isLight: false,
    patternStyle: 'keynote-glow',
    titleFont: SANS_FONT,
    quoteFont: SANS_FONT,
    bgTop: '#16110B',
    bgBottom: '#261A0D',
    glowA: 'rgba(245, 158, 11, 0.26)',
    glowB: 'rgba(251, 191, 36, 0.15)',
    gridDot: 'rgba(251, 191, 36, 0.13)',
    frameStroke: 'rgba(245, 158, 11, 0.3)',
    cornerStroke: '#F59E0B',
    brandPillBg: '#F59E0B',
    brandPillText: '#1A1105',
    categoryBg: 'rgba(245, 158, 11, 0.14)',
    categoryBorder: 'rgba(245, 158, 11, 0.38)',
    categoryText: '#FCD34D',
    titleColor: '#FEF3C7',
    mutedColor: '#D6B88D',
    dividerStart: '#F59E0B',
    dividerEnd: 'rgba(245, 158, 11, 0.14)',
    quoteBg: 'rgba(28, 19, 10, 0.8)',
    quoteBorder: 'rgba(245, 158, 11, 0.3)',
    quoteAccent: '#F59E0B',
    quoteText: '#FFFBEB',
    quoteGlyphColor: 'rgba(245, 158, 11, 0.18)',
    metricBg: 'rgba(36, 24, 12, 0.86)',
    metricBorder: 'rgba(245, 158, 11, 0.26)',
    metricLabel: '#D6B88D',
    metricValue: '#FBBF24',
    tagBg: 'rgba(42, 28, 14, 0.88)',
    tagBorder: 'rgba(245, 158, 11, 0.28)',
    tagText: '#FDE68A',
    footerBg: 'rgba(18, 12, 6, 0.9)',
    footerBorder: 'rgba(245, 158, 11, 0.3)',
    fpCellOn: '#F59E0B',
    fpCellOff: 'rgba(251, 191, 36, 0.12)',
    fpFinder: '#FEF3C7',
    swatchClass: 'from-stone-950 via-amber-950 to-yellow-950 border-amber-400/60',
  },
};

export const POSTER_THEME_ORDER: readonly CanonicalPosterThemeId[] = [
  'cyber-dark',
  'mit-paper',
  'emerald-matrix',
  'amber-keynote',
];

const LEGACY_THEME_ALIASES: Record<LegacyPosterThemeId, CanonicalPosterThemeId> = {
  midnight: 'cyber-dark',
  academic: 'mit-paper',
  amber: 'amber-keynote',
};

/**
 * 将主题 ID（含历史别名 `midnight`/`academic`/`amber`）规范化为 4 套设计师主题之一。
 */
export function normalizePosterThemeId(
  raw?: string | null,
  fallback: CanonicalPosterThemeId = 'cyber-dark',
): CanonicalPosterThemeId {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim() as SharePosterThemeId;
  if (trimmed in POSTER_THEMES) {
    return trimmed as CanonicalPosterThemeId;
  }
  if (trimmed in LEGACY_THEME_ALIASES) {
    return LEGACY_THEME_ALIASES[trimmed as LegacyPosterThemeId];
  }
  return fallback;
}

function readSavedPosterThemeOrNull(
  storage?: Pick<Storage, 'getItem'> | null,
): CanonicalPosterThemeId | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return null;
    const raw = store.getItem(POSTER_THEME_STORAGE_KEY);
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (trimmed in POSTER_THEMES) {
      return trimmed as CanonicalPosterThemeId;
    }
    if (trimmed in LEGACY_THEME_ALIASES) {
      return LEGACY_THEME_ALIASES[trimmed as LegacyPosterThemeId];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 从 `localStorage['devlog:poster-theme:v1']` 安全读取用户主题偏好，异常/脏数据时回退到 `cyber-dark`。
 */
export function loadSavedPosterTheme(
  storage?: Pick<Storage, 'getItem'> | null,
): CanonicalPosterThemeId {
  return readSavedPosterThemeOrNull(storage) ?? 'cyber-dark';
}

/**
 * 将主题偏好安全持久化至 `localStorage['devlog:poster-theme:v1']`，忽略隐私模式等存储异常。
 */
export function savePosterTheme(
  theme: SharePosterThemeId,
  storage?: Pick<Storage, 'setItem'> | null,
): CanonicalPosterThemeId {
  const canonical = normalizePosterThemeId(theme, 'cyber-dark');
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(POSTER_THEME_STORAGE_KEY, canonical);
  } catch {
    // 隐私模式或配额限制时静默降级
  }
  return canonical;
}

/**
 * 解析弹窗打开时的初始主题：优先尊重用户已保存偏好，其次采用 payload 主题提示（兼容历史别名）。
 */
export function resolveInitialPosterTheme(
  payloadTheme?: SharePosterThemeId | string | null,
  storage?: Pick<Storage, 'getItem'> | null,
): CanonicalPosterThemeId {
  const saved = readSavedPosterThemeOrNull(storage);
  if (saved) return saved;
  return normalizePosterThemeId(payloadTheme, 'cyber-dark');
}

/**
 * 限制金句/批注最大长度，防止海报排版溢出。
 */
export function clampPosterQuote(raw?: string, maxLength = MAX_POSTER_QUOTE_LENGTH): string {
  const safe = typeof raw === 'string' ? raw : '';
  return safe.length > maxLength ? safe.slice(0, maxLength) : safe;
}

/**
 * 严格 XML 1.0 转义，防止 SVG 导出时的 `<script>` / 属性注入与 `&` 畸形解析。
 */
export function escapeXml(input: string): string {
  return String(input ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 跨组件派发全局 `devlog:open-share-poster` 事件唤起海报生成器。
 */
export function openSharePosterModal(payload: SharePosterPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SharePosterPayload>(OPEN_SHARE_POSTER_EVENT, { detail: payload }));
}

function fnv1a32(input: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * 将完整 URL 格式化为适合印刷展示的规范短链。
 */
export function formatShortShareUrl(rawUrl?: string): { fullUrl: string; shortDisplay: string; hashCode: string } {
  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://blog.qianxi7988.me';
  const fallbackFull =
    typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : `${fallbackOrigin}/`;

  let fullUrl = (rawUrl || '').trim() || fallbackFull;
  if (fullUrl.startsWith('/')) {
    fullUrl = `${fallbackOrigin}${fullUrl}`;
  } else if (!/^https?:\/\//i.test(fullUrl)) {
    fullUrl = `https://${fullUrl}`;
  }

  let shortDisplay = fullUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  try {
    const parsed = new URL(fullUrl);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    shortDisplay = `${parsed.host}${cleanPath || ''}`;
  } catch {
    // keep stripped fallback
  }

  if (shortDisplay.length > 42) {
    shortDisplay = `${shortDisplay.slice(0, 39)}...`;
  }

  const hashHex = fnv1a32(fullUrl).toString(16).toUpperCase().padStart(8, '0').slice(0, 6);
  return { fullUrl, shortDisplay, hashCode: hashHex };
}

/**
 * 纯前端确定性 11×11 几何 URL 指纹矩阵（3 个定位角标 + 对称密码学比特纹理）。
 */
export function generateUrlFingerprintMatrix(url: string, size = 11): number[][] {
  const grid: number[][] = Array.from({ length: size }, () => Array<number>(size).fill(0));
  const isFinder = (r: number, c: number) =>
    (r < 3 && c < 3) || (r < 3 && c >= size - 3) || (r >= size - 3 && c < 3);

  const seedA = fnv1a32(url, 0x811c9dc5);
  const seedB = fnv1a32(`${url}::devlog`, 0x9e3779b1);

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (isFinder(r, c)) {
        const lr = r >= size - 3 ? r - (size - 3) : r;
        const lc = c >= size - 3 ? c - (size - 3) : c;
        grid[r][c] = lr === 1 && lc === 1 ? 2 : 1;
        continue;
      }
      const mid = Math.floor(size / 2);
      if (Math.abs(r - mid) + Math.abs(c - mid) <= 1) {
        grid[r][c] = r === mid && c === mid ? 2 : 0;
        continue;
      }
      const mix = fnv1a32(`${r}:${c}:${seedA}:${seedB}`, seedA ^ (r * 31 + c * 17));
      grid[r][c] = (mix & 3) !== 0 ? 1 : 0;
    }
  }
  return grid;
}

function normalizeMetrics(raw?: SharePosterPayload['metrics']): SharePosterMetric[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter((m) => m && String(m.label || '').trim() && m.value !== undefined && m.value !== '')
      .slice(0, 4);
  }
  return Object.entries(raw)
    .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '')
    .map(([label, value]) => ({ label, value: value as string | number }))
    .slice(0, 4);
}

/**
 * 将任意 `SharePosterPayload` 与可选自定义金句归一化为海报渲染数据。
 */
export function resolvePosterData(
  payload: SharePosterPayload,
  quoteOverride?: string,
): ResolvedPosterData {
  const urlInfo = formatShortShareUrl(payload.url);
  const cleanedTags = (payload.tags || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 5);
  const resolvedQuote =
    quoteOverride !== undefined
      ? clampPosterQuote(quoteOverride)
      : clampPosterQuote((payload.quote || payload.subtitle || '').trim());

  return {
    title: payload.title.trim(),
    quote: resolvedQuote,
    category: (payload.category || '技术精读').trim(),
    tags: cleanedTags,
    metrics: normalizeMetrics(payload.metrics),
    author: (payload.author || '千禧 · DevLog').trim(),
    publishedAt: (payload.publishedAt || '').trim().slice(0, 10),
    ...urlInfo,
  };
}

function estimateCharWidth(ch: string, fontSize: number): number {
  const code = ch.codePointAt(0) ?? 0;
  if (code <= 0x007f) {
    if (ch === ' ') return fontSize * 0.34;
    if (/[ilI1.,:;|!']/.test(ch)) return fontSize * 0.36;
    if (/[MW@#%&]/.test(ch)) return fontSize * 0.82;
    return fontSize * 0.58;
  }
  return fontSize * 1.02;
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of Array.from(text)) {
    width += estimateCharWidth(ch, fontSize);
  }
  return width;
}

function wrapTextByMeasurer(
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (sample: string) => number,
): string[] {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines: string[] = [];
  const paragraphs = normalized.split('\n');

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    let current = '';
    for (const ch of Array.from(trimmed)) {
      const candidate = current + ch;
      if (measure(candidate) > maxWidth && current) {
        lines.push(current);
        current = ch;
        if (lines.length >= maxLines) break;
      } else {
        current = candidate;
      }
    }
    if (lines.length >= maxLines) break;
    if (current) {
      lines.push(current);
      if (lines.length >= maxLines) break;
    }
  }

  if (lines.length > maxLines) {
    lines.length = maxLines;
  }

  const joinedLen = lines.join('').length;
  const compactSourceLen = normalized.replace(/\s+/g, '').length;
  if (lines.length === maxLines && joinedLen < compactSourceLen) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && measure(`${last}…`) > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const DEFAULT_POSTER_QUOTE = '深耕 AI 与大模型系统工程，记录第一性原理拆解与真实生产实践。';

function renderPosterToCanvas(
  canvas: HTMLCanvasElement,
  data: ResolvedPosterData,
  theme: PosterThemeSpec,
): void {
  canvas.width = LOGICAL_W * RETINA_SCALE;
  canvas.height = LOGICAL_H * RETINA_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(RETINA_SCALE, RETINA_SCALE);

  // 1. 背景渐变
  const bgGrad = ctx.createLinearGradient(0, 0, LOGICAL_W, LOGICAL_H);
  bgGrad.addColorStop(0, theme.bgTop);
  bgGrad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  // 2. 氛围双光晕
  const glow1 = ctx.createRadialGradient(LOGICAL_W * 0.85, 95, 10, LOGICAL_W * 0.85, 95, 290);
  glow1.addColorStop(0, theme.glowA);
  glow1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  const glow2 = ctx.createRadialGradient(90, LOGICAL_H - 130, 10, 90, LOGICAL_H - 130, 260);
  glow2.addColorStop(0, theme.glowB);
  glow2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  // 3. 主题专属纹理背景
  if (theme.patternStyle === 'academic-paper') {
    ctx.strokeStyle = theme.gridDot;
    ctx.lineWidth = 0.75;
    for (let gy = 56; gy < LOGICAL_H - 36; gy += 32) {
      ctx.beginPath();
      ctx.moveTo(34, gy);
      ctx.lineTo(LOGICAL_W - 34, gy);
      ctx.stroke();
    }
  } else if (theme.patternStyle === 'matrix-grid') {
    ctx.fillStyle = theme.gridDot;
    for (let gx = 28; gx < LOGICAL_W - 20; gx += 22) {
      for (let gy = 28; gy < LOGICAL_H - 20; gy += 22) {
        const tall = ((gx + gy) % 66 === 0) ? 4 : 1.5;
        ctx.fillRect(gx, gy, 1.5, tall);
      }
    }
  } else {
    ctx.fillStyle = theme.gridDot;
    for (let gx = 28; gx < LOGICAL_W - 20; gx += 24) {
      for (let gy = 28; gy < LOGICAL_H - 20; gy += 24) {
        ctx.fillRect(gx, gy, 1.4, 1.4);
      }
    }
  }

  // 4. 外框 + 四角准星
  const pad = 26;
  const frameRadius = theme.patternStyle === 'academic-paper' ? 6 : 20;
  drawRoundedRect(ctx, pad, pad, LOGICAL_W - pad * 2, LOGICAL_H - pad * 2, frameRadius);
  ctx.strokeStyle = theme.frameStroke;
  ctx.lineWidth = theme.patternStyle === 'academic-paper' ? 1.5 : 1.25;
  ctx.stroke();

  if (theme.innerFrameStroke) {
    drawRoundedRect(ctx, pad + 6, pad + 6, LOGICAL_W - (pad + 6) * 2, LOGICAL_H - (pad + 6) * 2, 3);
    ctx.strokeStyle = theme.innerFrameStroke;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  const arm = 14;
  ctx.strokeStyle = theme.cornerStroke;
  ctx.lineWidth = 2;
  const corners: Array<[number, number, number, number]> = [
    [pad + 10, pad + 10, 1, 1],
    [LOGICAL_W - pad - 10, pad + 10, -1, 1],
    [pad + 10, LOGICAL_H - pad - 10, 1, -1],
    [LOGICAL_W - pad - 10, LOGICAL_H - pad - 10, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * arm);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * arm, cy);
    ctx.stroke();
  }

  const contentX = 52;
  const contentW = LOGICAL_W - contentX * 2;
  let cursorY = 66;

  // 5. 顶栏刊头：品牌胶囊 + 分类标签 + 指纹编号
  ctx.font = `700 11px ${MONO_FONT}`;
  const brandLabel = 'DEVLOG // 2026';
  const brandW = ctx.measureText(brandLabel).width + 20;
  drawRoundedRect(ctx, contentX, cursorY, brandW, 24, 6);
  ctx.fillStyle = theme.brandPillBg;
  ctx.fill();
  ctx.fillStyle = theme.brandPillText;
  ctx.textBaseline = 'middle';
  ctx.fillText(brandLabel, contentX + 10, cursorY + 12.5);

  if (data.category) {
    const catText = data.category.slice(0, 14);
    const catX = contentX + brandW + 10;
    const catW = ctx.measureText(catText).width + 20;
    drawRoundedRect(ctx, catX, cursorY, catW, 24, 6);
    ctx.fillStyle = theme.categoryBg;
    ctx.fill();
    ctx.strokeStyle = theme.categoryBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = theme.categoryText;
    ctx.fillText(catText, catX + 10, cursorY + 12.5);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = theme.mutedColor;
  ctx.font = `600 10.5px ${MONO_FONT}`;
  ctx.fillText(`${theme.badge} · #${data.hashCode}`, contentX + contentW, cursorY + 12.5);
  ctx.textAlign = 'left';

  cursorY += 54;

  // 6. 主标题（自适应字号与主题字体）
  const titleFontSize = data.title.length > 34 ? 25 : 29;
  const titleLineHeight = Math.round(titleFontSize * 1.4);
  ctx.font = `800 ${titleFontSize}px ${theme.titleFont}`;
  ctx.fillStyle = theme.titleColor;
  ctx.textBaseline = 'top';
  const titleLines = wrapTextByMeasurer(data.title, contentW, 3, (s) => ctx.measureText(s).width);
  for (const line of titleLines) {
    ctx.fillText(line, contentX, cursorY);
    cursorY += titleLineHeight;
  }

  cursorY += 16;

  // 7. 梯度分隔线
  const lineGrad = ctx.createLinearGradient(contentX, cursorY, contentX + contentW, cursorY);
  lineGrad.addColorStop(0, theme.dividerStart);
  lineGrad.addColorStop(1, theme.dividerEnd);
  ctx.fillStyle = lineGrad;
  ctx.fillRect(contentX, cursorY, contentW, 2.5);
  cursorY += 24;

  // 8. 金句 / 批注社论卡片
  const quoteText = data.quote.trim() || DEFAULT_POSTER_QUOTE;
  const quoteBoxPadX = 24;
  const quoteBoxPadY = 22;
  ctx.font = `500 16.5px ${theme.quoteFont}`;
  const quoteLines = wrapTextByMeasurer(
    quoteText,
    contentW - quoteBoxPadX * 2 - 8,
    6,
    (s) => ctx.measureText(s).width,
  );
  const quoteLineH = 29;
  const quoteBoxH = Math.max(138, quoteLines.length * quoteLineH + quoteBoxPadY * 2 + 12);

  drawRoundedRect(ctx, contentX, cursorY, contentW, quoteBoxH, theme.patternStyle === 'academic-paper' ? 8 : 16);
  ctx.fillStyle = theme.quoteBg;
  ctx.fill();
  ctx.strokeStyle = theme.quoteBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 左侧竖向高亮条
  drawRoundedRect(ctx, contentX + 10, cursorY + 16, 4, quoteBoxH - 32, 2);
  ctx.fillStyle = theme.quoteAccent;
  ctx.fill();

  // 大号装饰引号
  ctx.save();
  ctx.font = '900 76px Georgia, serif';
  ctx.fillStyle = theme.quoteGlyphColor;
  ctx.textBaseline = 'top';
  ctx.fillText('“', contentX + contentW - 56, cursorY - 6);
  ctx.restore();

  ctx.font = `500 16.5px ${theme.quoteFont}`;
  ctx.fillStyle = theme.quoteText;
  ctx.textBaseline = 'top';
  let qY = cursorY + quoteBoxPadY + 4;
  for (const qLine of quoteLines) {
    ctx.fillText(qLine, contentX + quoteBoxPadX + 4, qY);
    qY += quoteLineH;
  }

  cursorY += quoteBoxH + 20;

  // 9. 核心指标胶囊条
  if (data.metrics.length > 0 && cursorY < 610) {
    const count = Math.min(data.metrics.length, 4);
    const gap = 10;
    const cellW = (contentW - gap * (count - 1)) / count;
    const cellH = 54;
    for (let i = 0; i < count; i += 1) {
      const m = data.metrics[i];
      const mx = contentX + i * (cellW + gap);
      drawRoundedRect(ctx, mx, cursorY, cellW, cellH, theme.patternStyle === 'academic-paper' ? 6 : 10);
      ctx.fillStyle = theme.metricBg;
      ctx.fill();
      ctx.strokeStyle = theme.metricBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = `500 10.5px ${SANS_FONT}`;
      ctx.fillStyle = theme.metricLabel;
      ctx.textBaseline = 'top';
      ctx.fillText(String(m.label).slice(0, 10), mx + 12, cursorY + 10);

      ctx.font = `700 15px ${MONO_FONT}`;
      ctx.fillStyle = theme.metricValue;
      ctx.fillText(String(m.value).slice(0, 12), mx + 12, cursorY + 27);
    }
    cursorY += cellH + 16;
  }

  // 10. 技术标签行
  if (data.tags.length > 0 && cursorY < 650) {
    let tx = contentX;
    ctx.font = `600 11.5px ${MONO_FONT}`;
    ctx.textBaseline = 'middle';
    for (const rawTag of data.tags.slice(0, 5)) {
      const label = `#${rawTag.replace(/^#/, '').slice(0, 16)}`;
      const pillW = ctx.measureText(label).width + 20;
      if (tx + pillW > contentX + contentW) break;
      drawRoundedRect(ctx, tx, cursorY, pillW, 26, 7);
      ctx.fillStyle = theme.tagBg;
      ctx.fill();
      ctx.strokeStyle = theme.tagBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = theme.tagText;
      ctx.fillText(label, tx + 10, cursorY + 13.5);
      tx += pillW + 8;
    }
  }

  // 11. 底部名片栏 + 11×11 几何 URL 指纹码
  const footerH = 120;
  const footerY = LOGICAL_H - pad - footerH - 14;
  drawRoundedRect(ctx, contentX, footerY, contentW, footerH, theme.patternStyle === 'academic-paper' ? 8 : 16);
  ctx.fillStyle = theme.footerBg;
  ctx.fill();
  ctx.strokeStyle = theme.footerBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  const leftX = contentX + 20;
  ctx.textBaseline = 'top';
  ctx.font = `700 15px ${theme.titleFont}`;
  ctx.fillStyle = theme.titleColor;
  ctx.fillText(data.author || '千禧 · DevLog', leftX, footerY + 20);

  ctx.font = `500 11.5px ${SANS_FONT}`;
  ctx.fillStyle = theme.mutedColor;
  const subMeta = data.publishedAt
    ? `${data.publishedAt} · AI 与大模型实战笔记`
    : 'AI 与大模型实战笔记 · 硬核工程知识库';
  ctx.fillText(subMeta, leftX, footerY + 44);

  const urlPillY = footerY + 72;
  const urlMaxW = contentW - 140;
  drawRoundedRect(ctx, leftX, urlPillY, urlMaxW, 28, 7);
  ctx.fillStyle = theme.categoryBg;
  ctx.fill();
  ctx.strokeStyle = theme.categoryBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = `600 11.5px ${MONO_FONT}`;
  ctx.fillStyle = theme.categoryText;
  ctx.textBaseline = 'middle';
  ctx.fillText(data.shortDisplay, leftX + 10, urlPillY + 14.5, urlMaxW - 20);

  const matrix = generateUrlFingerprintMatrix(data.fullUrl, 11);
  const matrixBox = 80;
  const matrixX = contentX + contentW - matrixBox - 18;
  const matrixY = footerY + 14;
  const cellPitch = matrixBox / 11;
  const cellDraw = cellPitch - 1.4;

  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix[r].length; c += 1) {
      const val = matrix[r][c];
      const px = matrixX + c * cellPitch;
      const py = matrixY + r * cellPitch;
      if (val === 2) {
        ctx.fillStyle = theme.fpFinder;
      } else if (val === 1) {
        ctx.fillStyle = theme.fpCellOn;
      } else {
        ctx.fillStyle = theme.fpCellOff;
      }
      drawRoundedRect(ctx, px, py, cellDraw, cellDraw, 1.6);
      ctx.fill();
    }
  }

  ctx.font = `600 9px ${MONO_FONT}`;
  ctx.fillStyle = theme.mutedColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`FP:${data.hashCode}`, matrixX + matrixBox / 2, matrixY + matrixBox + 6);
  ctx.textAlign = 'left';

  ctx.restore();
}

/**
 * 生成严格 `escapeXml` 转义的独立矢量海报 `.svg`（600×840 逻辑画布，无限缩放不失真）。
 */
export function buildPosterSvg(
  data: ResolvedPosterData,
  themeId: SharePosterThemeId = 'cyber-dark',
): string {
  const canonicalId = normalizePosterThemeId(themeId, 'cyber-dark');
  const theme = POSTER_THEMES[canonicalId];
  const pad = 26;
  const contentX = 52;
  const contentW = LOGICAL_W - contentX * 2;
  const frameRadius = theme.patternStyle === 'academic-paper' ? 6 : 20;
  const cardRadius = theme.patternStyle === 'academic-paper' ? 8 : 16;

  const parts: string[] = [];
  const safeAria = escapeXml(`${data.title} - DevLog 分享海报 (${theme.name})`);
  const safeTitleFont = escapeXml(theme.titleFont);
  const safeQuoteFont = escapeXml(theme.quoteFont);
  const safeSansFont = escapeXml(SANS_FONT);
  const safeMonoFont = escapeXml(MONO_FONT);

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${LOGICAL_W}" height="${LOGICAL_H}" viewBox="0 0 ${LOGICAL_W} ${LOGICAL_H}" role="img" aria-label="${safeAria}" data-poster-theme="${canonicalId}">`,
  );

  // Defs: gradients & pattern
  parts.push('<defs>');
  parts.push(
    `  <linearGradient id="poster-bg" x1="0" y1="0" x2="${LOGICAL_W}" y2="${LOGICAL_H}" gradientUnits="userSpaceOnUse">`,
    `    <stop offset="0%" stop-color="${theme.bgTop}" />`,
    `    <stop offset="100%" stop-color="${theme.bgBottom}" />`,
    '  </linearGradient>',
  );
  parts.push(
    `  <radialGradient id="poster-glow-a" cx="${LOGICAL_W * 0.85}" cy="95" r="290" gradientUnits="userSpaceOnUse">`,
    `    <stop offset="0%" stop-color="${theme.glowA}" />`,
    '    <stop offset="100%" stop-color="rgba(0,0,0,0)" />',
    '  </radialGradient>',
  );
  parts.push(
    `  <radialGradient id="poster-glow-b" cx="90" cy="${LOGICAL_H - 130}" r="260" gradientUnits="userSpaceOnUse">`,
    `    <stop offset="0%" stop-color="${theme.glowB}" />`,
    '    <stop offset="100%" stop-color="rgba(0,0,0,0)" />',
    '  </radialGradient>',
  );
  parts.push(
    `  <linearGradient id="poster-divider" x1="${contentX}" y1="0" x2="${contentX + contentW}" y2="0" gradientUnits="userSpaceOnUse">`,
    `    <stop offset="0%" stop-color="${theme.dividerStart}" />`,
    `    <stop offset="100%" stop-color="${theme.dividerEnd}" />`,
    '  </linearGradient>',
  );
  if (theme.patternStyle === 'academic-paper') {
    parts.push(
      '  <pattern id="poster-pattern" width="32" height="32" patternUnits="userSpaceOnUse">',
      `    <line x1="0" y1="31.5" x2="32" y2="31.5" stroke="${theme.gridDot}" stroke-width="0.75" />`,
      '  </pattern>',
    );
  } else if (theme.patternStyle === 'matrix-grid') {
    parts.push(
      '  <pattern id="poster-pattern" width="22" height="22" patternUnits="userSpaceOnUse">',
      `    <rect x="0" y="0" width="1.5" height="3.2" fill="${theme.gridDot}" />`,
      '  </pattern>',
    );
  } else {
    parts.push(
      '  <pattern id="poster-pattern" width="24" height="24" patternUnits="userSpaceOnUse">',
      `    <rect x="0" y="0" width="1.5" height="1.5" fill="${theme.gridDot}" />`,
      '  </pattern>',
    );
  }
  parts.push('</defs>');

  // 1-3. Background, glows & pattern
  parts.push(`  <rect x="0" y="0" width="${LOGICAL_W}" height="${LOGICAL_H}" fill="url(#poster-bg)" />`);
  parts.push(`  <rect x="0" y="0" width="${LOGICAL_W}" height="${LOGICAL_H}" fill="url(#poster-glow-a)" />`);
  parts.push(`  <rect x="0" y="0" width="${LOGICAL_W}" height="${LOGICAL_H}" fill="url(#poster-glow-b)" />`);
  parts.push(`  <rect x="28" y="28" width="${LOGICAL_W - 56}" height="${LOGICAL_H - 56}" fill="url(#poster-pattern)" />`);

  // 4. Outer frame + optional inner frame + 4 corner reticles
  parts.push(
    `  <rect x="${pad}" y="${pad}" width="${LOGICAL_W - pad * 2}" height="${LOGICAL_H - pad * 2}" rx="${frameRadius}" fill="none" stroke="${theme.frameStroke}" stroke-width="${theme.patternStyle === 'academic-paper' ? '1.5' : '1.25'}" />`,
  );
  if (theme.innerFrameStroke) {
    parts.push(
      `  <rect x="${pad + 6}" y="${pad + 6}" width="${LOGICAL_W - (pad + 6) * 2}" height="${LOGICAL_H - (pad + 6) * 2}" rx="3" fill="none" stroke="${theme.innerFrameStroke}" stroke-width="0.9" />`,
    );
  }

  const arm = 14;
  const corners: Array<[number, number, number, number]> = [
    [pad + 10, pad + 10, 1, 1],
    [LOGICAL_W - pad - 10, pad + 10, -1, 1],
    [pad + 10, LOGICAL_H - pad - 10, 1, -1],
    [LOGICAL_W - pad - 10, LOGICAL_H - pad - 10, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    parts.push(
      `  <path d="M ${cx} ${cy + dy * arm} L ${cx} ${cy} L ${cx + dx * arm} ${cy}" fill="none" stroke="${theme.cornerStroke}" stroke-width="2" stroke-linecap="square" />`,
    );
  }

  // 5. Header pills & fingerprint badge
  let cursorY = 66;
  const brandLabel = 'DEVLOG // 2026';
  const brandW = Math.round(estimateTextWidth(brandLabel, 11) + 22);
  parts.push(
    `  <rect x="${contentX}" y="${cursorY}" width="${brandW}" height="24" rx="6" fill="${theme.brandPillBg}" />`,
    `  <text x="${contentX + 10}" y="${cursorY + 16}" fill="${theme.brandPillText}" font-family="${safeMonoFont}" font-size="11" font-weight="700">${escapeXml(brandLabel)}</text>`,
  );

  if (data.category) {
    const catText = data.category.slice(0, 14);
    const catX = contentX + brandW + 10;
    const catW = Math.round(estimateTextWidth(catText, 11) + 22);
    parts.push(
      `  <rect x="${catX}" y="${cursorY}" width="${catW}" height="24" rx="6" fill="${theme.categoryBg}" stroke="${theme.categoryBorder}" stroke-width="1" />`,
      `  <text x="${catX + 10}" y="${cursorY + 16}" fill="${theme.categoryText}" font-family="${safeMonoFont}" font-size="11" font-weight="700">${escapeXml(catText)}</text>`,
    );
  }

  parts.push(
    `  <text x="${contentX + contentW}" y="${cursorY + 16}" text-anchor="end" fill="${theme.mutedColor}" font-family="${safeMonoFont}" font-size="10.5" font-weight="600">${escapeXml(`${theme.badge} · #${data.hashCode}`)}</text>`,
  );

  cursorY += 54;

  // 6. Title lines
  const titleFontSize = data.title.length > 34 ? 25 : 29;
  const titleLineHeight = Math.round(titleFontSize * 1.4);
  const titleLines = wrapTextByMeasurer(data.title, contentW, 3, (s) => estimateTextWidth(s, titleFontSize));
  for (const line of titleLines) {
    parts.push(
      `  <text x="${contentX}" y="${cursorY + titleFontSize}" fill="${theme.titleColor}" font-family="${safeTitleFont}" font-size="${titleFontSize}" font-weight="800">${escapeXml(line)}</text>`,
    );
    cursorY += titleLineHeight;
  }

  cursorY += 16;

  // 7. Divider
  parts.push(`  <rect x="${contentX}" y="${cursorY}" width="${contentW}" height="2.5" fill="url(#poster-divider)" />`);
  cursorY += 24;

  // 8. Quote card
  const quoteText = data.quote.trim() || DEFAULT_POSTER_QUOTE;
  const quoteBoxPadX = 24;
  const quoteBoxPadY = 22;
  const quoteLines = wrapTextByMeasurer(
    quoteText,
    contentW - quoteBoxPadX * 2 - 8,
    6,
    (s) => estimateTextWidth(s, 16.5),
  );
  const quoteLineH = 29;
  const quoteBoxH = Math.max(138, quoteLines.length * quoteLineH + quoteBoxPadY * 2 + 12);

  parts.push(
    `  <rect x="${contentX}" y="${cursorY}" width="${contentW}" height="${quoteBoxH}" rx="${cardRadius}" fill="${theme.quoteBg}" stroke="${theme.quoteBorder}" stroke-width="1" />`,
    `  <rect x="${contentX + 10}" y="${cursorY + 16}" width="4" height="${quoteBoxH - 32}" rx="2" fill="${theme.quoteAccent}" />`,
    `  <text x="${contentX + contentW - 56}" y="${cursorY + 58}" fill="${theme.quoteGlyphColor}" font-family="Georgia, serif" font-size="76" font-weight="900">“</text>`,
  );

  let qY = cursorY + quoteBoxPadY + 18;
  for (const qLine of quoteLines) {
    parts.push(
      `  <text x="${contentX + quoteBoxPadX + 4}" y="${qY}" fill="${theme.quoteText}" font-family="${safeQuoteFont}" font-size="16.5" font-weight="500">${escapeXml(qLine)}</text>`,
    );
    qY += quoteLineH;
  }

  cursorY += quoteBoxH + 20;

  // 9. Metrics row
  if (data.metrics.length > 0 && cursorY < 610) {
    const count = Math.min(data.metrics.length, 4);
    const gap = 10;
    const cellW = (contentW - gap * (count - 1)) / count;
    const cellH = 54;
    const metricRadius = theme.patternStyle === 'academic-paper' ? 6 : 10;
    for (let i = 0; i < count; i += 1) {
      const m = data.metrics[i];
      const mx = contentX + i * (cellW + gap);
      parts.push(
        `  <rect x="${mx.toFixed(1)}" y="${cursorY}" width="${cellW.toFixed(1)}" height="${cellH}" rx="${metricRadius}" fill="${theme.metricBg}" stroke="${theme.metricBorder}" stroke-width="1" />`,
        `  <text x="${(mx + 12).toFixed(1)}" y="${cursorY + 20}" fill="${theme.metricLabel}" font-family="${safeSansFont}" font-size="10.5" font-weight="500">${escapeXml(String(m.label).slice(0, 10))}</text>`,
        `  <text x="${(mx + 12).toFixed(1)}" y="${cursorY + 41}" fill="${theme.metricValue}" font-family="${safeMonoFont}" font-size="15" font-weight="700">${escapeXml(String(m.value).slice(0, 12))}</text>`,
      );
    }
    cursorY += cellH + 16;
  }

  // 10. Tags row
  if (data.tags.length > 0 && cursorY < 650) {
    let tx = contentX;
    for (const rawTag of data.tags.slice(0, 5)) {
      const label = `#${rawTag.replace(/^#/, '').slice(0, 16)}`;
      const pillW = Math.round(estimateTextWidth(label, 11.5) + 22);
      if (tx + pillW > contentX + contentW) break;
      parts.push(
        `  <rect x="${tx}" y="${cursorY}" width="${pillW}" height="26" rx="7" fill="${theme.tagBg}" stroke="${theme.tagBorder}" stroke-width="1" />`,
        `  <text x="${tx + 10}" y="${cursorY + 17}" fill="${theme.tagText}" font-family="${safeMonoFont}" font-size="11.5" font-weight="600">${escapeXml(label)}</text>`,
      );
      tx += pillW + 8;
    }
  }

  // 11. Footer card + 11×11 vector fingerprint matrix
  const footerH = 120;
  const footerY = LOGICAL_H - pad - footerH - 14;
  const leftX = contentX + 20;
  const subMeta = data.publishedAt
    ? `${data.publishedAt} · AI 与大模型实战笔记`
    : 'AI 与大模型实战笔记 · 硬核工程知识库';
  const urlPillY = footerY + 72;
  const urlMaxW = contentW - 140;

  parts.push(
    `  <rect x="${contentX}" y="${footerY}" width="${contentW}" height="${footerH}" rx="${cardRadius}" fill="${theme.footerBg}" stroke="${theme.footerBorder}" stroke-width="1" />`,
    `  <text x="${leftX}" y="${footerY + 34}" fill="${theme.titleColor}" font-family="${safeTitleFont}" font-size="15" font-weight="700">${escapeXml(data.author || '千禧 · DevLog')}</text>`,
    `  <text x="${leftX}" y="${footerY + 56}" fill="${theme.mutedColor}" font-family="${safeSansFont}" font-size="11.5" font-weight="500">${escapeXml(subMeta)}</text>`,
    `  <rect x="${leftX}" y="${urlPillY}" width="${urlMaxW}" height="28" rx="7" fill="${theme.categoryBg}" stroke="${theme.categoryBorder}" stroke-width="1" />`,
    `  <text x="${leftX + 10}" y="${urlPillY + 18}" fill="${theme.categoryText}" font-family="${safeMonoFont}" font-size="11" font-weight="600">${escapeXml(data.shortDisplay)}</text>`,
  );

  const matrix = generateUrlFingerprintMatrix(data.fullUrl, 11);
  const matrixBox = 80;
  const matrixX = contentX + contentW - matrixBox - 18;
  const matrixY = footerY + 14;
  const cellPitch = matrixBox / 11;
  const cellDraw = cellPitch - 1.4;

  parts.push('  <g aria-hidden="true">');
  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix[r].length; c += 1) {
      const val = matrix[r][c];
      const px = matrixX + c * cellPitch;
      const py = matrixY + r * cellPitch;
      const fill = val === 2 ? theme.fpFinder : val === 1 ? theme.fpCellOn : theme.fpCellOff;
      parts.push(
        `    <rect x="${px.toFixed(2)}" y="${py.toFixed(2)}" width="${cellDraw.toFixed(2)}" height="${cellDraw.toFixed(2)}" rx="1.6" fill="${fill}" />`,
      );
    }
  }
  parts.push('  </g>');
  parts.push(
    `  <text x="${(matrixX + matrixBox / 2).toFixed(1)}" y="${matrixY + matrixBox + 15}" text-anchor="middle" fill="${theme.mutedColor}" font-family="${safeMonoFont}" font-size="9" font-weight="600">${escapeXml(`FP:${data.hashCode}`)}</text>`,
  );

  parts.push('</svg>');
  return parts.join('\n');
}

/**
 * 将 PNG Blob 写入系统剪贴板；当浏览器或非 HTTPS 环境不支持图片剪贴板时优雅降级为复制规范短链。
 */
export async function copyPosterImageBlobToClipboard(
  blob: Blob | null,
  fallbackUrl: string,
): Promise<'copied-img' | 'copy-fallback'> {
  try {
    const canWriteImage =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.clipboard?.write) &&
      typeof ClipboardItem !== 'undefined';

    if (blob && canWriteImage) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied-img';
    }
  } catch {
    // 剪贴板权限拒绝或实现差异时自动降级
  }

  try {
    await copyToClipboard(fallbackUrl);
  } catch {
    // 忽略降级复制异常，保留非阻塞提示
  }
  return 'copy-fallback';
}

type PosterActionStatus =
  | 'idle'
  | 'downloaded'
  | 'downloaded-svg'
  | 'copied-img'
  | 'copied-url'
  | 'copy-fallback';

export const SharePosterModal: React.FC<SharePosterModalProps> = ({
  isOpen,
  onClose,
  payload,
}) => {
  const [eventPayload, setEventPayload] = useState<SharePosterPayload | null>(null);
  const [activeTheme, setActiveTheme] = useState<CanonicalPosterThemeId>(() => loadSavedPosterTheme());
  const [customQuote, setCustomQuote] = useState<string>('');
  const [actionStatus, setActionStatus] = useState<PosterActionStatus>('idle');
  const [busy, setBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const controlled = typeof isOpen === 'boolean';
  const effectiveOpen = controlled ? isOpen : eventPayload !== null;
  const activePayload = controlled ? (payload ?? null) : eventPayload;

  // 监听全局 `devlog:open-share-poster` 事件
  useEffect(() => {
    if (controlled) return;
    const handleOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<SharePosterPayload>).detail;
      if (!detail || typeof detail.title !== 'string' || !detail.title.trim()) return;
      setEventPayload(detail);
      setActiveTheme(resolveInitialPosterTheme(detail.theme));
      setCustomQuote(clampPosterQuote((detail.quote || detail.subtitle || '').trim()));
      setActionStatus('idle');
    };
    window.addEventListener(OPEN_SHARE_POSTER_EVENT, handleOpen as EventListener);
    return () => {
      window.removeEventListener(OPEN_SHARE_POSTER_EVENT, handleOpen as EventListener);
    };
  }, [controlled]);

  // 受控模式更新初始金句与主题
  useEffect(() => {
    if (!effectiveOpen || !activePayload) return;
    setCustomQuote(clampPosterQuote((activePayload.quote || activePayload.subtitle || '').trim()));
    setActiveTheme(resolveInitialPosterTheme(activePayload.theme));
    setActionStatus('idle');
  }, [effectiveOpen, activePayload]);

  const handleClose = useCallback(() => {
    if (controlled) {
      onClose?.();
    } else {
      setEventPayload(null);
    }
  }, [controlled, onClose]);

  const handleSelectTheme = useCallback((nextTheme: CanonicalPosterThemeId) => {
    const saved = savePosterTheme(nextTheme);
    setActiveTheme(saved);
  }, []);

  useEffect(() => {
    if (!effectiveOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveOpen, handleClose]);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const flashStatus = useCallback((next: PosterActionStatus) => {
    setActionStatus(next);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setActionStatus('idle');
    }, 2800);
  }, []);

  const defaultQuote = useMemo(() => {
    if (!activePayload) return '';
    return clampPosterQuote((activePayload.quote || activePayload.subtitle || '').trim());
  }, [activePayload]);

  const resolvedData = useMemo(() => {
    if (!activePayload) return null;
    return resolvePosterData(activePayload, customQuote);
  }, [activePayload, customQuote]);

  // 实时重绘 2× Retina Canvas
  useEffect(() => {
    if (!effectiveOpen || !resolvedData || !canvasRef.current) return;
    renderPosterToCanvas(canvasRef.current, resolvedData, POSTER_THEMES[activeTheme]);
  }, [effectiveOpen, resolvedData, activeTheme]);

  const exportBlob = useCallback((): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.toBlob !== 'function') return Promise.resolve(null);
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 1.0);
    });
  }, []);

  const handleDownloadPng = useCallback(async () => {
    if (!resolvedData || busy) return;
    setBusy(true);
    try {
      const blob = await exportBlob();
      if (!blob) return;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `devlog-poster-${activeTheme}-${resolvedData.hashCode.toLowerCase()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
      flashStatus('downloaded');
    } finally {
      setBusy(false);
    }
  }, [resolvedData, busy, exportBlob, activeTheme, flashStatus]);

  const handleCopyImage = useCallback(async () => {
    if (!resolvedData || busy) return;
    setBusy(true);
    try {
      const blob = await exportBlob();
      const status = await copyPosterImageBlobToClipboard(blob, resolvedData.fullUrl);
      flashStatus(status);
    } finally {
      setBusy(false);
    }
  }, [resolvedData, busy, exportBlob, flashStatus]);

  const handleDownloadSvg = useCallback(() => {
    if (!resolvedData || busy) return;
    setBusy(true);
    try {
      const svgMarkup = buildPosterSvg(resolvedData, activeTheme);
      const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `devlog-poster-${activeTheme}-${resolvedData.hashCode.toLowerCase()}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
      flashStatus('downloaded-svg');
    } finally {
      setBusy(false);
    }
  }, [resolvedData, busy, activeTheme, flashStatus]);

  const handleCopyUrl = useCallback(async () => {
    if (!resolvedData) return;
    const ok = await copyToClipboard(resolvedData.fullUrl);
    if (ok) {
      flashStatus('copied-url');
    }
  }, [resolvedData, flashStatus]);

  if (!effectiveOpen || !resolvedData) return null;

  const activeSpec = POSTER_THEMES[activeTheme];
  const quoteModified = customQuote !== defaultQuote;

  return (
    <div
      className="fixed inset-0 z-[92] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-poster-modal-title"
      data-testid="share-poster-modal"
      data-poster-theme={activeTheme}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full sm:max-w-4xl max-h-[94vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
              <Sparkles className="w-3.5 h-3.5" />
              <span>2× RETINA POSTER STUDIO 2.0 · {activeSpec.badge}</span>
            </div>
            <h2
              id="share-poster-modal-title"
              className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate mt-0.5"
            >
              学术与极客分享海报工坊
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="关闭海报生成器"
            className="shrink-0 p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 主体：左侧 Retina 预览 + 右侧主题/金句/三通道导出控制 */}
        <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[minmax(0,340px)_1fr] gap-5 sm:gap-6 items-start">
          {/* Canvas 预览区 */}
          <div className="flex flex-col items-center gap-2">
            <div
              className={`w-full max-w-[330px] rounded-2xl overflow-hidden border shadow-xl transition-colors ${
                activeSpec.isLight
                  ? 'border-stone-300 bg-[#FCF9F2]'
                  : 'border-slate-200/90 dark:border-slate-800 bg-slate-950'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={LOGICAL_W * RETINA_SCALE}
                height={LOGICAL_H * RETINA_SCALE}
                className="block w-full h-auto"
                aria-label="分享海报实时预览"
                data-testid="share-poster-canvas"
              />
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums text-center">
              1200 × 1680 px · PNG 2× Retina &amp; 矢量 SVG · {activeSpec.name}
            </span>
          </div>

          {/* 右侧控制面板 */}
          <div className="space-y-4 min-w-0">
            {/* 4 套设计师主题一键切换 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  设计师主题（4 套高颜值预设 · 自动记忆偏好）
                </label>
                <span className="text-[10px] font-mono text-slate-400">{activeTheme}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {POSTER_THEME_ORDER.map((id) => {
                  const spec = POSTER_THEMES[id];
                  const active = activeTheme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`poster-theme-btn-${id}`}
                      onClick={() => handleSelectTheme(id)}
                      aria-pressed={active}
                      className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all ${
                        active
                          ? 'border-primary-500 bg-primary-50/75 dark:bg-primary-500/15 ring-1 ring-primary-500/35'
                          : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-lg border bg-gradient-to-br shrink-0 shadow-inner ${spec.swatchClass}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {spec.name}
                        </span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {spec.shortDesc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 可编辑核心金句 / 批注定制 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="share-poster-quote-input"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Quote className="w-3.5 h-3.5 text-primary-500" />
                  <span>✨ 核心金句 / 批注定制（实时重绘）</span>
                </label>
                <div className="inline-flex items-center gap-2">
                  {quoteModified && (
                    <button
                      type="button"
                      data-testid="poster-quote-reset-btn"
                      onClick={() => setCustomQuote(defaultQuote)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:underline"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复默认</span>
                    </button>
                  )}
                  <span
                    data-testid="poster-quote-counter"
                    className="text-[11px] font-mono text-slate-400 tabular-nums"
                  >
                    {customQuote.length}/{MAX_POSTER_QUOTE_LENGTH}
                  </span>
                </div>
              </div>
              <textarea
                id="share-poster-quote-input"
                data-testid="poster-quote-input"
                rows={4}
                maxLength={MAX_POSTER_QUOTE_LENGTH}
                value={customQuote}
                onChange={(e) => setCustomQuote(clampPosterQuote(e.target.value))}
                placeholder="输入你最想分享的核心观点、论文结论或金句批注..."
                className="w-full rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/70 px-3 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 resize-none leading-relaxed"
              />
            </div>

            {/* 规范短链与 URL 指纹信息 */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Canonical Short URL · FP:{resolvedData.hashCode}
                </div>
                <div className="text-xs font-mono text-slate-700 dark:text-slate-200 truncate mt-0.5">
                  {resolvedData.shortDisplay}
                </div>
              </div>
              <button
                type="button"
                data-testid="poster-copy-url-btn"
                onClick={() => void handleCopyUrl()}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                {actionStatus === 'copied-url' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5" />
                    <span>复制短链</span>
                  </>
                )}
              </button>
            </div>

            {/* 三通道高清导出按钮组 */}
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="poster-download-png-btn"
                  disabled={busy}
                  onClick={() => void handleDownloadPng()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 disabled:opacity-60 transition-colors"
                >
                  {actionStatus === 'downloaded' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600" />
                      <span>已保存 2× Retina PNG</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>⬇ 下载 2× Retina PNG</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  data-testid="poster-copy-image-btn"
                  disabled={busy}
                  onClick={() => void handleCopyImage()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-primary-200 dark:border-primary-500/35 bg-primary-50/80 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/25 disabled:opacity-60 transition-colors"
                >
                  {actionStatus === 'copied-img' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-500" />
                      <span>海报图片已复制（可 Ctrl+V）</span>
                    </>
                  ) : actionStatus === 'copy-fallback' ? (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>当前环境受限，已复制短链</span>
                    </>
                  ) : (
                    <>
                      <ImageIcon className="w-4 h-4" />
                      <span>📋 复制海报图片到剪贴板</span>
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                data-testid="poster-download-svg-btn"
                disabled={busy}
                onClick={handleDownloadSvg}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 hover:border-primary-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors"
              >
                {actionStatus === 'downloaded-svg' ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-500" />
                    <span>已导出无损矢量 SVG 海报</span>
                  </>
                ) : (
                  <>
                    <FileCode2 className="w-4 h-4" />
                    <span>⬇ 导出矢量 SVG 海报（无限放大不失真）</span>
                  </>
                )}
              </button>

              {actionStatus !== 'idle' && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="poster-action-status"
                  className="text-[11px] text-center font-medium text-slate-500 dark:text-slate-400"
                >
                  {actionStatus === 'downloaded' && '已导出 1200×1680 2× Retina 高清 PNG 海报。'}
                  {actionStatus === 'downloaded-svg' && '已导出严格 XML 转义的独立矢量 SVG 海报，适合印刷与 PPT 嵌入。'}
                  {actionStatus === 'copied-img' && '高清 PNG 已写入剪贴板，可直接 Ctrl+V 粘贴至微信 / 飞书 / Slack。'}
                  {actionStatus === 'copy-fallback' && '当前浏览器不支持图片剪贴板写入，已降级复制规范短链，或直接点击下载 PNG/SVG。'}
                  {actionStatus === 'copied-url' && '规范短链已复制到剪贴板。'}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SharePosterModal;
