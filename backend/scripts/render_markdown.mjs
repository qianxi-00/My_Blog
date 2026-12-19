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

import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import katex from 'katex';
import { renderMermaidSVG } from 'beautiful-mermaid';

const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.ogg', '.mov', '.m4v'];

const LEADING_FRONTMATTER_RE = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

const EQ_ANCHOR_PREFIX = '\uE000EQID:';
const EQ_ANCHOR_SUFFIX = '\uE001';
const EQ_ANCHOR_MARKER_RE = /\uE000EQID:([^\uE001]+)\uE001/g;

const HEADING_CLASSES = {
  h1: 'text-4xl font-black text-slate-900 dark:text-white mt-10 mb-6 first:mt-0 scroll-mt-24',
  h2: 'text-3xl font-bold text-slate-900 dark:text-white mt-12 mb-4 border-b-2 border-primary-100 dark:border-slate-700 pb-3 scroll-mt-24',
  h3: 'text-2xl font-bold text-slate-800 dark:text-slate-100 mt-8 mb-3 scroll-mt-24',
  h4: 'text-xl font-bold text-slate-800 dark:text-slate-100 mt-6 mb-2 scroll-mt-24',
  h5: 'text-lg font-bold text-slate-800 dark:text-slate-100 mt-5 mb-2 scroll-mt-24',
  h6: 'text-base font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200 mt-4 mb-2 scroll-mt-24',
};

const DOUBLE_BS_COMMANDS = [
  // Greek letters
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta',
  'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'varpi',
  'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi',
  'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi',
  'Psi', 'Omega',
  // Operators, calculus, trig, limits
  'nabla', 'partial', 'infty', 'sum', 'prod', 'int', 'iint', 'iiint', 'oint',
  'lim', 'limsup', 'liminf', 'sup', 'inf', 'max', 'min', 'arg', 'argmax', 'argmin',
  'det', 'dim', 'ker', 'deg', 'gcd', 'hom', 'exp', 'log', 'ln', 'lg',
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth', 'Pr', 'mod', 'bmod', 'pmod',
  // Fonts, text, accents, styling
  'mathbb', 'mathcal', 'mathbf', 'mathrm', 'mathit', 'mathsf', 'mathtt',
  'mathfrak', 'mathscr', 'boldsymbol', 'bm', 'text', 'textbf', 'textit', 'texttt',
  'textrm', 'textsf', 'operatorname', 'hat', 'widehat', 'tilde', 'widetilde',
  'bar', 'overline', 'underline', 'vec', 'dot', 'ddot', 'check', 'acute', 'grave',
  'breve', 'overbrace', 'underbrace', 'overset', 'underset', 'stackrel', 'color',
  'textcolor', 'boxed', 'phantom', 'displaystyle', 'textstyle', 'scriptstyle',
  // Fractions, roots, delimiters, environments
  'frac', 'dfrac', 'tfrac', 'cfrac', 'binom', 'dbinom', 'tbinom', 'sqrt',
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr',
  'biggl', 'biggr', 'Biggl', 'Biggr', 'lfloor', 'rfloor', 'lceil', 'rceil',
  'langle', 'rangle', 'vert', 'Vert', 'begin', 'end',
  // Relations, arrows, binary ops, sets, logic, spacing, references
  'sim', 'simeq', 'cong', 'equiv', 'approx', 'propto', 'neq', 'ne',
  'le', 'leq', 'leqslant', 'ge', 'geq', 'geqslant', 'll', 'gg',
  'prec', 'succ', 'preceq', 'succeq', 'subset', 'supset', 'subseteq', 'supseteq',
  'nsubseteq', 'in', 'notin', 'ni', 'cup', 'cap', 'bigcup', 'bigcap', 'setminus',
  'emptyset', 'varnothing', 'forall', 'exists', 'nexists', 'neg', 'lnot',
  'land', 'lor', 'wedge', 'vee', 'oplus', 'otimes', 'odot', 'circ', 'bullet',
  'cdot', 'cdots', 'ldots', 'dots', 'vdots', 'ddots', 'times', 'div', 'pm', 'mp',
  'ast', 'star', 'dagger', 'ddagger', 'mid', 'nmid', 'parallel', 'perp', 'angle',
  'triangle', 'square', 'blacksquare',
  'to', 'gets', 'mapsto', 'leftarrow', 'rightarrow', 'leftrightarrow',
  'Leftarrow', 'Rightarrow', 'Leftrightarrow', 'longleftarrow', 'longrightarrow',
  'longleftrightarrow', 'Longleftarrow', 'Longrightarrow', 'Longleftrightarrow',
  'uparrow', 'downarrow', 'updownarrow', 'iff', 'implies', 'impliedby',
  'quad', 'qquad', 'enspace', 'thinspace', 'hspace', 'vspace',
  'tag', 'notag', 'nonumber', 'label', 'eqref', 'ref', 'hline', 'cline',
];

const DOUBLE_BS_CMD_GROUP = DOUBLE_BS_COMMANDS.join('|');
const DOUBLE_BS_CMD_2_RE = new RegExp(`(?<!\\\\)\\\\{2}(${DOUBLE_BS_CMD_GROUP})(?![A-Za-z])`, 'g');
const DOUBLE_BS_CMD_2_OR_3_RE = new RegExp(`(?<!\\\\)\\\\{2,3}(${DOUBLE_BS_CMD_GROUP})(?![A-Za-z])`, 'g');
const TRIPLE_BS_BEFORE_CMD_AFTER_OP_RE = new RegExp(
  `(^|\\n|[&=+\\-(,{\\[:]\\s*)\\\\{3}(${DOUBLE_BS_CMD_GROUP})(?![A-Za-z])`,
  'g'
);
const SIX_BS_BEFORE_CMD_RE = new RegExp(
  `(?<!\\\\)\\\\{4}(?=\\\\{2}(?:${DOUBLE_BS_CMD_GROUP})(?![A-Za-z]))`,
  'g'
);
const MULTIROW_ENV_RE =
  /\\{1,2}begin\{(?:cases|dcases|rcases|align\*?|aligned|alignat\*?|gather\*?|gathered|split|array|[pPbBvV]?matrix|smallmatrix|subarray|eqnarray\*?|multline\*?)\}/;

const BARE_DISPLAY_ENV_START_RE =
  /^\\begin\{(equation\*?|align\*?|gather\*?|alignat\*?)\}/;

const TEXT_CMD_HEAD_RE = /^\\(text|textbf|textit|texttt|textrm|textsf|mathrm)(?![A-Za-z])/;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMermaidSourceAttr(str) {
  return escapeHtml(String(str ?? '').replace(/\r/g, '')).replace(/\n/g, '&#10;');
}

function stripLeadingFrontmatter(md) {
  return String(md ?? '').replace(LEADING_FRONTMATTER_RE, '');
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

/**
 * Allocate a per-document unique heading ID: base, base-2, base-3, ...
 */
function allocateUniqueHeadingId(baseId, usedIds, counts) {
  const base = baseId || 'section';
  let count = (counts.get(base) || 0) + 1;
  let candidate = count === 1 ? base : `${base}-${count}`;
  while (usedIds.has(candidate)) {
    count += 1;
    candidate = `${base}-${count}`;
  }
  counts.set(base, count);
  usedIds.add(candidate);
  return candidate;
}

function buildEquationAnchorId(label) {
  const slug = String(label ?? '')
    .trim()
    .toLowerCase()
    .replace(/^eq:/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `eq-${slug || 'ref'}`;
}

function escapeLatexText(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([{}%#&_$])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function countPrecedingBackslashes(str, pos) {
  let n = 0;
  let i = pos - 1;
  while (i >= 0 && str[i] === '\\') {
    n += 1;
    i -= 1;
  }
  return n;
}

/**
 * Split Markdown into protected code segments (fenced code blocks and inline backtick spans)
 * and unprotected text segments so LaTeX preprocessing never touches code.
 */
function splitMarkdownProtectedSegments(src) {
  const segments = [];
  const len = src.length;
  let i = 0;
  let textStart = 0;

  const flushText = (end) => {
    if (end > textStart) {
      segments.push({ type: 'text', value: src.slice(textStart, end) });
    }
  };

  while (i < len) {
    // 1. Check for fenced code block at start of line
    const atLineStart = i === 0 || src[i - 1] === '\n';
    if (atLineStart) {
      let lineEnd = src.indexOf('\n', i);
      if (lineEnd === -1) lineEnd = len;
      const line = src.slice(i, lineEnd);
      const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceMatch) {
        const fence = fenceMatch[1];
        const fenceChar = fence[0];
        const fenceLen = fence.length;
        const info = fenceMatch[2] || '';
        // CommonMark: backtick fence info string cannot contain backticks
        if (fenceChar !== '`' || !info.includes('`')) {
          flushText(i);
          let pos = lineEnd < len ? lineEnd + 1 : len;
          const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*\\r?$`);
          while (pos < len) {
            let nextEnd = src.indexOf('\n', pos);
            if (nextEnd === -1) nextEnd = len;
            const curLine = src.slice(pos, nextEnd);
            pos = nextEnd < len ? nextEnd + 1 : len;
            if (closeRe.test(curLine)) break;
          }
          segments.push({ type: 'code', value: src.slice(i, pos) });
          i = pos;
          textStart = pos;
          continue;
        }
      }
    }

    // 2. Check for inline backtick code span
    if (src[i] === '`' && countPrecedingBackslashes(src, i) % 2 === 0) {
      let tickEnd = i;
      while (tickEnd < len && src[tickEnd] === '`') tickEnd += 1;
      const tickLen = tickEnd - i;

      let search = tickEnd;
      let closePos = -1;
      while (search < len) {
        const nextTick = src.indexOf('`', search);
        if (nextTick === -1) break;
        let runEnd = nextTick;
        while (runEnd < len && src[runEnd] === '`') runEnd += 1;
        if (runEnd - nextTick === tickLen) {
          closePos = runEnd;
          break;
        }
        search = runEnd;
      }

      if (closePos !== -1) {
        flushText(i);
        segments.push({ type: 'code', value: src.slice(i, closePos) });
        i = closePos;
        textStart = closePos;
        continue;
      }
      i = tickEnd;
      continue;
    }

    i += 1;
  }

  flushText(len);
  return segments;
}

/**
 * Find matching closing delimiter for bare \begin{env}...\end{env} (respecting nesting).
 */
function findMatchingEnvEnd(src, startPos, envName) {
  const openToken = `\\begin{${envName}}`;
  const closeToken = `\\end{${envName}}`;
  let depth = 1;
  let pos = startPos + openToken.length;
  while (pos < src.length && depth > 0) {
    const nextOpen = src.indexOf(openToken, pos);
    const nextClose = src.indexOf(closeToken, pos);
    if (nextClose === -1) return -1;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      pos = nextOpen + openToken.length;
    } else {
      depth -= 1;
      pos = nextClose + closeToken.length;
      if (depth === 0) return pos;
    }
  }
  return -1;
}

function detectBlockquotePrefix(src, pos) {
  const lineStart = src.lastIndexOf('\n', pos - 1) + 1;
  const before = src.slice(lineStart, pos);
  if (/^[ \t]*>(?:[ \t]*>)*[ \t]*$/.test(before)) {
    const depth = (before.match(/>/g) || []).length;
    const prefix = /[ \t]$/.test(before) ? before : `${before} `;
    return { prefix, depth };
  }
  return null;
}

function stripBlockquotePrefixLines(body, depth) {
  if (!depth || !body.includes('\n')) return body;
  const lineStripRe = new RegExp(`^(?:[ \\t]*>[ \\t]?){1,${depth}}`);
  const lines = body.split(/\r?\n/);
  for (let idx = 1; idx < lines.length; idx += 1) {
    lines[idx] = lines[idx].replace(lineStripRe, '');
  }
  return lines.join('\n');
}

function reapplyBlockquotePrefix(renderedMath, bqPrefix) {
  if (!bqPrefix || !renderedMath.includes('\n')) return renderedMath;
  const lines = renderedMath.split('\n');
  return lines
    .map((line, idx) => (idx === 0 ? line : `${bqPrefix}${line}`))
    .join('\n');
}

/**
 * Split a non-code text segment into display_math, inline_math, and prose tokens.
 */
function tokenizeMathInSegment(src) {
  const tokens = [];
  const len = src.length;
  let i = 0;
  let proseStart = 0;

  const flushProse = (end) => {
    if (end > proseStart) {
      tokens.push({ type: 'prose', raw: src.slice(proseStart, end) });
    }
  };

  while (i < len) {
    // 1. Display math $$...$$
    if (src[i] === '$' && src[i + 1] === '$' && countPrecedingBackslashes(src, i) % 2 === 0) {
      const contentStart = i + 2;
      let search = contentStart;
      let closeIdx = -1;
      while ((search = src.indexOf('$$', search)) !== -1) {
        if (countPrecedingBackslashes(src, search) % 2 === 0) {
          closeIdx = search;
          break;
        }
        search += 2;
      }
      if (closeIdx !== -1) {
        const bq = detectBlockquotePrefix(src, i);
        flushProse(i);
        const rawBody = src.slice(contentStart, closeIdx);
        tokens.push({
          type: 'display_math',
          raw: src.slice(i, closeIdx + 2),
          body: bq ? stripBlockquotePrefixLines(rawBody, bq.depth) : rawBody,
          wasBareEnv: false,
          bqPrefix: bq ? bq.prefix : null,
        });
        i = closeIdx + 2;
        proseStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // 2. Bare top-level display LaTeX environments: \begin{equation|align|gather|alignat}[*]...\end{...}
    if (src[i] === '\\' && countPrecedingBackslashes(src, i) % 2 === 0) {
      const envMatch = BARE_DISPLAY_ENV_START_RE.exec(src.slice(i));
      if (envMatch) {
        const envName = envMatch[1];
        const endPos = findMatchingEnvEnd(src, i, envName);
        if (endPos !== -1) {
          const bq = detectBlockquotePrefix(src, i);
          flushProse(i);
          const rawEnv = src.slice(i, endPos);
          tokens.push({
            type: 'display_math',
            raw: rawEnv,
            body: bq ? stripBlockquotePrefixLines(rawEnv, bq.depth) : rawEnv,
            wasBareEnv: true,
            bqPrefix: bq ? bq.prefix : null,
          });
          i = endPos;
          proseStart = i;
          continue;
        }
      }
    }

    // 3. Inline math $...$ (Pandoc/remark-math boundary rules, skips currency like $100)
    if (src[i] === '$' && src[i + 1] !== '$' && countPrecedingBackslashes(src, i) % 2 === 0) {
      const nextChar = i + 1 < len ? src.charCodeAt(i + 1) : -1;
      const canOpen = nextChar !== -1 && nextChar !== 0x20 && nextChar !== 0x09 && nextChar !== 0x0a;
      if (canOpen) {
        let search = i + 1;
        let closeIdx = -1;
        while ((search = src.indexOf('$', search)) !== -1) {
          if (countPrecedingBackslashes(src, search) % 2 === 0) {
            closeIdx = search;
            break;
          }
          search += 1;
        }
        if (closeIdx !== -1 && closeIdx > i + 1) {
          const prevClose = src.charCodeAt(closeIdx - 1);
          const afterClose = closeIdx + 1 < len ? src.charCodeAt(closeIdx + 1) : -1;
          const canClose =
            prevClose !== 0x20 &&
            prevClose !== 0x09 &&
            !(afterClose >= 0x30 && afterClose <= 0x39);
          const body = src.slice(i + 1, closeIdx);
          if (canClose && !body.includes('\n\n')) {
            flushProse(i);
            tokens.push({
              type: 'inline_math',
              raw: src.slice(i, closeIdx + 1),
              body,
            });
            i = closeIdx + 1;
            proseStart = i;
            continue;
          }
        }
      }
    }

    i += 1;
  }

  flushProse(len);
  return tokens;
}

/**
 * Auto-escape unescaped `_` inside \text{...} (and \textbf, \textit, \texttt, \textrm, \textsf)
 * and \mathrm{...} -> `\_`, and convert invalid text-mode `\|` -> `|` inside `\text*`,
 * respecting nested braces and inline `$...$` inside `\text{...}`.
 */
function escapeUnderscoresInTextCommands(expr) {
  let out = '';
  let i = 0;
  const len = expr.length;

  while (i < len) {
    if (expr[i] === '\\' && countPrecedingBackslashes(expr, i) % 2 === 0) {
      const m = TEXT_CMD_HEAD_RE.exec(expr.slice(i));
      if (m) {
        const cmd = m[1];
        let j = i + m[0].length;
        while (j < len && (expr[j] === ' ' || expr[j] === '\t')) j += 1;
        if (j < len && expr[j] === '{') {
          // Walk balanced braces
          let depth = 1;
          let k = j + 1;
          while (k < len && depth > 0) {
            if (expr[k] === '{' && countPrecedingBackslashes(expr, k) % 2 === 0) {
              depth += 1;
            } else if (expr[k] === '}' && countPrecedingBackslashes(expr, k) % 2 === 0) {
              depth -= 1;
              if (depth === 0) break;
            }
            k += 1;
          }
          if (depth === 0) {
            const inner = expr.slice(j + 1, k);
            let escapedInner = '';
            let inInlineMath = false;
            const allowEmbeddedMath = cmd !== 'mathrm';
            for (let p = 0; p < inner.length; p += 1) {
              const ch = inner[p];
              if (allowEmbeddedMath && ch === '$' && countPrecedingBackslashes(inner, p) % 2 === 0) {
                inInlineMath = !inInlineMath;
                escapedInner += ch;
              } else if (
                allowEmbeddedMath &&
                !inInlineMath &&
                ch === '\\' &&
                inner[p + 1] === '|' &&
                countPrecedingBackslashes(inner, p) % 2 === 0
              ) {
                // KaTeX rejects math-mode `\|` inside \text{...} (renders red #cc0000)
                escapedInner += '|';
                p += 1;
              } else if (
                allowEmbeddedMath &&
                !inInlineMath &&
                ch === '\\' &&
                inner[p + 1] === '*' &&
                countPrecedingBackslashes(inner, p) % 2 === 0
              ) {
                // KaTeX rejects `\*` inside \text{...} (renders red #cc0000)
                escapedInner += '*';
                p += 1;
              } else if (ch === '_' && !inInlineMath && countPrecedingBackslashes(inner, p) % 2 === 0) {
                escapedInner += '\\_';
              } else {
                escapedInner += ch;
              }
            }
            out += expr.slice(i, j + 1) + escapedInner + '}';
            i = k + 1;
            continue;
          }
        }
      }
    }
    out += expr[i];
    i += 1;
  }

  return out;
}

/**
 * Repair control-char / newline-corrupted and double/triple-backslash LaTeX commands from LLM outputs
 * (e.g. `\\pi`, `\\mathbb`, `\\begin{cases} ... \\\\ ... \\end{cases}`, `\\\nabla`, `\\\nho` -> `\rho`,
 *  `\n`+`ight` -> `\right`, `\n`+`abla` -> `\nabla`, `\n`+`eq` -> `\neq`, `\f`+`rac` -> `\frac`,
 *  `\b`+`egin` -> `\begin`, `\\;` -> `\;`, `\*` -> `\ast`)
 * WITHOUT breaking valid `\\` line breaks inside `cases`/`align`/`matrix`.
 */
function fixCorruptedLatex(body) {
  let s = body;

  // 1. Repair control-char / newline-mangled LaTeX commands (from unescaped JSON/Python strings)
  // 1a. \r / \n mangled commands (\right, \rightarrow, \rangle, \rceil, \rfloor, \rho, \nabla, \neq, \notin, \notag, \nonumber)
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])ight(?![A-Za-z])/g, '\\right');
  s = s.replace(/(?<!\\)\\{1,3}night(?![A-Za-z])/g, '\\right');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])ightarrow(?![A-Za-z])/g, '\\rightarrow');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])angle(?![A-Za-z])/g, '\\rangle');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])ceil(?![A-Za-z])/g, '\\rceil');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])floor(?![A-Za-z])/g, '\\rfloor');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])abla(?![A-Za-z])/g, '\\nabla');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])eq(?![A-Za-z])/g, '\\neq');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])ho(?![A-Za-z])/g, '\\rho');
  s = s.replace(/(?<!\\)\\{1,3}nho(?![A-Za-z])/g, '\\rho');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])otin(?![A-Za-z])/g, '\\notin');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])otag(?![A-Za-z])/g, '\\notag');
  s = s.replace(/(?<!\\)\\{0,3}(?:\r\n|[\r\n])onumber(?![A-Za-z])/g, '\\nonumber');

  // 1b. Form-feed (\x0c / \f) mangled commands (\frac, \forall, \flat, \fbox)
  s = s.replace(/(?<!\\)\\{0,3}\x0c(rac|orall|lat|box)(?![A-Za-z])/g, '\\f$1');

  // 1c. Backspace (\x08 / \b) mangled commands (\begin, \beta, \bar, \boldsymbol, \binom, \big*, \bm, \boxed, \bullet, \bmod, \bot)
  s = s.replace(
    /(?<!\\)\\{0,3}\x08(egin|eta|ar|oldsymbol|inom|iggl|iggr|igg|igl|igr|ig|m|oxed|ullet|mod|ot)(?![A-Za-z])/g,
    '\\b$1'
  );

  // 1d. Tab (\t) mangled commands (\theta, \times, \tilde, \tau, \tfrac, \text*{, \tag{)
  s = s.replace(/(?<!\\)\\{0,3}\t(heta|imes|ilde|au|frac)(?![A-Za-z])/g, '\\t$1');
  s = s.replace(/(?<!\\)\\{0,3}\t(ext(?:bf|it|tt|rm|sf)?|ag)(?=[ \t]*\{)/g, '\\t$1');

  // 2. Fix corrupted `\\\nabla` (3 backslashes before nabla) anywhere
  s = s.replace(/(?<!\\)\\{3}nabla(?![A-Za-z])/g, '\\nabla');

  const hasMultirowEnv = MULTIROW_ENV_RE.test(s);
  const hadDoubleEscapedCmd = DOUBLE_BS_CMD_2_RE.test(s);
  DOUBLE_BS_CMD_2_RE.lastIndex = 0;

  if (hasMultirowEnv) {
    // Restore 6 backslashes before a double-escaped command (`\\\\\\text` -> `\\ \\text`)
    s = s.replace(SIX_BS_BEFORE_CMD_RE, '\\\\ ');
    // Restore double-escaped line breaks (`\\\\` -> `\\`) inside multi-row environments
    s = s.replace(/(?<!\\)\\{4}(?!\\)/g, '\\\\');
    // Fix double-escaped known commands (`\\begin`, `\\text`, `\\gamma`, etc.)
    // Note: valid `\\ \text` has a space between `\\` and `\text`, so it never matches here.
    s = s.replace(DOUBLE_BS_CMD_2_RE, '\\$1');
    // Fix triple-escaped commands at start of line or immediately after operator/delimiter
    s = s.replace(TRIPLE_BS_BEFORE_CMD_AFTER_OP_RE, '$1\\$2');
  } else {
    // Outside multi-row environments, 2 or 3 backslashes before a known command are always corrupted
    s = s.replace(DOUBLE_BS_CMD_2_OR_3_RE, '\\$1');
  }

  // Fix double-escaped spacing (`\\;`, `\\,`, `\\:`, `\\!`) — never a valid row break
  s = s.replace(/(?<!\\)\\{2}([;,:!])/g, '\\$1');

  // If the formula had double-escaped commands, also fix double-escaped \{, \}, \|, \_
  if (hadDoubleEscapedCmd) {
    s = s.replace(/(?<!\\)\\{2}([{}|_])/g, '\\$1');
  }

  // 3. Auto-escape unescaped `_` inside `\text{...}` and `\mathrm{...}` (and `\|` -> `|`, `\*` -> `*` in `\text*`)
  s = escapeUnderscoresInTextCommands(s);

  // 4. Convert unsupported math-mode `\*` -> `\ast` (preserves valid row break `\\*`)
  s = s.replace(/(?<!\\)\\\*(?=[A-Za-z])/g, '\\ast ');
  s = s.replace(/(?<!\\)\\\*/g, '\\ast');

  return s;
}

/**
 * Extract the argument of `\tag{...}` or `\tag*{...}` if present (balanced braces).
 */
function extractTagValue(latex) {
  const m = /(?<!\\)\\tag\*?\s*\{/.exec(latex);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  while (i < latex.length && depth > 0) {
    if (latex[i] === '{' && countPrecedingBackslashes(latex, i) % 2 === 0) {
      depth += 1;
    } else if (latex[i] === '}' && countPrecedingBackslashes(latex, i) % 2 === 0) {
      depth -= 1;
      if (depth === 0) {
        return latex.slice(m.index + m[0].length, i).trim();
      }
    }
    i += 1;
  }
  return null;
}

function hasNoNumber(latex) {
  return /(?<!\\)\\(?:notag|nonumber)(?![A-Za-z])/.test(latex);
}

function appendTagToLatex(snippet, num) {
  const m = /^([\s\S]*?)([ \t\r\n]*)$/.exec(snippet);
  const core = m ? m[1] : snippet;
  const trailing = m ? m[2] : '';
  const lastNewline = core.lastIndexOf('\n');
  const lastLine = lastNewline === -1 ? core : core.slice(lastNewline + 1);
  const hasTrailingComment = /(?<!\\)%/.test(lastLine);
  const sep = hasTrailingComment ? '\n' : ' ';
  return `${core}${sep}\\tag{${num}}${trailing}`;
}

/**
 * Split multi-row LaTeX environment body on top-level `\\` (respecting nested \begin...\end).
 * Returns { rows: string[], seps: string[] } where seps.length === rows.length - 1.
 */
function splitTopLevelLatexRows(inner) {
  const rows = [];
  const seps = [];
  let depth = 0;
  let rowStart = 0;
  let i = 0;
  const len = inner.length;

  while (i < len) {
    if (inner[i] === '\\' && countPrecedingBackslashes(inner, i) % 2 === 0) {
      if (inner.startsWith('\\begin{', i)) {
        depth += 1;
        i += 7;
        continue;
      }
      if (inner.startsWith('\\end{', i)) {
        depth = Math.max(0, depth - 1);
        i += 5;
        continue;
      }
      // Top-level `\\` row break (optional `*` and optional `[dim]` spacing)
      if (depth === 0 && inner[i + 1] === '\\') {
        let sepEnd = i + 2;
        if (inner[sepEnd] === '*') sepEnd += 1;
        const optMatch = /^[ \t]*\[[^\]]*\]/.exec(inner.slice(sepEnd));
        if (optMatch) sepEnd += optMatch[0].length;
        rows.push(inner.slice(rowStart, i));
        seps.push(inner.slice(i, sepEnd));
        i = sepEnd;
        rowStart = i;
        continue;
      }
    }
    i += 1;
  }
  rows.push(inner.slice(rowStart));
  return { rows, seps };
}

/**
 * Collect and strip all `\label{...}` commands in a LaTeX snippet.
 */
function extractAndStripLabels(snippet) {
  const labels = [];
  const cleaned = snippet.replace(/(?<!\\)\\label\s*\{([^}]*)\}/g, (_, rawKey) => {
    const key = rawKey.trim();
    if (key) labels.push(key);
    return '';
  });
  return { labels, cleaned };
}

/**
 * Collapse duplicated display-math delimiters (`$$$$`) before `\begin{...}`,
 * after `\end{...}`, or on standalone lines into canonical `$$` so tokenizer
 * never treats `$$$$` as an empty math block that desynchronizes subsequent blocks.
 */
function normalizeRedundantDisplayDelimiters(src) {
  let s = src;
  // `$$$$` directly before `\begin{...}` (with optional whitespace/newline) -> `$$`
  s = s.replace(/(?<!\\)\${4,}(?=[ \t]*(?:\r?\n[ \t]*)?\\begin\{)/g, '$$$$');
  // `$$$$` directly after `\end{...}` (with optional whitespace/newline) -> `$$`
  s = s.replace(/(\\end\{[^}]+\}[ \t]*(?:\r?\n[ \t]*)?)\${4,}/g, '$1$$$$');
  // Standalone `$$$$` on its own line (including inside blockquotes) -> `$$`
  s = s.replace(/(^|\r?\n)([ \t]*(?:>[ \t]*)*)\${4,}([ \t]*(?=\r?\n|$))/g, '$1$2$$$$$3');
  return s;
}

/**
 * Document-level LaTeX preprocessor (two-pass):
 *  - Skips fenced code blocks and inline backtick code spans
 *  - Repairs corrupted double-backslash commands & unescaped underscores in \text/\mathrm
 *  - Pass 1: numbers display equations, builds \label{key} -> {num, anchorId}, strips \label
 *  - Pass 2: resolves \eqref{key} -> (N) and \ref{key} -> N across math and prose
 */
function preprocessLatexDocument(md) {
  const segments = splitMarkdownProtectedSegments(md);
  const tokenizedSegments = segments.map((seg) =>
    seg.type === 'code'
      ? seg
      : { type: 'tokens', tokens: tokenizeMathInSegment(normalizeRedundantDisplayDelimiters(seg.value)) }
  );

  // Step 1: Repair corrupted LaTeX in every math token
  for (const seg of tokenizedSegments) {
    if (seg.type !== 'tokens') continue;
    for (const tok of seg.tokens) {
      if (tok.type === 'display_math' || tok.type === 'inline_math') {
        tok.body = fixCorruptedLatex(tok.body);
      }
    }
  }

  // Step 2 (Pass 1): Pre-scan display equations to build \label{key} -> eqNum map
  let eqCounter = 0;
  const labelMap = new Map();
  const usedAnchorIds = new Set();

  const registerLabel = (key, num) => {
    const baseAnchor = buildEquationAnchorId(key);
    let anchorId = baseAnchor;
    let suffix = 2;
    while (usedAnchorIds.has(anchorId)) {
      anchorId = `${baseAnchor}-${suffix}`;
      suffix += 1;
    }
    usedAnchorIds.add(anchorId);
    if (!labelMap.has(key)) {
      labelMap.set(key, { num, anchorId });
    }
    return anchorId;
  };

  for (const seg of tokenizedSegments) {
    if (seg.type !== 'tokens') continue;
    for (const tok of seg.tokens) {
      if (tok.type === 'inline_math') {
        // Defensively strip stray \label in inline math so KaTeX never renders red
        tok.body = tok.body.replace(/(?<!\\)\\label\s*\{[^}]*\}/g, '');
        continue;
      }
      if (tok.type !== 'display_math') continue;

      const anchors = [];
      let body = tok.body;

      // Check for outer \begin{equation|equation*|align|align*|gather|gather*|alignat|alignat*}
      const envOpenRe =
        /^(\s*)(\\begin\{(equation\*?|align\*?|gather\*?|alignat\*?)\}(?:\{[^}]*\})?)([\s\S]*?)(\\end\{\3\})(\s*)$/;
      const envMatch = envOpenRe.exec(body);

      if (envMatch) {
        const [, leadWs, openTag, envName, inner, closeTag, trailWs] = envMatch;
        const isStarred = envName.endsWith('*');
        const isMultiRow = !envName.startsWith('equation');

        if (!isMultiRow) {
          // equation or equation*
          const { labels, cleaned } = extractAndStripLabels(inner);
          let nextInner = cleaned;
          if (!hasNoNumber(nextInner)) {
            const explicitTag = extractTagValue(nextInner);
            if (explicitTag !== null) {
              for (const key of labels) anchors.push(registerLabel(key, explicitTag));
            } else if (!isStarred || labels.length > 0) {
              eqCounter += 1;
              const num = String(eqCounter);
              nextInner = appendTagToLatex(nextInner, num);
              for (const key of labels) anchors.push(registerLabel(key, num));
            }
          }
          body = `${leadWs}${openTag}${nextInner}${closeTag}${trailWs}`;
        } else {
          // align / align* / gather / gather* / alignat / alignat*
          const { rows, seps } = splitTopLevelLatexRows(inner);
          const processedRows = rows.map((row, idx) => {
            const { labels, cleaned } = extractAndStripLabels(row);
            // Skip numbering empty trailing row after a final `\\`
            const isTrailingEmpty = idx === rows.length - 1 && !cleaned.trim();
            if (isTrailingEmpty || hasNoNumber(cleaned)) {
              return cleaned;
            }
            const explicitTag = extractTagValue(cleaned);
            if (explicitTag !== null) {
              for (const key of labels) anchors.push(registerLabel(key, explicitTag));
              return cleaned;
            }
            if (!isStarred || labels.length > 0) {
              eqCounter += 1;
              const num = String(eqCounter);
              for (const key of labels) anchors.push(registerLabel(key, num));
              return appendTagToLatex(cleaned, num);
            }
            return cleaned;
          });
          let rebuiltInner = '';
          for (let r = 0; r < processedRows.length; r += 1) {
            rebuiltInner += processedRows[r];
            if (r < seps.length) rebuiltInner += seps[r];
          }
          body = `${leadWs}${openTag}${rebuiltInner}${closeTag}${trailWs}`;
        }
      } else {
        // Plain $$...$$ (may still have \label{...} and/or \tag{...})
        const { labels, cleaned } = extractAndStripLabels(body);
        body = cleaned;
        if (labels.length > 0 && !hasNoNumber(body)) {
          const explicitTag = extractTagValue(body);
          let num;
          if (explicitTag !== null) {
            num = explicitTag;
          } else {
            eqCounter += 1;
            num = String(eqCounter);
            body = appendTagToLatex(body, num);
          }
          for (const key of labels) anchors.push(registerLabel(key, num));
        }
      }

      if (anchors.length > 0) {
        const marker = `${EQ_ANCHOR_PREFIX}${anchors.join(',')}${EQ_ANCHOR_SUFFIX}`;
        // Preserve leading newline in multiline `$$\n...\n$$` so mathBlock sees `$$` on its own line
        if (body.startsWith('\r\n')) {
          body = '\r\n' + marker + body.slice(2);
        } else if (body.startsWith('\n')) {
          body = '\n' + marker + body.slice(1);
        } else {
          body = marker + body;
        }
      }

      tok.body = body;
    }
  }

  // Step 3 (Pass 2): Resolve \eqref{key} and \ref{key} across math and prose
  const formatEqrefText = (num) => {
    const t = String(num).trim();
    return t.startsWith('(') && t.endsWith(')') ? t : `(${t})`;
  };

  const lookupLabel = (rawKey) => {
    const key = String(rawKey ?? '').trim();
    if (!key) return { key: '', hit: undefined };
    const hit =
      labelMap.get(key) ||
      labelMap.get(key.replace(/\\_/g, '_')) ||
      labelMap.get(key.replace(/_/g, '\\_'));
    return { key: key.replace(/\\_/g, '_'), hit };
  };

  const resolveMathRefs = (expr) =>
    expr
      .replace(/(?<!\\)\\eqref\s*\{([^}]*)\}/g, (_, rawKey) => {
        const { key, hit } = lookupLabel(rawKey);
        const display = hit ? formatEqrefText(hit.num) : `(${key || '?'})`;
        return `\\text{${escapeLatexText(display)}}`;
      })
      .replace(/(?<!\\)\\ref\s*\{([^}]*)\}/g, (_, rawKey) => {
        const { key, hit } = lookupLabel(rawKey);
        const display = hit ? String(hit.num) : key || '?';
        return `\\text{${escapeLatexText(display)}}`;
      });

  const PROSE_EQREF_RE = /(?<!\\)\\{1,2}eqref\s*(?:\\\{([^}\\]*(?:\\(?!\})[^}\\]*)*)\\\}|\{([^}]*)\})/g;
  const PROSE_REF_RE = /(?<!\\)\\{1,2}ref\s*(?:\\\{([^}\\]*(?:\\(?!\})[^}\\]*)*)\\\}|\{([^}]*)\})/g;

  const resolveProseRefs = (text) =>
    text
      .replace(PROSE_EQREF_RE, (_, escKey, plainKey) => {
        const { key, hit } = lookupLabel(escKey !== undefined ? escKey : plainKey);
        return hit ? formatEqrefText(hit.num) : `(${key || '?'})`;
      })
      .replace(PROSE_REF_RE, (_, escKey, plainKey) => {
        const { key, hit } = lookupLabel(escKey !== undefined ? escKey : plainKey);
        return hit ? String(hit.num) : key || '?';
      });

  let rebuilt = '';
  for (const seg of tokenizedSegments) {
    if (seg.type === 'code') {
      rebuilt += seg.value;
      continue;
    }
    for (const tok of seg.tokens) {
      if (tok.type === 'prose') {
        rebuilt += resolveProseRefs(tok.raw);
      } else if (tok.type === 'inline_math') {
        rebuilt += `$${resolveMathRefs(tok.body)}$`;
      } else if (tok.type === 'display_math') {
        let resolved = resolveMathRefs(tok.body);
        if (tok.bqPrefix && resolved.includes('\n')) {
          // Ensure blockquote-wrapped multiline display math keeps consistent `> ` prefix on every line
          const innerTrimmed = resolved.replace(/^\s*\n/, '').replace(/\n\s*$/, '');
          rebuilt += reapplyBlockquotePrefix(`$$\n${innerTrimmed}\n$$`, tok.bqPrefix);
        } else {
          rebuilt += `$$${resolved}$$`;
        }
      }
    }
  }

  return rebuilt;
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

  const renderKatex = (rawExpr, displayMode) => {
    const anchors = [];
    const expr = String(rawExpr ?? '').replace(EQ_ANCHOR_MARKER_RE, (_, list) => {
      for (const item of list.split(',')) {
        const cleaned = item.trim();
        if (cleaned) anchors.push(cleaned);
      }
      return '';
    });

    const idAttr = displayMode && anchors.length > 0 ? ` id="${escapeHtml(anchors[0])}"` : '';
    const extraAnchors =
      displayMode && anchors.length > 1
        ? anchors
            .slice(1)
            .map((a) => `<span id="${escapeHtml(a)}" aria-hidden="true"></span>`)
            .join('')
        : '';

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
        ? `<div${idAttr} class="katex-display-wrapper my-5">${extraAnchors}${html}</div>\n`
        : html;
    } catch {
      return displayMode
        ? `<pre${idAttr} class="my-4 p-3 rounded bg-slate-100 dark:bg-slate-800 overflow-x-auto"><code>${escapeHtml(expr)}</code></pre>\n`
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

  // Heading renderer + TOC extraction with per-document unique IDs
  md.renderer.rules.heading_open = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const tag = token.tag;
    const level = Number(tag.slice(1)) || 2;
    const inlineToken = tokens[idx + 1];
    const text = extractInlinePlainText(inlineToken?.children || []).trim();
    const baseId = buildHeadingId(text);
    const id =
      env && env.usedHeadingIds && env.headingIdCounts
        ? allocateUniqueHeadingId(baseId, env.usedHeadingIds, env.headingIdCounts)
        : baseId;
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

  // Fenced code blocks (highlight.js + Mermaid SVG / fallback) — Linear editorial style
  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const info = (token.info || '').trim();
    const rawLang = info.split(/\s+/)[0] || '';
    const language = rawLang.toLowerCase().replace(/[^a-z0-9_+-]/g, '') || 'text';
    const rawCode = token.content.replace(/\n$/, '');

    if (language === 'mermaid') {
      const diagramSrc = rawCode.trim();
      if (!diagramSrc) return '';
      const escapedSrc = escapeMermaidSourceAttr(diagramSrc);
      try {
        const rawSvg = renderMermaidSVG(diagramSrc, { transparent: true });
        if (rawSvg && rawSvg.includes('<svg')) {
          env.mermaidCount = (env.mermaidCount || 0) + 1;
          const cleanSvg = sanitizeMermaidSvg(rawSvg, env.mermaidCount);
          return `<div class="flex justify-center my-8 p-6 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-x-auto mermaid-chart-container" data-mermaid-source="${escapedSrc}" data-mermaid="${escapedSrc}">${cleanSvg}</div>\n`;
        }
      } catch {
        // Exotic diagram types (pie, timeline, gantt) or malformed syntax -> client lazy fallback
      }
      return `<div class="mermaid-fallback my-8" data-mermaid="${escapedSrc}"></div>\n`;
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

    return (
      `<div class="my-6 rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-950 code-block-wrapper">` +
      `<div class="bg-slate-900/95 dark:bg-slate-900 border-b border-slate-800 text-slate-400 px-4 py-2 text-xs font-mono flex items-center justify-between">` +
      `<span class="font-medium uppercase tracking-wider text-[11px] text-slate-400">${escapeHtml(language)}</span>` +
      `<button type="button" class="code-copy-btn px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-700/80 bg-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-700/80 transition-colors" data-code-copy="1">复制</button>` +
      `</div>` +
      `<pre class="bg-slate-950 dark:bg-[#0a0e1a] text-slate-100 p-4 overflow-x-auto">` +
      `<code class="hljs language-${escapeHtml(language)} text-[13.5px] leading-relaxed whitespace-pre">${highlighted}</code>` +
      `</pre>` +
      `</div>\n`
    );
  };

  return md;
}

const mdSafe = createRenderer(false);
const mdAllowHtml = createRenderer(true);

function renderMarkdown(payload) {
  const rawSource = typeof payload?.md === 'string' ? payload.md : '';
  const stripped = stripLeadingFrontmatter(rawSource);
  const preprocessed = preprocessLatexDocument(stripped);
  const allowHtml = Boolean(payload?.allow_html);
  const env = {
    toc: [],
    mermaidCount: 0,
    usedHeadingIds: new Set(),
    headingIdCounts: new Map(),
  };
  const renderer = allowHtml ? mdAllowHtml : mdSafe;
  const html = renderer.render(preprocessed, env);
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

export {
  renderMarkdown,
  stripLeadingFrontmatter,
  preprocessLatexDocument,
  buildHeadingId,
  escapeMermaidSourceAttr,
};

const isMainModule =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMainModule) {
  main().catch((err) => {
    process.stderr.write((err?.stack || String(err)) + '\n');
    process.exit(1);
  });
}
