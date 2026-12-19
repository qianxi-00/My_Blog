/**
 * Prompt 模板变量解析、高亮切分与实时填槽工具
 *
 * 支持识别以下 4 种常见中英文变量占位符：
 * - `【变量名】`
 * - `{{变量名}}`
 * - `[变量名]`（自动排除 Markdown 链接 `[label](url)`、引用链接 `[label][ref]`、图片 `![alt](url)`、勾选框 `[x]` 及纯数字引用 `[1]`）
 * - `{变量名}`（自动排除 JSON 对象、含冒号/引号/逗号/等号/括号的代码片段）
 *
 * 同时自动跳过 Markdown 代码围栏（``` / ~~~）内的行，避免误判代码示例。
 */

export interface PromptTemplateVariable {
  /** 去重后的变量键名（去首尾空白） */
  key: string;
  /** 首次出现时的原始占位符（例如 `{{topic}}`、`【主题】`） */
  rawToken: string;
  /** 表单输入提示 */
  placeholder: string;
  /** 在模板中出现的总次数 */
  occurrences: number;
}

export interface PromptHighlightSegment {
  type: 'text' | 'variable';
  text: string;
  key?: string;
}

export interface PromptTextPart {
  type: 'text' | 'url';
  value: string;
}

interface RawTokenMatch {
  start: number;
  end: number;
  rawToken: string;
  key: string;
}

const FENCE_LINE_RE = /^\s*(```|~~~)/;

// 识别非双重反斜杠转义的字面量换行/制表符
const LITERAL_CRLF_RE = /(?<!\\)\\r\\n/g;
const LITERAL_LF_RE = /(?<!\\)\\n/g;
const LITERAL_CR_RE = /(?<!\\)\\r/g;
const LITERAL_TAB_RE = /(?<!\\)\\t/g;
const ESCAPED_NL_RE = /(?<!\\)(?:\\r\\n|\\n)/;
const STRUCTURAL_ESCAPED_NL_RE =
  /(?<!\\)(?:\\r\\n|\\n)(?=(?:\\r\\n|\\n|\s*(?:#{1,6}\s|[-*+]\s|\d+\.\s|\|)))/;

/**
 * 归一化库中因导入/JSON 双重转义导致的字面量 `\n` / `\r\n` / `\t`，
 * 彻底消除列表卡片与详情页中裸露 `\n\n##` 的视觉缺陷，同时不破坏围栏代码块内的代码字面量。
 */
export const normalizePromptContent = (raw?: string | null): string => {
  if (!raw) return '';
  const text = String(raw);
  if (!ESCAPED_NL_RE.test(text)) return text;

  const hasRealNewline = /[\r\n]/.test(text);
  if (!hasRealNewline) {
    return text
      .replace(LITERAL_CRLF_RE, '\n')
      .replace(LITERAL_LF_RE, '\n')
      .replace(LITERAL_CR_RE, '\n')
      .replace(LITERAL_TAB_RE, '  ');
  }

  // 既有真实换行又混入明显 Markdown 结构化转义（如 `\n\n##`、`\n| `）时，跳过代码围栏做定点归一化
  if (!STRUCTURAL_ESCAPED_NL_RE.test(text)) {
    return text;
  }

  const parts = text.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // 保留代码围栏原样
      return part
        .replace(LITERAL_CRLF_RE, '\n')
        .replace(LITERAL_LF_RE, '\n')
        .replace(LITERAL_TAB_RE, '  ');
    })
    .join('');
};

// 顺序重要：双花括号 `{{...}}` 必须在单花括号 `{...}` 之前匹配
const TOKEN_PATTERN =
  /\{\{([^{}\r\n]{1,40})\}\}|【([^【】\r\n]{1,40})】|\[([^\[\]\r\n]{1,40})\]|\{([^{}\r\n]{1,40})\}/g;

const PURE_NUMBER_OR_CHECK_RE = /^(?:[xX\s]|\d+(?:\s*[-–,，]\s*\d+)*)$/;
const CURLY_FORBIDDEN_RE = /[:;"',=<>()[\]\\/]/;
const URL_LIKE_RE = /^https?:\/\//i;

const normalizeKey = (raw: string): string => raw.trim().replace(/\s+/g, ' ');

const isValidSquareKey = (line: string, matchStart: number, matchEnd: number, rawInner: string): boolean => {
  const key = normalizeKey(rawInner);
  if (!key || key.length > 36) return false;
  if (PURE_NUMBER_OR_CHECK_RE.test(key)) return false;
  if (URL_LIKE_RE.test(key)) return false;
  // 排除 Markdown 图片 `![alt](...)`
  if (matchStart > 0 && line[matchStart - 1] === '!') return false;
  // 排除 Markdown 链接 `[label](url)` 或引用链接 `[label][ref]`
  const nextChar = line[matchEnd];
  if (nextChar === '(' || nextChar === '[') return false;
  return true;
};

const isValidCurlyKey = (line: string, matchStart: number, matchEnd: number, rawInner: string): boolean => {
  const key = normalizeKey(rawInner);
  if (!key || key.length > 36) return false;
  if (PURE_NUMBER_OR_CHECK_RE.test(key)) return false;
  if (CURLY_FORBIDDEN_RE.test(key)) return false;
  // 排除嵌套花括号
  if (matchStart > 0 && line[matchStart - 1] === '{') return false;
  if (line[matchEnd] === '}') return false;
  return true;
};

const isValidMustacheOrCnKey = (rawInner: string): boolean => {
  const key = normalizeKey(rawInner);
  if (!key || key.length > 36) return false;
  if (PURE_NUMBER_OR_CHECK_RE.test(key)) return false;
  if (URL_LIKE_RE.test(key)) return false;
  return true;
};

const scanLineTokens = (line: string): RawTokenMatch[] => {
  const matches: RawTokenMatch[] = [];
  TOKEN_PATTERN.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = TOKEN_PATTERN.exec(line)) !== null) {
    const rawToken = m[0];
    const start = m.index;
    const end = start + rawToken.length;

    let key: string | null = null;
    if (m[1] !== undefined) {
      // {{var}}
      if (isValidMustacheOrCnKey(m[1])) key = normalizeKey(m[1]);
    } else if (m[2] !== undefined) {
      // 【var】
      if (isValidMustacheOrCnKey(m[2])) key = normalizeKey(m[2]);
    } else if (m[3] !== undefined) {
      // [var]
      if (isValidSquareKey(line, start, end, m[3])) key = normalizeKey(m[3]);
    } else if (m[4] !== undefined) {
      // {var}
      if (isValidCurlyKey(line, start, end, m[4])) key = normalizeKey(m[4]);
    }

    if (key) {
      matches.push({ start, end, rawToken, key });
    }
  }

  return matches;
};

const pushTextSegment = (segments: PromptHighlightSegment[], text: string) => {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === 'text') {
    last.text += text;
  } else {
    segments.push({ type: 'text', text });
  }
};

/**
 * 将 Prompt 内容按代码围栏与变量位切分为有序片段，便于高保真高亮渲染。
 * 将返回的全部 segment.text 拼接即可无损还原原始字符串。
 */
export const splitPromptHighlightTokens = (content: string): PromptHighlightSegment[] => {
  const normalized = normalizePromptContent(content);
  if (!normalized) return [];

  const segments: PromptHighlightSegment[] = [];
  const lines = normalized.split(/(\r?\n)/);
  let activeFence: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const part = lines[i];
    if (!part) continue;

    // 换行符原样保留
    if (part === '\n' || part === '\r\n') {
      pushTextSegment(segments, part);
      continue;
    }

    const fenceMatch = part.match(FENCE_LINE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!activeFence) {
        activeFence = marker;
      } else if (activeFence === marker) {
        activeFence = null;
      }
      pushTextSegment(segments, part);
      continue;
    }

    if (activeFence) {
      pushTextSegment(segments, part);
      continue;
    }

    const tokens = scanLineTokens(part);
    if (tokens.length === 0) {
      pushTextSegment(segments, part);
      continue;
    }

    let cursor = 0;
    for (const token of tokens) {
      if (token.start > cursor) {
        pushTextSegment(segments, part.slice(cursor, token.start));
      }
      segments.push({
        type: 'variable',
        text: token.rawToken,
        key: token.key,
      });
      cursor = token.end;
    }
    if (cursor < part.length) {
      pushTextSegment(segments, part.slice(cursor));
    }
  }

  return segments;
};

/**
 * 提取 Prompt 中所有去重、有序的模板变量列表。
 */
export const extractPromptVariables = (content: string): PromptTemplateVariable[] => {
  if (!content) return [];
  const segments = splitPromptHighlightTokens(content);
  const byKey = new Map<string, PromptTemplateVariable>();

  for (const seg of segments) {
    if (seg.type !== 'variable' || !seg.key) continue;
    const existing = byKey.get(seg.key);
    if (existing) {
      existing.occurrences += 1;
    } else {
      byKey.set(seg.key, {
        key: seg.key,
        rawToken: seg.text,
        placeholder: `输入「${seg.key}」的内容…`,
        occurrences: 1,
      });
    }
  }

  return Array.from(byKey.values());
};

/**
 * 使用变量键值表填充 Prompt 模板。
 * 若某变量尚未填写（空字符串），保留原占位符以便肉眼识别待补槽位。
 */
export const fillPromptTemplate = (
  content: string,
  values: Record<string, string>,
): string => {
  if (!content) return '';
  const segments = splitPromptHighlightTokens(content);
  return segments
    .map((seg) => {
      if (seg.type === 'variable' && seg.key) {
        const val = values[seg.key];
        if (typeof val === 'string' && val.length > 0) {
          return val;
        }
      }
      return seg.text;
    })
    .join('');
};

/**
 * 提取描述文本中的 HTTP(S) 链接，便于在 UI 中安全渲染可点击来源链接。
 */
export const splitTextWithUrls = (text?: string | null): PromptTextPart[] => {
  if (!text) return [];
  const urlRe = /https?:\/\/[^\s<>()[\]{}"'，。；！？、）】》]+/gi;
  const parts: PromptTextPart[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = urlRe.exec(text)) !== null) {
    let url = m[0];
    // 剔除尾随句号/逗号等标点
    while (/[.,;:!?]$/.test(url)) {
      url = url.slice(0, -1);
    }
    const start = m.index;
    const end = start + url.length;
    if (start > lastIndex) {
      parts.push({ type: 'text', value: text.slice(lastIndex, start) });
    }
    parts.push({ type: 'url', value: url });
    lastIndex = end;
  }

  if (lastIndex < text.length) {
    parts.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return parts;
};

/**
 * 从 AI 一键润色返回的 Markdown 文本中提取最核心的优化后 Prompt 代码块；
 * 若未包裹代码块，则回退返回裁剪后的完整正文。
 */
export const extractOptimizedPromptFromMarkdown = (markdown: string): string => {
  const trimmed = markdown.trim();
  if (!trimmed) return '';

  // 优先提取最长的一段非 json/bash 的 fenced code block（常见于 ```markdown / ```text / ```）
  const fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let best = '';
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(trimmed)) !== null) {
    const lang = (m[1] || '').toLowerCase();
    const body = (m[2] || '').trim();
    if (!body) continue;
    if (['json', 'bash', 'sh', 'shell'].includes(lang)) continue;
    if (body.length > best.length) {
      best = body;
    }
  }
  return best || trimmed;
};

/**
 * 多格式一键复制工具：纯文本 / Markdown 引用块 / OpenAI Messages JSON
 */
export const formatPromptAsPlainText = (
  filledPrompt: string,
  extraInput?: string,
): string => {
  const base = normalizePromptContent(filledPrompt).trim();
  const extra = (extraInput || '').trim();
  if (!extra) return base;
  return `${base}\n\n---\n${extra}`;
};

export const formatPromptAsMarkdownQuote = (
  title: string,
  filledPrompt: string,
  extraInput?: string,
): string => {
  const body = formatPromptAsPlainText(filledPrompt, extraInput);
  if (!body) return '';
  const quoted = body
    .split('\n')
    .map((line) => (line.trim().length > 0 ? `> ${line}` : '>'))
    .join('\n');
  const cleanTitle = (title || '').trim();
  return cleanTitle ? `### ${cleanTitle}\n\n${quoted}` : quoted;
};

export const formatPromptAsOpenAiMessages = (
  filledPrompt: string,
  extraInput?: string,
): string => {
  const base = normalizePromptContent(filledPrompt).trim();
  const extra = (extraInput || '').trim();
  const messages = extra
    ? [
        { role: 'system', content: base },
        { role: 'user', content: extra },
      ]
    : [{ role: 'user', content: base }];
  return JSON.stringify({ messages }, null, 2);
};

const toBase64UrlUtf8 = (input: string): string => {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64UrlUtf8 = (encoded: string): string => {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
};

/**
 * 将已填写的变量映射编码为 URL 安全的 `?vars=` 参数（支持中文与任意 UTF-8 字符）。
 * 未填写任何非空变量时返回空字符串。
 */
export const encodePromptVarsParam = (values: Record<string, string>): string => {
  const cleaned: Record<string, string> = {};
  for (const [key, val] of Object.entries(values || {})) {
    const k = key.trim();
    if (k && typeof val === 'string' && val.length > 0) {
      cleaned[k] = val.slice(0, 1000);
    }
  }
  if (Object.keys(cleaned).length === 0) return '';
  try {
    return toBase64UrlUtf8(JSON.stringify(cleaned));
  } catch {
    return '';
  }
};

/**
 * 安全解码 URL `?vars=` 参数为变量键值映射；非法或损坏参数静默返回 `{}`。
 */
export const decodePromptVarsParam = (param?: string | null): Record<string, string> => {
  if (!param || typeof param !== 'string') return {};
  const trimmed = param.trim();
  if (!trimmed || trimmed.length > 16_000) return {};
  try {
    const rawJson = trimmed.startsWith('{') ? trimmed : fromBase64UrlUtf8(trimmed);
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && k.trim().length > 0 && k.length <= 60) {
        out[k.trim()] = v.slice(0, 1000);
      }
    }
    return out;
  } catch {
    return {};
  }
};

/**
 * 剥离 Prompt 文本中的 Markdown 裸语法符号（如 `## `、`### `、`**`、`>`、列表符、表格分隔线等），
 * 在列表卡片与快捷预览区呈现干净的社论级纯文本摘要，同时保留 `{{变量}}` / `【变量】` 可读性。
 */
export const stripMarkdownForPreview = (raw?: string | null): string => {
  const normalized = normalizePromptContent(raw);
  if (!normalized.trim()) return '';

  const lines = normalized.replace(/\r\n/g, '\n').split('\n');
  const cleanedLines: string[] = [];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;

    // 跳过代码围栏行、水平分隔线、Markdown 表格对齐行
    if (/^(```|~~~)/.test(line)) continue;
    if (/^([-*_]\s*){3,}$/.test(line)) continue;
    if (/^\|?[\s:-]+\|[\s|:-]*$/.test(line)) continue;

    // 去除标题、引用、列表、勾选框前缀
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s*/, '')
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/^\d+[.)]\s+/, '');

    // 表格单元格改为空格分隔
    if (line.includes('|')) {
      line = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .replace(/\s*\|\s*/g, ' · ');
    }

    // 剥离图片/链接/行内代码/粗斜体/删除线语法（保护 snake_case 中的下划线）
    line = line
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/(^|[\s(（【「“])\*([^*]+)\*(?=[\s.,!?;:）)】」”]|$)/g, '$1$2')
      // 清除孤立残留的标题 # 或 **
      .replace(/(^|\s)#{1,6}\s+/g, '$1')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (line) {
      cleanedLines.push(line);
    }
  }

  return cleanedLines.join('\n');
};

/* ============================================================================
 * 零依赖 Prompt 行/词级 Diff 引擎（用于 A/B 竞技场与本地派生仓原版对比）
 * ============================================================================ */

export interface PromptDiffToken {
  type: 'equal' | 'add' | 'remove';
  text: string;
}

export interface PromptDiffLine {
  type: 'equal' | 'add' | 'remove' | 'modify';
  oldLineNumber?: number;
  newLineNumber?: number;
  oldText?: string;
  newText?: string;
  tokens?: PromptDiffToken[];
}

export interface PromptDiffStats {
  addedLines: number;
  removedLines: number;
  modifiedLines: number;
  unchangedLines: number;
  addedChars: number;
  removedChars: number;
}

export interface PromptDiffResult {
  lines: PromptDiffLine[];
  stats: PromptDiffStats;
  hasChanges: boolean;
}

const WORD_TOKEN_RE =
  /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_\u4e00-\u9fff]/g;

const tokenizeForWordDiff = (text: string): string[] => {
  if (!text) return [];
  return text.match(WORD_TOKEN_RE) || [text];
};

const mergeAdjacentDiffTokens = (tokens: PromptDiffToken[]): PromptDiffToken[] => {
  const merged: PromptDiffToken[] = [];
  for (const tok of tokens) {
    if (!tok.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === tok.type) {
      prev.text += tok.text;
    } else {
      merged.push({ ...tok });
    }
  }
  return merged;
};

/**
 * 对单行或短文本执行中英文词级 LCS Diff。
 * 若长度超限自动退化为前后公共子串对比，保证大段文本下恒定毫秒级响应。
 */
export const computeInlineWordDiff = (oldStr: string, newStr: string): PromptDiffToken[] => {
  if (oldStr === newStr) {
    return oldStr ? [{ type: 'equal', text: oldStr }] : [];
  }
  const a = tokenizeForWordDiff(oldStr);
  const b = tokenizeForWordDiff(newStr);

  // 裁剪共同前缀/后缀以加速 LCS
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const tokens: PromptDiffToken[] = [];

  if (prefix > 0) {
    tokens.push({ type: 'equal', text: a.slice(0, prefix).join('') });
  }

  const m = midA.length;
  const n = midB.length;
  if (m === 0 && n === 0) {
    // nothing in middle
  } else if (m === 0) {
    tokens.push({ type: 'add', text: midB.join('') });
  } else if (n === 0) {
    tokens.push({ type: 'remove', text: midA.join('') });
  } else if (m * n > 40_000) {
    tokens.push({ type: 'remove', text: midA.join('') });
    tokens.push({ type: 'add', text: midB.join('') });
  } else {
    const dp = new Uint16Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        tokens.push({ type: 'equal', text: midA[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        tokens.push({ type: 'remove', text: midA[i] });
        i += 1;
      } else {
        tokens.push({ type: 'add', text: midB[j] });
        j += 1;
      }
    }
    while (i < m) {
      tokens.push({ type: 'remove', text: midA[i] });
      i += 1;
    }
    while (j < n) {
      tokens.push({ type: 'add', text: midB[j] });
      j += 1;
    }
  }

  if (suffix > 0) {
    tokens.push({ type: 'equal', text: a.slice(a.length - suffix).join('') });
  }

  return mergeAdjacentDiffTokens(tokens);
};

/**
 * 计算两版 Prompt 的行级 + 词级混合 Diff，供 A/B 竞技场与本地派生仓原版对比复用。
 */
export const computePromptDiff = (baseText: string, modifiedText: string): PromptDiffResult => {
  const normA = normalizePromptContent(baseText).replace(/\r\n/g, '\n');
  const normB = normalizePromptContent(modifiedText).replace(/\r\n/g, '\n');

  const linesA = normA === '' ? [] : normA.split('\n');
  const linesB = normB === '' ? [] : normB.split('\n');

  // 裁剪公共首尾行
  let prefix = 0;
  while (prefix < linesA.length && prefix < linesB.length && linesA[prefix] === linesB[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < linesA.length - prefix &&
    suffix < linesB.length - prefix &&
    linesA[linesA.length - 1 - suffix] === linesB[linesB.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  type RawOp =
    | { type: 'equal'; oldIdx: number; newIdx: number; text: string }
    | { type: 'remove'; oldIdx: number; text: string }
    | { type: 'add'; newIdx: number; text: string };

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: 'equal', oldIdx: i, newIdx: i, text: linesA[i] });
  }

  const midA = linesA.slice(prefix, linesA.length - suffix);
  const midB = linesB.slice(prefix, linesB.length - suffix);
  const m = midA.length;
  const n = midB.length;

  if (m === 0 && n === 0) {
    // identical
  } else if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      ops.push({ type: 'add', newIdx: prefix + j, text: midB[j] });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      ops.push({ type: 'remove', oldIdx: prefix + i, text: midA[i] });
    }
  } else if (m * n > 160_000) {
    for (let i = 0; i < m; i += 1) {
      ops.push({ type: 'remove', oldIdx: prefix + i, text: midA[i] });
    }
    for (let j = 0; j < n; j += 1) {
      ops.push({ type: 'add', newIdx: prefix + j, text: midB[j] });
    }
  } else {
    const dp = new Uint16Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'equal', oldIdx: prefix + i, newIdx: prefix + j, text: midA[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: 'remove', oldIdx: prefix + i, text: midA[i] });
        i += 1;
      } else {
        ops.push({ type: 'add', newIdx: prefix + j, text: midB[j] });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: 'remove', oldIdx: prefix + i, text: midA[i] });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: 'add', newIdx: prefix + j, text: midB[j] });
      j += 1;
    }
  }

  for (let s = 0; s < suffix; s += 1) {
    const oldIdx = linesA.length - suffix + s;
    const newIdx = linesB.length - suffix + s;
    ops.push({ type: 'equal', oldIdx, newIdx, text: linesA[oldIdx] });
  }

  // 将相邻的 remove + add 配对为带词级高亮的 modify 行
  const resultLines: PromptDiffLine[] = [];
  const stats: PromptDiffStats = {
    addedLines: 0,
    removedLines: 0,
    modifiedLines: 0,
    unchangedLines: 0,
    addedChars: 0,
    removedChars: 0,
  };

  let idx = 0;
  while (idx < ops.length) {
    const op = ops[idx];
    if (op.type === 'equal') {
      resultLines.push({
        type: 'equal',
        oldLineNumber: op.oldIdx + 1,
        newLineNumber: op.newIdx + 1,
        oldText: op.text,
        newText: op.text,
      });
      stats.unchangedLines += 1;
      idx += 1;
      continue;
    }

    // 收集连续变更块
    const removes: Array<{ oldIdx: number; text: string }> = [];
    const adds: Array<{ newIdx: number; text: string }> = [];
    while (idx < ops.length && ops[idx].type !== 'equal') {
      const cur = ops[idx];
      if (cur.type === 'remove') {
        removes.push({ oldIdx: cur.oldIdx, text: cur.text });
      } else if (cur.type === 'add') {
        adds.push({ newIdx: cur.newIdx, text: cur.text });
      }
      idx += 1;
    }

    const pairCount = Math.min(removes.length, adds.length);
    for (let k = 0; k < pairCount; k += 1) {
      const rem = removes[k];
      const add = adds[k];
      const tokens = computeInlineWordDiff(rem.text, add.text);
      for (const tok of tokens) {
        if (tok.type === 'add') stats.addedChars += tok.text.length;
        if (tok.type === 'remove') stats.removedChars += tok.text.length;
      }
      stats.modifiedLines += 1;
      resultLines.push({
        type: 'modify',
        oldLineNumber: rem.oldIdx + 1,
        newLineNumber: add.newIdx + 1,
        oldText: rem.text,
        newText: add.text,
        tokens,
      });
    }
    for (let k = pairCount; k < removes.length; k += 1) {
      const rem = removes[k];
      stats.removedLines += 1;
      stats.removedChars += rem.text.length;
      resultLines.push({
        type: 'remove',
        oldLineNumber: rem.oldIdx + 1,
        oldText: rem.text,
      });
    }
    for (let k = pairCount; k < adds.length; k += 1) {
      const add = adds[k];
      stats.addedLines += 1;
      stats.addedChars += add.text.length;
      resultLines.push({
        type: 'add',
        newLineNumber: add.newIdx + 1,
        newText: add.text,
      });
    }
  }

  return {
    lines: resultLines,
    stats,
    hasChanges: stats.addedLines > 0 || stats.removedLines > 0 || stats.modifiedLines > 0,
  };
};

/* ============================================================================
 * 本地 Fork 派生仓（My Forks）持久化与 JSON 备份导出
 * ============================================================================ */

export const PROMPT_FORKS_STORAGE_KEY = 'devlog_prompt_forks_v1';
const MAX_LOCAL_FORKS = 100;

export interface PromptFork {
  id: string;
  sourcePromptId: number;
  sourceTitle: string;
  sourceCategory: string;
  sourceContent: string;
  title: string;
  description?: string;
  content: string;
  note?: string;
  variables?: Record<string, string>;
  temperature?: number;
  enableThinking?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PromptForkInput = Omit<PromptFork, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
};

const isPromptForkRecord = (val: unknown): val is PromptFork => {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.sourcePromptId === 'number' &&
    typeof r.title === 'string' &&
    typeof r.content === 'string'
  );
};

export const readPromptForks = (): PromptFork[] => {
  try {
    const raw = localStorage.getItem(PROMPT_FORKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isPromptForkRecord)
      .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
  } catch {
    return [];
  }
};

const writePromptForks = (forks: PromptFork[]): void => {
  try {
    localStorage.setItem(PROMPT_FORKS_STORAGE_KEY, JSON.stringify(forks.slice(0, MAX_LOCAL_FORKS)));
  } catch {
    // ignore storage quota errors
  }
};

export const savePromptFork = (input: PromptForkInput): PromptFork => {
  const existing = readPromptForks();
  const now = new Date().toISOString();
  const existingItem = input.id ? existing.find((item) => item.id === input.id) : undefined;
  const id =
    existingItem?.id ||
    input.id ||
    `fork_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const record: PromptFork = {
    id,
    sourcePromptId: input.sourcePromptId,
    sourceTitle: input.sourceTitle,
    sourceCategory: input.sourceCategory || 'Dev',
    sourceContent: normalizePromptContent(input.sourceContent),
    title: input.title.trim() || `${input.sourceTitle} (Fork)`,
    description: input.description?.trim() || undefined,
    content: normalizePromptContent(input.content),
    note: input.note?.trim() || undefined,
    variables: input.variables,
    temperature: input.temperature,
    enableThinking: input.enableThinking,
    createdAt: existingItem?.createdAt || now,
    updatedAt: now,
  };

  const next = [record, ...existing.filter((item) => item.id !== id)].slice(0, MAX_LOCAL_FORKS);
  writePromptForks(next);
  return record;
};

export const deletePromptFork = (forkId: string): PromptFork[] => {
  const next = readPromptForks().filter((item) => item.id !== forkId);
  writePromptForks(next);
  return next;
};

export const exportPromptForksJson = (forks: PromptFork[]): string => {
  return JSON.stringify(
    {
      schema: 'devlog.prompt_forks.v1',
      exported_at: new Date().toISOString(),
      count: forks.length,
      forks,
    },
    null,
    2,
  );
};

/* ============================================================================
 * A/B 竞技场实时流式遥测计算器
 * ============================================================================ */

export interface ArenaStreamTelemetry {
  ttftMs: number | null;
  elapsedSeconds: number;
  outputChars: number;
  charsPerSecond: number;
}

export const calculateStreamTelemetry = (params: {
  startedAtMs: number | null;
  firstTokenAtMs: number | null;
  endedAtMs: number | null;
  nowMs: number;
  outputChars: number;
}): ArenaStreamTelemetry => {
  const { startedAtMs, firstTokenAtMs, endedAtMs, nowMs, outputChars } = params;
  if (startedAtMs === null) {
    return {
      ttftMs: null,
      elapsedSeconds: 0,
      outputChars,
      charsPerSecond: 0,
    };
  }
  const endRef = endedAtMs ?? nowMs;
  const elapsedMs = Math.max(0, endRef - startedAtMs);
  const ttftMs =
    firstTokenAtMs !== null ? Math.max(0, Math.round(firstTokenAtMs - startedAtMs)) : null;

  // 吐字速率：从首字到达开始计算，若仅有一个 chunk 则用总耗时兜底（最小 50ms 防除零）
  const genWindowMs =
    firstTokenAtMs !== null ? Math.max(50, endRef - firstTokenAtMs) : Math.max(50, elapsedMs);
  const charsPerSecond =
    outputChars > 0 ? Math.round((outputChars / (genWindowMs / 1000)) * 10) / 10 : 0;

  return {
    ttftMs,
    elapsedSeconds: Math.round((elapsedMs / 1000) * 100) / 100,
    outputChars,
    charsPerSecond,
  };
};

