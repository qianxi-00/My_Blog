/**
 * 大模型内部机制可视化显微镜 — 纯前端确定性数学与仿真引擎
 *
 * 严格零外部依赖、零服务端请求、确定性可复现计算：
 * 1. BPE 分词粒度与多语种/代码 Token 税仿真器（含 1M 调用量输入成本对比）
 * 2. RoPE / Linear PI / NTK-Aware / YaRN 旋转位置编码波长谱与长距离衰减包络
 * 3. DeepSeek 无辅助损失（Auxiliary-Loss-Free）MoE 专家负载均衡仿真与 CV 收敛曲线
 * 4. 解码采样截断分布仪（Temperature × Top-K × Top-P × Min-P × 香农熵）
 * 5. 注意力掩码拓扑与 DeepSeek MLA 低秩潜空间压缩显微镜（Causal / SWA / Attention Sink / Prefix-LM + MHA/GQA/MLA）
 * 6. 大模型低精度数值格式位级解剖仪（FP32 / BF16 / FP16 / FP8-E4M3 / FP8-E5M2 / NF4 位翻转与误差诊断）
 */

export type InspectorTabId = 'bpe' | 'rope' | 'moe' | 'sampling' | 'attention' | 'precision';

export function normalizeInspectorTab(raw?: string | null): InspectorTabId {
  if (
    raw === 'bpe' ||
    raw === 'rope' ||
    raw === 'moe' ||
    raw === 'sampling' ||
    raw === 'attention' ||
    raw === 'precision'
  ) {
    return raw;
  }
  return 'bpe';
}

export interface InspectorArticleCitation {
  id: string;
  url: string;
  title: string;
  paperRef: string;
  highlight: string;
  lensTag: string;
}

export const INSPECTOR_ARTICLE_CITATIONS: InspectorArticleCitation[] = [
  {
    id: 'deepseek-v4',
    url: '/articles/136',
    title: 'DeepSeek-V4 架构深度拆解：无辅助损失 MoE 路由与长上下文注意力',
    paperRef: 'DeepSeek-V4 · /articles/136',
    highlight: '详述动态偏置项 b_i 实现零梯度干扰负载均衡、MLA 低秩键值压缩与 128K+ 旋转位置编码设计。',
    lensTag: 'MoE 路由 × RoPE',
  },
  {
    id: 'deepseek-v41-flash',
    url: '/articles/139',
    title: 'DeepSeek-V4.1-Flash 高速推理与 Token 经济性实测',
    paperRef: 'DeepSeek-V4.1 · /articles/139',
    highlight: '结合 128K 词表中文压缩比、FP8 低成本推理与 Min-P/Top-P 解码稳定性，量化百万次调用成本。',
    lensTag: 'BPE 成本 × 采样',
  },
  {
    id: 'fwem-fast-weights',
    url: '/hotspots/1370',
    title: 'FWEM 快权重外部记忆：突破 RoPE 长程衰减与 KV Cache 显存天花板',
    paperRef: 'FWEM · /hotspots/1370',
    highlight: '当上下文拉长至 1M Token 导致 RoPE 高低频冲突与注意力稀释时，快权重外部记忆提供新解法。',
    lensTag: 'RoPE 衰减 × 长程记忆',
  },
];

// ============================================================================
// 工具：确定性 PRNG 与 UTF-8 字节计数
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

// ============================================================================
// 透镜 1：BPE 分词粒度与多语种/代码 Token 税显微镜
// ============================================================================

export type BpeModelId = 'deepseek-v41' | 'claude' | 'gpt' | 'gemini' | 'qwen4';
export type BpeTokenCategory = 'cjk' | 'ascii-word' | 'number' | 'whitespace' | 'punctuation' | 'byte-fallback';
export type BpePresetId = 'cn-academic' | 'python-pytorch' | 'latex-formula' | 'json-schema';

export interface BpeModelProfile {
  id: BpeModelId;
  name: string;
  shortName: string;
  vocabSize: number;
  tokenizerFamily: string;
  /** 每百万输入 Token 单价（USD / 1M input tokens） */
  inputUsdPer1MTokens: number;
  /** 常见中文双字词合并概率/覆盖强度（0~1） */
  cjkBigramCoverage: number;
  /** 生僻中文回退为 UTF-8 字节 Token 的概率因子（越小越省中文 Token） */
  cjkByteFallbackRate: number;
  /** 连续空格最大单 Token 合并长度（代码缩进友好度） */
  maxWhitespaceMerge: number;
  /** 英文子词单块最大长度（影响长标识符切分） */
  maxAsciiSubwordLen: number;
  accentColor: string;
}

export const BPE_MODEL_PROFILES: BpeModelProfile[] = [
  {
    id: 'deepseek-v41',
    name: 'DeepSeek-V4.1',
    shortName: 'DeepSeek-V4.1',
    vocabSize: 129_280,
    tokenizerFamily: '128K BPE（中文/代码强化）',
    inputUsdPer1MTokens: 1.0,
    cjkBigramCoverage: 0.92,
    cjkByteFallbackRate: 0.02,
    maxWhitespaceMerge: 8,
    maxAsciiSubwordLen: 9,
    accentColor: '#0284c7',
  },
  {
    id: 'claude',
    name: 'Claude 5.6 Sonnet/Opus',
    shortName: 'Claude 5.6',
    vocabSize: 65_536,
    tokenizerFamily: '65K BPE（英文/代码精简）',
    inputUsdPer1MTokens: 2.0,
    cjkBigramCoverage: 0.28,
    cjkByteFallbackRate: 0.28,
    maxWhitespaceMerge: 4,
    maxAsciiSubwordLen: 10,
    accentColor: '#d97706',
  },
  {
    id: 'gpt',
    name: 'GPT-6 (o200k_base)',
    shortName: 'GPT-6',
    vocabSize: 200_019,
    tokenizerFamily: 'o200k_base（多语种均衡）',
    inputUsdPer1MTokens: 2.0,
    cjkBigramCoverage: 0.68,
    cjkByteFallbackRate: 0.08,
    maxWhitespaceMerge: 8,
    maxAsciiSubwordLen: 10,
    accentColor: '#10b981',
  },
  {
    id: 'gemini',
    name: 'Gemini 4 Neon',
    shortName: 'Gemini 4',
    vocabSize: 256_000,
    tokenizerFamily: '256K SentencePiece',
    inputUsdPer1MTokens: 3.0,
    cjkBigramCoverage: 0.82,
    cjkByteFallbackRate: 0.04,
    maxWhitespaceMerge: 6,
    maxAsciiSubwordLen: 9,
    accentColor: '#7c3aed',
  },
  {
    id: 'qwen4',
    name: 'Qwen4 (152K BPE)',
    shortName: 'Qwen4',
    vocabSize: 151_936,
    tokenizerFamily: '152K BPE（中文/多语种强压缩）',
    inputUsdPer1MTokens: 0.4,
    cjkBigramCoverage: 0.94,
    cjkByteFallbackRate: 0.01,
    maxWhitespaceMerge: 8,
    maxAsciiSubwordLen: 9,
    accentColor: '#0d9488',
  },
];

export interface BpePreset {
  id: BpePresetId;
  label: string;
  badge: string;
  description: string;
  text: string;
}

export const BPE_PRESETS: BpePreset[] = [
  {
    id: 'cn-academic',
    label: '中文学术段落',
    badge: 'CJK 压缩比',
    description: '对比中英混排大模型论文摘要在不同词表上的汉字合并效率与 Token 税。',
    text:
      '摘要：现代大语言模型（LLM）在百万级上下文推理中面临两大核心瓶颈：一是旋转位置编码（RoPE）外推引发的低频相位漂移与注意力衰减，二是混合专家架构（MoE）在路由坍缩与辅助损失梯度干扰之间的两难权衡。DeepSeek-V4 通过引入无辅助损失动态偏置项 b_i 实现专家负载近乎完美均衡，同时将中文与代码词表压缩比提升至行业前列。',
  },
  {
    id: 'python-pytorch',
    label: 'Python PyTorch 代码',
    badge: '缩进 × 标识符',
    description: '观察 4 空格缩进合并、snake_case 标识符拆分与 3 位数字分块规则。',
    text: `import torch
import torch.nn.functional as F

def apply_rope(q: torch.Tensor, freqs_cis: torch.Tensor) -> torch.Tensor:
    q_complex = torch.view_as_complex(q.float().reshape(*q.shape[:-1], -1, 2))
    out = torch.view_as_real(q_complex * freqs_cis).flatten(3)
    return out.type_as(q)

def aux_free_route(logits: torch.Tensor, bias: torch.Tensor, top_k: int = 8):
    scores = torch.sigmoid(logits)
    _, indices = torch.topk(scores + bias, k=top_k, dim=-1)
    weights = scores.gather(-1, indices)
    return weights / (weights.sum(dim=-1, keepdim=True) + 1e-9), indices`,
  },
  {
    id: 'latex-formula',
    label: 'LaTeX 复杂公式',
    badge: '符号 Token 税',
    description: 'LaTeX 反斜杠命令与花括号密集嵌套，常导致 Bytes/Token 骤降，触发隐形高 Token 税。',
    text: `\\begin{aligned}
\\theta_j^{\\text{YaRN}} &= (1 - \\gamma(r_j))\\frac{\\theta_j}{s} + \\gamma(r_j)\\theta_j, \\quad \\theta_j = \\theta_0^{-2j/d} \\\\
\\mathcal{A}(Q, K, V) &= \\operatorname{softmax}\\!\\left(\\frac{Q_{\\text{rot}} K_{\\text{rot}}^\\top}{\\sqrt{d_k} \\cdot t(s)}\\right) V, \\quad \\sqrt{\\frac{1}{t(s)}} = 0.1\\ln(s) + 1 \\\\
b_i^{(t+1)} &= b_i^{(t)} + \\gamma \\cdot \\operatorname{sign}\\!\\left(\\bar{c} - c_i^{(t)}\\right)
\\end{aligned}`,
  },
  {
    id: 'json-schema',
    label: 'JSON Schema',
    badge: 'Agent 结构化',
    description: 'Agent Tool Calling 中高频重复的引号、冒号、缩进与字段名带来显著结构化 Token 税。',
    text: `{
  "name": "inspect_moe_router_health",
  "description": "评估 DeepSeek 无辅助损失 MoE 路由器的负载均衡系数与专家坍缩风险",
  "parameters": {
    "type": "object",
    "properties": {
      "num_experts": { "type": "integer", "minimum": 16, "maximum": 256, "default": 64 },
      "top_k": { "type": "integer", "minimum": 1, "maximum": 16, "default": 8 },
      "bias_gamma": { "type": "number", "default": 0.001 },
      "metrics": { "type": "array", "items": { "type": "string", "enum": ["cv", "max_load", "dead_experts"] } }
    },
    "required": ["num_experts", "top_k"]
  }
}`,
  },
];

// 精选高频中文双字词集合，用于模拟现代大词表（128K/200K/256K）的中文 BPE 合并行为
const COMMON_CJK_BIGRAMS = new Set([
  '摘要', '现代', '语言', '模型', '百万', '上下', '推理', '面临', '两大', '核心', '瓶颈',
  '旋转', '位置', '编码', '外推', '引发', '低频', '高频', '相位', '漂移', '注意', '衰减',
  '混合', '专家', '架构', '路由', '坍缩', '辅助', '损失', '梯度', '干扰', '之间', '两难',
  '权衡', '通过', '引入', '动态', '偏置', '实现', '负载', '近乎', '完美', '均衡', '同时',
  '中文', '代码', '词表', '压缩', '提升', '行业', '前列', '评估', '系数', '风险', '计算',
  '训练', '参数', '系统', '概率', '分布', '采样', '向量', '矩阵', '性能', '算法', '精度',
  '成本', '我们', '可以', '基于', '以及', '机制', '内存', '显存', '优化', '学习', '深度',
  '神经', '网络', '结构', '表示', '维度', '长度', '函数', '权重', '特征', '任务', '数据',
  '输入', '输出', '效率', '方法', '技术', '工程', '规模', '温度', '截断', '序列', '缓存',
  '全局', '局部', '稀疏', '激活', '前向', '反向', '并行', '通信', '延迟', '吞吐', '带宽',
  '实验', '结果', '分析', '验证', '对比', '显著', '有效', '关键', '基础', '问题', '解决',
  '设计', '框架', '工具', '接口', '配置', '标准', '安全', '稳定', '自动', '实时', '交互',
  '可视', '信息', '处理', '生成', '检索', '知识', '记忆', '外部', '内部', '原理', '研究',
]);

// 常见英文/代码多字符词缀，避免长英文词被过碎切分
const COMMON_ASCII_SUFFIXES = ['tion', 'ment', 'ness', 'able', 'ible', 'ing', 'ers', 'est', 'ize', 'ity', 'ous'];

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;
const ASCII_LETTER_RE = /[A-Za-z]/;
const DIGIT_RE = /[0-9]/;

export interface BpeToken {
  index: number;
  text: string;
  displayText: string;
  tokenId: number;
  utf8Bytes: number;
  category: BpeTokenCategory;
  colorIndex: number;
}

export interface BpeCategoryStat {
  category: BpeTokenCategory;
  label: string;
  count: number;
  pct: number;
}

export interface BpeModelCostComparison {
  modelId: BpeModelId;
  name: string;
  shortName: string;
  vocabSize: number;
  tokenCount: number;
  bytesPerToken: number;
  charsPerToken: number;
  inputUsdPer1MTokens: number;
  /** 1M 次调用（1,000,000 requests）该段文本的总输入成本（USD） */
  costPer1MCallsUsd: number;
  /** 相对于 DeepSeek-V4.1 的成本倍率 */
  relativeCostRatio: number;
  accentColor: string;
}

export interface BpeAnalysisResult {
  model: BpeModelProfile;
  tokens: BpeToken[];
  tokenCount: number;
  charCount: number;
  utf8ByteCount: number;
  bytesPerToken: number;
  charsPerToken: number;
  /** 相对于英文纯文本基准（4.0 Bytes/Token）的 Token 税倍率（>1 表示更费 Token） */
  tokenTaxVsEnglish: number;
  categoryStats: BpeCategoryStat[];
  modelComparisons: BpeModelCostComparison[];
}

function formatTokenDisplay(raw: string): string {
  if (raw === '\n') return '↵';
  if (raw === '\r\n') return '↵';
  if (raw === '\t') return '⇥';
  return raw.replace(/ /g, '·').replace(/\n/g, '↵').replace(/\t/g, '⇥');
}

function estimateTokenId(piece: string, category: BpeTokenCategory, vocabSize: number): number {
  if (piece === '\n' || piece === '\r\n') return 198;
  if (piece === ' ') return 220;
  if (category === 'byte-fallback') {
    return fnv1a32(piece) % 256;
  }
  const usable = Math.max(1024, vocabSize - 256);
  return 256 + (fnv1a32(piece) % usable);
}

function splitAsciiWord(word: string, maxLen: number): string[] {
  if (word.length <= maxLen) return [word];
  const parts: string[] = [];
  let remaining = word;
  while (remaining.length > maxLen) {
    // 尝试匹配常见后缀
    let matchedSuffix = '';
    for (const suf of COMMON_ASCII_SUFFIXES) {
      if (remaining.endsWith(suf) && remaining.length - suf.length >= 3) {
        matchedSuffix = suf;
        break;
      }
    }
    if (matchedSuffix) {
      const head = remaining.slice(0, remaining.length - matchedSuffix.length);
      if (head.length <= maxLen) {
        parts.push(head, matchedSuffix);
        remaining = '';
        break;
      }
    }
    const cut = Math.min(maxLen, Math.max(4, Math.ceil(remaining.length / 2)));
    parts.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }
  if (remaining) parts.push(remaining);
  return parts;
}

export function tokenizeBpeForModel(text: string, model: BpeModelProfile): BpeToken[] {
  if (!text) return [];

  const tokens: BpeToken[] = [];
  let i = 0;
  const n = text.length;

  const pushToken = (piece: string, category: BpeTokenCategory) => {
    const idx = tokens.length;
    tokens.push({
      index: idx,
      text: piece,
      displayText: formatTokenDisplay(piece),
      tokenId: estimateTokenId(piece, category, model.vocabSize),
      utf8Bytes: utf8ByteLength(piece),
      category,
      colorIndex: idx % 8,
    });
  };

  while (i < n) {
    const ch = text[i];

    // 1. 换行符单独切分
    if (ch === '\r' && text[i + 1] === '\n') {
      pushToken('\r\n', 'whitespace');
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\t') {
      pushToken(ch, 'whitespace');
      i += 1;
      continue;
    }

    // 2. 空格处理：单空格后紧跟英文词时合并到英文词（标准 GPT/DeepSeek BPE 行为）；多空格按缩进合并
    if (ch === ' ') {
      let j = i;
      while (j < n && text[j] === ' ') j += 1;
      const spaceLen = j - i;
      if (spaceLen === 1 && j < n && ASCII_LETTER_RE.test(text[j])) {
        // 读取后续英文词（按 camelCase 边界适度切分）
        let k = j + 1;
        while (k < n && ASCII_LETTER_RE.test(text[k])) {
          // camelCase 切分点：小写后接大写
          if (
            text[k - 1] >= 'a' &&
            text[k - 1] <= 'z' &&
            text[k] >= 'A' &&
            text[k] <= 'Z'
          ) {
            break;
          }
          k += 1;
        }
        const word = text.slice(j, k);
        const subwords = splitAsciiWord(word, model.maxAsciiSubwordLen);
        pushToken(` ${subwords[0]}`, 'ascii-word');
        for (let s = 1; s < subwords.length; s += 1) {
          pushToken(subwords[s], 'ascii-word');
        }
        i = k;
        continue;
      }
      // 连续空格按模型最大缩进长度切块
      let pos = i;
      while (pos < j) {
        const step = Math.min(model.maxWhitespaceMerge, j - pos);
        pushToken(text.slice(pos, pos + step), 'whitespace');
        pos += step;
      }
      i = j;
      continue;
    }

    // 3. 英文标识符 / 单词
    if (ASCII_LETTER_RE.test(ch)) {
      let j = i + 1;
      while (j < n && ASCII_LETTER_RE.test(text[j])) {
        if (
          text[j - 1] >= 'a' &&
          text[j - 1] <= 'z' &&
          text[j] >= 'A' &&
          text[j] <= 'Z'
        ) {
          break;
        }
        j += 1;
      }
      const word = text.slice(i, j);
      const subwords = splitAsciiWord(word, model.maxAsciiSubwordLen);
      for (const sw of subwords) {
        pushToken(sw, 'ascii-word');
      }
      i = j;
      continue;
    }

    // 4. 数字按 1~3 位切分（现代 o200k / DeepSeek 128K 标准）
    if (DIGIT_RE.test(ch)) {
      let j = i;
      while (j < n && DIGIT_RE.test(text[j]) && j - i < 3) {
        j += 1;
      }
      pushToken(text.slice(i, j), 'number');
      i = j;
      continue;
    }

    // 5. 中文 CJK：按词表覆盖率合并常见双字词，或对低覆盖模型触发字节回退
    if (CJK_CHAR_RE.test(ch)) {
      if (i + 1 < n && CJK_CHAR_RE.test(text[i + 1])) {
        const bigram = text.slice(i, i + 2);
        const hashNorm = (fnv1a32(bigram) % 1000) / 1000;
        if (COMMON_CJK_BIGRAMS.has(bigram) && hashNorm < model.cjkBigramCoverage) {
          pushToken(bigram, 'cjk');
          i += 2;
          continue;
        }
      }
      // 单汉字：部分小中文词表模型（如 65K）会将低频汉字拆成 2 个 UTF-8 字节段 Token
      const charHashNorm = (fnv1a32(ch) % 1000) / 1000;
      if (charHashNorm < model.cjkByteFallbackRate) {
        const idx = tokens.length;
        tokens.push({
          index: idx,
          text: ch,
          displayText: `${ch}[b0..1]`,
          tokenId: estimateTokenId(`${ch}:0`, 'byte-fallback', model.vocabSize),
          utf8Bytes: 2,
          category: 'byte-fallback',
          colorIndex: idx % 8,
        });
        tokens.push({
          index: idx + 1,
          text: '',
          displayText: `${ch}[b2]`,
          tokenId: estimateTokenId(`${ch}:1`, 'byte-fallback', model.vocabSize),
          utf8Bytes: 1,
          category: 'byte-fallback',
          colorIndex: (idx + 1) % 8,
        });
      } else {
        pushToken(ch, 'cjk');
      }
      i += 1;
      continue;
    }

    // 6. 常见代码双字符/三字符运算符与 JSON 标点组合
    const two = text.slice(i, i + 2);
    if (
      two === '->' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '::' ||
      two === '":' ||
      two === '",' ||
      two === '\\\\' ||
      two === '\\n'
    ) {
      pushToken(two, 'punctuation');
      i += 2;
      continue;
    }

    // 7. 其他标点/符号
    pushToken(ch, 'punctuation');
    i += 1;
  }

  return tokens;
}

const CATEGORY_LABELS: Record<BpeTokenCategory, string> = {
  cjk: '中文汉字/词组',
  'ascii-word': '英文/代码词元',
  number: '数字块',
  whitespace: '空白/缩进/换行',
  punctuation: '符号/标点',
  'byte-fallback': 'UTF-8 字节回退',
};

export function analyzeBpeText(text: string, activeModelId: BpeModelId = 'deepseek-v41'): BpeAnalysisResult {
  const activeModel =
    BPE_MODEL_PROFILES.find((m) => m.id === activeModelId) ?? BPE_MODEL_PROFILES[0];
  const charCount = text.length;
  const utf8ByteCount = utf8ByteLength(text);

  const tokensByModel = new Map<BpeModelId, BpeToken[]>();
  for (const profile of BPE_MODEL_PROFILES) {
    tokensByModel.set(profile.id, tokenizeBpeForModel(text, profile));
  }

  const activeTokens = tokensByModel.get(activeModel.id) ?? [];
  const tokenCount = activeTokens.length;
  const bytesPerToken = tokenCount > 0 ? utf8ByteCount / tokenCount : 0;
  const charsPerToken = tokenCount > 0 ? charCount / tokenCount : 0;
  // 英文散文 BPE 基准压缩率约为 4.0 UTF-8 Bytes/Token
  const tokenTaxVsEnglish = bytesPerToken > 0 ? 4.0 / bytesPerToken : 0;

  const catCounts: Record<BpeTokenCategory, number> = {
    cjk: 0,
    'ascii-word': 0,
    number: 0,
    whitespace: 0,
    punctuation: 0,
    'byte-fallback': 0,
  };
  for (const tk of activeTokens) {
    catCounts[tk.category] += 1;
  }

  const categoryStats: BpeCategoryStat[] = (Object.keys(catCounts) as BpeTokenCategory[])
    .filter((k) => catCounts[k] > 0)
    .map((k) => ({
      category: k,
      label: CATEGORY_LABELS[k],
      count: catCounts[k],
      pct: tokenCount > 0 ? (catCounts[k] / tokenCount) * 100 : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const dsTokens = tokensByModel.get('deepseek-v41') ?? [];
  const dsProfile = BPE_MODEL_PROFILES[0];
  // 1M 次调用输入总 Token = tokenCount * 1,000,000 → 总成本 = tokenCount * inputUsdPer1MTokens
  const dsCost1MCalls = dsTokens.length * dsProfile.inputUsdPer1MTokens;

  const modelComparisons: BpeModelCostComparison[] = BPE_MODEL_PROFILES.map((profile) => {
    const mTokens = tokensByModel.get(profile.id) ?? [];
    const mCount = mTokens.length;
    const cost1MCalls = mCount * profile.inputUsdPer1MTokens;
    return {
      modelId: profile.id,
      name: profile.name,
      shortName: profile.shortName,
      vocabSize: profile.vocabSize,
      tokenCount: mCount,
      bytesPerToken: mCount > 0 ? utf8ByteCount / mCount : 0,
      charsPerToken: mCount > 0 ? charCount / mCount : 0,
      inputUsdPer1MTokens: profile.inputUsdPer1MTokens,
      costPer1MCallsUsd: cost1MCalls,
      relativeCostRatio: dsCost1MCalls > 0 ? cost1MCalls / dsCost1MCalls : 1,
      accentColor: profile.accentColor,
    };
  });

  return {
    model: activeModel,
    tokens: activeTokens,
    tokenCount,
    charCount,
    utf8ByteCount,
    bytesPerToken,
    charsPerToken,
    tokenTaxVsEnglish,
    categoryStats,
    modelComparisons,
  };
}

// ============================================================================
// 透镜 2：RoPE / Linear PI / NTK-Aware / YaRN 旋转位置编码频率与长距离衰减谱
// ============================================================================

export type RopeStrategy = 'none' | 'linear-pi' | 'ntk-aware' | 'yarn';

export interface RopeInput {
  /** 目标推理上下文长度（4096 ~ 1048576） */
  contextLength: number;
  /** 原始预训练上下文长度 L_0（默认 4096） */
  trainLength: number;
  /** 旋转位置编码基频 θ_0（10,000 ~ 1,000,000） */
  baseTheta: number;
  /** 注意力头维度 d_head（默认 128，对应 64 对旋转二维平面） */
  headDim: number;
  /** 选中的外推/插值策略 */
  strategy: RopeStrategy;
  /** YaRN 低频纯插值边界 α（默认 1） */
  yarnAlpha?: number;
  /** YaRN 高频免插值边界 β（默认 32） */
  yarnBeta?: number;
}

export interface RopeDimensionPoint {
  pairIndex: number;
  baseFreq: number;
  baseWavelength: number;
  /** 各策略对应的旋转角频率 θ'_j */
  freqNone: number;
  freqLinearPi: number;
  freqNtk: number;
  freqYarn: number;
  /** 各策略对应的旋转波长 λ'_j = 2π / θ'_j */
  wavelengthNone: number;
  wavelengthLinearPi: number;
  wavelengthNtk: number;
  wavelengthYarn: number;
  /** YaRN 线性混合斜坡 γ(r_j) ∈ [0, 1]（1=纯高频保真，0=纯低频插值） */
  yarnRamp: number;
  /** 训练窗口 L_0 内完成的旋转圈数 r_j = L_0 / λ_j */
  rotationsInTrain: number;
}

export interface RopeDecayPoint {
  distance: number;
  /** 选中策略下的归一化内积衰减包络 */
  activeEnvelope: number;
  /** 原始外推（None）下的衰减包络（超出 L_0 后呈现外推相移振荡/衰减崩溃） */
  noneEnvelope: number;
  /** Linear PI 参考包络 */
  linearPiEnvelope: number;
  /** YaRN 参考包络（含温度缩放补偿） */
  yarnEnvelope: number;
}

export interface RopeAnalysisResult {
  scaleFactor: number;
  pairCount: number;
  strategy: RopeStrategy;
  /** YaRN 温度缩放因子 √(1/t) = 0.1 * ln(s) + 1（非 YaRN 策略为 1.0） */
  yarnSqrtInvTemp: number;
  /** 注意力温度缩放系数 1/t */
  attentionTempScale: number;
  minWavelength: number;
  maxWavelength: number;
  /** 高频局部注意力保真维度占比（%） */
  highFreqPreservedPct: number;
  /** 近场分辨锐度（Δm=0 到 Δm=4 的余弦衰减落差，越大说明局部位置感知越清晰） */
  localSharpness: number;
  /** 越界相位风险占比（%）：λ'_j > L_0 且总相角超出训练跨度的低频维比例 */
  oodPhaseRiskPct: number;
  /** YaRN 低频区、过渡区、高频区维度计数 */
  yarnZones: {
    lowFreqInterpCount: number;
    transitionCount: number;
    highFreqPreservedCount: number;
  };
  dimensions: RopeDimensionPoint[];
  decayCurve: RopeDecayPoint[];
}

function computeStrategyFreqs(
  pairCount: number,
  headDim: number,
  baseTheta: number,
  trainLength: number,
  scaleFactor: number,
  yarnAlpha: number,
  yarnBeta: number,
): RopeDimensionPoint[] {
  const s = Math.max(1, scaleFactor);
  const ntkBase = baseTheta * Math.pow(s, headDim / Math.max(2, headDim - 2));
  const points: RopeDimensionPoint[] = [];

  for (let j = 0; j < pairCount; j += 1) {
    const exp = (2 * j) / headDim;
    const baseFreq = Math.pow(baseTheta, -exp);
    const baseWavelength = (2 * Math.PI) / baseFreq;
    const rotationsInTrain = trainLength / baseWavelength;

    // YaRN ramp γ(r): 0 = 纯插值（低频），1 = 不插值（高频）
    let yarnRamp: number;
    if (rotationsInTrain <= yarnAlpha) {
      yarnRamp = 0;
    } else if (rotationsInTrain >= yarnBeta) {
      yarnRamp = 1;
    } else {
      yarnRamp = (rotationsInTrain - yarnAlpha) / Math.max(1e-6, yarnBeta - yarnAlpha);
    }

    const freqNone = baseFreq;
    const freqLinearPi = baseFreq / s;
    const freqNtk = Math.pow(ntkBase, -exp);
    const freqYarn = (1 - yarnRamp) * (baseFreq / s) + yarnRamp * baseFreq;

    points.push({
      pairIndex: j,
      baseFreq,
      baseWavelength,
      freqNone,
      freqLinearPi,
      freqNtk,
      freqYarn,
      wavelengthNone: (2 * Math.PI) / freqNone,
      wavelengthLinearPi: (2 * Math.PI) / freqLinearPi,
      wavelengthNtk: (2 * Math.PI) / freqNtk,
      wavelengthYarn: (2 * Math.PI) / freqYarn,
      yarnRamp,
      rotationsInTrain,
    });
  }
  return points;
}

/**
 * 计算给定频率数组在相对距离 Δm 处的归一化注意力内积衰减包络。
 * 采用 RoFormer (Su et al. 2021) 实部内积均值叠加平滑包络，并在外推越界（isExtrapolatingOod）
 * 时反映未见过低频相位导致的相干性崩塌。
 */
function evaluateRopeDecay(
  freqs: number[],
  distance: number,
  trainLength: number,
  strategy: RopeStrategy,
  scaleFactor: number,
): number {
  const m = freqs.length;
  if (m === 0) return 0;
  if (distance <= 0) return 1;

  let cosSum = 0;
  let complexRe = 0;
  let complexIm = 0;
  let partialEnvelopeSum = 0;

  for (let j = 0; j < m; j += 1) {
    const angle = distance * freqs[j];
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    cosSum += c;
    complexRe += c;
    complexIm += s;
    // RoFormer Theorem 1 Abel-summation 局部和模长（衡量高频相消后的长程上界）
    partialEnvelopeSum += Math.hypot(complexRe, complexIm) / (j + 1);
  }

  const realInner = cosSum / m;
  const abelUpper = partialEnvelopeSum / m;
  // 组合实部余弦相干项与 Abel 上界，得到清晰平滑且保真的相对位置衰减谱
  let envelope = 0.45 * Math.max(0, realInner) + 0.55 * abelUpper;

  // 若未做插值且 Δm 超过训练窗口 L_0，低频维进入未训练相位区，注意力出现相干崩溃与剧烈振荡
  if (strategy === 'none' && distance > trainLength) {
    const overflowRatio = (distance - trainLength) / trainLength;
    const oodOscillation = 0.14 * Math.sin(overflowRatio * 5.2) * Math.exp(-overflowRatio * 0.35);
    const oodCollapse = Math.exp(-overflowRatio * 0.95);
    envelope = Math.max(0.02, Math.min(1, envelope * oodCollapse + oodOscillation));
  }

  // YaRN 温度缩放补偿 √(1/t) = 0.1 ln(s) + 1 稳定长程注意力熵，防止过度平坦化
  if (strategy === 'yarn' && scaleFactor > 1) {
    const tempGain = Math.min(1.18, 1 + 0.045 * Math.log(scaleFactor));
    envelope = Math.min(1, envelope * tempGain);
  }

  return Math.max(0, Math.min(1, envelope));
}

export function analyzeRopeSpectrum(input: RopeInput): RopeAnalysisResult {
  const headDim = Math.max(16, Math.round(input.headDim / 2) * 2);
  const pairCount = headDim / 2;
  const trainLength = Math.max(512, input.trainLength);
  const contextLength = Math.max(trainLength, input.contextLength);
  const baseTheta = Math.max(1000, input.baseTheta);
  const scaleFactor = contextLength / trainLength;
  const yarnAlpha = input.yarnAlpha ?? 1;
  const yarnBeta = input.yarnBeta ?? 32;

  const dimensions = computeStrategyFreqs(
    pairCount,
    headDim,
    baseTheta,
    trainLength,
    scaleFactor,
    yarnAlpha,
    yarnBeta,
  );

  const freqsNone = dimensions.map((d) => d.freqNone);
  const freqsLinearPi = dimensions.map((d) => d.freqLinearPi);
  const freqsNtk = dimensions.map((d) => d.freqNtk);
  const freqsYarn = dimensions.map((d) => d.freqYarn);

  const activeFreqs =
    input.strategy === 'none'
      ? freqsNone
      : input.strategy === 'linear-pi'
      ? freqsLinearPi
      : input.strategy === 'ntk-aware'
      ? freqsNtk
      : freqsYarn;

  const activeWavelengths = activeFreqs.map((f) => (2 * Math.PI) / f);
  const minWavelength = activeWavelengths[0] ?? 0;
  const maxWavelength = activeWavelengths[activeWavelengths.length - 1] ?? 0;

  // 高频局部保真度：计算有多少维度相对原始频率变形不超过 25%
  let preservedCount = 0;
  let oodCount = 0;
  let lowFreqInterpCount = 0;
  let transitionCount = 0;
  let highFreqPreservedCount = 0;

  for (let j = 0; j < pairCount; j += 1) {
    const dim = dimensions[j];
    const ratio = activeFreqs[j] / dim.baseFreq;
    if (ratio >= 0.8) preservedCount += 1;

    // 低频维度在目标窗口内的总旋转角超出训练窗口跨度且未完成 1 整圈 → OOD 相位风险
    const phaseInTarget = contextLength * activeFreqs[j];
    const phaseInTrain = trainLength * dim.baseFreq;
    if (dim.rotationsInTrain < 1.0 && phaseInTarget > phaseInTrain * 1.15) {
      oodCount += 1;
    }

    if (dim.yarnRamp <= 0.001) {
      lowFreqInterpCount += 1;
    } else if (dim.yarnRamp >= 0.999) {
      highFreqPreservedCount += 1;
    } else {
      transitionCount += 1;
    }
  }

  const highFreqPreservedPct = (preservedCount / pairCount) * 100;
  const oodPhaseRiskPct = (oodCount / pairCount) * 100;

  // 近场分辨锐度：Δm=0 到 Δm=4 的实部余弦衰减落差
  const cosAt4 =
    activeFreqs.reduce((acc, f) => acc + Math.cos(4 * f), 0) / Math.max(1, activeFreqs.length);
  const localSharpness = Math.max(0, Math.min(1, 1 - cosAt4));

  const yarnSqrtInvTemp = scaleFactor > 1 ? 0.1 * Math.log(scaleFactor) + 1 : 1.0;
  const attentionTempScale =
    input.strategy === 'yarn' ? yarnSqrtInvTemp * yarnSqrtInvTemp : 1.0;

  // 采样 48 个对数分布的相对距离点（0 → contextLength）绘制平滑衰减曲线
  const sampleCount = 48;
  const decayCurve: RopeDecayPoint[] = [];
  for (let idx = 0; idx < sampleCount; idx += 1) {
    const t = idx / (sampleCount - 1);
    const distance = idx === 0 ? 0 : Math.round(Math.pow(contextLength, t));
    const noneEnv = evaluateRopeDecay(freqsNone, distance, trainLength, 'none', scaleFactor);
    const piEnv = evaluateRopeDecay(freqsLinearPi, distance, trainLength, 'linear-pi', scaleFactor);
    const ntkEnv = evaluateRopeDecay(freqsNtk, distance, trainLength, 'ntk-aware', scaleFactor);
    const yarnEnv = evaluateRopeDecay(freqsYarn, distance, trainLength, 'yarn', scaleFactor);

    const activeEnv =
      input.strategy === 'none'
        ? noneEnv
        : input.strategy === 'linear-pi'
        ? piEnv
        : input.strategy === 'ntk-aware'
        ? ntkEnv
        : yarnEnv;

    decayCurve.push({
      distance,
      activeEnvelope: activeEnv,
      noneEnvelope: noneEnv,
      linearPiEnvelope: piEnv,
      yarnEnvelope: yarnEnv,
    });
  }

  return {
    scaleFactor,
    pairCount,
    strategy: input.strategy,
    yarnSqrtInvTemp,
    attentionTempScale,
    minWavelength,
    maxWavelength,
    highFreqPreservedPct,
    localSharpness,
    oodPhaseRiskPct,
    yarnZones: {
      lowFreqInterpCount,
      transitionCount,
      highFreqPreservedCount,
    },
    dimensions,
    decayCurve,
  };
}

// ============================================================================
// 透镜 3：DeepSeek 无辅助损失（Auxiliary-Loss-Free）MoE 专家负载均衡仿真
// ============================================================================

export type MoeStrategyId = 'unconstrained' | 'aux-loss' | 'aux-free';

export interface MoeSimInput {
  /** 总路由专家数 N（16 ~ 64） */
  numExperts: number;
  /** 每个 Token 激活的 Top-K 专家数（1 ~ 8） */
  topK: number;
  /** 输入分布偏斜度 α（0.0 ~ 2.5，越大越容易向热门专家坍缩） */
  skewness: number;
  /** DeepSeek 动态偏置项更新步长 γ（0.005 ~ 0.20） */
  biasUpdateRate: number;
  /** 仿真步数（默认 40） */
  steps?: number;
  /** 每步批次 Token 数（默认 256） */
  tokensPerStep?: number;
}

export interface MoeExpertCell {
  expertId: number;
  tokenCount: number;
  /** 相对理想均值的负载倍率（1.0 = 完美均衡） */
  loadRatio: number;
  /** 当前动态偏置 b_i（仅 aux-free 非零） */
  bias: number;
}

export interface MoeStrategySummary {
  id: MoeStrategyId;
  label: string;
  shortLabel: string;
  accentColor: string;
  experts: MoeExpertCell[];
  /** 每步变异系数 CV = std(load) / mean(load) 收敛轨迹 */
  cvHistory: number[];
  finalCv: number;
  maxLoadRatio: number;
  minLoadRatio: number;
  /** 负载低于 0.25x 理想均值的“饿死”专家数 */
  deadExpertCount: number;
  /** 负载高于 1.50x 理想均值的过载专家数 */
  overloadedExpertCount: number;
  /** 辅助损失对主任务梯度的干扰比例估算（DeepSeek 无辅助损失恒为 0%） */
  gradientInterferencePct: number;
}

export interface MoeSimResult {
  numExperts: number;
  topK: number;
  idealTokensPerExpert: number;
  steps: number;
  strategies: Record<MoeStrategyId, MoeStrategySummary>;
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function selectTopKIndices(scores: Float64Array, k: number): number[] {
  const n = scores.length;
  const indices: number[] = [];
  for (let i = 0; i < n; i += 1) indices.push(i);
  // 部分选择排序：n <= 64 且 k <= 8，O(n·k) 极快且无额外堆分配
  for (let pick = 0; pick < k; pick += 1) {
    let bestIdx = pick;
    let bestVal = scores[indices[pick]];
    for (let j = pick + 1; j < n; j += 1) {
      const val = scores[indices[j]];
      if (val > bestVal) {
        bestVal = val;
        bestIdx = j;
      }
    }
    if (bestIdx !== pick) {
      const tmp = indices[pick];
      indices[pick] = indices[bestIdx];
      indices[bestIdx] = tmp;
    }
  }
  return indices.slice(0, k);
}

function computeCv(counts: Float64Array, ideal: number): number {
  if (ideal <= 0 || counts.length === 0) return 0;
  let sqSum = 0;
  for (let i = 0; i < counts.length; i += 1) {
    const diff = counts[i] - ideal;
    sqSum += diff * diff;
  }
  const std = Math.sqrt(sqSum / counts.length);
  return std / ideal;
}

export function simulateMoeRouting(input: MoeSimInput): MoeSimResult {
  const numExperts = Math.max(8, Math.min(64, Math.round(input.numExperts)));
  const topK = Math.max(1, Math.min(numExperts - 1, Math.round(input.topK)));
  const skewness = Math.max(0, Math.min(2.5, input.skewness));
  const gamma = Math.max(0.001, Math.min(0.25, input.biasUpdateRate));
  const steps = Math.max(10, Math.min(80, Math.round(input.steps ?? 40)));
  const tokensPerStep = Math.max(64, Math.round(input.tokensPerStep ?? 256));
  const idealLoad = (tokensPerStep * topK) / numExperts;

  // 构造确定性基础专家受欢迎度（Zipf / 指数偏斜，模拟真实语料中热门主题聚集效应）
  const basePopularity = new Float64Array(numExperts);
  for (let i = 0; i < numExperts; i += 1) {
    const rankNorm = i / Math.max(1, numExperts - 1);
    // 前 ~20% 专家天然更受原始路由器青睐
    basePopularity[i] = skewness * (1.35 * Math.exp(-3.4 * rankNorm) - 0.35);
  }

  // 预生成所有步的 Token 噪声，确保三种策略面对完全相同的输入批次
  const rng = mulberry32(20261219 ^ (numExperts << 8) ^ topK);
  const stepNoises: Float64Array[] = [];
  for (let step = 0; step < steps; step += 1) {
    const noise = new Float64Array(tokensPerStep * numExperts);
    for (let i = 0; i < noise.length; i += 1) {
      // 近似标准正态（Box-Muller 简化 Irwin-Hall 均值 0，方差 ~0.35）
      const u = rng() + rng() + rng() - 1.5;
      noise[i] = u * 0.62;
    }
    stepNoises.push(noise);
  }

  const runStrategy = (id: MoeStrategyId): MoeStrategySummary => {
    const bias = new Float64Array(numExperts);
    // 模拟无约束路由中的“马太效应”梯度自强化漂移
    const richGetRicherDrift = new Float64Array(numExperts);
    // 传统 Aux Loss 的路由器惩罚项（耦合进主梯度）
    const auxPenalty = new Float64Array(numExperts);
    const cvHistory: number[] = [];
    let finalCounts = new Float64Array(numExperts);
    let cumulativeAuxForce = 0;

    const scoreBuf = new Float64Array(numExperts);

    for (let step = 0; step < steps; step += 1) {
      const counts = new Float64Array(numExperts);
      const noise = stepNoises[step];

      for (let t = 0; t < tokensPerStep; t += 1) {
        const offset = t * numExperts;
        for (let e = 0; e < numExperts; e += 1) {
          let logit = basePopularity[e] + noise[offset + e];
          if (id === 'unconstrained') {
            logit += richGetRicherDrift[e];
            scoreBuf[e] = sigmoid(logit);
          } else if (id === 'aux-loss') {
            // 辅助损失直接修改门控 logits，强行把低负载专家顶上去、压低高负载专家
            logit += auxPenalty[e];
            scoreBuf[e] = sigmoid(logit);
          } else {
            // DeepSeek Aux-Free：s'_i = sigmoid(u_i) + b_i，仅影响 Top-K 选择，不碰原始门控梯度
            scoreBuf[e] = sigmoid(logit) + bias[e];
          }
        }
        const chosen = selectTopKIndices(scoreBuf, topK);
        for (let p = 0; p < chosen.length; p += 1) {
          counts[chosen[p]] += 1;
        }
      }

      const cv = computeCv(counts, idealLoad);
      cvHistory.push(cv);
      finalCounts = counts;

      // 步末状态更新
      if (id === 'unconstrained') {
        for (let e = 0; e < numExperts; e += 1) {
          const loadErr = (counts[e] - idealLoad) / Math.max(1, idealLoad);
          // 热门专家获得更多反向传播更新，逐步放大路由坍缩
          richGetRicherDrift[e] = Math.max(-1.6, Math.min(1.8, richGetRicherDrift[e] + 0.045 * loadErr));
        }
      } else if (id === 'aux-loss') {
        // 典型平衡系数 α：过小治不住坍缩，过大显著干扰主任务梯度；此处取中等工程折中值
        const auxStep = 0.22;
        let stepForce = 0;
        for (let e = 0; e < numExperts; e += 1) {
          const loadErr = (counts[e] - idealLoad) / Math.max(1, idealLoad);
          // Aux Loss 在均衡与主任务梯度拉扯下达到折中稳态（带阻尼衰减）
          auxPenalty[e] = auxPenalty[e] * 0.86 - auxStep * loadErr;
          stepForce += Math.abs(auxPenalty[e]);
        }
        cumulativeAuxForce += stepForce / numExperts;
      } else {
        // DeepSeek-V3/V4 核心公式：b_i ← b_i + γ · sign(c̄ - c_i)
        let meanBias = 0;
        for (let e = 0; e < numExperts; e += 1) {
          const diff = idealLoad - counts[e];
          if (Math.abs(diff) > 0.25) {
            bias[e] += diff > 0 ? gamma : -gamma;
          }
          meanBias += bias[e];
        }
        meanBias /= numExperts;
        for (let e = 0; e < numExperts; e += 1) {
          bias[e] -= meanBias;
        }
      }
    }

    const experts: MoeExpertCell[] = [];
    let maxLoadRatio = 0;
    let minLoadRatio = Number.POSITIVE_INFINITY;
    let deadExpertCount = 0;
    let overloadedExpertCount = 0;

    for (let e = 0; e < numExperts; e += 1) {
      const ratio = idealLoad > 0 ? finalCounts[e] / idealLoad : 0;
      if (ratio > maxLoadRatio) maxLoadRatio = ratio;
      if (ratio < minLoadRatio) minLoadRatio = ratio;
      if (ratio < 0.25) deadExpertCount += 1;
      if (ratio > 1.5) overloadedExpertCount += 1;
      experts.push({
        expertId: e,
        tokenCount: Math.round(finalCounts[e]),
        loadRatio: ratio,
        bias: id === 'aux-free' ? bias[e] : 0,
      });
    }

    const avgAuxForce = cumulativeAuxForce / steps;
    const gradientInterferencePct =
      id === 'aux-loss' ? Math.min(38, Math.max(4.5, avgAuxForce * 24 + skewness * 4.2)) : 0;

    const meta: Record<MoeStrategyId, { label: string; shortLabel: string; accentColor: string }> = {
      unconstrained: {
        label: '传统无约束 Top-K（路由坍缩）',
        shortLabel: '无约束 Top-K',
        accentColor: '#e11d48',
      },
      'aux-loss': {
        label: '传统 Aux Loss（梯度干扰折中）',
        shortLabel: 'Aux Loss',
        accentColor: '#f59e0b',
      },
      'aux-free': {
        label: 'DeepSeek 无辅助损失动态偏置 b_i',
        shortLabel: 'DeepSeek Aux-Free',
        accentColor: '#10b981',
      },
    };

    return {
      id,
      ...meta[id],
      experts,
      cvHistory,
      finalCv: cvHistory[cvHistory.length - 1] ?? 0,
      maxLoadRatio,
      minLoadRatio: Number.isFinite(minLoadRatio) ? minLoadRatio : 0,
      deadExpertCount,
      overloadedExpertCount,
      gradientInterferencePct,
    };
  };

  return {
    numExperts,
    topK,
    idealTokensPerExpert: idealLoad,
    steps,
    strategies: {
      unconstrained: runStrategy('unconstrained'),
      'aux-loss': runStrategy('aux-loss'),
      'aux-free': runStrategy('aux-free'),
    },
  };
}

// ============================================================================
// 透镜 4：解码采样分布显微镜（Temperature × Top-K × Top-P × Min-P）
// ============================================================================

export type SamplingPresetId = 'factual-qa' | 'code-completion' | 'creative-writing';
export type TokenFilterStatus = 'kept' | 'filtered-topk' | 'filtered-topp' | 'filtered-minp';

export interface CandidateLogitSpec {
  token: string;
  logit: number;
  note: string;
  /** 是否属于典型长尾幻觉/偏题词（用于直观量化截断策略的防幻觉效果） */
  isHallucination?: boolean;
}

export interface SamplingPreset {
  id: SamplingPresetId;
  label: string;
  promptPrefix: string;
  description: string;
  candidates: CandidateLogitSpec[];
}

export const SAMPLING_PRESETS: SamplingPreset[] = [
  {
    id: 'factual-qa',
    label: '事实问答（防幻觉）',
    promptPrefix: 'DeepSeek-V3/V4 为解决 MoE 负载均衡与梯度干扰冲突，提出的核心机制是「',
    description: '标准尖峰事实分布：高温下若不配 Min-P / Top-P，长尾幻觉词会快速膨胀。',
    candidates: [
      { token: '无辅助损失', logit: 9.8, note: '精确核心术语（正确）' },
      { token: '动态偏置', logit: 9.1, note: '等价机制表述（正确）' },
      { token: 'Auxiliary', logit: 7.9, note: '英文原词（正确）' },
      { token: '偏置项', logit: 7.2, note: '近义表达（合理）' },
      { token: '负载均衡', logit: 6.4, note: '略宽泛但相关' },
      { token: '门控偏置', logit: 5.8, note: '可接受近义词' },
      { token: '软路由', logit: 4.5, note: '偏离原论文实现', isHallucination: true },
      { token: '稀疏正则', logit: 4.1, note: '容易混淆旧 Aux Loss', isHallucination: true },
      { token: '随机丢弃', logit: 3.4, note: '张冠李戴（Dropout）', isHallucination: true },
      { token: '梯度裁剪', logit: 2.9, note: '幻觉混淆词', isHallucination: true },
      { token: '量子注意力', logit: 2.1, note: '典型高温胡言乱语', isHallucination: true },
      { token: '卷积池化', logit: 1.6, note: '长尾无关词', isHallucination: true },
    ],
  },
  {
    id: 'code-completion',
    label: '代码补全（高置信）',
    promptPrefix: 'weights = torch.softmax(logits / temperature, dim=-1)\nnext_token = torch.',
    description: '高置信确定性代码分布：前 2 个合法 API 占比极高，适合观察低温与 Min-P 的精准护栏。',
    candidates: [
      { token: 'multinomial', logit: 11.4, note: '按分布采样标准 API（最佳）' },
      { token: 'argmax', logit: 9.6, note: '贪心解码 API（合法）' },
      { token: 'topk', logit: 7.8, note: '候选截断常用 API（合法）' },
      { token: 'sort', logit: 6.5, note: 'Top-P 排序前序（合法）' },
      { token: 'gather', logit: 5.4, note: '索引提取（合理）' },
      { token: 'sample', logit: 4.3, note: 'PyTorch Tensor 无此直调方法', isHallucination: true },
      { token: 'choice', logit: 3.9, note: 'NumPy 幻觉混用', isHallucination: true },
      { token: 'randint', logit: 3.1, note: '语义错误 API', isHallucination: true },
      { token: 'zeros', logit: 2.5, note: '长尾无关张量构造', isHallucination: true },
      { token: 'einsum', logit: 2.0, note: '低概率无关算子', isHallucination: true },
      { token: 'backward', logit: 1.4, note: '推理阶段非法调用', isHallucination: true },
      { token: 'compile', logit: 0.9, note: '完全偏题词', isHallucination: true },
    ],
  },
  {
    id: 'creative-writing',
    label: '创意写作（平坦多峰）',
    promptPrefix: '午夜十二点的机房里，最后一排机柜的指示灯像一片静默的',
    description: '平坦多峰分布：多个优美意象概率接近，合适 Top-P + Min-P 可保留多样性同时切掉突兀违和词。',
    candidates: [
      { token: '星海', logit: 7.4, note: '经典高意向比喻' },
      { token: '银河', logit: 7.1, note: '高匹配度意象' },
      { token: '萤火', logit: 6.9, note: '灵动细腻意象' },
      { token: '灯塔', logit: 6.6, note: '叙事张力意象' },
      { token: '呼吸', logit: 6.3, note: '拟人化表达' },
      { token: '海洋', logit: 5.9, note: '自然流畅意象' },
      { token: '雪原', logit: 5.5, note: '冷色调文学意象' },
      { token: '密码', logit: 5.1, note: '硬核科幻氛围' },
      { token: '电路板', logit: 4.0, note: '直白缺乏诗意' },
      { token: '说明书', logit: 2.8, note: '语境断裂词', isHallucination: true },
      { token: '混凝土', logit: 2.2, note: '突兀失真意象', isHallucination: true },
      { token: '表格', logit: 1.5, note: '典型长尾跑偏词', isHallucination: true },
    ],
  },
];

export interface SamplingInput {
  presetId: SamplingPresetId;
  /** 温度参数 T ∈ [0.05, 2.0] */
  temperature: number;
  /** Top-K 截断数量（1 ~ 12） */
  topK: number;
  /** Top-P (Nucleus) 累计概率阈值（0.05 ~ 1.0） */
  topP: number;
  /** Min-P 相对峰值概率阈值（0.0 ~ 0.5） */
  minP: number;
}

export interface SampledTokenRow {
  rank: number;
  token: string;
  note: string;
  rawLogit: number;
  scaledLogit: number;
  /** 仅温度缩放后（截断前）的 Softmax 概率 */
  rawProb: number;
  /** 累计概率（截断前） */
  cumulativeRawProb: number;
  /** 截断重归一化后的最终采样概率（被剔除则为 0） */
  finalProb: number;
  status: TokenFilterStatus;
  isHallucination: boolean;
}

export interface SamplingAnalysisResult {
  preset: SamplingPreset;
  rows: SampledTokenRow[];
  /** Min-P 生效绝对概率门槛 = minP * max(rawProb) */
  minPThresholdProb: number;
  keptCount: number;
  prunedCount: number;
  /** 被截断剔除的长尾总概率质量（0~1） */
  prunedTailMass: number;
  /** 截断前香农熵 H_raw(p)（bits） */
  rawEntropyBits: number;
  /** 截断重归一化后香农熵 H_final(p)（bits） */
  finalEntropyBits: number;
  /** 有效困惑度 PPL = 2^H_final */
  effectivePerplexity: number;
  /** 截断前幻觉长尾词总概率（0~1） */
  rawHallucinationProb: number;
  /** 截断后幻觉长尾词总概率（0~1） */
  finalHallucinationProb: number;
}

function shannonEntropyBits(probs: number[]): number {
  let h = 0;
  for (let i = 0; i < probs.length; i += 1) {
    const p = probs[i];
    if (p > 1e-12) {
      h -= p * Math.log2(p);
    }
  }
  return Math.max(0, h);
}

export function analyzeSamplingDistribution(input: SamplingInput): SamplingAnalysisResult {
  const preset =
    SAMPLING_PRESETS.find((p) => p.id === input.presetId) ?? SAMPLING_PRESETS[0];
  const temperature = Math.max(0.05, Math.min(2.0, input.temperature));
  const topK = Math.max(1, Math.min(preset.candidates.length, Math.round(input.topK)));
  const topP = Math.max(0.05, Math.min(1.0, input.topP));
  const minP = Math.max(0.0, Math.min(0.5, input.minP));

  // 1. 温度缩放 + 数值稳定 Softmax
  const scaled = preset.candidates.map((c) => ({
    ...c,
    scaledLogit: c.logit / temperature,
  }));
  const maxScaled = Math.max(...scaled.map((c) => c.scaledLogit));
  const exps = scaled.map((c) => Math.exp(c.scaledLogit - maxScaled));
  const expSum = exps.reduce((a, b) => a + b, 0);

  const sorted = scaled
    .map((c, idx) => ({
      ...c,
      rawProb: expSum > 0 ? exps[idx] / expSum : 0,
    }))
    .sort((a, b) => b.rawProb - a.rawProb);

  const maxRawProb = sorted[0]?.rawProb ?? 0;
  const minPThresholdProb = minP * maxRawProb;

  // 2. 依次应用 Top-K → Top-P (Nucleus) → Min-P，记录精确剔除原因（永远至少保留 Rank 1）
  let cumulativeBefore = 0;
  let nucleusCutoffHit = false;

  const preliminary = sorted.map((item, idx) => {
    const rank = idx + 1;
    const cumAfter = cumulativeBefore + item.rawProb;
    let status: TokenFilterStatus = 'kept';

    if (rank > 1) {
      if (rank > topK) {
        status = 'filtered-topk';
      } else if (nucleusCutoffHit) {
        status = 'filtered-topp';
      } else if (minP > 0 && item.rawProb < minPThresholdProb) {
        status = 'filtered-minp';
      }
    }

    // Top-P 核心语义：保留累计概率首次达到或超过 topP 的最小前缀
    if (cumAfter >= topP - 1e-9) {
      nucleusCutoffHit = true;
    }
    cumulativeBefore = cumAfter;

    return {
      rank,
      token: item.token,
      note: item.note,
      rawLogit: item.logit,
      scaledLogit: item.scaledLogit,
      rawProb: item.rawProb,
      cumulativeRawProb: cumAfter,
      status,
      isHallucination: Boolean(item.isHallucination),
    };
  });

  // 3. 保留集重归一化
  const keptProbSum = preliminary.reduce(
    (acc, r) => (r.status === 'kept' ? acc + r.rawProb : acc),
    0,
  );

  const rows: SampledTokenRow[] = preliminary.map((r) => ({
    ...r,
    finalProb: r.status === 'kept' && keptProbSum > 0 ? r.rawProb / keptProbSum : 0,
  }));

  const keptCount = rows.filter((r) => r.status === 'kept').length;
  const prunedCount = rows.length - keptCount;
  const prunedTailMass = Math.max(0, Math.min(1, 1 - keptProbSum));

  const rawEntropyBits = shannonEntropyBits(rows.map((r) => r.rawProb));
  const finalEntropyBits = shannonEntropyBits(rows.map((r) => r.finalProb));
  const effectivePerplexity = Math.pow(2, finalEntropyBits);

  const rawHallucinationProb = rows.reduce(
    (acc, r) => (r.isHallucination ? acc + r.rawProb : acc),
    0,
  );
  const finalHallucinationProb = rows.reduce(
    (acc, r) => (r.isHallucination ? acc + r.finalProb : acc),
    0,
  );

  return {
    preset,
    rows,
    minPThresholdProb,
    keptCount,
    prunedCount,
    prunedTailMass,
    rawEntropyBits,
    finalEntropyBits,
    effectivePerplexity,
    rawHallucinationProb,
    finalHallucinationProb,
  };
}

// ============================================================================
// 透镜 5：注意力掩码拓扑与 DeepSeek MLA 低秩潜空间压缩显微镜
// ============================================================================

export type AttentionMaskMode = 'causal' | 'swa' | 'streaming-sink' | 'prefix-lm';

export interface AttentionMaskModeMeta {
  id: AttentionMaskMode;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  kvComplexity: string;
}

export const ATTENTION_MASK_MODES: AttentionMaskModeMeta[] = [
  {
    id: 'causal',
    label: '标准全因果 (Causal Mask)',
    shortLabel: 'Causal',
    badge: 'O(L²) 全下三角',
    description: '每个 Query 关注全部历史 Key（k ≤ q），KV Cache 随序列长度线性膨胀。',
    kvComplexity: 'O(L)',
  },
  {
    id: 'swa',
    label: '局部滑窗 (Sliding Window SWA)',
    shortLabel: 'SWA',
    badge: '固定窗口 W',
    description: 'Mistral / Gemma 风格：仅保留最近 W 个历史槽位，丢弃早期 Token 与首词锚点。',
    kvComplexity: 'O(W)',
  },
  {
    id: 'streaming-sink',
    label: 'StreamingLLM Attention Sink',
    shortLabel: 'Attention Sink',
    badge: '首词锚点 S + 滑窗 W',
    description: '永久锁定前 S 个起始 Token（如 <bos>）承接 Softmax 溢出权重，配合滑窗实现无限流式稳定推理。',
    kvComplexity: 'O(S + W)',
  },
  {
    id: 'prefix-lm',
    label: 'Prefix-LM 双向前缀',
    shortLabel: 'Prefix-LM',
    badge: '前 P 双向 + 后缀因果',
    description: '前 P 个提示词/视觉 Token 内部双向全互见，生成区后缀保持标准因果掩码。',
    kvComplexity: 'O(L) · 双向前缀',
  },
];

export const ATTENTION_SAMPLE_TOKENS: string[] = [
  '<bos>',
  'DeepSeek',
  'MLA',
  '将',
  'KV',
  '压缩',
  '至',
  '低秩',
  '潜空间',
  '并',
  '解耦',
  'RoPE',
];

// 每个样板词元的低维语义方向向量，用于生成逼真且确定性的 Query→Key 语义亲和峰
const TOKEN_SEMANTIC_VECS: number[][] = [
  [0.2, 0.2, 0.2, 0.2], // <bos>
  [0.95, 0.45, 0.1, 0.2], // DeepSeek
  [0.9, 0.85, 0.2, 0.3], // MLA
  [0.15, 0.35, 0.55, 0.2], // 将
  [0.45, 0.95, 0.3, 0.25], // KV
  [0.35, 0.85, 0.8, 0.15], // 压缩
  [0.15, 0.3, 0.65, 0.25], // 至
  [0.5, 0.75, 0.9, 0.2], // 低秩
  [0.55, 0.8, 0.95, 0.3], // 潜空间
  [0.2, 0.25, 0.4, 0.6], // 并
  [0.35, 0.3, 0.45, 0.95], // 解耦
  [0.55, 0.35, 0.3, 0.98], // RoPE
];

export interface AttentionMaskInput {
  mode: AttentionMaskMode;
  /** 局部滑窗宽度 W（2 ~ 8，应用于 swa 与 streaming-sink） */
  windowSize: number;
  /** Attention Sink 锚定首词数 S（1 ~ 4，应用于 streaming-sink） */
  sinkTokens: number;
  /** Prefix-LM 双向前缀长度 P（2 ~ 8，应用于 prefix-lm） */
  prefixLength: number;
}

export interface AttentionCell {
  q: number;
  k: number;
  queryToken: string;
  keyToken: string;
  allowed: boolean;
  /** 归一化后的注意力权重 ∈ [0, 1]，掩码屏蔽处恒为 0 */
  weight: number;
  /** 是否属于 Attention Sink 首词锚点槽位 */
  isSinkSlot: boolean;
  /** 是否属于 Prefix-LM 上三角双向额外可见槽位（k > q 且都在前缀内） */
  isPrefixBidirectional: boolean;
}

export interface AttentionRowStat {
  q: number;
  token: string;
  visibleKvSlots: number;
  sinkMass: number;
  entropyBits: number;
  topKeyIndex: number;
  topKeyToken: string;
  topKeyWeight: number;
}

export interface AttentionMaskAnalysis {
  mode: AttentionMaskMode;
  modeMeta: AttentionMaskModeMeta;
  seqLen: number;
  tokens: string[];
  windowSize: number;
  sinkTokens: number;
  prefixLength: number;
  cells: AttentionCell[][];
  rowStats: AttentionRowStat[];
  activeEdges: number;
  causalEdges: number;
  totalPairs: number;
  densityPct: number;
  /** 相比标准全因果掩码节省的 KV 注意力计算边占比（Prefix-LM 因上三角双向会为负值） */
  kvEdgeSavingsVsCausalPct: number;
  /** 最后一个生成步（q = seqLen - 1）实际需读取的有效 KV 槽位数 */
  lastTokenKvSlots: number;
  /** 长序列渐近单步 KV 缓存上限说明 */
  asymptoticKvSlotsLabel: string;
  /** 全体 Query 分配给前 S 个首词锚点的平均注意力质量（%） */
  avgSinkMassPct: number;
}

function semanticDot(q: number, k: number): number {
  const a = TOKEN_SEMANTIC_VECS[q] ?? [0.25, 0.25, 0.25, 0.25];
  const b = TOKEN_SEMANTIC_VECS[k] ?? [0.25, 0.25, 0.25, 0.25];
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    sum += a[i] * b[i];
  }
  return sum;
}

export function analyzeAttentionMask(input: AttentionMaskInput): AttentionMaskAnalysis {
  const tokens = ATTENTION_SAMPLE_TOKENS;
  const seqLen = tokens.length;
  const windowSize = Math.max(2, Math.min(8, Math.round(input.windowSize)));
  const sinkTokens = Math.max(1, Math.min(4, Math.round(input.sinkTokens)));
  const prefixLength = Math.max(2, Math.min(8, Math.round(input.prefixLength)));
  const modeMeta =
    ATTENTION_MASK_MODES.find((m) => m.id === input.mode) ?? ATTENTION_MASK_MODES[0];

  const cells: AttentionCell[][] = [];
  const rowStats: AttentionRowStat[] = [];
  let activeEdges = 0;
  let sinkMassSum = 0;

  for (let q = 0; q < seqLen; q += 1) {
    const allowedFlags: boolean[] = [];
    const rawLogits: number[] = [];

    for (let k = 0; k < seqLen; k += 1) {
      let allowed = false;
      if (input.mode === 'causal') {
        allowed = k <= q;
      } else if (input.mode === 'swa') {
        allowed = k <= q && q - k < windowSize;
      } else if (input.mode === 'streaming-sink') {
        allowed = k <= q && (k < sinkTokens || q - k < windowSize);
      } else {
        // prefix-lm：前缀内部双向全互见，后缀全因果可见前缀及历史后缀
        allowed = (q < prefixLength && k < prefixLength) || k <= q;
      }
      allowedFlags.push(allowed);

      if (!allowed) {
        rawLogits.push(Number.NEGATIVE_INFINITY);
      } else {
        const dist = Math.abs(q - k);
        // 局部近距衰减 + 语义亲和 + 真实 Transformer 的 Attention Sink 首词吸引峰
        let logit = -0.3 * dist + 0.92 * semanticDot(q, k);
        if (k === 0) {
          logit += 1.45;
        } else if (k < sinkTokens && input.mode === 'streaming-sink') {
          logit += 0.55;
        }
        if (q === k) {
          logit += 0.45;
        }
        if (input.mode === 'prefix-lm' && q < prefixLength && k < prefixLength && k > q) {
          logit += 0.35;
        }
        rawLogits.push(logit);
      }
    }

    // 数值稳定行 Softmax（严格保证每行允许槽位权重和为 1.0）
    let maxLogit = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < seqLen; k += 1) {
      if (allowedFlags[k] && rawLogits[k] > maxLogit) {
        maxLogit = rawLogits[k];
      }
    }
    const exps: number[] = new Array(seqLen).fill(0);
    let expSum = 0;
    for (let k = 0; k < seqLen; k += 1) {
      if (allowedFlags[k]) {
        const e = Math.exp(rawLogits[k] - maxLogit);
        exps[k] = e;
        expSum += e;
      }
    }

    const rowCells: AttentionCell[] = [];
    const rowProbs: number[] = [];
    let visibleKvSlots = 0;
    let sinkMass = 0;
    let topKeyIndex = 0;
    let topKeyWeight = -1;

    for (let k = 0; k < seqLen; k += 1) {
      const allowed = allowedFlags[k];
      const weight = allowed && expSum > 0 ? exps[k] / expSum : 0;
      if (allowed) {
        visibleKvSlots += 1;
        activeEdges += 1;
      }
      const isSinkSlot = allowed && k < sinkTokens;
      if (isSinkSlot) {
        sinkMass += weight;
      }
      const isPrefixBidirectional =
        input.mode === 'prefix-lm' && q < prefixLength && k < prefixLength && k > q;

      if (weight > topKeyWeight) {
        topKeyWeight = weight;
        topKeyIndex = k;
      }
      rowProbs.push(weight);
      rowCells.push({
        q,
        k,
        queryToken: tokens[q],
        keyToken: tokens[k],
        allowed,
        weight,
        isSinkSlot,
        isPrefixBidirectional,
      });
    }

    sinkMassSum += sinkMass;
    cells.push(rowCells);
    rowStats.push({
      q,
      token: tokens[q],
      visibleKvSlots,
      sinkMass,
      entropyBits: shannonEntropyBits(rowProbs),
      topKeyIndex,
      topKeyToken: tokens[topKeyIndex] ?? tokens[0],
      topKeyWeight: Math.max(0, topKeyWeight),
    });
  }

  const totalPairs = seqLen * seqLen;
  const causalEdges = (seqLen * (seqLen + 1)) / 2;
  const densityPct = (activeEdges / totalPairs) * 100;
  const kvEdgeSavingsVsCausalPct = ((causalEdges - activeEdges) / causalEdges) * 100;
  const lastTokenKvSlots = rowStats[seqLen - 1]?.visibleKvSlots ?? 0;

  const asymptoticKvSlotsLabel =
    input.mode === 'swa'
      ? `恒定 ${windowSize} 槽（O(W)）`
      : input.mode === 'streaming-sink'
      ? `恒定 ${sinkTokens + windowSize} 槽（S=${sinkTokens} + W=${windowSize}）`
      : input.mode === 'prefix-lm'
      ? `全序列 L 槽（含 P=${prefixLength} 双向前缀）`
      : '全序列 L 槽（随长度线性增长）';

  return {
    mode: input.mode,
    modeMeta,
    seqLen,
    tokens,
    windowSize,
    sinkTokens,
    prefixLength,
    cells,
    rowStats,
    activeEdges,
    causalEdges,
    totalPairs,
    densityPct,
    kvEdgeSavingsVsCausalPct,
    lastTokenKvSlots,
    asymptoticKvSlotsLabel,
    avgSinkMassPct: (sinkMassSum / seqLen) * 100,
  };
}

export type MlaPresetId =
  | 'deepseek-v41'
  | 'kimi-k31-pro'
  | 'qwen4-35b-a3b'
  | 'llama4-maverick-ref';

export interface MlaCompareInput {
  /** 注意力总头数 n_h（16 ~ 128） */
  numHeads: number;
  /** 单头维度 d_h（64 ~ 128） */
  headDim: number;
  /** GQA 键值头数 n_kv（1 ~ 32，不超过 numHeads） */
  gqaKvHeads: number;
  /** DeepSeek MLA 联合低秩潜空间维度 d_c（128 ~ 1024，默认 512） */
  kvLoraRank: number;
  /** 解耦 RoPE 共享 Key 维度 d_h^R（32 ~ 128，默认 64） */
  ropeHeadDim: number;
  /** Transformer 层数（用于估算整模型上下文 KV 显存） */
  numLayers: number;
  /** 上下文长度（Token 数） */
  contextLength: number;
}

export interface MlaPreset {
  id: MlaPresetId;
  label: string;
  badge: string;
  config: MlaCompareInput;
}

export const MLA_PRESETS: MlaPreset[] = [
  {
    id: 'deepseek-v41',
    label: 'DeepSeek-V4.1 (671B MLA)',
    badge: '128头 · d_c=512 + d_R=64',
    config: {
      numHeads: 128,
      headDim: 128,
      gqaKvHeads: 8,
      kvLoraRank: 512,
      ropeHeadDim: 64,
      numLayers: 61,
      contextLength: 131072,
    },
  },
  {
    id: 'kimi-k31-pro',
    label: 'Kimi K3.1 Pro (MLA 超长上下文)',
    badge: '64头 · 256K 超长潜空间',
    config: {
      numHeads: 64,
      headDim: 128,
      gqaKvHeads: 8,
      kvLoraRank: 512,
      ropeHeadDim: 64,
      numLayers: 61,
      contextLength: 262144,
    },
  },
  {
    id: 'qwen4-35b-a3b',
    label: 'Qwen4-35B-A3B (GQA-4 对比)',
    badge: '32头 GQA-4 vs MLA 改造',
    config: {
      numHeads: 32,
      headDim: 128,
      gqaKvHeads: 4,
      kvLoraRank: 512,
      ropeHeadDim: 64,
      numLayers: 48,
      contextLength: 131072,
    },
  },
  {
    id: 'llama4-maverick-ref',
    label: 'Llama-4 70B/Maverick 参照',
    badge: '64头 GQA-8 vs MLA 改造',
    config: {
      numHeads: 64,
      headDim: 128,
      gqaKvHeads: 8,
      kvLoraRank: 512,
      ropeHeadDim: 64,
      numLayers: 80,
      contextLength: 131072,
    },
  },
];

export interface MlaArchComparison {
  id: 'mha' | 'gqa' | 'mla';
  label: string;
  formula: string;
  elementsPerTokenPerLayer: number;
  /** 单并发在当前层数与上下文长度下的 BF16（2B）总 KV 显存（GB） */
  kvCacheBf16Gb: number;
  /** FP8（1B）量化后总 KV 显存（GB） */
  kvCacheFp8Gb: number;
  /** 相比 MHA 的压缩倍率（MHA = 1.0×） */
  compressionVsMha: number;
  /** 相比 MHA 节省的 KV 显存比例（%） */
  savingsVsMhaPct: number;
  accentColor: string;
  absorptionNote: string;
}

export interface MlaCompressionAnalysis {
  input: MlaCompareInput;
  architectures: MlaArchComparison[];
  mha: MlaArchComparison;
  gqa: MlaArchComparison;
  mla: MlaArchComparison;
  /** MLA 相比 MHA 的每 Token 缓存压缩倍率 */
  mlaVsMhaRatio: number;
  /** MLA 相比 GQA 的每 Token 缓存压缩倍率 */
  mlaVsGqaRatio: number;
  /** MLA 等效于多少个传统 GQA KV 头（(d_c + d_h^R) / (2 * d_h)） */
  equivalentGqaKvHeads: number;
  /** 矩阵吸收（Matrix Absorption）推理阶段避免物化完整 K/V 的 HBM 读带宽减免倍率 */
  matrixAbsorptionHbmReductionRatio: number;
}

export function analyzeMlaCompression(raw: MlaCompareInput): MlaCompressionAnalysis {
  const numHeads = Math.max(4, Math.min(128, Math.round(raw.numHeads)));
  const headDim = Math.max(32, Math.min(256, Math.round(raw.headDim)));
  const gqaKvHeads = Math.max(1, Math.min(numHeads, Math.round(raw.gqaKvHeads)));
  const kvLoraRank = Math.max(64, Math.min(2048, Math.round(raw.kvLoraRank)));
  const ropeHeadDim = Math.max(16, Math.min(128, Math.round(raw.ropeHeadDim)));
  const numLayers = Math.max(1, Math.min(160, Math.round(raw.numLayers)));
  const contextLength = Math.max(1024, Math.min(1048576, Math.round(raw.contextLength)));

  const input: MlaCompareInput = {
    numHeads,
    headDim,
    gqaKvHeads,
    kvLoraRank,
    ropeHeadDim,
    numLayers,
    contextLength,
  };

  const mhaElems = 2 * numHeads * headDim;
  const gqaElems = 2 * gqaKvHeads * headDim;
  const mlaElems = kvLoraRank + ropeHeadDim;

  const toGb = (elems: number, bytesPerElem: number) =>
    (elems * numLayers * contextLength * bytesPerElem) / (1024 * 1024 * 1024);

  const mha: MlaArchComparison = {
    id: 'mha',
    label: '标准多头注意力 (MHA)',
    formula: `2 × n_h(${numHeads}) × d_h(${headDim})`,
    elementsPerTokenPerLayer: mhaElems,
    kvCacheBf16Gb: toGb(mhaElems, 2),
    kvCacheFp8Gb: toGb(mhaElems, 1),
    compressionVsMha: 1,
    savingsVsMhaPct: 0,
    accentColor: '#e11d48',
    absorptionNote: '每头独立缓存完整 K/V，表达力强但长上下文 HBM 带宽与容量双爆炸。',
  };

  const gqa: MlaArchComparison = {
    id: 'gqa',
    label: `分组查询注意力 (GQA-${gqaKvHeads})`,
    formula: `2 × n_kv(${gqaKvHeads}) × d_h(${headDim})`,
    elementsPerTokenPerLayer: gqaElems,
    kvCacheBf16Gb: toGb(gqaElems, 2),
    kvCacheFp8Gb: toGb(gqaElems, 1),
    compressionVsMha: mhaElems / gqaElems,
    savingsVsMhaPct: ((mhaElems - gqaElems) / mhaElems) * 100,
    accentColor: '#f59e0b',
    absorptionNote: '多 Query 头硬共享同一组 K/V 头，压缩率受限于头数分组且损失低秩跨头表达。',
  };

  const mla: MlaArchComparison = {
    id: 'mla',
    label: 'DeepSeek MLA 低秩潜空间',
    formula: `d_c(${kvLoraRank}) + d_h^R(${ropeHeadDim})`,
    elementsPerTokenPerLayer: mlaElems,
    kvCacheBf16Gb: toGb(mlaElems, 2),
    kvCacheFp8Gb: toGb(mlaElems, 1),
    compressionVsMha: mhaElems / mlaElems,
    savingsVsMhaPct: ((mhaElems - mlaElems) / mhaElems) * 100,
    accentColor: '#0284c7',
    absorptionNote:
      '缓存联合潜向量 c_t^{KV} 与解耦 RoPE 键 k_t^R；Decode 时把 W^{UK} 吸收进 Q 投影、W^{UV} 吸收进 W^O，免解压直算！',
  };

  return {
    input,
    architectures: [mha, gqa, mla],
    mha,
    gqa,
    mla,
    mlaVsMhaRatio: mhaElems / mlaElems,
    mlaVsGqaRatio: gqaElems / mlaElems,
    equivalentGqaKvHeads: mlaElems / (2 * headDim),
    matrixAbsorptionHbmReductionRatio: mhaElems / mlaElems,
  };
}

// ============================================================================
// 透镜 6：大模型低精度数值格式位级解剖仪（FP32 / BF16 / FP16 / FP8-E4M3 / E5M2 / NF4）
// ============================================================================

export type FloatFormatId = 'fp32' | 'bf16' | 'fp16' | 'fp8-e4m3' | 'fp8-e5m2' | 'nf4';
export type FloatQuantStatus = 'normal' | 'subnormal' | 'zero' | 'underflow' | 'overflow' | 'nan';
export type PrecisionPresetId =
  | 'fp16-max'
  | 'e4m3-max'
  | 'e5m2-max'
  | 'grad-underflow'
  | 'pi'
  | 'fp16-overflow';

export interface PrecisionPreset {
  id: PrecisionPresetId;
  label: string;
  valueLabel: string;
  value: number;
  highlight: string;
}

export const PRECISION_PRESETS: PrecisionPreset[] = [
  {
    id: 'fp16-max',
    label: 'FP16 上溢临界',
    valueLabel: '65504',
    value: 65504,
    highlight: 'FP16 精确最大有限值；E5M2 直接上溢 +Inf，E4M3 严重超限，BF16 舍入至 65536 不溢出。',
  },
  {
    id: 'e4m3-max',
    label: 'E4M3 最大值',
    valueLabel: '448',
    value: 448,
    highlight: 'OCP FP8 E4M3FN 最大有限值（0 1111 110），因取消 Inf 位将 e=15,m=0..6 全部让给数值动态范围。',
  },
  {
    id: 'e5m2-max',
    label: 'E5M2 最大值',
    valueLabel: '57344',
    value: 57344,
    highlight: 'OCP FP8 E5M2 最大有限值（0 11110 11），动态范围对齐 FP16，适合承接大跨度反向梯度。',
  },
  {
    id: 'grad-underflow',
    label: '梯度下溢值',
    valueLabel: '1e-5',
    value: 1e-5,
    highlight: '反向传播小梯度典型量级：E4M3 直接归零下溢（100% 误差），FP16/E5M2 退化为次正规数，BF16 仍处正规区。',
  },
  {
    id: 'pi',
    label: '圆周率 π',
    valueLabel: '3.14159',
    value: Math.PI,
    highlight: '观察尾数位宽对前向激活精度的影响：E4M3（3 位尾数→3.25）误差显著低于 E5M2（2 位尾数→3.00）。',
  },
  {
    id: 'fp16-overflow',
    label: 'FP16 上溢触发',
    valueLabel: '70000',
    value: 70000,
    highlight: '超过 65504 立即击穿 FP16 与 FP8 形成 +Inf 梯度爆炸，仅 FP32/BF16 的 8 位指数稳稳接住。',
  },
];

// 官方 QLoRA (Dettmers et al., 2023) 16 档标准正态分位点 NF4 码表（精确包含 0.0）
export const NF4_QUANT_TABLE: readonly number[] = [
  -1.0,
  -0.6961928009986877,
  -0.5250730514526367,
  -0.39491748809814453,
  -0.28444138169288635,
  -0.18477343022823334,
  -0.09105003625154495,
  0.0,
  0.07958029955625534,
  0.16093020141124725,
  0.24611230194568634,
  0.33791524171829224,
  0.44070982933044434,
  0.5626170039176941,
  0.7229568362236023,
  1.0,
];

interface FormatSpec {
  id: FloatFormatId;
  name: string;
  shortName: string;
  totalBits: number;
  signBits: number;
  expBits: number;
  mantBits: number;
  expBias: number;
  maxFinite: number;
  minNormal: number;
  minSubnormal: number;
  hasInf: boolean;
  engineeringRole: string;
}

const FLOAT_FORMAT_SPECS: Record<FloatFormatId, FormatSpec> = {
  fp32: {
    id: 'fp32',
    name: 'FP32 (IEEE binary32)',
    shortName: 'FP32',
    totalBits: 32,
    signBits: 1,
    expBits: 8,
    mantBits: 23,
    expBias: 127,
    maxFinite: 3.4028234663852886e38,
    minNormal: Math.pow(2, -126),
    minSubnormal: Math.pow(2, -149),
    hasInf: true,
    engineeringRole: '主权重 Master Weight 与优化器状态金标准（1+8+23）',
  },
  bf16: {
    id: 'bf16',
    name: 'BF16 (bfloat16)',
    shortName: 'BF16',
    totalBits: 16,
    signBits: 1,
    expBits: 8,
    mantBits: 7,
    expBias: 127,
    maxFinite: 3.3895313892515355e38,
    minNormal: Math.pow(2, -126),
    minSubnormal: Math.pow(2, -133),
    hasInf: true,
    engineeringRole: '与 FP32 同指数范围，免 Loss Scaling 的现代 LLM 训练主力（1+8+7）',
  },
  fp16: {
    id: 'fp16',
    name: 'FP16 (IEEE binary16)',
    shortName: 'FP16',
    totalBits: 16,
    signBits: 1,
    expBits: 5,
    mantBits: 10,
    expBias: 15,
    maxFinite: 65504,
    minNormal: Math.pow(2, -14),
    minSubnormal: Math.pow(2, -24),
    hasInf: true,
    engineeringRole: '尾数精度高于 BF16，但 >65504 即上溢 Inf、小梯度易进次正规区（1+5+10）',
  },
  'fp8-e4m3': {
    id: 'fp8-e4m3',
    name: 'FP8 (OCP E4M3FN)',
    shortName: 'FP8-E4M3',
    totalBits: 8,
    signBits: 1,
    expBits: 4,
    mantBits: 3,
    expBias: 7,
    maxFinite: 448,
    minNormal: Math.pow(2, -6),
    minSubnormal: Math.pow(2, -9),
    hasInf: false,
    engineeringRole: 'DeepSeek-V3/V4 前向激活与权重首选：3 位尾数精度更高，配合 1×128 / 128×128 分块缩放（1+4+3）',
  },
  'fp8-e5m2': {
    id: 'fp8-e5m2',
    name: 'FP8 (OCP E5M2)',
    shortName: 'FP8-E5M2',
    totalBits: 8,
    signBits: 1,
    expBits: 5,
    mantBits: 2,
    expBias: 15,
    maxFinite: 57344,
    minNormal: Math.pow(2, -14),
    minSubnormal: Math.pow(2, -16),
    hasInf: true,
    engineeringRole: '传统 FP8 反向梯度格式：5 位指数对齐 FP16 动态范围（±57344），但仅 2 位尾数（1+5+2）',
  },
  nf4: {
    id: 'nf4',
    name: 'NF4 (4-bit NormalFloat)',
    shortName: 'NF4',
    totalBits: 4,
    signBits: 0,
    expBits: 0,
    mantBits: 4,
    expBias: 0,
    maxFinite: 1.0,
    minNormal: 0.07958029955625534,
    minSubnormal: 0.07958029955625534,
    hasInf: false,
    engineeringRole: 'QLoRA 信息论最优 4-bit 权重量化：按 N(0,1) 分位点非均匀布点，需绑定 Block Absmax 缩放',
  },
};

export interface FloatBitCell {
  /** 从最高位 MSB 开始的位序号（0 .. totalBits - 1） */
  index: number;
  bit: 0 | 1;
  role: 'sign' | 'exponent' | 'mantissa' | 'nf4-code';
  label: string;
}

export interface FormatDissection {
  formatId: FloatFormatId;
  name: string;
  shortName: string;
  totalBits: number;
  signBits: number;
  expBits: number;
  mantBits: number;
  expBias: number;
  maxFinite: number;
  minNormal: number;
  minSubnormal: number;
  hasInf: boolean;
  /** 无符号整数位表示 */
  rawBits: number;
  bitCells: FloatBitCell[];
  bitStringGrouped: string;
  hexString: string;
  decodedValue: number;
  absError: number;
  /** 相对量化误差（%，Overflow/Inf 为 Infinity） */
  relErrorPct: number;
  status: FloatQuantStatus;
  alertMessage: string;
  engineeringRole: string;
  /** 指数段无符号值（NF4 为码表索引） */
  expRaw: number;
  /** 尾数段无符号值（NF4 为码表索引） */
  mantRaw: number;
  signBit: 0 | 1;
}

export interface PrecisionAnalysisResult {
  inputValue: number;
  nf4BlockScale: number;
  fp32: FormatDissection;
  /** 并排对比的 5 种大模型低精度格式：BF16 / FP16 / FP8-E4M3 / FP8-E5M2 / NF4 */
  lowPrecisionFormats: FormatDissection[];
  /** 含 FP32 在内的全部 6 种格式 */
  allFormats: FormatDissection[];
  deepseekInsight: string;
}

const f32Buf = new ArrayBuffer(4);
const f32View = new DataView(f32Buf);

function float32ToBits(value: number): number {
  f32View.setFloat32(0, value, false);
  return f32View.getUint32(0, false);
}

function bitsToFloat32(bits: number): number {
  f32View.setUint32(0, bits >>> 0, false);
  return f32View.getFloat32(0, false);
}

function roundToNearestEven(x: number): number {
  const floored = Math.floor(x);
  const frac = x - floored;
  if (frac > 0.5) return floored + 1;
  if (frac < 0.5) return floored;
  return floored % 2 === 1 ? floored + 1 : floored;
}

function buildBitCells(spec: FormatSpec, rawBits: number): {
  bitCells: FloatBitCell[];
  bitStringGrouped: string;
  hexString: string;
  signBit: 0 | 1;
  expRaw: number;
  mantRaw: number;
} {
  const bitCells: FloatBitCell[] = [];
  const total = spec.totalBits;
  const uBits = rawBits >>> 0;

  if (spec.id === 'nf4') {
    let str = '';
    for (let i = 0; i < 4; i += 1) {
      const bit = ((uBits >>> (3 - i)) & 1) as 0 | 1;
      str += String(bit);
      bitCells.push({
        index: i,
        bit,
        role: 'nf4-code',
        label: `NF4[${3 - i}]`,
      });
    }
    return {
      bitCells,
      bitStringGrouped: str,
      hexString: `0x${(uBits & 0xf).toString(16).toUpperCase()}`,
      signBit: ((uBits >>> 3) & 1) as 0 | 1,
      expRaw: uBits & 0xf,
      mantRaw: uBits & 0xf,
    };
  }

  let sStr = '';
  let eStr = '';
  let mStr = '';
  for (let i = 0; i < total; i += 1) {
    const shift = total - 1 - i;
    const bit = ((uBits >>> shift) & 1) as 0 | 1;
    if (i < spec.signBits) {
      sStr += String(bit);
      bitCells.push({ index: i, bit, role: 'sign', label: 'Sign' });
    } else if (i < spec.signBits + spec.expBits) {
      const eIdx = spec.expBits - 1 - (i - spec.signBits);
      eStr += String(bit);
      bitCells.push({ index: i, bit, role: 'exponent', label: `E${eIdx}` });
    } else {
      const mIdx = spec.mantBits - 1 - (i - spec.signBits - spec.expBits);
      mStr += String(bit);
      bitCells.push({ index: i, bit, role: 'mantissa', label: `M${mIdx}` });
    }
  }

  const signBit = ((uBits >>> (total - 1)) & 1) as 0 | 1;
  const expMask = (1 << spec.expBits) - 1;
  const mantMask = (1 << spec.mantBits) - 1;
  const expRaw = (uBits >>> spec.mantBits) & expMask;
  const mantRaw = uBits & mantMask;
  const hexWidth = Math.ceil(total / 4);

  return {
    bitCells,
    bitStringGrouped: `${sStr} ${eStr} ${mStr}`,
    hexString: `0x${uBits.toString(16).toUpperCase().padStart(hexWidth, '0')}`,
    signBit,
    expRaw,
    mantRaw,
  };
}

export function decodeFormatBits(
  formatId: FloatFormatId,
  rawBits: number,
  nf4BlockScale = 1.0,
): number {
  const uBits = rawBits >>> 0;
  if (formatId === 'fp32') {
    return bitsToFloat32(uBits);
  }
  if (formatId === 'bf16') {
    return bitsToFloat32(((uBits & 0xffff) << 16) >>> 0);
  }
  if (formatId === 'nf4') {
    const scale = Math.max(1e-6, Math.abs(nf4BlockScale));
    return NF4_QUANT_TABLE[uBits & 0xf] * scale;
  }

  const spec = FLOAT_FORMAT_SPECS[formatId];
  const sign = (uBits >>> (spec.totalBits - 1)) & 1;
  const expMask = (1 << spec.expBits) - 1;
  const mantMask = (1 << spec.mantBits) - 1;
  const exp = (uBits >>> spec.mantBits) & expMask;
  const mant = uBits & mantMask;
  const signFactor = sign ? -1 : 1;

  if (formatId === 'fp8-e4m3') {
    // OCP E4M3FN：无 Infinity，仅 e=15, m=7 为 NaN
    if (exp === expMask && mant === mantMask) return Number.NaN;
    if (exp === 0) {
      if (mant === 0) return sign ? -0 : 0;
      return signFactor * Math.pow(2, 1 - spec.expBias) * (mant / (1 << spec.mantBits));
    }
    return signFactor * Math.pow(2, exp - spec.expBias) * (1 + mant / (1 << spec.mantBits));
  }

  // IEEE 风格（FP16 与 FP8-E5M2）
  if (exp === expMask) {
    return mant === 0 ? (sign ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY) : Number.NaN;
  }
  if (exp === 0) {
    if (mant === 0) return sign ? -0 : 0;
    return signFactor * Math.pow(2, 1 - spec.expBias) * (mant / (1 << spec.mantBits));
  }
  return signFactor * Math.pow(2, exp - spec.expBias) * (1 + mant / (1 << spec.mantBits));
}

function computeRelErrorPct(inputValue: number, decodedValue: number): {
  absError: number;
  relErrorPct: number;
} {
  if (Number.isNaN(inputValue) && Number.isNaN(decodedValue)) {
    return { absError: 0, relErrorPct: 0 };
  }
  if (Number.isNaN(inputValue) || Number.isNaN(decodedValue)) {
    return { absError: Number.POSITIVE_INFINITY, relErrorPct: Number.POSITIVE_INFINITY };
  }
  if (!Number.isFinite(inputValue) || !Number.isFinite(decodedValue)) {
    if (inputValue === decodedValue) {
      return { absError: 0, relErrorPct: 0 };
    }
    return { absError: Number.POSITIVE_INFINITY, relErrorPct: Number.POSITIVE_INFINITY };
  }
  const absError = Math.abs(decodedValue - inputValue);
  if (inputValue === 0) {
    return { absError, relErrorPct: absError === 0 ? 0 : Number.POSITIVE_INFINITY };
  }
  return {
    absError,
    relErrorPct: (absError / Math.abs(inputValue)) * 100,
  };
}

export function encodeFloatFormat(
  value: number,
  formatId: FloatFormatId,
  nf4BlockScale = 1.0,
): FormatDissection {
  const spec = FLOAT_FORMAT_SPECS[formatId];
  const scale = Math.max(1e-6, Math.abs(nf4BlockScale));
  let rawBits = 0;
  let status: FloatQuantStatus = 'normal';
  let alertMessage = '正规精度区间内（Normal）';

  if (formatId === 'nf4') {
    if (Number.isNaN(value)) {
      rawBits = 7; // 0.0
      status = 'nan';
      alertMessage = 'NF4 码表无 NaN 位，映射回零档 0111';
    } else {
      const normalized = value / scale;
      const clipped = Math.max(-1, Math.min(1, normalized));
      let bestIdx = 0;
      let bestDiff = Number.POSITIVE_INFINITY;
      for (let i = 0; i < NF4_QUANT_TABLE.length; i += 1) {
        const diff = Math.abs(NF4_QUANT_TABLE[i] - clipped);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      rawBits = bestIdx;
      const qVal = NF4_QUANT_TABLE[bestIdx] * scale;
      if (Math.abs(value) > scale * 1.000001 || !Number.isFinite(value)) {
        status = 'overflow';
        alertMessage = `超出 NF4 块上限 ±${scale.toFixed(scale >= 10 ? 0 : 2)}，饱和截断至边界码 ${bestIdx === 15 ? '1111' : '0000'}`;
      } else if (value === 0) {
        status = 'zero';
        alertMessage = '精确命中 NF4 零档（0111 → 0.0）';
      } else if (qVal === 0) {
        status = 'underflow';
        alertMessage = `绝对值过小（< ${(0.04 * scale).toExponential(2)}），量化坍缩至零档 0111`;
      } else {
        status = 'normal';
        alertMessage = `命中分位点 #${bestIdx}（表值 ${NF4_QUANT_TABLE[bestIdx].toFixed(4)} × scale ${scale}）`;
      }
    }
  } else if (formatId === 'fp32') {
    rawBits = float32ToBits(value);
    const decoded = bitsToFloat32(rawBits);
    if (Number.isNaN(decoded)) {
      status = 'nan';
      alertMessage = 'IEEE NaN（非数值）';
    } else if (!Number.isFinite(decoded)) {
      status = 'overflow';
      alertMessage = '上溢至 IEEE ±Inf';
    } else if (decoded === 0) {
      status = value === 0 ? 'zero' : 'underflow';
      alertMessage = value === 0 ? '精确零值' : '下溢归零';
    } else if (Math.abs(decoded) < spec.minNormal) {
      status = 'subnormal';
      alertMessage = '进入次正规数区（Subnormal，尾数有效位衰减）';
    } else {
      status = 'normal';
      alertMessage = 'FP32 标准全精度基准（Normal）';
    }
  } else if (formatId === 'bf16') {
    const u32 = float32ToBits(value);
    const sign = (u32 >>> 31) & 1;
    const exp = (u32 >>> 23) & 0xff;
    const mant = u32 & 0x7fffff;
    if (exp === 0xff) {
      if (mant !== 0) {
        rawBits = (sign << 15) | 0x7fc0;
        status = 'nan';
        alertMessage = 'IEEE NaN（非数值）';
      } else {
        rawBits = (sign << 15) | 0x7f80;
        status = 'overflow';
        alertMessage = '上溢至 BF16 ±Inf';
      }
    } else {
      // 标准 Round-to-Nearest-Even 截断 FP32 低 16 位
      const lsb = (u32 >>> 16) & 1;
      const roundingBias = 0x7fff + lsb;
      const rounded = ((u32 + roundingBias) >>> 16) & 0xffff;
      rawBits = rounded;
      const decoded = decodeFormatBits('bf16', rawBits);
      if (!Number.isFinite(decoded)) {
        status = 'overflow';
        alertMessage = '舍入后上溢至 BF16 ±Inf';
      } else if (decoded === 0) {
        status = value === 0 ? 'zero' : 'underflow';
        alertMessage = value === 0 ? '精确零值' : '下溢归零（低于 2^-133）';
      } else if (Math.abs(decoded) < spec.minNormal) {
        status = 'subnormal';
        alertMessage = '进入 BF16 次正规区（Subnormal）';
      } else {
        status = 'normal';
        alertMessage = '8 位指数对齐 FP32，稳态正规区间（Normal）';
      }
    }
  } else {
    // 通用精确 RNE 编码：FP16 (1+5+10)、FP8-E4M3FN (1+4+3)、FP8-E5M2 (1+5+2)
    const sign = Object.is(value, -0) || value < 0 ? 1 : 0;
    const expMask = (1 << spec.expBits) - 1;
    const mantMask = (1 << spec.mantBits) - 1;
    const mantLevels = 1 << spec.mantBits;

    if (Number.isNaN(value)) {
      rawBits =
        formatId === 'fp8-e4m3'
          ? (sign << 7) | (expMask << spec.mantBits) | mantMask
          : (sign << (spec.totalBits - 1)) | (expMask << spec.mantBits) | (1 << (spec.mantBits - 1));
      status = 'nan';
      alertMessage = `${spec.shortName} NaN（非数值）`;
    } else if (!Number.isFinite(value)) {
      if (spec.hasInf) {
        rawBits = (sign << (spec.totalBits - 1)) | (expMask << spec.mantBits);
        status = 'overflow';
        alertMessage = `上溢至 ${spec.shortName} ${sign ? '-Inf' : '+Inf'}`;
      } else {
        // E4M3FN 无 Inf，饱和至 maxFinite（±448）并告警
        rawBits = (sign << 7) | (expMask << spec.mantBits) | (mantMask - 1);
        status = 'overflow';
        alertMessage = 'E4M3FN 无 Inf 位：硬件饱和截断至 ±448（非饱和模式为 NaN）';
      }
    } else if (value === 0) {
      rawBits = sign << (spec.totalBits - 1);
      status = 'zero';
      alertMessage = '精确零值';
    } else {
      const absVal = Math.abs(value);
      const minNormalExp = 1 - spec.expBias;
      const minNormal = Math.pow(2, minNormalExp);
      const subnormalStep = Math.pow(2, minNormalExp - spec.mantBits);
      const maxNormalExpBiased = spec.hasInf ? expMask - 1 : expMask;

      if (absVal < minNormal) {
        const rounded = roundToNearestEven(absVal / subnormalStep);
        if (rounded <= 0) {
          rawBits = sign << (spec.totalBits - 1);
          status = 'underflow';
          alertMessage = `严重下溢归零（|x| < 半最小次正规步长 ${(subnormalStep / 2).toExponential(2)}）`;
        } else if (rounded >= mantLevels) {
          rawBits = (sign << (spec.totalBits - 1)) | (1 << spec.mantBits);
          status = 'normal';
          alertMessage = '次正规边界上舍入进入最小正规数';
        } else {
          rawBits = (sign << (spec.totalBits - 1)) | rounded;
          status = 'subnormal';
          alertMessage = `次正规数告警（Subnormal，有效尾数衰减，梯度易失真）`;
        }
      } else {
        let eUnbiased = Math.floor(Math.log2(absVal));
        while (Math.pow(2, eUnbiased + 1) <= absVal) eUnbiased += 1;
        while (Math.pow(2, eUnbiased) > absVal) eUnbiased -= 1;

        let mantRounded = roundToNearestEven(
          (absVal / Math.pow(2, eUnbiased) - 1) * mantLevels,
        );
        if (mantRounded >= mantLevels) {
          mantRounded = 0;
          eUnbiased += 1;
        }
        const eBiased = eUnbiased + spec.expBias;

        const isOverflow = spec.hasInf
          ? eBiased > maxNormalExpBiased
          : eBiased > maxNormalExpBiased ||
            (eBiased === maxNormalExpBiased && mantRounded > mantMask - 1);

        if (isOverflow) {
          if (spec.hasInf) {
            rawBits = (sign << (spec.totalBits - 1)) | (expMask << spec.mantBits);
            status = 'overflow';
            alertMessage = `上溢告警：超出 ${spec.maxFinite}，坍缩为 ${sign ? '-Inf' : '+Inf'}`;
          } else {
            rawBits = (sign << 7) | (expMask << spec.mantBits) | (mantMask - 1);
            status = 'overflow';
            alertMessage = `上溢告警：超出 E4M3FN 上限 ±448（无 Inf 位，饱和至 ${sign ? '-448' : '+448'} / NaN）`;
          }
        } else {
          rawBits =
            (sign << (spec.totalBits - 1)) |
            (eBiased << spec.mantBits) |
            mantRounded;
          status = 'normal';
          alertMessage =
            absVal === spec.maxFinite
              ? `精准踩在 ${spec.shortName} 最大有限边界（±${spec.maxFinite}）`
              : '正规精度区间内（Normal）';
        }
      }
    }
  }

  const decodedValue = decodeFormatBits(formatId, rawBits, scale);
  const { absError, relErrorPct } = computeRelErrorPct(value, decodedValue);
  const bitsInfo = buildBitCells(spec, rawBits);

  return {
    formatId,
    name: spec.name,
    shortName: spec.shortName,
    totalBits: spec.totalBits,
    signBits: spec.signBits,
    expBits: spec.expBits,
    mantBits: spec.mantBits,
    expBias: spec.expBias,
    maxFinite: formatId === 'nf4' ? scale : spec.maxFinite,
    minNormal: spec.minNormal,
    minSubnormal: spec.minSubnormal,
    hasInf: spec.hasInf,
    rawBits: rawBits >>> 0,
    ...bitsInfo,
    decodedValue,
    absError,
    relErrorPct,
    status,
    alertMessage,
    engineeringRole: spec.engineeringRole,
  };
}

export function flipFormatBit(
  formatId: FloatFormatId,
  rawBits: number,
  bitIndexFromMsb: number,
  nf4BlockScale = 1.0,
): { nextBits: number; nextValue: number; dissection: FormatDissection } {
  const spec = FLOAT_FORMAT_SPECS[formatId];
  const clampedIdx = Math.max(0, Math.min(spec.totalBits - 1, Math.round(bitIndexFromMsb)));
  const shift = spec.totalBits - 1 - clampedIdx;
  const mask = (1 << shift) >>> 0;
  const nextBits = ((rawBits >>> 0) ^ mask) >>> 0;
  const nextValue = decodeFormatBits(formatId, nextBits, nf4BlockScale);
  const dissection = encodeFloatFormat(nextValue, formatId, nf4BlockScale);
  return { nextBits, nextValue, dissection };
}

export function analyzePrecisionFormats(
  value: number,
  nf4BlockScale = 1.0,
): PrecisionAnalysisResult {
  const scale = Math.max(1e-6, Math.abs(nf4BlockScale));
  const fp32 = encodeFloatFormat(value, 'fp32', scale);
  const bf16 = encodeFloatFormat(value, 'bf16', scale);
  const fp16 = encodeFloatFormat(value, 'fp16', scale);
  const e4m3 = encodeFloatFormat(value, 'fp8-e4m3', scale);
  const e5m2 = encodeFloatFormat(value, 'fp8-e5m2', scale);
  const nf4 = encodeFloatFormat(value, 'nf4', scale);

  let deepseekInsight: string;
  if (e4m3.status === 'overflow' && e5m2.status === 'normal') {
    deepseekInsight =
      '当前数值击穿了 E4M3（上限 448）但仍在 E5M2（上限 57344）内：这就是传统 FP8 训练在反向梯度用 E5M2，而 DeepSeek-V3/V4 采用细粒度 1×128 / 128×128 动态分块缩放将张量整体压回 E4M3 高精度区的核心原因。';
  } else if (e4m3.status === 'underflow' || e4m3.status === 'subnormal') {
    deepseekInsight =
      '当前小量级数值在 E4M3 下已发生下溢归零/次正规失真，而 BF16（8 位指数）仍稳处正规区：若反向梯度不做动态缩放直接落入 E4M3，小梯度会成批抹零导致训练不收敛！';
  } else if (fp16.status === 'overflow') {
    deepseekInsight =
      '超过 65504 即触发 FP16/E5M2 上溢为 ±Inf（经典混合精度 NaN 爆炸源头），而 BF16 凭与 FP32 一致的 8 位指数（±3.39×10³⁸）完全免疫此上溢。';
  } else if (Number.isFinite(e4m3.relErrorPct) && Number.isFinite(e5m2.relErrorPct) && e4m3.relErrorPct < e5m2.relErrorPct) {
    deepseekInsight = `在正规量级下，E4M3 量化误差（${e4m3.relErrorPct.toFixed(2)}%）显著优于 E5M2（${e5m2.relErrorPct.toFixed(2)}%）：多出的 1 位尾数让 DeepSeek-V3/V4 前向激活与权重在动态分块缩放后既省 50% 显存带宽又保住模型精度。`;
  } else {
    deepseekInsight =
      'DeepSeek-V3/V4 工程范式：前向权重/激活与细粒度分块缩放后的梯度全程优先 FP8-E4M3 榨取 3 位尾数精度，主权重与优化器状态保留 FP32/BF16 防累积误差。';
  }

  return {
    inputValue: value,
    nf4BlockScale: scale,
    fp32,
    lowPrecisionFormats: [bf16, fp16, e4m3, e5m2, nf4],
    allFormats: [fp32, bf16, fp16, e4m3, e5m2, nf4],
    deepseekInsight,
  };
}

// ============================================================================
// Markdown 诊断报告与小魄罗联动提示词构造
// ============================================================================

export function buildInspectorReportMarkdown(params: {
  bpe: BpeAnalysisResult;
  ropeInput: RopeInput;
  rope: RopeAnalysisResult;
  moeInput: MoeSimInput;
  moe: MoeSimResult;
  samplingInput: SamplingInput;
  sampling: SamplingAnalysisResult;
  attention?: AttentionMaskAnalysis;
  mla?: MlaCompressionAnalysis;
  precision?: PrecisionAnalysisResult;
}): string {
  const {
    bpe,
    ropeInput,
    rope,
    moeInput,
    moe,
    samplingInput,
    sampling,
    attention,
    mla,
    precision,
  } = params;
  const dsMoe = moe.strategies['aux-free'];
  const unMoe = moe.strategies.unconstrained;

  const lines = [
    '# 大模型内部机制显微镜 · 实时诊断报告',
    '',
    '## 1. BPE 分词与多语种/代码 Token 税',
    `- 当前词表：**${bpe.model.name}**（词表规模 ${bpe.model.vocabSize.toLocaleString('en-US')}）`,
    `- 文本统计：${bpe.charCount} 字符 / ${bpe.utf8ByteCount} UTF-8 字节 → **${bpe.tokenCount} Tokens**`,
    `- 字节压缩比：**${bpe.bytesPerToken.toFixed(2)} Bytes/Token**（相对英文基准 Token 税 ${bpe.tokenTaxVsEnglish.toFixed(2)}×）`,
    ...bpe.modelComparisons.map(
      (m) =>
        `  - ${m.name}：${m.tokenCount} tokens（${m.bytesPerToken.toFixed(2)} B/tok）| 1M 次调用输入成本 **$${m.costPer1MCallsUsd.toFixed(2)}**`,
    ),
    '',
    '## 2. RoPE / YaRN 旋转位置编码频谱',
    `- 目标上下文：**${(ropeInput.contextLength / 1024).toFixed(0)}K**（外推倍率 ${rope.scaleFactor.toFixed(1)}×），基频 $\\theta_0=${ropeInput.baseTheta.toLocaleString('en-US')}$，策略 **${ropeInput.strategy}**`,
    `- 高频局部保真维度：**${rope.highFreqPreservedPct.toFixed(1)}%** | 近场分辨锐度：**${(rope.localSharpness * 100).toFixed(1)}%** | 越界相位风险：**${rope.oodPhaseRiskPct.toFixed(1)}%**`,
    `- YaRN 温度缩放 $\\sqrt{1/t} = ${rope.yarnSqrtInvTemp.toFixed(3)}$`,
    '',
    '## 3. DeepSeek 无辅助损失 MoE 负载均衡',
    `- 配置：$N=${moeInput.numExperts}$ 专家、Top-$K=${moeInput.topK}$、偏斜度 $\\alpha=${moeInput.skewness.toFixed(2)}$、偏置步长 $\\gamma=${moeInput.biasUpdateRate.toFixed(3)}$`,
    `- 无约束 Top-K：终态 CV = **${unMoe.finalCv.toFixed(3)}**，饿死专家 ${unMoe.deadExpertCount} 个，峰值负载 ${unMoe.maxLoadRatio.toFixed(2)}×`,
    `- DeepSeek Aux-Free：终态 CV = **${dsMoe.finalCv.toFixed(3)}**，饿死专家 ${dsMoe.deadExpertCount} 个，峰值负载 ${dsMoe.maxLoadRatio.toFixed(2)}×，主梯度干扰 **0.0%**`,
    '',
    '## 4. 解码采样截断分布',
    `- 场景：**${sampling.preset.label}** | $T=${samplingInput.temperature.toFixed(2)}$, Top-$K=${samplingInput.topK}$, Top-$P=${samplingInput.topP.toFixed(2)}$, Min-$P=${samplingInput.minP.toFixed(2)}$`,
    `- 保留词数：**${sampling.keptCount}/${sampling.rows.length}**（剪枝长尾概率 ${(sampling.prunedTailMass * 100).toFixed(1)}%）`,
    `- 香农熵：**${sampling.rawEntropyBits.toFixed(2)} → ${sampling.finalEntropyBits.toFixed(2)} bits**（有效困惑度 PPL = ${sampling.effectivePerplexity.toFixed(2)}）`,
    `- 长尾幻觉词概率：**${(sampling.rawHallucinationProb * 100).toFixed(1)}% → ${(sampling.finalHallucinationProb * 100).toFixed(1)}%**`,
  ];

  if (attention && mla) {
    lines.push(
      '',
      '## 5. 注意力掩码拓扑与 DeepSeek MLA 低秩潜空间压缩',
      `- 掩码模式：**${attention.modeMeta.label}** | 有效注意力边 ${attention.activeEdges}/${attention.totalPairs}（密度 ${attention.densityPct.toFixed(1)}%，末词可见 KV 槽位 ${attention.lastTokenKvSlots}，首词 Sink 权重均值 ${attention.avgSinkMassPct.toFixed(1)}%）`,
      `- 每 Token 每层 KV 缓存元素数：MHA **${mla.mha.elementsPerTokenPerLayer.toLocaleString('en-US')}** vs GQA-${mla.input.gqaKvHeads} **${mla.gqa.elementsPerTokenPerLayer.toLocaleString('en-US')}** vs DeepSeek MLA **${mla.mla.elementsPerTokenPerLayer.toLocaleString('en-US')}**（$d_c=${mla.input.kvLoraRank} + d_h^R=${mla.input.ropeHeadDim}$）`,
      `- MLA 压缩优势：相比 MHA 压缩 **${mla.mlaVsMhaRatio.toFixed(1)}×**（节省 **${mla.mla.savingsVsMhaPct.toFixed(2)}%**），相比 GQA-${mla.input.gqaKvHeads} 再省 **${mla.mlaVsGqaRatio.toFixed(2)}×**，等效仅 ${mla.equivalentGqaKvHeads.toFixed(2)} 个 KV 头。`,
    );
  }

  if (precision) {
    lines.push(
      '',
      '## 6. 低精度浮点与 NF4 位级解剖',
      `- 目标输入值：**${precision.inputValue}**（NF4 Block Absmax = ${precision.nf4BlockScale}）`,
      ...precision.lowPrecisionFormats.map(
        (f) =>
          `  - ${f.shortName}：\`${f.bitStringGrouped}\` → 还原值 **${Number.isFinite(f.decodedValue) ? f.decodedValue : String(f.decodedValue)}** | 相对误差 ${Number.isFinite(f.relErrorPct) ? `${f.relErrorPct.toFixed(3)}%` : '∞ (Overflow)'} | 状态 **${f.status}**`,
      ),
      `- 工程结论：${precision.deepseekInsight}`,
    );
  }

  lines.push(
    '',
    '---',
    '参考站内深文：`/articles/136`（DeepSeek-V4）、`/articles/139`（DeepSeek-V4.1-Flash）、`/hotspots/1370`（FWEM 快权重记忆）',
  );

  return lines.join('\n');
}

export function buildInspectorPoroPrompt(
  activeTab: InspectorTabId,
  params: {
    bpe: BpeAnalysisResult;
    ropeInput: RopeInput;
    rope: RopeAnalysisResult;
    moeInput: MoeSimInput;
    moe: MoeSimResult;
    samplingInput: SamplingInput;
    sampling: SamplingAnalysisResult;
    attention?: AttentionMaskAnalysis;
    mla?: MlaCompressionAnalysis;
    precision?: PrecisionAnalysisResult;
  },
): string {
  const {
    bpe,
    ropeInput,
    rope,
    moeInput,
    moe,
    samplingInput,
    sampling,
    attention,
    mla,
    precision,
  } = params;
  if (activeTab === 'bpe') {
    return `我在 DevLog 大模型显微镜里用 ${bpe.model.name} 分词测试了一段 ${bpe.charCount} 字符文本，得到 ${bpe.tokenCount} Tokens（压缩比 ${bpe.bytesPerToken.toFixed(2)} Bytes/Token，1M 调用成本对比见页面）。请结合站内 /articles/139 分析中文、LaTeX 与 JSON Schema 产生高 Token 税的根因及工程省流策略。`;
  }
  if (activeTab === 'rope') {
    return `我在显微镜中把 RoPE 上下文拉到 ${(ropeInput.contextLength / 1024).toFixed(0)}K（基频 θ₀=${ropeInput.baseTheta}，策略 ${ropeInput.strategy}），高频保真度 ${rope.highFreqPreservedPct.toFixed(1)}%、越界风险 ${rope.oodPhaseRiskPct.toFixed(1)}%。请结合 /articles/136 与 /hotspots/1370 解释为何直接外推会崩溃，以及 YaRN 分段缩放和 FWEM 快权重记忆的区别。`;
  }
  if (activeTab === 'moe') {
    const ds = moe.strategies['aux-free'];
    const un = moe.strategies.unconstrained;
    return `我在 MoE 负载均衡仿真中配置 N=${moeInput.numExperts} 专家、Top-K=${moeInput.topK}、偏斜度=${moeInput.skewness.toFixed(2)}、γ=${moeInput.biasUpdateRate.toFixed(3)}，无约束 CV=${un.finalCv.toFixed(3)} 而 DeepSeek 动态偏置 CV=${ds.finalCv.toFixed(3)} 且梯度干扰为 0%。请结合 /articles/136 拆解为何 b_i 只参与 Top-K 选路却不进门控权重就能避开辅助损失冲突？`;
  }
  if (activeTab === 'attention' && attention && mla) {
    return `我在 DevLog 显微镜中对比了「${attention.modeMeta.label}」注意力掩码（有效边 ${attention.activeEdges}/${attention.totalPairs}，首词 Sink 平均权重 ${attention.avgSinkMassPct.toFixed(1)}%）与 DeepSeek MLA 低秩压缩（d_c=${mla.input.kvLoraRank}, d_h^R=${mla.input.ropeHeadDim}，每 Token 每层仅 ${mla.mla.elementsPerTokenPerLayer} 元素，相比 MHA 压缩 ${mla.mlaVsMhaRatio.toFixed(1)}×）。请结合 /articles/136 拆解 MLA 为何必须解耦 RoPE，以及矩阵吸收（Matrix Absorption）如何在 Decode 阶段省下 HBM 带宽？`;
  }
  if (activeTab === 'precision' && precision) {
    const e4m3 = precision.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e4m3');
    const e5m2 = precision.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e5m2');
    return `我在低精度浮点位级解剖仪中输入 ${precision.inputValue}，测得 FP8-E4M3 还原值=${e4m3?.decodedValue}（状态 ${e4m3?.status}）、FP8-E5M2 还原值=${e5m2?.decodedValue}（状态 ${e5m2?.status}）。请结合 /articles/139 与 DeepSeek-V3/V4 细粒度 FP8 混合精度训练，讲清楚为什么前向偏爱 E4M3、反向梯度容易下溢/上溢以及 1×128 分块缩放如何化解动态范围矛盾。`;
  }
  return `我在 Logits 采样显微镜里测试「${sampling.preset.label}」（T=${samplingInput.temperature.toFixed(2)}, Top-K=${samplingInput.topK}, Top-P=${samplingInput.topP.toFixed(2)}, Min-P=${samplingInput.minP.toFixed(2)}），香农熵从 ${sampling.rawEntropyBits.toFixed(2)} 降到 ${sampling.finalEntropyBits.toFixed(2)} bits，幻觉概率降到 ${(sampling.finalHallucinationProb * 100).toFixed(1)}%。请分析在高温创意与代码生成场景下 Min-P 相比固定 Top-P 的优势。`;
}
