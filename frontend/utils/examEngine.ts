/**
 * 五大 AI 教学专栏通关认证统考与赛博学术荣誉证书引擎（Wave 14 + Wave 24 300 题权威题库升级）。
 *
 * 设计原则：
 * 1. 零外部依赖、零服务端写库：内置 5 大专栏 × 60 题（共 300 道高区分度结构化权威题库），
 *    并可与 `/api/v1/deck/cards` 卡组智能融合，支持标准 12 题、深度 24 题、全库 60 题刷题三种模式。
 * 2. 严格覆盖三维度考察：核心数学公式辨析（formula）、系统架构选型权衡（architecture）、工程踩坑反模式诊断（antipattern），
 *    支持未做题优先调度（localStorage['devlog:exam-seen:v1']），连续重考避免重复刷到旧题。
 * 3. 通关认证与安全证书：得分 >= 80%（12 题 >= 10/12，24 题 >= 20/24，60 题 >= 48/60）自动签发确定性防伪指纹（DL-YYYY-XXXX），
 *    持久化至 localStorage['devlog:curriculum-certs:v1']（损坏 JSON 自动自愈），
 *    生成严格 XML 转义、无 foreignObject 的赛博学术荣誉证书 SVG 与 2× Retina PNG 导出。
 */

import {
  FlashcardItem,
  extractCardCoreConclusion,
  formatLocalDateKey,
  triggerTextFileDownload,
} from './srsScheduler';
import {
  ALL_BUILTIN_EXAM_BANK,
  EXAM_BANK_BY_TRACK,
  type RawBankQuestion,
} from './examBanks';

export { ALL_BUILTIN_EXAM_BANK, EXAM_BANK_BY_TRACK };
export type { RawBankQuestion };

export type CoreCurriculumTrackId =
  | 'embodied-zero-to-vla'
  | 'agent-engineering'
  | 'llm-arch-inference'
  | 'rl-post-training'
  | 'multimodal-world-models';

export type ExamTrackId = CoreCurriculumTrackId | 'grand-master';

export type ExamQuestionDimension = 'formula' | 'architecture' | 'antipattern';

export type ExamOptionLabel = 'A' | 'B' | 'C' | 'D';

export type ExamModePreset = 'standard-12' | 'deep-24' | 'practice-all';

export const EXAM_OPTION_LABELS: readonly ExamOptionLabel[] = ['A', 'B', 'C', 'D'] as const;

export const EXAM_QUESTION_COUNT = 12;
export const EXAM_DURATION_SECONDS = 15 * 60; // 15 分钟限时统考
export const EXAM_PASS_THRESHOLD_PCT = 80;
export const EXAM_PASS_MIN_CORRECT = 10;
export const CURRICULUM_CERTS_STORAGE_KEY = 'devlog:curriculum-certs:v1';
export const EXAM_SEEN_STORAGE_KEY = 'devlog:exam-seen:v1';
export const DEFAULT_CERT_HOLDER_NAME = 'DevLog AI Researcher';

export interface ExamModePresetSpec {
  id: ExamModePreset;
  label: string;
  shortLabel: string;
  questionCount: number;
  durationSeconds: number;
  timed: boolean;
  immediateFeedback: boolean;
  passThresholdPct: number;
  description: string;
}

export const EXAM_MODE_PRESETS: Record<ExamModePreset, ExamModePresetSpec> = {
  'standard-12': {
    id: 'standard-12',
    label: '标准统考',
    shortLabel: '标准统考 12 题·15m',
    questionCount: 12,
    durationSeconds: EXAM_DURATION_SECONDS,
    timed: true,
    immediateFeedback: false,
    passThresholdPct: EXAM_PASS_THRESHOLD_PCT,
    description: '12 题 · 15 分钟限时 · ≥80%（10/12）通关授证',
  },
  'deep-24': {
    id: 'deep-24',
    label: '深度统考',
    shortLabel: '深度统考 24 题·30m',
    questionCount: 24,
    durationSeconds: 30 * 60,
    timed: true,
    immediateFeedback: false,
    passThresholdPct: EXAM_PASS_THRESHOLD_PCT,
    description: '24 题 · 30 分钟限时 · ≥80%（20/24）通关授证',
  },
  'practice-all': {
    id: 'practice-all',
    label: '全库刷题',
    shortLabel: '全库刷题 60 题·即时解析',
    questionCount: 60,
    durationSeconds: 0,
    timed: false,
    immediateFeedback: true,
    passThresholdPct: EXAM_PASS_THRESHOLD_PCT,
    description: '全板块 60 题自由刷题 · 即时揭晓解析 · 无倒计时压力（全栈宗师跨 5 专栏各抽 12 题）',
  },
};

export const EXAM_MODE_PRESET_LIST: readonly ExamModePresetSpec[] = [
  EXAM_MODE_PRESETS['standard-12'],
  EXAM_MODE_PRESETS['deep-24'],
  EXAM_MODE_PRESETS['practice-all'],
] as const;

export function getExamModePresetSpec(mode: ExamModePreset): ExamModePresetSpec {
  return EXAM_MODE_PRESETS[mode] ?? EXAM_MODE_PRESETS['standard-12'];
}

export const EXAM_DIMENSION_META: Record<
  ExamQuestionDimension,
  { label: string; shortLabel: string; english: string }
> = {
  formula: {
    label: '核心数学公式辨析',
    shortLabel: '数学公式',
    english: 'MATH & THEORY',
  },
  architecture: {
    label: '系统架构选型权衡',
    shortLabel: '架构权衡',
    english: 'ARCHITECTURE',
  },
  antipattern: {
    label: '工程踩坑反模式诊断',
    shortLabel: '反模式诊断',
    english: 'ANTI-PATTERNS',
  },
};

export interface ExamTrackSpec {
  id: ExamTrackId;
  title: string;
  englishTitle: string;
  shortLabel: string;
  tagline: string;
  lessonCount: number;
  accentHex: string;
  secondaryHex: string;
  badgeSlug: string;
  certCodePrefix: string;
  isGrandMaster?: boolean;
}

export const CURRICULUM_EXAM_TRACKS: readonly ExamTrackSpec[] = [
  {
    id: 'embodied-zero-to-vla',
    title: '具身智能与 VLA',
    englishTitle: 'Embodied AI & Vision-Language-Action Systems',
    shortLabel: '具身智能',
    tagline: '6-DoF 坐标变换、ACT 动作分块、Diffusion Policy、Sim2Real 与 π0 快慢脑分层控制',
    lessonCount: 12,
    accentHex: '#38BDF8',
    secondaryHex: '#6366F1',
    badgeSlug: 'Embodied_VLA',
    certCodePrefix: 'VLA',
  },
  {
    id: 'agent-engineering',
    title: 'Agent 系统工程',
    englishTitle: 'Production Agentic Systems & Harness Engineering',
    shortLabel: 'Agent 工程',
    tagline: 'ReAct 状态机、MCP 协议、Context Rot 防治、MicroVM 沙盒隔离与确定性 Harness 闸门',
    lessonCount: 12,
    accentHex: '#A78BFA',
    secondaryHex: '#EC4899',
    badgeSlug: 'Agent_Engineering',
    certCodePrefix: 'AGT',
  },
  {
    id: 'llm-arch-inference',
    title: '大模型架构与推理加速',
    englishTitle: 'Modern LLM Architecture & High-Throughput Inference',
    shortLabel: '大模型推理',
    tagline: 'Roofline 带宽墙、DeepSeek MLA 矩阵吸收、MoE 负载均衡、PagedAttention 与 PD 分离',
    lessonCount: 11,
    accentHex: '#34D399',
    secondaryHex: '#0EA5E9',
    badgeSlug: 'LLM_Inference',
    certCodePrefix: 'LLM',
  },
  {
    id: 'rl-post-training',
    title: '强化学习与后训练对齐',
    englishTitle: 'Reinforcement Learning & Post-Training Alignment',
    shortLabel: 'RL 后训练',
    tagline: 'Bellman 最优、GAE/PPO 裁剪、DPO 隐式奖励、GRPO 组内相对优势与 RLVR 推理涌现',
    lessonCount: 11,
    accentHex: '#F59E0B',
    secondaryHex: '#F43F5E',
    badgeSlug: 'RL_Post_Training',
    certCodePrefix: 'RLP',
  },
  {
    id: 'multimodal-world-models',
    title: '多模态与世界模型',
    englishTitle: 'Multimodal Understanding, Generation & World Models',
    shortLabel: '多模态与世界模型',
    tagline: 'ViT/SigLIP 跨模态对齐、AnyRes 动态高分、Flow Matching/DiT、3D VAE 与 V-JEPA 世界模型',
    lessonCount: 10,
    accentHex: '#22D3EE',
    secondaryHex: '#14B8A6',
    badgeSlug: 'Multimodal_World_Models',
    certCodePrefix: 'MMW',
  },
  {
    id: 'grand-master',
    title: '全栈综合宗师统考',
    englishTitle: 'Full-Stack AI Systems Grand Master Certification',
    shortLabel: '全栈宗师',
    tagline: '横跨五大专栏 56 讲核心硬核考点：公式推导 × 系统架构 × 生产级反模式全栈终极验收',
    lessonCount: 56,
    accentHex: '#FBBF24',
    secondaryHex: '#38BDF8',
    badgeSlug: 'AI_Grand_Master',
    certCodePrefix: 'GMS',
    isGrandMaster: true,
  },
] as const;

export const CORE_TRACK_IDS: readonly CoreCurriculumTrackId[] = [
  'embodied-zero-to-vla',
  'agent-engineering',
  'llm-arch-inference',
  'rl-post-training',
  'multimodal-world-models',
] as const;

const TRACK_MAP = new Map<ExamTrackId, ExamTrackSpec>(
  CURRICULUM_EXAM_TRACKS.map((t) => [t.id, t]),
);

const BANK_ID_TO_TRACK = new Map<string, CoreCurriculumTrackId>(
  ALL_BUILTIN_EXAM_BANK.map((q) => [q.id, q.trackId]),
);

export function isValidExamTrackId(value: string | null | undefined): value is ExamTrackId {
  if (!value) return false;
  return TRACK_MAP.has(value as ExamTrackId);
}

export function getExamTrackSpec(trackId: ExamTrackId): ExamTrackSpec {
  return TRACK_MAP.get(trackId) ?? CURRICULUM_EXAM_TRACKS[0];
}

export interface ExamTrackBankBreakdown {
  total: number;
  formula: number;
  architecture: number;
  antipattern: number;
}

export function getTotalBuiltinBankCount(): number {
  return ALL_BUILTIN_EXAM_BANK.length;
}

export function getTrackBankCount(trackId: ExamTrackId): number {
  if (trackId === 'grand-master') {
    return ALL_BUILTIN_EXAM_BANK.length;
  }
  return EXAM_BANK_BY_TRACK[trackId]?.length ?? 0;
}

export function getTrackBankBreakdown(trackId: ExamTrackId): ExamTrackBankBreakdown {
  const pool =
    trackId === 'grand-master' ? ALL_BUILTIN_EXAM_BANK : (EXAM_BANK_BY_TRACK[trackId] ?? []);
  let formula = 0;
  let architecture = 0;
  let antipattern = 0;
  for (const q of pool) {
    if (q.dimension === 'formula') formula += 1;
    else if (q.dimension === 'architecture') architecture += 1;
    else if (q.dimension === 'antipattern') antipattern += 1;
  }
  return {
    total: pool.length,
    formula,
    architecture,
    antipattern,
  };
}

export interface ExamOption {
  label: ExamOptionLabel;
  text: string;
  isCorrect: boolean;
}

export interface ExamQuestion {
  id: string;
  trackId: CoreCurriculumTrackId;
  dimension: ExamQuestionDimension;
  dimensionLabel: string;
  difficulty: 'intermediate' | 'advanced';
  prompt: string;
  options: ExamOption[];
  correctIndex: number;
  explanation: string;
  keyTakeaway: string;
  source: 'bank' | 'deck';
  sourceUrl?: string | null;
  sourceTitle?: string;
  tags: string[];
}

export interface AssembleExamOptions {
  questionCount?: number;
  excludeIds?: ReadonlySet<string>;
  includeDeckBlend?: boolean;
}

export interface ExamDimensionScore {
  dimension: ExamQuestionDimension;
  label: string;
  total: number;
  correct: number;
  pct: number;
  stars: number; // 1..5
}

export interface ExamQuestionResult {
  question: ExamQuestion;
  selectedIndex: number | null;
  isCorrect: boolean;
}

export interface CurriculumCertificateRecord {
  certId: string;
  trackId: ExamTrackId;
  trackTitle: string;
  englishTitle: string;
  holderName: string;
  scorePct: number;
  correctCount: number;
  totalCount: number;
  gradeTier: string;
  issuedDate: string;
  issuedAtMs: number;
  elapsedSeconds: number;
  dimensions: ExamDimensionScore[];
}

export interface ExamEvaluationResult {
  trackId: ExamTrackId;
  totalCount: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  scorePct: number;
  passed: boolean;
  gradeTier: string;
  elapsedSeconds: number;
  dimensions: ExamDimensionScore[];
  perQuestionResults: ExamQuestionResult[];
  wrongItems: ExamQuestionResult[];
  certificate: CurriculumCertificateRecord | null;
}

export type CurriculumCertStore = Partial<Record<ExamTrackId, CurriculumCertificateRecord>>;

export type ExamSeenStore = Partial<Record<ExamTrackId, string[]>>;

// ============================================================================
// 确定性哈希与 PRNG 工具
// ============================================================================

function fnv1a32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normalizeTextKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function prioritizeUnseen(
  pool: readonly RawBankQuestion[],
  excludeIds: ReadonlySet<string> | undefined,
  rng: () => number,
): RawBankQuestion[] {
  if (!excludeIds || excludeIds.size === 0) {
    return shuffleWithRng(pool, rng);
  }
  const unseen: RawBankQuestion[] = [];
  const seen: RawBankQuestion[] = [];
  for (const q of pool) {
    if (excludeIds.has(q.id)) {
      seen.push(q);
    } else {
      unseen.push(q);
    }
  }
  return [...shuffleWithRng(unseen, rng), ...shuffleWithRng(seen, rng)];
}

function materializeBankQuestion(raw: RawBankQuestion, rng: () => number): ExamQuestion {
  const rawOptions = shuffleWithRng(
    [
      { text: raw.correct, isCorrect: true },
      ...raw.distractors.map((text) => ({ text, isCorrect: false })),
    ],
    rng,
  );
  const options: ExamOption[] = rawOptions.map((item, idx) => ({
    label: EXAM_OPTION_LABELS[idx],
    text: item.text,
    isCorrect: item.isCorrect,
  }));
  const correctIndex = options.findIndex((o) => o.isCorrect);

  return {
    id: raw.id,
    trackId: raw.trackId,
    dimension: raw.dimension,
    dimensionLabel: EXAM_DIMENSION_META[raw.dimension].label,
    difficulty: raw.difficulty,
    prompt: raw.prompt,
    options,
    correctIndex,
    explanation: raw.explanation,
    keyTakeaway: raw.keyTakeaway,
    source: 'bank',
    sourceUrl: `/collections`,
    sourceTitle: `${getExamTrackSpec(raw.trackId).title} · 认证题库`,
    tags: [...raw.tags],
  };
}

function inferDimensionFromCard(card: FlashcardItem): ExamQuestionDimension {
  const text = `${card.question} ${card.answer} ${(card.tags || []).join(' ')}`.toLowerCase();
  if (/反模式|踩坑|陷阱|崩塌|雪崩|泄漏|故障|阻塞|抖动|作弊|hacking|collapse|oom|429/.test(text)) {
    return 'antipattern';
  }
  if (/公式|\$|方程|推导|梯度|复杂度|o\(|kl|softmax|sigmoid|矩阵|方差|偏差|量化|算术强度|bellman|elbo/.test(text)) {
    return 'formula';
  }
  return 'architecture';
}

function isCoreTrackId(track: string | undefined): track is CoreCurriculumTrackId {
  return Boolean(track && (CORE_TRACK_IDS as readonly string[]).includes(track));
}

function buildDeckDerivedQuestions(
  trackId: ExamTrackId,
  cards: readonly FlashcardItem[],
  maxCount: number,
  rng: () => number,
  excludeIds?: ReadonlySet<string>,
): ExamQuestion[] {
  if (!Array.isArray(cards) || cards.length < 4 || maxCount <= 0) return [];

  const cleanEntries = cards
    .filter((c) => Boolean(c?.id && c?.question?.trim()))
    .map((card) => {
      const conclusion = extractCardCoreConclusion(card);
      return { card, conclusion, norm: normalizeTextKey(conclusion) };
    })
    .filter((e) => e.conclusion.length >= 8);

  if (cleanEntries.length < 4) return [];

  const matched =
    trackId === 'grand-master'
      ? cleanEntries.filter((e) => isCoreTrackId(e.card.deck_track))
      : cleanEntries.filter((e) => e.card.deck_track === trackId);

  if (matched.length === 0) return [];

  const unseenMatched = excludeIds?.size
    ? matched.filter((e) => !excludeIds.has(`deck:${e.card.id}`))
    : matched;
  const seenMatched = excludeIds?.size
    ? matched.filter((e) => excludeIds.has(`deck:${e.card.id}`))
    : [];
  const pickedTargets = [...shuffleWithRng(unseenMatched, rng), ...shuffleWithRng(seenMatched, rng)];
  const derived: ExamQuestion[] = [];
  const usedPrompts = new Set<string>();

  for (const target of pickedTargets) {
    if (derived.length >= maxCount) break;
    const promptKey = normalizeTextKey(target.card.question);
    if (usedPrompts.has(promptKey)) continue;

    // 优先同赛道干扰项，再从全库补齐 3 个互异选项
    const sameTrack = cleanEntries.filter(
      (e) =>
        e.card.id !== target.card.id &&
        e.norm !== target.norm &&
        e.card.deck_track === target.card.deck_track,
    );
    const otherTracks = cleanEntries.filter(
      (e) =>
        e.card.id !== target.card.id &&
        e.norm !== target.norm &&
        e.card.deck_track !== target.card.deck_track,
    );
    const orderedCandidates = [...shuffleWithRng(sameTrack, rng), ...shuffleWithRng(otherTracks, rng)];
    const distractors: string[] = [];
    const seenNorms = new Set<string>([target.norm]);
    for (const cand of orderedCandidates) {
      if (seenNorms.has(cand.norm)) continue;
      seenNorms.add(cand.norm);
      distractors.push(cand.conclusion);
      if (distractors.length === 3) break;
    }
    if (distractors.length < 3) continue;

    const dimension = inferDimensionFromCard(target.card);
    const resolvedTrack: CoreCurriculumTrackId = isCoreTrackId(target.card.deck_track)
      ? target.card.deck_track
      : 'llm-arch-inference';

    const rawOptions = shuffleWithRng(
      [
        { text: target.conclusion, isCorrect: true },
        ...distractors.map((text) => ({ text, isCorrect: false })),
      ],
      rng,
    );
    const options: ExamOption[] = rawOptions.map((item, idx) => ({
      label: EXAM_OPTION_LABELS[idx],
      text: item.text,
      isCorrect: item.isCorrect,
    }));
    const correctIndex = options.findIndex((o) => o.isCorrect);

    usedPrompts.add(promptKey);
    derived.push({
      id: `deck:${target.card.id}`,
      trackId: resolvedTrack,
      dimension,
      dimensionLabel: EXAM_DIMENSION_META[dimension].label,
      difficulty: target.card.difficulty === 'advanced' ? 'advanced' : 'intermediate',
      prompt: target.card.question.trim(),
      options,
      correctIndex,
      explanation: target.card.answer?.trim() || target.conclusion,
      keyTakeaway: target.conclusion,
      source: 'deck',
      sourceUrl: target.card.source_url ?? null,
      sourceTitle: target.card.source_title || target.card.deck_track_label || '专栏闪卡提炼',
      tags: Array.isArray(target.card.tags) ? target.card.tags.slice(0, 4) : [],
    });
  }

  return derived;
}

/**
 * 稳定组装专栏认证统考/刷题试卷（100% 向后兼容）：
 * - 默认 `questionCount = 12`（`standard-12`），支持 `24`（`deep-24`）与 `60`（`practice-all`）；
 * - 支持 `options.excludeIds` 优先抽取未刷过的题库考题，连续重考避免重复；
 * - 5 大核心专栏与全栈宗师统考（grand-master）严格保证三维度均衡覆盖，且宗师模式均衡横跨全部 5 大专栏
 *   （60 题全库刷题模式下每专栏恰好 12 题 = 4 公式 + 4 架构 + 4 反模式）；
 * - 离线或 cards 为空时无缝全量采用内置 300 题权威题库，零报错。
 */
export function assembleCurriculumExam(
  trackId: ExamTrackId,
  cards: readonly FlashcardItem[] = [],
  seed?: string | number,
  options?: AssembleExamOptions,
): ExamQuestion[] {
  const safeTrack: ExamTrackId = isValidExamTrackId(trackId) ? trackId : 'llm-arch-inference';
  const maxBankForTrack = getTrackBankCount(safeTrack);
  const requestedCount = options?.questionCount ?? EXAM_QUESTION_COUNT;
  const targetCount = Math.max(1, Math.min(maxBankForTrack, Math.floor(requestedCount)));
  const excludeIds = options?.excludeIds;
  const includeDeckBlend =
    options?.includeDeckBlend !== undefined ? options.includeDeckBlend : targetCount < 60;

  const effectiveSeed = fnv1a32(
    seed !== undefined ? `${safeTrack}|${String(seed)}` : `${safeTrack}|default-v1`,
  );
  const rng = createMulberry32(effectiveSeed);

  const maxDeckCount = includeDeckBlend
    ? targetCount >= 24
      ? 4
      : Math.min(3, Math.floor(targetCount / 4))
    : 0;
  const deckQuestions =
    maxDeckCount > 0 ? buildDeckDerivedQuestions(safeTrack, cards, maxDeckCount, rng, excludeIds) : [];
  const usedPrompts = new Set<string>(deckQuestions.map((q) => normalizeTextKey(q.prompt)));

  const dims: ExamQuestionDimension[] = ['formula', 'architecture', 'antipattern'];
  const needBank = Math.max(0, targetCount - deckQuestions.length);
  let selectedBankRaw: RawBankQuestion[] = [];

  if (safeTrack === 'grand-master') {
    // 全栈宗师统考：确保 5 大专栏均衡抽题（12 题全覆盖 5 专栏，24 题每专栏 4-5 题，60 题每专栏恰好 12 题）
    const trackOrder = shuffleWithRng(CORE_TRACK_IDS, rng);
    const byTrackDim = new Map<
      CoreCurriculumTrackId,
      Record<ExamQuestionDimension, RawBankQuestion[]>
    >();
    const trackCounts: Record<CoreCurriculumTrackId, number> = {
      'embodied-zero-to-vla': 0,
      'agent-engineering': 0,
      'llm-arch-inference': 0,
      'rl-post-training': 0,
      'multimodal-world-models': 0,
    };
    const trackDimCounts = new Map<CoreCurriculumTrackId, Record<ExamQuestionDimension, number>>();
    const dimCounts: Record<ExamQuestionDimension, number> = {
      formula: 0,
      architecture: 0,
      antipattern: 0,
    };

    for (const dq of deckQuestions) {
      trackCounts[dq.trackId] = (trackCounts[dq.trackId] ?? 0) + 1;
      dimCounts[dq.dimension] += 1;
    }

    for (const tid of trackOrder) {
      const tPool = (EXAM_BANK_BY_TRACK[tid] ?? []).filter(
        (q) => !usedPrompts.has(normalizeTextKey(q.prompt)),
      );
      byTrackDim.set(tid, {
        formula: prioritizeUnseen(
          tPool.filter((q) => q.dimension === 'formula'),
          excludeIds,
          rng,
        ),
        architecture: prioritizeUnseen(
          tPool.filter((q) => q.dimension === 'architecture'),
          excludeIds,
          rng,
        ),
        antipattern: prioritizeUnseen(
          tPool.filter((q) => q.dimension === 'antipattern'),
          excludeIds,
          rng,
        ),
      });
      trackDimCounts.set(tid, {
        formula: deckQuestions.filter((q) => q.trackId === tid && q.dimension === 'formula').length,
        architecture: deckQuestions.filter((q) => q.trackId === tid && q.dimension === 'architecture')
          .length,
        antipattern: deckQuestions.filter((q) => q.trackId === tid && q.dimension === 'antipattern')
          .length,
      });
    }

    const chosen: RawBankQuestion[] = [];
    while (chosen.length < needBank) {
      const candidateTracks = trackOrder.filter((tid) => {
        const queues = byTrackDim.get(tid);
        return Boolean(
          queues &&
            (queues.formula.length > 0 ||
              queues.architecture.length > 0 ||
              queues.antipattern.length > 0),
        );
      });
      if (candidateTracks.length === 0) break;

      candidateTracks.sort((a, b) => trackCounts[a] - trackCounts[b]);
      const pickedTrack = candidateTracks[0];
      const queues = byTrackDim.get(pickedTrack)!;
      const tDims = trackDimCounts.get(pickedTrack)!;

      const availableDims = dims
        .filter((d) => queues[d].length > 0)
        .sort((a, b) => {
          if (tDims[a] !== tDims[b]) return tDims[a] - tDims[b];
          return dimCounts[a] - dimCounts[b];
        });
      if (availableDims.length === 0) break;

      const pickedDim = availableDims[0];
      const next = queues[pickedDim].shift();
      if (next) {
        chosen.push(next);
        trackCounts[pickedTrack] += 1;
        tDims[pickedDim] += 1;
        dimCounts[pickedDim] += 1;
      }
    }
    selectedBankRaw = chosen;
  } else {
    const trackBank = (EXAM_BANK_BY_TRACK[safeTrack] ?? []).filter(
      (q) => !usedPrompts.has(normalizeTextKey(q.prompt)),
    );

    const byDim: Record<ExamQuestionDimension, RawBankQuestion[]> = {
      formula: prioritizeUnseen(
        trackBank.filter((q) => q.dimension === 'formula'),
        excludeIds,
        rng,
      ),
      architecture: prioritizeUnseen(
        trackBank.filter((q) => q.dimension === 'architecture'),
        excludeIds,
        rng,
      ),
      antipattern: prioritizeUnseen(
        trackBank.filter((q) => q.dimension === 'antipattern'),
        excludeIds,
        rng,
      ),
    };
    const dimCounts: Record<ExamQuestionDimension, number> = {
      formula: deckQuestions.filter((q) => q.dimension === 'formula').length,
      architecture: deckQuestions.filter((q) => q.dimension === 'architecture').length,
      antipattern: deckQuestions.filter((q) => q.dimension === 'antipattern').length,
    };
    const chosen: RawBankQuestion[] = [];

    while (chosen.length < needBank) {
      const sortedDims = [...dims]
        .filter((d) => byDim[d].length > 0)
        .sort((a, b) => dimCounts[a] - dimCounts[b]);
      if (sortedDims.length === 0) break;
      const d = sortedDims[0];
      const next = byDim[d].shift();
      if (next) {
        chosen.push(next);
        dimCounts[d] += 1;
      }
    }
    selectedBankRaw = chosen;
  }

  const bankQuestions = selectedBankRaw.map((raw) => materializeBankQuestion(raw, rng));
  const combined = shuffleWithRng([...bankQuestions, ...deckQuestions], rng).slice(0, targetCount);

  return combined;
}

// ============================================================================
// 判分、防伪指纹与 localStorage 证书 / 已刷题记录持久化
// ============================================================================

export function sanitizeHolderName(name?: string | null): string {
  const cleaned = (name || '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
  return cleaned || DEFAULT_CERT_HOLDER_NAME;
}

/**
 * 生成确定性学术防伪指纹（如 `DL-2026-7A3F`）。
 * 相同 `(trackId, holderName, scorePct, issuedDate, correctCount, totalCount)` 永远输出同一指纹。
 */
export function generateCertFingerprint(params: {
  trackId: ExamTrackId;
  holderName: string;
  scorePct: number;
  issuedDate: string;
  correctCount: number;
  totalCount: number;
}): string {
  const yearMatch = /^(\d{4})/.exec(params.issuedDate || '');
  const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
  const payload = [
    params.trackId,
    sanitizeHolderName(params.holderName).toLowerCase(),
    String(params.scorePct),
    params.issuedDate,
    `${params.correctCount}/${params.totalCount}`,
  ].join('|');
  const hex4 = (fnv1a32(payload) & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  return `DL-${year}-${hex4}`;
}

export function getExamGradeTier(scorePct: number): string {
  if (scorePct >= 92) return 'Distinction · 卓越宗师';
  if (scorePct >= EXAM_PASS_THRESHOLD_PCT) return 'Honors Pass · 荣誉通关';
  if (scorePct >= 60) return 'Near Pass · 差临门一脚';
  return 'Needs Review · 基础重塑';
}

function scoreToStars(pct: number, total: number): number {
  if (total <= 0) return 3;
  if (pct >= 95) return 5;
  if (pct >= 75) return 4;
  if (pct >= 50) return 3;
  if (pct >= 25) return 2;
  return 1;
}

export function gradeExamAttempt(params: {
  trackId: ExamTrackId;
  questions: readonly ExamQuestion[];
  answers: Record<string, number | null | undefined>;
  elapsedSeconds: number;
  holderName?: string;
  issuedAtMs?: number;
}): ExamEvaluationResult {
  const { trackId, questions, answers } = params;
  const issuedAtMs = params.issuedAtMs ?? Date.now();
  const safeElapsed = Math.max(1, Math.floor(params.elapsedSeconds || 1));

  const perQuestionResults: ExamQuestionResult[] = questions.map((question) => {
    const rawSelected = answers[question.id];
    const selectedIndex =
      typeof rawSelected === 'number' && rawSelected >= 0 && rawSelected < question.options.length
        ? rawSelected
        : null;
    const isCorrect = selectedIndex !== null && selectedIndex === question.correctIndex;
    return { question, selectedIndex, isCorrect };
  });

  const totalCount = perQuestionResults.length;
  const answeredCount = perQuestionResults.filter((r) => r.selectedIndex !== null).length;
  const correctCount = perQuestionResults.filter((r) => r.isCorrect).length;
  const wrongItems = perQuestionResults.filter((r) => !r.isCorrect);
  const wrongCount = wrongItems.length;
  const scorePct = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const minRequiredCorrect =
    totalCount === EXAM_QUESTION_COUNT
      ? EXAM_PASS_MIN_CORRECT
      : Math.ceil((totalCount * EXAM_PASS_THRESHOLD_PCT) / 100);
  const passed =
    totalCount > 0 && scorePct >= EXAM_PASS_THRESHOLD_PCT && correctCount >= minRequiredCorrect;
  const gradeTier = getExamGradeTier(scorePct);

  const dims: ExamQuestionDimension[] = ['formula', 'architecture', 'antipattern'];
  const dimensions: ExamDimensionScore[] = dims.map((dim) => {
    const dimItems = perQuestionResults.filter((r) => r.question.dimension === dim);
    const dimTotal = dimItems.length;
    const dimCorrect = dimItems.filter((r) => r.isCorrect).length;
    const pct = dimTotal > 0 ? Math.round((dimCorrect / dimTotal) * 100) : 0;
    return {
      dimension: dim,
      label: EXAM_DIMENSION_META[dim].label,
      total: dimTotal,
      correct: dimCorrect,
      pct,
      stars: scoreToStars(pct, dimTotal),
    };
  });

  let certificate: CurriculumCertificateRecord | null = null;
  if (passed) {
    const spec = getExamTrackSpec(trackId);
    const holderName = sanitizeHolderName(params.holderName);
    const issuedDate = formatLocalDateKey(issuedAtMs);
    const certId = generateCertFingerprint({
      trackId: spec.id,
      holderName,
      scorePct,
      issuedDate,
      correctCount,
      totalCount,
    });
    certificate = {
      certId,
      trackId: spec.id,
      trackTitle: spec.title,
      englishTitle: spec.englishTitle,
      holderName,
      scorePct,
      correctCount,
      totalCount,
      gradeTier,
      issuedDate,
      issuedAtMs,
      elapsedSeconds: safeElapsed,
      dimensions,
    };
  }

  return {
    trackId,
    totalCount,
    answeredCount,
    correctCount,
    wrongCount,
    scorePct,
    passed,
    gradeTier,
    elapsedSeconds: safeElapsed,
    dimensions,
    perQuestionResults,
    wrongItems,
    certificate,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeDimensionScores(raw: unknown): ExamDimensionScore[] {
  const fallback: ExamDimensionScore[] = (['formula', 'architecture', 'antipattern'] as const).map(
    (d) => ({
      dimension: d,
      label: EXAM_DIMENSION_META[d].label,
      total: 4,
      correct: 3,
      pct: 75,
      stars: 4,
    }),
  );
  if (!Array.isArray(raw)) return fallback;
  const cleaned: ExamDimensionScore[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ExamDimensionScore>;
    if (
      obj.dimension !== 'formula' &&
      obj.dimension !== 'architecture' &&
      obj.dimension !== 'antipattern'
    ) {
      continue;
    }
    const total = Math.max(0, Math.floor(Number(obj.total ?? 0)));
    const correct = Math.max(0, Math.min(total || 60, Math.floor(Number(obj.correct ?? 0))));
    const pct = Math.max(0, Math.min(100, Math.round(Number(obj.pct ?? 0))));
    const stars = Math.max(1, Math.min(5, Math.round(Number(obj.stars ?? scoreToStars(pct, total)))));
    cleaned.push({
      dimension: obj.dimension,
      label: EXAM_DIMENSION_META[obj.dimension].label,
      total,
      correct,
      pct,
      stars,
    });
  }
  return cleaned.length === 3 ? cleaned : fallback;
}

export function readCurriculumCerts(): CurriculumCertStore {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(CURRICULUM_CERTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: CurriculumCertStore = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!isValidExamTrackId(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Partial<CurriculumCertificateRecord>;
      const scorePct = Math.round(Number(rec.scorePct));
      if (!Number.isFinite(scorePct) || scorePct < EXAM_PASS_THRESHOLD_PCT || scorePct > 100) {
        continue;
      }
      const spec = getExamTrackSpec(k);
      const totalCount = Math.max(1, Math.floor(Number(rec.totalCount ?? EXAM_QUESTION_COUNT)));
      const correctCount = Math.max(
        0,
        Math.min(
          totalCount,
          Math.floor(Number(rec.correctCount ?? Math.round((scorePct / 100) * totalCount))),
        ),
      );
      const holderName = sanitizeHolderName(rec.holderName);
      const issuedDate =
        typeof rec.issuedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.issuedDate)
          ? rec.issuedDate
          : formatLocalDateKey(Number(rec.issuedAtMs) || Date.now());
      const certId =
        typeof rec.certId === 'string' && /^DL-\d{4}-[0-9A-F]{4}$/.test(rec.certId)
          ? rec.certId
          : generateCertFingerprint({
              trackId: k,
              holderName,
              scorePct,
              issuedDate,
              correctCount,
              totalCount,
            });
      clean[k] = {
        certId,
        trackId: k,
        trackTitle: spec.title,
        englishTitle: spec.englishTitle,
        holderName,
        scorePct,
        correctCount,
        totalCount,
        gradeTier:
          typeof rec.gradeTier === 'string' && rec.gradeTier.trim()
            ? rec.gradeTier
            : getExamGradeTier(scorePct),
        issuedDate,
        issuedAtMs: Number.isFinite(Number(rec.issuedAtMs)) ? Number(rec.issuedAtMs) : Date.now(),
        elapsedSeconds: Math.max(1, Math.floor(Number(rec.elapsedSeconds ?? 60))),
        dimensions: sanitizeDimensionScores(rec.dimensions),
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeCurriculumCerts(store: CurriculumCertStore): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CURRICULUM_CERTS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 隐私模式或存储配额满时静默降级
  }
}

export function saveCurriculumCert(cert: CurriculumCertificateRecord): CurriculumCertStore {
  const current = readCurriculumCerts();
  const next: CurriculumCertStore = {
    ...current,
    [cert.trackId]: cert,
  };
  writeCurriculumCerts(next);
  return next;
}

export function updateCertHolderName(
  cert: CurriculumCertificateRecord,
  newHolderName: string,
): CurriculumCertificateRecord {
  const holderName = sanitizeHolderName(newHolderName);
  const certId = generateCertFingerprint({
    trackId: cert.trackId,
    holderName,
    scorePct: cert.scorePct,
    issuedDate: cert.issuedDate,
    correctCount: cert.correctCount,
    totalCount: cert.totalCount,
  });
  return {
    ...cert,
    holderName,
    certId,
  };
}

export function clearCurriculumCerts(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CURRICULUM_CERTS_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * 读取已刷题库 ID 记录（`localStorage['devlog:exam-seen:v1']`），损坏 JSON 自动自愈。
 */
export function readSeenExamIds(): ExamSeenStore {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(EXAM_SEEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: ExamSeenStore = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!isValidExamTrackId(k) || !Array.isArray(v)) continue;
      const uniqueIds: string[] = [];
      const seen = new Set<string>();
      for (const item of v) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        const ownerTrack = BANK_ID_TO_TRACK.get(trimmed);
        if (!ownerTrack) continue;
        if (k !== 'grand-master' && ownerTrack !== k) continue;
        seen.add(trimmed);
        uniqueIds.push(trimmed);
      }
      if (uniqueIds.length > 0) {
        clean[k] = uniqueIds;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeSeenExamIds(store: ExamSeenStore): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(EXAM_SEEN_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 隐私模式或存储配额满时静默降级
  }
}

export function recordSeenExamIds(
  trackId: ExamTrackId,
  questionIds: readonly string[],
): ExamSeenStore {
  const current = readSeenExamIds();
  const next: ExamSeenStore = {};
  for (const [k, v] of Object.entries(current)) {
    if (Array.isArray(v)) next[k as ExamTrackId] = [...v];
  }

  const addId = (tid: ExamTrackId, qid: string) => {
    const existing = next[tid] ?? [];
    if (!existing.includes(qid)) {
      next[tid] = [...existing, qid];
    }
  };

  for (const rawId of questionIds) {
    const qid = typeof rawId === 'string' ? rawId.trim() : '';
    const ownerTrack = BANK_ID_TO_TRACK.get(qid);
    if (!ownerTrack) continue;
    addId(ownerTrack, qid);
    if (trackId === 'grand-master') {
      addId('grand-master', qid);
    }
  }

  writeSeenExamIds(next);
  return next;
}

export function getSeenIdsForTrack(store: ExamSeenStore, trackId: ExamTrackId): Set<string> {
  if (trackId === 'grand-master') {
    const union = new Set<string>(store['grand-master'] ?? []);
    for (const cid of CORE_TRACK_IDS) {
      for (const id of store[cid] ?? []) {
        union.add(id);
      }
    }
    return union;
  }
  return new Set<string>(store[trackId] ?? []);
}

export function clearSeenExamIds(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(EXAM_SEEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// ============================================================================
// 赛博学术荣誉证书 SVG 生成器（严格 XML 转义防注入 + 零 foreignObject）
// ============================================================================

export function escapeXml(input: string): string {
  return String(input ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildStarsString(stars: number): string {
  const clamped = Math.max(1, Math.min(5, Math.round(stars)));
  return `${'★'.repeat(clamped)}${'☆'.repeat(5 - clamped)}`;
}

function buildFingerprintMatrixRects(certId: string, accentHex: string): string {
  const hashA = fnv1a32(`mat-a|${certId}`);
  const hashB = fnv1a32(`mat-b|${certId}`);
  const cells: string[] = [];
  const startX = 1044;
  const startY = 676;
  const size = 14;
  const gap = 4;

  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      const idx = row * 5 + col;
      // 四角定位点恒亮，内部由确定性哈希位决定
      const isCorner = (row === 0 || row === 4) && (col === 0 || col === 4);
      const bit = idx < 16 ? (hashA >>> idx) & 1 : (hashB >>> (idx - 16)) & 1;
      const on = isCorner || bit === 1;
      const x = startX + col * (size + gap);
      const y = startY + row * (size + gap);
      cells.push(
        `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="2.5" fill="${
          on ? escapeXml(accentHex) : '#1E293B'
        }" fill-opacity="${on ? (isCorner ? '0.95' : '0.78') : '0.65'}"/>`,
      );
    }
  }
  return cells.join('');
}

export function formatExamDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * 生成 1200×840 赛博学术荣誉证书纯矢量 SVG 字符串（所有动态文本严格 XML 转义，零 script/foreignObject）。
 */
export function buildCertificateSvg(cert: CurriculumCertificateRecord): string {
  const spec = getExamTrackSpec(cert.trackId);
  const accent = escapeXml(spec.accentHex);
  const secondary = escapeXml(spec.secondaryHex);
  const safeCertId = escapeXml(cert.certId);
  const safeHolder = escapeXml(sanitizeHolderName(cert.holderName));
  const safeTrackTitle = escapeXml(cert.trackTitle || spec.title);
  const safeEnglishTitle = escapeXml(cert.englishTitle || spec.englishTitle);
  const safeGradeTier = escapeXml(cert.gradeTier);
  const safeIssuedDate = escapeXml(cert.issuedDate);
  const safeDuration = escapeXml(formatExamDuration(cert.elapsedSeconds));
  const safeCode = escapeXml(spec.certCodePrefix);
  const scoreText = `${Math.max(0, Math.min(100, Math.round(cert.scorePct)))}%`;
  const ratioText = `${cert.correctCount}/${cert.totalCount}`;

  const holderFontSize = safeHolder.length > 26 ? 32 : safeHolder.length > 18 ? 38 : 44;

  const dims =
    cert.dimensions && cert.dimensions.length === 3
      ? cert.dimensions
      : sanitizeDimensionScores(cert.dimensions);

  const dimCardsSvg = dims
    .map((d, idx) => {
      const cardX = 110 + idx * 336;
      const cardY = 486;
      const dimMeta = EXAM_DIMENSION_META[d.dimension];
      const safeLabel = escapeXml(dimMeta.label);
      const safeEng = escapeXml(dimMeta.english);
      const safeStars = escapeXml(buildStarsString(d.stars));
      const safePct = `${Math.max(0, Math.min(100, Math.round(d.pct)))}%`;
      const barWidth = Math.round((Math.max(0, Math.min(100, d.pct)) / 100) * 260);

      return `<g>
        <rect x="${cardX}" y="${cardY}" width="308" height="122" rx="14" fill="#0F172A" fill-opacity="0.86" stroke="${accent}" stroke-opacity="0.28" stroke-width="1.2"/>
        <text x="${cardX + 24}" y="${cardY + 30}" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11" letter-spacing="1.6">${safeEng}</text>
        <text x="${cardX + 24}" y="${cardY + 56}" fill="#F8FAFC" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="16" font-weight="700">${safeLabel}</text>
        <text x="${cardX + 24}" y="${cardY + 88}" fill="${accent}" font-family="system-ui, sans-serif" font-size="19" letter-spacing="2">${safeStars}</text>
        <text x="${cardX + 284}" y="${cardY + 87}" text-anchor="end" fill="#E2E8F0" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="15" font-weight="700">${safePct}</text>
        <rect x="${cardX + 24}" y="${cardY + 100}" width="260" height="6" rx="3" fill="#1E293B"/>
        <rect x="${cardX + 24}" y="${cardY + 100}" width="${barWidth}" height="6" rx="3" fill="url(#accentGrad)"/>
      </g>`;
    })
    .join('\n');

  const matrixSvg = buildFingerprintMatrixRects(cert.certId, spec.accentHex);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="840" viewBox="0 0 1200 840" role="img" aria-label="DevLog Academic Mastery Certificate ${safeCertId}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#050914"/>
      <stop offset="52%" stop-color="#0B1326"/>
      <stop offset="100%" stop-color="#070E1E"/>
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="${secondary}"/>
    </linearGradient>
    <radialGradient id="glowLeft" cx="18%" cy="16%" r="52%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowRight" cx="84%" cy="82%" r="48%">
      <stop offset="0%" stop-color="${secondary}" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="${secondary}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="cyberGrid" width="36" height="36" patternUnits="userSpaceOnUse">
      <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#94A3B8" stroke-opacity="0.07" stroke-width="1"/>
    </pattern>
  </defs>

  <!-- Background & Cyber Grid -->
  <rect width="1200" height="840" fill="url(#bgGrad)"/>
  <rect width="1200" height="840" fill="url(#cyberGrid)"/>
  <rect width="1200" height="840" fill="url(#glowLeft)"/>
  <rect width="1200" height="840" fill="url(#glowRight)"/>

  <!-- Double Architectural Frame -->
  <rect x="28" y="28" width="1144" height="784" rx="22" fill="none" stroke="${accent}" stroke-opacity="0.34" stroke-width="1.5"/>
  <rect x="42" y="42" width="1116" height="756" rx="16" fill="none" stroke="#94A3B8" stroke-opacity="0.16" stroke-width="1"/>

  <!-- HUD Corner Brackets -->
  <path d="M 56 90 L 56 56 L 90 56" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 1110 56 L 1144 56 L 1144 90" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 56 750 L 56 784 L 90 784" fill="none" stroke="${secondary}" stroke-width="3" stroke-linecap="round"/>
  <path d="M 1110 784 L 1144 784 L 1144 750" fill="none" stroke="${secondary}" stroke-width="3" stroke-linecap="round"/>

  <!-- Top Header Strip -->
  <rect x="86" y="76" width="248" height="34" rx="17" fill="${accent}" fill-opacity="0.15" stroke="${accent}" stroke-opacity="0.45" stroke-width="1"/>
  <text x="210" y="98" text-anchor="middle" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="13" font-weight="700" letter-spacing="1.6">DEVLOG · AI ACADEMY</text>

  <rect x="350" y="76" width="114" height="34" rx="17" fill="#1E293B" stroke="#334155" stroke-width="1"/>
  <text x="407" y="98" text-anchor="middle" fill="#CBD5E1" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="700" letter-spacing="1.4">TRACK · ${safeCode}</text>

  <text x="1114" y="92" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.5">VERIFICATION FINGERPRINT</text>
  <text x="1114" y="114" text-anchor="end" fill="#F8FAFC" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="17" font-weight="700" letter-spacing="1.8">${safeCertId}</text>

  <!-- Title Section -->
  <text x="600" y="164" text-anchor="middle" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="14" font-weight="700" letter-spacing="4.2">CERTIFICATE OF ACADEMIC MASTERY</text>
  <text x="600" y="202" text-anchor="middle" fill="#94A3B8" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="15" letter-spacing="2">兹授予通过 DevLog AI 系统专栏通关认证统考之研究者</text>

  <!-- Researcher Signature -->
  <text x="600" y="274" text-anchor="middle" fill="#FFFFFF" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="${holderFontSize}" font-weight="800" letter-spacing="1.2">${safeHolder}</text>
  <rect x="320" y="294" width="560" height="2.5" rx="1.25" fill="url(#accentGrad)"/>

  <!-- Track Name & English Subtitle -->
  <text x="600" y="346" text-anchor="middle" fill="#F8FAFC" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="29" font-weight="800" letter-spacing="0.8">${safeTrackTitle} · 通关认证</text>
  <text x="600" y="376" text-anchor="middle" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="14" letter-spacing="1.1">${safeEnglishTitle}</text>

  <!-- Score & Grade Pill -->
  <rect x="330" y="402" width="540" height="54" rx="27" fill="#0F172A" fill-opacity="0.92" stroke="${accent}" stroke-opacity="0.48" stroke-width="1.4"/>
  <text x="415" y="436" text-anchor="middle" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="23" font-weight="800">${scoreText}</text>
  <line x1="480" y1="414" x2="480" y2="444" stroke="#334155" stroke-width="1.2"/>
  <text x="546" y="435" text-anchor="middle" fill="#E2E8F0" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="16" font-weight="700">命中 ${ratioText}</text>
  <line x1="612" y1="414" x2="612" y2="444" stroke="#334155" stroke-width="1.2"/>
  <text x="738" y="435" text-anchor="middle" fill="#F8FAFC" font-family="system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="14" font-weight="700">${safeGradeTier}</text>

  <!-- Three Capability Dimensions -->
  ${dimCardsSvg}

  <!-- Footer Metadata, Vector Seal & Deterministic Matrix -->
  <line x1="86" y1="642" x2="1114" y2="642" stroke="#334155" stroke-opacity="0.7" stroke-width="1"/>

  <text x="110" y="684" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.6">ISSUED DATE / 签发日期</text>
  <text x="110" y="710" fill="#F8FAFC" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" font-weight="700">${safeIssuedDate}</text>
  <text x="110" y="742" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12">EXAM DURATION: ${safeDuration} · THRESHOLD: &gt;= 80%</text>
  <text x="110" y="766" fill="#64748B" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12">VERIFY AT https://blog.qianxi7988.me/deck?mode=exam</text>

  <!-- Academic Vector Crest Seal -->
  <g transform="translate(600, 718)">
    <circle r="54" fill="#0B1326" stroke="${accent}" stroke-width="2" stroke-opacity="0.8"/>
    <circle r="44" fill="none" stroke="${secondary}" stroke-width="1.2" stroke-dasharray="4 3" stroke-opacity="0.75"/>
    <polygon points="0,-24 6,-7 24,-7 10,4 15,21 0,11 -15,21 -10,4 -24,-7 -6,-7" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="1.4"/>
    <text x="0" y="5" text-anchor="middle" fill="#F8FAFC" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="800" letter-spacing="1.2">${safeCode}</text>
    <text x="0" y="34" text-anchor="middle" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" letter-spacing="1.5">CERTIFIED</text>
  </g>

  <!-- Deterministic Verification Matrix -->
  <g>
    <text x="1024" y="694" text-anchor="end" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.4">CRYPTOGRAPHIC HASH</text>
    <text x="1024" y="718" text-anchor="end" fill="${accent}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="15" font-weight="700" letter-spacing="1.4">${safeCertId}</text>
    <text x="1024" y="744" text-anchor="end" fill="#64748B" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11">DEVLOG · QIANXI</text>
    <text x="1024" y="764" text-anchor="end" fill="#64748B" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11">ANTI-FORGERY SEAL</text>
    ${matrixSvg}
  </g>
</svg>`;
}

/**
 * 构建可嵌入 GitHub Profile / Obsidian 的 Markdown 认证徽章代码。
 */
export function buildCertMarkdownBadge(cert: CurriculumCertificateRecord): string {
  const spec = getExamTrackSpec(cert.trackId);
  const encodeShieldPart = (s: string) =>
    encodeURIComponent(s.replace(/-/g, '--').replace(/_/g, '__'));
  const label = encodeShieldPart(`DevLog ${spec.badgeSlug}`);
  const message = encodeShieldPart(`${cert.scorePct}% · ${cert.certId}`);
  const colorHex = spec.accentHex.replace('#', '');
  const badgeUrl = `https://img.shields.io/badge/${label}-${message}-${colorHex}?style=for-the-badge&logo=bookstack&logoColor=white`;
  const examUrl = `https://blog.qianxi7988.me/deck?mode=exam&track=${cert.trackId}`;
  const altText = `DevLog ${cert.trackTitle} 通关认证 (${cert.scorePct}% · ${cert.certId})`;

  return [
    `[![${altText}](${badgeUrl})](${examUrl})`,
    `<!-- DevLog Curriculum Certification | Holder: ${sanitizeHolderName(cert.holderName)} | Track: ${cert.trackId} | Score: ${cert.correctCount}/${cert.totalCount} (${cert.scorePct}%) | Fingerprint: ${cert.certId} | Issued: ${cert.issuedDate} -->`,
  ].join('\n');
}

/**
 * 触发 `.svg` 矢量荣誉证书下载。
 */
export function downloadCertificateSvg(cert: CurriculumCertificateRecord): void {
  const svg = buildCertificateSvg(cert);
  const filename = `devlog-cert-${cert.trackId}-${cert.certId}.svg`;
  triggerTextFileDownload(filename, svg, 'image/svg+xml;charset=utf-8');
}

/**
 * 将赛博学术荣誉证书 SVG 渲染为 `2× Retina PNG`（2400×1680）并触发本地下载。
 */
export async function exportCertificateToRetinaPng(
  cert: CurriculumCertificateRecord,
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('当前环境不支持 PNG 导出');
  }
  const svgString = buildCertificateSvg(cert);
  const width = 1200;
  const height = 840;
  const scale = 2;

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG 渲染为图像失败'));
      image.src = blobUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器 Canvas 上下文不可用');
    }

    ctx.scale(scale, scale);
    ctx.fillStyle = '#050914';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = `devlog-cert-${cert.trackId}-${cert.certId}-2x.png`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
