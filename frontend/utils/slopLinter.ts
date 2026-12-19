/**
 * 客户端 0ms 反 AI Slop 技术文体检与病灶高亮引擎
 *
 * 零外部依赖、零网络延迟，基于 DevLog Anti-Slop v3 规则库实时输出：
 * - 0~100 工程含金量总分与评级
 * - 6 维定量诊断报告（AI 套话密度 / 虚构注水警报 / 硬核证据密度 / 结构呼吸感 / 格式健壮度 / 工程信噪比）
 * - 命中词精确字符偏移与行号定位（自动跳过代码块与 URL，支持前端 inline 病灶高亮）
 * - 可执行的减脂改写建议
 * - 可运行 Python/JS 代码块提取（供一键送入 /lab 沙箱运行）
 */

export type SlopTermCategory = 'buzzword' | 'cliche' | 'fabrication';
export type SlopSeverity = 'high' | 'medium' | 'low';
export type SlopDimensionStatus = 'pass' | 'warn' | 'fail';

export interface SlopLexiconRule {
  term: string;
  category: SlopTermCategory;
  limit: number;
  replacementHint: string;
}

export interface SlopOccurrence {
  term: string;
  category: SlopTermCategory;
  severity: SlopSeverity;
  start: number;
  end: number;
  line: number;
  snippet: string;
}

export interface SlopTermHit {
  term: string;
  category: SlopTermCategory;
  count: number;
  limit: number;
  exceeded: boolean;
  severity: SlopSeverity;
  replacementHint: string;
  occurrences: SlopOccurrence[];
}

export interface SlopDimension {
  id:
    | 'buzzword_density'
    | 'fabrication_alert'
    | 'evidence_density'
    | 'structure_rhythm'
    | 'truncation_integrity'
    | 'signal_to_noise';
  name: string;
  score: number;
  status: SlopDimensionStatus;
  summary: string;
  details: string[];
}

export interface SlopSuggestion {
  priority: SlopSeverity;
  category: string;
  title: string;
  action: string;
}

export interface StructureIssue {
  kind: 'wall_paragraph' | 'cliche_h2' | 'thin_section' | 'truncation';
  line: number;
  label: string;
  detail: string;
}

export interface FabricationIssue {
  kind: 'fabricated_marker' | 'hollow_parallelism' | 'missing_source';
  line: number;
  excerpt: string;
  detail: string;
}

export interface RunnableCodeBlock {
  lang: 'python' | 'javascript';
  rawLang: string;
  code: string;
  lineStart: number;
  index: number;
}

export interface SlopStats {
  totalChars: number;
  proseChars: number;
  chineseChars: number;
  paragraphCount: number;
  longParagraphCount: number;
  h2Count: number;
  clicheH2Count: number;
  formulaCount: number;
  codeBlockCount: number;
  mermaidCount: number;
  tableCount: number;
  metricTokenCount: number;
  slopHitTotal: number;
  slopPer1kChars: number;
  fabricationCount: number;
  parallelismCount: number;
  avgParagraphChars: number;
}

export interface SlopLintReport {
  isEmpty: boolean;
  score: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  verdict: string;
  stats: SlopStats;
  dimensions: SlopDimension[];
  termHits: SlopTermHit[];
  matchSpans: SlopOccurrence[];
  fabricationAlerts: FabricationIssue[];
  structureAlerts: StructureIssue[];
  suggestions: SlopSuggestion[];
}

/** DevLog Anti-Slop v3 核心套话/口头禅词表 */
export const SLOP_BUZZWORD_RULES: readonly SlopLexiconRule[] = [
  { term: '账本', category: 'buzzword', limit: 2, replacementHint: '改写为具体资源维度（显存占用 / 延迟预算 / FLOPs）' },
  { term: '闭环', category: 'buzzword', limit: 2, replacementHint: '改为具体反馈链路（如控制循环 / 校验回写 / 迭代流程）' },
  { term: '生态', category: 'buzzword', limit: 3, replacementHint: '直接点名具体工具链、框架或依赖组件' },
  { term: '赋能', category: 'buzzword', limit: 0, replacementHint: '改为具体收益动词（降低延迟 / 提升召回 / 减少显存）' },
  { term: '范式转移', category: 'buzzword', limit: 0, replacementHint: '直接说明架构/算法相对基线的具体变更点' },
  { term: '不只是', category: 'buzzword', limit: 2, replacementHint: '删除递进修辞，直接陈述两个并列技术事实' },
  { term: '本质上', category: 'buzzword', limit: 2, replacementHint: '直接给出等价数学关系或底层机制' },
  { term: '换句话说', category: 'buzzword', limit: 2, replacementHint: '删掉重复复述，保留更精确的那一句' },
  { term: '值得一提的是', category: 'buzzword', limit: 0, replacementHint: '直接切入细节，不要预告“值得注意”' },
  { term: '护城河', category: 'buzzword', limit: 0, replacementHint: '改写为具体技术壁垒（数据规模 / 核函数优化 / 硬件耦合）' },
  { term: '底层逻辑', category: 'buzzword', limit: 0, replacementHint: '直接写核心原理、数学假设或调度策略' },
  { term: '降维打击', category: 'buzzword', limit: 0, replacementHint: '用具体基准分数与加速比替代夸张修辞' },
  { term: '抓手', category: 'buzzword', limit: 0, replacementHint: '改为具体机制、接口或控制参数' },
  { term: '全链路', category: 'buzzword', limit: 2, replacementHint: '列出实际覆盖的起止阶段（如 Prefill 到 Decode）' },
];

export const SLOP_CLICHE_RULES: readonly SlopLexiconRule[] = [
  { term: '在当今 AI 时代', category: 'cliche', limit: 0, replacementHint: '直接从具体工程痛点或论文问题切入' },
  { term: '在当今人工智能时代', category: 'cliche', limit: 0, replacementHint: '删除宏观开场白，直奔技术瓶颈' },
  { term: '值得注意的是', category: 'cliche', limit: 1, replacementHint: '去掉过渡套话，直接陈述反直觉结论' },
  { term: '综上所述', category: 'cliche', limit: 0, replacementHint: '直接给出工程取舍结论或验证清单' },
  { term: '总而言之', category: 'cliche', limit: 0, replacementHint: '删除总结套话，以可执行建议收束' },
  { term: '不难发现', category: 'cliche', limit: 0, replacementHint: '直接写出观察到的数据规律' },
  { term: '由此可见', category: 'cliche', limit: 1, replacementHint: '改为明确的因果推导（“因此导致…”）' },
  { term: '毋庸置疑', category: 'cliche', limit: 0, replacementHint: '删去武断修饰，给出对照证据' },
  { term: '毫无疑问', category: 'cliche', limit: 0, replacementHint: '删去情绪化断言，用实验数据说话' },
  { term: '首先', category: 'cliche', limit: 1, replacementHint: '改用有信息量的论点小标或因果衔接' },
  { term: '其次', category: 'cliche', limit: 1, replacementHint: '避免三段式排比，直接按依赖顺序展开' },
  { term: '最后', category: 'cliche', limit: 1, replacementHint: '直接陈述最终阶段或边界条件' },
  { term: '归根结底', category: 'cliche', limit: 0, replacementHint: '直接点明根因变量' },
  { term: '展望未来', category: 'cliche', limit: 0, replacementHint: '改为具体未解瓶颈或可证伪的演进方向' },
];

export const FABRICATION_RULES: readonly SlopLexiconRule[] = [
  { term: '笔者构造', category: 'fabrication', limit: 0, replacementHint: '严禁编造算术推演，改引一手实验表或写清「原文未报告」' },
  { term: '来源待补', category: 'fabrication', limit: 0, replacementHint: '补齐真实 arXiv/GitHub/官方文档链接，或删除该无据论断' },
  { term: '示例设定，非论文实测', category: 'fabrication', limit: 0, replacementHint: '删除假数字推演，改用精炼算法伪代码说明机制' },
  { term: '示例设定,非论文实测', category: 'fabrication', limit: 0, replacementHint: '删除假数字推演，改用精炼算法伪代码说明机制' },
  { term: '非论文实测', category: 'fabrication', limit: 0, replacementHint: '明确标注原文缺失项，不要自造指标充数' },
  { term: '本文自拟示例', category: 'fabrication', limit: 0, replacementHint: '用论文真实案例或可运行 toy 伪代码替代自拟指标' },
  { term: '自拟简化样例', category: 'fabrication', limit: 0, replacementHint: '不要捏造性能数字，改用复杂度分析与算法代码' },
  { term: '假设某模型', category: 'fabrication', limit: 0, replacementHint: '指定具体真实模型与实测基准（如 Llama-3.1-8B）' },
  { term: 'curriculum://', category: 'fabrication', limit: 0, replacementHint: '清除内部伪协议链接，仅保留真实 HTTP(S) 引用' },
];

const CLICHE_H2_PATTERNS: readonly RegExp[] = [
  /^(?:一、|二、|三、|四、|五、|\d+[.、]\s*)?(?:引言|前言|导言|背景|背景介绍|研究背景|技术背景|概述)$/i,
  /^(?:一、|二、|三、|四、|五、|\d+[.、]\s*)?(?:核心原理|核心原理解析|技术原理|工作原理|核心机制解析)$/i,
  /^(?:一、|二、|三、|四、|五、|\d+[.、]\s*)?(?:应用场景|典型应用|应用前景|行业应用|落地场景)$/i,
  /^(?:一、|二、|三、|四、|五、|\d+[.、]\s*)?(?:优势与挑战|机遇与挑战|局限与挑战|优缺点分析)$/i,
  /^(?:一、|二、|三、|四、|五、|\d+[.、]\s*)?(?:总结|结语|总结与展望|未来展望|展望与总结|写在最后)$/i,
];

const REAL_CODE_LANGS = new Set([
  'python', 'py', 'py3', 'python3',
  'typescript', 'ts', 'tsx', 'javascript', 'js', 'jsx', 'mjs',
  'rust', 'rs', 'go', 'golang', 'cpp', 'c++', 'c', 'cuda', 'cu', 'triton', 'mojo',
  'bash', 'sh', 'shell', 'zsh', 'yaml', 'yml', 'json', 'toml', 'sql',
  'dockerfile', 'makefile', 'protobuf', 'proto', 'graphql', 'java', 'kotlin', 'swift',
  'pseudocode', 'pseudo', 'algorithm', 'diff', 'nginx',
]);

const PYTHON_RUNNABLE = new Set(['python', 'py', 'py3', 'python3']);
const JS_RUNNABLE = new Set(['javascript', 'js', 'jsx', 'mjs', 'cjs', 'typescript', 'ts', 'tsx']);

const TECHNICAL_SIGNAL_TERMS = [
  '复杂度', '显存', '带宽', '吞吐', '延迟', '消融', '梯度', '量化', '稀疏', '剪枝',
  '并行', '调度', '缓存', '瓶颈', '边界', '失效', '权衡', '基线', '收敛', '方差',
  'kernel', 'kv cache', 'hbm', 'sram', 'flops', 'latency', 'throughput', 'ablation',
  'trade-off', 'bottleneck', 'softmax', 'attention', 'triton', 'cuda', 'arxiv',
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLine(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(1, hi + 1);
}

/**
 * 构建与原字符串等长的「自然语言掩码副本」：
 * 把围栏代码块、行内代码与 HTTP(S) URL 替换为空格，确保字符偏移与行号 1:1 对齐，
 * 同时避免把代码变量名或 URL 中的字符误判为 AI 套话。
 */
function maskNonProsePreserveOffsets(raw: string): string {
  const chars = raw.split('');

  const blankRange = (start: number, end: number) => {
    for (let i = start; i < end && i < chars.length; i += 1) {
      if (chars[i] !== '\n' && chars[i] !== '\r') {
        chars[i] = ' ';
      }
    }
  };

  // 1) Fenced code blocks ```...```
  const fenceRe = /```[\s\S]*?```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(raw)) !== null) {
    blankRange(m.index, m.index + m[0].length);
  }

  // 2) Inline code `...`
  const inlineCodeRe = /`[^`\n]+`/g;
  while ((m = inlineCodeRe.exec(raw)) !== null) {
    blankRange(m.index, m.index + m[0].length);
  }

  // 3) HTTP(S) URLs (keep curriculum:// visible so fabrication detector catches it)
  const urlRe = /https?:\/\/[^\s)>\]]+/gi;
  while ((m = urlRe.exec(raw)) !== null) {
    blankRange(m.index, m.index + m[0].length);
  }

  return chars.join('');
}

function makeSnippet(raw: string, start: number, end: number): string {
  const left = Math.max(0, start - 18);
  const right = Math.min(raw.length, end + 22);
  const slice = raw.slice(left, right).replace(/\s+/g, ' ').trim();
  return `${left > 0 ? '…' : ''}${slice}${right < raw.length ? '…' : ''}`;
}

/** 提取 Markdown 中可直接送入 /lab 浏览器沙箱运行的 Python / JS / TS 代码块（排除 Mermaid） */
export function extractRunnableCodeBlocks(markdown: string): RunnableCodeBlock[] {
  if (!markdown) return [];
  const blocks: RunnableCodeBlock[] = [];
  const lineStarts = buildLineStarts(markdown);
  const re = /```([A-Za-z0-9_+-]+)[ \t]*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = re.exec(markdown)) !== null) {
    const rawLang = (match[1] || '').trim().toLowerCase();
    const code = (match[2] || '').replace(/\r\n/g, '\n').trim();
    if (!code) continue;
    let lang: 'python' | 'javascript' | null = null;
    if (PYTHON_RUNNABLE.has(rawLang)) {
      lang = 'python';
    } else if (JS_RUNNABLE.has(rawLang)) {
      lang = 'javascript';
    }
    if (!lang) continue;

    const nonEmptyLines = code.split('\n').filter((l) => l.trim().length > 0);
    if (nonEmptyLines.length < 2 && code.length < 24) continue;

    blocks.push({
      lang,
      rawLang,
      code,
      lineStart: offsetToLine(lineStarts, match.index),
      index: idx,
    });
    idx += 1;
  }

  return blocks;
}

function detectHollowParallelism(maskedProse: string, raw: string, lineStarts: number[]): FabricationIssue[] {
  const issues: FabricationIssue[] = [];
  const seenLines = new Set<number>();

  // Pattern A: Classic AI "不仅是...更是..." / "既是...也是..." / "不仅...而且...更..." stacked rhetoric
  const pairRe = /(?:不仅(?:仅)?是?[^。！？\n]{2,26}(?:更是|而且是?|还能够)[^。！？\n]{2,28}|既是[^。！？\n]{2,20}也是[^。！？\n]{2,20})/g;
  const pairMatches: Array<{ start: number; text: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = pairRe.exec(maskedProse)) !== null) {
    pairMatches.push({ start: m.index, text: m[0].trim() });
  }
  if (pairMatches.length >= 2) {
    for (const pm of pairMatches.slice(0, 4)) {
      const line = offsetToLine(lineStarts, pm.start);
      if (seenLines.has(line)) continue;
      seenLines.add(line);
      issues.push({
        kind: 'hollow_parallelism',
        line,
        excerpt: pm.text.slice(0, 56),
        detail: `检测到高频递进排比句式（全文共 ${pairMatches.length} 处），建议压缩为直接因果陈述`,
      });
    }
  }

  // Pattern B: Repeated empty hype verb clauses (3+ in a single paragraph/line)
  const hypeTriadRe = /(?:(?:极大|显著|大幅|有效|全面|深度)(?:地)?(?:提升|增强|推动|促进|加速|优化|重塑)[^，。；！？\n]{2,18}[，、；]?){3,}/g;
  while ((m = hypeTriadRe.exec(maskedProse)) !== null) {
    const line = offsetToLine(lineStarts, m.index);
    if (seenLines.has(line)) continue;
    seenLines.add(line);
    issues.push({
      kind: 'hollow_parallelism',
      line,
      excerpt: raw.slice(m.index, Math.min(raw.length, m.index + 60)).replace(/\s+/g, ' ').trim(),
      detail: '检测到三连空洞动词排比（缺少具体指标与量化幅度），建议替换为实测百分比或复杂度边界',
    });
  }

  return issues;
}

function countFormulas(rawNoCode: string): number {
  let count = 0;
  // Block formulas $$...$$
  const blockMatches = rawNoCode.match(/\$\$[\s\S]+?\$\$/g);
  if (blockMatches) {
    count += blockMatches.length;
  }
  const withoutBlock = rawNoCode.replace(/\$\$[\s\S]+?\$\$/g, ' ');
  // Inline formulas $...$ (exclude plain currency like $100 or $5.99)
  const inlineRe = /(?<!\\)\$(?!\s|\d+(?:[.,]\d+)?\s*(?:[$万亿kKmMbB]|\b))([^$\n]{2,120}?)(?<!\\|\s)\$/g;
  const inlineMatches = withoutBlock.match(inlineRe);
  if (inlineMatches) {
    // Keep only formulas containing math symbols, subscripts, backslash, or variable operators
    for (const fm of inlineMatches) {
      if (/[\\_^=<>+\-*/∑∫∈ℝα-ωΑ-Ω()]/.test(fm) || /[A-Za-z]_[A-Za-z0-9]/.test(fm)) {
        count += 1;
      }
    }
  }
  return count;
}

function countMarkdownTables(rawNoCode: string): number {
  const lines = rawNoCode.split(/\r?\n/);
  let count = 0;
  let i = 0;
  while (i < lines.length - 1) {
    const header = lines[i].trim();
    const sep = lines[i + 1].trim();
    if (
      header.includes('|') &&
      /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(sep)
    ) {
      count += 1;
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        i += 1;
      }
    } else {
      i += 1;
    }
  }
  return count;
}

function countMetricTokens(maskedProse: string): number {
  const patterns = [
    /\bO\([^)\n]{1,24}\)/g, // Big-O complexity
    /\b\d+(?:\.\d+)?\s*(?:%|ms|us|μs|ns|s|GB|MB|KB|TB|TFLOPS|GFLOPS|tok\/s|tokens\/s|Hz|MHz|GHz|dB|x|×)\b/gi,
    /\d+(?:\.\d+)?\s*(?:倍|毫秒|微秒|秒|亿|万|层|维)/g,
    /\barXiv:\s*\d{4}\.\d{4,5}/gi,
    /\b\d+(?:\.\d+)?[BMK]\b/g, // 7B / 671B / 128K
  ];
  const matched = new Set<string>();
  let total = 0;
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(maskedProse)) !== null) {
      total += 1;
      matched.add(`${m.index}:${m[0]}`);
    }
  }
  return Math.max(total, matched.size);
}

/**
 * 纯前端 0ms 执行完整反 AI Slop 体检
 */
export function lintTechDraft(markdown: string): SlopLintReport {
  const raw = (markdown || '').replace(/\r\n/g, '\n');
  const trimmed = raw.trim();

  if (!trimmed) {
    return {
      isEmpty: true,
      score: 0,
      grade: 'D',
      verdict: '等待输入技术稿件或载入站内文章样本',
      stats: {
        totalChars: 0,
        proseChars: 0,
        chineseChars: 0,
        paragraphCount: 0,
        longParagraphCount: 0,
        h2Count: 0,
        clicheH2Count: 0,
        formulaCount: 0,
        codeBlockCount: 0,
        mermaidCount: 0,
        tableCount: 0,
        metricTokenCount: 0,
        slopHitTotal: 0,
        slopPer1kChars: 0,
        fabricationCount: 0,
        parallelismCount: 0,
        avgParagraphChars: 0,
      },
      dimensions: [
        { id: 'buzzword_density', name: 'AI 套话/口头禅密度', score: 0, status: 'warn', summary: '待检测', details: [] },
        { id: 'fabrication_alert', name: '虚构注水警报', score: 0, status: 'warn', summary: '待检测', details: [] },
        { id: 'evidence_density', name: '硬核证据密度', score: 0, status: 'warn', summary: '待检测', details: [] },
        { id: 'structure_rhythm', name: '结构与段落呼吸感', score: 0, status: 'warn', summary: '待检测', details: [] },
        { id: 'truncation_integrity', name: '完整性与格式健壮度', score: 0, status: 'warn', summary: '待检测', details: [] },
        { id: 'signal_to_noise', name: '工程信噪比', score: 0, status: 'warn', summary: '待检测', details: [] },
      ],
      termHits: [],
      matchSpans: [],
      fabricationAlerts: [],
      structureAlerts: [],
      suggestions: [],
    };
  }

  const lineStarts = buildLineStarts(raw);
  const maskedProse = maskNonProsePreserveOffsets(raw);
  const proseClean = maskedProse.replace(/\s+/g, ' ').trim();
  const proseChars = proseClean.replace(/\s/g, '').length;
  const chineseChars = (proseClean.match(/[\u4e00-\u9fff]/g) || []).length;

  // --- Code & Mermaid block counts ---
  let codeBlockCount = 0;
  let mermaidCount = 0;
  const fenceRe = /```([A-Za-z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  let fm: RegExpExecArray | null;
  while ((fm = fenceRe.exec(raw)) !== null) {
    const lang = (fm[1] || '').trim().toLowerCase();
    const body = (fm[2] || '').trim();
    if (lang === 'mermaid') {
      if (body.length > 0) mermaidCount += 1;
    } else if (REAL_CODE_LANGS.has(lang) && (body.split('\n').length >= 2 || body.length >= 25)) {
      codeBlockCount += 1;
    }
  }

  const rawNoCode = raw.replace(/```[\s\S]*?```/g, '');
  const formulaCount = countFormulas(rawNoCode);
  const tableCount = countMarkdownTables(rawNoCode);
  const metricTokenCount = countMetricTokens(maskedProse);

  // --- Dimension 1 & 2: Lexicon scan (Buzzwords, Clichés, Fabrication markers) ---
  const allRules: readonly SlopLexiconRule[] = [
    ...FABRICATION_RULES,
    ...SLOP_BUZZWORD_RULES,
    ...SLOP_CLICHE_RULES,
  ];

  const termHits: SlopTermHit[] = [];
  const rawSpans: SlopOccurrence[] = [];
  const fabricationAlerts: FabricationIssue[] = [];

  for (const rule of allRules) {
    const occurrences: SlopOccurrence[] = [];
    // curriculum:// may appear in URLs so scan raw for curriculum://, otherwise scan maskedProse
    const haystack = rule.term === 'curriculum://' ? raw : maskedProse;
    let fromIdx = 0;
    while (fromIdx < haystack.length) {
      const idx = haystack.indexOf(rule.term, fromIdx);
      if (idx === -1) break;
      const end = idx + rule.term.length;
      const line = offsetToLine(lineStarts, idx);
      const severity: SlopSeverity =
        rule.category === 'fabrication'
          ? 'high'
          : rule.limit === 0
            ? 'high'
            : 'medium';
      occurrences.push({
        term: rule.term,
        category: rule.category,
        severity,
        start: idx,
        end,
        line,
        snippet: makeSnippet(raw, idx, end),
      });
      fromIdx = end;
    }

    if (occurrences.length > 0) {
      const exceeded = occurrences.length > rule.limit;
      const severity: SlopSeverity =
        rule.category === 'fabrication'
          ? 'high'
          : exceeded
            ? 'high'
            : occurrences.length === rule.limit && rule.limit > 0
              ? 'medium'
              : 'low';
      termHits.push({
        term: rule.term,
        category: rule.category,
        count: occurrences.length,
        limit: rule.limit,
        exceeded,
        severity,
        replacementHint: rule.replacementHint,
        occurrences,
      });
      for (const occ of occurrences) {
        rawSpans.push({ ...occ, severity });
      }
      if (rule.category === 'fabrication') {
        for (const occ of occurrences.slice(0, 3)) {
          fabricationAlerts.push({
            kind: rule.term === '来源待补' || rule.term === 'curriculum://' ? 'missing_source' : 'fabricated_marker',
            line: occ.line,
            excerpt: occ.snippet,
            detail: `命中虚构/占位禁词「${rule.term}」：${rule.replacementHint}`,
          });
        }
      }
    }
  }

  // Sort term hits: fabrication first, then exceeded, then count desc
  termHits.sort((a, b) => {
    const catRank = (c: SlopTermCategory) => (c === 'fabrication' ? 0 : c === 'buzzword' ? 1 : 2);
    if (a.exceeded !== b.exceeded) return a.exceeded ? -1 : 1;
    if (catRank(a.category) !== catRank(b.category)) return catRank(a.category) - catRank(b.category);
    return b.count - a.count;
  });

  // Deduplicate overlapping spans (prefer longer / higher severity)
  rawSpans.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const matchSpans: SlopOccurrence[] = [];
  let lastEnd = -1;
  for (const sp of rawSpans) {
    if (sp.start >= lastEnd) {
      matchSpans.push(sp);
      lastEnd = sp.end;
    }
  }

  // Hollow parallelism detection
  const parallelismAlerts = detectHollowParallelism(maskedProse, raw, lineStarts);
  fabricationAlerts.push(...parallelismAlerts);

  const buzzAndClicheHits = termHits.filter((h) => h.category !== 'fabrication');
  const slopHitTotal = buzzAndClicheHits.reduce((acc, h) => acc + h.count, 0);
  const exceededTerms = buzzAndClicheHits.filter((h) => h.exceeded);
  const slopPer1kChars = proseChars > 0 ? Number(((slopHitTotal / Math.max(proseChars, 120)) * 1000).toFixed(2)) : 0;

  // Score Dimension 1: Buzzword Density (0..100)
  const excessUnits = exceededTerms.reduce((acc, h) => acc + (h.count - h.limit), 0);
  const dim1Score = clamp(
    Math.round(100 - excessUnits * 11 - Math.max(0, slopPer1kChars - 2) * 5.5 - Math.min(20, slopHitTotal * 1.2)),
    0,
    100,
  );
  const dim1Status: SlopDimensionStatus = dim1Score >= 80 ? 'pass' : dim1Score >= 55 ? 'warn' : 'fail';

  // Score Dimension 2: Fabrication & Hollow Parallelism Alert (0..100)
  const fabMarkerCount = termHits
    .filter((h) => h.category === 'fabrication')
    .reduce((acc, h) => acc + h.count, 0);
  const parallelismCount = parallelismAlerts.length;
  const dim2Score = clamp(100 - fabMarkerCount * 32 - parallelismCount * 15, 0, 100);
  const dim2Status: SlopDimensionStatus = dim2Score >= 85 ? 'pass' : dim2Score >= 60 ? 'warn' : 'fail';

  // Score Dimension 3: Hardcore Evidence Density (0..100)
  const metricDensity = proseChars > 0 ? (metricTokenCount / Math.max(proseChars, 300)) * 1000 : 0;
  const formulaPts = Math.min(26, formulaCount * 13);
  const codePts = Math.min(28, codeBlockCount * 16);
  const tablePts = Math.min(22, tableCount * 14);
  const metricPts = Math.min(24, Math.round(metricDensity * 3.2));
  const mermaidBonus = Math.min(8, mermaidCount * 4);
  const dim3Score = clamp(formulaPts + codePts + tablePts + metricPts + mermaidBonus, 0, 100);
  const dim3Status: SlopDimensionStatus = dim3Score >= 70 ? 'pass' : dim3Score >= 42 ? 'warn' : 'fail';

  // --- Dimension 4: Structure Homogeneity & Paragraph Rhythm ---
  const structureAlerts: StructureIssue[] = [];
  const lines = raw.split('\n');
  let h2Count = 0;
  let clicheH2Count = 0;
  let inCodeFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i].trim();
    if (ln.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (/^##\s+/.test(ln)) {
      h2Count += 1;
      const headingText = ln.replace(/^##\s+/, '').trim();
      if (CLICHE_H2_PATTERNS.some((p) => p.test(headingText))) {
        clicheH2Count += 1;
        structureAlerts.push({
          kind: 'cliche_h2',
          line: i + 1,
          label: `八股 H2 标题「${headingText}」`,
          detail: '建议改为携带具体技术结论或机制名称的标题（如“块稀疏路由如何削减 68% HBM 访存”）',
        });
      }
    }
  }

  // Paragraph wall-of-text detection (on non-code blocks)
  const paragraphs: Array<{ text: string; line: number; len: number }> = [];
  let curLines: string[] = [];
  let curStartLine = 1;
  inCodeFence = false;

  const flushParagraph = () => {
    if (curLines.length === 0) return;
    const joined = curLines.join(' ').trim();
    const first = curLines[0].trim();
    // Skip headings, tables, blockquotes, list-only blocks, images, display math
    const isStructural =
      /^#{1,6}\s/.test(first) ||
      first.startsWith('|') ||
      first.startsWith('$$') ||
      /^!\[/.test(first) ||
      curLines.every((l) => /^([-*+]|\d+\.)\s+/.test(l.trim()) || l.trim().startsWith('>'));
    if (!isStructural && joined.length >= 20) {
      paragraphs.push({ text: joined, line: curStartLine, len: joined.replace(/\s+/g, '').length });
    }
    curLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const trimmedLn = lines[i].trim();
    if (trimmedLn.startsWith('```')) {
      flushParagraph();
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (!trimmedLn) {
      flushParagraph();
    } else {
      if (curLines.length === 0) curStartLine = i + 1;
      curLines.push(trimmedLn);
    }
  }
  flushParagraph();

  const longParagraphs = paragraphs.filter((p) => p.len > 280);
  const hugeParagraphs = paragraphs.filter((p) => p.len > 420);
  for (const lp of longParagraphs.slice(0, 5)) {
    structureAlerts.push({
      kind: 'wall_paragraph',
      line: lp.line,
      label: `超长墙式段落（${lp.len} 字）`,
      detail: `第 ${lp.line} 行起段落超过 280 字，建议拆分为 2~3 个因果短段或提炼为对比表/要点列表`,
    });
  }

  const avgParagraphChars =
    paragraphs.length > 0
      ? Math.round(paragraphs.reduce((acc, p) => acc + p.len, 0) / paragraphs.length)
      : 0;

  let dim4Score = 100;
  dim4Score -= clicheH2Count * 16;
  dim4Score -= longParagraphs.length * 10;
  dim4Score -= hugeParagraphs.length * 12;
  if (proseChars >= 800 && h2Count === 0) {
    dim4Score -= 22;
    structureAlerts.push({
      kind: 'thin_section',
      line: 1,
      label: '缺少 H2 章节结构',
      detail: '正文超过 800 字但未划分 `##` 章节，读者扫读成本高',
    });
  }
  if (avgParagraphChars > 240) {
    dim4Score -= 12;
  }
  dim4Score = clamp(dim4Score, 0, 100);
  const dim4Status: SlopDimensionStatus = dim4Score >= 78 ? 'pass' : dim4Score >= 52 ? 'warn' : 'fail';

  // --- Dimension 5: Truncation & Format Integrity ---
  const integrityIssues: string[] = [];
  let fenceParity = false;
  for (const ln of lines) {
    if (ln.trim().startsWith('```')) fenceParity = !fenceParity;
  }
  if (fenceParity) {
    integrityIssues.push('存在未闭合的 ``` 代码围栏，疑似生成截断');
    structureAlerts.push({
      kind: 'truncation',
      line: lines.length,
      label: '未闭合代码块',
      detail: '检测到底部存在未成对闭合的 ``` 代码围栏',
    });
  }
  const doubleDollarCount = (rawNoCode.match(/\$\$/g) || []).length;
  if (doubleDollarCount % 2 !== 0) {
    integrityIssues.push('存在未闭合的 $$ 块级公式');
    structureAlerts.push({
      kind: 'truncation',
      line: lines.length,
      label: '未闭合块级公式',
      detail: '检测到奇数个 $$ 标记，渲染 KaTeX 时会断裂',
    });
  }
  if (/\[[^\]]+\]\([^)\s]*$/m.test(rawNoCode)) {
    integrityIssues.push('检测到未闭合的 Markdown 链接 `[text](url`');
  }
  if (proseChars < 180) {
    integrityIssues.push(`有效正文偏短（仅 ${proseChars} 字），建议补充机制推导或实验上下文`);
  } else if (proseChars > 7500) {
    integrityIssues.push(`正文长达 ${proseChars} 字（> 7500 字红线），存在重复注水风险，建议删减铺垫`);
  }

  const dim5Score = clamp(
    100 -
      (fenceParity ? 35 : 0) -
      (doubleDollarCount % 2 !== 0 ? 25 : 0) -
      (/\[[^\]]+\]\([^)\s]*$/m.test(rawNoCode) ? 20 : 0) -
      (proseChars < 180 ? 20 : 0) -
      (proseChars > 7500 ? 15 : 0),
    0,
    100,
  );
  const dim5Status: SlopDimensionStatus = dim5Score >= 85 ? 'pass' : dim5Score >= 60 ? 'warn' : 'fail';

  // --- Dimension 6: Engineering Signal-to-Noise Ratio ---
  const lowerProse = maskedProse.toLowerCase();
  let techSignalHits = 0;
  for (const kw of TECHNICAL_SIGNAL_TERMS) {
    if (lowerProse.includes(kw)) {
      techSignalHits += 1;
    }
  }
  const signalPts = Math.min(55, techSignalHits * 6 + Math.min(25, codeBlockCount * 8 + formulaCount * 6 + tableCount * 7));
  const noisePenalty = Math.min(55, slopPer1kChars * 6 + fabMarkerCount * 18 + parallelismCount * 10);
  const dim6Score = clamp(Math.round(45 + signalPts - noisePenalty), 0, 100);
  const dim6Status: SlopDimensionStatus = dim6Score >= 75 ? 'pass' : dim6Score >= 50 ? 'warn' : 'fail';

  // --- Weighted Overall Score (0..100) ---
  const weighted =
    dim1Score * 0.24 +
    dim2Score * 0.18 +
    dim3Score * 0.24 +
    dim4Score * 0.14 +
    dim5Score * 0.08 +
    dim6Score * 0.12;
  const score = clamp(Math.round(weighted), 0, 100);

  let grade: SlopLintReport['grade'] = 'D';
  let verdict = '重度 AI Slop 告警：套话密集或缺乏硬核证据，建议立即启用「去 AI 腔脱水」重构';
  if (score >= 88) {
    grade = 'S';
    verdict = '硬核工程范本：零注水、证据扎实、结构克制，达到高分发布水准';
  } else if (score >= 76) {
    grade = 'A';
    verdict = '工程密度良好：核心机制清晰，微调少量措辞或补齐量化对照即可上顶配';
  } else if (score >= 62) {
    grade = 'B';
    verdict = '轻度注水需减脂：存在可观的套话、长段落或硬核证据缺口，建议定点打磨';
  } else if (score >= 45) {
    grade = 'C';
    verdict = '明显 AI 腔告警：模板句式与空洞修辞偏多，需删除水词并补齐一手数据/代码';
  }

  // --- Build 6 Dimensions ---
  const dimensions: SlopDimension[] = [
    {
      id: 'buzzword_density',
      name: 'AI 套话/口头禅密度',
      score: dim1Score,
      status: dim1Status,
      summary:
        slopHitTotal === 0
          ? '未命中高频 AI 套话，文风干净克制'
          : `命中 ${slopHitTotal} 处套话（${slopPer1kChars}/千字，${exceededTerms.length} 词超熔断上限）`,
      details: exceededTerms.slice(0, 4).map((h) => `「${h.term}」${h.count} 次（上限 <= ${h.limit}）`),
    },
    {
      id: 'fabrication_alert',
      name: '虚构注水警报',
      score: dim2Score,
      status: dim2Status,
      summary:
        fabricationAlerts.length === 0
          ? '未检出虚构算术标记或空洞排比'
          : `触发 ${fabricationAlerts.length} 条警报（虚构词 ${fabMarkerCount} / 排比 ${parallelismCount}）`,
      details: fabricationAlerts.slice(0, 3).map((a) => `L${a.line}: ${a.detail}`),
    },
    {
      id: 'evidence_density',
      name: '硬核证据密度',
      score: dim3Score,
      status: dim3Status,
      summary: `${formulaCount} 公式 · ${codeBlockCount} 代码块 · ${tableCount} 表格 · ${metricTokenCount} 量化指标`,
      details: [
        formulaCount === 0 ? '缺少数学公式或复杂度表达式' : `含 ${formulaCount} 处 LaTeX 公式`,
        codeBlockCount === 0 ? '缺少非 Mermaid 可运行代码块/伪代码' : `含 ${codeBlockCount} 段工程代码块`,
        tableCount === 0 ? '缺少横向对比表格' : `含 ${tableCount} 张 Markdown 对比表`,
      ],
    },
    {
      id: 'structure_rhythm',
      name: '结构与段落呼吸感',
      score: dim4Score,
      status: dim4Status,
      summary: `${h2Count} 个 H2 · 均段 ${avgParagraphChars} 字 · ${longParagraphs.length} 超长段 · ${clicheH2Count} 八股标题`,
      details: structureAlerts
        .filter((s) => s.kind === 'wall_paragraph' || s.kind === 'cliche_h2' || s.kind === 'thin_section')
        .slice(0, 3)
        .map((s) => `L${s.line}: ${s.label}`),
    },
    {
      id: 'truncation_integrity',
      name: '完整性与格式健壮度',
      score: dim5Score,
      status: dim5Status,
      summary: integrityIssues.length === 0 ? '代码块/公式/链接闭合完整，篇幅健康' : `发现 ${integrityIssues.length} 项结构风险`,
      details: integrityIssues,
    },
    {
      id: 'signal_to_noise',
      name: '工程信噪比',
      score: dim6Score,
      status: dim6Status,
      summary: `命中 ${techSignalHits} 类硬核工程词，信噪比 ${dim6Score}/100`,
      details: [
        `有效正文 ${proseChars} 字（中文 ${chineseChars} 字）`,
        mermaidCount > 0 ? `含 ${mermaidCount} 张 Mermaid 架构图` : '暂无 Mermaid 架构图，可用「蓝图透镜」一键提炼',
      ],
    },
  ];

  // --- Actionable De-Slop Suggestions ---
  const suggestions: SlopSuggestion[] = [];

  if (fabMarkerCount > 0) {
    const fabNames = termHits
      .filter((h) => h.category === 'fabrication')
      .map((h) => `「${h.term}」`)
      .join('、');
    suggestions.push({
      priority: 'high',
      category: '事实红线',
      title: `立即清除虚构/占位标记 ${fabNames}`,
      action: '删除自造推演算术或未落地的「来源待补」，改为引用一手实验表，或在原文缺失处直接写明「论文未报告该项」并用算法伪代码替代。',
    });
  }

  if (exceededTerms.length > 0) {
    const topExceeded = exceededTerms
      .slice(0, 4)
      .map((h) => `「${h.term}」(${h.count}次)`)
      .join('、');
    suggestions.push({
      priority: 'high',
      category: '去 AI 腔',
      title: `切除超熔断阈值的高频套话：${topExceeded}`,
      action: exceededTerms[0].replacementHint + '；可直接点击右侧「去 AI 腔脱水改写」一键生成精修版本。',
    });
  }

  if (parallelismCount > 0) {
    suggestions.push({
      priority: 'medium',
      category: '句式减脂',
      title: `收敛 ${parallelismCount} 处空洞递进排比句`,
      action: '删掉“不仅是…更是…”或“极大提升/显著促进”等无量化副词排比，直接写出具体提升百分比、内存降幅或约束条件。',
    });
  }

  if (codeBlockCount === 0 && formulaCount === 0) {
    suggestions.push({
      priority: 'high',
      category: '证据补强',
      title: '缺少硬核实现证据（0 公式、0 非 Mermaid 代码块）',
      action: '补充至少 1 个核心目标函数/复杂度公式（$$...$$）及 1 段可验证的 Python/伪代码实现（可直接切到右侧「蓝图透镜」生成并送入 /lab 验证）。',
    });
  } else if (tableCount === 0) {
    suggestions.push({
      priority: 'medium',
      category: '对照增强',
      title: '缺少横向对比表格（0 张 GFM 表格）',
      action: '将分散在段落里的性能指标、显存占用与基线对比整理为 1 张 Markdown 表格，可大幅提升扫读效率。',
    });
  }

  if (longParagraphs.length > 0) {
    const firstLong = longParagraphs[0];
    suggestions.push({
      priority: hugeParagraphs.length > 0 ? 'high' : 'medium',
      category: '段落呼吸感',
      title: `拆分 ${longParagraphs.length} 个超长墙式段落（最长第 ${firstLong.line} 行 ${firstLong.len} 字）`,
      action: '将超过 280 字的大段按「问题 → 机制 → 代价/数据」拆成 2~3 个短段，或在段间插入代码/表格锚点。',
    });
  }

  if (clicheH2Count > 0) {
    const h2Sample = structureAlerts
      .filter((s) => s.kind === 'cliche_h2')
      .slice(0, 3)
      .map((s) => s.label.replace(/^八股 H2 标题/, ''))
      .join('、');
    suggestions.push({
      priority: 'medium',
      category: '反八股结构',
      title: `替换模板化 H2 标题 ${h2Sample}`,
      action: '用「结论型/机制型」标题替代“背景介绍/未来展望”等八股小标，让目录本身就能传递技术增量。',
    });
  }

  if (integrityIssues.length > 0) {
    suggestions.push({
      priority: 'high',
      category: '格式健壮',
      title: '修复格式截断或篇幅越界',
      action: integrityIssues.join('；'),
    });
  }

  if (suggestions.length === 0) {
    suggestions.push({
      priority: 'low',
      category: '进阶打磨',
      title: '基础体检全部通过，可用 Reviewer #2 透镜做极限压测',
      action: '切换到右侧「Reviewer #2 致命追问」透镜，主动暴露实验消融漏洞与长尾失效边界。',
    });
  }

  return {
    isEmpty: false,
    score,
    grade,
    verdict,
    stats: {
      totalChars: raw.length,
      proseChars,
      chineseChars,
      paragraphCount: paragraphs.length,
      longParagraphCount: longParagraphs.length,
      h2Count,
      clicheH2Count,
      formulaCount,
      codeBlockCount,
      mermaidCount,
      tableCount,
      metricTokenCount,
      slopHitTotal,
      slopPer1kChars,
      fabricationCount: fabMarkerCount,
      parallelismCount,
      avgParagraphChars,
    },
    dimensions,
    termHits,
    matchSpans,
    fabricationAlerts,
    structureAlerts,
    suggestions,
  };
}

// ============================================================================
// Wave 12: Paragraph Information Density Heatmap, LCS Line Diff & OpenReview Export
// ============================================================================

export type DensityLevel = 'high' | 'medium' | 'low';

export interface ParagraphDensitySegment {
  index: number;
  heading: string;
  lineStart: number;
  lineEnd: number;
  charStart: number;
  charEnd: number;
  charCount: number;
  preview: string;
  densityScore: number;
  level: DensityLevel;
  hasFormula: boolean;
  hasCode: boolean;
  hasTable: boolean;
  metricCount: number;
  techTermCount: number;
  slopCount: number;
  fabricationCount: number;
  isWallParagraph: boolean;
  reasons: string[];
}

export type DiffLineType = 'equal' | 'remove' | 'add';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
}

export interface LineDiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

export interface DeslopComparisonReport {
  originalChars: number;
  revisedChars: number;
  charDelta: number;
  compressionPercent: number;
  originalScore: number;
  revisedScore: number;
  scoreDelta: number;
  originalGrade: SlopLintReport['grade'];
  revisedGrade: SlopLintReport['grade'];
  originalSlopCount: number;
  revisedSlopCount: number;
  slopEliminated: number;
  originalFabricationCount: number;
  revisedFabricationCount: number;
  fabricationEliminated: number;
  diff: LineDiffResult;
}

export interface OpenReviewRatings {
  overall: number; // 1..10
  decision: 'Strong Accept' | 'Accept' | 'Borderline' | 'Weak Reject' | 'Reject';
  soundness: number; // 1..4
  presentation: number; // 1..4
  contribution: number; // 1..4
  confidence: number; // 1..5
}

export interface OpenReviewExportInput {
  title: string;
  draft: string;
  lintReport: SlopLintReport;
  densitySegments: ParagraphDensitySegment[];
  lens: 'mechanism' | 'reviewer2' | 'deslop' | 'blueprint';
  aiOutput?: string;
  deslopComparison?: DeslopComparisonReport | null;
  generatedAt?: Date;
}

function countRuleMatches(haystack: string, rules: readonly SlopLexiconRule[], rawForPseudoProtocol?: string): number {
  let total = 0;
  for (const rule of rules) {
    const src = rule.term === 'curriculum://' && rawForPseudoProtocol !== undefined ? rawForPseudoProtocol : haystack;
    let from = 0;
    while (from < src.length) {
      const idx = src.indexOf(rule.term, from);
      if (idx === -1) break;
      total += 1;
      from = idx + rule.term.length;
    }
  }
  return total;
}

/**
 * 段落级「工程信息密度热力导航谱」分析器（0ms 纯前端）
 *
 * 按自然段/代码块/公式块/表格切分文稿并逐段计算信噪比：
 * - high   (🟢): 含公式/代码/表格或密集量化指标的高密度硬核段
 * - medium (🟡): 常规技术论述段
 * - low    (🔴): 水词注水、虚构占位或超长墙式重灾段
 */
export function analyzeParagraphDensity(markdown: string): ParagraphDensitySegment[] {
  const raw = (markdown || '').replace(/\r\n/g, '\n');
  if (!raw.trim()) return [];

  const lines = raw.split('\n');
  const lineStarts = buildLineStarts(raw);

  interface RawBlock {
    heading: string;
    startLineIdx: number;
    endLineIdx: number;
    isCodeFence: boolean;
    isDisplayMath: boolean;
  }

  const rawBlocks: RawBlock[] = [];
  let currentHeading = '';
  let blockStart = -1;
  let inFence = false;
  let fenceStart = -1;
  let inMath = false;
  let mathStart = -1;

  const flushProseBlock = (endIdx: number) => {
    if (blockStart !== -1 && endIdx >= blockStart) {
      rawBlocks.push({
        heading: currentHeading,
        startLineIdx: blockStart,
        endLineIdx: endIdx,
        isCodeFence: false,
        isDisplayMath: false,
      });
    }
    blockStart = -1;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();

    if (inFence) {
      if (trimmed.startsWith('```')) {
        rawBlocks.push({
          heading: currentHeading,
          startLineIdx: fenceStart,
          endLineIdx: i,
          isCodeFence: true,
          isDisplayMath: false,
        });
        inFence = false;
        fenceStart = -1;
      }
      continue;
    }

    if (inMath) {
      if (trimmed.endsWith('$$')) {
        rawBlocks.push({
          heading: currentHeading,
          startLineIdx: mathStart,
          endLineIdx: i,
          isCodeFence: false,
          isDisplayMath: true,
        });
        inMath = false;
        mathStart = -1;
      }
      continue;
    }

    if (trimmed.startsWith('```')) {
      flushProseBlock(i - 1);
      inFence = true;
      fenceStart = i;
      continue;
    }

    if (trimmed.startsWith('$$')) {
      flushProseBlock(i - 1);
      // Single-line display formula: $$...$$
      if (trimmed.length > 2 && trimmed.endsWith('$$')) {
        rawBlocks.push({
          heading: currentHeading,
          startLineIdx: i,
          endLineIdx: i,
          isCodeFence: false,
          isDisplayMath: true,
        });
      } else {
        inMath = true;
        mathStart = i;
      }
      continue;
    }

    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushProseBlock(i - 1);
      currentHeading = headingMatch[1].trim();
      continue;
    }

    if (!trimmed) {
      flushProseBlock(i - 1);
      continue;
    }

    if (blockStart === -1) {
      blockStart = i;
    }
  }

  if (inFence && fenceStart !== -1) {
    rawBlocks.push({
      heading: currentHeading,
      startLineIdx: fenceStart,
      endLineIdx: lines.length - 1,
      isCodeFence: true,
      isDisplayMath: false,
    });
  } else if (inMath && mathStart !== -1) {
    rawBlocks.push({
      heading: currentHeading,
      startLineIdx: mathStart,
      endLineIdx: lines.length - 1,
      isCodeFence: false,
      isDisplayMath: true,
    });
  } else {
    flushProseBlock(lines.length - 1);
  }

  const segments: ParagraphDensitySegment[] = [];

  for (const blk of rawBlocks) {
    const charStart = lineStarts[blk.startLineIdx] ?? 0;
    const endLineStart = lineStarts[blk.endLineIdx] ?? charStart;
    const charEnd = endLineStart + (lines[blk.endLineIdx]?.length ?? 0);
    const segRaw = raw.slice(charStart, charEnd);
    const compact = segRaw.replace(/\s+/g, '');
    if (!compact) continue;

    const segMasked = maskNonProsePreserveOffsets(segRaw);
    const segRawNoCode = segRaw.replace(/```[\s\S]*?```/g, '');

    let hasCode = false;
    if (blk.isCodeFence) {
      const firstFenceLine = (lines[blk.startLineIdx] || '').trim();
      const lang = firstFenceLine.slice(3).trim().toLowerCase();
      hasCode = lang === 'mermaid' || REAL_CODE_LANGS.has(lang) || compact.length >= 20;
    }

    const hasFormula = blk.isDisplayMath || countFormulas(segRawNoCode) > 0;
    const hasTable = !blk.isCodeFence && countMarkdownTables(segRawNoCode) > 0;
    const metricCount = blk.isCodeFence ? 0 : countMetricTokens(segMasked);

    const lowerSeg = segMasked.toLowerCase();
    let techTermCount = 0;
    for (const kw of TECHNICAL_SIGNAL_TERMS) {
      if (lowerSeg.includes(kw)) {
        techTermCount += 1;
      }
    }

    const slopCount = blk.isCodeFence
      ? 0
      : countRuleMatches(segMasked, SLOP_BUZZWORD_RULES) + countRuleMatches(segMasked, SLOP_CLICHE_RULES);
    const fabricationCount = blk.isCodeFence ? 0 : countRuleMatches(segMasked, FABRICATION_RULES, segRaw);
    const isWallParagraph = !blk.isCodeFence && !blk.isDisplayMath && !hasTable && compact.length > 280;

    let rawScore = 52;
    if (hasCode) rawScore += 28;
    if (hasFormula) rawScore += 24;
    if (hasTable) rawScore += 22;
    rawScore += Math.min(24, metricCount * 9);
    rawScore += Math.min(18, techTermCount * 6);

    rawScore -= fabricationCount * 36;
    rawScore -= slopCount * 13;
    if (isWallParagraph) rawScore -= 28;
    if (!blk.isCodeFence && !hasTable && !blk.isDisplayMath && compact.length > 420) {
      rawScore -= 12;
    }

    const densityScore = clamp(Math.round(rawScore), 0, 100);

    let level: DensityLevel = 'medium';
    if (fabricationCount > 0 || isWallParagraph || slopCount >= 3 || densityScore < 45) {
      level = 'low';
    } else if (
      densityScore >= 72 &&
      (hasCode || hasFormula || hasTable || metricCount >= 2 || techTermCount >= 2)
    ) {
      level = 'high';
    }

    const reasons: string[] = [];
    if (fabricationCount > 0) reasons.push(`虚构/占位禁词 ×${fabricationCount}`);
    if (slopCount > 0) reasons.push(`套话水词 ×${slopCount}`);
    if (isWallParagraph) reasons.push(`超长墙式段 (${compact.length} 字)`);
    if (hasCode) reasons.push('含代码/架构块');
    if (hasFormula) reasons.push('含数学公式');
    if (hasTable) reasons.push('含对照表格');
    if (metricCount > 0) reasons.push(`${metricCount} 项量化指标`);
    if (techTermCount > 0) reasons.push(`${techTermCount} 类工程术语`);
    if (reasons.length === 0) reasons.push('常规论述段');

    const previewFlat = segRaw.replace(/\s+/g, ' ').trim();
    const preview = previewFlat.length > 68 ? `${previewFlat.slice(0, 68)}…` : previewFlat;

    segments.push({
      index: segments.length,
      heading: blk.heading,
      lineStart: blk.startLineIdx + 1,
      lineEnd: blk.endLineIdx + 1,
      charStart,
      charEnd,
      charCount: compact.length,
      preview,
      densityScore,
      level,
      hasFormula,
      hasCode,
      hasTable,
      metricCount,
      techTermCount,
      slopCount,
      fabricationCount,
      isWallParagraph,
      reasons,
    });
  }

  return segments;
}

/**
 * 标准 LCS 行级 Diff 算法（零外部依赖，先剥离前后公共行压缩 DP 规模）
 */
export function computeLineDiff(original: string, revised: string): LineDiffResult {
  const origNorm = (original || '').replace(/\r\n/g, '\n');
  const revNorm = (revised || '').replace(/\r\n/g, '\n');

  if (!origNorm && !revNorm) {
    return { lines: [], addedCount: 0, removedCount: 0, unchangedCount: 0 };
  }

  const oldLines = origNorm ? origNorm.split('\n') : [];
  const newLines = revNorm ? revNorm.split('\n') : [];

  let prefixLen = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const midOld = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const midNew = newLines.slice(prefixLen, newLines.length - suffixLen);

  const resultLines: DiffLine[] = [];

  for (let i = 0; i < prefixLen; i += 1) {
    resultLines.push({
      type: 'equal',
      text: oldLines[i],
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
    });
  }

  const m = midOld.length;
  const n = midNew.length;

  if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      resultLines.push({
        type: 'add',
        text: midNew[j],
        oldLineNumber: null,
        newLineNumber: prefixLen + j + 1,
      });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      resultLines.push({
        type: 'remove',
        text: midOld[i],
        oldLineNumber: prefixLen + i + 1,
        newLineNumber: null,
      });
    }
  } else if (m * n <= 400_000) {
    const stride = n + 1;
    const dp = new Int32Array((m + 1) * stride);

    for (let i = m - 1; i >= 0; i -= 1) {
      const rowOffset = i * stride;
      const nextRowOffset = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midOld[i] === midNew[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        resultLines.push({
          type: 'equal',
          text: midOld[i],
          oldLineNumber: prefixLen + i + 1,
          newLineNumber: prefixLen + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        resultLines.push({
          type: 'remove',
          text: midOld[i],
          oldLineNumber: prefixLen + i + 1,
          newLineNumber: null,
        });
        i += 1;
      } else {
        resultLines.push({
          type: 'add',
          text: midNew[j],
          oldLineNumber: null,
          newLineNumber: prefixLen + j + 1,
        });
        j += 1;
      }
    }
    while (i < m) {
      resultLines.push({
        type: 'remove',
        text: midOld[i],
        oldLineNumber: prefixLen + i + 1,
        newLineNumber: null,
      });
      i += 1;
    }
    while (j < n) {
      resultLines.push({
        type: 'add',
        text: midNew[j],
        oldLineNumber: null,
        newLineNumber: prefixLen + j + 1,
      });
      j += 1;
    }
  } else {
    // ponytail: 超大行数输入 (>400K DP 单元) 回退为全量删+增，避免主线程卡顿
    for (let i = 0; i < m; i += 1) {
      resultLines.push({
        type: 'remove',
        text: midOld[i],
        oldLineNumber: prefixLen + i + 1,
        newLineNumber: null,
      });
    }
    for (let j = 0; j < n; j += 1) {
      resultLines.push({
        type: 'add',
        text: midNew[j],
        oldLineNumber: null,
        newLineNumber: prefixLen + j + 1,
      });
    }
  }

  for (let k = 0; k < suffixLen; k += 1) {
    const oldIdx = oldLines.length - suffixLen + k;
    const newIdx = newLines.length - suffixLen + k;
    resultLines.push({
      type: 'equal',
      text: oldLines[oldIdx],
      oldLineNumber: oldIdx + 1,
      newLineNumber: newIdx + 1,
    });
  }

  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  for (const line of resultLines) {
    if (line.type === 'add') addedCount += 1;
    else if (line.type === 'remove') removedCount += 1;
    else unchangedCount += 1;
  }

  return { lines: resultLines, addedCount, removedCount, unchangedCount };
}

/**
 * 对比脱水前后稿件：字数压缩率 + 反 Slop 体检分跃升 + 消除套话次数 + LCS 行级 Diff
 */
export function compareDeslopMetrics(original: string, revised: string): DeslopComparisonReport {
  const origNorm = (original || '').replace(/\r\n/g, '\n').trim();
  const revNorm = (revised || '').replace(/\r\n/g, '\n').trim();

  const origReport = lintTechDraft(origNorm);
  const revReport = lintTechDraft(revNorm);

  const originalChars = origNorm.length;
  const revisedChars = revNorm.length;
  const charDelta = revisedChars - originalChars;
  const compressionPercent =
    originalChars > 0 ? Number((((originalChars - revisedChars) / originalChars) * 100).toFixed(1)) : 0;

  return {
    originalChars,
    revisedChars,
    charDelta,
    compressionPercent,
    originalScore: origReport.score,
    revisedScore: revReport.score,
    scoreDelta: revReport.score - origReport.score,
    originalGrade: origReport.grade,
    revisedGrade: revReport.grade,
    originalSlopCount: origReport.stats.slopHitTotal,
    revisedSlopCount: revReport.stats.slopHitTotal,
    slopEliminated: origReport.stats.slopHitTotal - revReport.stats.slopHitTotal,
    originalFabricationCount: origReport.stats.fabricationCount,
    revisedFabricationCount: revReport.stats.fabricationCount,
    fabricationEliminated: origReport.stats.fabricationCount - revReport.stats.fabricationCount,
    diff: computeLineDiff(origNorm, revNorm),
  };
}

function mapScoreTo4Scale(score: number): number {
  if (score >= 85) return 4;
  if (score >= 68) return 3;
  if (score >= 48) return 2;
  return 1;
}

/**
 * 将 0ms 6 维定量体检映射为 OpenReview 顶会标准评分维度
 */
export function computeOpenReviewRatings(report: SlopLintReport, hasAiOutput: boolean): OpenReviewRatings {
  const dimScore = (id: SlopDimension['id']): number =>
    report.dimensions.find((d) => d.id === id)?.score ?? report.score;

  const soundnessRaw = Math.round(dimScore('evidence_density') * 0.55 + dimScore('fabrication_alert') * 0.45);
  const presentationRaw = Math.round(dimScore('structure_rhythm') * 0.65 + dimScore('truncation_integrity') * 0.35);
  const contributionRaw = Math.round(dimScore('signal_to_noise') * 0.55 + dimScore('buzzword_density') * 0.45);

  const overall = report.isEmpty ? 1 : clamp(Math.round(report.score / 10), 1, 10);
  let decision: OpenReviewRatings['decision'] = 'Reject';
  if (overall >= 9) decision = 'Strong Accept';
  else if (overall >= 7) decision = 'Accept';
  else if (overall >= 6) decision = 'Borderline';
  else if (overall >= 4) decision = 'Weak Reject';

  return {
    overall,
    decision,
    soundness: mapScoreTo4Scale(soundnessRaw),
    presentation: mapScoreTo4Scale(presentationRaw),
    contribution: mapScoreTo4Scale(contributionRaw),
    confidence: hasAiOutput ? 4 : 3,
  };
}

const LENS_LABELS: Record<OpenReviewExportInput['lens'], string> = {
  mechanism: '核心机制与数学假设 (Mechanism & Math)',
  reviewer2: 'Reviewer #2 致命追问 (Adversarial Peer Review)',
  deslop: '去 AI 腔工程脱水改写 (Anti-Slop Rewrite)',
  blueprint: '架构图 + Python 伪代码蓝图 (Blueprint & Code)',
};

const FOUR_SCALE_DESC: Record<number, string> = {
  4: 'excellent',
  3: 'good',
  2: 'fair',
  1: 'poor',
};

/**
 * 一键生成《OpenReview 风格结构化同行评审报告 (.md)》
 * 汇总 0ms 定量体检 6 维指标 + 段落热力分布 + 脱水战报（如有）+ AI 流式审稿结论
 */
export function buildOpenReviewMarkdown(input: OpenReviewExportInput): string {
  const { title, lintReport, densitySegments, lens, aiOutput, deslopComparison, generatedAt } = input;
  const cleanTitle = (title || '').trim() || 'Untitled Technical Draft';
  const cleanAiOutput = (aiOutput || '').trim();
  const ratings = computeOpenReviewRatings(lintReport, cleanAiOutput.length > 0);
  const isoDate = (generatedAt || new Date()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

  const highSegs = densitySegments.filter((s) => s.level === 'high');
  const medSegs = densitySegments.filter((s) => s.level === 'medium');
  const lowSegs = densitySegments.filter((s) => s.level === 'low');

  const lines: string[] = [
    `# Official Review (OpenReview Style): ${cleanTitle}`,
    '',
    `- **Generated At**: ${isoDate}`,
    `- **Audit Engine**: DevLog Paper Copilot · 0ms Anti-Slop v3 + ${LENS_LABELS[lens]}`,
    `- **Draft Scale**: ${lintReport.stats.totalChars.toLocaleString()} chars · ${lintReport.stats.paragraphCount} paragraphs · ${densitySegments.length} density segments`,
    '',
    '## 1. Overall Rating & Recommendation',
    '',
    '| Dimension | Score | Assessment |',
    '| --- | --- | --- |',
    `| **Recommendation** | **${ratings.overall} / 10** | **${ratings.decision}** (Anti-Slop ${lintReport.score}/100 · Grade ${lintReport.grade}) |`,
    `| **Soundness** | ${ratings.soundness} / 4 | ${FOUR_SCALE_DESC[ratings.soundness]} |`,
    `| **Presentation** | ${ratings.presentation} / 4 | ${FOUR_SCALE_DESC[ratings.presentation]} |`,
    `| **Contribution / Signal** | ${ratings.contribution} / 4 | ${FOUR_SCALE_DESC[ratings.contribution]} |`,
    `| **Confidence** | ${ratings.confidence} / 5 | ${cleanAiOutput ? '0ms Quantitative Audit + AI Critic Stream' : '0ms Quantitative Audit Only'} |`,
    '',
    `> **Verdict**: ${lintReport.verdict}`,
    '',
    '## 2. Quantitative 6-Dimension Anti-Slop Audit (0ms)',
    '',
    '| Dimension | Score | Status | Summary |',
    '| --- | --- | --- | --- |',
  ];

  for (const dim of lintReport.dimensions) {
    const statusTag = dim.status === 'pass' ? 'PASS' : dim.status === 'warn' ? 'WARN' : 'FAIL';
    lines.push(`| ${dim.name} | ${dim.score}/100 | ${statusTag} | ${dim.summary.replace(/\|/g, '\\|')} |`);
  }

  lines.push(
    '',
    `**Hard Evidence Telemetry**: Formulas \`${lintReport.stats.formulaCount}\` · Code Blocks \`${lintReport.stats.codeBlockCount}\` · Tables \`${lintReport.stats.tableCount}\` · Quantified Metrics \`${lintReport.stats.metricTokenCount}\` · Slop Hits \`${lintReport.stats.slopHitTotal}\` (\`${lintReport.stats.slopPer1kChars}/1k\`) · Fabrication Alerts \`${lintReport.stats.fabricationCount}\``,
    '',
    '## 3. Paragraph Information Density Heatmap',
    '',
    `- 🟢 **高密度硬核段**: ${highSegs.length} 段`,
    `- 🟡 **常规论述段**: ${medSegs.length} 段`,
    `- 🔴 **水词注水 / 超长墙式重灾段**: ${lowSegs.length} 段`,
  );

  if (lowSegs.length > 0) {
    lines.push('', '**重点减脂段落清单（🔴 重灾区）**：', '');
    for (const seg of lowSegs.slice(0, 6)) {
      const loc = seg.heading ? `L${seg.lineStart}-L${seg.lineEnd} · ${seg.heading}` : `L${seg.lineStart}-L${seg.lineEnd}`;
      lines.push(`- **段落 #${seg.index + 1}**（${loc}，信噪比 ${seg.densityScore}/100）：${seg.reasons.join('、')}`);
    }
  }

  lines.push('', '## 4. Strengths & Weaknesses', '', '### Strengths');
  const passDims = lintReport.dimensions.filter((d) => d.status === 'pass');
  if (passDims.length > 0) {
    for (const dim of passDims) {
      lines.push(`- **${dim.name} (${dim.score}/100)**：${dim.summary}`);
    }
  } else {
    lines.push('- 当前稿件在 6 项工程含金量维度中暂无达到 PASS 线的模块，建议先完成下方减脂与证据补强。');
  }

  lines.push('', '### Weaknesses & Red Flags');
  const weaknessLines: string[] = [];
  for (const fab of lintReport.fabricationAlerts.slice(0, 5)) {
    weaknessLines.push(`- **[Fact/Parallelism · L${fab.line}]** ${fab.detail}`);
  }
  const exceededHits = lintReport.termHits.filter((h) => h.exceeded).slice(0, 6);
  if (exceededHits.length > 0) {
    weaknessLines.push(
      `- **[AI Slop Over-limit]** ${exceededHits.map((h) => `「${h.term}」×${h.count} (上限≤${h.limit})`).join('、')}`,
    );
  }
  for (const st of lintReport.structureAlerts.slice(0, 5)) {
    weaknessLines.push(`- **[Structure · L${st.line}]** ${st.label} — ${st.detail}`);
  }
  if (weaknessLines.length === 0) {
    lines.push('- 未检出高危虚构注水、超限套话或严重结构截断问题。');
  } else {
    lines.push(...weaknessLines);
  }

  lines.push('', '### Actionable Revision Checklist');
  if (lintReport.suggestions.length > 0) {
    for (const sug of lintReport.suggestions) {
      lines.push(`- [ ] **[${sug.priority.toUpperCase()} · ${sug.category}]** ${sug.title}：${sug.action}`);
    }
  } else {
    lines.push('- [ ] 保持当前硬核写作规范，进入人工终审。');
  }

  if (deslopComparison) {
    const compLabel =
      deslopComparison.compressionPercent >= 0
        ? `压缩 ${deslopComparison.compressionPercent}%`
        : `扩写 ${Math.abs(deslopComparison.compressionPercent)}%`;
    const scoreSign = deslopComparison.scoreDelta >= 0 ? '+' : '';
    lines.push(
      '',
      '## 5. De-Slop Compression & Diff Telemetry',
      '',
      `- **字数变化**：${deslopComparison.originalChars} → ${deslopComparison.revisedChars} 字符（${compLabel}）`,
      `- **反 Slop 体检分跃升**：${deslopComparison.originalScore} (${deslopComparison.originalGrade}) → ${deslopComparison.revisedScore} (${deslopComparison.revisedGrade})（${scoreSign}${deslopComparison.scoreDelta} 分）`,
      `- **消除套话 / 虚构词**：套话 ${deslopComparison.originalSlopCount} → ${deslopComparison.revisedSlopCount}（净消除 ${deslopComparison.slopEliminated} 处）；虚构标记 ${deslopComparison.originalFabricationCount} → ${deslopComparison.revisedFabricationCount}`,
      `- **LCS 行级变更**：+${deslopComparison.diff.addedCount} 行 / -${deslopComparison.diff.removedCount} 行 / =${deslopComparison.diff.unchangedCount} 行未变`,
    );
  }

  const aiSectionNum = deslopComparison ? 6 : 5;
  lines.push('', `## ${aiSectionNum}. AI Deep Critic Findings (${LENS_LABELS[lens]})`, '');
  if (cleanAiOutput) {
    lines.push(cleanAiOutput);
  } else {
    lines.push('_尚未运行 AI 流式拆解透镜；本报告当前完整汇总了 0ms 客户端定量体检与段落信息密度审计结果。_');
  }

  lines.push('');
  return lines.join('\n');
}
