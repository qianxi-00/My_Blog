/**
 * Wave 14 个人实验代码与架构/公式蓝图本地保险箱引擎（零后端负载）
 *
 * 能力覆盖：
 * 1. 双命名空间 localStorage LRU 持久化（各上限 50 条，损坏 JSON 安全回退空数组）：
 *    - `devlog:lab-snippets:v1`：保存 `/lab` 自定义 Python / JS 实验脚本、标题、语言、标签、备注与时间戳；
 *    - `devlog:studio-blueprints:v1`：保存 `/studio` 自定义 Mermaid 源码、KaTeX 公式、PyTorch 对照代码、标题与时间戳；
 * 2. 免后端 URL-safe Base64 直链分享（`encodeSharePayload` / `decodeSharePayload`）：
 *    - UTF-8 安全编解码（完整支持中文、数学符号、多行代码与 emoji）；
 *    - 长度上限与严格字段白名单防御（拒绝超大载荷、畸形编码与非白名单属性注入）；
 *    - 支持生成 `/lab?share=...` 与 `/studio?share=...` 同侪复现直链；
 * 3. 一键合并导出 / 导入 `.json` 备份包（跨设备无损迁移，自动去重与 LRU 截断）。
 */

import type { LabLanguage } from './codeSandboxWorker';
import type { StudioMode } from './studioTemplates';

export const LAB_SNIPPETS_STORAGE_KEY = 'devlog:lab-snippets:v1';
export const STUDIO_BLUEPRINTS_STORAGE_KEY = 'devlog:studio-blueprints:v1';
export const VAULT_MAX_ITEMS = 50;

export const SHARE_PAYLOAD_PREFIX = 'v1.';
export const MAX_SHARE_ENCODED_LEN = 12000;
export const MAX_SHARE_URL_WARN_LEN = 6000;
export const MAX_SHARE_JSON_BYTES = 16384;
export const MAX_IMPORT_JSON_CHARS = 1_500_000;

const MAX_TITLE_LEN = 120;
const MAX_CODE_LEN = 12000;
const MAX_NOTE_LEN = 300;
const MAX_TAG_LEN = 32;
const MAX_TAGS = 8;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LabSnippet {
  id: string;
  title: string;
  lang: LabLanguage;
  code: string;
  tags: string[];
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface LabSnippetInput {
  id?: string;
  title?: string;
  lang: LabLanguage;
  code: string;
  tags?: string[];
  note?: string;
}

export interface StudioBlueprint {
  id: string;
  title: string;
  mode: StudioMode;
  mermaidCode: string;
  formulaCode: string;
  pytorchCode: string;
  tags: string[];
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface StudioBlueprintInput {
  id?: string;
  title?: string;
  mode?: StudioMode;
  mermaidCode?: string;
  formulaCode?: string;
  pytorchCode?: string;
  tags?: string[];
  note?: string;
}

export interface LabSharePayload {
  kind: 'lab';
  title?: string;
  lang: LabLanguage;
  code: string;
  tags?: string[];
  note?: string;
}

export interface StudioSharePayload {
  kind: 'studio';
  title?: string;
  mode: StudioMode;
  mermaidCode?: string;
  formulaCode?: string;
  pytorchCode?: string;
}

export type SharePayload = LabSharePayload | StudioSharePayload;

export interface VaultExportBundle {
  version: 1;
  source: 'devlog-lab-studio-vault';
  exportedAt: string;
  labSnippets: LabSnippet[];
  studioBlueprints: StudioBlueprint[];
}

export interface VaultImportResult {
  ok: boolean;
  error?: string;
  importedLab: number;
  importedStudio: number;
  labSnippets: LabSnippet[];
  studioBlueprints: StudioBlueprint[];
}

// ============================================================================
// 内部存储与消毒工具
// ============================================================================

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function normalizeLineEndings(val: string): string {
  return val.replace(/\r\n/g, '\n');
}

function sanitizeInlineText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeMultilineText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return normalizeLineEndings(val).slice(0, maxLen);
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = sanitizeInlineText(item, MAX_TAG_LEN);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

export function parseTagsInput(raw: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return sanitizeTags(raw.split(/[,，、;\s]+/));
}

function sanitizeLabLang(raw: unknown): LabLanguage | null {
  if (raw === 'python' || raw === 'javascript') return raw;
  return null;
}

function sanitizeStudioMode(raw: unknown): StudioMode | null {
  if (raw === 'mermaid' || raw === 'formula') return raw;
  return null;
}

function sanitizeTimestamp(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return fallback;
}

function generateVaultId(prefix: 'lab' | 'studio'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function sanitizeLabSnippet(raw: unknown, now: number): LabSnippet | null {
  if (!isPlainObject(raw)) return null;
  const lang = sanitizeLabLang(raw.lang);
  const code = sanitizeMultilineText(raw.code, MAX_CODE_LEN);
  if (!lang || !code.trim()) return null;

  const id = sanitizeInlineText(raw.id, 80) || generateVaultId('lab');
  const title = sanitizeInlineText(raw.title, MAX_TITLE_LEN) || (lang === 'python' ? '未命名 Python 实验' : '未命名 JS 实验');
  const createdAt = sanitizeTimestamp(raw.createdAt, now);
  const updatedAt = Math.max(createdAt, sanitizeTimestamp(raw.updatedAt, createdAt));

  return {
    id,
    title,
    lang,
    code,
    tags: sanitizeTags(raw.tags),
    note: sanitizeInlineText(raw.note, MAX_NOTE_LEN),
    createdAt,
    updatedAt,
  };
}

function sanitizeStudioBlueprint(raw: unknown, now: number): StudioBlueprint | null {
  if (!isPlainObject(raw)) return null;
  const mermaidCode = sanitizeMultilineText(raw.mermaidCode, MAX_CODE_LEN);
  const formulaCode = sanitizeMultilineText(raw.formulaCode, MAX_CODE_LEN);
  const pytorchCode = sanitizeMultilineText(raw.pytorchCode, MAX_CODE_LEN);
  if (!mermaidCode.trim() && !formulaCode.trim()) return null;

  const mode = sanitizeStudioMode(raw.mode) ?? (mermaidCode.trim() ? 'mermaid' : 'formula');
  const id = sanitizeInlineText(raw.id, 80) || generateVaultId('studio');
  const title =
    sanitizeInlineText(raw.title, MAX_TITLE_LEN) ||
    (mode === 'mermaid' ? '未命名架构蓝图' : '未命名公式草稿');
  const createdAt = sanitizeTimestamp(raw.createdAt, now);
  const updatedAt = Math.max(createdAt, sanitizeTimestamp(raw.updatedAt, createdAt));

  return {
    id,
    title,
    mode,
    mermaidCode,
    formulaCode,
    pytorchCode,
    tags: sanitizeTags(raw.tags),
    note: sanitizeInlineText(raw.note, MAX_NOTE_LEN),
    createdAt,
    updatedAt,
  };
}

function sortAndTrimLru<T extends { id: string; updatedAt: number }>(items: T[], limit = VAULT_MAX_ITEMS): T[] {
  const dedup = new Map<string, T>();
  for (const item of items) {
    const prev = dedup.get(item.id);
    if (!prev || item.updatedAt >= prev.updatedAt) {
      dedup.set(item.id, item);
    }
  }
  return Array.from(dedup.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

function readRawJsonArray(key: string, storage: StorageLike | null): unknown[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonSafe(key: string, value: unknown, storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// 命名空间 A：/lab 实验代码保险箱（devlog:lab-snippets:v1，上限 50 LRU）
// ============================================================================

export function loadLabSnippets(storage: StorageLike | null = getDefaultStorage()): LabSnippet[] {
  const now = Date.now();
  const rawList = readRawJsonArray(LAB_SNIPPETS_STORAGE_KEY, storage);
  const sanitized: LabSnippet[] = [];
  for (const entry of rawList) {
    const clean = sanitizeLabSnippet(entry, now);
    if (clean) sanitized.push(clean);
  }
  return sortAndTrimLru(sanitized, VAULT_MAX_ITEMS);
}

export function saveLabSnippet(
  input: LabSnippetInput,
  storage: StorageLike | null = getDefaultStorage(),
  now: number = Date.now(),
): { saved: LabSnippet | null; items: LabSnippet[] } {
  const existing = loadLabSnippets(storage);
  const cleanCode = sanitizeMultilineText(input.code, MAX_CODE_LEN);
  const lang = sanitizeLabLang(input.lang);
  if (!lang || !cleanCode.trim()) {
    return { saved: null, items: existing };
  }

  const matched = input.id ? existing.find((item) => item.id === input.id) : undefined;
  const id = matched?.id ?? (sanitizeInlineText(input.id, 80) || generateVaultId('lab'));
  const title =
    sanitizeInlineText(input.title, MAX_TITLE_LEN) ||
    matched?.title ||
    (lang === 'python' ? 'Python 实验脚本' : 'JS 实验脚本');

  // 保证单调递增时间戳，避免同一毫秒内连续保存导致 LRU 排序抖动
  const maxExistingTs = existing.reduce((acc, item) => Math.max(acc, item.updatedAt), 0);
  const stamp = Math.max(now, maxExistingTs + 1);

  const saved: LabSnippet = {
    id,
    title,
    lang,
    code: cleanCode,
    tags: input.tags ? sanitizeTags(input.tags) : matched?.tags ?? [],
    note: input.note !== undefined ? sanitizeInlineText(input.note, MAX_NOTE_LEN) : matched?.note ?? '',
    createdAt: matched?.createdAt ?? stamp,
    updatedAt: stamp,
  };

  const next = sortAndTrimLru([saved, ...existing.filter((item) => item.id !== id)], VAULT_MAX_ITEMS);
  writeJsonSafe(LAB_SNIPPETS_STORAGE_KEY, next, storage);
  return { saved, items: next };
}

export function touchLabSnippet(
  id: string,
  storage: StorageLike | null = getDefaultStorage(),
  now: number = Date.now(),
): LabSnippet[] {
  const existing = loadLabSnippets(storage);
  const target = existing.find((item) => item.id === id);
  if (!target) return existing;
  const maxExistingTs = existing.reduce((acc, item) => Math.max(acc, item.updatedAt), 0);
  const touched: LabSnippet = { ...target, updatedAt: Math.max(now, maxExistingTs + 1) };
  const next = sortAndTrimLru([touched, ...existing.filter((item) => item.id !== id)], VAULT_MAX_ITEMS);
  writeJsonSafe(LAB_SNIPPETS_STORAGE_KEY, next, storage);
  return next;
}

export function deleteLabSnippet(
  id: string,
  storage: StorageLike | null = getDefaultStorage(),
): LabSnippet[] {
  const existing = loadLabSnippets(storage);
  const next = existing.filter((item) => item.id !== id);
  writeJsonSafe(LAB_SNIPPETS_STORAGE_KEY, next, storage);
  return next;
}

export function clearLabSnippets(storage: StorageLike | null = getDefaultStorage()): LabSnippet[] {
  if (storage) {
    try {
      storage.removeItem(LAB_SNIPPETS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return [];
}

// ============================================================================
// 命名空间 B：/studio 架构与公式蓝图保险箱（devlog:studio-blueprints:v1，上限 50 LRU）
// ============================================================================

export function loadStudioBlueprints(
  storage: StorageLike | null = getDefaultStorage(),
): StudioBlueprint[] {
  const now = Date.now();
  const rawList = readRawJsonArray(STUDIO_BLUEPRINTS_STORAGE_KEY, storage);
  const sanitized: StudioBlueprint[] = [];
  for (const entry of rawList) {
    const clean = sanitizeStudioBlueprint(entry, now);
    if (clean) sanitized.push(clean);
  }
  return sortAndTrimLru(sanitized, VAULT_MAX_ITEMS);
}

export function saveStudioBlueprint(
  input: StudioBlueprintInput,
  storage: StorageLike | null = getDefaultStorage(),
  now: number = Date.now(),
): { saved: StudioBlueprint | null; items: StudioBlueprint[] } {
  const existing = loadStudioBlueprints(storage);
  const mermaidCode = sanitizeMultilineText(input.mermaidCode ?? '', MAX_CODE_LEN);
  const formulaCode = sanitizeMultilineText(input.formulaCode ?? '', MAX_CODE_LEN);
  const pytorchCode = sanitizeMultilineText(input.pytorchCode ?? '', MAX_CODE_LEN);

  if (!mermaidCode.trim() && !formulaCode.trim()) {
    return { saved: null, items: existing };
  }

  const matched = input.id ? existing.find((item) => item.id === input.id) : undefined;
  const mode: StudioMode =
    sanitizeStudioMode(input.mode) ??
    matched?.mode ??
    (mermaidCode.trim() ? 'mermaid' : 'formula');
  const id = matched?.id ?? (sanitizeInlineText(input.id, 80) || generateVaultId('studio'));
  const title =
    sanitizeInlineText(input.title, MAX_TITLE_LEN) ||
    matched?.title ||
    (mode === 'mermaid' ? '架构蓝图草稿' : '公式推导草稿');

  const maxExistingTs = existing.reduce((acc, item) => Math.max(acc, item.updatedAt), 0);
  const stamp = Math.max(now, maxExistingTs + 1);

  const saved: StudioBlueprint = {
    id,
    title,
    mode,
    mermaidCode,
    formulaCode,
    pytorchCode,
    tags: input.tags ? sanitizeTags(input.tags) : matched?.tags ?? [],
    note: input.note !== undefined ? sanitizeInlineText(input.note, MAX_NOTE_LEN) : matched?.note ?? '',
    createdAt: matched?.createdAt ?? stamp,
    updatedAt: stamp,
  };

  const next = sortAndTrimLru([saved, ...existing.filter((item) => item.id !== id)], VAULT_MAX_ITEMS);
  writeJsonSafe(STUDIO_BLUEPRINTS_STORAGE_KEY, next, storage);
  return { saved, items: next };
}

export function touchStudioBlueprint(
  id: string,
  storage: StorageLike | null = getDefaultStorage(),
  now: number = Date.now(),
): StudioBlueprint[] {
  const existing = loadStudioBlueprints(storage);
  const target = existing.find((item) => item.id === id);
  if (!target) return existing;
  const maxExistingTs = existing.reduce((acc, item) => Math.max(acc, item.updatedAt), 0);
  const touched: StudioBlueprint = { ...target, updatedAt: Math.max(now, maxExistingTs + 1) };
  const next = sortAndTrimLru([touched, ...existing.filter((item) => item.id !== id)], VAULT_MAX_ITEMS);
  writeJsonSafe(STUDIO_BLUEPRINTS_STORAGE_KEY, next, storage);
  return next;
}

export function deleteStudioBlueprint(
  id: string,
  storage: StorageLike | null = getDefaultStorage(),
): StudioBlueprint[] {
  const existing = loadStudioBlueprints(storage);
  const next = existing.filter((item) => item.id !== id);
  writeJsonSafe(STUDIO_BLUEPRINTS_STORAGE_KEY, next, storage);
  return next;
}

export function clearStudioBlueprints(
  storage: StorageLike | null = getDefaultStorage(),
): StudioBlueprint[] {
  if (storage) {
    try {
      storage.removeItem(STUDIO_BLUEPRINTS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return [];
}

// ============================================================================
// UTF-8 安全 URL-safe Base64 编解码与防超大/畸形载荷直链分享
// ============================================================================

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      for (let j = 0; j < slice.length; j += 1) {
        binary += String.fromCharCode(slice[j]);
      }
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array | null {
  if (!b64u || !BASE64URL_RE.test(b64u)) return null;
  const base64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  if (padLen === 3) return null; // 非法 Base64 长度（mod 4 == 1）
  const padded = base64 + '='.repeat(padLen);

  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    }
    return new Uint8Array(Buffer.from(padded, 'base64'));
  } catch {
    return null;
  }
}

/**
 * 将 `/lab` 或 `/studio` 载荷经字段白名单清洗后编码为 UTF-8 安全 URL-safe Base64 字符串。
 * 若内容为空或编码后超过 `MAX_SHARE_ENCODED_LEN` 上限则返回 `null`（防超大恶意载荷）。
 */
export function encodeSharePayload(payload: SharePayload): string | null {
  if (!payload || typeof payload !== 'object') return null;

  let wire: Record<string, unknown>;
  if (payload.kind === 'lab') {
    const lang = sanitizeLabLang(payload.lang);
    const code = sanitizeMultilineText(payload.code, MAX_CODE_LEN);
    if (!lang || !code.trim()) return null;

    wire = { v: 1, kind: 'lab', lang, code };
    const title = sanitizeInlineText(payload.title, MAX_TITLE_LEN);
    if (title) wire.title = title;
    const tags = sanitizeTags(payload.tags);
    if (tags.length > 0) wire.tags = tags;
    const note = sanitizeInlineText(payload.note, MAX_NOTE_LEN);
    if (note) wire.note = note;
  } else if (payload.kind === 'studio') {
    const mode = sanitizeStudioMode(payload.mode);
    const mermaidCode = sanitizeMultilineText(payload.mermaidCode ?? '', MAX_CODE_LEN);
    const formulaCode = sanitizeMultilineText(payload.formulaCode ?? '', MAX_CODE_LEN);
    const pytorchCode = sanitizeMultilineText(payload.pytorchCode ?? '', MAX_CODE_LEN);
    if (!mode || (!mermaidCode.trim() && !formulaCode.trim())) return null;

    wire = { v: 1, kind: 'studio', mode };
    const title = sanitizeInlineText(payload.title, MAX_TITLE_LEN);
    if (title) wire.title = title;
    if (mermaidCode.trim()) wire.mermaidCode = mermaidCode;
    if (formulaCode.trim()) wire.formulaCode = formulaCode;
    if (pytorchCode.trim()) wire.pytorchCode = pytorchCode;
  } else {
    return null;
  }

  const json = JSON.stringify(wire);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > MAX_SHARE_JSON_BYTES) {
    return null;
  }

  const encoded = `${SHARE_PAYLOAD_PREFIX}${bytesToBase64Url(bytes)}`;
  if (encoded.length > MAX_SHARE_ENCODED_LEN) {
    return null;
  }
  return encoded;
}

/**
 * 严格解码 `?share=...` 载荷：
 * - 前置拦截超长编码串（> MAX_SHARE_ENCODED_LEN）与非法字符；
 * - 校验解码字节上限（<= MAX_SHARE_JSON_BYTES）与严格 UTF-8 解码；
 * - 强制字段白名单提取，丢弃一切未知或原型污染字段。
 */
export function decodeSharePayload(encoded: string | null | undefined): SharePayload | null {
  if (typeof encoded !== 'string') return null;
  const trimmed = encoded.trim();
  if (!trimmed || trimmed.length > MAX_SHARE_ENCODED_LEN) return null;

  const body = trimmed.startsWith(SHARE_PAYLOAD_PREFIX)
    ? trimmed.slice(SHARE_PAYLOAD_PREFIX.length)
    : trimmed;

  const bytes = base64UrlToBytes(body);
  if (!bytes || bytes.length === 0 || bytes.length > MAX_SHARE_JSON_BYTES) {
    return null;
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed)) return null;
  if (parsed.v !== undefined && parsed.v !== 1) return null;

  if (parsed.kind === 'lab') {
    const lang = sanitizeLabLang(parsed.lang);
    const code = sanitizeMultilineText(parsed.code, MAX_CODE_LEN);
    if (!lang || !code.trim()) return null;

    const result: LabSharePayload = { kind: 'lab', lang, code };
    const title = sanitizeInlineText(parsed.title, MAX_TITLE_LEN);
    if (title) result.title = title;
    const tags = sanitizeTags(parsed.tags);
    if (tags.length > 0) result.tags = tags;
    const note = sanitizeInlineText(parsed.note, MAX_NOTE_LEN);
    if (note) result.note = note;
    return result;
  }

  if (parsed.kind === 'studio') {
    const mode = sanitizeStudioMode(parsed.mode);
    const mermaidCode = sanitizeMultilineText(parsed.mermaidCode ?? '', MAX_CODE_LEN);
    const formulaCode = sanitizeMultilineText(parsed.formulaCode ?? '', MAX_CODE_LEN);
    const pytorchCode = sanitizeMultilineText(parsed.pytorchCode ?? '', MAX_CODE_LEN);
    if (!mode || (!mermaidCode.trim() && !formulaCode.trim())) return null;

    const result: StudioSharePayload = { kind: 'studio', mode };
    const title = sanitizeInlineText(parsed.title, MAX_TITLE_LEN);
    if (title) result.title = title;
    if (mermaidCode.trim()) result.mermaidCode = mermaidCode;
    if (formulaCode.trim()) result.formulaCode = formulaCode;
    if (pytorchCode.trim()) result.pytorchCode = pytorchCode;
    return result;
  }

  return null;
}

export function buildLabShareLink(
  origin: string,
  payload: Omit<LabSharePayload, 'kind'>,
): { url: string; encoded: string; tooLong: boolean } | null {
  const encoded = encodeSharePayload({ kind: 'lab', ...payload });
  if (!encoded) return null;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('share', encoded);
  const url = `${cleanOrigin}/lab?${params.toString()}`;
  return { url, encoded, tooLong: url.length > MAX_SHARE_URL_WARN_LEN };
}

export function buildStudioShareLink(
  origin: string,
  payload: Omit<StudioSharePayload, 'kind'>,
): { url: string; encoded: string; tooLong: boolean } | null {
  const encoded = encodeSharePayload({ kind: 'studio', ...payload });
  if (!encoded) return null;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('share', encoded);
  const url = `${cleanOrigin}/studio?${params.toString()}`;
  return { url, encoded, tooLong: url.length > MAX_SHARE_URL_WARN_LEN };
}

// ============================================================================
// 一键合并导出 / 导入 .json 备份包（跨设备迁移）
// ============================================================================

export function exportVaultBundle(
  storage: StorageLike | null = getDefaultStorage(),
): VaultExportBundle {
  return {
    version: 1,
    source: 'devlog-lab-studio-vault',
    exportedAt: new Date().toISOString(),
    labSnippets: loadLabSnippets(storage),
    studioBlueprints: loadStudioBlueprints(storage),
  };
}

export function serializeVaultBundle(storage: StorageLike | null = getDefaultStorage()): string {
  return JSON.stringify(exportVaultBundle(storage), null, 2);
}

export function importVaultBundle(
  rawJson: string,
  storage: StorageLike | null = getDefaultStorage(),
): VaultImportResult {
  const currentLab = loadLabSnippets(storage);
  const currentStudio = loadStudioBlueprints(storage);

  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return {
      ok: false,
      error: '导入内容为空，请选择有效的 JSON 备份文件',
      importedLab: 0,
      importedStudio: 0,
      labSnippets: currentLab,
      studioBlueprints: currentStudio,
    };
  }

  if (rawJson.length > MAX_IMPORT_JSON_CHARS) {
    return {
      ok: false,
      error: '备份文件体积超过 1.5MB 安全上限，已拒绝导入',
      importedLab: 0,
      importedStudio: 0,
      labSnippets: currentLab,
      studioBlueprints: currentStudio,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      error: 'JSON 格式解析失败，请检查备份文件是否完整',
      importedLab: 0,
      importedStudio: 0,
      labSnippets: currentLab,
      studioBlueprints: currentStudio,
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: '备份文件根节点必须为 JSON 对象',
      importedLab: 0,
      importedStudio: 0,
      labSnippets: currentLab,
      studioBlueprints: currentStudio,
    };
  }

  const hasLabArray = Array.isArray(parsed.labSnippets);
  const hasStudioArray = Array.isArray(parsed.studioBlueprints);
  if (!hasLabArray && !hasStudioArray) {
    return {
      ok: false,
      error: '未找到 labSnippets 或 studioBlueprints 字段，请确认为 DevLog 备份包',
      importedLab: 0,
      importedStudio: 0,
      labSnippets: currentLab,
      studioBlueprints: currentStudio,
    };
  }

  const now = Date.now();
  const incomingLab: LabSnippet[] = [];
  if (hasLabArray) {
    for (const item of parsed.labSnippets as unknown[]) {
      const clean = sanitizeLabSnippet(item, now);
      if (clean) incomingLab.push(clean);
    }
  }

  const incomingStudio: StudioBlueprint[] = [];
  if (hasStudioArray) {
    for (const item of parsed.studioBlueprints as unknown[]) {
      const clean = sanitizeStudioBlueprint(item, now);
      if (clean) incomingStudio.push(clean);
    }
  }

  const mergedLab = sortAndTrimLru([...currentLab, ...incomingLab], VAULT_MAX_ITEMS);
  const mergedStudio = sortAndTrimLru([...currentStudio, ...incomingStudio], VAULT_MAX_ITEMS);

  writeJsonSafe(LAB_SNIPPETS_STORAGE_KEY, mergedLab, storage);
  writeJsonSafe(STUDIO_BLUEPRINTS_STORAGE_KEY, mergedStudio, storage);

  return {
    ok: true,
    importedLab: incomingLab.length,
    importedStudio: incomingStudio.length,
    labSnippets: mergedLab,
    studioBlueprints: mergedStudio,
  };
}

export function downloadVaultJsonFile(jsonText: string, filenamePrefix = 'devlog-vault'): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Blob === 'undefined') {
    return false;
  }
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${filenamePrefix}-${stamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export function formatVaultTimestamp(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return '';
  }
}
