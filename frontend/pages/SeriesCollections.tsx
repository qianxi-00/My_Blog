import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  GraduationCap,
  HardDriveDownload,
  HelpCircle,
  Layers,
  Library,
  Lightbulb,
  ListChecks,
  ListOrdered,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import api from '../api/config';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';
import {
  LEARNING_PROGRESS_EVENT,
  isLessonCompleted,
  readCompletedLessonKeys,
  setLessonCompleted,
  toggleLessonCompleted,
} from '../utils/learningProgress';
import {
  OFFLINE_VAULT_CHANGED_EVENT,
  OfflineVaultItemMeta,
  SaveVaultItemInput,
  dispatchOpenOfflineVault,
  makeVaultKey,
  readVaultIndex,
  saveItemToVault,
} from '../utils/offlineVault';
import { usePageMeta } from '../utils/pageMeta';
import {
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
  toggleRoadmapNodeCompleted,
} from '../utils/studyCalendar';
import {
  READING_POS_STORAGE_KEY,
  readAllReadingPositions,
  type ReadingPositionEntry,
} from '../utils/readingPosition';

// ============================================================================
// 类型契约（与 GET /api/v1/collections/bookshelf 精确对齐）
// ============================================================================

export type MonographKind = 'original' | 'curriculum';
export type MonographAccent =
  | 'violet'
  | 'sky'
  | 'amber'
  | 'emerald'
  | 'rose'
  | 'indigo'
  | 'cyan'
  | 'purple'
  | 'teal';

export type CoverMotif =
  | 'lattice'
  | 'layers'
  | 'orbit'
  | 'prism'
  | 'rings'
  | 'graph'
  | 'matrix'
  | 'wave';

export interface MonographChapter {
  chapter_id: string;
  entity_id: number;
  kind: 'article' | 'hotspot';
  chapter_number: number;
  lesson_index: number;
  title: string;
  slug?: string | null;
  summary: string;
  url: string;
  category: string;
  tags: string[];
  word_count: number;
  read_time_minutes: number;
  difficulty_level: string;
  review_score?: number | null;
  view_count?: number | null;
  like_count?: number | null;
  series_key?: string | null;
  progress_key: string;
  published_at?: string | null;
}

export interface MonographVolume {
  id: string;
  volume_number: number;
  volume_code: string;
  edition_code: string;
  kind: MonographKind;
  phase?: string | null;
  phase_label?: string | null;
  series_key?: string | null;
  title: string;
  english_title: string;
  subtitle: string;
  description: string;
  discipline: string;
  accent: MonographAccent;
  cover_motif: CoverMotif;
  difficulty: string;
  deck_track: string;
  roadmap_id?: string | null;
  chapter_count: number;
  planned_chapters: number;
  total_words: number;
  total_words_label: string;
  total_read_minutes: number;
  total_estimated_hours: number;
  avg_review_score?: number | null;
  chapters: MonographChapter[];
}

export interface BookshelfApiResponse {
  summary: {
    total_monographs: number;
    original_monographs: number;
    curriculum_monographs: number;
    total_curriculum_tracks?: number;
    total_planned_lessons?: number;
    upcoming_count?: number;
    total_chapters: number;
    original_chapter_count: number;
    curriculum_published_count: number;
    curriculum_planned_count: number;
    total_words: number;
    total_words_label: string;
    total_read_minutes: number;
    total_estimated_hours: number;
  };
  monographs: MonographVolume[];
  upcoming_monographs?: MonographVolume[];
  generated_at: string;
}

export interface MonographProgressSummary {
  completed: number;
  total: number;
  percent: number;
}

export interface MonographResumeTarget {
  chapter: MonographChapter;
  reason: 'in-progress' | 'next-unread' | 'review';
  scrollPercent?: number;
  label: string;
}

export interface MonographOfflineCacheProgress {
  monographId: string;
  total: number;
  completed: number;
  failed: number;
  currentTitle?: string;
}

export interface MonographSyllabusChapter {
  chapter_id: string;
  entity_id: number;
  kind: 'article' | 'hotspot';
  chapter_number: number;
  lesson_index: number;
  title: string;
  slug?: string | null;
  url: string;
  category: string;
  tags: string[];
  word_count: number;
  word_count_label: string;
  read_time_minutes: number;
  difficulty_level: string;
  review_score?: number | null;
  series_key?: string | null;
  progress_key: string;
  published_at?: string | null;
  executive_summary: string;
  key_insights: string[];
  feynman_questions: string[];
  intro_source: 'ai_intro' | 'key_points' | 'summary';
  questions_source: 'ai_intro' | 'key_points' | 'generated';
  learning_goal?: string | null;
}

export interface MonographSyllabusStats {
  chapter_count: number;
  planned_chapters: number;
  total_words: number;
  total_words_label: string;
  total_read_minutes: number;
  total_estimated_hours: number;
  enriched_chapters: number;
  total_insights: number;
  total_feynman_questions: number;
  top_tags: string[];
}

export interface MonographSyllabusResponse {
  monograph: Omit<MonographVolume, 'chapters'>;
  syllabus_stats: MonographSyllabusStats;
  chapters: MonographSyllabusChapter[];
  generated_at: string;
}

type ShelfFilter = 'all' | 'original' | 'curriculum';
type DrawerViewMode = 'toc' | 'syllabus';

// ============================================================================
// 纯函数工具（导出供单测与复用）
// ============================================================================

export function formatWordCountLabel(words: number): string {
  const safe = Math.max(0, Math.floor(Number(words) || 0));
  if (safe >= 10000) {
    return `${(safe / 10000).toFixed(1)} 万字`;
  }
  return `${safe.toLocaleString('zh-CN')} 字`;
}

export function isChapterCompleted(
  chapter: Pick<MonographChapter, 'kind' | 'chapter_id' | 'series_key' | 'lesson_index'>,
  curriculumKeys: ReadonlySet<string>,
  extraKeys: ReadonlySet<string>,
): boolean {
  if (chapter.kind === 'hotspot' && chapter.series_key && chapter.lesson_index > 0) {
    return isLessonCompleted(chapter.series_key, chapter.lesson_index, curriculumKeys);
  }
  return extraKeys.has(chapter.chapter_id);
}

export function computeMonographProgress(
  monograph: Pick<MonographVolume, 'chapters'>,
  curriculumKeys: ReadonlySet<string>,
  extraKeys: ReadonlySet<string>,
): MonographProgressSummary {
  const chapters = monograph.chapters || [];
  const total = chapters.length;
  if (total === 0) {
    return { completed: 0, total: 0, percent: 0 };
  }
  let completed = 0;
  for (const ch of chapters) {
    if (isChapterCompleted(ch, curriculumKeys, extraKeys)) {
      completed += 1;
    }
  }
  const percent = Math.min(100, Math.round((completed / total) * 100));
  return { completed, total, percent };
}

export function getNextUnreadChapter(
  monograph: Pick<MonographVolume, 'chapters'>,
  curriculumKeys: ReadonlySet<string>,
  extraKeys: ReadonlySet<string>,
): MonographChapter | null {
  const chapters = monograph.chapters || [];
  if (chapters.length === 0) return null;
  const firstUnread = chapters.find((ch) => !isChapterCompleted(ch, curriculumKeys, extraKeys));
  return firstUnread ?? chapters[0];
}

/**
 * 容错读取本地阅读进度历史（devlog:reading-pos:v1），损坏 JSON 或隐私模式静默返回空数组。
 */
export function safeReadReadingPositions(): ReadingPositionEntry[] {
  try {
    return readAllReadingPositions();
  } catch {
    return [];
  }
}

/**
 * 智能定位专著下一讲续读目标：
 * 1. 优先返回「尚未打卡完成」且在本地阅读历史中最近在读（10%~92%）的章节；
 * 2. 否则返回本册第一篇尚未研读的章节；
 * 3. 全册已通关时返回第 1 章用于系统重温。
 */
export function resolveSmartResumeTarget(
  monograph: Pick<MonographVolume, 'kind' | 'chapters'>,
  curriculumKeys: ReadonlySet<string>,
  extraKeys: ReadonlySet<string>,
  readingPositions: ReadonlyArray<ReadingPositionEntry> = [],
): MonographResumeTarget | null {
  const chapters = monograph.chapters || [];
  if (chapters.length === 0) return null;

  const posMap = new Map<string, ReadingPositionEntry>();
  for (const entry of readingPositions) {
    if (entry && typeof entry.key === 'string' && entry.key) {
      posMap.set(entry.key, entry);
    }
  }

  let bestInProgress: { chapter: MonographChapter; entry: ReadingPositionEntry } | null = null;
  let firstUnread: MonographChapter | null = null;
  let completedCount = 0;

  for (const ch of chapters) {
    if (isChapterCompleted(ch, curriculumKeys, extraKeys)) {
      completedCount += 1;
      continue;
    }
    if (!firstUnread) {
      firstUnread = ch;
    }
    const candidateKey = `${ch.kind}:${ch.entity_id}`;
    const entry = posMap.get(ch.chapter_id) ?? posMap.get(candidateKey);
    if (
      entry &&
      (!bestInProgress || (entry.updatedAt || 0) > (bestInProgress.entry.updatedAt || 0))
    ) {
      bestInProgress = { chapter: ch, entry };
    }
  }

  const formatChapterTag = (ch: MonographChapter) =>
    monograph.kind === 'curriculum'
      ? `第 ${ch.lesson_index} 讲`
      : `第 ${ch.chapter_number} 章`;

  if (bestInProgress) {
    return {
      chapter: bestInProgress.chapter,
      reason: 'in-progress',
      scrollPercent: bestInProgress.entry.percent,
      label: `继续研读${formatChapterTag(bestInProgress.chapter)} (${bestInProgress.entry.percent}%)`,
    };
  }

  if (firstUnread) {
    return {
      chapter: firstUnread,
      reason: 'next-unread',
      label:
        completedCount > 0
          ? `继续研读下一讲 · ${formatChapterTag(firstUnread)}`
          : `开始研读 · ${formatChapterTag(firstUnread)}`,
    };
  }

  return {
    chapter: chapters[0],
    reason: 'review',
    label: `已通关 · 重温${formatChapterTag(chapters[0])}`,
  };
}

export function toggleChapterProgress(
  chapter: Pick<MonographChapter, 'kind' | 'chapter_id' | 'series_key' | 'lesson_index'>,
): { curriculumKeys: string[]; extraKeys: string[]; completed: boolean } {
  if (chapter.kind === 'hotspot' && chapter.series_key && chapter.lesson_index > 0) {
    const nextCurr = toggleLessonCompleted(chapter.series_key, chapter.lesson_index);
    const completed = isLessonCompleted(chapter.series_key, chapter.lesson_index, nextCurr);
    return { curriculumKeys: nextCurr, extraKeys: readRoadmapExtraKeys(), completed };
  }
  return toggleRoadmapNodeCompleted({
    node_id: chapter.chapter_id,
    kind: 'article',
    series_key: null,
    lesson_order: null,
  });
}

/**
 * 一键将整部专著（所有已发布章节）批量存入离线飞行阅读仓（支持受控并发与取消）。
 */
export async function cacheMonographToOfflineVault(
  monograph: Pick<MonographVolume, 'id' | 'title' | 'series_key' | 'chapters'>,
  options: {
    concurrency?: number;
    onProgress?: (progress: MonographOfflineCacheProgress) => void;
    signal?: AbortSignal;
    saver?: (input: SaveVaultItemInput) => Promise<OfflineVaultItemMeta>;
  } = {},
): Promise<{ saved: OfflineVaultItemMeta[]; failedIds: number[]; cancelled: boolean }> {
  const chapters = Array.isArray(monograph.chapters) ? monograph.chapters : [];
  const total = chapters.length;
  const concurrency = Math.max(1, Math.min(3, Math.floor(options.concurrency || 3)));
  const saver = options.saver || saveItemToVault;

  const saved: OfflineVaultItemMeta[] = [];
  const failedIds: number[] = [];
  let completed = 0;
  let failed = 0;
  let nextIndex = 0;
  let cancelled = false;

  const report = (currentTitle?: string) => {
    options.onProgress?.({
      monographId: monograph.id,
      total,
      completed,
      failed,
      currentTitle,
    });
  };

  report();

  const worker = async () => {
    while (nextIndex < chapters.length) {
      if (options.signal?.aborted) {
        cancelled = true;
        return;
      }
      const ch = chapters[nextIndex];
      nextIndex += 1;
      if (!ch || !ch.entity_id) continue;

      report(ch.title);
      try {
        const meta = await saver({
          kind: ch.kind,
          id: ch.entity_id,
          title: ch.title,
          slug: ch.slug || undefined,
          summary: ch.summary,
          category: ch.category,
          seriesKey: ch.series_key ?? monograph.series_key ?? null,
          seriesTitle: monograph.title,
          lessonOrder: ch.lesson_index,
          publishedAt: ch.published_at ?? null,
          tags: ch.tags,
        });
        saved.push(meta);
        completed += 1;
      } catch {
        failedIds.push(ch.entity_id);
        failed += 1;
      }
      report(ch.title);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => worker());
  await Promise.all(workers);

  return { saved, failedIds, cancelled };
}

/**
 * 生成安全的《全书精华学习讲义 (.md)》下载文件名（适配 Obsidian / Notion / Windows / macOS）。
 */
export function buildMonographGuideFilename(
  monograph: Pick<MonographVolume, 'volume_code' | 'title'>,
): string {
  const code = String(monograph.volume_code || 'MONOGRAPH')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase();
  const safeTitle = String(monograph.title || '技术专著')
    .replace(/[\\/:*?"<>|\r\n]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${code || 'DEVLOG'}-${safeTitle || 'study-guide'}-全书精读讲义.md`;
}

function escapeYamlString(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function resolveChapterPermalink(url: string, siteOrigin: string): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  if (/^https?:\/\//i.test(url)) return url;
  const pathPart = url.startsWith('/') ? url : `/${url}`;
  return `${cleanOrigin}${pathPart}`;
}

export interface BuildSyllabusMarkdownOptions {
  siteOrigin?: string;
  curriculumKeys?: ReadonlySet<string>;
  extraKeys?: ReadonlySet<string>;
  checkedQuestionIds?: ReadonlySet<string>;
  exportedAt?: string;
}

/**
 * 将后端 Executive Syllabus 载荷渲染为可直接导入 Obsidian / Notion 或打印装订的《全书精华学习讲义 (.md)》。
 */
export function buildMonographSyllabusMarkdown(
  syllabus: MonographSyllabusResponse,
  options: BuildSyllabusMarkdownOptions = {},
): string {
  const { monograph, syllabus_stats: stats, chapters } = syllabus;
  const origin =
    options.siteOrigin ||
    (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://blog.qianxi7988.me');
  const cleanOrigin = origin.replace(/\/+$/, '');
  const exportedAt = (options.exportedAt || new Date().toISOString()).slice(0, 19).replace('T', ' ');
  const currSet = options.curriculumKeys ?? new Set<string>();
  const extraSet = options.extraKeys ?? new Set<string>();
  const checkedQs = options.checkedQuestionIds ?? new Set<string>();

  let completedCount = 0;
  for (const ch of chapters) {
    if (isChapterCompleted(ch, currSet, extraSet)) {
      completedCount += 1;
    }
  }
  const progressPct = chapters.length > 0 ? Math.round((completedCount / chapters.length) * 100) : 0;
  const bookUrl = `${cleanOrigin}/collections?book=${encodeURIComponent(monograph.id)}`;

  const lines: string[] = [];

  // 1. YAML Frontmatter（完美兼容 Obsidian Properties / Notion 元数据解析）
  lines.push('---');
  lines.push(`title: "${escapeYamlString(`《${monograph.title}》全书精华学习讲义`)}"`);
  lines.push(`monograph_id: "${escapeYamlString(monograph.id)}"`);
  lines.push(`volume: "${escapeYamlString(monograph.volume_code)}"`);
  lines.push(`edition: "${escapeYamlString(monograph.edition_code)}"`);
  lines.push(`discipline: "${escapeYamlString(monograph.discipline)}"`);
  lines.push(`difficulty: "${escapeYamlString(monograph.difficulty)}"`);
  lines.push(`chapters: ${stats.chapter_count}`);
  lines.push(`words: ${stats.total_words}`);
  lines.push(`estimated_hours: ${stats.total_estimated_hours}`);
  lines.push(
    `tags: [${(stats.top_tags.length > 0 ? stats.top_tags : [monograph.discipline])
      .map((t) => `"${escapeYamlString(t)}"`)
      .join(', ')}]`,
  );
  lines.push(`source_url: "${bookUrl}"`);
  lines.push(`exported_at: "${escapeYamlString(exportedAt)}"`);
  lines.push('---');
  lines.push('');

  // 2. 学术封面抬头与全书总览表
  lines.push(`# 《${monograph.title}》全书精华学习讲义`);
  lines.push('');
  lines.push(`> **${monograph.volume_code} · ${monograph.edition_code}**`);
  if (monograph.english_title) {
    lines.push(`> *${monograph.english_title}*`);
  }
  lines.push(`> ${monograph.subtitle}`);
  lines.push('');
  if (monograph.description) {
    lines.push(monograph.description);
    lines.push('');
  }

  lines.push('| 指标 | 详情 |');
  lines.push('| --- | --- |');
  lines.push(`| 学科领域 | ${monograph.discipline}（${monograph.difficulty}） |`);
  lines.push(
    `| 章节体量 | ${stats.chapter_count} 章${monograph.kind === 'curriculum' && stats.planned_chapters > stats.chapter_count ? `（规划 ${stats.planned_chapters} 讲）` : ''} · ${stats.total_words_label} · 约 ${stats.total_estimated_hours} 小时 |`,
  );
  lines.push(`| 精华密度 | ${stats.total_insights} 条 30s 核心洞见 · ${stats.total_feynman_questions} 道费曼自测思考题 |`);
  lines.push(`| 当前进度 | 已读 ${completedCount} / ${chapters.length} 章（${progressPct}%） |`);
  if (stats.top_tags.length > 0) {
    lines.push(`| 核心关键词 | ${stats.top_tags.map((t) => `\`${t}\``).join(' ')} |`);
  }
  lines.push(`| 在线书架直达 | [DevLog Press · ${monograph.volume_code}](${bookUrl}) |`);
  lines.push('');

  // 3. 全书章节知识递进目录树
  lines.push('## 📑 全书章节知识递进目录树');
  lines.push('');
  if (chapters.length === 0) {
    lines.push('> 本册专著尚无已发布章节，内容持续排产中。');
    lines.push('');
  } else {
    for (const ch of chapters) {
      const done = isChapterCompleted(ch, currSet, extraSet);
      const code =
        monograph.kind === 'curriculum'
          ? `第 ${String(ch.lesson_index).padStart(2, '0')} 讲`
          : `CH. ${String(ch.chapter_number).padStart(2, '0')}`;
      const permalink = resolveChapterPermalink(ch.url, cleanOrigin);
      lines.push(
        `- [${done ? 'x' : ' '}] **${code}** ${ch.title} — ${ch.word_count_label} · 约 ${ch.read_time_minutes} 分钟 · [阅读完整原文](${permalink})`,
      );
    }
    lines.push('');
  }

  // 4. 分章 30s 精华导读与费曼思考题
  if (chapters.length > 0) {
    lines.push('---');
    lines.push('');
    lines.push('## 💡 分章 30s 核心结论与费曼思考题');
    lines.push('');

    for (const ch of chapters) {
      const code =
        monograph.kind === 'curriculum'
          ? `第 ${String(ch.lesson_index).padStart(2, '0')} 讲`
          : `CH. ${String(ch.chapter_number).padStart(2, '0')}`;
      const permalink = resolveChapterPermalink(ch.url, cleanOrigin);
      const sourceLabel =
        ch.intro_source === 'ai_intro'
          ? '站长采纳导读'
          : ch.intro_source === 'key_points'
            ? '专栏核心要点'
            : '章节提要';

      lines.push(`### ${code} · ${ch.title}`);
      lines.push('');
      const metaParts = [
        `体量：${ch.word_count_label}（约 ${ch.read_time_minutes} 分钟）`,
        `来源：${sourceLabel}`,
      ];
      if (ch.review_score) {
        metaParts.push(`审稿分：${ch.review_score}`);
      }
      if (ch.tags.length > 0) {
        metaParts.push(`标签：${ch.tags.map((t) => `\`${t}\``).join(' ')}`);
      }
      metaParts.push(`[原文永久链接](${permalink})`);
      lines.push(`> ${metaParts.join(' · ')}`);
      lines.push('');

      if (ch.learning_goal) {
        lines.push(`- **🎯 学习目标**：${ch.learning_goal}`);
        lines.push('');
      }

      lines.push('#### 30s 核心结论');
      lines.push('');
      lines.push(ch.executive_summary);
      lines.push('');
      const extraInsights =
        ch.key_insights.length > 1 ||
        (ch.key_insights.length === 1 && ch.key_insights[0] !== ch.executive_summary)
          ? ch.key_insights
          : [];
      if (extraInsights.length > 0) {
        for (const pt of extraInsights) {
          lines.push(`- ${pt}`);
        }
        lines.push('');
      }

      if (ch.feynman_questions.length > 0) {
        lines.push('#### 🧠 费曼自测思考题');
        lines.push('');
        ch.feynman_questions.forEach((q, qIdx) => {
          const qKey = `${ch.chapter_id}::q${qIdx}`;
          const checked = checkedQs.has(qKey);
          lines.push(`- [${checked ? 'x' : ' '}] ${q}`);
        });
        lines.push('');
      }
    }

    // 5. 全书费曼终极自检清单（便于打印装订或 Notion/Obsidian 复盘）
    lines.push('---');
    lines.push('');
    lines.push('## ✅ 全书费曼终极自检清单');
    lines.push('');
    lines.push('> 合上原文与公式推导，逐题用自己的话讲通机制、边界条件与反例；全部勾选即完成全册内化。');
    lines.push('');
    let qCounter = 0;
    for (const ch of chapters) {
      const code =
        monograph.kind === 'curriculum'
          ? `L${String(ch.lesson_index).padStart(2, '0')}`
          : `CH${String(ch.chapter_number).padStart(2, '0')}`;
      ch.feynman_questions.forEach((q, qIdx) => {
        qCounter += 1;
        const qKey = `${ch.chapter_id}::q${qIdx}`;
        const checked = checkedQs.has(qKey);
        lines.push(`- [${checked ? 'x' : ' '}] **${code}-Q${qCounter}**：${q}`);
      });
    }
    lines.push('');
  }

  lines.push('---');
  lines.push(`*Exported from [DevLog Press 数字技术专著书架](${bookUrl}) · ${exportedAt}*`);
  lines.push('');

  return lines.join('\n');
}

export function triggerMarkdownFileDownload(filename: string, content: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

// ============================================================================
// Wave 15: 单文件自包含离线学术电子书 (.html) 编译器（严格 HTML 实体转义 + @media print）
// ============================================================================

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

const HTML_ESCAPE_RE = /[&<>"'`]/g;

/**
 * 严格单趟 HTML 实体转义：杜绝标题、摘要、标签、思考题中的任何 HTML/XSS 注入。
 */
export function escapeHtml(raw: unknown): string {
  return String(raw ?? '').replace(HTML_ESCAPE_RE, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * 安全链接协议白名单消毒：仅放行 http://、https:// 或站内相对路径 /...，拦截 javascript:/data:/vbscript:。
 */
export function sanitizeEbookHref(url: string, siteOrigin: string): string {
  const raw = String(url ?? '').trim();
  if (!raw) return '#';
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    const cleanOrigin = siteOrigin.replace(/\/+$/, '');
    return `${cleanOrigin}${raw}`;
  }
  return '#';
}

/**
 * 生成安全的《离线学术电子书 (.html)》下载文件名。
 */
export function buildMonographEbookFilename(
  monograph: Pick<MonographVolume, 'volume_code' | 'title'>,
): string {
  const code = String(monograph.volume_code || 'MONOGRAPH')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase();
  const safeTitle = String(monograph.title || '技术专著')
    .replace(/[\\/:*?"<>|\r\n]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${code || 'DEVLOG'}-${safeTitle || 'monograph'}-离线学术电子书.html`;
}

export type CompileEbookOptions = BuildSyllabusMarkdownOptions;

/**
 * 编译单文件自包含、零外部脚本、支持 @media print PDF 打印排版的离线学术电子书 (.html)。
 * 安全铁律：所有动态文本 100% 经过 escapeHtml，所有外链 100% 经过 sanitizeEbookHref + escapeHtml，
 * 且输出文档包含 0 个 <script> 标签与 0 个内联事件处理器。
 */
export function compileMonographOfflineEbookHtml(
  syllabus: MonographSyllabusResponse,
  options: CompileEbookOptions = {},
): string {
  const { monograph, syllabus_stats: stats, chapters } = syllabus;
  const origin =
    options.siteOrigin ||
    (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://blog.qianxi7988.me');
  const cleanOrigin = origin.replace(/\/+$/, '');
  const exportedAt = (options.exportedAt || new Date().toISOString()).slice(0, 19).replace('T', ' ');
  const currSet = options.curriculumKeys ?? new Set<string>();
  const extraSet = options.extraKeys ?? new Set<string>();
  const checkedQs = options.checkedQuestionIds ?? new Set<string>();

  const palette = ACCENT_PALETTES[monograph.accent] || ACCENT_PALETTES.violet;

  let completedCount = 0;
  for (const ch of chapters) {
    if (isChapterCompleted(ch, currSet, extraSet)) {
      completedCount += 1;
    }
  }
  const progressPct = chapters.length > 0 ? Math.min(100, Math.round((completedCount / chapters.length) * 100)) : 0;
  const bookHref = sanitizeEbookHref(`/collections?book=${encodeURIComponent(monograph.id)}`, cleanOrigin);

  const safeTitle = escapeHtml(monograph.title);
  const safeEnglishTitle = escapeHtml(monograph.english_title);
  const safeSubtitle = escapeHtml(monograph.subtitle);
  const safeDescription = escapeHtml(monograph.description);
  const safeVolumeCode = escapeHtml(monograph.volume_code);
  const safeEditionCode = escapeHtml(monograph.edition_code);
  const safeDiscipline = escapeHtml(monograph.discipline);
  const safeDifficulty = escapeHtml(monograph.difficulty);
  const safeWordsLabel = escapeHtml(stats.total_words_label);
  const safeExportedAt = escapeHtml(exportedAt);
  const safeBookHref = escapeHtml(bookHref);

  const topTagsHtml =
    stats.top_tags.length > 0
      ? `<div class="tag-row">${stats.top_tags
          .map((t) => `<span class="chip">#${escapeHtml(t)}</span>`)
          .join('')}</div>`
      : '';

  const tocItemsHtml =
    chapters.length === 0
      ? `<p class="empty-note">本册专著尚无已发布章节，内容持续排产中。</p>`
      : `<ol class="toc-list">${chapters
          .map((ch, idx) => {
            const done = isChapterCompleted(ch, currSet, extraSet);
            const anchorId = `chapter-${idx + 1}`;
            const code =
              monograph.kind === 'curriculum'
                ? `第 ${String(ch.lesson_index).padStart(2, '0')} 讲`
                : `CH. ${String(ch.chapter_number).padStart(2, '0')}`;
            const scoreBadge =
              typeof ch.review_score === 'number' && Number.isFinite(ch.review_score)
                ? ` · 审稿 ${escapeHtml(ch.review_score)} 分`
                : '';
            return `<li class="toc-item ${done ? 'is-done' : ''}">
  <a class="toc-link" href="#${anchorId}">
    <span class="toc-status" aria-label="${done ? '已研读' : '未研读'}">${done ? '✓' : '○'}</span>
    <span class="toc-code">${escapeHtml(code)}</span>
    <span class="toc-title">${escapeHtml(ch.title)}</span>
    <span class="toc-meta">${escapeHtml(ch.word_count_label)} · 约 ${escapeHtml(ch.read_time_minutes)} 分钟${scoreBadge}</span>
  </a>
</li>`;
          })
          .join('\n')}</ol>`;

  const chaptersHtml =
    chapters.length === 0
      ? ''
      : chapters
          .map((ch, idx) => {
            const done = isChapterCompleted(ch, currSet, extraSet);
            const anchorId = `chapter-${idx + 1}`;
            const code =
              monograph.kind === 'curriculum'
                ? `第 ${String(ch.lesson_index).padStart(2, '0')} 讲`
                : `CH. ${String(ch.chapter_number).padStart(2, '0')}`;
            const sourceLabel =
              ch.intro_source === 'ai_intro'
                ? '站长采纳导读'
                : ch.intro_source === 'key_points'
                  ? '专栏核心要点'
                  : '章节提要';
            const permalink = escapeHtml(sanitizeEbookHref(ch.url, cleanOrigin));
            const tagsHtml =
              ch.tags.length > 0
                ? `<div class="chapter-tags">${ch.tags
                    .map((t) => `<span class="chip">#${escapeHtml(t)}</span>`)
                    .join('')}</div>`
                : '';
            const goalHtml = ch.learning_goal
              ? `<div class="goal-box"><strong>学习目标：</strong>${escapeHtml(ch.learning_goal)}</div>`
              : '';
            const extraInsights =
              ch.key_insights.length > 1 ||
              (ch.key_insights.length === 1 && ch.key_insights[0] !== ch.executive_summary)
                ? ch.key_insights
                : [];
            const insightsListHtml =
              extraInsights.length > 0
                ? `<ul class="insight-list">${extraInsights
                    .map((pt) => `<li>${escapeHtml(pt)}</li>`)
                    .join('')}</ul>`
                : '';
            const feynmanHtml =
              ch.feynman_questions.length > 0
                ? `<div class="feynman-box">
  <div class="box-title">费曼自测思考题（合上原文能否讲清？）</div>
  <ol class="feynman-list">${ch.feynman_questions
    .map((q, qIdx) => {
      const qKey = `${ch.chapter_id}::q${qIdx}`;
      const checked = checkedQs.has(qKey);
      return `<li class="${checked ? 'q-checked' : ''}"><span class="q-mark">${checked ? '[✓]' : '[ ]'}</span> ${escapeHtml(q)}</li>`;
    })
    .join('')}</ol>
</div>`
                : '';

            return `<article class="chapter-card" id="${anchorId}">
  <header class="chapter-header">
    <div class="chapter-meta-row">
      <span class="chapter-badge">${escapeHtml(code)}</span>
      <span class="meta-pill">${escapeHtml(sourceLabel)}</span>
      <span class="meta-pill">${escapeHtml(ch.word_count_label)} · 约 ${escapeHtml(ch.read_time_minutes)} 分钟</span>
      ${typeof ch.review_score === 'number' && Number.isFinite(ch.review_score) ? `<span class="meta-pill meta-score">审稿 ${escapeHtml(ch.review_score)} 分</span>` : ''}
      <span class="meta-pill ${done ? 'meta-done' : ''}">${done ? '✓ 已研读' : '○ 待研读'}</span>
    </div>
    <h2 class="chapter-title">${escapeHtml(ch.title)}</h2>
    ${tagsHtml}
  </header>
  ${goalHtml}
  <section class="summary-box">
    <div class="box-title">30s 核心导读与结论</div>
    <p class="exec-summary">${escapeHtml(ch.executive_summary)}</p>
    ${insightsListHtml}
  </section>
  ${feynmanHtml}
  <footer class="chapter-footer">
    <a class="permalink" href="${permalink}" target="_blank" rel="noopener noreferrer">在线阅读完整原文：${permalink}</a>
  </footer>
</article>`;
          })
          .join('\n');

  let appendixCounter = 0;
  const appendixItems: string[] = [];
  for (const ch of chapters) {
    const code =
      monograph.kind === 'curriculum'
        ? `L${String(ch.lesson_index).padStart(2, '0')}`
        : `CH${String(ch.chapter_number).padStart(2, '0')}`;
    ch.feynman_questions.forEach((q, qIdx) => {
      appendixCounter += 1;
      const qKey = `${ch.chapter_id}::q${qIdx}`;
      const checked = checkedQs.has(qKey);
      appendixItems.push(
        `<li class="${checked ? 'q-checked' : ''}"><span class="q-mark">${checked ? '[✓]' : '[ ]'}</span> <strong>${escapeHtml(code)}-Q${appendixCounter}</strong>：${escapeHtml(q)}</li>`,
      );
    });
  }

  const appendixHtml =
    appendixItems.length > 0
      ? `<section class="appendix-section" id="feynman-appendix">
  <h2 class="section-heading">附录 · 全书费曼终极自检清单（共 ${appendixItems.length} 题）</h2>
  <p class="appendix-intro">合上原文与推导，逐题用自己的话讲通机制、成立前提与工程失效边界；全部勾通即完成本册专著内化。</p>
  <ol class="appendix-list">${appendixItems.join('\n')}</ol>
</section>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="generator" content="DevLog Press Offline Academic Ebook Compiler" />
  <title>《${safeTitle}》· 离线学术电子书 | DevLog Press</title>
  <style>
    :root {
      --accent: ${palette.band};
      --accent-deep: ${palette.deep};
      --accent-soft: ${palette.soft};
      --paper: #fcfbf9;
      --surface: #ffffff;
      --ink: #111827;
      --ink-muted: #4b5563;
      --border: #e5e7eb;
      --code-bg: #f3f4f6;
      --goal-bg: #f0f9ff;
      --goal-border: #bae6fd;
      --summary-bg: #fffbeb;
      --summary-border: #fde68a;
      --feynman-bg: #f5f3ff;
      --feynman-border: #ddd6fe;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --paper: #0b1120;
        --surface: #111827;
        --ink: #f3f4f6;
        --ink-muted: #9ca3af;
        --border: #1f2937;
        --code-bg: #1e293b;
        --goal-bg: #082f49;
        --goal-border: #0369a1;
        --summary-bg: #271b08;
        --summary-border: #78350f;
        --feynman-bg: #1e1538;
        --feynman-border: #4c1d95;
      }
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      padding: 0;
      background: var(--paper);
      color: var(--ink);
      font-family: "Noto Serif SC", "Source Han Serif SC", Georgia, "PingFang SC", "Microsoft YaHei", serif;
      line-height: 1.75;
      -webkit-font-smoothing: antialiased;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 24px;
      background: rgba(15, 23, 42, 0.94);
      color: #f8fafc;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      font-size: 13px;
      border-bottom: 2px solid var(--accent);
    }
    .topbar-links { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; }
    .topbar a { color: #e2e8f0; text-decoration: none; font-weight: 600; }
    .topbar a:hover { color: #ffffff; text-decoration: underline; }
    .print-hint {
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.12);
      font-size: 12px;
      color: #e2e8f0;
    }
    .book-shell {
      max-width: 860px;
      margin: 0 auto;
      padding: 32px 24px 72px;
    }
    .cover-page {
      position: relative;
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 12px solid var(--accent);
      border-radius: 16px;
      padding: 40px 36px;
      margin-bottom: 36px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
    }
    .cover-kicker {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--accent);
      font-weight: 700;
      margin-bottom: 12px;
    }
    .cover-title {
      margin: 0 0 8px;
      font-size: 32px;
      line-height: 1.25;
      letter-spacing: -0.02em;
    }
    .cover-en {
      margin: 0 0 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      color: var(--ink-muted);
    }
    .cover-subtitle {
      margin: 0 0 16px;
      font-size: 16px;
      font-weight: 600;
      color: var(--ink);
    }
    .cover-desc {
      margin: 0 0 24px;
      font-size: 14px;
      color: var(--ink-muted);
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 20px;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    .stat-cell {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      background: var(--paper);
    }
    .stat-label { font-size: 11px; color: var(--ink-muted); text-transform: uppercase; letter-spacing: 0.06em; }
    .stat-val { font-size: 16px; font-weight: 700; margin-top: 2px; font-family: ui-monospace, SFMono-Regular, monospace; }
    .progress-track {
      width: 100%;
      height: 8px;
      border-radius: 999px;
      background: var(--border);
      overflow: hidden;
      margin: 8px 0 16px;
    }
    .progress-fill {
      height: 100%;
      background: var(--accent);
      width: ${progressPct}%;
    }
    .tag-row, .chapter-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .chip {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--code-bg);
      border: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: var(--ink-muted);
    }
    .section-heading {
      font-size: 20px;
      margin: 0 0 16px;
      padding-bottom: 8px;
      border-bottom: 2px solid var(--accent);
      letter-spacing: -0.01em;
    }
    .toc-section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 28px 30px;
      margin-bottom: 36px;
    }
    .toc-list { list-style: none; margin: 0; padding: 0; }
    .toc-item { border-bottom: 1px dashed var(--border); }
    .toc-item:last-child { border-bottom: none; }
    .toc-link {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 8px;
      padding: 10px 4px;
      color: var(--ink);
      text-decoration: none;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    .toc-link:hover .toc-title { color: var(--accent); text-decoration: underline; }
    .toc-status { font-family: ui-monospace, monospace; font-weight: 700; color: var(--accent); }
    .toc-code { font-family: ui-monospace, monospace; font-size: 12px; font-weight: 700; color: var(--ink-muted); min-width: 64px; }
    .toc-title { flex: 1; font-size: 14px; font-weight: 600; }
    .toc-meta { font-family: ui-monospace, monospace; font-size: 11px; color: var(--ink-muted); }
    .chapter-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 28px 30px;
      margin-bottom: 24px;
    }
    .chapter-meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 11px;
      margin-bottom: 8px;
    }
    .chapter-badge {
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--accent);
      color: #ffffff;
      font-weight: 700;
    }
    .meta-pill {
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--code-bg);
      color: var(--ink-muted);
    }
    .meta-score { color: #b45309; font-weight: 600; }
    .meta-done { color: #059669; font-weight: 600; }
    .chapter-title { margin: 4px 0 8px; font-size: 21px; line-height: 1.35; }
    .goal-box, .summary-box, .feynman-box {
      border-radius: 10px;
      padding: 14px 16px;
      margin-top: 14px;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      font-size: 14px;
    }
    .goal-box { background: var(--goal-bg); border: 1px solid var(--goal-border); }
    .summary-box { background: var(--summary-bg); border: 1px solid var(--summary-border); }
    .feynman-box { background: var(--feynman-bg); border: 1px solid var(--feynman-border); }
    .box-title {
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 12px;
      font-weight: 700;
      margin-bottom: 8px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .exec-summary { margin: 0 0 8px; }
    .insight-list, .feynman-list, .appendix-list { margin: 6px 0 0; padding-left: 20px; }
    .insight-list li, .feynman-list li, .appendix-list li { margin-bottom: 6px; }
    .q-mark { font-family: ui-monospace, monospace; font-weight: 700; margin-right: 4px; }
    .q-checked { opacity: 0.72; }
    .chapter-footer {
      margin-top: 16px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 12px;
      word-break: break-all;
    }
    .permalink { color: var(--accent); text-decoration: none; }
    .permalink:hover { text-decoration: underline; }
    .appendix-section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 28px 30px;
      margin-top: 32px;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      font-size: 14px;
    }
    .appendix-intro { color: var(--ink-muted); margin-top: 0; }
    .colophon {
      margin-top: 40px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      text-align: center;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 12px;
      color: var(--ink-muted);
    }
    .colophon a { color: var(--accent); }
    @media (max-width: 640px) {
      .cover-page, .toc-section, .chapter-card, .appendix-section { padding: 20px 18px; }
      .cover-title { font-size: 24px; }
      .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media print {
      @page { size: A4; margin: 18mm 16mm; }
      :root {
        --paper: #ffffff;
        --surface: #ffffff;
        --ink: #0f172a;
        --ink-muted: #475569;
        --border: #cbd5e1;
        --code-bg: #f8fafc;
        --goal-bg: #f0f9ff;
        --summary-bg: #fffbeb;
        --feynman-bg: #f5f3ff;
      }
      body {
        background: #ffffff !important;
        color: #0f172a !important;
        font-size: 10.5pt;
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
      .no-print { display: none !important; }
      .book-shell { max-width: 100%; padding: 0; }
      .cover-page {
        box-shadow: none;
        page-break-after: always;
        break-after: page;
      }
      .toc-section {
        page-break-after: always;
        break-after: page;
      }
      .chapter-card, .goal-box, .summary-box, .feynman-box {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      a { color: #0f172a; text-decoration: none; }
    }
  </style>
</head>
<body>
  <nav class="topbar no-print" aria-label="电子书阅读导航">
    <div class="topbar-links">
      <strong>DevLog Press · ${safeVolumeCode}</strong>
      <a href="#cover">封面</a>
      <a href="#toc">全书目录 (${stats.chapter_count})</a>
      ${appendixItems.length > 0 ? '<a href="#feynman-appendix">费曼自检清单</a>' : ''}
      <a href="${safeBookHref}" target="_blank" rel="noopener noreferrer">在线书架 ↗</a>
    </div>
    <span class="print-hint">提示：按 Ctrl / Cmd + P 可直接导出 A4 印刷级 PDF</span>
  </nav>

  <main class="book-shell">
    <section class="cover-page" id="cover">
      <div class="cover-kicker">${safeVolumeCode} · ${safeEditionCode} · ${safeDiscipline}</div>
      <h1 class="cover-title">《${safeTitle}》</h1>
      ${safeEnglishTitle ? `<p class="cover-en">${safeEnglishTitle}</p>` : ''}
      <p class="cover-subtitle">${safeSubtitle}</p>
      ${safeDescription ? `<p class="cover-desc">${safeDescription}</p>` : ''}

      <div class="stats-grid">
        <div class="stat-cell">
          <div class="stat-label">章节体量</div>
          <div class="stat-val">${stats.chapter_count} 章</div>
        </div>
        <div class="stat-cell">
          <div class="stat-label">收录总字数</div>
          <div class="stat-val">${safeWordsLabel}</div>
        </div>
        <div class="stat-cell">
          <div class="stat-label">预计学时</div>
          <div class="stat-val">${escapeHtml(stats.total_estimated_hours)} h</div>
        </div>
        <div class="stat-cell">
          <div class="stat-label">研读进度</div>
          <div class="stat-val">${completedCount}/${chapters.length} (${progressPct}%)</div>
        </div>
      </div>

      <div class="progress-track" aria-label="当前研读进度 ${progressPct}%">
        <div class="progress-fill"></div>
      </div>
      <div class="chapter-meta-row">
        <span class="meta-pill">难度：${safeDifficulty}</span>
        <span class="meta-pill">${stats.total_insights} 条 30s 核心洞见</span>
        <span class="meta-pill">${stats.total_feynman_questions} 道费曼自测思考题</span>
      </div>
      ${topTagsHtml}
    </section>

    <section class="toc-section" id="toc">
      <h2 class="section-heading">全书章节知识递进目录</h2>
      ${tocItemsHtml}
    </section>

    <section class="chapters-section" id="chapters">
      ${chaptersHtml}
    </section>

    ${appendixHtml}

    <footer class="colophon">
      Compiled offline by DevLog Press · <a href="${safeBookHref}" target="_blank" rel="noopener noreferrer">${safeBookHref}</a> · ${safeExportedAt}
    </footer>
  </main>
</body>
</html>
`;
}

export function triggerHtmlFileDownload(filename: string, htmlContent: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }
  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

// ============================================================================
// MIT Press / O'Reilly 学术色板与原生 SVG 几何封面立牌
// ============================================================================

interface AccentPalette {
  band: string;
  deep: string;
  soft: string;
  ink: string;
  badgeCls: string;
  barCls: string;
  ringCls: string;
  textCls: string;
}

const ACCENT_PALETTES: Record<MonographAccent, AccentPalette> = {
  violet: {
    band: '#7c3aed',
    deep: '#2e1065',
    soft: '#c4b5fd',
    ink: '#f5f3ff',
    badgeCls:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
    barCls: 'bg-violet-600 dark:bg-violet-400',
    ringCls: 'ring-violet-500/35 border-violet-400 dark:border-violet-500',
    textCls: 'text-violet-700 dark:text-violet-300',
  },
  sky: {
    band: '#0284c7',
    deep: '#082f49',
    soft: '#7dd3fc',
    ink: '#f0f9ff',
    badgeCls:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
    barCls: 'bg-sky-600 dark:bg-sky-400',
    ringCls: 'ring-sky-500/35 border-sky-400 dark:border-sky-500',
    textCls: 'text-sky-700 dark:text-sky-300',
  },
  amber: {
    band: '#d97706',
    deep: '#451a03',
    soft: '#fcd34d',
    ink: '#fffbeb',
    badgeCls:
      'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
    barCls: 'bg-amber-500 dark:bg-amber-400',
    ringCls: 'ring-amber-500/35 border-amber-400 dark:border-amber-500',
    textCls: 'text-amber-700 dark:text-amber-300',
  },
  emerald: {
    band: '#059669',
    deep: '#022c22',
    soft: '#6ee7b7',
    ink: '#ecfdf5',
    badgeCls:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
    barCls: 'bg-emerald-600 dark:bg-emerald-400',
    ringCls: 'ring-emerald-500/35 border-emerald-400 dark:border-emerald-500',
    textCls: 'text-emerald-700 dark:text-emerald-300',
  },
  rose: {
    band: '#e11d48',
    deep: '#4c0519',
    soft: '#fda4af',
    ink: '#fff1f2',
    badgeCls:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
    barCls: 'bg-rose-600 dark:bg-rose-400',
    ringCls: 'ring-rose-500/35 border-rose-400 dark:border-rose-500',
    textCls: 'text-rose-700 dark:text-rose-300',
  },
  indigo: {
    band: '#4f46e5',
    deep: '#1e1b4b',
    soft: '#a5b4fc',
    ink: '#eef2ff',
    badgeCls:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60',
    barCls: 'bg-indigo-600 dark:bg-indigo-400',
    ringCls: 'ring-indigo-500/35 border-indigo-400 dark:border-indigo-500',
    textCls: 'text-indigo-700 dark:text-indigo-300',
  },
  cyan: {
    band: '#0891b2',
    deep: '#083344',
    soft: '#67e8f9',
    ink: '#ecfeff',
    badgeCls:
      'bg-cyan-50 text-cyan-700 border-cyan-200/80 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800/60',
    barCls: 'bg-cyan-600 dark:bg-cyan-400',
    ringCls: 'ring-cyan-500/35 border-cyan-400 dark:border-cyan-500',
    textCls: 'text-cyan-700 dark:text-cyan-300',
  },
  purple: {
    band: '#9333ea',
    deep: '#3b0764',
    soft: '#d8b4fe',
    ink: '#faf5ff',
    badgeCls:
      'bg-purple-50 text-purple-700 border-purple-200/80 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/60',
    barCls: 'bg-purple-600 dark:bg-purple-400',
    ringCls: 'ring-purple-500/35 border-purple-400 dark:border-purple-500',
    textCls: 'text-purple-700 dark:text-purple-300',
  },
  teal: {
    band: '#0d9488',
    deep: '#042f2e',
    soft: '#5eead4',
    ink: '#f0fdfa',
    badgeCls:
      'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800/60',
    barCls: 'bg-teal-600 dark:bg-teal-400',
    ringCls: 'ring-teal-500/35 border-teal-400 dark:border-teal-500',
    textCls: 'text-teal-700 dark:text-teal-300',
  },
};

function renderGeometricArtwork(motif: CoverMotif, palette: AccentPalette) {
  switch (motif) {
    case 'lattice':
      return (
        <g opacity="0.92">
          <path
            d="M44 108 L112 72 L180 108 L112 144 Z"
            fill="none"
            stroke={palette.soft}
            strokeWidth="1.5"
          />
          <path
            d="M44 134 L112 98 L180 134 L112 170 Z"
            fill={palette.band}
            fillOpacity="0.22"
            stroke={palette.soft}
            strokeWidth="1.2"
          />
          <line x1="112" y1="72" x2="112" y2="170" stroke={palette.soft} strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="112" cy="72" r="4" fill={palette.ink} />
          <circle cx="180" cy="108" r="3.5" fill={palette.soft} />
          <circle cx="44" cy="108" r="3.5" fill={palette.soft} />
          <circle cx="112" cy="144" r="4.5" fill={palette.band} stroke={palette.ink} strokeWidth="1.5" />
        </g>
      );
    case 'layers':
      return (
        <g opacity="0.92">
          <rect x="44" y="76" width="132" height="18" rx="3" fill={palette.band} fillOpacity="0.32" stroke={palette.soft} strokeWidth="1.2" />
          <rect x="56" y="102" width="132" height="18" rx="3" fill={palette.band} fillOpacity="0.52" stroke={palette.soft} strokeWidth="1.2" />
          <rect x="68" y="128" width="132" height="18" rx="3" fill={palette.band} fillOpacity="0.78" stroke={palette.ink} strokeWidth="1.2" />
          <line x1="44" y1="158" x2="200" y2="158" stroke={palette.soft} strokeWidth="1" strokeDasharray="4 4" />
        </g>
      );
    case 'orbit':
      return (
        <g opacity="0.92">
          <ellipse cx="122" cy="122" rx="64" ry="26" transform="rotate(-24 122 122)" fill="none" stroke={palette.soft} strokeWidth="1.4" />
          <ellipse cx="122" cy="122" rx="64" ry="26" transform="rotate(24 122 122)" fill="none" stroke={palette.soft} strokeWidth="1.1" strokeDasharray="4 3" />
          <circle cx="122" cy="122" r="14" fill={palette.band} fillOpacity="0.55" stroke={palette.ink} strokeWidth="1.5" />
          <circle cx="176" cy="96" r="4.5" fill={palette.ink} />
          <circle cx="68" cy="148" r="3.5" fill={palette.soft} />
        </g>
      );
    case 'prism':
      return (
        <g opacity="0.92">
          <polygon points="122,68 182,162 62,162" fill={palette.band} fillOpacity="0.28" stroke={palette.soft} strokeWidth="1.5" />
          <polygon points="122,92 162,154 82,154" fill={palette.band} fillOpacity="0.48" stroke={palette.ink} strokeWidth="1.2" />
          <line x1="36" y1="126" x2="96" y2="126" stroke={palette.ink} strokeWidth="1.5" />
          <line x1="148" y1="118" x2="206" y2="96" stroke={palette.soft} strokeWidth="1.3" />
          <line x1="154" y1="130" x2="206" y2="130" stroke={palette.ink} strokeWidth="1.3" />
          <line x1="158" y1="142" x2="206" y2="162" stroke={palette.soft} strokeWidth="1.3" />
        </g>
      );
    case 'rings':
      return (
        <g opacity="0.92">
          <circle cx="122" cy="122" r="50" fill="none" stroke={palette.soft} strokeWidth="1.2" strokeDasharray="5 4" />
          <circle cx="122" cy="122" r="34" fill={palette.band} fillOpacity="0.25" stroke={palette.soft} strokeWidth="1.5" />
          <circle cx="122" cy="122" r="16" fill={palette.band} fillOpacity="0.7" stroke={palette.ink} strokeWidth="1.4" />
          <line x1="72" y1="122" x2="172" y2="122" stroke={palette.soft} strokeWidth="0.9" />
          <line x1="122" y1="72" x2="122" y2="172" stroke={palette.soft} strokeWidth="0.9" />
        </g>
      );
    case 'graph':
      return (
        <g opacity="0.92">
          <line x1="64" y1="92" x2="122" y2="78" stroke={palette.soft} strokeWidth="1.3" />
          <line x1="122" y1="78" x2="180" y2="104" stroke={palette.soft} strokeWidth="1.3" />
          <line x1="64" y1="92" x2="94" y2="152" stroke={palette.soft} strokeWidth="1.3" />
          <line x1="94" y1="152" x2="180" y2="104" stroke={palette.ink} strokeWidth="1.4" />
          <line x1="122" y1="78" x2="148" y2="156" stroke={palette.soft} strokeWidth="1.1" strokeDasharray="3 3" />
          <circle cx="64" cy="92" r="6" fill={palette.band} stroke={palette.ink} strokeWidth="1.4" />
          <circle cx="122" cy="78" r="7" fill={palette.ink} />
          <circle cx="180" cy="104" r="6" fill={palette.band} stroke={palette.ink} strokeWidth="1.4" />
          <circle cx="94" cy="152" r="5" fill={palette.soft} />
          <circle cx="148" cy="156" r="5" fill={palette.soft} />
        </g>
      );
    case 'matrix':
      return (
        <g opacity="0.92">
          {[0, 1, 2, 3].map((row) =>
            [0, 1, 2, 3].map((col) => {
              const active = row === col || (row + col === 3);
              return (
                <rect
                  key={`${row}-${col}`}
                  x={66 + col * 29}
                  y={74 + row * 23}
                  width="22"
                  height="17"
                  rx="2.5"
                  fill={active ? palette.band : 'transparent'}
                  fillOpacity={active ? 0.72 : 0}
                  stroke={active ? palette.ink : palette.soft}
                  strokeOpacity={active ? 0.95 : 0.45}
                  strokeWidth="1.1"
                />
              );
            }),
          )}
        </g>
      );
    case 'wave':
    default:
      return (
        <g opacity="0.92">
          <path
            d="M42 132 Q 72 78, 102 122 T 162 114 T 204 92"
            fill="none"
            stroke={palette.ink}
            strokeWidth="2"
          />
          <path
            d="M42 150 Q 76 104, 110 138 T 174 128 T 204 114"
            fill="none"
            stroke={palette.soft}
            strokeWidth="1.3"
            strokeDasharray="4 3"
          />
          <circle cx="102" cy="122" r="4" fill={palette.band} stroke={palette.ink} strokeWidth="1.4" />
          <circle cx="162" cy="114" r="4" fill={palette.band} stroke={palette.ink} strokeWidth="1.4" />
          <circle cx="204" cy="92" r="4.5" fill={palette.ink} />
        </g>
      );
  }
}

interface MonographCoverSvgProps {
  monograph: MonographVolume;
  compact?: boolean;
}

const MonographCoverSvg: React.FC<MonographCoverSvgProps> = ({ monograph, compact = false }) => {
  const palette = ACCENT_PALETTES[monograph.accent] || ACCENT_PALETTES.violet;
  const gradId = `cover-bg-${monograph.id}`;

  return (
    <svg
      viewBox="0 0 240 280"
      role="img"
      aria-label={`${monograph.volume_code} ${monograph.title} 专著封面`}
      data-testid={`monograph-cover-svg-${monograph.id}`}
      className={
        compact
          ? 'w-20 h-24 rounded-lg shadow-md shrink-0 select-none'
          : 'w-full aspect-[6/7] rounded-xl shadow-md transition-transform duration-300 group-hover:-translate-y-0.5 select-none'
      }
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.deep} />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
      </defs>

      {/* 书页纸边立体厚度 */}
      <rect x="6" y="4" width="232" height="272" rx="10" fill="#e2e8f0" opacity="0.16" />
      {/* 封面底板 */}
      <rect x="0" y="0" width="234" height="276" rx="10" fill={`url(#${gradId})`} />
      {/* 左侧硬壳书脊压痕与学科色带 */}
      <rect x="0" y="0" width="16" height="276" rx="4" fill={palette.band} />
      <line x1="17" y1="0" x2="17" y2="276" stroke="#ffffff" strokeOpacity="0.24" strokeWidth="1" />
      <line x1="22" y1="0" x2="22" y2="276" stroke="#000000" strokeOpacity="0.35" strokeWidth="1" />

      {/* 顶部 MIT Press 学术出版眉线 */}
      <rect x="28" y="18" width="188" height="3" rx="1.5" fill={palette.band} />
      <text
        x="28"
        y="36"
        fill={palette.soft}
        fontSize="9.5"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        fontWeight="700"
        letterSpacing="1.2"
      >
        {monograph.volume_code} · {monograph.kind === 'original' ? 'ORIGINAL' : 'CURRICULUM'}
      </text>
      <text
        x="28"
        y="50"
        fill={palette.ink}
        fillOpacity="0.72"
        fontSize="8"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        letterSpacing="0.8"
      >
        {monograph.discipline.toUpperCase()}
      </text>

      {/* 细格纹坐标底衬 */}
      <g stroke={palette.soft} strokeOpacity="0.1" strokeWidth="0.8">
        <line x1="28" y1="68" x2="216" y2="68" />
        <line x1="28" y1="122" x2="216" y2="122" />
        <line x1="28" y1="176" x2="216" y2="176" />
        <line x1="75" y1="60" x2="75" y2="184" />
        <line x1="122" y1="60" x2="122" y2="184" />
        <line x1="169" y1="60" x2="169" y2="184" />
      </g>

      {/* 学科专属几何数学矢量图 */}
      {renderGeometricArtwork(monograph.cover_motif, palette)}

      {/* 底部学术铭牌区 */}
      <rect x="28" y="196" width="188" height="1" fill={palette.soft} fillOpacity="0.32" />
      <text
        x="28"
        y="217"
        fill="#ffffff"
        fontSize="13.5"
        fontWeight="700"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        {monograph.title.length > 13 ? `${monograph.title.slice(0, 13)}…` : monograph.title}
      </text>
      <text
        x="28"
        y="235"
        fill={palette.soft}
        fontSize="8.5"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
      >
        {monograph.total_words_label} · {monograph.chapter_count} 章 · {monograph.total_estimated_hours}h
      </text>
      <text
        x="28"
        y="258"
        fill="#94a3b8"
        fontSize="7.5"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        letterSpacing="1.1"
      >
        DEVLOG PRESS · EDITION 2026
      </text>
    </svg>
  );
};

interface MonographProgressRingProps {
  percent: number;
  bandColor: string;
  label: string;
}

const MonographProgressRing: React.FC<MonographProgressRingProps> = ({
  percent,
  bandColor,
  label,
}) => {
  const safePct = Math.max(0, Math.min(100, Math.round(percent || 0)));
  const radius = 15;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - safePct / 100);

  return (
    <div
      className="relative w-10 h-10 shrink-0 flex items-center justify-center"
      role="progressbar"
      aria-valuenow={safePct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <svg viewBox="0 0 38 38" className="w-10 h-10 -rotate-90" aria-hidden="true">
        <circle
          cx="19"
          cy="19"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="3.2"
          className="text-slate-200 dark:text-slate-800"
        />
        <circle
          cx="19"
          cy="19"
          r={radius}
          fill="none"
          stroke={bandColor}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-300"
        />
      </svg>
      <span className="absolute text-[9.5px] font-mono font-bold text-slate-800 dark:text-slate-100">
        {safePct}%
      </span>
    </div>
  );
};

// ============================================================================
// 主页面组件：SeriesCollections（严格保证所有 Hook 位于任何早返回之前）
// ============================================================================

const SeriesCollections: React.FC = () => {
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const [searchParams, setSearchParams] = useSearchParams();

  usePageMeta({
    title: '技术专著与专栏书架 · DevLog',
    description:
      'MIT Press 级数字技术专著书架：收录强化学习 11 章、DeepSeek 架构、Muon 优化器、多模态表征 4 部原创专著与 5 大 AI 体系化教学专栏，支持顺序精读、学习打卡与整册离线飞行阅读仓。',
  });

  // 所有状态 Hook 全部集中声明在组件顶部（杜绝 React Error #310）
  const [data, setData] = useState<BookshelfApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ShelfFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeBookId, setActiveBookId] = useState<string | null>(() => searchParams.get('book'));

  const [curriculumKeys, setCurriculumKeys] = useState<string[]>(() => readCompletedLessonKeys());
  const [extraKeys, setExtraKeys] = useState<string[]>(() => readRoadmapExtraKeys());
  const [readingPositions, setReadingPositions] = useState<ReadingPositionEntry[]>(() =>
    safeReadReadingPositions(),
  );
  const [vaultItems, setVaultItems] = useState<OfflineVaultItemMeta[]>(() => readVaultIndex());

  const [cachingProgress, setCachingProgress] = useState<MonographOfflineCacheProgress | null>(null);
  const [singleCachingKey, setSingleCachingKey] = useState<string | null>(null);
  const cacheAbortRef = useRef<AbortController | null>(null);

  // Wave 11 & Wave 15: 全书精华教学大纲、Markdown 讲义导出与离线学术电子书 (.html) 编译状态（全部声明在早返回之前）
  const [drawerView, setDrawerView] = useState<DrawerViewMode>(() =>
    searchParams.get('view') === 'syllabus' ? 'syllabus' : 'toc',
  );
  const [syllabusById, setSyllabusById] = useState<Record<string, MonographSyllabusResponse>>({});
  const [syllabusLoadingId, setSyllabusLoadingId] = useState<string | null>(null);
  const [syllabusError, setSyllabusError] = useState<string | null>(null);
  const [exportingBookId, setExportingBookId] = useState<string | null>(null);
  const [compilingEbookBookId, setCompilingEbookBookId] = useState<string | null>(null);
  const [syllabusUnreadOnly, setSyllabusUnreadOnly] = useState<boolean>(false);
  const [checkedFeynmanIds, setCheckedFeynmanIds] = useState<Record<string, boolean>>({});
  const [showUpcoming, setShowUpcoming] = useState<boolean>(false);
  const syllabusCacheRef = useRef<Record<string, MonographSyllabusResponse>>({});

  // 拉取 /api/v1/collections/bookshelf
  const loadBookshelf = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await api.get<BookshelfApiResponse>('/collections/bookshelf');
      setData(resp.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载技术专著书架失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBookshelf();
  }, [loadBookshelf]);

  // 双向实时同步 learningProgress / studyCalendar / readingPosition / offlineVault 事件
  useEffect(() => {
    const onLearningChange = () => setCurriculumKeys(readCompletedLessonKeys());
    const onRoadmapChange = () => setExtraKeys(readRoadmapExtraKeys());
    const onVaultChange = () => setVaultItems(readVaultIndex());
    const onReadingPosSync = (e?: StorageEvent) => {
      if (!e || e.key === null || e.key === READING_POS_STORAGE_KEY) {
        setReadingPositions(safeReadReadingPositions());
      }
    };
    const onFocus = () => setReadingPositions(safeReadReadingPositions());
    window.addEventListener(LEARNING_PROGRESS_EVENT, onLearningChange);
    window.addEventListener(ROADMAP_PROGRESS_EVENT, onRoadmapChange);
    window.addEventListener(OFFLINE_VAULT_CHANGED_EVENT, onVaultChange);
    window.addEventListener('storage', onLearningChange);
    window.addEventListener('storage', onRoadmapChange);
    window.addEventListener('storage', onVaultChange);
    window.addEventListener('storage', onReadingPosSync);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, onLearningChange);
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, onRoadmapChange);
      window.removeEventListener(OFFLINE_VAULT_CHANGED_EVENT, onVaultChange);
      window.removeEventListener('storage', onLearningChange);
      window.removeEventListener('storage', onRoadmapChange);
      window.removeEventListener('storage', onVaultChange);
      window.removeEventListener('storage', onReadingPosSync);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // URL ?book=... & ?view=syllabus 同步（仅响应 URL 参数变更，避免本地切换视图被旧 URL 弹回）
  useEffect(() => {
    const paramBook = searchParams.get('book');
    const paramView = searchParams.get('view');
    if (paramBook) {
      setActiveBookId((prev) => (prev === paramBook ? prev : paramBook));
    }
    setDrawerView(paramView === 'syllabus' ? 'syllabus' : 'toc');
  }, [searchParams]);

  useEffect(() => {
    if (!activeBookId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveBookId(null);
        setDrawerView('toc');
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.delete('book');
          next.delete('view');
          return next;
        }, { replace: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeBookId, setSearchParams]);

  // 组件卸载时中止未完成的离线缓存任务
  useEffect(() => {
    return () => {
      cacheAbortRef.current?.abort();
    };
  }, []);

  // 拉取单部专著全书精华教学大纲（120s 后端缓存 + 客户端进程内复用）
  const fetchMonographSyllabus = useCallback(
    async (bookId: string, force = false): Promise<MonographSyllabusResponse | null> => {
      if (!force && syllabusCacheRef.current[bookId]) {
        setSyllabusError(null);
        return syllabusCacheRef.current[bookId];
      }
      setSyllabusLoadingId(bookId);
      setSyllabusError(null);
      try {
        const resp = await api.get<MonographSyllabusResponse>(
          `/collections/bookshelf/${encodeURIComponent(bookId)}/syllabus`,
        );
        syllabusCacheRef.current = {
          ...syllabusCacheRef.current,
          [bookId]: resp.data,
        };
        setSyllabusById(syllabusCacheRef.current);
        return resp.data;
      } catch (err) {
        setSyllabusError(err instanceof Error ? err.message : '加载全书精华大纲失败，请稍后重试');
        return null;
      } finally {
        setSyllabusLoadingId((prev) => (prev === bookId ? null : prev));
      }
    },
    [],
  );

  // 切换到“全书精华大纲与思考题速览”模式时按需加载
  useEffect(() => {
    if (!activeBookId || drawerView !== 'syllabus') return;
    if (syllabusCacheRef.current[activeBookId]) {
      setSyllabusError(null);
      return;
    }
    void fetchMonographSyllabus(activeBookId);
  }, [activeBookId, drawerView, fetchMonographSyllabus]);

  const curriculumSet = useMemo(() => new Set(curriculumKeys), [curriculumKeys]);
  const extraSet = useMemo(() => new Set(extraKeys), [extraKeys]);
  const vaultKeySet = useMemo(() => new Set(vaultItems.map((item) => item.key)), [vaultItems]);

  const monographs = useMemo(() => data?.monographs ?? [], [data]);
  const upcomingMonographs = useMemo(() => data?.upcoming_monographs ?? [], [data]);

  const filteredMonographs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monographs.filter((book) => {
      if (filter !== 'all' && book.kind !== filter) return false;
      if (!q) return true;
      if (
        book.title.toLowerCase().includes(q) ||
        book.subtitle.toLowerCase().includes(q) ||
        book.discipline.toLowerCase().includes(q) ||
        book.volume_code.toLowerCase().includes(q) ||
        (book.phase_label || '').toLowerCase().includes(q)
      ) {
        return true;
      }
      return book.chapters.some(
        (ch) =>
          ch.title.toLowerCase().includes(q) ||
          ch.summary.toLowerCase().includes(q) ||
          ch.tags.some((t) => t.toLowerCase().includes(q)),
      );
    });
  }, [monographs, filter, searchQuery]);

  const filteredUpcomingMonographs = useMemo(() => {
    if (filter === 'original') return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return upcomingMonographs;
    return upcomingMonographs.filter(
      (book) =>
        book.title.toLowerCase().includes(q) ||
        book.subtitle.toLowerCase().includes(q) ||
        book.discipline.toLowerCase().includes(q) ||
        (book.phase_label || '').toLowerCase().includes(q),
    );
  }, [upcomingMonographs, filter, searchQuery]);

  const activeBook = useMemo(
    () =>
      monographs.find((m) => m.id === activeBookId) ??
      upcomingMonographs.find((m) => m.id === activeBookId) ??
      null,
    [monographs, upcomingMonographs, activeBookId],
  );

  const activeSyllabus = useMemo(
    () => (activeBookId ? syllabusById[activeBookId] ?? null : null),
    [activeBookId, syllabusById],
  );

  const checkedFeynmanSet = useMemo(() => {
    const next = new Set<string>();
    for (const [key, val] of Object.entries(checkedFeynmanIds)) {
      if (val) next.add(key);
    }
    return next;
  }, [checkedFeynmanIds]);

  const overallReadingStats = useMemo(() => {
    let completed = 0;
    let total = 0;
    let finishedBooks = 0;
    for (const book of monographs) {
      const p = computeMonographProgress(book, curriculumSet, extraSet);
      completed += p.completed;
      total += p.total;
      if (p.total > 0 && p.completed >= p.total) {
        finishedBooks += 1;
      }
    }
    const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
    return { completed, total, percent, finishedBooks };
  }, [monographs, curriculumSet, extraSet]);

  const openBookDrawer = useCallback(
    (bookId: string, initialView: DrawerViewMode = 'toc') => {
      setActiveBookId(bookId);
      setDrawerView(initialView);
      setSyllabusUnreadOnly(false);
      setSyllabusError(null);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('book', bookId);
          if (initialView === 'syllabus') {
            next.set('view', 'syllabus');
          } else {
            next.delete('view');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const closeBookDrawer = useCallback(() => {
    setActiveBookId(null);
    setDrawerView('toc');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('book');
        next.delete('view');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const switchDrawerView = useCallback(
    (nextView: DrawerViewMode) => {
      setDrawerView(nextView);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextView === 'syllabus') {
            next.set('view', 'syllabus');
          } else {
            next.delete('view');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleToggleFeynmanQuestion = useCallback((questionKey: string) => {
    setCheckedFeynmanIds((prev) => ({
      ...prev,
      [questionKey]: !prev[questionKey],
    }));
  }, []);

  const handleExportSyllabusMarkdown = useCallback(
    async (book: MonographVolume) => {
      if (exportingBookId) return;
      setExportingBookId(book.id);
      try {
        const syllabus = await fetchMonographSyllabus(book.id);
        if (!syllabus) {
          showToast('获取全书精华大纲失败，无法导出讲义', 'error');
          return;
        }
        const md = buildMonographSyllabusMarkdown(syllabus, {
          curriculumKeys: curriculumSet,
          extraKeys: extraSet,
          checkedQuestionIds: checkedFeynmanSet,
        });
        const filename = buildMonographGuideFilename(book);
        const ok = triggerMarkdownFileDownload(filename, md);
        if (ok) {
          showToast(`已导出《${book.title}》全书精华学习讲义（${filename}）`, 'success');
        } else {
          showToast('当前环境不支持自动下载，请点击“复制 Markdown”', 'info');
        }
      } finally {
        setExportingBookId(null);
      }
    },
    [exportingBookId, fetchMonographSyllabus, curriculumSet, extraSet, checkedFeynmanSet, showToast],
  );

  const handleCompileOfflineEbook = useCallback(
    async (book: MonographVolume) => {
      if (compilingEbookBookId) return;
      setCompilingEbookBookId(book.id);
      try {
        const syllabus = await fetchMonographSyllabus(book.id);
        if (!syllabus) {
          showToast('获取全书大纲失败，无法编译离线学术电子书', 'error');
          return;
        }
        const html = compileMonographOfflineEbookHtml(syllabus, {
          curriculumKeys: curriculumSet,
          extraKeys: extraSet,
          checkedQuestionIds: checkedFeynmanSet,
        });
        const filename = buildMonographEbookFilename(book);
        const ok = triggerHtmlFileDownload(filename, html);
        if (ok) {
          showToast(`已编译《${book.title}》离线学术电子书（${filename}），支持离线阅读与 PDF 打印`, 'success');
        } else {
          showToast('当前环境不支持自动下载离线电子书', 'info');
        }
      } finally {
        setCompilingEbookBookId(null);
      }
    },
    [compilingEbookBookId, fetchMonographSyllabus, curriculumSet, extraSet, checkedFeynmanSet, showToast],
  );

  const handleCopySyllabusMarkdown = useCallback(
    async (book: MonographVolume) => {
      const syllabus = await fetchMonographSyllabus(book.id);
      if (!syllabus) {
        showToast('获取全书精华大纲失败，无法复制', 'error');
        return;
      }
      const md = buildMonographSyllabusMarkdown(syllabus, {
        curriculumKeys: curriculumSet,
        extraKeys: extraSet,
        checkedQuestionIds: checkedFeynmanSet,
      });
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(md);
          showToast(`已复制《${book.title}》整书 Markdown 讲义，可直接粘贴到 Obsidian / Notion`, 'success');
        } else {
          showToast('当前浏览器不支持剪贴板 API，请使用一键导出 .md', 'info');
        }
      } catch {
        showToast('复制到剪贴板失败，请改用一键导出 .md', 'error');
      }
    },
    [fetchMonographSyllabus, curriculumSet, extraSet, checkedFeynmanSet, showToast],
  );

  const handleToggleChapter = useCallback(
    (chapter: Pick<MonographChapter, 'kind' | 'chapter_id' | 'series_key' | 'lesson_index' | 'title'>) => {
      const res = toggleChapterProgress(chapter);
      setCurriculumKeys(res.curriculumKeys);
      setExtraKeys(res.extraKeys);
      showToast(res.completed ? `已打卡：${chapter.title}` : `已取消打卡：${chapter.title}`, 'info');
    },
    [showToast],
  );

  const handleMarkWholeBookRead = useCallback(
    (book: MonographVolume, markRead: boolean) => {
      if (book.chapters.length === 0) return;
      for (const ch of book.chapters) {
        const currentlyDone = isChapterCompleted(ch, curriculumSet, extraSet);
        if (currentlyDone !== markRead) {
          if (ch.kind === 'hotspot' && ch.series_key && ch.lesson_index > 0) {
            setLessonCompleted(ch.series_key, ch.lesson_index, markRead);
          } else {
            toggleRoadmapNodeCompleted({
              node_id: ch.chapter_id,
              kind: 'article',
              series_key: null,
              lesson_order: null,
            });
          }
        }
      }
      setCurriculumKeys(readCompletedLessonKeys());
      setExtraKeys(readRoadmapExtraKeys());
      showToast(
        markRead ? `已标记《${book.title}》全册 ${book.chapters.length} 章已读` : `已重置《${book.title}》阅读进度`,
        'success',
      );
    },
    [curriculumSet, extraSet, showToast],
  );

  const handleCacheWholeMonograph = useCallback(
    async (book: MonographVolume) => {
      if (book.chapters.length === 0) {
        dispatchOpenOfflineVault({
          tab: book.kind === 'curriculum' ? 'packs' : 'vault',
          trackKey: book.series_key || undefined,
        });
        return;
      }
      if (cachingProgress) {
        showToast('已有整册离线缓存任务正在进行中，请稍候', 'info');
        return;
      }

      const controller = new AbortController();
      cacheAbortRef.current = controller;

      try {
        const res = await cacheMonographToOfflineVault(book, {
          concurrency: 3,
          signal: controller.signal,
          onProgress: (prog) => setCachingProgress(prog),
        });
        setVaultItems(readVaultIndex());
        if (res.cancelled) {
          showToast(`已取消缓存（已完成 ${res.saved.length} 章）`, 'info');
        } else if (res.failedIds.length > 0) {
          showToast(
            `已离线保存 ${res.saved.length}/${book.chapters.length} 章（${res.failedIds.length} 章拉取失败）`,
            'info',
          );
        } else {
          showToast(`《${book.title}》全册 ${res.saved.length} 章已打包存入离线飞行阅读仓！`, 'success');
        }
      } catch {
        showToast('打包离线缓存失败，请检查网络连接', 'error');
      } finally {
        cacheAbortRef.current = null;
        setCachingProgress(null);
      }
    },
    [cachingProgress, showToast],
  );

  const handleCacheSingleChapter = useCallback(
    async (book: MonographVolume, chapter: MonographChapter) => {
      const key = makeVaultKey(chapter.kind, chapter.entity_id);
      if (singleCachingKey) return;
      setSingleCachingKey(key);
      try {
        await saveItemToVault({
          kind: chapter.kind,
          id: chapter.entity_id,
          title: chapter.title,
          slug: chapter.slug || undefined,
          summary: chapter.summary,
          category: chapter.category,
          seriesKey: chapter.series_key ?? book.series_key ?? null,
          seriesTitle: book.title,
          lessonOrder: chapter.lesson_index,
          publishedAt: chapter.published_at ?? null,
          tags: chapter.tags,
        });
        setVaultItems(readVaultIndex());
        showToast(`已存入离线阅读仓：${chapter.title}`, 'success');
      } catch {
        showToast('单章离线缓存失败，请稍后重试', 'error');
      } finally {
        setSingleCachingKey(null);
      }
    },
    [singleCachingKey, showToast],
  );

  const handleOpenOfflineVault = useCallback((book?: MonographVolume | null) => {
    dispatchOpenOfflineVault({
      tab: book?.kind === 'curriculum' ? 'packs' : 'vault',
      trackKey: book?.series_key || undefined,
    });
  }, []);

  // ============================================================================
  // 条件渲染（全部在所有 Hook 之后）
  // ============================================================================

  if (loading && !data) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <Skeleton className="h-44 rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <Skeleton key={idx} className="h-96 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-8 space-y-4">
          <Library className="w-10 h-10 mx-auto text-rose-500" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">技术专著书架加载受阻</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
          <button
            type="button"
            onClick={() => void loadBookshelf()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium hover:opacity-90 transition"
          >
            <RotateCcw className="w-4 h-4" />
            重新加载书架
          </button>
        </div>
      </div>
    );
  }

  const summary = data?.summary;
  const activeBookProgress = activeBook
    ? computeMonographProgress(activeBook, curriculumSet, extraSet)
    : null;
  const activeResumeTarget = activeBook
    ? resolveSmartResumeTarget(activeBook, curriculumSet, extraSet, readingPositions)
    : null;
  const activeNextChapter = activeResumeTarget?.chapter ?? null;
  const activeBookCachedCount = activeBook
    ? activeBook.chapters.filter((ch) => vaultKeySet.has(makeVaultKey(ch.kind, ch.entity_id))).length
    : 0;
  const activePalette = activeBook
    ? ACCENT_PALETTES[activeBook.accent] || ACCENT_PALETTES.violet
    : ACCENT_PALETTES.violet;

  return (
    <div className="min-h-screen bg-slate-50/60 dark:bg-slate-950/40 pb-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-8">
        {/* ================= MIT Press 学术书架报头 Hero ================= */}
        <section className="relative overflow-hidden rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-600 via-sky-500 via-amber-500 to-emerald-500" />
          <div className="p-6 sm:p-8 lg:p-10 space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="space-y-3 max-w-3xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs font-mono tracking-wider text-slate-700 dark:text-slate-300">
                  <Library className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  DEVLOG PRESS · DIGITAL TECHNICAL MONOGRAPHS
                </div>
                <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight">
                  数字技术专著与体系化专栏书架
                </h1>
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  将站内高密度原创系列（强化学习数学基石、DeepSeek 与大模型架构、SGD→ZeRO→Muon 优化动力学、多模态视觉-语言表征）与{' '}
                  {summary?.total_curriculum_tracks ?? 20} 条一至四期 AI 系统教学专栏（共{' '}
                  {summary?.total_planned_lessons ?? summary?.curriculum_planned_count ?? 236} 讲，二~四期发布即自动上架）整编成结构化数字专著——支持顺序精读、双向打卡同步、整册离线飞行阅读仓与主题 SRS 闪卡联动。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  data-testid="hero-open-offline-vault"
                  onClick={() => handleOpenOfflineVault(null)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium hover:border-violet-400 dark:hover:border-violet-500 transition"
                >
                  <HardDriveDownload className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  离线阅读仓
                  {vaultItems.length > 0 && (
                    <span className="px-1.5 py-0.5 text-[11px] font-mono rounded-md bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300">
                      {vaultItems.length}
                    </span>
                  )}
                </button>
                <Link
                  to="/deck"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition"
                >
                  <Layers className="w-4 h-4" />
                  刷 SRS 闪卡
                </Link>
              </div>
            </div>

            {/* 书架实时指标条 */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  成册专著
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white">
                    <RollingNumber value={summary?.total_monographs ?? 9} />
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    部（<RollingNumber value={summary?.original_monographs ?? 4} /> 原创 + <RollingNumber value={summary?.curriculum_monographs ?? 5} /> 专栏）
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  已收录总字数
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white">
                    {summary?.total_words_label ?? '0 字'}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    / <RollingNumber value={summary?.total_chapters ?? 0} /> 章
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  累计预计学时
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white">
                    {summary?.total_estimated_hours ?? 0}h
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    约 {summary?.total_read_minutes ?? 0} 分钟
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>本地已读进度</span>
                  <span className="font-semibold text-violet-600 dark:text-violet-400">
                    <RollingNumber value={overallReadingStats.percent} suffix="%" />
                  </span>
                </div>
                <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white font-mono">
                  <RollingNumber value={overallReadingStats.completed} /> / <RollingNumber value={overallReadingStats.total} /> 章
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-sky-500 transition-all duration-300"
                    style={{ width: `${overallReadingStats.percent}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================= 筛选标签与实时检索栏 ================= */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: 'all', label: `全部专著 (${monographs.length})` },
                {
                  key: 'original',
                  label: `站长原创硬核专著 (${monographs.filter((m) => m.kind === 'original').length})`,
                },
                {
                  key: 'curriculum',
                  label: `AI 系统教学专栏 (${monographs.filter((m) => m.kind === 'curriculum').length})`,
                },
              ] as const
            ).map((tab) => {
              const active = filter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-shelf-filter={tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`relative px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition ${
                    active
                      ? 'text-white dark:text-slate-900 border-slate-900 dark:border-white shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  {active && <m.span layoutId={allowSpringLayout ? 'collections-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-[11px] bg-slate-900 dark:bg-white" />}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="检索书名、章节或关键词（如 GRPO / Muon）"
              aria-label="检索专著与章节"
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空检索"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>

        {/* ================= 9 部 MIT Press 数字专著书架网格 ================= */}
        {filteredMonographs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-12 text-center space-y-2">
            <BookOpen className="w-8 h-8 mx-auto text-slate-400" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              未找到匹配 “{searchQuery}” 的专著或章节
            </p>
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setSearchQuery('');
              }}
              className="text-xs text-violet-600 dark:text-violet-400 hover:underline"
            >
              重置全部筛选
            </button>
          </div>
        ) : (
          <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredMonographs.map((book) => {
              const palette = ACCENT_PALETTES[book.accent] || ACCENT_PALETTES.violet;
              const prog = computeMonographProgress(book, curriculumSet, extraSet);
              const resumeTarget = resolveSmartResumeTarget(
                book,
                curriculumSet,
                extraSet,
                readingPositions,
              );
              const cachedCount = book.chapters.filter((ch) =>
                vaultKeySet.has(makeVaultKey(ch.kind, ch.entity_id)),
              ).length;
              const isSelected = activeBookId === book.id;
              const isCompilingEbook = compilingEbookBookId === book.id;

              return (
                <SpotlightCard
                  as="article"
                  key={book.id}
                  data-monograph-card={book.id}
                  className={`group relative flex flex-col rounded-2xl border bg-white dark:bg-slate-900 overflow-hidden transition-all duration-200 hover:shadow-lg ${
                    isSelected
                      ? `${palette.ringCls} ring-2 shadow-md`
                      : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {/* 点击封面或主体打开专著目录抽屉 */}
                  <button
                    type="button"
                    data-open-monograph={book.id}
                    onClick={() => openBookDrawer(book.id)}
                    className="text-left p-5 flex-1 flex flex-col gap-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500"
                  >
                    <div className="grid grid-cols-[120px_1fr] sm:grid-cols-[132px_1fr] gap-4 items-start">
                      {/* 原生 SVG 几何学术封面立牌 */}
                      <MonographCoverSvg monograph={book} />

                      {/* 右侧学术书目信息 */}
                      <div className="min-w-0 flex flex-col h-full justify-between space-y-2.5">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold ${palette.badgeCls}`}
                            >
                              {book.kind === 'original' ? (
                                <FileText className="w-3 h-3" />
                              ) : (
                                <GraduationCap className="w-3 h-3" />
                              )}
                              {book.volume_code}
                            </span>
                            {book.kind === 'curriculum' && book.phase_label && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                {book.phase_label}
                              </span>
                            )}
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {book.difficulty}
                            </span>
                          </div>

                          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
                            《{book.title}》
                          </h2>

                          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                            {book.subtitle}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {book.total_words_label}
                          </span>
                          <span>
                            {book.kind === 'curriculum' && book.planned_chapters > book.chapter_count
                              ? `${book.chapter_count}/${book.planned_chapters} 讲`
                              : `${book.chapter_count} 章`}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="w-3 h-3" />
                            {book.total_estimated_hours}h
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 实时通关研读进度环 + 进度条（只读联动 learningProgress & readingPosition） */}
                    <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-3">
                      <MonographProgressRing
                        percent={prog.percent}
                        bandColor={palette.band}
                        label={`《${book.title}》研读进度 ${prog.percent}%`}
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                          <span
                            data-monograph-progress-text={book.id}
                            className="text-slate-700 dark:text-slate-200 font-medium flex items-center gap-1.5"
                          >
                            <BookMarked className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>
                              已研读 {prog.completed} / {prog.total} 章 ({prog.percent}%)
                            </span>
                          </span>
                          <div className="flex items-center gap-1">
                            {resumeTarget?.reason === 'in-progress' && resumeTarget.scrollPercent && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-[10px] font-mono">
                                在读 {resumeTarget.scrollPercent}%
                              </span>
                            )}
                            {prog.total > 0 && prog.completed >= prog.total && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono font-semibold">
                                已通关
                              </span>
                            )}
                            {cachedCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono">
                                <Download className="w-2.5 h-2.5" />
                                离线 {cachedCount}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${palette.barCls}`}
                            style={{ width: `${prog.percent}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </button>

                  {/* 卡片底栏快捷操作：智能一键续读 + 编译离线电子书 + 精华大纲 + 离线整册 */}
                  <div className="px-5 py-3 bg-slate-50/80 dark:bg-slate-950/50 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                    {resumeTarget && (
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          to={resumeTarget.chapter.url}
                          data-resume-monograph={book.id}
                          title={`一键直达：${resumeTarget.chapter.title}`}
                          className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition truncate"
                        >
                          <Play className="w-3 h-3 fill-current shrink-0" />
                          <span className="truncate">{resumeTarget.label}</span>
                        </Link>
                        <button
                          type="button"
                          data-compile-ebook={book.id}
                          title="本地编译单文件离线学术电子书 (.html)，支持断网阅读与 PDF 打印"
                          onClick={() => void handleCompileOfflineEbook(book)}
                          disabled={Boolean(compilingEbookBookId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/80 dark:bg-indigo-950/40 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:border-indigo-400 dark:hover:border-indigo-500 disabled:opacity-50 transition shrink-0"
                        >
                          {isCompilingEbook ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <FileDown className="w-3 h-3" />
                          )}
                          电子书 .html
                        </button>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openBookDrawer(book.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-violet-600 dark:hover:text-violet-400 transition"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        展开目录 ({book.chapter_count})
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-open-syllabus={book.id}
                          title="一屏速览全书 30s 精华大纲与费曼自测思考题"
                          onClick={() => openBookDrawer(book.id, 'syllabus')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:border-amber-400 dark:hover:border-amber-500 transition"
                        >
                          <ListChecks className="w-3 h-3" />
                          精华大纲
                        </button>
                        <button
                          type="button"
                          title="整册打包存入离线飞行阅读仓"
                          onClick={() => void handleCacheWholeMonograph(book)}
                          disabled={Boolean(cachingProgress)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-emerald-400 dark:hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 disabled:opacity-50 transition"
                        >
                          <Download className="w-3 h-3" />
                          离线整册
                        </button>
                        <Link
                          to="/deck"
                          title="前往刷该主题 SRS 闪卡"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-violet-400 dark:hover:border-violet-500 hover:text-violet-700 dark:hover:text-violet-300 transition"
                        >
                          <Sparkles className="w-3 h-3" />
                          闪卡
                        </Link>
                      </div>
                    </div>
                  </div>
                </SpotlightCard>
              );
            })}
          </section>
        )}

        {/* ================= 二~四期筹备预告书单（默认折叠，已发布首讲后自动晋升主书架） ================= */}
        {filteredUpcomingMonographs.length > 0 && (
          <section
            data-testid="upcoming-monographs-section"
            className="rounded-3xl border border-dashed border-slate-300/90 dark:border-slate-700/90 bg-white/80 dark:bg-slate-900/60 overflow-hidden"
          >
            <button
              type="button"
              data-testid="toggle-upcoming-monographs"
              aria-expanded={showUpcoming}
              onClick={() => setShowUpcoming((prev) => !prev)}
              className="w-full px-5 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/50 border border-violet-200/80 dark:border-violet-800/70 text-violet-600 dark:text-violet-300 shrink-0">
                  <CalendarClock className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      二~四期筹备预告书单
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {filteredUpcomingMonographs.length} 部筹备中 · 共{' '}
                      {filteredUpcomingMonographs.reduce((acc, m) => acc + (m.planned_chapters || 0), 0)} 讲规划
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    覆盖 GPU 内核、预训练 Scaling、Coding Agent、AI 安全、机制可解释性、万卡集群与端侧 AI 等方向；任一专栏发布首讲后将自动上架至主书架（VOL. 10+）。
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-violet-600 dark:text-violet-400 shrink-0">
                {showUpcoming ? '收起预告' : '展开预告书单'}
                {showUpcoming ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
            </button>

            {showUpcoming && (
              <div
                data-testid="upcoming-monographs-grid"
                className="px-5 sm:px-6 pb-6 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              >
                {filteredUpcomingMonographs.map((book) => {
                  const palette = ACCENT_PALETTES[book.accent] || ACCENT_PALETTES.violet;
                  return (
                    <div
                      key={book.id}
                      data-upcoming-monograph={book.id}
                      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold ${palette.badgeCls}`}
                            >
                              {book.phase_label || '筹备期'}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {book.discipline}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                            规划 {book.planned_chapters} 讲
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                          《{book.title}》
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                          {book.subtitle}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/70 text-[11px]">
                        <span className="font-mono text-slate-400 dark:text-slate-500">
                          {book.difficulty}
                        </span>
                        {book.series_key && (
                          <Link
                            to={`/hotspots?series_key=${encodeURIComponent(book.series_key)}`}
                            className="inline-flex items-center gap-1 font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                          >
                            查看课纲专栏
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* ================= 📖 专著章节目录与连续阅读抽屉 ================= */}
      {activeBook && activeBookProgress && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`《${activeBook.title}》章节目录`}
          data-testid="monograph-toc-drawer"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeBookDrawer();
          }}
        >
          <div
            className={`relative w-full h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden transition-[max-width] duration-200 ${
              drawerView === 'syllabus' ? 'max-w-3xl' : 'max-w-2xl'
            }`}
          >
            {/* 抽屉头部：封面 + 书目 + 进度 + 一键操作 */}
            <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 space-y-4 bg-slate-50/70 dark:bg-slate-950/50">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <MonographCoverSvg monograph={activeBook} compact />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold ${activePalette.badgeCls}`}
                      >
                        {activeBook.volume_code} · {activeBook.edition_code}
                      </span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-snug">
                      《{activeBook.title}》
                    </h2>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {activeBook.english_title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                      {activeBook.description}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="close-monograph-drawer"
                  onClick={closeBookDrawer}
                  aria-label="关闭专著目录抽屉"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:text-slate-900 dark:hover:text-white transition shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 书目统计与进度条 */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600 dark:text-slate-300">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>{activeBook.total_words_label}</span>
                    <span>
                      {activeBook.chapter_count} 章
                      {activeBook.kind === 'curriculum' &&
                        activeBook.planned_chapters > activeBook.chapter_count &&
                        `（规划 ${activeBook.planned_chapters} 讲）`}
                    </span>
                    <span>约 {activeBook.total_estimated_hours}h</span>
                    {activeBook.avg_review_score && <span>均分 {activeBook.avg_review_score}</span>}
                  </div>
                  <span className={`font-semibold ${activePalette.textCls}`}>
                    已读 {activeBookProgress.completed}/{activeBookProgress.total}（{activeBookProgress.percent}%）
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${activePalette.barCls}`}
                    style={{ width: `${activeBookProgress.percent}%` }}
                  />
                </div>
              </div>

              {/* 四大核心联动动作条 */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {activeNextChapter && (
                  <Link
                    to={activeNextChapter.url}
                    data-testid="drawer-start-reading"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs sm:text-sm font-semibold hover:opacity-90 transition"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {activeBookProgress.completed > 0 && activeBookProgress.completed < activeBookProgress.total
                      ? `继续精读第 ${activeNextChapter.lesson_index} 章`
                      : '从第 1 章顺序精读'}
                  </Link>
                )}

                <button
                  type="button"
                  data-testid="drawer-cache-whole-book"
                  onClick={() => void handleCacheWholeMonograph(activeBook)}
                  disabled={Boolean(cachingProgress)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/80 disabled:opacity-60 transition"
                >
                  {cachingProgress?.monographId === activeBook.id ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      缓存中 {cachingProgress.completed}/{cachingProgress.total}
                    </>
                  ) : (
                    <>
                      <HardDriveDownload className="w-3.5 h-3.5" />
                      整册存入离线仓
                      {activeBookCachedCount > 0 && ` (${activeBookCachedCount}/${activeBook.chapter_count})`}
                    </>
                  )}
                </button>

                {cachingProgress?.monographId === activeBook.id && (
                  <button
                    type="button"
                    onClick={() => cacheAbortRef.current?.abort()}
                    className="px-2.5 py-2 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-300 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                  >
                    取消
                  </button>
                )}

                <button
                  type="button"
                  data-testid="drawer-export-syllabus-md"
                  onClick={() => void handleExportSyllabusMarkdown(activeBook)}
                  disabled={exportingBookId === activeBook.id}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/70 disabled:opacity-60 transition"
                >
                  {exportingBookId === activeBook.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5" />
                  )}
                  一键导出《全书精华学习讲义 (.md)》
                </button>

                <button
                  type="button"
                  data-testid="drawer-compile-ebook-html"
                  onClick={() => void handleCompileOfflineEbook(activeBook)}
                  disabled={compilingEbookBookId === activeBook.id}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700/80 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 text-xs sm:text-sm font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-950/70 disabled:opacity-60 transition"
                >
                  {compilingEbookBookId === activeBook.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5" />
                  )}
                  📖 编译离线学术电子书 (.html)
                </button>

                <Link
                  to="/deck"
                  data-testid="drawer-jump-deck"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/80 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 text-xs sm:text-sm font-semibold hover:bg-violet-100 dark:hover:bg-violet-950/70 transition"
                >
                  <Layers className="w-3.5 h-3.5" />
                  刷主题闪卡
                </Link>

                <button
                  type="button"
                  data-testid="drawer-open-vault-modal"
                  onClick={() => handleOpenOfflineVault(activeBook)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-xs font-medium hover:border-slate-400 transition"
                >
                  管理离线仓
                </button>

                {activeBook.roadmap_id && (
                  <Link
                    to="/roadmaps"
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-xs font-medium hover:border-sky-400 transition"
                  >
                    <Compass className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    配套路线图
                  </Link>
                )}
              </div>

              {/* 实时缓存进度提示条 */}
              {cachingProgress?.monographId === activeBook.id && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
                  <span className="truncate">
                    正在离线打包：{cachingProgress.currentTitle || '准备中…'}
                  </span>
                  <span className="font-mono shrink-0">
                    {cachingProgress.completed}/{cachingProgress.total}
                  </span>
                </div>
              )}
            </div>

            {/* 抽屉视图模式切换条：章节目录 vs 全书精华教学大纲 */}
            <div className="px-5 sm:px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
              <div
                className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950/70 p-1 gap-1"
                role="tablist"
                aria-label="专著视图切换"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerView === 'toc'}
                  data-testid="drawer-tab-toc"
                  onClick={() => switchDrawerView('toc')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    drawerView === 'toc'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <ListOrdered className="w-3.5 h-3.5" />
                  章节目录与打卡
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerView === 'syllabus'}
                  data-testid="drawer-tab-syllabus"
                  onClick={() => switchDrawerView('syllabus')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    drawerView === 'syllabus'
                      ? 'bg-white dark:bg-slate-800 text-amber-800 dark:text-amber-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  📑 全书精华大纲与思考题速览
                </button>
              </div>

              {drawerView === 'syllabus' && activeSyllabus && activeSyllabus.chapters.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="syllabus-copy-md"
                    onClick={() => void handleCopySyllabusMarkdown(activeBook)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-violet-400 hover:text-violet-700 dark:hover:text-violet-300 transition"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    复制 MD
                  </button>
                  <button
                    type="button"
                    data-testid="syllabus-filter-unread"
                    onClick={() => setSyllabusUnreadOnly((prev) => !prev)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                      syllabusUnreadOnly
                        ? 'border-violet-400 dark:border-violet-500 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-400'
                    }`}
                  >
                    {syllabusUnreadOnly ? '显示全部章节' : '仅看未读章'}
                  </button>
                </div>
              )}
            </div>

            {/* 抽屉正文：章节明细与打卡列表 OR 全书精华大纲与费曼思考题速览 */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
              {drawerView === 'syllabus' ? (
                <div data-testid="monograph-syllabus-panel" className="space-y-5">
                  {syllabusLoadingId === activeBook.id && !activeSyllabus ? (
                    <div className="space-y-3" data-testid="syllabus-loading">
                      <Skeleton className="h-28 rounded-2xl" />
                      <Skeleton className="h-44 rounded-2xl" />
                      <Skeleton className="h-44 rounded-2xl" />
                    </div>
                  ) : syllabusError && !activeSyllabus ? (
                    <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-6 text-center space-y-3">
                      <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">
                        全书精华教学大纲加载失败
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{syllabusError}</p>
                      <button
                        type="button"
                        onClick={() => void fetchMonographSyllabus(activeBook.id, true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        重试加载大纲
                      </button>
                    </div>
                  ) : !activeSyllabus || activeSyllabus.chapters.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
                      <BookOpen className="w-7 h-7 mx-auto text-slate-400" />
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        本册专著尚无已发布章节大纲
                        {activeBook.kind === 'curriculum' && `（大纲已规划 ${activeBook.planned_chapters} 讲，流水线持续排产中）`}
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* 高管级全书知识地图总览条 */}
                      <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/60 bg-gradient-to-br from-amber-50/80 via-white to-slate-50/80 dark:from-amber-950/25 dark:via-slate-900 dark:to-slate-950/60 p-4 sm:p-5 space-y-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-amber-800 dark:text-amber-300 font-semibold">
                              <Lightbulb className="w-3.5 h-3.5" />
                              EXECUTIVE SYLLABUS · 一屏纵览全书知识脉络
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              已聚合全册 {activeSyllabus.syllabus_stats.chapter_count} 章的{' '}
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {activeSyllabus.syllabus_stats.total_insights} 条 30s 核心洞见
                              </span>{' '}
                              与{' '}
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {activeSyllabus.syllabus_stats.total_feynman_questions} 道费曼自测思考题
                              </span>
                              ，支持勾选自测并一键导出 Obsidian / Notion / 打印装订版讲义。
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              data-testid="syllabus-panel-compile-ebook"
                              onClick={() => void handleCompileOfflineEbook(activeBook)}
                              disabled={compilingEbookBookId === activeBook.id}
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200 text-xs font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-950/80 disabled:opacity-60 transition shrink-0"
                            >
                              {compilingEbookBookId === activeBook.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <BookOpen className="w-3.5 h-3.5" />
                              )}
                              编译离线电子书 (.html)
                            </button>
                            <button
                              type="button"
                              data-testid="syllabus-panel-export-md"
                              onClick={() => void handleExportSyllabusMarkdown(activeBook)}
                              disabled={exportingBookId === activeBook.id}
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition shrink-0"
                            >
                              {exportingBookId === activeBook.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FileDown className="w-3.5 h-3.5" />
                              )}
                              导出整书讲义 (.md)
                            </button>
                          </div>
                        </div>

                        {activeSyllabus.syllabus_stats.top_tags.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-1">
                              <TagIcon className="w-3 h-3" />
                              全书知识图谱标签：
                            </span>
                            {activeSyllabus.syllabus_stats.top_tags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded-md border border-slate-200/90 dark:border-slate-700 bg-white/90 dark:bg-slate-800/80 text-[11px] font-mono text-slate-700 dark:text-slate-300"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 分章知识递进轴 + 30s 结论 + 费曼自测思考题 */}
                      {(() => {
                        const visibleSyllabusChapters = syllabusUnreadOnly
                          ? activeSyllabus.chapters.filter(
                              (ch) => !isChapterCompleted(ch, curriculumSet, extraSet),
                            )
                          : activeSyllabus.chapters;

                        if (visibleSyllabusChapters.length === 0) {
                          return (
                            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-6 text-center space-y-2">
                              <CheckCircle2 className="w-7 h-7 mx-auto text-emerald-600 dark:text-emerald-400" />
                              <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                                全册所有章节已全部打卡完成！
                              </p>
                              <button
                                type="button"
                                onClick={() => setSyllabusUnreadOnly(false)}
                                className="text-xs text-violet-600 dark:text-violet-400 hover:underline"
                              >
                                切回显示全部章节大纲
                              </button>
                            </div>
                          );
                        }

                        return (
                          <ol
                            data-testid="syllabus-chapter-list"
                            className="relative space-y-4 before:content-[''] before:absolute before:left-3.5 before:top-4 before:bottom-4 before:w-px before:bg-slate-200 dark:before:bg-slate-800"
                          >
                            {visibleSyllabusChapters.map((ch) => {
                              const done = isChapterCompleted(ch, curriculumSet, extraSet);
                              const chapterLabel =
                                activeBook.kind === 'curriculum'
                                  ? `第 ${String(ch.lesson_index).padStart(2, '0')} 讲`
                                  : `CH. ${String(ch.chapter_number).padStart(2, '0')}`;
                              const sourceBadge =
                                ch.intro_source === 'ai_intro'
                                  ? '站长采纳导读'
                                  : ch.intro_source === 'key_points'
                                    ? '专栏核心要点'
                                    : '章节提要';
                              const extraInsights =
                                ch.key_insights.length > 1 ||
                                (ch.key_insights.length === 1 &&
                                  ch.key_insights[0] !== ch.executive_summary)
                                  ? ch.key_insights
                                  : [];

                              return (
                                <li
                                  key={ch.chapter_id}
                                  data-syllabus-chapter={ch.chapter_id}
                                  className="relative pl-9"
                                >
                                  {/* 知识递进节点打卡圆点 */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleChapter(ch)}
                                    aria-label={done ? `取消打卡 ${ch.title}` : `标记已读 ${ch.title}`}
                                    className={`absolute left-0 top-3.5 w-7 h-7 rounded-full border-2 flex items-center justify-center text-[10px] font-mono font-bold transition ${
                                      done
                                        ? 'border-emerald-500 bg-emerald-500 text-white'
                                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-violet-500'
                                    }`}
                                  >
                                    {done ? (
                                      <Check className="w-3.5 h-3.5" />
                                    ) : (
                                      String(
                                        activeBook.kind === 'curriculum'
                                          ? ch.lesson_index
                                          : ch.chapter_number,
                                      ).padStart(2, '0')
                                    )}
                                  </button>

                                  <div
                                    className={`rounded-2xl border p-4 sm:p-5 space-y-3.5 transition ${
                                      done
                                        ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/25 dark:bg-emerald-950/15'
                                        : 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/80'
                                    }`}
                                  >
                                    {/* 章节标题与元信息 */}
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                      <div className="min-w-0 flex-1 space-y-1.5">
                                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                          <span
                                            className={`px-1.5 py-0.5 rounded border font-semibold ${activePalette.badgeCls}`}
                                          >
                                            {chapterLabel}
                                          </span>
                                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                            {sourceBadge}
                                          </span>
                                          <span>{ch.word_count_label}</span>
                                          <span>约 {ch.read_time_minutes} 分钟</span>
                                          {ch.review_score && (
                                            <span className="text-amber-600 dark:text-amber-400">
                                              审稿 {ch.review_score} 分
                                            </span>
                                          )}
                                        </div>

                                        <Link
                                          to={ch.url}
                                          className="block text-sm sm:text-base font-bold text-slate-900 dark:text-white hover:text-violet-700 dark:hover:text-violet-300 leading-snug transition"
                                        >
                                          {ch.title}
                                        </Link>

                                        {ch.tags.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                            {ch.tags.map((tag) => (
                                              <span
                                                key={`${ch.chapter_id}-${tag}`}
                                                className="px-1.5 py-0.5 rounded bg-slate-100/90 dark:bg-slate-800/90 text-[10px] font-mono text-slate-600 dark:text-slate-300"
                                              >
                                                #{tag}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </div>

                                      <Link
                                        to={ch.url}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium hover:bg-violet-600 hover:text-white dark:hover:bg-violet-500 transition shrink-0"
                                      >
                                        精读原文
                                        <ExternalLink className="w-3 h-3" />
                                      </Link>
                                    </div>

                                    {ch.learning_goal && (
                                      <p className="text-xs text-sky-800 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-900/50 rounded-xl px-3 py-2 leading-relaxed">
                                        <span className="font-semibold">学习目标：</span>
                                        {ch.learning_goal}
                                      </p>
                                    )}

                                    {/* 30s 高管级核心结论 */}
                                    <div className="rounded-xl border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-3.5 space-y-2">
                                      <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-300">
                                        <Lightbulb className="w-3.5 h-3.5" />
                                        30s 核心结论
                                      </div>
                                      <p className="text-xs sm:text-[13px] text-slate-800 dark:text-slate-200 leading-relaxed">
                                        {ch.executive_summary}
                                      </p>
                                      {extraInsights.length > 0 && (
                                        <ul className="space-y-1.5 pt-1 border-t border-amber-200/50 dark:border-amber-900/40">
                                          {extraInsights.map((pt, idx) => (
                                            <li
                                              key={`${ch.chapter_id}-ins-${idx}`}
                                              className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed"
                                            >
                                              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                              <span>{pt}</span>
                                            </li>
                                          ))}
                                        </ul>
                                      )}
                                    </div>

                                    {/* 费曼自测思考题交互清单 */}
                                    {ch.feynman_questions.length > 0 && (
                                      <div className="rounded-xl border border-violet-200/70 dark:border-violet-900/50 bg-violet-50/40 dark:bg-violet-950/20 p-3.5 space-y-2">
                                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono font-semibold text-violet-800 dark:text-violet-300">
                                          <span className="inline-flex items-center gap-1.5">
                                            <HelpCircle className="w-3.5 h-3.5" />
                                            费曼自测思考题（合上原文能否讲清？）
                                          </span>
                                          <span className="text-[10px] opacity-80">
                                            {ch.questions_source === 'ai_intro'
                                              ? '站长审定'
                                              : ch.questions_source === 'key_points'
                                                ? '专栏精编'
                                                : '要点提炼'}
                                          </span>
                                        </div>
                                        <ul className="space-y-1.5">
                                          {ch.feynman_questions.map((question, qIdx) => {
                                            const qKey = `${ch.chapter_id}::q${qIdx}`;
                                            const mastered = Boolean(checkedFeynmanIds[qKey]);
                                            return (
                                              <li key={qKey}>
                                                <button
                                                  type="button"
                                                  data-feynman-toggle={qKey}
                                                  onClick={() => handleToggleFeynmanQuestion(qKey)}
                                                  className={`w-full text-left flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs leading-relaxed transition ${
                                                    mastered
                                                      ? 'bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 line-through decoration-emerald-400/70'
                                                      : 'text-slate-700 dark:text-slate-200 hover:bg-violet-100/60 dark:hover:bg-violet-900/30'
                                                  }`}
                                                >
                                                  {mastered ? (
                                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                                  ) : (
                                                    <Circle className="w-4 h-4 text-violet-400 dark:text-violet-500 shrink-0 mt-0.5" />
                                                  )}
                                                  <span>{question}</span>
                                                </button>
                                              </li>
                                            );
                                          })}
                                        </ul>
                                      </div>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ol>
                        );
                      })()}
                    </>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <h3 className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      TABLE OF CONTENTS · 共 {activeBook.chapters.length} 章
                    </h3>
                    {activeBook.chapters.length > 0 && (
                      <div className="flex items-center gap-2 text-xs">
                        {activeBookProgress.completed < activeBookProgress.total ? (
                          <button
                            type="button"
                            onClick={() => handleMarkWholeBookRead(activeBook, true)}
                            className="text-violet-600 dark:text-violet-400 hover:underline font-medium"
                          >
                            全部标为已读
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleMarkWholeBookRead(activeBook, false)}
                            className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:underline"
                          >
                            重置本册进度
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {activeBook.chapters.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
                      <BookOpen className="w-7 h-7 mx-auto text-slate-400" />
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        本册专著尚无已发布章节
                        {activeBook.kind === 'curriculum' && `（大纲已规划 ${activeBook.planned_chapters} 讲，流水线持续排产中）`}
                      </p>
                    </div>
                  ) : (
                    <ol className="space-y-2.5">
                      {activeBook.chapters.map((ch) => {
                        const done = isChapterCompleted(ch, curriculumSet, extraSet);
                        const vKey = makeVaultKey(ch.kind, ch.entity_id);
                        const cached = vaultKeySet.has(vKey);
                        const isSavingThis = singleCachingKey === vKey;

                        return (
                          <li
                            key={ch.chapter_id}
                            className={`rounded-2xl border p-3.5 sm:p-4 transition ${
                              done
                                ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                                : 'border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              {/* 双向打卡按钮 */}
                              <button
                                type="button"
                                data-toggle-chapter={ch.chapter_id}
                                onClick={() => handleToggleChapter(ch)}
                                aria-label={done ? `取消打卡 ${ch.title}` : `标记已读 ${ch.title}`}
                                className={`mt-0.5 shrink-0 transition ${
                                  done
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-300 dark:text-slate-600 hover:text-violet-500'
                                }`}
                              >
                                {done ? <CheckCircle2 className="w-5 h-5" /> : <Circle className="w-5 h-5" />}
                              </button>

                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                                    {activeBook.kind === 'curriculum'
                                      ? `第 ${String(ch.lesson_index).padStart(2, '0')} 讲`
                                      : `CH. ${String(ch.chapter_number).padStart(2, '0')}`}
                                  </span>
                                  <span>{formatWordCountLabel(ch.word_count)}</span>
                                  <span>约 {ch.read_time_minutes} 分钟</span>
                                  {ch.review_score && (
                                    <span className="text-amber-600 dark:text-amber-400">
                                      审稿 {ch.review_score} 分
                                    </span>
                                  )}
                                  {cached && (
                                    <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                      <Check className="w-3 h-3" />
                                      已离线
                                    </span>
                                  )}
                                </div>

                                <Link
                                  to={ch.url}
                                  className={`block text-sm sm:text-base font-semibold leading-snug hover:text-violet-700 dark:hover:text-violet-300 transition ${
                                    done
                                      ? 'text-slate-600 dark:text-slate-300'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {ch.title}
                                </Link>

                                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                                  {ch.summary}
                                </p>
                              </div>

                              {/* 单章阅读与离线按钮 */}
                              <div className="flex flex-col items-end gap-1.5 shrink-0">
                                <Link
                                  to={ch.url}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium hover:bg-violet-600 hover:text-white dark:hover:bg-violet-500 transition"
                                >
                                  精读
                                  <ExternalLink className="w-3 h-3" />
                                </Link>
                                <button
                                  type="button"
                                  data-cache-chapter={ch.chapter_id}
                                  onClick={() => void handleCacheSingleChapter(activeBook, ch)}
                                  disabled={Boolean(singleCachingKey)}
                                  title={cached ? '更新离线缓存' : '存入离线阅读仓'}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] transition ${
                                    cached
                                      ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-emerald-400 hover:text-emerald-600'
                                  }`}
                                >
                                  {isSavingThis ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Download className="w-3 h-3" />
                                  )}
                                  {cached ? '已存' : '离线'}
                                </button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SeriesCollections;
