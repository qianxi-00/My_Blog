/**
 * AIHOT 2.0 实时情报分析、安全导出与 RFC 5545 日历提醒工具库
 *
 * 覆盖三大情报页：
 * 1. /leaderboard：开源/闭源生态识别、厂商/关键词过滤、Markdown/CSV 安全快照导出（防公式注入）、
 *    以及 /benchmarks#radar-duel 与 /compare 联动导航；
 * 2. /ai-resets：AI 编程/对话工具置顶关注持久化（localStorage 损坏容错）+ RFC 5545 `.ics` 周期提醒生成器；
 * 3. /ai-daily：关键词瞬时过滤、极速晨报（Markdown / 飞书·Slack 播报版）合成与小魄罗工程信号联动。
 */

import type { AiDailyFlash, AiDailyPayload, AiDailySection } from '../api/aiDaily';
import type { AiResetSource } from '../api/aiExtras';
import type { LeaderboardBoard, LeaderboardEntry, LeaderboardModel } from '../api/aiLeaderboard';

export const PINNED_RESETS_STORAGE_KEY = 'devlog:pinned-resets:v1';
export const DEFAULT_DEVLOG_ORIGIN = 'https://blog.qianxi7988.me';

// ============================================================================
// 1. /leaderboard 模型生态识别、筛选、安全导出与联动导航
// ============================================================================

export type ModelOpennessKind = 'open' | 'closed';
export type LeaderboardPriceTier = 'all' | 'free' | 'budget' | 'standard' | 'premium';
export type LeaderboardOpennessFilter = 'all' | 'open' | 'closed';

export interface ModelOpennessClassification {
  openness: ModelOpennessKind;
  isOpenSource: boolean;
  label: '开源权重' | '闭源商用';
  shortLabel: '开源' | '闭源';
  ecosystem: string;
  source: 'weights-url' | 'heuristic';
}

const CLOSED_MODEL_PATTERNS: ReadonlyArray<{ pattern: RegExp; ecosystem: string }> = [
  { pattern: /\bclaude|\bfable[-_\s]?5|anthropic/i, ecosystem: 'Anthropic Claude' },
  { pattern: /\b(?:gpt-?(?:3|4|5|6)|chatgpt|o1(?:-|\b)|o3(?:-|\b)|o4(?:-|\b))/i, ecosystem: 'OpenAI GPT' },
  { pattern: /\bgemini|\bhelium[-_\s]?(?:preview|pro|flash)\b/i, ecosystem: 'Google Gemini' },
  { pattern: /\bgrok|\bxai\b/i, ecosystem: 'xAI Grok' },
  { pattern: /\bqwen[\d._-]*[-_\s]?(?:max|plus|turbo|long)\b/i, ecosystem: 'Alibaba Qwen API' },
  { pattern: /\bminimax[-_\s]?m[1-9]\b|\bminimax[-_\s]?(?:pro|abab)/i, ecosystem: 'MiniMax' },
  { pattern: /\bstep[-_\s]?[2-5]\b|\bstepfun/i, ecosystem: 'StepFun' },
  { pattern: /\bernie|wenxin/i, ecosystem: 'Baidu ERNIE' },
  { pattern: /\bdoubao|\bseed[-_\s]?[12]/i, ecosystem: 'ByteDance Doubao' },
  { pattern: /\bhunyuan[-_\s]?(?:turbo|pro|large-api)\b/i, ecosystem: 'Tencent Hunyuan' },
  { pattern: /\bamazon[-_\s]?nova|\bnova[-_\s]?(?:pro|lite|micro|premier)\b/i, ecosystem: 'Amazon Nova' },
  { pattern: /\bsonar|perplexity/i, ecosystem: 'Perplexity Sonar' },
];

const OPEN_MODEL_PATTERNS: ReadonlyArray<{ pattern: RegExp; ecosystem: string }> = [
  { pattern: /\bgpt[-_\s]?oss/i, ecosystem: 'OpenAI GPT-OSS' },
  { pattern: /\bdeepseek/i, ecosystem: 'DeepSeek Open' },
  { pattern: /\b(?:qwen|qwq|qvq)/i, ecosystem: 'Alibaba Qwen Open' },
  { pattern: /\bllama/i, ecosystem: 'Meta Llama' },
  { pattern: /\b(?:mistral|mixtral|codestral|pixtral|ministral|devstral|magistral)/i, ecosystem: 'Mistral Open' },
  { pattern: /\bgemma/i, ecosystem: 'Google Gemma' },
  { pattern: /\bphi[-_\s]?[34]/i, ecosystem: 'Microsoft Phi' },
  { pattern: /\b(?:glm[-_\s]?[45]|chatglm|cogview)/i, ecosystem: 'Zhipu GLM Open' },
  { pattern: /\bkimi[-_\s]?k[23]/i, ecosystem: 'Moonshot Kimi Open' },
  { pattern: /\b(?:muse[-_\s]?glimmer|\bmuse\b|\binkling\b)/i, ecosystem: 'Muse Open' },
  { pattern: /\bnemotron/i, ecosystem: 'NVIDIA Nemotron' },
  { pattern: /\bhy[-_\s]?4\b|\bhunyuan[-_\s]?4/i, ecosystem: 'Tencent Hunyuan Open' },
  { pattern: /\bmimo\b|\bmimo[-_\s]?v/i, ecosystem: 'Xiaomi MiMo Open' },
  { pattern: /\b(?:internlm|internvl|minicpm|baichuan|olmo|falcon|starcoder|granite|smollm|exaone)/i, ecosystem: 'Open Weights' },
  { pattern: /\byi[-_\s]?(?:1\.5|34b|9b|6b|coder)/i, ecosystem: '01.AI Yi Open' },
];

/**
 * 智能识别大模型属于开源权重还是商业闭源：
 * 1. 若静态数据提供 `access.weightsUrl`，直接判定为开源权重；
 * 2. 优先识别显式开源模型族（如 gpt-oss、DeepSeek、Qwen/QwQ、Llama、Mistral、Gemma、Phi 等），
 *    同时把商业 API 专有版本（Claude / GPT-4/5 / Gemini / Grok / Qwen-Max 等）归类为闭源商用。
 */
export function classifyModelOpenness(
  model?: LeaderboardModel | null,
  slug?: string,
): ModelOpennessClassification {
  const haystack = `${model?.name || ''} ${slug || ''} ${model?.provider || ''}`.trim();

  if (model?.access?.weightsUrl) {
    const matchedOpen = OPEN_MODEL_PATTERNS.find((rule) => rule.pattern.test(haystack));
    return {
      openness: 'open',
      isOpenSource: true,
      label: '开源权重',
      shortLabel: '开源',
      ecosystem: matchedOpen?.ecosystem || model.provider || 'Open Weights',
      source: 'weights-url',
    };
  }

  // gpt-oss 需在 GPT 闭源规则前拦截
  if (/\bgpt[-_\s]?oss\b/i.test(haystack)) {
    return {
      openness: 'open',
      isOpenSource: true,
      label: '开源权重',
      shortLabel: '开源',
      ecosystem: 'OpenAI GPT-OSS',
      source: 'heuristic',
    };
  }

  for (const rule of CLOSED_MODEL_PATTERNS) {
    if (rule.pattern.test(haystack)) {
      return {
        openness: 'closed',
        isOpenSource: false,
        label: '闭源商用',
        shortLabel: '闭源',
        ecosystem: rule.ecosystem,
        source: 'heuristic',
      };
    }
  }

  for (const rule of OPEN_MODEL_PATTERNS) {
    if (rule.pattern.test(haystack)) {
      return {
        openness: 'open',
        isOpenSource: true,
        label: '开源权重',
        shortLabel: '开源',
        ecosystem: rule.ecosystem,
        source: 'heuristic',
      };
    }
  }

  return {
    openness: 'closed',
    isOpenSource: false,
    label: '闭源商用',
    shortLabel: '闭源',
    ecosystem: model?.provider || 'Commercial',
    source: 'heuristic',
  };
}

export function isOpenSourceLeaderboardModel(
  model?: LeaderboardModel | null,
  slug?: string,
): boolean {
  return classifyModelOpenness(model, slug).isOpenSource;
}

export interface LeaderboardFilterRow extends LeaderboardEntry {
  model?: LeaderboardModel;
  openSource: boolean;
  ecosystem?: string;
  priceTier: Exclude<LeaderboardPriceTier, 'all'> | 'unknown';
}

export interface LeaderboardProviderOption {
  name: string;
  count: number;
}

export function extractLeaderboardProviders(
  rows: ReadonlyArray<Pick<LeaderboardFilterRow, 'model'>>,
): LeaderboardProviderOption[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const provider = (row.model?.provider || '').trim();
    if (!provider) continue;
    counts.set(provider, (counts.get(provider) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface LeaderboardFilterCriteria {
  query?: string;
  openness?: LeaderboardOpennessFilter;
  priceTier?: LeaderboardPriceTier;
  provider?: string;
}

export function filterLeaderboardRows<T extends LeaderboardFilterRow>(
  rows: ReadonlyArray<T>,
  criteria: LeaderboardFilterCriteria,
): T[] {
  const kw = (criteria.query || '').trim().toLowerCase();
  const openness = criteria.openness || 'all';
  const priceTier = criteria.priceTier || 'all';
  const provider = (criteria.provider || 'all').trim();

  return rows.filter((row) => {
    if (openness === 'open' && !row.openSource) return false;
    if (openness === 'closed' && row.openSource) return false;
    if (priceTier !== 'all' && row.priceTier !== priceTier) return false;
    if (provider && provider !== 'all' && (row.model?.provider || '').trim() !== provider) {
      return false;
    }
    if (kw) {
      const hay = `${row.model?.name || ''} ${row.model?.provider || ''} ${row.slug} ${row.ecosystem || ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

/**
 * 严格防御 CSV / Excel / Google Sheets 公式注入（CWE-1236）：
 * 任何以 `=`、`+`、`-`、`@` 或前导制表符/回车加这些符号开头的单元格，
 * 一律在前缀补单引号 `'` 破坏公式求值，再按 RFC 4180 安全转义。
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (/^[\t\r\n ]*[=+\-@]/.test(str) || str.startsWith('\t') || str.startsWith('\r')) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeMarkdownTableCell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  return String(value)
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim() || '—';
}

function formatSnapshotContext(tokens?: number | null): string {
  if (!tokens) return '—';
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

function formatSnapshotPrice(value?: number | null): string {
  if (typeof value !== 'number') return '—';
  if (value === 0) return '免费';
  return `¥${value >= 10 ? value.toFixed(0) : value.toFixed(2)}`;
}

export interface LeaderboardExportMeta {
  boardName: string;
  boardKey?: string;
  updatedAt?: string | null;
  filterSummary?: string;
  withBom?: boolean;
}

export function buildLeaderboardCsv(
  rows: ReadonlyArray<LeaderboardFilterRow>,
  meta: LeaderboardExportMeta,
): string {
  const headers = [
    '排名',
    '模型名称',
    '厂商',
    '生态分类',
    '综合得分',
    '上下文窗口',
    '输入价格(¥/M)',
    '输出价格(¥/M)',
    '发布日期',
    'Slug',
  ];
  const lines: string[] = [headers.map(sanitizeCsvCell).join(',')];

  for (const row of rows) {
    const cells = [
      row.rank,
      row.model?.name || row.slug,
      row.model?.provider || '—',
      row.openSource ? '开源权重' : '闭源商用',
      typeof row.score === 'number' ? row.score.toFixed(1) : '—',
      formatSnapshotContext(row.model?.contextWindowTokens),
      formatSnapshotPrice(row.model?.price?.inputCny),
      formatSnapshotPrice(row.model?.price?.outputCny),
      row.model?.releasedAt ? row.model.releasedAt.slice(0, 10) : '—',
      row.slug,
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }

  const csvBody = `${lines.join('\r\n')}\r\n`;
  return meta.withBom === false ? csvBody : `\uFEFF${csvBody}`;
}

export function buildLeaderboardMarkdown(
  rows: ReadonlyArray<LeaderboardFilterRow>,
  meta: LeaderboardExportMeta,
): string {
  const dateTag = (meta.updatedAt || '').slice(0, 10) || '最新';
  const lines: string[] = [
    `# AI 模型榜单快照 · ${meta.boardName}`,
    '',
    `- **更新时间**：${dateTag}`,
    `- **导出条数**：${rows.length} 个模型`,
    ...(meta.filterSummary ? [`- **当前筛选**：${meta.filterSummary}`] : []),
    `- **来源**：[DevLog 模型实测榜](${DEFAULT_DEVLOG_ORIGIN}/leaderboard)`,
    '',
    '| 排名 | 模型 | 厂商 | 生态 | 综合得分 | 上下文 | 输入/输出 (¥/M) | 发布日期 |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | --- |',
  ];

  for (const row of rows) {
    const name = escapeMarkdownTableCell(row.model?.name || row.slug);
    const provider = escapeMarkdownTableCell(row.model?.provider || '—');
    const eco = row.openSource ? '开源权重' : '闭源商用';
    const score = typeof row.score === 'number' ? row.score.toFixed(1) : '—';
    const ctx = formatSnapshotContext(row.model?.contextWindowTokens);
    const price = `${formatSnapshotPrice(row.model?.price?.inputCny)} / ${formatSnapshotPrice(row.model?.price?.outputCny)}`;
    const released = row.model?.releasedAt ? row.model.releasedAt.slice(0, 10) : '—';
    lines.push(`| #${row.rank} | ${name} | ${provider} | ${eco} | ${score} | ${ctx} | ${price} | ${released} |`);
  }

  return `${lines.join('\n')}\n`;
}

const BENCHMARK_MODEL_MATCHERS: ReadonlyArray<{ pattern: RegExp; benchmarkId: string }> = [
  // Anthropic Claude 5.x (specific first)
  { pattern: /claude.*opus[-_\s]?5[._-]?6|opus[-_\s]?5[._-]?6/i, benchmarkId: 'claude-opus-5-6' },
  { pattern: /claude.*opus[-_\s]?5[._-]?5|opus[-_\s]?5[._-]?5/i, benchmarkId: 'claude-opus-5-5' },
  { pattern: /claude.*fable|fable[-_\s]?5[._-]?2/i, benchmarkId: 'claude-fable-5-2' },
  { pattern: /claude.*sonnet[-_\s]?5[._-]?6|sonnet[-_\s]?5[._-]?6/i, benchmarkId: 'claude-sonnet-5-6' },
  { pattern: /claude.*sonnet[-_\s]?5[._-]?5|sonnet[-_\s]?5[._-]?5/i, benchmarkId: 'claude-sonnet-5-5' },
  { pattern: /claude.*opus/i, benchmarkId: 'claude-opus-5-6' },
  { pattern: /claude.*sonnet/i, benchmarkId: 'claude-sonnet-5-6' },

  // OpenAI GPT-6.x
  { pattern: /gpt[-_\s]?6[._-]?3|gpt.*astra/i, benchmarkId: 'gpt-6-3-astra' },
  { pattern: /gpt[-_\s]?6[._-]?2|gpt.*sol/i, benchmarkId: 'gpt-6-2-sol' },
  { pattern: /gpt[-_\s]?6[._-]?1|gpt.*terra/i, benchmarkId: 'gpt-6-1-terra' },
  { pattern: /gpt[-_\s]?[56]|o3|o4/i, benchmarkId: 'gpt-6-3-astra' },

  // Google Gemini 4.x
  { pattern: /gemini.*neon|\b4[-_\s]?neon\b/i, benchmarkId: 'gemini-4-neon' },
  { pattern: /gemini.*carbon|\b4[-_\s]?carbon\b/i, benchmarkId: 'gemini-4-carbon' },
  { pattern: /gemini.*hydrogen|\b4[-_\s]?hydrogen\b/i, benchmarkId: 'gemini-4-hydrogen' },
  { pattern: /gemini.*helium/i, benchmarkId: 'gemini-helium' },
  { pattern: /gemini.*pro/i, benchmarkId: 'gemini-4-neon' },
  { pattern: /gemini.*flash/i, benchmarkId: 'gemini-helium' },

  // DeepSeek V4.x
  { pattern: /deepseek[-_\s]?v4[._-]?pro/i, benchmarkId: 'deepseek-v4-pro' },
  { pattern: /deepseek[-_\s]?v4/i, benchmarkId: 'deepseek-v4-1-flash' },

  // Alibaba Qwen 4 / 3.8
  { pattern: /qwen[-_\s]?4[-_\s]?max/i, benchmarkId: 'qwen4-max' },
  { pattern: /qwen[-_\s]?4[-_\s]?35b/i, benchmarkId: 'qwen4-35b-a3b' },
  { pattern: /qwen[-_\s]?3[._-]?8.*235|qwen[-_\s]?3.*235/i, benchmarkId: 'qwen3-8-235b-a22b' },
  { pattern: /qwen[-_\s]?3[._-]?8.*27b/i, benchmarkId: 'qwen3-8-27b' },
  { pattern: /qwen[-_\s]?3[._-]?8.*flash/i, benchmarkId: 'qwen3-8-flash-next' },

  // Moonshot Kimi / Zhipu GLM / MiniMax
  { pattern: /kimi[-_\s]?k3/i, benchmarkId: 'kimi-k3-1-pro' },
  { pattern: /glm[-_\s]?5[._-]?4/i, benchmarkId: 'glm-5-4' },
  { pattern: /glm[-_\s]?5[._-]?3[-_\s]?flash/i, benchmarkId: 'glm-5-3-flash' },
  { pattern: /glm[-_\s]?5[._-]?3/i, benchmarkId: 'glm-5-3' },
  { pattern: /minimax[-_\s]?m4/i, benchmarkId: 'minimax-m4' },

  // Google Gemma 4
  { pattern: /gemma[-_\s]?4[-_\s]?31b/i, benchmarkId: 'gemma-4-31b' },
  { pattern: /gemma[-_\s]?4[-_\s]?26b/i, benchmarkId: 'gemma-4-26b-a4b' },
  { pattern: /gemma[-_\s]?4[-_\s]?12b/i, benchmarkId: 'gemma-4-12b' },
  { pattern: /gemma[-_\s]?4[-_\s]?e4b/i, benchmarkId: 'gemma-4-e4b' },

  // Mistral / Meta Llama / Muse / NVIDIA / Tencent / Xiaomi
  { pattern: /mistral[-_\s]?large[-_\s]?4/i, benchmarkId: 'mistral-large-4' },
  { pattern: /mistral[-_\s]?5[-_\s]?flash/i, benchmarkId: 'mistral-5-flash' },
  { pattern: /llama[-_\s]?4.*maverick/i, benchmarkId: 'llama-4-maverick' },
  { pattern: /llama[-_\s]?4.*scout/i, benchmarkId: 'llama-4-scout' },
  { pattern: /muse[-_\s]?glimmer/i, benchmarkId: 'muse-glimmer-1-5' },
  { pattern: /nemotron[-_\s]?3/i, benchmarkId: 'nemotron-3-ultra' },
  { pattern: /\bhy[-_\s]?4\b|hunyuan[-_\s]?4/i, benchmarkId: 'hy-4-preview' },
  { pattern: /mimo[-_\s]?v2[._-]?6|mimo[-_\s]?v2/i, benchmarkId: 'mimo-v2-6-pro' },
];

export function resolveBenchmarkModelId(slugOrName: string): string | null {
  const text = (slugOrName || '').trim();
  if (!text) return null;
  const hit = BENCHMARK_MODEL_MATCHERS.find((rule) => rule.pattern.test(text));
  return hit ? hit.benchmarkId : null;
}

/**
 * 构造跳转到 `/benchmarks#radar-duel` 的联动链接；
 * 若已勾选的模型可映射到 BenchmarkArena 模型 ID，则自动预填 `duel=` 或 `model=`。
 */
export function buildBenchmarkDuelUrl(
  selectedSlugs: ReadonlyArray<string> = [],
  models: Record<string, LeaderboardModel> = {},
): string {
  const matchedIds: string[] = [];
  for (const slug of selectedSlugs) {
    const model = models[slug];
    const resolved = resolveBenchmarkModelId(`${model?.name || ''} ${slug}`);
    if (resolved && !matchedIds.includes(resolved)) {
      matchedIds.push(resolved);
    }
  }

  if (matchedIds.length >= 2) {
    const params = new URLSearchParams({ duel: matchedIds.slice(0, 4).join(',') });
    return `/benchmarks?${params.toString()}#radar-duel`;
  }
  if (matchedIds.length === 1) {
    const params = new URLSearchParams({ model: matchedIds[0] });
    return `/benchmarks?${params.toString()}#radar-duel`;
  }
  return '/benchmarks#radar-duel';
}

export function buildComparePageUrl(boardKey?: string | null): string {
  const key = (boardKey || '').toLowerCase();
  if (key.includes('reason') || key.includes('math')) {
    return '/compare?preset=rl-post-training';
  }
  if (key.includes('cod') || key.includes('agent')) {
    return '/compare?preset=attention-kv';
  }
  return '/compare';
}

// ============================================================================
// 2. /ai-resets 工具置顶关注（损坏 JSON 容错）+ RFC 5545 `.ics` 日历提醒生成器
// ============================================================================

export type QuotaResetCadence = 'daily' | 'weekly' | 'monthly';

export interface QuotaResetToolSpec {
  key: string;
  name: string;
  vendor: string;
  cycleLabel: string;
  cadence: QuotaResetCadence;
  rrule: string;
  defaultHour: number; // CST (Asia/Shanghai)
  defaultMinute: number;
  durationMinutes: number;
  description: string;
  url: string;
}

export const QUOTA_RESET_CATALOG: ReadonlyArray<QuotaResetToolSpec> = [
  {
    key: 'claude',
    name: 'Claude / Claude Code',
    vendor: 'Anthropic',
    cycleLabel: '每周一 09:00 巡检（含 5h 滚动窗口）',
    cadence: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    defaultHour: 9,
    defaultMinute: 0,
    durationMinutes: 15,
    description: 'Claude Pro / Max 与 Claude Code 按 5 小时滚动窗口及周度额度周期刷新，提醒检查剩余额度与重置卡。',
    url: 'https://blog.qianxi7988.me/ai-resets?source=claude',
  },
  {
    key: 'codex',
    name: 'OpenAI Codex',
    vendor: 'OpenAI',
    cycleLabel: '每周一 09:30 巡检（5h 窗口 & 周限额）',
    cadence: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    defaultHour: 9,
    defaultMinute: 30,
    durationMinutes: 15,
    description: 'OpenAI Codex CLI / Cloud 配额重置与官方重置卡发放巡检提醒。',
    url: 'https://blog.qianxi7988.me/ai-resets?source=codex',
  },
  {
    key: 'chatgpt',
    name: 'ChatGPT Plus / Pro',
    vendor: 'OpenAI',
    cycleLabel: '每日 10:00 巡检（3h 滚动 & 周度深度推理）',
    cadence: 'daily',
    rrule: 'FREQ=DAILY',
    defaultHour: 10,
    defaultMinute: 0,
    durationMinutes: 15,
    description: 'ChatGPT 推理与多模态对话额度刷新巡检，便于安排高负载任务窗口。',
    url: 'https://blog.qianxi7988.me/ai-resets',
  },
  {
    key: 'gemini',
    name: 'Gemini Advanced / CLI',
    vendor: 'Google',
    cycleLabel: '每日 16:00 CST 重置（PT 00:00）',
    cadence: 'daily',
    rrule: 'FREQ=DAILY',
    defaultHour: 16,
    defaultMinute: 0,
    durationMinutes: 15,
    description: 'Google Gemini API / Gemini CLI 免费与订阅日配额通常于太平洋时间午夜（北京时间 16:00/15:00）刷新。',
    url: 'https://blog.qianxi7988.me/ai-resets',
  },
  {
    key: 'antigravity',
    name: 'Antigravity',
    vendor: 'Google',
    cycleLabel: '每周一 10:00 巡检（额度刷新与公告）',
    cadence: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    defaultHour: 10,
    defaultMinute: 0,
    durationMinutes: 15,
    description: 'Antigravity 模型配额刷新窗口与官方重置公告巡检提醒。',
    url: 'https://blog.qianxi7988.me/ai-resets?source=antigravity',
  },
  {
    key: 'cursor',
    name: 'Cursor Pro / Business',
    vendor: 'Anysphere',
    cycleLabel: '每月 1 日 09:00（月度高速请求重置）',
    cadence: 'monthly',
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1',
    defaultHour: 9,
    defaultMinute: 0,
    durationMinutes: 15,
    description: 'Cursor 月度 Fast Requests / Max Mode 额度周期重置提醒（可导入日历后微调为个人账单日）。',
    url: 'https://blog.qianxi7988.me/ai-resets',
  },
  {
    key: 'windsurf',
    name: 'Windsurf Pro',
    vendor: 'Codeium / Windsurf',
    cycleLabel: '每月 1 日 09:30（月度 Prompt / Flow Credits）',
    cadence: 'monthly',
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1',
    defaultHour: 9,
    defaultMinute: 30,
    durationMinutes: 15,
    description: 'Windsurf 月度 Prompt Credits 与 Flow Action Credits 重置核对提醒。',
    url: 'https://blog.qianxi7988.me/ai-resets',
  },
  {
    key: 'copilot',
    name: 'GitHub Copilot',
    vendor: 'GitHub',
    cycleLabel: '每月 1 日 08:00 CST（UTC 00:00 重置）',
    cadence: 'monthly',
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1',
    defaultHour: 8,
    defaultMinute: 0,
    durationMinutes: 15,
    description: 'GitHub Copilot Premium Requests 于每月 1 日 00:00 UTC（北京时间 08:00）全量重置。',
    url: 'https://blog.qianxi7988.me/ai-resets',
  },
  {
    key: 'grok-bot',
    name: 'Grok / Grok Bot',
    vendor: 'xAI',
    cycleLabel: '每周一 10:30 巡检（滚动窗口与重置）',
    cadence: 'weekly',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    defaultHour: 10,
    defaultMinute: 30,
    durationMinutes: 15,
    description: 'Grok / Grok Bot 配额刷新窗口与社区实测动态巡检提醒。',
    url: 'https://blog.qianxi7988.me/ai-resets?source=grok-bot',
  },
];

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeResetKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 64) return null;
  if (!/^[a-z0-9_-]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * 读取用户置顶关注的 AI 额度重置工具列表；
 * 严格兼容 SSR、隐私模式与损坏/非法 JSON（静默回退为空数组，绝不抛出）。
 */
export function readPinnedResetKeys(storage?: StorageLike | null): string[] {
  try {
    const store = resolveStorage(storage);
    if (!store) return [];
    const raw = store.getItem(PINNED_RESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      const key = normalizeResetKey(item);
      if (key && !seen.has(key)) {
        seen.add(key);
        result.push(key);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function writePinnedResetKeys(
  keys: ReadonlyArray<string>,
  storage?: StorageLike | null,
): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of keys) {
    const key = normalizeResetKey(item);
    if (key && !seen.has(key)) {
      seen.add(key);
      normalized.push(key);
    }
  }
  try {
    const store = resolveStorage(storage);
    store?.setItem(PINNED_RESETS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 隐私模式或存储配额耗尽时静默降级
  }
  return normalized;
}

export function togglePinnedResetKey(
  key: string,
  currentKeys?: ReadonlyArray<string>,
  storage?: StorageLike | null,
): string[] {
  const normalizedKey = normalizeResetKey(key);
  const base = currentKeys ? [...currentKeys] : readPinnedResetKeys(storage);
  if (!normalizedKey) return writePinnedResetKeys(base, storage);

  const next = base.includes(normalizedKey)
    ? base.filter((item) => item !== normalizedKey)
    : [...base, normalizedKey];
  return writePinnedResetKeys(next, storage);
}

export function escapeQuotaIcsText(input: string): string {
  return String(input || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function utf8OctetLength(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

/**
 * RFC 5545 Section 3.1 UTF-8 75 字节安全折行（不截断多字节中文字符）。
 */
export function foldQuotaIcsLine(line: string, maxOctets = 75): string {
  const limit = Math.max(16, maxOctets);
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0x20;
    const chBytes = utf8OctetLength(cp);
    const effectiveLimit = chunks.length === 0 ? limit : limit - 1;
    if (currentBytes + chBytes > effectiveLimit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0 || chunks.length === 0) {
    chunks.push(current);
  }
  return chunks.join('\r\n ');
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatUtcIcsStamp(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

function computeNextResetDateParts(
  cadence: QuotaResetCadence,
  now: Date,
): { year: number; month: number; day: number } {
  // 按 CST (+08:00) 锚定下一次周期日
  const cstMs = now.getTime() + 8 * 3600 * 1000;
  const cst = new Date(cstMs);
  const base = new Date(Date.UTC(cst.getUTCFullYear(), cst.getUTCMonth(), cst.getUTCDate()));

  if (cadence === 'monthly') {
    const dayOfMonth = base.getUTCDate();
    if (dayOfMonth === 1) {
      return { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: 1 };
    }
    const nextMonth = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1));
    return {
      year: nextMonth.getUTCFullYear(),
      month: nextMonth.getUTCMonth() + 1,
      day: 1,
    };
  }

  if (cadence === 'weekly') {
    // 锚定到下一个周一（若今天是周一则取今天）
    const dow = base.getUTCDay(); // 0=Sun, 1=Mon
    const offset = dow === 1 ? 0 : (8 - dow) % 7;
    base.setUTCDate(base.getUTCDate() + offset);
    return {
      year: base.getUTCFullYear(),
      month: base.getUTCMonth() + 1,
      day: base.getUTCDate(),
    };
  }

  return {
    year: base.getUTCFullYear(),
    month: base.getUTCMonth() + 1,
    day: base.getUTCDate(),
  };
}

function formatCstDateTime(
  parts: { year: number; month: number; day: number },
  hour: number,
  minute: number,
  addMinutes = 0,
): string {
  const totalMin = hour * 60 + minute + addMinutes;
  const extraDays = Math.floor(totalMin / 1440);
  const remMin = ((totalMin % 1440) + 1440) % 1440;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + extraDays));
  const h = Math.floor(remMin / 60);
  const m = remMin % 60;
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}T${pad2(h)}${pad2(m)}00`;
}

export interface BuildQuotaResetIcsOptions {
  selectedKeys?: ReadonlyArray<string>;
  liveSources?: ReadonlyArray<AiResetSource>;
  now?: Date;
  timeZone?: string;
  reminderMinutes?: number;
  calendarName?: string;
}

/**
 * 将已关注或全量 AI 工具的额度重置周期编译为标准 RFC 5545 `.ics` 文件，
 * 可直接导入 Apple Calendar / Google Calendar / Outlook。
 */
export function buildQuotaResetIcs(options: BuildQuotaResetIcsOptions = {}): string {
  const tz = (options.timeZone || 'Asia/Shanghai').trim() || 'Asia/Shanghai';
  const now = options.now ?? new Date();
  const dtStamp = formatUtcIcsStamp(now);
  const reminderMin = Math.max(0, Math.min(120, Math.round(options.reminderMinutes ?? 15)));

  const liveSourceMap = new Map<string, AiResetSource>();
  for (const src of options.liveSources || []) {
    liveSourceMap.set(src.key.toLowerCase(), src);
  }

  // 合并内置主流工具目录与动态监控通道
  const catalogByKey = new Map<string, QuotaResetToolSpec>();
  for (const tool of QUOTA_RESET_CATALOG) {
    catalogByKey.set(tool.key, tool);
  }
  for (const src of options.liveSources || []) {
    const k = src.key.toLowerCase();
    if (!catalogByKey.has(k)) {
      catalogByKey.set(k, {
        key: k,
        name: src.label || src.key,
        vendor: src.label || 'AIHOT Monitor',
        cycleLabel: '每周一 10:00 巡检',
        cadence: 'weekly',
        rrule: 'FREQ=WEEKLY;BYDAY=MO',
        defaultHour: 10,
        defaultMinute: 0,
        durationMinutes: 15,
        description: `${src.label || src.key} 公开配额重置通道定期巡检提醒。`,
        url: `${DEFAULT_DEVLOG_ORIGIN}/ai-resets?source=${encodeURIComponent(src.key)}`,
      });
    }
  }

  const normalizedSelected = (options.selectedKeys || [])
    .map((k) => normalizeResetKey(k))
    .filter((k): k is string => Boolean(k));

  const chosenTools: QuotaResetToolSpec[] =
    normalizedSelected.length > 0
      ? normalizedSelected
          .map((key) => catalogByKey.get(key))
          .filter((tool): tool is QuotaResetToolSpec => Boolean(tool))
      : Array.from(catalogByKey.values());

  const finalTools = chosenTools.length > 0 ? chosenTools : [...QUOTA_RESET_CATALOG];

  const calName =
    options.calendarName ||
    (normalizedSelected.length > 0
      ? `DevLog · 已关注 AI 额度重置提醒 (${finalTools.length} 项)`
      : 'DevLog · 全量 AI 工具额度重置日历');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DevLog//AIHOT Quota Reset Reminders//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeQuotaIcsText(calName)}`,
    `X-WR-TIMEZONE:${tz}`,
    'BEGIN:VTIMEZONE',
    `TZID:${tz}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:CST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const tool of finalTools) {
    const startParts = computeNextResetDateParts(tool.cadence, now);
    const dtStart = formatCstDateTime(startParts, tool.defaultHour, tool.defaultMinute, 0);
    const dtEnd = formatCstDateTime(
      startParts,
      tool.defaultHour,
      tool.defaultMinute,
      Math.max(15, tool.durationMinutes),
    );
    const safeKey = tool.key.replace(/[^a-zA-Z0-9_-]/g, '-');
    const dateSlug = `${startParts.year}${pad2(startParts.month)}${pad2(startParts.day)}`;
    const uid = `devlog-quota-reset-${safeKey}-${dateSlug}@blog.qianxi7988.me`;

    const live = liveSourceMap.get(tool.key);
    const latestEvent = live?.events?.[0];
    const descLines: string[] = [
      `工具：${tool.name}（${tool.vendor}）`,
      `重置节奏：${tool.cycleLabel}`,
      tool.description,
    ];
    if (latestEvent?.title) {
      descLines.push(`最近公开记录：${latestEvent.title}`);
    }
    descLines.push(`实时监控面板：${tool.url}`);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;TZID=${tz}:${dtStart}`);
    lines.push(`DTEND;TZID=${tz}:${dtEnd}`);
    lines.push(`RRULE:${tool.rrule}`);
    lines.push(`SUMMARY:${escapeQuotaIcsText(`[AI 额度重置] ${tool.name}`)}`);
    lines.push(`DESCRIPTION:${escapeQuotaIcsText(descLines.join('\n'))}`);
    lines.push(`URL:${tool.url}`);
    lines.push(`CATEGORIES:${escapeQuotaIcsText('DevLog,AIHOT,AI额度重置')}`);
    lines.push('STATUS:CONFIRMED');
    if (reminderMin > 0) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`TRIGGER:-PT${reminderMin}M`);
      lines.push(`DESCRIPTION:${escapeQuotaIcsText(`${tool.name} 额度重置提醒（提前 ${reminderMin} 分钟）`)}`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.map((line) => foldQuotaIcsLine(line, 75)).join('\r\n')}\r\n`;
}

// ============================================================================
// 3. /ai-daily 关键词过滤、晨报合成器（Markdown / 飞书·Slack）与小魄罗信号联动
// ============================================================================

export function filterDailySections(
  sections: ReadonlyArray<AiDailySection>,
  query: string,
): AiDailySection[] {
  const kw = (query || '').trim().toLowerCase();
  if (!kw) return [...sections];

  const matched: AiDailySection[] = [];
  for (const section of sections) {
    const labelHit = (section.label || '').toLowerCase().includes(kw);
    const items = labelHit
      ? section.items || []
      : (section.items || []).filter((item) =>
          `${item.title || ''} ${item.summary || ''} ${item.sourceName || ''}`
            .toLowerCase()
            .includes(kw),
        );
    if (items.length > 0) {
      matched.push({
        ...section,
        items,
      });
    }
  }
  return matched;
}

export function filterDailyFlashes(
  flashes: ReadonlyArray<AiDailyFlash> | undefined,
  query: string,
): AiDailyFlash[] {
  const list = flashes || [];
  const kw = (query || '').trim().toLowerCase();
  if (!kw) return [...list];
  return list.filter((flash) =>
    `${flash.title || ''} ${flash.summary || ''} ${flash.sourceName || ''}`
      .toLowerCase()
      .includes(kw),
  );
}

export type DailyBriefFormat = 'markdown' | 'im';

export interface BuildDailyBriefOptions {
  format?: DailyBriefFormat;
  query?: string;
  maxItemsPerSection?: number;
  maxFlashes?: number;
}

/**
 * 一键合成《今日 AI 前沿情报极速晨报》：
 * - `markdown`：标准 GFM 晨报，适合导出 `.md`、归档 Notion / Obsidian；
 * - `im`：飞书 / Slack / 企微团队群极速播报版，结构紧凑、易扫读。
 */
export function buildAiDailyMorningBrief(
  daily: AiDailyPayload,
  options: BuildDailyBriefOptions = {},
): string {
  const format = options.format || 'markdown';
  const query = (options.query || '').trim();
  const maxItems = Math.max(1, options.maxItemsPerSection ?? 5);
  const maxFlashes = Math.max(0, options.maxFlashes ?? 5);

  const sections = filterDailySections(daily.sections || [], query);
  const flashes = filterDailyFlashes(daily.flashes, query).slice(0, maxFlashes);
  const totalCount = sections.reduce((sum, sec) => sum + (sec.items?.length || 0), 0);
  const dateLabel = daily.date || '今日';

  if (format === 'im') {
    const lines: string[] = [
      `🌅 【今日 AI 前沿情报极速晨报｜${dateLabel}】`,
      ...(query ? [`🔎 关键词聚焦：${query}（命中 ${totalCount} 条）`] : [`📊 共 ${sections.length} 个板块 · ${totalCount} 条核心简报`]),
    ];
    if (daily.lead?.leadParagraph && !query) {
      lines.push('', `💡 今日导语：${daily.lead.leadParagraph.trim()}`);
    }

    for (const sec of sections) {
      lines.push('', `▸ ${sec.label}`);
      for (const item of (sec.items || []).slice(0, maxItems)) {
        const src = item.sourceName ? ` [${item.sourceName}]` : '';
        const summary = item.summary ? ` — ${item.summary.trim().slice(0, 120)}` : '';
        lines.push(`• ${item.title}${src}${summary}`);
        if (item.sourceUrl) {
          lines.push(`  🔗 ${item.sourceUrl}`);
        }
      }
    }

    if (flashes.length > 0) {
      lines.push('', '⚡ 速览快讯');
      for (const flash of flashes) {
        if (!flash.title) continue;
        const src = flash.sourceName ? ` (${flash.sourceName})` : '';
        lines.push(`• ${flash.title}${src}`);
      }
    }

    lines.push('', `📡 完整日报与历史归档：${DEFAULT_DEVLOG_ORIGIN}/ai-daily`);
    return `${lines.join('\n')}\n`;
  }

  // Standard Markdown (.md)
  const lines: string[] = [
    `# 今日 AI 前沿情报极速晨报 · ${dateLabel}`,
    '',
    `- **期次日期**：${dateLabel}`,
    `- **收录规模**：${sections.length} 个板块 · ${totalCount} 条简报${flashes.length ? ` · ${flashes.length} 条快讯` : ''}`,
    ...(query ? [`- **筛选关键词**：\`${query}\``] : []),
    `- **在线阅读**：[DevLog AI 日报](${DEFAULT_DEVLOG_ORIGIN}/ai-daily)`,
  ];

  if (daily.lead?.leadParagraph) {
    lines.push('', '## 今日导语', '');
    if (daily.lead.title) {
      lines.push(`**${daily.lead.title}**`, '');
    }
    lines.push(`> ${daily.lead.leadParagraph.trim()}`);
  }

  for (const sec of sections) {
    lines.push('', `## ${sec.label}`, '');
    (sec.items || []).slice(0, maxItems).forEach((item, idx) => {
      const titleLink = item.sourceUrl ? `[${item.title}](${item.sourceUrl})` : item.title;
      const srcTag = item.sourceName ? ` *(${item.sourceName})*` : '';
      lines.push(`${idx + 1}. **${titleLink}**${srcTag}`);
      if (item.summary) {
        lines.push(`   - ${item.summary.trim()}`);
      }
    });
  }

  if (flashes.length > 0) {
    lines.push('', '## 今日快讯', '');
    for (const flash of flashes) {
      if (!flash.title) continue;
      const link = flash.sourceUrl ? `[${flash.title}](${flash.sourceUrl})` : flash.title;
      const src = flash.sourceName ? ` — ${flash.sourceName}` : '';
      lines.push(`- ${link}${src}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * 构造发送给小魄罗（`poro-ask`）的硬核工程信号提炼 Prompt。
 */
export function buildDailyPoroSignalsPrompt(
  daily: AiDailyPayload,
  query = '',
): string {
  const sections = filterDailySections(daily.sections || [], query);
  const headlines: string[] = [];
  for (const sec of sections) {
    for (const item of (sec.items || []).slice(0, 3)) {
      const brief = item.summary ? `：${item.summary.trim().slice(0, 80)}` : '';
      headlines.push(`- [${sec.label}] ${item.title}${brief}`);
      if (headlines.length >= 12) break;
    }
    if (headlines.length >= 12) break;
  }

  const filterNote = query.trim() ? `（当前聚焦关键词：${query.trim()}）` : '';
  const leadNote = daily.lead?.leadParagraph
    ? `\n今日导语：${daily.lead.leadParagraph.trim().slice(0, 180)}`
    : '';

  return [
    `请结合 ${daily.date || '今日'} AI 日报情报${filterNote}，帮我提炼今日最值得深挖的 3 条硬核工程信号：`,
    '要求对每条信号分别给出：① 核心技术突破/工程变化；② 对 LLM 架构/推理部署/Agent 工程的实际影响；③ 建议优先验证或跟进的 1 个落地动作。',
    leadNote,
    headlines.length > 0 ? `\n今日核心条目摘录：\n${headlines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function dispatchPoroAsk(question: string): boolean {
  const text = (question || '').trim();
  if (!text || typeof window === 'undefined') return false;
  window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question: text } }));
  return true;
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    const blob = new Blob([content], { type: mimeType });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    }
    return false;
  } catch {
    return false;
  }
}
