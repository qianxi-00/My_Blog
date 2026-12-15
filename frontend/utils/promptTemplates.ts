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
  if (!content) return [];

  const segments: PromptHighlightSegment[] = [];
  const lines = content.split(/(\r?\n)/);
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
