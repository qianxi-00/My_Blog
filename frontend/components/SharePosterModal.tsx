import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Link2,
  Quote,
  Sparkles,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../utils/helpers';

export const OPEN_SHARE_POSTER_EVENT = 'devlog:open-share-poster';

export type SharePosterThemeId = 'midnight' | 'academic' | 'amber';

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

interface PosterThemeSpec {
  id: SharePosterThemeId;
  name: string;
  badge: string;
  bgTop: string;
  bgBottom: string;
  glowA: string;
  glowB: string;
  gridDot: string;
  frameStroke: string;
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

const POSTER_THEMES: Record<SharePosterThemeId, PosterThemeSpec> = {
  midnight: {
    id: 'midnight',
    name: '深邃暗夜墨蓝',
    badge: 'CYBER EDITORIAL',
    bgTop: '#060B18',
    bgBottom: '#0D172B',
    glowA: 'rgba(56, 189, 248, 0.22)',
    glowB: 'rgba(129, 140, 248, 0.18)',
    gridDot: 'rgba(148, 163, 184, 0.14)',
    frameStroke: 'rgba(56, 189, 248, 0.22)',
    cornerStroke: '#38BDF8',
    brandPillBg: '#38BDF8',
    brandPillText: '#04101F',
    categoryBg: 'rgba(56, 189, 248, 0.12)',
    categoryBorder: 'rgba(56, 189, 248, 0.34)',
    categoryText: '#7DD3FC',
    titleColor: '#F8FAFC',
    mutedColor: '#94A3B8',
    dividerStart: '#38BDF8',
    dividerEnd: 'rgba(129, 140, 248, 0.15)',
    quoteBg: 'rgba(15, 23, 42, 0.72)',
    quoteBorder: 'rgba(148, 163, 184, 0.2)',
    quoteAccent: '#38BDF8',
    quoteText: '#E2E8F0',
    quoteGlyphColor: 'rgba(56, 189, 248, 0.14)',
    metricBg: 'rgba(15, 23, 42, 0.78)',
    metricBorder: 'rgba(56, 189, 248, 0.2)',
    metricLabel: '#94A3B8',
    metricValue: '#38BDF8',
    tagBg: 'rgba(30, 41, 59, 0.9)',
    tagBorder: 'rgba(148, 163, 184, 0.24)',
    tagText: '#CBD5E1',
    footerBg: 'rgba(7, 12, 24, 0.85)',
    footerBorder: 'rgba(56, 189, 248, 0.2)',
    fpCellOn: '#38BDF8',
    fpCellOff: 'rgba(148, 163, 184, 0.14)',
    fpFinder: '#E0F2FE',
    swatchClass: 'from-slate-950 via-sky-950 to-indigo-950 border-sky-500/50',
  },
  academic: {
    id: 'academic',
    name: '极简学术白',
    badge: 'MONOGRAPH NOTE',
    bgTop: '#FCFBF8',
    bgBottom: '#F1F5F9',
    glowA: 'rgba(14, 165, 233, 0.08)',
    glowB: 'rgba(99, 102, 241, 0.06)',
    gridDot: 'rgba(15, 23, 42, 0.09)',
    frameStroke: 'rgba(15, 23, 42, 0.14)',
    cornerStroke: '#0369A1',
    brandPillBg: '#0F172A',
    brandPillText: '#FFFFFF',
    categoryBg: 'rgba(2, 132, 199, 0.08)',
    categoryBorder: 'rgba(2, 132, 199, 0.28)',
    categoryText: '#0369A1',
    titleColor: '#0F172A',
    mutedColor: '#475569',
    dividerStart: '#0F172A',
    dividerEnd: 'rgba(15, 23, 42, 0.08)',
    quoteBg: 'rgba(255, 255, 255, 0.92)',
    quoteBorder: 'rgba(15, 23, 42, 0.12)',
    quoteAccent: '#0284C7',
    quoteText: '#1E293B',
    quoteGlyphColor: 'rgba(2, 132, 199, 0.1)',
    metricBg: '#FFFFFF',
    metricBorder: 'rgba(15, 23, 42, 0.12)',
    metricLabel: '#64748B',
    metricValue: '#0F172A',
    tagBg: '#FFFFFF',
    tagBorder: 'rgba(15, 23, 42, 0.15)',
    tagText: '#334155',
    footerBg: 'rgba(255, 255, 255, 0.92)',
    footerBorder: 'rgba(15, 23, 42, 0.14)',
    fpCellOn: '#0F172A',
    fpCellOff: 'rgba(15, 23, 42, 0.08)',
    fpFinder: '#0369A1',
    swatchClass: 'from-stone-50 via-white to-slate-100 border-slate-300',
  },
  amber: {
    id: 'amber',
    name: '琥珀金句卡',
    badge: 'GOLDEN QUOTE',
    bgTop: '#161009',
    bgBottom: '#23170B',
    glowA: 'rgba(245, 158, 11, 0.24)',
    glowB: 'rgba(251, 191, 36, 0.14)',
    gridDot: 'rgba(251, 191, 36, 0.13)',
    frameStroke: 'rgba(245, 158, 11, 0.28)',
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
    quoteBg: 'rgba(28, 19, 10, 0.78)',
    quoteBorder: 'rgba(245, 158, 11, 0.3)',
    quoteAccent: '#F59E0B',
    quoteText: '#FFFBEB',
    quoteGlyphColor: 'rgba(245, 158, 11, 0.18)',
    metricBg: 'rgba(36, 24, 12, 0.85)',
    metricBorder: 'rgba(245, 158, 11, 0.25)',
    metricLabel: '#D6B88D',
    metricValue: '#FBBF24',
    tagBg: 'rgba(42, 28, 14, 0.88)',
    tagBorder: 'rgba(245, 158, 11, 0.28)',
    tagText: '#FDE68A',
    footerBg: 'rgba(18, 12, 6, 0.88)',
    footerBorder: 'rgba(245, 158, 11, 0.28)',
    fpCellOn: '#F59E0B',
    fpCellOff: 'rgba(251, 191, 36, 0.12)',
    fpFinder: '#FEF3C7',
    swatchClass: 'from-stone-950 via-amber-950 to-yellow-950 border-amber-500/50',
  },
};

const THEME_ORDER: SharePosterThemeId[] = ['midnight', 'academic', 'amber'];
const LOGICAL_W = 600;
const LOGICAL_H = 840;
const RETINA_SCALE = 2;

const SANS_FONT = '"PingFang SC", "Microsoft YaHei", "Inter", system-ui, -apple-system, sans-serif';
const MONO_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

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
      // 中心品牌菱形留白/点缀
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

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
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
      if (ctx.measureText(candidate).width > maxWidth && current) {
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

  // 若仍有剩余字符被截断，则给末行优雅追加省略号
  const joinedLen = lines.join('').length;
  const compactSourceLen = normalized.replace(/\s+/g, '').length;
  if (lines.length === maxLines && joinedLen < compactSourceLen) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

function renderPosterToCanvas(
  canvas: HTMLCanvasElement,
  data: {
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
  },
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

  // 3. 工程点阵网格
  ctx.fillStyle = theme.gridDot;
  for (let gx = 28; gx < LOGICAL_W - 20; gx += 24) {
    for (let gy = 28; gy < LOGICAL_H - 20; gy += 24) {
      ctx.fillRect(gx, gy, 1.4, 1.4);
    }
  }

  // 4. 赛博社论外框 + 四角准星
  const pad = 26;
  drawRoundedRect(ctx, pad, pad, LOGICAL_W - pad * 2, LOGICAL_H - pad * 2, 20);
  ctx.strokeStyle = theme.frameStroke;
  ctx.lineWidth = 1.25;
  ctx.stroke();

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

  // 6. 主标题（自适应字号）
  const titleFontSize = data.title.length > 34 ? 26 : 30;
  const titleLineHeight = Math.round(titleFontSize * 1.38);
  ctx.font = `800 ${titleFontSize}px ${SANS_FONT}`;
  ctx.fillStyle = theme.titleColor;
  ctx.textBaseline = 'top';
  const titleLines = wrapCanvasText(ctx, data.title, contentW, 3);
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

  // 8. 金句 / 导语社论卡片
  const quoteText = data.quote.trim() || '深耕 AI 与大模型系统工程，记录第一性原理拆解与真实生产实践。';
  const quoteBoxPadX = 24;
  const quoteBoxPadY = 22;
  ctx.font = `500 16.5px ${SANS_FONT}`;
  const quoteLines = wrapCanvasText(ctx, quoteText, contentW - quoteBoxPadX * 2 - 8, 6);
  const quoteLineH = 29;
  const quoteBoxH = Math.max(138, quoteLines.length * quoteLineH + quoteBoxPadY * 2 + 12);

  drawRoundedRect(ctx, contentX, cursorY, contentW, quoteBoxH, 16);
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
  ctx.font = `900 76px Georgia, serif`;
  ctx.fillStyle = theme.quoteGlyphColor;
  ctx.textBaseline = 'top';
  ctx.fillText('“', contentX + contentW - 56, cursorY - 6);
  ctx.restore();

  ctx.font = `500 16.5px ${SANS_FONT}`;
  ctx.fillStyle = theme.quoteText;
  ctx.textBaseline = 'top';
  let qY = cursorY + quoteBoxPadY + 4;
  for (const qLine of quoteLines) {
    ctx.fillText(qLine, contentX + quoteBoxPadX + 4, qY);
    qY += quoteLineH;
  }

  cursorY += quoteBoxH + 20;

  // 9. 核心指标胶囊条（如有 metrics）
  if (data.metrics.length > 0 && cursorY < 610) {
    const count = Math.min(data.metrics.length, 4);
    const gap = 10;
    const cellW = (contentW - gap * (count - 1)) / count;
    const cellH = 54;
    for (let i = 0; i < count; i += 1) {
      const m = data.metrics[i];
      const mx = contentX + i * (cellW + gap);
      drawRoundedRect(ctx, mx, cursorY, cellW, cellH, 10);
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

  // 10. 技术标签行（最多 4 个）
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

  // 11. 底部名片栏 + 纯前端几何 URL 指纹码
  const footerH = 120;
  const footerY = LOGICAL_H - pad - footerH - 14;
  drawRoundedRect(ctx, contentX, footerY, contentW, footerH, 16);
  ctx.fillStyle = theme.footerBg;
  ctx.fill();
  ctx.strokeStyle = theme.footerBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 左侧署名与短链
  const leftX = contentX + 20;
  ctx.textBaseline = 'top';
  ctx.font = `700 15px ${SANS_FONT}`;
  ctx.fillStyle = theme.titleColor;
  ctx.fillText(data.author || '千禧 · DevLog', leftX, footerY + 20);

  ctx.font = `500 11.5px ${SANS_FONT}`;
  ctx.fillStyle = theme.mutedColor;
  const subMeta = data.publishedAt
    ? `${data.publishedAt} · AI 与大模型实战笔记`
    : 'AI 与大模型实战笔记 · 硬核工程知识库';
  ctx.fillText(subMeta, leftX, footerY + 44);

  // 规范短链胶囊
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

  // 右侧 11×11 几何 URL 指纹码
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

export const SharePosterModal: React.FC<SharePosterModalProps> = ({
  isOpen,
  onClose,
  payload,
}) => {
  const [eventPayload, setEventPayload] = useState<SharePosterPayload | null>(null);
  const [activeTheme, setActiveTheme] = useState<SharePosterThemeId>('midnight');
  const [customQuote, setCustomQuote] = useState<string>('');
  const [actionStatus, setActionStatus] = useState<'idle' | 'downloaded' | 'copied-img' | 'copied-url' | 'copy-fallback'>('idle');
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
      setActiveTheme(detail.theme && POSTER_THEMES[detail.theme] ? detail.theme : 'midnight');
      setCustomQuote((detail.quote || detail.subtitle || '').trim());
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
    setCustomQuote((activePayload.quote || activePayload.subtitle || '').trim());
    if (activePayload.theme && POSTER_THEMES[activePayload.theme]) {
      setActiveTheme(activePayload.theme);
    }
    setActionStatus('idle');
  }, [effectiveOpen, activePayload]);

  const handleClose = useCallback(() => {
    if (controlled) {
      onClose?.();
    } else {
      setEventPayload(null);
    }
  }, [controlled, onClose]);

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

  const flashStatus = useCallback((next: typeof actionStatus) => {
    setActionStatus(next);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setActionStatus('idle');
    }, 2400);
  }, []);

  const resolvedData = useMemo(() => {
    if (!activePayload) return null;
    const urlInfo = formatShortShareUrl(activePayload.url);
    const cleanedTags = (activePayload.tags || [])
      .map((t) => String(t || '').trim())
      .filter(Boolean)
      .slice(0, 5);
    return {
      title: activePayload.title.trim(),
      quote: customQuote,
      category: (activePayload.category || '技术精读').trim(),
      tags: cleanedTags,
      metrics: normalizeMetrics(activePayload.metrics),
      author: (activePayload.author || '千禧 · DevLog').trim(),
      publishedAt: (activePayload.publishedAt || '').trim().slice(0, 10),
      ...urlInfo,
    };
  }, [activePayload, customQuote]);

  // 实时重绘 2× Retina Canvas
  useEffect(() => {
    if (!effectiveOpen || !resolvedData || !canvasRef.current) return;
    renderPosterToCanvas(canvasRef.current, resolvedData, POSTER_THEMES[activeTheme]);
  }, [effectiveOpen, resolvedData, activeTheme]);

  const exportBlob = useCallback((): Promise<Blob | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return Promise.resolve(null);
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
      a.download = `devlog-poster-${resolvedData.hashCode.toLowerCase()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
      flashStatus('downloaded');
    } finally {
      setBusy(false);
    }
  }, [resolvedData, busy, exportBlob, flashStatus]);

  const handleCopyImage = useCallback(async () => {
    if (!resolvedData || busy) return;
    setBusy(true);
    try {
      const blob = await exportBlob();
      const canWriteImage =
        typeof navigator !== 'undefined' &&
        Boolean(navigator.clipboard?.write) &&
        typeof ClipboardItem !== 'undefined';

      if (blob && canWriteImage) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        flashStatus('copied-img');
        return;
      }
      // 浏览器不支持图片剪贴板时回退复制规范短链
      await copyToClipboard(resolvedData.fullUrl);
      flashStatus('copy-fallback');
    } catch {
      await copyToClipboard(resolvedData.fullUrl);
      flashStatus('copy-fallback');
    } finally {
      setBusy(false);
    }
  }, [resolvedData, busy, exportBlob, flashStatus]);

  const handleCopyUrl = useCallback(async () => {
    if (!resolvedData) return;
    const ok = await copyToClipboard(resolvedData.fullUrl);
    if (ok) {
      flashStatus('copied-url');
    }
  }, [resolvedData, flashStatus]);

  if (!effectiveOpen || !resolvedData) return null;

  return (
    <div
      className="fixed inset-0 z-[92] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-poster-modal-title"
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
              <span>2× RETINA SHARE POSTER ENGINE</span>
            </div>
            <h2
              id="share-poster-modal-title"
              className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate mt-0.5"
            >
              极客分享海报生成器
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

        {/* 主体：左侧 Retina 预览 + 右侧主题/金句/导出控制 */}
        <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[minmax(0,340px)_1fr] gap-5 sm:gap-6 items-start">
          {/* Canvas 预览区 */}
          <div className="flex flex-col items-center gap-2">
            <div className="w-full max-w-[330px] rounded-2xl overflow-hidden border border-slate-200/90 dark:border-slate-800 shadow-xl bg-slate-950">
              <canvas
                ref={canvasRef}
                width={LOGICAL_W * RETINA_SCALE}
                height={LOGICAL_H * RETINA_SCALE}
                className="block w-full h-auto"
                aria-label="分享海报实时预览"
              />
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              1200 × 1680 px · PNG 2× Retina · 零外部依赖
            </span>
          </div>

          {/* 右侧控制面板 */}
          <div className="space-y-4 min-w-0">
            {/* 3 套主题切换 */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                视觉主题（2026 赛博社论风）
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {THEME_ORDER.map((id) => {
                  const spec = POSTER_THEMES[id];
                  const active = activeTheme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveTheme(id)}
                      aria-pressed={active}
                      className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all ${
                        active
                          ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-500/15 ring-1 ring-primary-500/30'
                          : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md border bg-gradient-to-br shrink-0 ${spec.swatchClass}`}
                      />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {spec.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 自定义金句/导语微调 */}
            <div className="space-y-1.5">
              <label
                htmlFor="share-poster-quote-input"
                className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Quote className="w-3.5 h-3.5 text-primary-500" />
                  <span>金句 / 核心导语（实时重绘）</span>
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {customQuote.length}/220
                </span>
              </label>
              <textarea
                id="share-poster-quote-input"
                rows={4}
                maxLength={220}
                value={customQuote}
                onChange={(e) => setCustomQuote(e.target.value)}
                placeholder="输入你最想分享的核心观点、论文结论或金句摘录..."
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

            {/* 一键导出与剪贴板按钮 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDownloadPng()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 disabled:opacity-60 transition-colors"
              >
                {actionStatus === 'downloaded' ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600" />
                    <span>已保存高清 PNG</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>下载高清 PNG</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCopyImage()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-primary-200 dark:border-primary-500/35 bg-primary-50/80 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/25 disabled:opacity-60 transition-colors"
              >
                {actionStatus === 'copied-img' ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-500" />
                    <span>海报已复制到剪贴板</span>
                  </>
                ) : actionStatus === 'copy-fallback' ? (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>环境受限，已复制短链</span>
                  </>
                ) : (
                  <>
                    <ImageIcon className="w-4 h-4" />
                    <span>复制图片到剪贴板</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SharePosterModal;
