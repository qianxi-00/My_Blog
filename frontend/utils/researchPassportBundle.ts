/**
 * Wave 15 全站 Research OS 数字学术护照聚合与无损导入导出引擎（Local-First / Zero-Backend）
 *
 * 职责：
 * 1. 安全只读聚合全站学习与实验资产（对损坏 JSON 与隐私模式 100% 容错）：
 *    - 五大 AI 教学专栏认证证书与全栈综合宗师统考（`devlog:curriculum-certs:v1`）；
 *    - `/lab` 个人实验代码夹（`devlog:lab-snippets:v1`）与 `/studio` 架构/公式蓝图夹（`devlog:studio-blueprints:v1`）；
 *    - 全站学习星轨打卡、路线图进度、SM-2 闪卡与自建卡、跨文随文笔记/金句、全局研究备忘（含 Wave 14 `/compare` & `/papers` 钉入备忘）、派生 Prompt、星标快讯与文献综述篮。
 * 2. 一键导出带 schema 版本号与确定性校验摘要的 `devlog-research-os-passport.json`（`exportFullResearchOsPassport`）。
 * 3. 跨设备非破坏性无损合并恢复（`importFullResearchOsPassport`）：
 *    - 证书采用 Max-Score 优先合并（绝不用低分覆盖本地高分证书）；
 *    - 笔记、闪念、实验代码、架构蓝图、派生 Prompt、SM-2 卡片按 ID 幂等合并（保留更新版本，绝不误删本地新增）；
 *    - 严格白名单字段清洗 + 原型污染防御（拦截 `__proto__` / `constructor` / `prototype`）+ 2MB 载荷上限；
 *    - 同时向后兼容 `devlog.geek_passport.v1`（含 `workspace_extensions`）与 `devlog-lab-studio-vault` 备份包。
 */

import {
  AIHOT_READ_IDS_STORAGE_KEY,
  AIHOT_STARRED_STORAGE_KEY,
  PASSPORT_SCHEMA,
  PROMPT_FAVORITES_STORAGE_KEY,
  type StarredItemSnapshot,
  readAihotReadIds,
  readPromptFavorites,
  readReaderNotesMap,
  readStarredItemsMap,
} from '../components/archives/passportStorage';
import {
  RECENT_SEARCHES_KEY,
  RECENT_VISITS_KEY,
  type RecentVisitItem,
  readRecentSearches,
  readRecentVisits,
} from './commandHistory';
import {
  CORE_TRACK_IDS,
  CURRICULUM_CERTS_STORAGE_KEY,
  CURRICULUM_EXAM_TRACKS,
  EXAM_DIMENSION_META,
  EXAM_PASS_THRESHOLD_PCT,
  EXAM_QUESTION_COUNT,
  type CurriculumCertStore,
  type CurriculumCertificateRecord,
  type ExamDimensionScore,
  type ExamTrackId,
  type ExamTrackSpec,
  generateCertFingerprint,
  getExamGradeTier,
  getExamTrackSpec,
  isValidExamTrackId,
  readCurriculumCerts,
  sanitizeHolderName,
  writeCurriculumCerts,
} from './examEngine';
import {
  LEARNING_PROGRESS_EVENT,
  LEARNING_PROGRESS_STORAGE_KEY,
  readCompletedLessonKeys,
} from './learningProgress';
import {
  PAPER_BASKET_MAX_ITEMS,
  PAPER_BASKET_STORAGE_KEY,
  type PaperBasketItem,
  loadPaperBasket,
  savePaperBasket,
  toPaperBasketItem,
} from './paperBasket';
import {
  LAB_SNIPPETS_STORAGE_KEY,
  STUDIO_BLUEPRINTS_STORAGE_KEY,
  VAULT_MAX_ITEMS,
  type LabSnippet,
  type StorageLike,
  type StudioBlueprint,
  encodeSharePayload,
  loadLabSnippets,
  loadStudioBlueprints,
} from './personalSnippets';
import {
  PROMPT_FORKS_STORAGE_KEY,
  type PromptFork,
  readPromptForks,
} from './promptTemplates';
import {
  DEFAULT_READER_PREFS,
  READER_NOTES_STORAGE_KEY,
  READER_PREFS_STORAGE_KEY,
  type ReaderFontSize,
  type ReaderNoteItem,
  type ReaderPaperTheme,
  type ReaderPreferences,
  readReaderPrefs,
} from './readerNotes';
import {
  type CardDifficulty,
  type CardSourceType,
  type FlashcardItem,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  SRS_PROGRESS_STORAGE_KEY,
  SRS_STATS_STORAGE_KEY,
  type SrsCardProgress,
  type SrsDailyStats,
  type SrsProgressMap,
  type SrsRating,
  formatLocalDateKey,
  readCustomCards,
  readSrsProgress,
  readSrsStats,
  triggerTextFileDownload,
  writeCustomCards,
  writeSrsProgress,
  writeSrsStats,
} from './srsScheduler';
import {
  ROADMAP_EXTRA_PROGRESS_KEY,
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
} from './studyCalendar';
import {
  WORKSPACE_MEMOS_CHANGED_EVENT,
  type WorkspaceMemoItem,
  readWorkspaceMemos,
  writeWorkspaceMemos,
} from './workspaceAggregator';

export const RESEARCH_OS_PASSPORT_SCHEMA = 'devlog.research_os_passport.v2' as const;
export const RESEARCH_OS_PASSPORT_VERSION = 2 as const;
export const RESEARCH_OS_PASSPORT_FILENAME = 'devlog-research-os-passport.json' as const;
export const RESEARCH_OS_PASSPORT_CHANGED_EVENT = 'devlog-research-os-passport-changed';
export const MAX_PASSPORT_JSON_CHARS = 2_000_000;

const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_MEMOS = 200;
const MAX_PROMPT_FORKS = 60;
const MAX_READER_NOTES_PER_DOC = 200;
const MAX_READER_DOCS = 400;
const MAX_SRS_PROGRESS_ENTRIES = 2000;
const MAX_CUSTOM_CARDS = 500;
const MAX_STARRED_ITEMS = 500;
const MAX_CODE_LEN = 12000;
const MAX_TEXT_LEN = 4000;

export interface CertBadgeSlot {
  track: ExamTrackSpec;
  earned: boolean;
  cert: CurriculumCertificateRecord | null;
  examUrl: string;
}

export interface ResearchOsAchievementsSnapshot {
  certBadges: CertBadgeSlot[];
  earnedCerts: CurriculumCertificateRecord[];
  earnedCoreCount: number;
  totalCoreCount: number;
  hasGrandMaster: boolean;
  earnedTotalCount: number;
  totalTracksCount: number;
  grandMasterReady: boolean;
  highestScorePct: number;
  averageScorePct: number;
  masteryPercent: number;
  labSnippets: LabSnippet[];
  studioBlueprints: StudioBlueprint[];
  completedLessonsCount: number;
  roadmapExtraCount: number;
  srsTrackedCount: number;
  srsCustomCardsCount: number;
  readerNotesCount: number;
  workspaceMemosCount: number;
  pinnedCompareMemosCount: number;
  pinnedPapersMemosCount: number;
  paperBasketCount: number;
  promptForksCount: number;
  starredItemsCount: number;
}

export interface ResearchOsPassportChecksum {
  algorithm: 'fnv1a-64';
  digest: string;
}

export interface ResearchOsPassportSummary {
  certificates: number;
  core_certificates: number;
  grand_master: boolean;
  lab_snippets: number;
  studio_blueprints: number;
  completed_lessons: number;
  roadmap_extra: number;
  srs_tracked: number;
  srs_custom_cards: number;
  reader_notes: number;
  workspace_memos: number;
  prompt_forks: number;
  starred_items: number;
  paper_basket: number;
}

export interface ResearchOsPassportPayloadData {
  curriculum_certs: CurriculumCertStore;
  lab_snippets: LabSnippet[];
  studio_blueprints: StudioBlueprint[];
  curriculum_progress: string[];
  roadmap_extra_progress: string[];
  srs_progress: SrsProgressMap;
  srs_custom_cards: FlashcardItem[];
  srs_stats: SrsDailyStats;
  reader_notes: Record<string, ReaderNoteItem[]>;
  reader_prefs: ReaderPreferences;
  workspace_memos: WorkspaceMemoItem[];
  prompt_forks: PromptFork[];
  prompt_favorites: number[];
  aihot_starred: Record<string, StarredItemSnapshot>;
  aihot_read_ids: string[];
  recent_visits: RecentVisitItem[];
  recent_searches: string[];
  paper_basket: PaperBasketItem[];
}

export interface ResearchOsPassportBundle {
  schema: typeof RESEARCH_OS_PASSPORT_SCHEMA;
  version: typeof RESEARCH_OS_PASSPORT_VERSION;
  exported_at: string;
  checksum: ResearchOsPassportChecksum;
  summary: ResearchOsPassportSummary;
  payload: ResearchOsPassportPayloadData;
}

export interface ResearchOsPassportImportStats {
  certificates: number;
  certificatesAdded: number;
  certificatesUpgraded: number;
  labSnippets: number;
  labSnippetsAdded: number;
  studioBlueprints: number;
  studioBlueprintsAdded: number;
  readerNotes: number;
  readerNotesAdded: number;
  memos: number;
  memosAdded: number;
  lessons: number;
  lessonsAdded: number;
  roadmapExtra: number;
  srsTracked: number;
  srsCustomCards: number;
  promptForks: number;
  starredItems: number;
  paperBasket: number;
}

export interface ResearchOsPassportImportResult {
  ok: boolean;
  error?: string;
  sourceSchema?: string;
  checksumVerified?: boolean;
  stats?: ResearchOsPassportImportStats;
  summaryMessage?: string;
}

export interface ImportResearchOsPassportOptions {
  requireValidChecksum?: boolean;
}

// ============================================================================
// 内部安全校验、原型污染防御与 FNV-1a 64-bit 校验摘要
// ============================================================================

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // 隐私模式或受限环境静默降级
  }
  return null;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function isSafeKey(key: string): boolean {
  return typeof key === 'string' && key.length > 0 && key.length <= 160 && !DANGEROUS_KEYS.has(key);
}

function createSafeRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function toPlainRecord<T>(map: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(map)) {
    if (isSafeKey(key)) {
      out[key] = map[key];
    }
  }
  return out;
}

function sanitizeInline(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeMultiline(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').slice(0, maxLen);
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = sanitizeInline(item, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeIsoString(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().slice(0, 64);
  if (!trimmed) return fallback;
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? fallback : trimmed;
}

function sanitizeTimestamp(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.floor(val);
  }
  return fallback;
}

/**
 * 确定性双路 FNV-1a 64-bit 十六进制摘要（零 WebCrypto 异步依赖，兼容 SSR 与 jsdom）。
 */
export function computePassportPayloadDigest(payload: ResearchOsPassportPayloadData): string {
  const text = JSON.stringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + (i & 0xff)) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

// ============================================================================
// 字段白名单清洗器（严格剔除未知字段与原型污染键）
// ============================================================================

function sanitizeDimensions(raw: unknown): ExamDimensionScore[] {
  const fallback: ExamDimensionScore[] = (['formula', 'architecture', 'antipattern'] as const).map(
    (dimension) => ({
      dimension,
      label: EXAM_DIMENSION_META[dimension].label,
      total: 4,
      correct: 3,
      pct: 75,
      stars: 4,
    }),
  );
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const out: ExamDimensionScore[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const dim = item.dimension;
    if (dim !== 'formula' && dim !== 'architecture' && dim !== 'antipattern') continue;
    if (seen.has(dim)) continue;
    seen.add(dim);
    const total = Math.max(0, Math.min(50, Math.floor(Number(item.total ?? 4))));
    const correct = Math.max(0, Math.min(total || 12, Math.floor(Number(item.correct ?? 0))));
    const pct = Math.max(0, Math.min(100, Math.round(Number(item.pct ?? 0))));
    const stars = Math.max(1, Math.min(5, Math.round(Number(item.stars ?? 3))));
    out.push({
      dimension: dim,
      label: EXAM_DIMENSION_META[dim].label,
      total,
      correct,
      pct,
      stars,
    });
  }
  return out.length === 3 ? out : fallback;
}

function sanitizeCertificateRecord(
  trackKey: string,
  raw: unknown,
  nowMs: number,
): CurriculumCertificateRecord | null {
  if (!isValidExamTrackId(trackKey) || !isPlainObject(raw)) return null;
  const scorePct = Math.round(Number(raw.scorePct));
  if (!Number.isFinite(scorePct) || scorePct < EXAM_PASS_THRESHOLD_PCT || scorePct > 100) {
    return null;
  }
  const spec = getExamTrackSpec(trackKey);
  const totalCount = Math.max(1, Math.min(50, Math.floor(Number(raw.totalCount ?? EXAM_QUESTION_COUNT))));
  const correctCount = Math.max(
    0,
    Math.min(
      totalCount,
      Math.floor(Number(raw.correctCount ?? Math.round((scorePct / 100) * totalCount))),
    ),
  );
  const holderName = sanitizeHolderName(typeof raw.holderName === 'string' ? raw.holderName : undefined);
  const issuedAtMs = sanitizeTimestamp(raw.issuedAtMs, nowMs);
  const issuedDate =
    typeof raw.issuedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.issuedDate)
      ? raw.issuedDate
      : formatLocalDateKey(issuedAtMs);
  const certId =
    typeof raw.certId === 'string' && /^DL-\d{4}-[0-9A-F]{4}$/.test(raw.certId)
      ? raw.certId
      : generateCertFingerprint({
          trackId: trackKey,
          holderName,
          scorePct,
          issuedDate,
          correctCount,
          totalCount,
        });
  const gradeTier = sanitizeInline(raw.gradeTier, 48) || getExamGradeTier(scorePct);
  const elapsedSeconds = Math.max(1, Math.min(7200, Math.floor(Number(raw.elapsedSeconds ?? 60))));

  return {
    certId,
    trackId: trackKey,
    trackTitle: spec.title,
    englishTitle: spec.englishTitle,
    holderName,
    scorePct,
    correctCount,
    totalCount,
    gradeTier,
    issuedDate,
    issuedAtMs,
    elapsedSeconds,
    dimensions: sanitizeDimensions(raw.dimensions),
  };
}

function sanitizeCertStore(raw: unknown, nowMs: number): CurriculumCertStore {
  if (!isPlainObject(raw)) return {};
  const out: CurriculumCertStore = {};
  for (const key of Object.keys(raw)) {
    if (!isSafeKey(key) || !isValidExamTrackId(key)) continue;
    const clean = sanitizeCertificateRecord(key, raw[key], nowMs);
    if (clean) {
      out[key] = clean;
    }
  }
  return out;
}

function sanitizeLabSnippetEntry(raw: unknown, nowMs: number): LabSnippet | null {
  if (!isPlainObject(raw)) return null;
  const lang = raw.lang === 'python' || raw.lang === 'javascript' ? raw.lang : null;
  const code = sanitizeMultiline(raw.code, MAX_CODE_LEN);
  if (!lang || !code.trim()) return null;
  const id = sanitizeInline(raw.id, 80);
  if (!id || !isSafeKey(id)) return null;
  const title =
    sanitizeInline(raw.title, 120) ||
    (lang === 'python' ? '未命名 Python 实验' : '未命名 JS 实验');
  const createdAt = sanitizeTimestamp(raw.createdAt, nowMs);
  const updatedAt = Math.max(createdAt, sanitizeTimestamp(raw.updatedAt, createdAt));

  return {
    id,
    title,
    lang,
    code,
    tags: sanitizeStringArray(raw.tags, 8, 32),
    note: sanitizeInline(raw.note, 300),
    createdAt,
    updatedAt,
  };
}

function sanitizeStudioBlueprintEntry(raw: unknown, nowMs: number): StudioBlueprint | null {
  if (!isPlainObject(raw)) return null;
  const mermaidCode = sanitizeMultiline(raw.mermaidCode, MAX_CODE_LEN);
  const formulaCode = sanitizeMultiline(raw.formulaCode, MAX_CODE_LEN);
  const pytorchCode = sanitizeMultiline(raw.pytorchCode, MAX_CODE_LEN);
  if (!mermaidCode.trim() && !formulaCode.trim()) return null;
  const id = sanitizeInline(raw.id, 80);
  if (!id || !isSafeKey(id)) return null;
  const mode =
    raw.mode === 'mermaid' || raw.mode === 'formula'
      ? raw.mode
      : mermaidCode.trim()
        ? 'mermaid'
        : 'formula';
  const title =
    sanitizeInline(raw.title, 120) ||
    (mode === 'mermaid' ? '未命名架构蓝图' : '未命名公式草稿');
  const createdAt = sanitizeTimestamp(raw.createdAt, nowMs);
  const updatedAt = Math.max(createdAt, sanitizeTimestamp(raw.updatedAt, createdAt));

  return {
    id,
    title,
    mode,
    mermaidCode,
    formulaCode,
    pytorchCode,
    tags: sanitizeStringArray(raw.tags, 8, 32),
    note: sanitizeInline(raw.note, 300),
    createdAt,
    updatedAt,
  };
}

function isValidLessonKey(val: unknown): val is string {
  if (typeof val !== 'string' || val.length > 96) return false;
  const idx = val.lastIndexOf(':');
  if (idx <= 0 || idx >= val.length - 1) return false;
  const order = Number(val.slice(idx + 1));
  return Number.isInteger(order) && order > 0 && order <= 999;
}

function isValidRoadmapExtraKey(val: unknown): val is string {
  return typeof val === 'string' && val.includes(':') && val.length >= 3 && val.length <= 128;
}

function isValidReaderDocKey(key: string): boolean {
  return /^(article|hotspot):[1-9]\d{0,9}$/.test(key);
}

function sanitizeReaderNote(raw: unknown, fallbackIso: string): ReaderNoteItem | null {
  if (!isPlainObject(raw)) return null;
  const id = sanitizeInline(raw.id, 80);
  if (!id || !isSafeKey(id)) return null;
  const kind = raw.kind === 'note' || raw.kind === 'quote' ? raw.kind : null;
  if (!kind) return null;
  const content = sanitizeMultiline(raw.content, MAX_TEXT_LEN);
  const quote = typeof raw.quote === 'string' ? sanitizeMultiline(raw.quote, 2000) : undefined;
  if (!content.trim() && !(quote && quote.trim())) return null;
  const heading = typeof raw.heading === 'string' ? sanitizeInline(raw.heading, 160) : undefined;
  const createdAt = sanitizeIsoString(raw.createdAt, fallbackIso);
  const updatedAt = sanitizeIsoString(raw.updatedAt, createdAt);

  const item: ReaderNoteItem = { id, kind, content, createdAt, updatedAt };
  if (quote) item.quote = quote;
  if (heading) item.heading = heading;
  return item;
}

function sanitizeMemoItem(raw: unknown, fallbackIso: string): WorkspaceMemoItem | null {
  if (!isPlainObject(raw)) return null;
  const id = sanitizeInline(raw.id, 80);
  const content = sanitizeMultiline(raw.content, MAX_TEXT_LEN).trim();
  if (!id || !isSafeKey(id) || !content) return null;
  const createdAt = sanitizeIsoString(raw.createdAt, fallbackIso);
  const updatedAt = sanitizeIsoString(raw.updatedAt, createdAt);
  return {
    id,
    content,
    tags: sanitizeStringArray(raw.tags, 8, 24),
    pinned: Boolean(raw.pinned),
    createdAt,
    updatedAt,
  };
}

function sanitizeSrsProgressEntry(cardId: string, raw: unknown): SrsCardProgress | null {
  if (!isSafeKey(cardId) || !isPlainObject(raw)) return null;
  const nextReviewAt = Number(raw.nextReviewAt);
  const lastReviewedAt = Number(raw.lastReviewedAt ?? 0);
  if (!Number.isFinite(nextReviewAt) || nextReviewAt <= 0) return null;
  const efRaw = Number(raw.easinessFactor ?? 2.5);
  const easinessFactor = Number.isFinite(efRaw) ? Math.min(3.2, Math.max(1.3, efRaw)) : 2.5;
  const intervalDays = Math.max(0, Math.min(3650, Math.floor(Number(raw.intervalDays ?? 0))));
  const repetitions = Math.max(0, Math.min(1000, Math.floor(Number(raw.repetitions ?? 0))));
  const lapses = Math.max(0, Math.min(1000, Math.floor(Number(raw.lapses ?? 0))));
  const ratingRaw = Number(raw.lastRating ?? 3);
  const lastRating: SrsRating =
    ratingRaw === 1 || ratingRaw === 2 || ratingRaw === 3 || ratingRaw === 4 ? ratingRaw : 3;

  return {
    cardId,
    easinessFactor,
    intervalDays,
    repetitions,
    nextReviewAt: Math.floor(nextReviewAt),
    lastReviewedAt: Number.isFinite(lastReviewedAt) && lastReviewedAt >= 0 ? Math.floor(lastReviewedAt) : 0,
    lapses,
    lastRating,
  };
}

function sanitizeCustomFlashcard(raw: unknown, nowMs: number): FlashcardItem | null {
  if (!isPlainObject(raw)) return null;
  const id = sanitizeInline(raw.id, 96);
  const question = sanitizeMultiline(raw.question, 1000).trim();
  const answer = sanitizeMultiline(raw.answer, 3000).trim();
  if (!id || !isSafeKey(id) || !question || !answer) return null;

  const validSources = new Set<CardSourceType>(['foundation', 'article', 'curriculum', 'custom']);
  const sourceType: CardSourceType = validSources.has(raw.source_type as CardSourceType)
    ? (raw.source_type as CardSourceType)
    : 'custom';
  const validDiff = new Set<CardDifficulty>(['beginner', 'intermediate', 'advanced']);
  const difficulty: CardDifficulty = validDiff.has(raw.difficulty as CardDifficulty)
    ? (raw.difficulty as CardDifficulty)
    : 'intermediate';

  const sourceIdNum =
    typeof raw.source_id === 'number' && Number.isInteger(raw.source_id) && raw.source_id > 0
      ? raw.source_id
      : null;
  const sourceUrlRaw = typeof raw.source_url === 'string' ? raw.source_url.trim().slice(0, 256) : null;
  const safeSourceUrl =
    sourceUrlRaw && (sourceUrlRaw.startsWith('/') || /^https?:\/\//i.test(sourceUrlRaw)) && !sourceUrlRaw.startsWith('//')
      ? sourceUrlRaw
      : null;

  return {
    id,
    deck_track: sanitizeInline(raw.deck_track, 64) || 'custom',
    deck_track_label: sanitizeInline(raw.deck_track_label, 64) || undefined,
    question,
    answer,
    key_insight: sanitizeInline(raw.key_insight, 240),
    source_type: sourceType,
    source_id: sourceIdNum,
    source_title: sanitizeInline(raw.source_title, 160) || '个人科研工作台笔记',
    source_url: safeSourceUrl,
    tags: sanitizeStringArray(raw.tags, 8, 32),
    difficulty,
    createdAt: sanitizeTimestamp(raw.createdAt, nowMs),
  };
}

function sanitizePromptForkEntry(raw: unknown, fallbackIso: string): PromptFork | null {
  if (!isPlainObject(raw)) return null;
  const id = sanitizeInline(raw.id, 80);
  const title = sanitizeInline(raw.title, 160);
  const content = sanitizeMultiline(raw.content, MAX_CODE_LEN).trim();
  const sourcePromptId = Number(raw.sourcePromptId);
  if (!id || !isSafeKey(id) || !title || !content || !Number.isFinite(sourcePromptId)) return null;

  const createdAt = sanitizeIsoString(raw.createdAt, fallbackIso);
  const updatedAt = sanitizeIsoString(raw.updatedAt, createdAt);
  const note = sanitizeInline(raw.note, 300);

  return {
    id,
    sourcePromptId: Math.floor(sourcePromptId),
    sourceTitle: sanitizeInline(raw.sourceTitle, 160) || title,
    sourceCategory: sanitizeInline(raw.sourceCategory, 64) || 'General',
    sourceContent: sanitizeMultiline(raw.sourceContent ?? '', MAX_CODE_LEN),
    title,
    content,
    note: note || undefined,
    createdAt,
    updatedAt,
  };
}

function sanitizeStarredEntry(key: string, raw: unknown): StarredItemSnapshot | null {
  if (!isSafeKey(key) || !isPlainObject(raw)) return null;
  const title = sanitizeInline(raw.title, 240);
  if (!title) return null;
  const out: StarredItemSnapshot = { title };
  if (typeof raw.id === 'string') out.id = sanitizeInline(raw.id, 96);
  const urlStr = typeof raw.url === 'string' ? raw.url.trim() : typeof raw.originalUrl === 'string' ? raw.originalUrl.trim() : '';
  if (urlStr && /^https?:\/\//i.test(urlStr)) {
    out.url = urlStr.slice(0, 512);
    out.originalUrl = urlStr.slice(0, 512);
  }
  const sourceStr = typeof raw.source === 'string' ? raw.source : typeof raw.sourceName === 'string' ? raw.sourceName : '';
  if (sourceStr) {
    const cleanSource = sanitizeInline(sourceStr, 80);
    out.source = cleanSource;
    out.sourceName = cleanSource;
  }
  if (typeof raw.summary === 'string') out.summary = sanitizeInline(raw.summary, 600);
  if (typeof raw.categoryLabel === 'string') out.categoryLabel = sanitizeInline(raw.categoryLabel, 48);
  const pubStr = typeof raw.publishedAt === 'string' ? raw.publishedAt : typeof raw.published_at === 'string' ? raw.published_at : '';
  if (pubStr) {
    const cleanPub = sanitizeInline(pubStr, 64);
    out.publishedAt = cleanPub;
    out.published_at = cleanPub;
  }
  return out;
}

function sanitizeRecentVisitEntry(raw: unknown, nowMs: number): RecentVisitItem | null {
  if (!isPlainObject(raw)) return null;
  const path = typeof raw.path === 'string' ? raw.path.trim().slice(0, 200) : '';
  const title = sanitizeInline(raw.title, 160);
  if (!path.startsWith('/') || path.startsWith('//') || !title) return null;
  const validTypes = new Set<RecentVisitItem['type']>(['article', 'hotspot', 'prompt', 'page']);
  const type: RecentVisitItem['type'] = validTypes.has(raw.type as RecentVisitItem['type'])
    ? (raw.type as RecentVisitItem['type'])
    : 'page';
  return {
    path,
    title,
    type,
    visitedAt: sanitizeTimestamp(raw.visitedAt, nowMs),
  };
}

function sanitizePaperBasketEntry(raw: unknown): PaperBasketItem | null {
  if (!isPlainObject(raw)) return null;
  const id = Number(raw.id);
  const title = sanitizeInline(raw.title, 300);
  if (!Number.isInteger(id) || id <= 0 || !title) return null;
  const item = toPaperBasketItem({
    id,
    title,
    slug: typeof raw.slug === 'string' ? raw.slug : undefined,
    url: typeof raw.url === 'string' && raw.url.startsWith('/') && !raw.url.startsWith('//') ? raw.url : undefined,
    original_title: typeof raw.original_title === 'string' ? raw.original_title : null,
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    core_takeaway: typeof raw.core_takeaway === 'string' ? raw.core_takeaway : '',
    arxiv_id: typeof raw.arxiv_id === 'string' ? raw.arxiv_id : null,
    arxiv_url: typeof raw.arxiv_url === 'string' ? raw.arxiv_url : null,
    github_url: typeof raw.github_url === 'string' ? raw.github_url : null,
    github_repo: typeof raw.github_repo === 'string' ? raw.github_repo : null,
    hf_url: typeof raw.hf_url === 'string' ? raw.hf_url : null,
    hf_repo: typeof raw.hf_repo === 'string' ? raw.hf_repo : null,
    review_score: typeof raw.review_score === 'number' && Number.isFinite(raw.review_score) ? raw.review_score : null,
    category: typeof raw.category === 'string' ? raw.category : 'AI模型',
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
    topic_date: typeof raw.topic_date === 'string' ? raw.topic_date : null,
    published_at: typeof raw.published_at === 'string' ? raw.published_at : null,
    sources: [],
  });
  if (typeof raw.added_at === 'string' && raw.added_at.trim()) {
    item.added_at = sanitizeIsoString(raw.added_at, item.added_at);
  }
  return item;
}

// ============================================================================
// 1. 资产直达链接生成器 & 全站只读成就聚合器
// ============================================================================

/**
 * 为已保存的 `/lab` 实验代码生成直达运行链接（优先 `?share=...`，超长时回退 `/lab`）。
 */
export function buildLabSnippetLaunchUrl(snippet: LabSnippet): string {
  const encoded = encodeSharePayload({
    kind: 'lab',
    title: snippet.title,
    lang: snippet.lang,
    code: snippet.code,
    tags: snippet.tags,
    note: snippet.note || undefined,
  });
  if (!encoded) return '/lab';
  const params = new URLSearchParams();
  params.set('share', encoded);
  return `/lab?${params.toString()}`;
}

/**
 * 为已保存的 `/studio` 架构或公式蓝图生成直达打开链接（优先 `?share=...`，超长时回退 `/studio?mode=...`）。
 */
export function buildStudioBlueprintLaunchUrl(blueprint: StudioBlueprint): string {
  const encoded = encodeSharePayload({
    kind: 'studio',
    title: blueprint.title,
    mode: blueprint.mode,
    mermaidCode: blueprint.mermaidCode || undefined,
    formulaCode: blueprint.formulaCode || undefined,
    pytorchCode: blueprint.pytorchCode || undefined,
  });
  if (!encoded) return `/studio?mode=${encodeURIComponent(blueprint.mode)}`;
  const params = new URLSearchParams();
  params.set('share', encoded);
  return `/studio?${params.toString()}`;
}

/**
 * 安全只读聚合全站 Research OS 认证成就、实验代码、架构蓝图与学习研究资产。
 * 任何损坏的 localStorage JSON 均自动回退为空集合，绝不抛出异常。
 */
export function aggregateResearchOsAchievements(
  storage: StorageLike | null = getStorage(),
): ResearchOsAchievementsSnapshot {
  const certStore = readCurriculumCerts();
  const labSnippets = loadLabSnippets(storage);
  const studioBlueprints = loadStudioBlueprints(storage);
  const completedLessons = readCompletedLessonKeys();
  const roadmapExtra = readRoadmapExtraKeys();
  const srsProgress = readSrsProgress();
  const srsCustomCards = readCustomCards();
  const readerNotesMap = readReaderNotesMap();
  const memos = readWorkspaceMemos();
  const promptForks = readPromptForks();
  const starredMap = readStarredItemsMap();
  const paperBasket = loadPaperBasket(storage);

  const certBadges: CertBadgeSlot[] = CURRICULUM_EXAM_TRACKS.map((track) => {
    const cert = certStore[track.id] ?? null;
    return {
      track,
      earned: cert !== null,
      cert,
      examUrl: `/deck?mode=exam&track=${encodeURIComponent(track.id)}`,
    };
  });

  const earnedCerts = certBadges
    .map((slot) => slot.cert)
    .filter((c): c is CurriculumCertificateRecord => c !== null);

  const earnedCoreCount = CORE_TRACK_IDS.filter((id) => Boolean(certStore[id])).length;
  const totalCoreCount = CORE_TRACK_IDS.length;
  const hasGrandMaster = Boolean(certStore['grand-master']);
  const earnedTotalCount = earnedCerts.length;
  const totalTracksCount = CURRICULUM_EXAM_TRACKS.length;
  const grandMasterReady = earnedCoreCount >= totalCoreCount || hasGrandMaster;

  const highestScorePct = earnedCerts.reduce((max, c) => Math.max(max, c.scorePct), 0);
  const averageScorePct =
    earnedCerts.length > 0
      ? Math.round(earnedCerts.reduce((sum, c) => sum + c.scorePct, 0) / earnedCerts.length)
      : 0;
  const masteryPercent =
    totalTracksCount > 0 ? Math.round((earnedTotalCount / totalTracksCount) * 100) : 0;

  const readerNotesCount = Object.values(readerNotesMap).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const pinnedCompareMemosCount = memos.filter((m) => m.content.includes('[ref:compare:')).length;
  const pinnedPapersMemosCount = memos.filter((m) => m.content.includes('[ref:papers:')).length;

  return {
    certBadges,
    earnedCerts,
    earnedCoreCount,
    totalCoreCount,
    hasGrandMaster,
    earnedTotalCount,
    totalTracksCount,
    grandMasterReady,
    highestScorePct,
    averageScorePct,
    masteryPercent,
    labSnippets,
    studioBlueprints,
    completedLessonsCount: completedLessons.length,
    roadmapExtraCount: roadmapExtra.length,
    srsTrackedCount: Object.keys(srsProgress).length,
    srsCustomCardsCount: srsCustomCards.length,
    readerNotesCount,
    workspaceMemosCount: memos.length,
    pinnedCompareMemosCount,
    pinnedPapersMemosCount,
    paperBasketCount: paperBasket.length,
    promptForksCount: promptForks.length,
    starredItemsCount: Object.keys(starredMap).length,
  };
}

// ============================================================================
// 2. 一键打包导出全站数字学术护照（devlog-research-os-passport.json）
// ============================================================================

export function buildFullResearchOsPassportBundle(
  storage: StorageLike | null = getStorage(),
  nowIso: string = new Date().toISOString(),
): ResearchOsPassportBundle {
  const curriculumCerts = readCurriculumCerts();
  const labSnippets = loadLabSnippets(storage);
  const studioBlueprints = loadStudioBlueprints(storage);
  const curriculumProgress = readCompletedLessonKeys();
  const roadmapExtraProgress = readRoadmapExtraKeys();
  const srsProgress = readSrsProgress();
  const srsCustomCards = readCustomCards();
  const srsStats = readSrsStats();
  const readerNotes = readReaderNotesMap();
  const readerPrefs = readReaderPrefs();
  const workspaceMemos = readWorkspaceMemos();
  const promptForks = readPromptForks();
  const promptFavorites = readPromptFavorites();
  const aihotStarred = readStarredItemsMap();
  const aihotReadIds = readAihotReadIds();
  const recentVisits = readRecentVisits();
  const recentSearches = readRecentSearches();
  const paperBasket = loadPaperBasket(storage);

  const payload: ResearchOsPassportPayloadData = {
    curriculum_certs: curriculumCerts,
    lab_snippets: labSnippets,
    studio_blueprints: studioBlueprints,
    curriculum_progress: curriculumProgress,
    roadmap_extra_progress: roadmapExtraProgress,
    srs_progress: srsProgress,
    srs_custom_cards: srsCustomCards,
    srs_stats: srsStats,
    reader_notes: readerNotes,
    reader_prefs: readerPrefs,
    workspace_memos: workspaceMemos,
    prompt_forks: promptForks,
    prompt_favorites: promptFavorites,
    aihot_starred: aihotStarred,
    aihot_read_ids: aihotReadIds,
    recent_visits: recentVisits,
    recent_searches: recentSearches,
    paper_basket: paperBasket,
  };

  const digest = computePassportPayloadDigest(payload);
  const earnedCoreCount = CORE_TRACK_IDS.filter((id) => Boolean(curriculumCerts[id])).length;
  const readerNotesCount = Object.values(readerNotes).reduce((sum, list) => sum + list.length, 0);

  return {
    schema: RESEARCH_OS_PASSPORT_SCHEMA,
    version: RESEARCH_OS_PASSPORT_VERSION,
    exported_at: nowIso,
    checksum: {
      algorithm: 'fnv1a-64',
      digest,
    },
    summary: {
      certificates: Object.keys(curriculumCerts).length,
      core_certificates: earnedCoreCount,
      grand_master: Boolean(curriculumCerts['grand-master']),
      lab_snippets: labSnippets.length,
      studio_blueprints: studioBlueprints.length,
      completed_lessons: curriculumProgress.length,
      roadmap_extra: roadmapExtraProgress.length,
      srs_tracked: Object.keys(srsProgress).length,
      srs_custom_cards: srsCustomCards.length,
      reader_notes: readerNotesCount,
      workspace_memos: workspaceMemos.length,
      prompt_forks: promptForks.length,
      starred_items: Object.keys(aihotStarred).length,
      paper_basket: paperBasket.length,
    },
    payload,
  };
}

/**
 * 导出全站 Research OS 数字学术护照规范 JSON 字符串（含 schema 版本与校验摘要）。
 */
export function exportFullResearchOsPassport(
  storage: StorageLike | null = getStorage(),
): string {
  const bundle = buildFullResearchOsPassportBundle(storage);
  return JSON.stringify(bundle, null, 2);
}

/**
 * 触发浏览器下载 `devlog-research-os-passport.json`。
 */
export function downloadFullResearchOsPassport(
  storage: StorageLike | null = getStorage(),
): { ok: boolean; bundle: ResearchOsPassportBundle } {
  const bundle = buildFullResearchOsPassportBundle(storage);
  const json = JSON.stringify(bundle, null, 2);
  try {
    triggerTextFileDownload(
      RESEARCH_OS_PASSPORT_FILENAME,
      json,
      'application/json;charset=utf-8',
    );
    return { ok: true, bundle };
  } catch {
    return { ok: false, bundle };
  }
}

// ============================================================================
// 3. 跨设备幂等无损合并恢复（Merge-by-ID / Max-Score + 严格原型污染防御）
// ============================================================================

function mergeCertsMaxScore(
  local: CurriculumCertStore,
  incoming: CurriculumCertStore,
): { merged: CurriculumCertStore; added: number; upgraded: number } {
  const merged: CurriculumCertStore = { ...local };
  let added = 0;
  let upgraded = 0;

  for (const key of Object.keys(incoming)) {
    if (!isSafeKey(key) || !isValidExamTrackId(key)) continue;
    const candidate = incoming[key];
    if (!candidate) continue;
    const existing = merged[key];
    if (!existing) {
      merged[key] = candidate;
      added += 1;
      continue;
    }

    // 绝不以低分证书覆盖高分证书；同分时保留答对更多或更新签发的一份
    const shouldUpgrade =
      candidate.scorePct > existing.scorePct ||
      (candidate.scorePct === existing.scorePct && candidate.correctCount > existing.correctCount) ||
      (candidate.scorePct === existing.scorePct &&
        candidate.correctCount === existing.correctCount &&
        candidate.issuedAtMs > existing.issuedAtMs);

    if (shouldUpgrade) {
      merged[key] = candidate;
      upgraded += 1;
    }
  }

  return { merged, added, upgraded };
}

function mergeByIdLru<T extends { id: string; updatedAt: number }>(
  local: ReadonlyArray<T>,
  incoming: ReadonlyArray<T>,
  limit: number,
): { merged: T[]; added: number } {
  const byId = new Map<string, T>();
  for (const item of local) {
    byId.set(item.id, item);
  }
  let added = 0;
  for (const item of incoming) {
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      added += 1;
    } else if (item.updatedAt > prev.updatedAt) {
      byId.set(item.id, item);
    }
  }
  const merged = Array.from(byId.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
  return { merged, added };
}

function extractNormalizedPayloadFromRoot(
  root: Record<string, unknown>,
  nowMs: number,
  nowIso: string,
): {
  ok: boolean;
  error?: string;
  sourceSchema?: string;
  checksumVerified?: boolean;
  payload?: ResearchOsPassportPayloadData;
} {
  // 格式 1：Wave 15 Research OS Passport v2
  if (root.schema === RESEARCH_OS_PASSPORT_SCHEMA) {
    if (!isPlainObject(root.payload)) {
      return { ok: false, error: '学术护照缺少有效的 payload 数据段' };
    }
    const rawPayload = root.payload;
    let checksumVerified = false;
    if (isPlainObject(root.checksum) && root.checksum.algorithm === 'fnv1a-64' && typeof root.checksum.digest === 'string') {
      try {
        const recomputed = computePassportPayloadDigest(rawPayload as unknown as ResearchOsPassportPayloadData);
        checksumVerified = recomputed === root.checksum.digest.trim().toLowerCase();
      } catch {
        checksumVerified = false;
      }
    }

    const payload = sanitizeFullPayloadObject(rawPayload, nowMs, nowIso);
    return {
      ok: true,
      sourceSchema: RESEARCH_OS_PASSPORT_SCHEMA,
      checksumVerified,
      payload,
    };
  }

  // 格式 2：向后兼容 Wave 5/9 极客知识护照（devlog.geek_passport.v1 + workspace_extensions）
  if (root.schema === PASSPORT_SCHEMA && isPlainObject(root.data)) {
    const legacyData = root.data;
    const ext = isPlainObject(root.workspace_extensions) ? root.workspace_extensions : {};
    const combinedRaw: Record<string, unknown> = {
      curriculum_certs: ext.curriculum_certs,
      lab_snippets: ext.lab_snippets,
      studio_blueprints: ext.studio_blueprints,
      curriculum_progress: legacyData.curriculum_progress,
      roadmap_extra_progress: ext.roadmap_extra_progress,
      srs_progress: ext.srs_progress,
      srs_custom_cards: ext.srs_custom_cards,
      srs_stats: ext.srs_stats,
      reader_notes: legacyData.reader_notes,
      reader_prefs: legacyData.reader_prefs,
      workspace_memos: ext.workspace_memos,
      prompt_forks: legacyData.prompt_forks,
      prompt_favorites: legacyData.prompt_favorites,
      aihot_starred: legacyData.aihot_starred,
      aihot_read_ids: legacyData.aihot_read_ids,
      recent_visits: legacyData.recent_visits,
      recent_searches: legacyData.recent_searches,
      paper_basket: ext.paper_basket,
    };
    return {
      ok: true,
      sourceSchema: PASSPORT_SCHEMA,
      checksumVerified: false,
      payload: sanitizeFullPayloadObject(combinedRaw, nowMs, nowIso),
    };
  }

  // 格式 3：向后兼容 Wave 14 /lab & /studio 保险箱导出包（devlog-lab-studio-vault）
  if (root.source === 'devlog-lab-studio-vault' && (Array.isArray(root.labSnippets) || Array.isArray(root.studioBlueprints))) {
    const combinedRaw: Record<string, unknown> = {
      lab_snippets: root.labSnippets,
      studio_blueprints: root.studioBlueprints,
    };
    return {
      ok: true,
      sourceSchema: 'devlog-lab-studio-vault',
      checksumVerified: false,
      payload: sanitizeFullPayloadObject(combinedRaw, nowMs, nowIso),
    };
  }

  return {
    ok: false,
    error: `不支持的学术护照格式（期望 ${RESEARCH_OS_PASSPORT_SCHEMA} 或 ${PASSPORT_SCHEMA}）`,
  };
}

function sanitizeFullPayloadObject(
  raw: Record<string, unknown>,
  nowMs: number,
  nowIso: string,
): ResearchOsPassportPayloadData {
  // 1. 认证证书
  const curriculum_certs = sanitizeCertStore(raw.curriculum_certs, nowMs);

  // 2. /lab 实验代码与 /studio 蓝图
  const lab_snippets: LabSnippet[] = [];
  if (Array.isArray(raw.lab_snippets)) {
    for (const item of raw.lab_snippets) {
      const clean = sanitizeLabSnippetEntry(item, nowMs);
      if (clean) lab_snippets.push(clean);
      if (lab_snippets.length >= VAULT_MAX_ITEMS) break;
    }
  }
  const studio_blueprints: StudioBlueprint[] = [];
  if (Array.isArray(raw.studio_blueprints)) {
    for (const item of raw.studio_blueprints) {
      const clean = sanitizeStudioBlueprintEntry(item, nowMs);
      if (clean) studio_blueprints.push(clean);
      if (studio_blueprints.length >= VAULT_MAX_ITEMS) break;
    }
  }

  // 3. 专栏与路线图打卡
  const curriculum_progress = Array.isArray(raw.curriculum_progress)
    ? Array.from(new Set(raw.curriculum_progress.filter(isValidLessonKey))).slice(0, 500)
    : [];
  const roadmap_extra_progress = Array.isArray(raw.roadmap_extra_progress)
    ? Array.from(new Set(raw.roadmap_extra_progress.filter(isValidRoadmapExtraKey))).slice(0, 500)
    : [];

  // 4. SM-2 闪卡进度、自建卡与打卡统计
  const srsProgressSafe = createSafeRecord<SrsCardProgress>();
  if (isPlainObject(raw.srs_progress)) {
    let count = 0;
    for (const key of Object.keys(raw.srs_progress)) {
      if (count >= MAX_SRS_PROGRESS_ENTRIES) break;
      const clean = sanitizeSrsProgressEntry(key, raw.srs_progress[key]);
      if (clean) {
        srsProgressSafe[key] = clean;
        count += 1;
      }
    }
  }
  const srs_custom_cards: FlashcardItem[] = [];
  if (Array.isArray(raw.srs_custom_cards)) {
    for (const item of raw.srs_custom_cards) {
      const clean = sanitizeCustomFlashcard(item, nowMs);
      if (clean) srs_custom_cards.push(clean);
      if (srs_custom_cards.length >= MAX_CUSTOM_CARDS) break;
    }
  }
  const rawStats = isPlainObject(raw.srs_stats) ? raw.srs_stats : {};
  const srs_stats: SrsDailyStats = {
    streakDays: Math.max(0, Math.min(36500, Math.floor(Number(rawStats.streakDays ?? 0) || 0))),
    lastStudyDate:
      typeof rawStats.lastStudyDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawStats.lastStudyDate)
        ? rawStats.lastStudyDate
        : null,
    totalReviews: Math.max(0, Math.min(10_000_000, Math.floor(Number(rawStats.totalReviews ?? 0) || 0))),
    reviewedToday: Math.max(0, Math.min(100_000, Math.floor(Number(rawStats.reviewedToday ?? 0) || 0))),
    reviewedTodayDate:
      typeof rawStats.reviewedTodayDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawStats.reviewedTodayDate)
        ? rawStats.reviewedTodayDate
        : null,
    studyDates: Array.isArray(rawStats.studyDates)
      ? Array.from(
          new Set(
            rawStats.studyDates.filter(
              (d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d),
            ),
          ),
        )
          .sort()
          .slice(-365)
      : [],
  };

  // 5. 跨文随文笔记与阅读偏好
  const readerNotesSafe = createSafeRecord<ReaderNoteItem[]>();
  if (isPlainObject(raw.reader_notes)) {
    let docCount = 0;
    for (const docKey of Object.keys(raw.reader_notes)) {
      if (docCount >= MAX_READER_DOCS) break;
      if (!isSafeKey(docKey) || !isValidReaderDocKey(docKey)) continue;
      const list = raw.reader_notes[docKey];
      if (!Array.isArray(list)) continue;
      const cleanedList: ReaderNoteItem[] = [];
      for (const item of list) {
        const clean = sanitizeReaderNote(item, nowIso);
        if (clean) cleanedList.push(clean);
        if (cleanedList.length >= MAX_READER_NOTES_PER_DOC) break;
      }
      if (cleanedList.length > 0) {
        readerNotesSafe[docKey] = cleanedList;
        docCount += 1;
      }
    }
  }

  const rawPrefs = isPlainObject(raw.reader_prefs) ? raw.reader_prefs : {};
  const validFonts = new Set<ReaderFontSize>(['standard', 'comfortable', 'large']);
  const validThemes = new Set<ReaderPaperTheme>(['default', 'sepia', 'oled']);
  const reader_prefs: ReaderPreferences = {
    fontSize: validFonts.has(rawPrefs.fontSize as ReaderFontSize)
      ? (rawPrefs.fontSize as ReaderFontSize)
      : DEFAULT_READER_PREFS.fontSize,
    paperTheme: validThemes.has(rawPrefs.paperTheme as ReaderPaperTheme)
      ? (rawPrefs.paperTheme as ReaderPaperTheme)
      : DEFAULT_READER_PREFS.paperTheme,
  };

  // 6. 全局研究备忘（含 Wave 14 `/compare` & `/papers` 钉入备忘）
  const workspace_memos: WorkspaceMemoItem[] = [];
  if (Array.isArray(raw.workspace_memos)) {
    for (const item of raw.workspace_memos) {
      const clean = sanitizeMemoItem(item, nowIso);
      if (clean) workspace_memos.push(clean);
      if (workspace_memos.length >= MAX_MEMOS) break;
    }
  }

  // 7. 派生 Prompt、收藏、AIHot 星标与已读、最近足迹、文献综述篮
  const prompt_forks: PromptFork[] = [];
  if (Array.isArray(raw.prompt_forks)) {
    for (const item of raw.prompt_forks) {
      const clean = sanitizePromptForkEntry(item, nowIso);
      if (clean) prompt_forks.push(clean);
      if (prompt_forks.length >= MAX_PROMPT_FORKS) break;
    }
  }

  const prompt_favorites = Array.isArray(raw.prompt_favorites)
    ? Array.from(
        new Set(
          raw.prompt_favorites.filter(
            (n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0,
          ),
        ),
      ).slice(0, 500)
    : [];

  const aihotStarredSafe = createSafeRecord<StarredItemSnapshot>();
  if (isPlainObject(raw.aihot_starred)) {
    let count = 0;
    for (const key of Object.keys(raw.aihot_starred)) {
      if (count >= MAX_STARRED_ITEMS) break;
      const clean = sanitizeStarredEntry(key, raw.aihot_starred[key]);
      if (clean) {
        aihotStarredSafe[key] = clean;
        count += 1;
      }
    }
  }

  const aihot_read_ids = sanitizeStringArray(raw.aihot_read_ids, 500, 128);

  const recent_visits: RecentVisitItem[] = [];
  if (Array.isArray(raw.recent_visits)) {
    for (const item of raw.recent_visits) {
      const clean = sanitizeRecentVisitEntry(item, nowMs);
      if (clean) recent_visits.push(clean);
      if (recent_visits.length >= 6) break;
    }
  }

  const recent_searches = sanitizeStringArray(raw.recent_searches, 6, 80);

  const paper_basket: PaperBasketItem[] = [];
  if (Array.isArray(raw.paper_basket)) {
    const seenPaperIds = new Set<number>();
    for (const item of raw.paper_basket) {
      const clean = sanitizePaperBasketEntry(item);
      if (clean && !seenPaperIds.has(clean.id)) {
        seenPaperIds.add(clean.id);
        paper_basket.push(clean);
        if (paper_basket.length >= PAPER_BASKET_MAX_ITEMS) break;
      }
    }
  }

  return {
    curriculum_certs,
    lab_snippets,
    studio_blueprints,
    curriculum_progress,
    roadmap_extra_progress,
    srs_progress: toPlainRecord(srsProgressSafe),
    srs_custom_cards,
    srs_stats,
    reader_notes: toPlainRecord(readerNotesSafe),
    reader_prefs,
    workspace_memos,
    prompt_forks,
    prompt_favorites,
    aihot_starred: toPlainRecord(aihotStarredSafe),
    aihot_read_ids,
    recent_visits,
    recent_searches,
    paper_basket,
  };
}

/**
 * 跨设备非破坏性无损合并恢复全站数字学术护照（Merge-by-ID / Max-Score）。
 * - 绝不覆盖丢失本地更高分证书、本地新笔记或新实验代码；
 * - 严格拦截超大载荷、非法 JSON、原型污染字段与非白名单属性；
 * - 重复导入同一护照文件完全幂等。
 */
export function importFullResearchOsPassport(
  rawJson: string,
  options: ImportResearchOsPassportOptions = {},
): ResearchOsPassportImportResult {
  const storage = getStorage();
  if (!storage) {
    return { ok: false, error: '当前浏览器环境不支持本地存储（localStorage）' };
  }

  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: '导入内容为空，请选择有效的学术护照 .json 文件' };
  }

  if (rawJson.length > MAX_PASSPORT_JSON_CHARS) {
    return { ok: false, error: '护照文件体积超过 2MB 安全上限，已拒绝导入' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON 格式解析失败，请确认学术护照文件完整未损坏' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: '学术护照根节点必须为有效的 JSON 对象' };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const extracted = extractNormalizedPayloadFromRoot(parsed, nowMs, nowIso);
  if (!extracted.ok || !extracted.payload) {
    return { ok: false, error: extracted.error || '无法识别的学术护照格式' };
  }

  if (options.requireValidChecksum && !extracted.checksumVerified) {
    return { ok: false, error: '学术护照完整性校验摘要不匹配，文件可能已被篡改或截断' };
  }

  const incoming = extracted.payload;

  // 1. 认证证书（Max-Score 非破坏合并）
  const localCerts = readCurriculumCerts();
  const certMerge = mergeCertsMaxScore(localCerts, incoming.curriculum_certs);

  // 2. /lab 实验代码与 /studio 蓝图（按 ID 无损合并 + LRU 50）
  const localLabs = loadLabSnippets(storage);
  const labMerge = mergeByIdLru(localLabs, incoming.lab_snippets, VAULT_MAX_ITEMS);

  const localStudios = loadStudioBlueprints(storage);
  const studioMerge = mergeByIdLru(localStudios, incoming.studio_blueprints, VAULT_MAX_ITEMS);

  // 3. 56 讲专栏 & 路线图打卡（Set 并集）
  const localLessons = readCompletedLessonKeys();
  const localLessonSet = new Set(localLessons);
  let lessonsAdded = 0;
  for (const key of incoming.curriculum_progress) {
    if (!localLessonSet.has(key)) {
      localLessonSet.add(key);
      lessonsAdded += 1;
    }
  }
  const mergedLessons = Array.from(localLessonSet).sort();

  const mergedRoadmapExtra = Array.from(
    new Set([...readRoadmapExtraKeys(), ...incoming.roadmap_extra_progress]),
  ).sort();

  // 4. 跨文随文研究笔记（按 docKey + note.id 无损合并）
  const localNotesMap = readReaderNotesMap();
  const mergedNotesSafe = createSafeRecord<ReaderNoteItem[]>();
  for (const docKey of Object.keys(localNotesMap)) {
    if (isSafeKey(docKey)) {
      mergedNotesSafe[docKey] = [...localNotesMap[docKey]];
    }
  }
  let readerNotesAdded = 0;
  for (const docKey of Object.keys(incoming.reader_notes)) {
    if (!isSafeKey(docKey) || !isValidReaderDocKey(docKey)) continue;
    const incomingList = incoming.reader_notes[docKey];
    const existingList = mergedNotesSafe[docKey] || [];
    const byId = new Map<string, ReaderNoteItem>();
    for (const item of existingList) byId.set(item.id, item);
    for (const item of incomingList) {
      const prev = byId.get(item.id);
      if (!prev) {
        byId.set(item.id, item);
        readerNotesAdded += 1;
      } else if ((item.updatedAt || '') > (prev.updatedAt || '')) {
        byId.set(item.id, item);
      }
    }
    mergedNotesSafe[docKey] = Array.from(byId.values())
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, MAX_READER_NOTES_PER_DOC);
  }
  const mergedNotesMap = toPlainRecord(mergedNotesSafe);

  // 5. 全局研究备忘（按 ID 幂等合并；同时按 Wave 14 `[ref:...]` 锚点防跨设备重复钉入）
  const localMemos = readWorkspaceMemos();
  const memoById = new Map<string, WorkspaceMemoItem>();
  const seenRefMarkers = new Set<string>();
  const extractRefMarker = (content: string): string | null => {
    const m = /\[ref:([a-zA-Z0-9_:,-]{4,120})\]/.exec(content);
    return m ? m[0] : null;
  };
  for (const m of localMemos) {
    memoById.set(m.id, m);
    const marker = extractRefMarker(m.content);
    if (marker) seenRefMarkers.add(marker);
  }
  let memosAdded = 0;
  for (const m of incoming.workspace_memos) {
    const prev = memoById.get(m.id);
    if (prev) {
      if ((m.updatedAt || '') > (prev.updatedAt || '')) {
        memoById.set(m.id, { ...m, pinned: Boolean(prev.pinned || m.pinned) });
      }
      continue;
    }
    const marker = extractRefMarker(m.content);
    if (marker && seenRefMarkers.has(marker)) {
      continue;
    }
    if (marker) seenRefMarkers.add(marker);
    memoById.set(m.id, m);
    memosAdded += 1;
  }
  const mergedMemos = Array.from(memoById.values()).slice(0, MAX_MEMOS);

  // 6. SM-2 闪卡进度、自建卡与打卡统计（非破坏合并）
  const localSrs = readSrsProgress();
  const mergedSrsSafe = createSafeRecord<SrsCardProgress>();
  for (const cardId of Object.keys(localSrs)) {
    if (isSafeKey(cardId)) mergedSrsSafe[cardId] = localSrs[cardId];
  }
  for (const cardId of Object.keys(incoming.srs_progress)) {
    if (!isSafeKey(cardId)) continue;
    const candidate = incoming.srs_progress[cardId];
    const prev = mergedSrsSafe[cardId];
    if (
      !prev ||
      candidate.lastReviewedAt > prev.lastReviewedAt ||
      (candidate.lastReviewedAt === prev.lastReviewedAt && candidate.repetitions > prev.repetitions)
    ) {
      mergedSrsSafe[cardId] = candidate;
    }
  }
  const mergedSrs = toPlainRecord(mergedSrsSafe);

  const localCustomCards = readCustomCards();
  const customCardMap = new Map<string, FlashcardItem>();
  for (const c of localCustomCards) customCardMap.set(c.id, c);
  for (const c of incoming.srs_custom_cards) {
    const prev = customCardMap.get(c.id);
    if (!prev || (c.createdAt || 0) > (prev.createdAt || 0)) {
      customCardMap.set(c.id, c);
    }
  }
  const mergedCustomCards = Array.from(customCardMap.values()).slice(0, MAX_CUSTOM_CARDS);

  const localStats = readSrsStats();
  const mergedStats: SrsDailyStats = {
    streakDays: Math.max(localStats.streakDays, incoming.srs_stats.streakDays),
    lastStudyDate:
      (incoming.srs_stats.lastStudyDate || '') > (localStats.lastStudyDate || '')
        ? incoming.srs_stats.lastStudyDate
        : localStats.lastStudyDate,
    totalReviews: Math.max(localStats.totalReviews, incoming.srs_stats.totalReviews),
    reviewedToday:
      incoming.srs_stats.reviewedTodayDate &&
      incoming.srs_stats.reviewedTodayDate === localStats.reviewedTodayDate
        ? Math.max(localStats.reviewedToday, incoming.srs_stats.reviewedToday)
        : (incoming.srs_stats.reviewedTodayDate || '') > (localStats.reviewedTodayDate || '')
          ? incoming.srs_stats.reviewedToday
          : localStats.reviewedToday,
    reviewedTodayDate:
      (incoming.srs_stats.reviewedTodayDate || '') >= (localStats.reviewedTodayDate || '')
        ? incoming.srs_stats.reviewedTodayDate || localStats.reviewedTodayDate
        : localStats.reviewedTodayDate,
    studyDates: Array.from(
      new Set([...localStats.studyDates, ...incoming.srs_stats.studyDates]),
    )
      .sort()
      .slice(-365),
  };

  // 7. 派生 Prompt、收藏、星标、已读、足迹、文献篮
  const forkMap = new Map<string, PromptFork>();
  for (const f of readPromptForks()) forkMap.set(f.id, f);
  for (const f of incoming.prompt_forks) {
    const prev = forkMap.get(f.id);
    if (!prev || (f.updatedAt || '') > (prev.updatedAt || '')) {
      forkMap.set(f.id, f);
    }
  }
  const mergedForks = Array.from(forkMap.values())
    .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))
    .slice(0, MAX_PROMPT_FORKS);

  const mergedFavs = Array.from(new Set([...readPromptFavorites(), ...incoming.prompt_favorites]));

  const localStarred = readStarredItemsMap();
  const mergedStarredSafe = createSafeRecord<StarredItemSnapshot>();
  for (const k of Object.keys(localStarred)) {
    if (isSafeKey(k)) mergedStarredSafe[k] = localStarred[k];
  }
  for (const k of Object.keys(incoming.aihot_starred)) {
    if (isSafeKey(k) && !(k in mergedStarredSafe)) {
      mergedStarredSafe[k] = incoming.aihot_starred[k];
    }
  }
  const mergedStarred = toPlainRecord(mergedStarredSafe);

  const mergedReadIds = Array.from(new Set([...readAihotReadIds(), ...incoming.aihot_read_ids])).slice(
    -500,
  );

  const visitMap = new Map<string, RecentVisitItem>();
  for (const v of readRecentVisits()) visitMap.set(v.path, v);
  for (const v of incoming.recent_visits) {
    const prev = visitMap.get(v.path);
    if (!prev || (v.visitedAt || 0) > (prev.visitedAt || 0)) {
      visitMap.set(v.path, v);
    }
  }
  const mergedVisits = Array.from(visitMap.values())
    .sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0))
    .slice(0, 6);

  const mergedSearches = Array.from(new Set([...readRecentSearches(), ...incoming.recent_searches])).slice(
    0,
    6,
  );

  const basketMap = new Map<number, PaperBasketItem>();
  for (const p of loadPaperBasket(storage)) basketMap.set(p.id, p);
  for (const p of incoming.paper_basket) {
    if (!basketMap.has(p.id)) basketMap.set(p.id, p);
  }
  const mergedBasket = Array.from(basketMap.values()).slice(0, PAPER_BASKET_MAX_ITEMS);

  // 8. 原子写入白名单 localStorage 键（绝不触碰认证令牌或任意未知键）
  try {
    writeCurriculumCerts(certMerge.merged);
    storage.setItem(LAB_SNIPPETS_STORAGE_KEY, JSON.stringify(labMerge.merged));
    storage.setItem(STUDIO_BLUEPRINTS_STORAGE_KEY, JSON.stringify(studioMerge.merged));
    storage.setItem(LEARNING_PROGRESS_STORAGE_KEY, JSON.stringify(mergedLessons));
    storage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, JSON.stringify(mergedRoadmapExtra));
    storage.setItem(READER_NOTES_STORAGE_KEY, JSON.stringify(mergedNotesMap));
    if (extracted.sourceSchema !== 'devlog-lab-studio-vault') {
      const currentPrefs = readReaderPrefs();
      storage.setItem(
        READER_PREFS_STORAGE_KEY,
        JSON.stringify({
          fontSize: incoming.reader_prefs.fontSize || currentPrefs.fontSize,
          paperTheme: incoming.reader_prefs.paperTheme || currentPrefs.paperTheme,
        }),
      );
    }
    writeWorkspaceMemos(mergedMemos);
    writeSrsProgress(mergedSrs);
    writeCustomCards(mergedCustomCards);
    writeSrsStats(mergedStats);
    storage.setItem(PROMPT_FORKS_STORAGE_KEY, JSON.stringify(mergedForks));
    storage.setItem(PROMPT_FAVORITES_STORAGE_KEY, JSON.stringify(mergedFavs));
    storage.setItem(AIHOT_STARRED_STORAGE_KEY, JSON.stringify(mergedStarred));
    storage.setItem(AIHOT_READ_IDS_STORAGE_KEY, JSON.stringify(mergedReadIds));
    storage.setItem(RECENT_VISITS_KEY, JSON.stringify(mergedVisits));
    storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(mergedSearches));
    savePaperBasket(mergedBasket, storage);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(LEARNING_PROGRESS_EVENT, { detail: { keys: mergedLessons } }),
      );
      window.dispatchEvent(
        new CustomEvent(ROADMAP_PROGRESS_EVENT, { detail: { keys: mergedRoadmapExtra } }),
      );
      window.dispatchEvent(
        new CustomEvent(WORKSPACE_MEMOS_CHANGED_EVENT, { detail: { memos: mergedMemos } }),
      );
      window.dispatchEvent(
        new CustomEvent(RESEARCH_OS_PASSPORT_CHANGED_EVENT, {
          detail: { schema: extracted.sourceSchema },
        }),
      );
    }
  } catch {
    return { ok: false, error: '写入本地存储失败（可能是浏览器隐私模式或空间已满）' };
  }

  const totalReaderNotes = Object.values(mergedNotesMap).reduce((sum, list) => sum + list.length, 0);
  const stats: ResearchOsPassportImportStats = {
    certificates: Object.keys(certMerge.merged).length,
    certificatesAdded: certMerge.added,
    certificatesUpgraded: certMerge.upgraded,
    labSnippets: labMerge.merged.length,
    labSnippetsAdded: labMerge.added,
    studioBlueprints: studioMerge.merged.length,
    studioBlueprintsAdded: studioMerge.added,
    readerNotes: totalReaderNotes,
    readerNotesAdded,
    memos: mergedMemos.length,
    memosAdded,
    lessons: mergedLessons.length,
    lessonsAdded,
    roadmapExtra: mergedRoadmapExtra.length,
    srsTracked: Object.keys(mergedSrs).length,
    srsCustomCards: mergedCustomCards.length,
    promptForks: mergedForks.length,
    starredItems: Object.keys(mergedStarred).length,
    paperBasket: mergedBasket.length,
  };

  const totalNotesAndMemos = stats.readerNotes + stats.memos;
  const totalExperiments = stats.labSnippets + stats.studioBlueprints;
  const totalSrs = stats.srsTracked + stats.srsCustomCards;
  const certDelta =
    stats.certificatesAdded > 0 || stats.certificatesUpgraded > 0
      ? `（新增 ${stats.certificatesAdded}${stats.certificatesUpgraded > 0 ? `/升级 ${stats.certificatesUpgraded}` : ''}）`
      : '';

  const summaryMessage = `全站学术护照无损合并完成：认证证书 ${stats.certificates} 张${certDelta} · 笔记/闪念 ${totalNotesAndMemos} 条 · 实验/蓝图 ${totalExperiments} 份 · 闪卡进度 ${totalSrs} 项 · 专栏打卡 ${stats.lessons} 讲`;

  return {
    ok: true,
    sourceSchema: extracted.sourceSchema,
    checksumVerified: extracted.checksumVerified,
    stats,
    summaryMessage,
  };
}

export {
  CURRICULUM_CERTS_STORAGE_KEY,
  LAB_SNIPPETS_STORAGE_KEY,
  PAPER_BASKET_STORAGE_KEY,
  STUDIO_BLUEPRINTS_STORAGE_KEY,
};
