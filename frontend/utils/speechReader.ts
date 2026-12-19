/**
 * Neural Web Speech TTS 播客伴读引擎（零服务器开销）
 * - 自动剥离代码块、LaTeX 源码、Mermaid 图语法与无关 UI 元素
 * - 按自然段与句末标点切分，规避 Chromium 长句 15 秒静默截断问题
 * - 优先挑选自然中文 / 中英混排神经网络音色（Microsoft Xiaoxiao/Yunxi Natural、Google 普通话、Tingting 等）
 * - 支持播放/暂停、上一段/下一段、1.0x~1.75x 倍速、实时进度百分比与卸载自动 cancel()
 */

export const SPEECH_RATES = [1.0, 1.25, 1.5, 1.75] as const;
export type SpeechRate = (typeof SPEECH_RATES)[number];

export type SpeechStatus = 'idle' | 'playing' | 'paused';

export interface SpeechReaderSnapshot {
  supported: boolean;
  status: SpeechStatus;
  currentIndex: number;
  totalSegments: number;
  rate: SpeechRate;
  progressPercent: number;
  currentText: string;
  voiceName: string | null;
}

const MAX_SEGMENT_CHARS = 180;
const MIN_SEGMENT_CHARS = 2;

const FRONTMATTER_RE = /^\ufeff?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const FENCED_CODE_RE = /(^|\n)[ \t]*(```+|~~~+)[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;
const DISPLAY_MATH_DOLLAR_RE = /\$\$[\s\S]*?\$\$/g;
const DISPLAY_MATH_BRACKET_RE = /\\\[[\s\S]*?\\\]/g;
const INLINE_MATH_DOLLAR_RE = /(?<!\\)\$(?!\s)([^$\n]{1,220}?)(?<!\s)\$/g;
const INLINE_MATH_PAREN_RE = /\\\([\s\S]*?\\\)/g;
const MD_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const MD_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const HTML_TAG_RE = /<[^>]+>/g;
const TABLE_SEP_LINE_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

const SKIP_SELECTOR =
  'pre, .katex, .katex-display, .katex-mathml, .katex-html, [data-mermaid], .mermaid, svg, script, style, noscript, button, nav, table, [data-quote-ignore="true"], .code-copy-btn';

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

/**
 * 清洗原始 Markdown / 富文本为适合口语播读的自然段文本。
 * 剥离代码块、Mermaid 图语法、LaTeX 公式、HTML 标签、图片链接与 Markdown 符号。
 */
export function cleanMarkdownForSpeech(raw: string): string {
  if (!raw || !raw.trim()) return '';

  let text = raw.replace(/\r\n?/g, '\n');
  text = text.replace(FRONTMATTER_RE, '');
  text = text.replace(FENCED_CODE_RE, '\n');
  text = text.replace(DISPLAY_MATH_DOLLAR_RE, ' ');
  text = text.replace(DISPLAY_MATH_BRACKET_RE, ' ');
  text = text.replace(INLINE_MATH_DOLLAR_RE, ' ');
  text = text.replace(INLINE_MATH_PAREN_RE, ' ');
  text = text.replace(MD_IMAGE_RE, '');
  text = text.replace(MD_LINK_RE, '$1');
  text = text.replace(HTML_TAG_RE, ' ');

  const cleanedLines: string[] = [];
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      cleanedLines.push('');
      continue;
    }
    if (TABLE_SEP_LINE_RE.test(trimmed)) continue;
    // 跳过裸 Mermaid 语句残留
    if (/^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt)\b/i.test(trimmed)) {
      continue;
    }
    // 跳过 Markdown 表格数据行（长表格念出来体验极差）
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && (trimmed.match(/\|/g) || []).length >= 3) {
      continue;
    }

    const line = trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s*/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)、]\s+/, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/(\*\*|__|\*|~~)/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (line.length >= MIN_SEGMENT_CHARS) {
      cleanedLines.push(line);
    }
  }

  return cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 将长自然段按中英文句末标点切分为不超过 maxChars 的播读分句队列。
 */
export function splitIntoSpeechSegments(text: string, maxChars = MAX_SEGMENT_CHARS): string[] {
  const normalized = (text || '').trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= MIN_SEGMENT_CHARS);

  const segments: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      segments.push(para);
      continue;
    }

    const sentences = para
      .split(/(?<=[。！？；.!?;])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    let buffer = '';
    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        if (buffer) {
          segments.push(buffer);
          buffer = '';
        }
        // 对极长无句号长句按逗号/顿号二级切分
        const clauses = sentence.split(/(?<=[，、,;：:])\s*/).filter(Boolean);
        let clauseBuf = '';
        for (const clause of clauses) {
          if (!clauseBuf) {
            clauseBuf = clause;
          } else if (clauseBuf.length + clause.length <= maxChars) {
            clauseBuf += clause;
          } else {
            segments.push(clauseBuf);
            clauseBuf = clause;
          }
        }
        if (clauseBuf) {
          // 硬切片兜底
          for (let i = 0; i < clauseBuf.length; i += maxChars) {
            const slice = clauseBuf.slice(i, i + maxChars).trim();
            if (slice.length >= MIN_SEGMENT_CHARS) segments.push(slice);
          }
        }
        continue;
      }

      if (!buffer) {
        buffer = sentence;
      } else if (buffer.length + 1 + sentence.length <= maxChars) {
        buffer = `${buffer} ${sentence}`;
      } else {
        segments.push(buffer);
        buffer = sentence;
      }
    }
    if (buffer.length >= MIN_SEGMENT_CHARS) {
      segments.push(buffer);
    }
  }

  return segments;
}

/**
 * 从 Markdown 原文提取播读分句队列（含标题引导）。
 */
export function extractSpeechSegmentsFromMarkdown(markdown: string, title?: string): string[] {
  const cleaned = cleanMarkdownForSpeech(markdown);
  const bodySegments = splitIntoSpeechSegments(cleaned);
  const cleanTitle = (title || '').trim();
  if (cleanTitle && (bodySegments.length === 0 || !bodySegments[0].includes(cleanTitle))) {
    return [cleanTitle, ...bodySegments];
  }
  return bodySegments;
}

/**
 * 从已渲染的正文 DOM 容器提取播读分句队列（兼容 PreRenderedArticle HTML 与 MarkdownContent）。
 * 自动跳过代码块、KaTeX 公式、Mermaid 图、SVG、表格及工具按钮，但保留行内术语 `<code>`。
 */
export function extractSpeechSegmentsFromElement(
  container: HTMLElement | null,
  title?: string,
): string[] {
  if (!container) {
    return title?.trim() ? [title.trim()] : [];
  }

  const blocks = container.querySelectorAll('h1, h2, h3, h4, p, li, blockquote');
  const rawParagraphs: string[] = [];

  blocks.forEach((node) => {
    // 避免重复朗读嵌套在 blockquote/li 内的 p，以及跳过排除容器内部元素
    if (node.closest(SKIP_SELECTOR)) return;
    if (node.tagName === 'BLOCKQUOTE' && node.querySelector('p')) return;
    if (node.tagName === 'LI' && node.querySelector('p')) return;

    const clone = node.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(SKIP_SELECTOR).forEach((el) => el.remove());

    const text = (clone.textContent || '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (text.length >= MIN_SEGMENT_CHARS) {
      rawParagraphs.push(text);
    }
  });

  const joined = rawParagraphs.join('\n');
  const segments = splitIntoSpeechSegments(joined);
  const cleanTitle = (title || '').trim();
  if (cleanTitle && (segments.length === 0 || !segments[0].includes(cleanTitle))) {
    return [cleanTitle, ...segments];
  }
  return segments;
}

export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/**
 * 优选自然中文 / 中英混排神经网络语音。
 */
export function pickPreferredVoice<T extends VoiceLike>(voices: readonly T[]): T | null {
  if (!voices || voices.length === 0) return null;

  const scoreVoice = (v: T): number => {
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    const name = (v.name || '').toLowerCase();
    let score = 0;

    if (lang === 'zh-cn' || lang.startsWith('zh-hans')) score += 100;
    else if (lang.startsWith('zh')) score += 60;
    else if (lang.startsWith('en')) score += 10;

    // 微软/苹果/谷歌高质量自然神经网络音色加权
    if (name.includes('natural') || name.includes('online')) score += 45;
    if (name.includes('xiaoxiao') || name.includes('yunxi') || name.includes('xiaoyi')) score += 35;
    if (name.includes('tingting') || name.includes('sinji') || name.includes('普通话')) score += 25;
    if (name.includes('google') && lang.startsWith('zh')) score += 20;
    if (v.default && lang.startsWith('zh')) score += 5;

    return score;
  };

  let best = voices[0];
  let bestScore = scoreVoice(best);
  for (let i = 1; i < voices.length; i += 1) {
    const s = scoreVoice(voices[i]);
    if (s > bestScore) {
      best = voices[i];
      bestScore = s;
    }
  }
  return best;
}

export function computeSpeechProgress(
  currentIndex: number,
  totalSegments: number,
  status: SpeechStatus,
): number {
  if (totalSegments <= 0) return 0;
  if (status === 'idle' && currentIndex <= 0) return 0;
  const clamped = Math.max(0, Math.min(totalSegments - 1, currentIndex));
  return Math.min(100, Math.max(1, Math.round(((clamped + 1) / totalSegments) * 100)));
}

export function getNextSpeechRate(current: SpeechRate): SpeechRate {
  const idx = SPEECH_RATES.indexOf(current);
  return SPEECH_RATES[(idx + 1) % SPEECH_RATES.length];
}

/**
 * 面向组件的有状态播客控制器（带代际 token 防竞态、切段/变速即时生效、卸载强清理）。
 */
export class SpeechPodcastController {
  private segments: string[] = [];
  private currentIndex = 0;
  private status: SpeechStatus = 'idle';
  private rate: SpeechRate = 1.0;
  private voice: SpeechSynthesisVoice | null = null;
  private playToken = 0;
  private listeners = new Set<(snap: SpeechReaderSnapshot) => void>();
  private voicesBound = false;

  constructor() {
    if (isSpeechSynthesisSupported()) {
      this.refreshVoice();
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', this.handleVoicesChanged);
        this.voicesBound = true;
      }
    }
  }

  private handleVoicesChanged = () => {
    this.refreshVoice();
    this.emit();
  };

  private refreshVoice() {
    if (!isSpeechSynthesisSupported()) return;
    try {
      const voices = window.speechSynthesis.getVoices();
      if (voices && voices.length > 0) {
        this.voice = pickPreferredVoice(voices);
      }
    } catch {
      this.voice = null;
    }
  }

  subscribe(listener: (snap: SpeechReaderSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  getSnapshot(): SpeechReaderSnapshot {
    const total = this.segments.length;
    const clampedIdx = total > 0 ? Math.max(0, Math.min(total - 1, this.currentIndex)) : 0;
    return {
      supported: isSpeechSynthesisSupported(),
      status: this.status,
      currentIndex: clampedIdx,
      totalSegments: total,
      rate: this.rate,
      progressPercent: computeSpeechProgress(clampedIdx, total, this.status),
      currentText: total > 0 ? this.segments[clampedIdx] : '',
      voiceName: this.voice?.name ?? null,
    };
  }

  setSegments(nextSegments: string[]) {
    this.stop();
    this.segments = nextSegments.filter((s) => s.trim().length >= MIN_SEGMENT_CHARS);
    this.currentIndex = 0;
    this.emit();
  }

  play(fromIndex?: number) {
    if (!isSpeechSynthesisSupported()) return;
    if (this.segments.length === 0) return;

    if (typeof fromIndex === 'number' && Number.isFinite(fromIndex)) {
      this.currentIndex = Math.max(0, Math.min(this.segments.length - 1, Math.floor(fromIndex)));
    }
    this.refreshVoice();
    this.status = 'playing';
    this.speakCurrent();
  }

  pause() {
    if (!isSpeechSynthesisSupported()) return;
    if (this.status !== 'playing') return;
    this.playToken += 1;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    this.status = 'paused';
    this.emit();
  }

  togglePlay() {
    if (this.status === 'playing') {
      this.pause();
    } else {
      this.play();
    }
  }

  prev() {
    if (this.segments.length === 0) return;
    const target = Math.max(0, this.currentIndex - 1);
    this.currentIndex = target;
    if (this.status === 'playing') {
      this.speakCurrent();
    } else {
      this.emit();
    }
  }

  next() {
    if (this.segments.length === 0) return;
    const target = Math.min(this.segments.length - 1, this.currentIndex + 1);
    this.currentIndex = target;
    if (this.status === 'playing') {
      this.speakCurrent();
    } else {
      this.emit();
    }
  }

  setRate(nextRate: SpeechRate) {
    if (!SPEECH_RATES.includes(nextRate)) return;
    this.rate = nextRate;
    if (this.status === 'playing') {
      this.speakCurrent();
    } else {
      this.emit();
    }
  }

  cycleRate() {
    this.setRate(getNextSpeechRate(this.rate));
  }

  stop() {
    this.playToken += 1;
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.status = 'idle';
    this.currentIndex = 0;
    this.emit();
  }

  destroy() {
    this.stop();
    if (this.voicesBound && isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.removeEventListener('voiceschanged', this.handleVoicesChanged);
      } catch {
        // ignore
      }
      this.voicesBound = false;
    }
    this.listeners.clear();
  }

  private speakCurrent() {
    if (!isSpeechSynthesisSupported()) return;
    if (this.currentIndex >= this.segments.length) {
      this.stop();
      return;
    }

    const token = ++this.playToken;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }

    const text = this.segments[this.currentIndex];
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.rate = this.rate;
    utterance.lang = this.voice?.lang || 'zh-CN';
    if (this.voice) {
      utterance.voice = this.voice;
    }

    utterance.onend = () => {
      if (token !== this.playToken || this.status !== 'playing') return;
      if (this.currentIndex + 1 < this.segments.length) {
        this.currentIndex += 1;
        this.speakCurrent();
      } else {
        this.status = 'idle';
        this.currentIndex = 0;
        this.emit();
      }
    };

    utterance.onerror = (ev: SpeechSynthesisErrorEvent) => {
      if (token !== this.playToken) return;
      if (ev?.error === 'interrupted' || ev?.error === 'canceled') return;
      this.status = 'paused';
      this.emit();
    };

    this.emit();
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      this.status = 'idle';
      this.emit();
    }
  }
}
