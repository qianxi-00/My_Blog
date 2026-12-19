/**
 * 标准 SM-2 间隔重复调度算法（Spaced Repetition System）+ 浏览器本地持久化 + Anki/Obsidian 导出器。
 *
 * 设计原则：
 * 1. 零外部依赖、零服务端写库：所有复习进度、连续打卡与读者自建闪卡均安全存储在 localStorage。
 * 2. 严格容错：兼容 SSR、隐私模式与损坏 JSON 自动自愈。
 * 3. 四档反馈对齐主动回忆训练体验：
 *    - 1 重来 (Again): <10 分钟内重排，重置连胜次数，降低简易因子
 *    - 2 吃力 (Hard):  1 天（或 1.2x 微增），略降简易因子
 *    - 3 掌握 (Good):  标准 SM-2 递进（3d -> 7d -> round(interval * EF)）
 *    - 4 秒答 (Easy):  轻松翻倍（6d -> 14d -> max(2x, round(interval * EF * 1.3))），提升简易因子
 */

export type SrsRating = 1 | 2 | 3 | 4;

export type CardSourceType = 'foundation' | 'article' | 'curriculum' | 'custom';

export type CardDifficulty = 'beginner' | 'intermediate' | 'advanced';

export interface FlashcardItem {
  id: string;
  deck_track: string;
  deck_track_label?: string;
  question: string;
  answer: string;
  key_insight: string;
  source_type: CardSourceType;
  source_id: number | null;
  source_title: string;
  source_url?: string | null;
  tags: string[];
  difficulty?: CardDifficulty;
  createdAt?: number;
}

export interface SrsCardProgress {
  cardId: string;
  easinessFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewAt: number;
  lastReviewedAt: number;
  lapses: number;
  lastRating: SrsRating;
}

export type SrsProgressMap = Record<string, SrsCardProgress>;

export interface SrsDailyStats {
  streakDays: number;
  lastStudyDate: string | null;
  totalReviews: number;
  reviewedToday: number;
  reviewedTodayDate: string | null;
  studyDates: string[];
}

export type SrsCardStatus = 'new' | 'due' | 'learning' | 'mastered';

export interface DeckMetricsSummary {
  total: number;
  dueCount: number;
  newCount: number;
  learningCount: number;
  masteredCount: number;
  masteryPct: number;
  avgEasinessFactor: number;
  streakDays: number;
  reviewedToday: number;
  totalReviews: number;
}

export interface CustomCardInput {
  question: string;
  answer: string;
  key_insight?: string;
  deck_track?: string;
  tags?: string[];
  difficulty?: CardDifficulty;
}

export const SRS_PROGRESS_STORAGE_KEY = 'devlog:srs-progress:v1';
export const SRS_CUSTOM_CARDS_STORAGE_KEY = 'devlog:srs-custom-cards:v1';
export const SRS_STATS_STORAGE_KEY = 'devlog:srs-stats:v1';

export const DEFAULT_EASINESS_FACTOR = 2.5;
export const MIN_EASINESS_FACTOR = 1.3;
export const MAX_EASINESS_FACTOR = 3.2;
export const MINUTE_MS = 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const AGAIN_DELAY_MINUTES = 10;

const RATING_TO_SM2_QUALITY: Record<SrsRating, number> = {
  1: 1, // Again
  2: 3, // Hard
  3: 4, // Good
  4: 5, // Easy
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clampEasinessFactor(ef: number): number {
  if (!Number.isFinite(ef)) return DEFAULT_EASINESS_FACTOR;
  return round2(Math.min(MAX_EASINESS_FACTOR, Math.max(MIN_EASINESS_FACTOR, ef)));
}

/**
 * 标准 SM-2 间隔重复单步调度计算（纯函数，无副作用）。
 */
export function scheduleSm2(
  prev: SrsCardProgress | undefined | null,
  rating: SrsRating,
  nowMs: number = Date.now(),
  cardId: string = prev?.cardId ?? '',
): SrsCardProgress {
  const prevEf = clampEasinessFactor(prev?.easinessFactor ?? DEFAULT_EASINESS_FACTOR);
  const prevInterval = Math.max(0, Number(prev?.intervalDays ?? 0));
  const prevReps = Math.max(0, Math.floor(Number(prev?.repetitions ?? 0)));
  const prevLapses = Math.max(0, Math.floor(Number(prev?.lapses ?? 0)));

  const q = RATING_TO_SM2_QUALITY[rating];
  // 经典 SM-2 EF 公式：EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  // 对重来 (q=1) 限制最大单次衰减为 -0.20，避免过快掉底
  const rawDelta =
    rating === 1 ? -0.2 : 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02);
  const nextEf = clampEasinessFactor(prevEf + rawDelta);

  if (rating === 1) {
    return {
      cardId,
      easinessFactor: nextEf,
      intervalDays: 0,
      repetitions: 0,
      nextReviewAt: nowMs + AGAIN_DELAY_MINUTES * MINUTE_MS,
      lastReviewedAt: nowMs,
      lapses: prevLapses + 1,
      lastRating: rating,
    };
  }

  if (rating === 2) {
    const nextInterval =
      prevInterval <= 1 ? 1 : Math.max(1, Math.round(prevInterval * 1.2));
    return {
      cardId,
      easinessFactor: nextEf,
      intervalDays: nextInterval,
      repetitions: prevReps === 0 ? 1 : prevReps,
      nextReviewAt: nowMs + nextInterval * DAY_MS,
      lastReviewedAt: nowMs,
      lapses: prevLapses,
      lastRating: rating,
    };
  }

  const nextReps = prevReps + 1;

  if (rating === 3) {
    let nextInterval: number;
    if (nextReps === 1) {
      nextInterval = 3;
    } else if (nextReps === 2) {
      nextInterval = 7;
    } else {
      const base = Math.max(1, prevInterval);
      nextInterval = Math.max(base + 1, Math.round(base * nextEf));
    }
    return {
      cardId,
      easinessFactor: nextEf,
      intervalDays: nextInterval,
      repetitions: nextReps,
      nextReviewAt: nowMs + nextInterval * DAY_MS,
      lastReviewedAt: nowMs,
      lapses: prevLapses,
      lastRating: rating,
    };
  }

  // rating === 4 (秒答 / Easy): 轻松翻倍
  let nextInterval: number;
  if (nextReps === 1) {
    nextInterval = 6;
  } else if (nextReps === 2) {
    nextInterval = 14;
  } else {
    const base = Math.max(2, prevInterval);
    nextInterval = Math.max(base * 2, Math.round(base * nextEf * 1.3));
  }
  return {
    cardId,
    easinessFactor: nextEf,
    intervalDays: nextInterval,
    repetitions: nextReps,
    nextReviewAt: nowMs + nextInterval * DAY_MS,
    lastReviewedAt: nowMs,
    lapses: prevLapses,
    lastRating: rating,
  };
}

export function formatIntervalLabel(intervalDays: number): string {
  if (intervalDays <= 0) return '<10m';
  if (intervalDays < 30) return `${intervalDays}天`;
  if (intervalDays < 365) {
    const months = Math.round((intervalDays / 30) * 10) / 10;
    return `${months}个月`;
  }
  const years = Math.round((intervalDays / 365) * 10) / 10;
  return `${years}年`;
}

export function previewNextIntervals(
  prev: SrsCardProgress | undefined | null,
  nowMs: number = Date.now(),
): Record<SrsRating, string> {
  return {
    1: formatIntervalLabel(scheduleSm2(prev, 1, nowMs).intervalDays),
    2: formatIntervalLabel(scheduleSm2(prev, 2, nowMs).intervalDays),
    3: formatIntervalLabel(scheduleSm2(prev, 3, nowMs).intervalDays),
    4: formatIntervalLabel(scheduleSm2(prev, 4, nowMs).intervalDays),
  };
}

export function isCardDue(
  progress: SrsCardProgress | undefined | null,
  nowMs: number = Date.now(),
): boolean {
  if (!progress) return true;
  return progress.nextReviewAt <= nowMs;
}

export function getCardStatus(
  progress: SrsCardProgress | undefined | null,
  nowMs: number = Date.now(),
): SrsCardStatus {
  if (!progress) return 'new';
  if (progress.nextReviewAt <= nowMs) return 'due';
  if (progress.repetitions >= 2 && progress.intervalDays >= 6) return 'mastered';
  return 'learning';
}

export function formatLocalDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function diffDateKeysDays(prevKey: string, currKey: string): number {
  const p = prevKey.split('-').map(Number);
  const c = currKey.split('-').map(Number);
  if (p.length !== 3 || c.length !== 3 || p.some(Number.isNaN) || c.some(Number.isNaN)) {
    return 999;
  }
  const prevUtc = Date.UTC(p[0], p[1] - 1, p[2]);
  const currUtc = Date.UTC(c[0], c[1] - 1, c[2]);
  return Math.round((currUtc - prevUtc) / DAY_MS);
}

export function emptyDailyStats(): SrsDailyStats {
  return {
    streakDays: 0,
    lastStudyDate: null,
    totalReviews: 0,
    reviewedToday: 0,
    reviewedTodayDate: null,
    studyDates: [],
  };
}

export function recordStudyActivity(
  stats: SrsDailyStats,
  nowMs: number = Date.now(),
): SrsDailyStats {
  const today = formatLocalDateKey(nowMs);
  let nextStreak = stats.streakDays;
  if (!stats.lastStudyDate) {
    nextStreak = 1;
  } else {
    const gap = diffDateKeysDays(stats.lastStudyDate, today);
    if (gap === 0) {
      nextStreak = Math.max(1, stats.streakDays);
    } else if (gap === 1) {
      nextStreak = Math.max(1, stats.streakDays) + 1;
    } else if (gap > 1) {
      nextStreak = 1;
    }
  }

  const reviewedToday =
    stats.reviewedTodayDate === today ? stats.reviewedToday + 1 : 1;

  const datesSet = new Set(stats.studyDates);
  datesSet.add(today);
  const studyDates = Array.from(datesSet).sort().slice(-365);

  return {
    streakDays: nextStreak,
    lastStudyDate: today,
    totalReviews: stats.totalReviews + 1,
    reviewedToday,
    reviewedTodayDate: today,
    studyDates,
  };
}

export function getEffectiveStreak(
  stats: SrsDailyStats,
  nowMs: number = Date.now(),
): number {
  if (!stats.lastStudyDate || stats.streakDays <= 0) return 0;
  const today = formatLocalDateKey(nowMs);
  const gap = diffDateKeysDays(stats.lastStudyDate, today);
  return gap <= 1 ? stats.streakDays : 0;
}

export function computeDeckMetrics(
  cards: FlashcardItem[],
  progressMap: SrsProgressMap,
  stats: SrsDailyStats,
  nowMs: number = Date.now(),
): DeckMetricsSummary {
  let dueCount = 0;
  let newCount = 0;
  let learningCount = 0;
  let masteredCount = 0;
  let efSum = 0;
  let efCount = 0;

  for (const card of cards) {
    const p = progressMap[card.id];
    const st = getCardStatus(p, nowMs);
    if (st === 'new') {
      newCount += 1;
      dueCount += 1;
    } else if (st === 'due') {
      dueCount += 1;
    } else if (st === 'mastered') {
      masteredCount += 1;
    } else {
      learningCount += 1;
    }
    if (p) {
      efSum += p.easinessFactor;
      efCount += 1;
    }
  }

  const total = cards.length;
  const masteryPct = total > 0 ? Math.round((masteredCount / total) * 100) : 0;
  const avgEasinessFactor =
    efCount > 0 ? round2(efSum / efCount) : DEFAULT_EASINESS_FACTOR;
  const today = formatLocalDateKey(nowMs);

  return {
    total,
    dueCount,
    newCount,
    learningCount,
    masteredCount,
    masteryPct,
    avgEasinessFactor,
    streakDays: getEffectiveStreak(stats, nowMs),
    reviewedToday: stats.reviewedTodayDate === today ? stats.reviewedToday : 0,
    totalReviews: stats.totalReviews,
  };
}

// ============================================================================
// localStorage 安全读写封装
// ============================================================================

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

export function readSrsProgress(): SrsProgressMap {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(SRS_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: SrsProgressMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      const item = v as Partial<SrsCardProgress>;
      if (typeof item.nextReviewAt !== 'number' || !Number.isFinite(item.nextReviewAt)) continue;
      clean[k] = {
        cardId: String(item.cardId || k),
        easinessFactor: clampEasinessFactor(Number(item.easinessFactor ?? DEFAULT_EASINESS_FACTOR)),
        intervalDays: Math.max(0, Number(item.intervalDays ?? 0)),
        repetitions: Math.max(0, Math.floor(Number(item.repetitions ?? 0))),
        nextReviewAt: item.nextReviewAt,
        lastReviewedAt: Number(item.lastReviewedAt ?? 0),
        lapses: Math.max(0, Math.floor(Number(item.lapses ?? 0))),
        lastRating: ([1, 2, 3, 4].includes(Number(item.lastRating)) ? Number(item.lastRating) : 3) as SrsRating,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeSrsProgress(progress: SrsProgressMap): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SRS_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // 隐私模式或配额满时静默降级
  }
}

export function readSrsStats(): SrsDailyStats {
  const storage = getStorage();
  if (!storage) return emptyDailyStats();
  try {
    const raw = storage.getItem(SRS_STATS_STORAGE_KEY);
    if (!raw) return emptyDailyStats();
    const parsed = JSON.parse(raw) as Partial<SrsDailyStats>;
    if (!parsed || typeof parsed !== 'object') return emptyDailyStats();
    return {
      streakDays: Math.max(0, Math.floor(Number(parsed.streakDays ?? 0))),
      lastStudyDate: typeof parsed.lastStudyDate === 'string' ? parsed.lastStudyDate : null,
      totalReviews: Math.max(0, Math.floor(Number(parsed.totalReviews ?? 0))),
      reviewedToday: Math.max(0, Math.floor(Number(parsed.reviewedToday ?? 0))),
      reviewedTodayDate:
        typeof parsed.reviewedTodayDate === 'string' ? parsed.reviewedTodayDate : null,
      studyDates: Array.isArray(parsed.studyDates)
        ? parsed.studyDates.filter((x): x is string => typeof x === 'string').slice(-365)
        : [],
    };
  } catch {
    return emptyDailyStats();
  }
}

export function writeSrsStats(stats: SrsDailyStats): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SRS_STATS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function reviewCard(
  cardId: string,
  rating: SrsRating,
  nowMs: number = Date.now(),
): { progress: SrsProgressMap; updated: SrsCardProgress; stats: SrsDailyStats } {
  const current = readSrsProgress();
  const updated = scheduleSm2(current[cardId], rating, nowMs, cardId);
  const nextProgress: SrsProgressMap = { ...current, [cardId]: updated };
  writeSrsProgress(nextProgress);

  const nextStats = recordStudyActivity(readSrsStats(), nowMs);
  writeSrsStats(nextStats);

  return { progress: nextProgress, updated, stats: nextStats };
}

export function readCustomCards(): FlashcardItem[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(SRS_CUSTOM_CARDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FlashcardItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.question === 'string' &&
          typeof item.answer === 'string',
      )
      .map((item) => ({
        ...item,
        deck_track: item.deck_track || 'custom',
        deck_track_label: item.deck_track_label || '自建闪卡',
        key_insight: item.key_insight || '',
        source_type: 'custom' as const,
        source_id: null,
        source_title: item.source_title || '个人自建闪卡',
        tags: Array.isArray(item.tags) ? item.tags.map(String) : ['自建'],
      }));
  } catch {
    return [];
  }
}

export function writeCustomCards(cards: FlashcardItem[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SRS_CUSTOM_CARDS_STORAGE_KEY, JSON.stringify(cards));
  } catch {
    // ignore
  }
}

export function addCustomCard(
  input: CustomCardInput,
  nowMs: number = Date.now(),
): { cards: FlashcardItem[]; created: FlashcardItem } {
  const question = input.question.trim();
  const answer = input.answer.trim();
  if (!question || !answer) {
    throw new Error('闪卡问题与答案不能为空');
  }
  const cleanTags = Array.from(
    new Set(
      (input.tags || [])
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 5),
    ),
  );
  if (cleanTags.length === 0) cleanTags.push('自建');

  const randSuffix = Math.random().toString(36).slice(2, 7);
  const created: FlashcardItem = {
    id: `custom:${nowMs}-${randSuffix}`,
    deck_track: input.deck_track?.trim() || 'custom',
    deck_track_label: '自建闪卡',
    question,
    answer,
    key_insight: (input.key_insight || '').trim() || question.slice(0, 80),
    source_type: 'custom',
    source_id: null,
    source_title: '个人自建闪卡',
    source_url: null,
    tags: cleanTags,
    difficulty: input.difficulty || 'intermediate',
    createdAt: nowMs,
  };
  const next = [created, ...readCustomCards()];
  writeCustomCards(next);
  return { cards: next, created };
}

export function deleteCustomCard(cardId: string): FlashcardItem[] {
  const next = readCustomCards().filter((c) => c.id !== cardId);
  writeCustomCards(next);
  const progress = readSrsProgress();
  if (progress[cardId]) {
    delete progress[cardId];
    writeSrsProgress(progress);
  }
  return next;
}

export function resetAllSrsProgress(): { progress: SrsProgressMap; stats: SrsDailyStats } {
  const emptyProg: SrsProgressMap = {};
  const emptySt = emptyDailyStats();
  writeSrsProgress(emptyProg);
  writeSrsStats(emptySt);
  return { progress: emptyProg, stats: emptySt };
}

// ============================================================================
// Anki (.tsv) & Obsidian Flashcards (.md) 导出器
// ============================================================================

function sanitizeAnkiField(text: string): string {
  return (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/\n/g, '<br>')
    .trim();
}

function sanitizeAnkiTag(tag: string): string {
  return (tag || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_:-]/gu, '');
}

/**
 * 导出为 Anki 2.1+ 原生兼容 TSV（含 #separator:tab / #html:true / #tags column:3 指令头）。
 */
export function exportDeckToAnkiTsv(cards: FlashcardItem[]): string {
  const lines: string[] = [
    '#separator:tab',
    '#html:true',
    '#tags column:3',
  ];

  for (const card of cards) {
    const front = sanitizeAnkiField(card.question);
    const backSections: string[] = [card.answer];
    if (card.key_insight) {
      backSections.push(`<b>💡 核心直觉：</b>${card.key_insight}`);
    }
    if (card.source_title) {
      backSections.push(`<small>来源：${card.source_title}</small>`);
    }
    const back = sanitizeAnkiField(backSections.join('\n\n'));

    const tagTokens = Array.from(
      new Set(
        [
          `devlog::${sanitizeAnkiTag(card.deck_track || 'general')}`,
          ...(card.tags || []).map(sanitizeAnkiTag),
        ].filter(Boolean),
      ),
    );
    lines.push(`${front}\t${back}\t${tagTokens.join(' ')}`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * 导出为 Obsidian Spaced Repetition 插件原生兼容的 Flashcards Markdown。
 */
export function exportDeckToObsidianMarkdown(
  cards: FlashcardItem[],
  deckTitle: string = 'DevLog AI 知识闪卡',
): string {
  const headerLines = [
    `# ${deckTitle}`,
    '',
    '#flashcards/devlog',
    '',
    `> 共 ${cards.length} 张主动回忆闪卡 · 兼容 Obsidian Spaced Repetition 插件（使用 \`?\` 分隔正反面）。`,
    '',
  ];

  const blocks = cards.map((card, idx) => {
    const tagLine = (card.tags || [])
      .map((t) => `#${sanitizeAnkiTag(t)}`)
      .filter((t) => t.length > 1)
      .join(' ');
    const lines: string[] = [
      `## ${idx + 1}. ${card.question.replace(/\n+/g, ' ').trim()}`,
      '?',
      card.answer.trim(),
    ];
    if (card.key_insight) {
      lines.push('', `> 💡 **核心直觉**：${card.key_insight.trim()}`);
    }
    if (card.source_title) {
      const linkPart = card.source_url
        ? `[${card.source_title}](https://blog.qianxi7988.me${card.source_url})`
        : card.source_title;
      lines.push(`> 📖 来源：${linkPart}${tagLine ? ` · ${tagLine}` : ''}`);
    }
    lines.push('', '---');
    return lines.join('\n');
  });

  return `${headerLines.join('\n')}${blocks.join('\n\n')}\n`;
}

export function triggerTextFileDownload(
  filename: string,
  content: string,
  mimeType: string = 'text/plain;charset=utf-8',
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 纯前端确定性四选一智能组卷引擎（Active Quiz Arena）
// ============================================================================

export type QuizOptionLabel = 'A' | 'B' | 'C' | 'D';

export const QUIZ_OPTION_LABELS: readonly QuizOptionLabel[] = ['A', 'B', 'C', 'D'] as const;

export interface QuizOption {
  label: QuizOptionLabel;
  text: string;
  cardId: string;
  isCorrect: boolean;
}

export interface QuizQuestion {
  card: FlashcardItem;
  prompt: string;
  correctText: string;
  explanation: string;
  options: QuizOption[];
  correctIndex: number;
}

function hashSeedToUint32(seed: string | number): number {
  const str = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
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

function normalizeConclusionText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * 提炼卡片的核心结论文本，作为测验选项正文（优先 key_insight，其次清洗后的 answer）。
 */
export function extractCardCoreConclusion(card: FlashcardItem): string {
  const insight = (card.key_insight || '').trim().replace(/\s+/g, ' ');
  if (insight.length >= 4) {
    return insight.length > 140 ? `${insight.slice(0, 139)}…` : insight;
  }
  const raw = (card.answer || '')
    .replace(/\r\n/g, '\n')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';
  return raw.length > 140 ? `${raw.slice(0, 139)}…` : raw;
}

function scoreDistractorCandidate(
  target: FlashcardItem,
  candidate: FlashcardItem,
  targetTags: Set<string>,
): number {
  let score = 0;
  if (candidate.deck_track && candidate.deck_track === target.deck_track) {
    score += 100;
  }
  for (const tag of candidate.tags || []) {
    if (targetTags.has(tag.trim().toLowerCase())) {
      score += 25;
    }
  }
  if (candidate.difficulty && candidate.difficulty === target.difficulty) {
    score += 10;
  }
  if (candidate.source_type === target.source_type) {
    score += 5;
  }
  return score;
}

/**
 * 纯前端确定性智能组卷引擎：
 * - 优先从同领域（deck_track）与相近标签（tags）的其余卡片核心结论中抽取高迷惑性干扰项
 * - 相同输入 `(cards, count, seed)` 始终生成完全一致的题目顺序与 ABCD 选项排布
 * - 支持传入可选 `distractorPool`（如按赛道筛选出题时，跨全库补足 4 个不重复选项）
 */
export function generateQuizRound(
  cards: FlashcardItem[],
  count: number = 10,
  seed?: string | number,
  distractorPool?: FlashcardItem[],
): QuizQuestion[] {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0) return [];

  const targetPool = cards.filter(
    (card) => Boolean(card?.question?.trim()) && Boolean(extractCardCoreConclusion(card)),
  );
  if (targetPool.length === 0) return [];

  const candidateSource = (distractorPool && distractorPool.length > 0 ? distractorPool : cards)
    .filter((card) => Boolean(extractCardCoreConclusion(card)));

  // 合并并按 id 去重，确保候选池至少包含全部出题卡
  const poolMap = new Map<string, { card: FlashcardItem; conclusion: string; norm: string }>();
  for (const card of [...candidateSource, ...targetPool]) {
    if (!poolMap.has(card.id)) {
      const conclusion = extractCardCoreConclusion(card);
      if (conclusion) {
        poolMap.set(card.id, { card, conclusion, norm: normalizeConclusionText(conclusion) });
      }
    }
  }

  const allEntries = Array.from(poolMap.values());
  const distinctConclusionCount = new Set(allEntries.map((e) => e.norm)).size;
  if (distinctConclusionCount < 2) return [];

  const effectiveSeed =
    seed !== undefined
      ? hashSeedToUint32(seed)
      : hashSeedToUint32(`${safeCount}|${targetPool.map((c) => c.id).join(',')}`);
  const rng = createMulberry32(effectiveSeed);

  const selectedTargets = shuffleWithRng(targetPool, rng).slice(
    0,
    Math.min(safeCount, targetPool.length),
  );

  const questions: QuizQuestion[] = [];
  for (const target of selectedTargets) {
    const targetEntry = poolMap.get(target.id);
    if (!targetEntry) continue;

    const targetTags = new Set(
      (target.tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean),
    );

    const rankedCandidates = allEntries
      .filter((entry) => entry.card.id !== target.id && entry.norm !== targetEntry.norm)
      .map((entry) => ({
        entry,
        score: scoreDistractorCandidate(target, entry.card, targetTags) + rng(),
      }))
      .sort((a, b) => b.score - a.score);

    const chosenDistractors: typeof allEntries = [];
    const usedNorms = new Set<string>([targetEntry.norm]);
    for (const item of rankedCandidates) {
      if (usedNorms.has(item.entry.norm)) continue;
      usedNorms.add(item.entry.norm);
      chosenDistractors.push(item.entry);
      if (chosenDistractors.length === 3) break;
    }

    if (chosenDistractors.length === 0) continue;

    const rawOptions = shuffleWithRng(
      [
        { text: targetEntry.conclusion, cardId: target.id, isCorrect: true },
        ...chosenDistractors.map((d) => ({
          text: d.conclusion,
          cardId: d.card.id,
          isCorrect: false,
        })),
      ],
      rng,
    );

    const options: QuizOption[] = rawOptions.map((opt, idx) => ({
      ...opt,
      label: QUIZ_OPTION_LABELS[idx],
    }));
    const correctIndex = options.findIndex((o) => o.isCorrect);

    questions.push({
      card: target,
      prompt: target.question,
      correctText: targetEntry.conclusion,
      explanation: target.answer,
      options,
      correctIndex,
    });
  }

  return questions;
}
