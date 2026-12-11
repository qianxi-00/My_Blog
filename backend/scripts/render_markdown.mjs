#!/usr/bin/env node
/**
 * Headless Scheme A Markdown pre-renderer (zero browser / zero Chromium).
 *
 * Converts Markdown (GFM + tables + KaTeX math + highlight.js + Mermaid SVG)
 * into sanitized HTML + heading TOC matching frontend/components/MarkdownRenderer.tsx.
 *
 * Usage:
 *   Worker mode (NDJSON over stdin/stdout, persistent):
 *     node render_markdown.mjs --worker
 *
 *   One-shot mode (reads JSON {"md":"...", "allow_html":false} from stdin):
 *     node render_markdown.mjs
 */

import readline from 'node:readline';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import katex from 'katex';
import { renderMermaidSVG } from 'beautiful-mermaid';

const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.ogg', '.mov', '.m4v'];

const HEADING_CLASSES = {
  h1: 'text-4xl font-black text-slate-900 dark:text-white mt-10 mb-6 first:mt-0 scroll-mt-24',
  h2: 'text-3xl font-bold text-slate-900 dark:text-white mt-12 mb-4 border-b-2 border-primary-100 dark:border-slate-700 pb-3 scroll-mt-24',
  h3: 'text-2xl font-bold text-slate-800 dark:text-slate-100 mt-8 mb-3 scroll-mt-24',
  h4: 'text-xl font-bold text-slate-800 dark:text-slate-100 mt-6 mb-2 scroll-mt-24',
  h5: 'text-lg font-bold text-slate-800 dark:text-slate-100 mt-5 mb-2 scroll-mt-24',
  h6: 'text-base font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 mt-4 mb-2 scroll-mt-24',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeUrl(url) {
  if (!url) return false;
  const trimmed = String(url).trim();
  if (!trimmed) return false;
  // Allow relative URLs, hash links, and safe schemes
  if (trimmed.startsWith('/') || trimmed.startsWith('#') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return !/^\/\/\s*javascript:/i.test(trimmed);
  }
  const normalized = trimmed.replace(/[\u0000-\u001F\s]+/g, '').toLowerCase();
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('file:')
  ) {
    return false;
  }
  if (normalized.startsWith('data:')) {
    return /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(normalized);
  }
  return /^(https?:|mailto:|tel:)/i.test(normalized) || !normalized.includes(':');
}

function isVideoUrl(url) {
  if (!url) return false;
  try {
    const clean = String(url).split('?')[0].split('#')[0].toLowerCase();
    return VIDEO_EXTENSIONS.some((ext) => clean.endsWith(ext));
  } catch {
    return false;
  }
}

/**
 * Exact parity with buildHeadingId() in frontend/components/MarkdownRenderer.tsx
 */
function buildHeadingId(text) {
  return String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\u0000-\u007F\w\s\u4e00-\u9fa5-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function extractInlinePlainText(tokens) {
  if (!Array.isArray(tokens)) return '';
  let out = '';
  for (const t of tokens) {
    if (t.type === 'text' || t.type === 'code_inline') {
      out += t.content;
    } else if (t.type === 'math_inline') {
      out += t.content;
    } else if (t.type === 'softbreak' || t.type === 'hardbreak') {
      out += ' ';
    } else if (t.type === 'image') {
      out += t.content || extractInlinePlainText(t.children);
    } else if (Array.isArray(t.children)) {
      out += extractInlinePlainText(t.children);
    }
  }
  return out;
}

/**
 * Clean beautiful-mermaid SVG:
 * - Remove <style> block (strips Google Fonts @import and global svg/text selectors)
 * - Inject scoped CSS variables directly on <svg> for zero-leak light/dark rendering
 * - Namespace marker/gradient IDs per diagram to prevent multi-diagram ID collisions
 * - Strip any <script> or <foreignObject> defensively
 */
function sanitizeMermaidSvg(rawSvg, diagramIndex) {
  let svg = String(rawSvg || '');
  // Strip <style>, <script>, <foreignObject>
  svg = svg.replace(/<style[\s\S]*?<\/style>/gi, '');
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');

  const prefix = `bm-d${diagramIndex}-`;
  // Collect all id="..." values inside this SVG and namespace them
  const ids = new Set();
  svg.replace(/\bid="([^"]+)"/g, (_, id) => {
    ids.add(id);
    return _;
  });
  for (const id of ids) {
    const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    svg = svg.replace(new RegExp(`\\bid="${escapedId}"`, 'g'), `id="${prefix}${id}"`);
    svg = svg.replace(new RegExp(`url\\(#${escapedId}\\)`, 'g'), `url(#${prefix}${id})`);
    svg = svg.replace(new RegExp(`href="#${escapedId}"`, 'g'), `href="#${prefix}${id}"`);
  }

  const scopedStyle = [
    '--bg:var(--bm-bg,#ffffff)',
    '--fg:var(--bm-fg,#1e293b)',
    '--_text:var(--fg)',
    '--_text-sec:color-mix(in srgb,var(--fg) 60%,var(--bg))',
    '--_text-muted:color-mix(in srgb,var(--fg) 40%,var(--bg))',
    '--_text-faint:color-mix(in srgb,var(--fg) 25%,var(--bg))',
    '--_line:color-mix(in srgb,var(--fg) 50%,var(--bg))',
    '--_arrow:color-mix(in srgb,var(--fg) 85%,var(--bg))',
    '--_node-fill:color-mix(in srgb,var(--fg) 4%,var(--bg))',
    '--_node-stroke:color-mix(in srgb,var(--fg) 22%,var(--bg))',
    '--_group-fill:var(--bg)',
    '--_group-hdr:color-mix(in srgb,var(--fg) 6%,var(--bg))',
    '--_inner-stroke:color-mix(in srgb,var(--fg) 14%,var(--bg))',
    '--_key-badge:color-mix(in srgb,var(--fg) 10%,var(--bg))',
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif",
    'max-width:100%',
    'height:auto',
  ].join(';');

  svg = svg.replace(/<svg\b([^>]*)>/i, (_, attrs) => {
    const cleanedAttrs = attrs
      .replace(/\sstyle="[^"]*"/gi, '')
      .replace(/\sclass="[^"]*"/gi, '');
    return `<svg class="bm-mermaid-svg"${cleanedAttrs} style="${scopedStyle}">`;
  });

  return svg.trim();
}

/**
 * Lightweight markdown-it KaTeX math plugin supporting:
 *   - Display math: $$...$$ (block or single-line)
 *   - Inline math: $...$ (Pandoc/remark-math boundary rules, ignores currency like $100)
 */
function mathPlugin(md) {
  function isValidDelim(state, pos) {
    const max = state.posMax;
    let canOpen = true;
    let canClose = true;
    const prevChar = pos > 0 ? state.src.charCodeAt(pos - 1) : -1;
    const nextChar = pos + 1 <= max ? state.src.charCodeAt(pos + 1) : -1;

    if (
      prevChar === 0x20 || // space
      prevChar === 0x09 || // tab
      (nextChar >= 0x30 && nextChar <= 0x39) // digit after closing $ (e.g. $5)
    ) {
      canClose = false;
    }
    if (nextChar === 0x20 || nextChar === 0x09 || nextChar === 0x0a) {
      canOpen = false;
    }
    return { canOpen, canClose };
  }

  function mathInline(state, silent) {
    if (state.src[state.pos] !== '$') return false;
    // Skip $$ (handled by display math or double-dollar inline)
    const isDouble = state.src[state.pos + 1] === '$';
    if (isDouble) {
      const start = state.pos + 2;
      let match = start;
      while ((match = state.src.indexOf('$$', match)) !== -1) {
        if (state.src[match - 1] !== '\\') break;
        match += 2;
      }
      if (match === -1) return false;
      const content = state.src.slice(start, match).trim();
      if (!content) return false;
      if (!silent) {
        const token = state.push('math_inline_display', 'math', 0);
        token.markup = '$$';
        token.content = content;
      }
      state.pos = match + 2;
      return true;
    }

    const res = isValidDelim(state, state.pos);
    if (!res.canOpen) {
      if (!silent) state.pending += '$';
      state.pos += 1;
      return true;
    }

    const start = state.pos + 1;
    let match = start;
    while ((match = state.src.indexOf('$', match)) !== -1) {
      let pos = match - 1;
      while (state.src[pos] === '\\') pos -= 1;
      if ((match - pos) % 2 === 1) break;
      match += 1;
    }

    if (match === -1) {
      if (!silent) state.pending += '$';
      state.pos = start;
      return true;
    }

    if (match - start === 0) {
      if (!silent) state.pending += '$$';
      state.pos = start + 1;
      return true;
    }

    const closeRes = isValidDelim(state, match);
    if (!closeRes.canClose) {
      if (!silent) state.pending += '$';
      state.pos = start;
      return true;
    }

    // Avoid matching across blank lines
    const expr = state.src.slice(start, match);
    if (expr.includes('\n\n')) {
      if (!silent) state.pending += '$';
      state.pos = start;
      return true;
    }

    if (!silent) {
      const token = state.push('math_inline', 'math', 0);
      token.markup = '$';
      token.content = expr;
    }
    state.pos = match + 1;
    return true;
  }

  function mathBlock(state, start, end, silent) {
    let pos = state.bMarks[start] + state.tShift[start];
    let max = state.eMarks[start];

    if (pos + 2 > max) return false;
    if (state.src.slice(pos, pos + 2) !== '$$') return false;

    pos += 2;
    let firstLine = state.src.slice(pos, max);

    if (silent) return true;

    let found = false;
    let next = start;
    let lastLine = '';

    if (firstLine.trim().endsWith('$$') && firstLine.trim().length >= 2) {
      firstLine = firstLine.trim().slice(0, -2);
      found = true;
    }

    while (!found) {
      next += 1;
      if (next >= end) break;
      pos = state.bMarks[next] + state.tShift[next];
      max = state.eMarks[next];
      if (pos < max && state.tShift[next] < state.blkIndent) break;
      const line = state.src.slice(pos, max);
      if (line.trim().endsWith('$$')) {
        const lastPos = state.src.slice(0, max).lastIndexOf('$$');
        lastLine = state.src.slice(pos, lastPos);
        found = true;
      }
    }

    state.line = next + 1;
    const token = state.push('math_block', 'math', 0);
    token.block = true;
    token.content =
      (firstLine && firstLine.trim() ? firstLine + '\n' : '') +
      state.getLines(start + 1, next, state.tShift[start], true) +
      (lastLine && lastLine.trim() ? lastLine : '');
    token.map = [start, state.line];
    token.markup = '$$';
    return true;
  }

  md.inline.ruler.after('escape', 'math_inline', mathInline);
  md.block.ruler.after('blockquote', 'math_block', mathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  const renderKatex = (expr, displayMode) => {
    try {
      const html = katex.renderToString(expr.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
        maxSize: 500,
        maxExpand: 1000,
      });
      return displayMode
        ? `<div class="katex-display-wrapper my-4 overflow-x-auto">${html}</div>\n`
        : html;
    } catch {
      return displayMode
        ? `<pre class="my-4 p-3 rounded bg-slate-100 dark:bg-slate-800 overflow-x-auto"><code>${escapeHtml(expr)}</code></pre>\n`
        : `<code>${escapeHtml(expr)}</code>`;
    }
  };

  md.renderer.rules.math_inline = (tokens, idx) => renderKatex(tokens[idx].content, false);
  md.renderer.rules.math_inline_display = (tokens, idx) => renderKatex(tokens[idx].content, true);
  md.renderer.rules.math_block = (tokens, idx) => renderKatex(tokens[idx].content, true);
}

function createRenderer(allowHtml) {
  const md = new MarkdownIt({
    html: Boolean(allowHtml),
    linkify: true,
    typographer: false,
    breaks: false,
  });

  // Enable GFM tables & strikethrough (built into markdown-it default preset)
  md.use(mathPlugin);

  // Override validateLink to block javascript:/vbscript:/unsafe data: URLs
  md.validateLink = (url) => isSafeUrl(url);

  // Heading renderer + TOC extraction
  md.renderer.rules.heading_open = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const tag = token.tag;
    const level = Number(tag.slice(1)) || 2;
    const inlineToken = tokens[idx + 1];
    const text = extractInlinePlainText(inlineToken?.children || []).trim();
    const id = buildHeadingId(text);
    if (text && env && Array.isArray(env.toc)) {
      env.toc.push({ id, text, level });
    }
    const cls = HEADING_CLASSES[tag] || HEADING_CLASSES.h2;
    return `<${tag} id="${escapeHtml(id)}" class="${cls}">`;
  };

  // Paragraphs (17px / 1.85 parity with MarkdownRenderer.tsx)
  md.renderer.rules.paragraph_open = (tokens, idx) => {
    // Avoid wrapping standalone images in <p> when it's a single image child
    const next = tokens[idx + 1];
    if (
      next &&
      next.type === 'inline' &&
      Array.isArray(next.children) &&
      next.children.length === 1 &&
      next.children[0].type === 'image'
    ) {
      return '';
    }
    return '<p class="text-slate-700 dark:text-slate-300 leading-[1.85] mb-4 text-[17px]">';
  };
  md.renderer.rules.paragraph_close = (tokens, idx) => {
    const prev = tokens[idx - 1];
    if (
      prev &&
      prev.type === 'inline' &&
      Array.isArray(prev.children) &&
      prev.children.length === 1 &&
      prev.children[0].type === 'image'
    ) {
      return '\n';
    }
    return '</p>\n';
  };

  // Lists
  md.renderer.rules.bullet_list_open = () =>
    '<ul class="list-disc list-outside ml-6 space-y-2 mb-4 text-slate-700 dark:text-slate-300">\n';
  md.renderer.rules.ordered_list_open = (tokens, idx) => {
    const start = tokens[idx].attrGet('start');
    const startAttr = start ? ` start="${escapeHtml(start)}"` : '';
    return `<ol${startAttr} class="list-decimal list-outside ml-6 space-y-2 mb-4 text-slate-700 dark:text-slate-300">\n`;
  };
  md.renderer.rules.list_item_open = () =>
    '<li class="pl-2 text-slate-700 dark:text-slate-300">';

  // Blockquote
  md.renderer.rules.blockquote_open = () =>
    '<blockquote class="my-6 pl-4 border-l-4 border-primary-500 dark:border-primary-400 bg-primary-50 dark:bg-slate-800/50 py-4 px-4 rounded-r-lg"><div class="text-slate-700 dark:text-slate-300 italic">\n';
  md.renderer.rules.blockquote_close = () => '</div></blockquote>\n';

  // Horizontal rule
  md.renderer.rules.hr = () =>
    '<hr class="my-8 border-t-2 border-slate-200 dark:border-slate-700" />\n';

  // Strong & Em
  md.renderer.rules.strong_open = () => '<strong class="font-bold text-slate-900 dark:text-white">';
  md.renderer.rules.em_open = () => '<em class="italic text-slate-800 dark:text-slate-300">';

  // Tables
  md.renderer.rules.table_open = () =>
    '<div class="my-6 overflow-x-auto rounded-xl shadow-lg border border-slate-200 dark:border-slate-700"><table class="w-full border-collapse">\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  md.renderer.rules.thead_open = () =>
    '<thead class="bg-gradient-to-r from-primary-600 to-primary-700">\n';
  md.renderer.rules.tbody_open = () =>
    '<tbody class="divide-y divide-slate-200 dark:divide-slate-700">\n';
  md.renderer.rules.tr_open = () =>
    '<tr class="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">';
  md.renderer.rules.th_open = () =>
    '<th class="px-6 py-3 text-left font-semibold text-white">';
  md.renderer.rules.td_open = () =>
    '<td class="px-6 py-4 text-slate-700 dark:text-slate-300">';

  // Links
  md.renderer.rules.link_open = (tokens, idx) => {
    const token = tokens[idx];
    const href = token.attrGet('href') || '';
    if (!isSafeUrl(href)) {
      return '<a rel="noopener noreferrer" class="text-primary-600 dark:text-primary-400">';
    }
    const isInternalHash = href.startsWith('#');
    const extra = isInternalHash ? '' : ' target="_blank" rel="noopener noreferrer"';
    const xmindAttr = href.toLowerCase().endsWith('.xmind') ? ' data-xmind="1"' : '';
    return `<a href="${escapeHtml(href)}"${extra}${xmindAttr} class="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 underline hover:underline-offset-2 transition-all">`;
  };

  // Images & Videos
  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx];
    const src = token.attrGet('src') || '';
    if (!isSafeUrl(src)) return '';
    const alt = token.content || extractInlinePlainText(token.children);
    const escapedSrc = escapeHtml(src);
    const escapedAlt = escapeHtml(alt);
    const caption = escapedAlt
      ? `<figcaption class="text-center text-sm text-slate-500 mt-2">${escapedAlt}</figcaption>`
      : '';

    if (isVideoUrl(src)) {
      return (
        `<figure class="my-8">` +
        `<div class="rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-slate-700 bg-slate-900">` +
        `<video src="${escapedSrc}" controls class="w-full h-auto max-h-[70vh] object-contain" preload="metadata"></video>` +
        `</div>${caption}</figure>`
      );
    }

    return (
      `<figure class="my-8">` +
      `<div class="rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-slate-700 hover:shadow-2xl transition-shadow">` +
      `<img src="${escapedSrc}" alt="${escapedAlt}" loading="lazy" decoding="async" class="w-full h-auto bg-slate-100 dark:bg-slate-800" />` +
      `</div>${caption}</figure>`
    );
  };

  // Inline code
  md.renderer.rules.code_inline = (tokens, idx) => {
    const content = escapeHtml(tokens[idx].content);
    return `<code class="bg-slate-100 dark:bg-slate-700 text-slate-900 dark:text-slate-200 px-1.5 py-0.5 rounded text-sm font-mono border border-slate-200 dark:border-slate-600">${content}</code>`;
  };

  // Fenced code blocks (highlight.js + Mermaid SVG / fallback)
  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const info = (token.info || '').trim();
    const rawLang = info.split(/\s+/)[0] || '';
    const language = rawLang.toLowerCase().replace(/[^a-z0-9_+-]/g, '') || 'text';
    const rawCode = token.content.replace(/\n$/, '');

    if (language === 'mermaid') {
      const diagramSrc = rawCode.trim();
      if (!diagramSrc) return '';
      try {
        const rawSvg = renderMermaidSVG(diagramSrc, { transparent: true });
        if (rawSvg && rawSvg.includes('<svg')) {
          env.mermaidCount = (env.mermaidCount || 0) + 1;
          const cleanSvg = sanitizeMermaidSvg(rawSvg, env.mermaidCount);
          return `<div class="flex justify-center my-8 p-6 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-x-auto mermaid-chart-container">${cleanSvg}</div>\n`;
        }
      } catch {
        // Exotic diagram types (pie, timeline, gantt) or malformed syntax -> client lazy fallback
      }
      return `<div class="mermaid-fallback my-8" data-mermaid="${escapeHtml(diagramSrc)}"></div>\n`;
    }

    let highlighted;
    if (language !== 'text' && hljs.getLanguage(language)) {
      try {
        highlighted = hljs.highlight(rawCode, { language, ignoreIllegals: true }).value;
      } catch {
        highlighted = escapeHtml(rawCode);
      }
    } else {
      highlighted = escapeHtml(rawCode);
    }

    const emoji =
      language === 'python'
        ? '🐍'
        : language === 'javascript' || language === 'js'
          ? '📜'
          : language === 'bash' || language === 'shell' || language === 'sh'
            ? '🖥️'
            : '💻';

    return (
      `<div class="my-6 rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-slate-700 group hover:shadow-2xl transition-shadow duration-300 code-block-wrapper">` +
      `<div class="bg-slate-800 dark:bg-slate-900 text-slate-300 px-4 py-3 text-xs font-mono flex items-center justify-between transition-colors">` +
      `<div class="flex items-center gap-3">` +
      `<span class="font-bold uppercase text-slate-400">${escapeHtml(language)}</span>` +
      `<span class="text-[10px] px-2 py-1 bg-slate-700 dark:bg-slate-800 rounded text-slate-300">${emoji}</span>` +
      `</div>` +
      `<button type="button" class="code-copy-btn px-3 py-1.5 rounded text-xs font-semibold transition-all hover:scale-105 bg-slate-700 dark:bg-slate-800 text-slate-300 hover:bg-slate-600 dark:hover:bg-slate-700" data-code-copy="1">📋 复制</button>` +
      `</div>` +
      `<pre class="bg-slate-900 dark:bg-[#0a0e1a] text-slate-100 p-4 overflow-x-auto">` +
      `<code class="hljs language-${escapeHtml(language)} text-sm leading-relaxed whitespace-pre">${highlighted}</code>` +
      `</pre>` +
      `</div>\n`
    );
  };

  return md;
}

const mdSafe = createRenderer(false);
const mdAllowHtml = createRenderer(true);

function renderMarkdown(payload) {
  const source = typeof payload?.md === 'string' ? payload.md : '';
  const allowHtml = Boolean(payload?.allow_html);
  const env = { toc: [], mermaidCount: 0 };
  const renderer = allowHtml ? mdAllowHtml : mdSafe;
  const html = renderer.render(source, env);
  return { ok: true, html, toc: env.toc };
}

async function main() {
  const isWorker = process.argv.includes('--worker');

  if (isWorker) {
    const rl = readline.createInterface({
      input: process.stdin,
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        const req = JSON.parse(line);
        const res = renderMarkdown(req);
        process.stdout.write(JSON.stringify(res) + '\n');
      } catch (err) {
        process.stdout.write(
          JSON.stringify({ ok: false, error: err?.message || String(err) }) + '\n'
        );
      }
    }
    return;
  }

  // One-shot mode
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  let payload;
  try {
    payload = JSON.parse(raw);
    if (typeof payload !== 'object' || payload === null || typeof payload.md !== 'string') {
      payload = { md: raw, allow_html: process.argv.includes('--allow-html') };
    }
  } catch {
    payload = { md: raw, allow_html: process.argv.includes('--allow-html') };
  }
  const res = renderMarkdown(payload);
  process.stdout.write(JSON.stringify(res));
}

main().catch((err) => {
  process.stderr.write((err?.stack || String(err)) + '\n');
  process.exit(1);
});
