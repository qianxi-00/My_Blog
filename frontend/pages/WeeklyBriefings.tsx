/**
 * DevLog AI 工程精读周刊与策展简报馆（/briefings）
 * 对标 Import AI / The Batch / Stripe Press 极简社论风：
 * - 左侧历史期次卷宗目录（支持秒切第 #N 期并同步 ?issue=YYYY-WNN）
 * - 右侧社论级数字周刊排版：镇刊深读、五大 AI 领域突破精选、焦点思辨、研究热词云与字数估算
 * - 一键复制/预览/下载本期 Markdown 团队内参简报（直发飞书 / 企微 / Slack 研发群）
 * - 内嵌邮件订阅卡片（对接 POST /api/v1/subscribe，带格式校验与 Toast 反馈）及直达 /digest 自定义 RSS 入口
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileText,
  Filter,
  Flame,
  Hash,
  Headphones,
  Loader2,
  Mail,
  MessageSquare,
  Newspaper,
  Pause,
  Play,
  RefreshCw,
  Rss,
  Search,
  Sparkles,
  Square,
  Tag as TagIcon,
  ThumbsUp,
  Trophy,
  Volume2,
  X,
} from 'lucide-react';
import api from '../api/config';
import { subscribe } from '../api/subscribe';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_BOUNCE, useMotion } from '../components/motion';

// ============================================================================
// 类型契约（与 GET /api/v1/briefings/issues 精确对齐）
// ============================================================================

export interface BriefingItem {
  item_key: string;
  id: number;
  kind: 'article' | 'hotspot';
  title: string;
  slug?: string | null;
  summary: string;
  url: string;
  category: string;
  domain: string;
  topic_tag?: string | null;
  series_key?: string | null;
  series_title?: string | null;
  tags: string[];
  word_count: number;
  read_time_minutes: number;
  review_score?: number | null;
  heat_score?: number | null;
  view_count?: number | null;
  like_count?: number | null;
  is_pinned: boolean;
  is_hall_of_fame: boolean;
  editorial_badge: string;
  published_at?: string | null;
}

export interface BriefingDomainGroup {
  domain: string;
  english_label: string;
  tagline: string;
  count: number;
  items: BriefingItem[];
}

export interface BriefingForumItem {
  id: number;
  title: string;
  url: string;
  category: string;
  thread_kind: string;
  author_nickname: string;
  reply_count: number;
  view_count: number;
  like_count: number;
  is_featured: boolean;
  is_solved: boolean;
  ref_type?: string | null;
  ref_id?: number | null;
  ref_title?: string | null;
  created_at?: string | null;
}

export interface BriefingTagItem {
  name: string;
  count: number;
  weight: number;
}

export interface BriefingIssueStats {
  curated_count: number;
  total_published_in_week: number;
  original_count: number;
  curated_original_count: number;
  hotspot_count: number;
  curated_hotspot_count: number;
  hall_of_fame_count: number;
  forum_count: number;
  curated_forum_count: number;
  avg_review_score?: number | null;
  estimated_word_count: number;
  estimated_word_label: string;
  estimated_read_minutes: number;
}

export interface BriefingIssue {
  issue_number: number;
  issue_code: string;
  week_key: string;
  iso_year: number;
  iso_week: number;
  title: string;
  editorial_dek: string;
  week_start: string;
  week_end: string;
  date_range_label: string;
  lead_story: BriefingItem | null;
  originals: BriefingItem[];
  frontier_picks: BriefingItem[];
  domain_highlights: BriefingDomainGroup[];
  forum_discussions: BriefingForumItem[];
  top_tags: BriefingTagItem[];
  stats: BriefingIssueStats;
}

export interface BriefingIssuesSummary {
  total_issues: number;
  returned_issues: number;
  latest_issue_number: number;
  latest_week_key: string | null;
  total_curated_items: number;
  total_hall_of_fame_papers: number;
  total_original_articles: number;
  total_forum_discussions: number;
  total_estimated_words: number;
  total_estimated_words_label: string;
}

export interface BriefingIssuesResponse {
  summary: BriefingIssuesSummary;
  issues: BriefingIssue[];
  generated_at: string;
}

// ============================================================================
// 纯函数工具（导出供单测与团队内参导出复用）
// ============================================================================

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateSubscriberEmail(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = (raw || '').trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, error: '请输入你的常用邮箱地址' };
  }
  if (normalized.length > 160 || !EMAIL_FORMAT_RE.test(normalized)) {
    return { valid: false, normalized, error: '邮箱格式不正确，请检查后再提交' };
  }
  return { valid: true, normalized };
}

export function formatBriefingWordsLabel(words: number): string {
  const safe = Math.max(0, Math.floor(Number(words) || 0));
  if (safe >= 10000) {
    return `${(safe / 10000).toFixed(1)} 万字`;
  }
  return `${safe.toLocaleString('zh-CN')} 字`;
}

function toAbsoluteUrl(path: string, siteOrigin: string): string {
  if (!path) return siteOrigin;
  if (/^https?:\/\//i.test(path)) return path;
  const cleanOrigin = siteOrigin.replace(/\/$/, '');
  return `${cleanOrigin}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * 将单期周刊格式化为结构化 Markdown 团队内参简报（适配飞书 / 企微 / Slack / 邮件正文）。
 */
export function formatBriefingMarkdown(
  issue: BriefingIssue,
  siteOrigin = 'https://blog.qianxi7988.me',
): string {
  const cleanOrigin = (siteOrigin || 'https://blog.qianxi7988.me').replace(/\/$/, '');
  const lines: string[] = [];

  lines.push(`# ${issue.title}`);
  lines.push(
    `> **期次**：${issue.issue_code}（${issue.week_key} · ${issue.date_range_label}） | **严选篇目**：${issue.stats.curated_count} 篇（90+ 殿堂 ${issue.stats.hall_of_fame_count} 篇） | **预计阅读**：${issue.stats.estimated_word_label} / 约 ${issue.stats.estimated_read_minutes} 分钟`,
  );
  lines.push('');
  if (issue.editorial_dek) {
    lines.push(issue.editorial_dek);
    lines.push('');
  }

  if (issue.lead_story) {
    const lead = issue.lead_story;
    const scorePart = lead.review_score ? ` · 审稿 ${lead.review_score} 分` : '';
    lines.push('## 🏆 本期镇刊深读（Lead Story）');
    lines.push(`- **[${lead.title}](${toAbsoluteUrl(lead.url, cleanOrigin)})**（${lead.editorial_badge}${scorePart} · ${formatBriefingWordsLabel(lead.word_count)}）`);
    if (lead.summary) {
      lines.push(`  > ${lead.summary}`);
    }
    lines.push('');
  }

  const secondaryOriginals = (issue.originals || []).filter(
    (item) => item.item_key !== issue.lead_story?.item_key,
  );
  if (secondaryOriginals.length > 0) {
    lines.push('## ✍️ 本周原创深度长文');
    for (const art of secondaryOriginals) {
      lines.push(
        `- **[${art.title}](${toAbsoluteUrl(art.url, cleanOrigin)})**（${art.category} · ${formatBriefingWordsLabel(art.word_count)}）`,
      );
      if (art.summary) {
        lines.push(`  - ${art.summary}`);
      }
    }
    lines.push('');
  }

  if (issue.domain_highlights && issue.domain_highlights.length > 0) {
    lines.push('## 🔬 本周五大领域突破精选');
    for (const group of issue.domain_highlights) {
      lines.push(`### ${group.domain} · ${group.english_label}（${group.count} 篇）`);
      for (const item of group.items) {
        const badge = item.is_hall_of_fame
          ? `🏅 ${item.review_score}分殿堂`
          : item.review_score
            ? `${item.review_score}分`
            : item.editorial_badge;
        lines.push(
          `- **[${item.title}](${toAbsoluteUrl(item.url, cleanOrigin)})** \`${badge}\` · ${formatBriefingWordsLabel(item.word_count)}`,
        );
        if (item.summary) {
          lines.push(`  - ${item.summary}`);
        }
      }
      lines.push('');
    }
  }

  if (issue.forum_discussions && issue.forum_discussions.length > 0) {
    lines.push('## 💬 焦点思辨与社区热议');
    for (const th of issue.forum_discussions) {
      const solvedTag = th.is_solved ? ' [已沉淀结论]' : '';
      lines.push(
        `- **[${th.title}](${toAbsoluteUrl(th.url, cleanOrigin)})**${solvedTag}（${th.category} · ${th.reply_count} 回复 / ${th.like_count} 赞）`,
      );
    }
    lines.push('');
  }

  if (issue.top_tags && issue.top_tags.length > 0) {
    const tagLine = issue.top_tags
      .slice(0, 10)
      .map((t) => `#${t.name}(${t.count})`)
      .join('  ');
    lines.push('## 📊 本周研究热词');
    lines.push(tagLine);
    lines.push('');
  }

  lines.push('---');
  lines.push(
    `在线归档：${cleanOrigin}/briefings?issue=${encodeURIComponent(issue.week_key)}  |  自定义高信噪比 RSS：${cleanOrigin}/digest`,
  );

  return lines.join('\n');
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * 严格转义 HTML 文本与属性特殊字符，杜绝独立 HTML 邮件周刊中的 XSS 注入。
 */
export function escapeBriefingHtml(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function sanitizeBriefingUrl(raw: string | null | undefined, siteOrigin: string): string {
  const cleanOrigin = (siteOrigin || 'https://blog.qianxi7988.me').replace(/\/+$/, '');
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return cleanOrigin;
  try {
    const candidate = trimmed.startsWith('/') ? `${cleanOrigin}${trimmed}` : trimmed;
    const parsed = new URL(candidate, cleanOrigin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // 非法 URL 一律回退站点根地址
  }
  return cleanOrigin;
}

function truncateCompactText(raw: string | null | undefined, maxLen = 72): string {
  const cleaned = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

function collectTopBriefingHighlights(issue: BriefingIssue, limit = 5): BriefingItem[] {
  const picked: BriefingItem[] = [];
  const seen = new Set<string>();

  const makeKey = (item: BriefingItem) => item.item_key || `${item.kind}:${item.id}:${item.title}`;

  // 1) 镇刊深读置顶
  if (issue.lead_story) {
    seen.add(makeKey(issue.lead_story));
    picked.push(issue.lead_story);
  }

  // 2) 汇总其余候选并按审稿分 / 热度 / 原创优先级统一排序，保证 Top 5 始终为最高质量看点
  const candidates: BriefingItem[] = [];
  const pushCandidate = (item: BriefingItem | null | undefined) => {
    if (!item) return;
    const key = makeKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(item);
  };

  for (const item of issue.frontier_picks || []) pushCandidate(item);
  for (const item of issue.originals || []) pushCandidate(item);
  for (const group of issue.domain_highlights || []) {
    for (const item of group.items || []) pushCandidate(item);
  }

  candidates.sort(
    (a, b) =>
      (b.review_score ?? -1) - (a.review_score ?? -1) ||
      (b.heat_score ?? -1) - (a.heat_score ?? -1) ||
      (b.kind === 'article' ? 1 : 0) - (a.kind === 'article' ? 1 : 0),
  );

  for (const item of candidates) {
    if (picked.length >= limit) break;
    picked.push(item);
  }

  return picked;
}

/**
 * 将单期周刊编排为适配飞书 / 企业微信 / Slack 群聊直发的精简 IM 晨报（Top 5 核心看点 + 评分 + 直达链接）。
 */
export function formatBriefingImMessage(
  issue: BriefingIssue,
  siteOrigin = 'https://blog.qianxi7988.me',
): string {
  const cleanOrigin = (siteOrigin || 'https://blog.qianxi7988.me').replace(/\/+$/, '');
  const highlights = collectTopBriefingHighlights(issue, 5);
  const scoreSummary =
    issue.stats.avg_review_score !== null && issue.stats.avg_review_score !== undefined
      ? ` · 均分 ${issue.stats.avg_review_score}`
      : '';

  const lines: string[] = [
    `☀️ DevLog AI 团队晨报 | ${issue.issue_code}（${issue.date_range_label}）`,
    `严选 ${issue.stats.curated_count} 篇 · 90+ 殿堂 ${issue.stats.hall_of_fame_count} 篇${scoreSummary} · ${issue.stats.estimated_word_label}`,
    '',
  ];

  highlights.forEach((item, idx) => {
    const scoreBadge = item.is_hall_of_fame && item.review_score
      ? `[${item.review_score}分殿堂]`
      : item.review_score
        ? `[${item.review_score}分]`
        : `[${item.editorial_badge || (item.kind === 'article' ? '原创深读' : '精选')}]`;
    const brief = truncateCompactText(item.summary, 68);
    const url = sanitizeBriefingUrl(item.url, cleanOrigin);
    lines.push(`${idx + 1}. ${scoreBadge} ${item.title} (${item.domain})`);
    if (brief) {
      lines.push(`   ${brief}`);
    }
    lines.push(`   直达：${url}`);
  });

  if (highlights.length === 0) {
    lines.push('本期精选条目正在编排中，敬请期待。');
  }

  lines.push('');
  lines.push(
    `完整卷宗：${cleanOrigin}/briefings?issue=${encodeURIComponent(issue.week_key)} | 定制 RSS：${cleanOrigin}/digest`,
  );

  return lines.join('\n');
}

/**
 * 编译自包含、邮件客户端兼容的独立 HTML 邮件周刊（全字段严格 HTML 转义 + URL 协议白名单防 XSS）。
 */
export function formatBriefingEmailHtml(
  issue: BriefingIssue,
  siteOrigin = 'https://blog.qianxi7988.me',
): string {
  const cleanOrigin = (siteOrigin || 'https://blog.qianxi7988.me').replace(/\/+$/, '');
  const archiveUrl = sanitizeBriefingUrl(
    `/briefings?issue=${encodeURIComponent(issue.week_key)}`,
    cleanOrigin,
  );
  const digestUrl = sanitizeBriefingUrl('/digest', cleanOrigin);

  const renderBadge = (item: BriefingItem) => {
    const label = item.is_hall_of_fame && item.review_score
      ? `${item.review_score} 分殿堂`
      : item.review_score
        ? `${item.review_score} 分`
        : item.editorial_badge;
    const bg = item.is_hall_of_fame ? '#ecfdf5' : '#f1f5f9';
    const color = item.is_hall_of_fame ? '#047857' : '#334155';
    return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:${bg};color:${color};">${escapeBriefingHtml(label)}</span>`;
  };

  const leadSection = issue.lead_story
    ? (() => {
        const lead = issue.lead_story;
        const leadUrl = sanitizeBriefingUrl(lead.url, cleanOrigin);
        return `
      <div style="margin:24px 0;padding:20px;border:1px solid #fde68a;border-radius:12px;background:#fffbeb;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#b45309;text-transform:uppercase;margin-bottom:8px;">LEAD STORY · 本期镇刊深读</div>
        <h2 style="margin:0 0 8px 0;font-size:19px;line-height:1.4;color:#0f172a;">
          <a href="${escapeBriefingHtml(leadUrl)}" style="color:#0f172a;text-decoration:none;">${escapeBriefingHtml(lead.title)}</a>
        </h2>
        <div style="margin-bottom:10px;">${renderBadge(lead)} <span style="font-size:12px;color:#64748b;margin-left:6px;">${escapeBriefingHtml(lead.category)} · ${escapeBriefingHtml(formatBriefingWordsLabel(lead.word_count))}</span></div>
        ${lead.summary ? `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.65;color:#334155;">${escapeBriefingHtml(lead.summary)}</p>` : ''}
        <a href="${escapeBriefingHtml(leadUrl)}" style="font-size:13px;font-weight:600;color:#b45309;text-decoration:none;">阅读镇刊全文 →</a>
      </div>`;
      })()
    : '';

  const secondaryOriginals = (issue.originals || []).filter(
    (item) => item.item_key !== issue.lead_story?.item_key,
  );
  const originalsSection =
    secondaryOriginals.length > 0
      ? `
      <div style="margin:24px 0;">
        <h3 style="margin:0 0 12px 0;padding-bottom:8px;border-bottom:1px solid #e2e8f0;font-size:14px;color:#3730a3;">本周原创深度长文</h3>
        ${secondaryOriginals
          .map((art) => {
            const url = sanitizeBriefingUrl(art.url, cleanOrigin);
            return `<div style="padding:12px 0;border-bottom:1px solid #f1f5f9;">
              <div style="font-size:15px;font-weight:600;line-height:1.45;"><a href="${escapeBriefingHtml(url)}" style="color:#0f172a;text-decoration:none;">${escapeBriefingHtml(art.title)}</a></div>
              <div style="font-size:12px;color:#64748b;margin:4px 0;">${escapeBriefingHtml(art.category)} · ${escapeBriefingHtml(formatBriefingWordsLabel(art.word_count))}</div>
              ${art.summary ? `<p style="margin:4px 0 0 0;font-size:13px;line-height:1.6;color:#475569;">${escapeBriefingHtml(art.summary)}</p>` : ''}
            </div>`;
          })
          .join('')}
      </div>`
      : '';

  const domainsSection =
    (issue.domain_highlights || []).length > 0
      ? `
      <div style="margin:24px 0;">
        <h3 style="margin:0 0 12px 0;padding-bottom:8px;border-bottom:1px solid #e2e8f0;font-size:14px;color:#0f172a;">本周五大领域突破精选</h3>
        ${issue.domain_highlights
          .map(
            (group) => `
          <div style="margin:14px 0;">
            <div style="font-size:12px;font-weight:700;color:#0284c7;margin-bottom:6px;">${escapeBriefingHtml(group.domain)} · ${escapeBriefingHtml(group.english_label)}（${escapeBriefingHtml(String(group.count))} 篇）</div>
            ${(group.items || [])
              .map((item) => {
                const url = sanitizeBriefingUrl(item.url, cleanOrigin);
                return `<div style="padding:10px 12px;margin-bottom:8px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;">
                  <div style="font-size:14px;font-weight:600;line-height:1.45;margin-bottom:4px;"><a href="${escapeBriefingHtml(url)}" style="color:#0f172a;text-decoration:none;">${escapeBriefingHtml(item.title)}</a></div>
                  <div style="margin-bottom:4px;">${renderBadge(item)} <span style="font-size:11px;color:#64748b;margin-left:6px;">${escapeBriefingHtml(formatBriefingWordsLabel(item.word_count))}</span></div>
                  ${item.summary ? `<p style="margin:0;font-size:13px;line-height:1.6;color:#475569;">${escapeBriefingHtml(item.summary)}</p>` : ''}
                </div>`;
              })
              .join('')}
          </div>`,
          )
          .join('')}
      </div>`
      : '';

  const forumSection =
    (issue.forum_discussions || []).length > 0
      ? `
      <div style="margin:24px 0;">
        <h3 style="margin:0 0 12px 0;padding-bottom:8px;border-bottom:1px solid #e2e8f0;font-size:14px;color:#047857;">焦点思辨与社区热议</h3>
        ${issue.forum_discussions
          .map((th) => {
            const url = sanitizeBriefingUrl(th.url, cleanOrigin);
            return `<div style="padding:10px 0;border-bottom:1px solid #f1f5f9;">
              <a href="${escapeBriefingHtml(url)}" style="font-size:14px;font-weight:600;color:#0f172a;text-decoration:none;">${escapeBriefingHtml(th.title)}</a>
              <div style="font-size:12px;color:#64748b;margin-top:4px;">${escapeBriefingHtml(th.category)} · ${escapeBriefingHtml(th.author_nickname)} · ${escapeBriefingHtml(String(th.reply_count))} 回复 / ${escapeBriefingHtml(String(th.like_count))} 赞</div>
            </div>`;
          })
          .join('')}
      </div>`
      : '';

  const tagsSection =
    (issue.top_tags || []).length > 0
      ? `<div style="margin:20px 0 0 0;font-size:12px;color:#475569;">
          <strong style="color:#0f172a;">本周研究热词：</strong>
          ${issue.top_tags
            .slice(0, 10)
            .map(
              (t) =>
                `<span style="display:inline-block;margin:2px 4px 2px 0;padding:2px 8px;border-radius:999px;background:#f1f5f9;color:#334155;">#${escapeBriefingHtml(t.name)} (${escapeBriefingHtml(String(t.count))})</span>`,
            )
            .join('')}
        </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeBriefingHtml(issue.title)}</title>
</head>
<body style="margin:0;padding:24px 12px;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:20px 28px;background:#0f172a;color:#f8fafc;">
        <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#38bdf8;font-weight:700;">DEVLOG PRESS · AI ENGINEERING BRIEFING</div>
        <h1 style="margin:8px 0 4px 0;font-size:22px;line-height:1.35;color:#ffffff;">${escapeBriefingHtml(issue.title)}</h1>
        <div style="font-size:12px;color:#cbd5e1;">${escapeBriefingHtml(issue.issue_code)} · ${escapeBriefingHtml(issue.week_key)} · ${escapeBriefingHtml(issue.date_range_label)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 28px 28px 28px;">
        <div style="padding:12px 14px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:#334155;">
          严选篇目：<strong>${escapeBriefingHtml(String(issue.stats.curated_count))} 篇</strong>
          &nbsp;|&nbsp; 90+ 殿堂：<strong>${escapeBriefingHtml(String(issue.stats.hall_of_fame_count))} 篇</strong>
          &nbsp;|&nbsp; 总字数：<strong>${escapeBriefingHtml(issue.stats.estimated_word_label)}</strong>
          &nbsp;|&nbsp; 预计通读：<strong>约 ${escapeBriefingHtml(String(issue.stats.estimated_read_minutes))} 分钟</strong>
        </div>
        ${issue.editorial_dek ? `<p style="margin:16px 0 0 0;font-size:14px;line-height:1.7;color:#334155;">${escapeBriefingHtml(issue.editorial_dek)}</p>` : ''}
        ${leadSection}
        ${originalsSection}
        ${domainsSection}
        ${forumSection}
        ${tagsSection}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
        在线归档：<a href="${escapeBriefingHtml(archiveUrl)}" style="color:#0284c7;text-decoration:none;">${escapeBriefingHtml(archiveUrl)}</a>
        &nbsp;·&nbsp;
        自定义 RSS：<a href="${escapeBriefingHtml(digestUrl)}" style="color:#0284c7;text-decoration:none;">${escapeBriefingHtml(digestUrl)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

const DOMAIN_BADGE_STYLES: Record<string, string> = {
  AI模型:
    'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
  AI基础设施:
    'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  AI应用:
    'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  AI行业:
    'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  AI政策与安全:
    'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
};

function getTagCloudClass(weight: number, active: boolean): string {
  if (active) {
    return 'bg-slate-900 text-white border-slate-900 dark:bg-sky-400 dark:text-slate-950 dark:border-sky-400 font-semibold';
  }
  switch (weight) {
    case 5:
      return 'text-sm font-semibold px-3 py-1.5 bg-slate-900/5 text-slate-900 border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600 hover:border-slate-500';
    case 4:
      return 'text-[13px] font-medium px-2.5 py-1 bg-slate-50 text-slate-800 border-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700 hover:border-slate-400';
    case 3:
      return 'text-xs font-medium px-2.5 py-1 bg-white text-slate-700 border-slate-200/90 dark:bg-slate-900/70 dark:text-slate-300 dark:border-slate-800 hover:border-slate-400';
    default:
      return 'text-[11px] font-normal px-2 py-0.5 bg-white text-slate-500 border-slate-200/70 dark:bg-slate-950/60 dark:text-slate-400 dark:border-slate-800 hover:border-slate-400';
  }
}

function itemMatchesTag(item: BriefingItem, tag: string): boolean {
  const needle = tag.toLowerCase();
  if ((item.topic_tag || '').toLowerCase() === needle) return true;
  if ((item.category || '').toLowerCase() === needle) return true;
  if ((item.series_title || '').toLowerCase() === needle) return true;
  if ((item.tags || []).some((t) => t.toLowerCase() === needle)) return true;
  return item.title.toLowerCase().includes(needle);
}

// ============================================================================
// 🎧 语音晨报播报与跨期检索纯函数（零服务端依赖，导出供单测验证）
// ============================================================================

export const BRIEFING_AUDIO_RATES = [1, 1.25, 1.5] as const;
export type BriefingAudioRate = (typeof BRIEFING_AUDIO_RATES)[number];

export interface BriefingAudioSegment {
  id: string;
  label: string;
  text: string;
}

/**
 * 将单期周刊编排为 3 分钟左右的口播串讲段落：
 * 1) 本期导语 -> 2) 镇刊深读核心结论 -> 3) 五大领域突破摘要 -> 4) 结束语
 */
export function buildBriefingAudioScript(issue: BriefingIssue): BriefingAudioSegment[] {
  const segments: BriefingAudioSegment[] = [];

  const introParts = [
    `欢迎收听 DevLog AI 工程精读周刊第 ${issue.issue_number} 期，时间范围 ${issue.date_range_label}。`,
    issue.editorial_dek?.trim(),
  ].filter(Boolean);

  if (introParts.length > 0) {
    segments.push({
      id: 'intro',
      label: '本期导语',
      text: introParts.join(' '),
    });
  }

  if (issue.lead_story) {
    const lead = issue.lead_story;
    const summaryText = lead.summary?.trim()
      ? `核心结论：${lead.summary.trim()}`
      : '建议前往正刊阅读完整深度分析。';
    segments.push({
      id: `lead:${lead.item_key}`,
      label: '镇刊深读',
      text: `本期镇刊深读是《${lead.title}》。${summaryText}`,
    });
  }

  for (const group of (issue.domain_highlights || []).slice(0, 5)) {
    const picks = (group.items || []).slice(0, 2);
    if (picks.length === 0) continue;
    const pickText = picks
      .map((item, idx) => {
        const prefix = idx === 0 ? '' : '此外，';
        const scorePart = item.review_score ? `（${item.review_score} 分精读）` : '';
        const brief = item.summary?.trim() ? `，${item.summary.trim()}` : '';
        return `${prefix}《${item.title}》${scorePart}${brief}`;
      })
      .join('。');
    segments.push({
      id: `domain:${group.domain}`,
      label: `${group.domain}突破`,
      text: `${group.domain}领域突破摘要：${pickText}。`,
    });
  }

  if (segments.length > 0) {
    segments.push({
      id: 'outro',
      label: '晨报结语',
      text: `以上就是第 ${issue.issue_number} 期 DevLog 语音简报的核心要点，祝你研发高效，感谢收听。`,
    });
  }

  return segments;
}

export function estimateBriefingAudioMinutes(
  segments: BriefingAudioSegment[],
  rate: number = 1,
): number {
  const totalChars = segments.reduce((acc, seg) => acc + seg.text.trim().length, 0);
  if (totalChars === 0) return 0;
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const rawMinutes = totalChars / (240 * safeRate);
  return Math.max(1, Math.round(rawMinutes));
}

/**
 * 跨期关键词/热词检索：支持空格分词（AND 匹配），覆盖刊号、导语、镇刊、原创、五大领域、社区思辨与热词。
 */
export function issueMatchesArchiveQuery(issue: BriefingIssue, rawQuery: string): boolean {
  const tokens = (rawQuery || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;

  const chunks: string[] = [
    issue.title,
    issue.issue_code,
    issue.week_key,
    `#${issue.issue_number}`,
    `第${issue.issue_number}期`,
    issue.date_range_label,
    issue.editorial_dek,
  ];

  const collectItem = (item: BriefingItem | null | undefined) => {
    if (!item) return;
    chunks.push(
      item.title,
      item.summary,
      item.category,
      item.domain,
      item.topic_tag || '',
      item.series_title || '',
      ...(item.tags || []),
    );
  };

  collectItem(issue.lead_story);
  for (const item of issue.originals || []) collectItem(item);
  for (const item of issue.frontier_picks || []) collectItem(item);
  for (const group of issue.domain_highlights || []) {
    chunks.push(group.domain, group.english_label, group.tagline);
    for (const item of group.items || []) collectItem(item);
  }
  for (const th of issue.forum_discussions || []) {
    chunks.push(th.title, th.category, th.author_nickname);
  }
  for (const tag of issue.top_tags || []) {
    chunks.push(tag.name);
  }

  const haystack = chunks.filter(Boolean).join(' ').toLowerCase();
  return tokens.every((tok) => haystack.includes(tok));
}

export function extractArchiveHotKeywords(
  issues: BriefingIssue[],
  limit = 6,
): Array<{ name: string; count: number }> {
  const bucket = new Map<string, { name: string; count: number }>();
  for (const issue of issues) {
    for (const tag of issue.top_tags || []) {
      const trimmed = (tag.name || '').trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const prev = bucket.get(key);
      if (prev) {
        prev.count += Math.max(1, tag.count || 1);
      } else {
        bucket.set(key, { name: trimmed, count: Math.max(1, tag.count || 1) });
      }
    }
  }
  return Array.from(bucket.values())
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));
}

// ============================================================================
// 主页面组件（严格确保全部 Hooks 位于任何早返回之前，杜绝 React Error #310）
// ============================================================================

const WeeklyBriefings: React.FC = () => {
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const [searchParams, setSearchParams] = useSearchParams();

  // 数据状态
  const [data, setData] = useState<BriefingIssuesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // 交互筛选状态
  const [selectedWeekKey, setSelectedWeekKey] = useState<string>(
    () => (searchParams.get('issue') || '').trim().toUpperCase(),
  );
  const [activeDomain, setActiveDomain] = useState<string>('ALL');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [archiveQuery, setArchiveQuery] = useState<string>('');
  const [showMarkdownPreview, setShowMarkdownPreview] = useState<boolean>(false);
  const [copiedMd, setCopiedMd] = useState<boolean>(false);
  const [copiedIm, setCopiedIm] = useState<boolean>(false);

  // 🎧 浏览器原生 speechSynthesis 语音晨报状态
  const [audioStatus, setAudioStatus] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [audioRate, setAudioRate] = useState<BriefingAudioRate>(1);
  const [audioSegmentIndex, setAudioSegmentIndex] = useState<number>(0);

  // 邮件订阅表单状态
  const [emailInput, setEmailInput] = useState<string>('');
  const [submittingEmail, setSubmittingEmail] = useState<boolean>(false);
  const [subscribeFeedback, setSubscribeFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const audioSessionRef = useRef<number>(0);

  // 固定 SEO 标题契约
  usePageMeta({
    title: 'AI 工程精读周刊 · DevLog',
    description:
      '对标 Import AI / The Batch：按 ISO 自然周自动策展站内镇刊原创、90+ 殿堂论文精读与社区焦点思辨，支持一键导出 Markdown 团队内参简报与邮件订阅。',
  });

  const loadIssues = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<BriefingIssuesResponse>('/briefings/issues', {
        params: { limit: 16 },
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      setData(res.data);
    } catch (err: any) {
      if (ctrl.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
        return;
      }
      setError(err?.response?.data?.detail || err?.message || '周刊卷宗加载失败，请稍后重试');
    } finally {
      if (!ctrl.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadIssues();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadIssues]);

  const issues = useMemo(() => data?.issues || [], [data]);
  const summary = data?.summary || null;

  const archiveHotKeywords = useMemo(() => extractArchiveHotKeywords(issues, 6), [issues]);

  const filteredIssues = useMemo(
    () => issues.filter((issue) => issueMatchesArchiveQuery(issue, archiveQuery)),
    [issues, archiveQuery],
  );

  const activeIssue = useMemo<BriefingIssue | null>(() => {
    if (issues.length === 0) return null;
    if (selectedWeekKey) {
      const matched = issues.find((it) => it.week_key.toUpperCase() === selectedWeekKey);
      if (matched) return matched;
    }
    return issues[0];
  }, [issues, selectedWeekKey]);

  const audioSegments = useMemo<BriefingAudioSegment[]>(() => {
    if (!activeIssue) return [];
    return buildBriefingAudioScript(activeIssue);
  }, [activeIssue]);

  const estimatedAudioMinutes = useMemo(
    () => estimateBriefingAudioMinutes(audioSegments, audioRate),
    [audioSegments, audioRate],
  );

  const speechSupported = useMemo(
    () =>
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.speechSynthesis?.speak === 'function' &&
      typeof window.SpeechSynthesisUtterance !== 'undefined',
    [],
  );

  const stopAudioBriefing = useCallback(() => {
    audioSessionRef.current += 1;
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore browser cancel errors
      }
    }
    setAudioStatus('idle');
    setAudioSegmentIndex(0);
  }, []);

  const speakAudioFrom = useCallback(
    (segments: BriefingAudioSegment[], startIdx: number, rate: BriefingAudioRate) => {
      if (!speechSupported) {
        showToast('当前浏览器不支持原生语音播报，建议使用 Chrome / Edge / Safari', 'error');
        return;
      }
      if (segments.length === 0) return;

      const synth = window.speechSynthesis;
      audioSessionRef.current += 1;
      const sessionId = audioSessionRef.current;

      try {
        synth.cancel();
      } catch {
        // ignore cancel errors before fresh playback
      }

      const playSegment = (idx: number) => {
        if (audioSessionRef.current !== sessionId) return;
        if (idx >= segments.length) {
          setAudioStatus('idle');
          setAudioSegmentIndex(0);
          showToast('本期周刊语音简报播报完成', 'success');
          return;
        }

        setAudioSegmentIndex(idx);
        setAudioStatus('playing');

        const utterance = new window.SpeechSynthesisUtterance(segments[idx].text);
        utterance.lang = 'zh-CN';
        utterance.rate = rate;
        utterance.onend = () => {
          if (audioSessionRef.current === sessionId) {
            playSegment(idx + 1);
          }
        };
        utterance.onerror = (ev: Event) => {
          if (audioSessionRef.current !== sessionId) return;
          const errCode = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
          if (errCode === 'canceled' || errCode === 'interrupted') return;
          setAudioStatus('idle');
          setAudioSegmentIndex(0);
          showToast('语音播报意外中断，请重试', 'error');
        };

        synth.speak(utterance);
      };

      playSegment(Math.max(0, Math.min(startIdx, segments.length - 1)));
    },
    [speechSupported, showToast],
  );

  const handleToggleAudioBriefing = useCallback(() => {
    if (audioStatus === 'idle') {
      speakAudioFrom(audioSegments, 0, audioRate);
      return;
    }
    if (!speechSupported) return;
    if (audioStatus === 'playing') {
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore pause errors
      }
      setAudioStatus('paused');
      return;
    }
    try {
      window.speechSynthesis.resume();
    } catch {
      // ignore resume errors
    }
    setAudioStatus('playing');
  }, [audioStatus, audioSegments, audioRate, speakAudioFrom, speechSupported]);

  const handleChangeAudioRate = useCallback(
    (nextRate: BriefingAudioRate) => {
      setAudioRate(nextRate);
      if (audioStatus === 'playing') {
        speakAudioFrom(audioSegments, audioSegmentIndex, nextRate);
      }
    },
    [audioStatus, audioSegments, audioSegmentIndex, speakAudioFrom],
  );

  // 切换期次或组件卸载时自动停止语音播报，杜绝后台幽灵语音
  useEffect(() => {
    stopAudioBriefing();
    return () => {
      stopAudioBriefing();
    };
  }, [activeIssue?.week_key, stopAudioBriefing]);

  const activeIndex = useMemo(() => {
    if (!activeIssue) return -1;
    return issues.findIndex((it) => it.week_key === activeIssue.week_key);
  }, [issues, activeIssue]);

  // 切换期次时重置期次内局部筛选并同步 URL
  const handleSelectIssue = useCallback(
    (weekKey: string) => {
      const normalized = weekKey.trim().toUpperCase();
      setSelectedWeekKey(normalized);
      setActiveDomain('ALL');
      setActiveTag(null);
      setShowMarkdownPreview(false);
      const next = new URLSearchParams(searchParams);
      next.set('issue', normalized);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const siteOrigin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin.replace(/\/$/, '');
    }
    return 'https://blog.qianxi7988.me';
  }, []);

  const markdownDigest = useMemo(() => {
    if (!activeIssue) return '';
    return formatBriefingMarkdown(activeIssue, siteOrigin);
  }, [activeIssue, siteOrigin]);

  const imDigest = useMemo(() => {
    if (!activeIssue) return '';
    return formatBriefingImMessage(activeIssue, siteOrigin);
  }, [activeIssue, siteOrigin]);

  const emailHtmlDigest = useMemo(() => {
    if (!activeIssue) return '';
    return formatBriefingEmailHtml(activeIssue, siteOrigin);
  }, [activeIssue, siteOrigin]);

  const secondaryOriginals = useMemo(() => {
    if (!activeIssue) return [];
    const leadKey = activeIssue.lead_story?.item_key;
    const list = activeIssue.originals.filter((item) => item.item_key !== leadKey);
    if (!activeTag) return list;
    return list.filter((item) => itemMatchesTag(item, activeTag));
  }, [activeIssue, activeTag]);

  const filteredDomainHighlights = useMemo(() => {
    if (!activeIssue) return [];
    const groups = activeIssue.domain_highlights || [];
    const domainFiltered =
      activeDomain === 'ALL' ? groups : groups.filter((g) => g.domain === activeDomain);
    if (!activeTag) return domainFiltered;
    return domainFiltered
      .map((g) => ({
        ...g,
        items: g.items.filter((item) => itemMatchesTag(item, activeTag)),
      }))
      .filter((g) => g.items.length > 0);
  }, [activeIssue, activeDomain, activeTag]);

  const handleCopyMarkdown = useCallback(async () => {
    if (!markdownDigest || !activeIssue) return;
    const ok = await copyToClipboard(markdownDigest);
    if (ok) {
      setCopiedMd(true);
      showToast(`已复制第 #${activeIssue.issue_number} 期 Markdown 团队内参简报`, 'success');
      window.setTimeout(() => setCopiedMd(false), 2000);
    } else {
      showToast('剪贴板复制失败，请展开内参手动复制', 'error');
    }
  }, [markdownDigest, activeIssue, showToast]);

  const handleDownloadMarkdown = useCallback(() => {
    if (!markdownDigest || !activeIssue) return;
    const blob = new Blob([markdownDigest], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devlog-briefing-${activeIssue.week_key.toLowerCase()}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`已导出 devlog-briefing-${activeIssue.week_key.toLowerCase()}.md`, 'success');
  }, [markdownDigest, activeIssue, showToast]);

  const handleCopyImDigest = useCallback(async () => {
    if (!imDigest || !activeIssue) return;
    const ok = await copyToClipboard(imDigest);
    if (ok) {
      setCopiedIm(true);
      showToast(`已复制第 #${activeIssue.issue_number} 期团队 IM 晨报（飞书/Slack）`, 'success');
      window.setTimeout(() => setCopiedIm(false), 2000);
    } else {
      showToast('剪贴板复制失败，请检查浏览器权限后重试', 'error');
    }
  }, [imDigest, activeIssue, showToast]);

  const handleDownloadHtmlEmail = useCallback(() => {
    if (!emailHtmlDigest || !activeIssue) return;
    const filename = `devlog-briefing-${activeIssue.week_key.toLowerCase()}.html`;
    const blob = new Blob([emailHtmlDigest], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`已导出独立 HTML 邮件周刊 ${filename}`, 'success');
  }, [emailHtmlDigest, activeIssue, showToast]);

  const handleSubscribeSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const check = validateSubscriberEmail(emailInput);
      if (!check.valid) {
        const msg = check.error || '邮箱格式不正确';
        setSubscribeFeedback({ type: 'error', message: msg });
        showToast(msg, 'error');
        return;
      }

      setSubmittingEmail(true);
      setSubscribeFeedback(null);
      try {
        const res = await subscribe(check.normalized);
        const msg = res?.message || '订阅成功！确认邮件已发送，请查收。';
        setSubscribeFeedback({ type: 'success', message: msg });
        showToast(msg, 'success');
        setEmailInput('');
      } catch (err: any) {
        const detail =
          err?.response?.data?.detail ||
          err?.response?.data?.message ||
          err?.message ||
          '订阅请求失败，请稍后再试';
        const msg = typeof detail === 'string' ? detail : '邮箱校验失败，请检查邮箱格式';
        setSubscribeFeedback({ type: 'error', message: msg });
        showToast(msg, 'error');
      } finally {
        setSubmittingEmail(false);
      }
    },
    [emailInput, showToast],
  );

  // ==========================================================================
  // 以下区域允许早返回（上方已声明并调用全部 Hooks）
  // ==========================================================================

  if (loading && !data) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-4">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-4 w-4/5" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-3">
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
          <div className="lg:col-span-8 space-y-4">
            <Skeleton className="h-56 w-full rounded-2xl" />
            <Skeleton className="h-44 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <Newspaper className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          精读周刊卷宗暂时不可用
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">{error}</p>
        <button
          type="button"
          onClick={() => void loadIssues()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 text-sm font-medium hover:opacity-90 transition-opacity"
        >
          <RefreshCw className="w-4 h-4" />
          重新加载周刊
        </button>
      </div>
    );
  }

  const prevIssue = activeIndex >= 0 && activeIndex < issues.length - 1 ? issues[activeIndex + 1] : null;
  const nextIssue = activeIndex > 0 ? issues[activeIndex - 1] : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6 overflow-x-hidden">
      {/* 顶部社论报头 Masthead */}
      <header className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
        <div className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-5 sm:px-8 py-3 flex items-center justify-between gap-3 flex-wrap text-[11px] font-mono tracking-wider uppercase text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
            <Newspaper className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            DEVLOG PRESS · AI ENGINEERING BRIEFING
          </span>
          <div className="flex items-center gap-3 flex-wrap">
            <span>ISO WEEKLY CURATION</span>
            {summary && summary.total_issues > 0 && (
              <>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <span>共归档 <RollingNumber value={summary.total_issues} /> 期</span>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <span>90+ 殿堂 <RollingNumber value={summary.total_hall_of_fame_papers} /> 篇</span>
              </>
            )}
          </div>
        </div>

        <div className="px-5 sm:px-8 py-6 sm:py-7 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2.5 max-w-3xl min-w-0">
            <h1 className="text-2xl sm:text-3xl lg:text-[34px] font-bold tracking-tight text-slate-900 dark:text-slate-50 font-serif">
              AI 工程精读周刊与策展简报馆
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              每周自动从站内原创深度长文、反 Slop 高分前沿论文与社区焦点思辨中严选 Top 6~8 篇高信噪比精华成刊。
              无水文堆砌，面向一线算法与系统工程师，支持一键导出 Markdown 团队内参直发研发群。
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            <Link
              to="/digest"
              data-testid="jump-custom-digest"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
            >
              <Rss className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              自定义 RSS 订阅流
              <ArrowUpRight className="w-3.5 h-3.5 opacity-60" />
            </Link>
            {activeIssue && (
              <m.button
                type="button"
                whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                data-testid="copy-briefing-markdown"
                onClick={() => void handleCopyMarkdown()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 text-white dark:text-slate-950 text-xs font-semibold shadow-sm transition-colors"
              >
                <m.span key={copiedMd ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                  {copiedMd ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-800" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </m.span>
                {copiedMd ? '已复制内参简报' : '一键复制本期 Markdown 团队内参简报'}
              </m.button>
            )}
          </div>
        </div>
      </header>

      {/* 空状态处理 */}
      {!activeIssue ? (
        <section className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <BookOpen className="w-8 h-8 mx-auto text-slate-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            首期 AI 工程精读周刊正在编排中
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            站内发布原创文章或高分论文精读后，系统将按 ISO 自然周自动汇编成刊。你也可以先前往自定义 RSS 订阅流或留下邮箱订阅。
          </p>
        </section>
      ) : (
        <>
          {/* 移动端快捷期次横滑条（< lg 可见，杜绝 390px 挤压） */}
          <div className="lg:hidden -mx-1 px-1 overflow-x-auto pb-1">
            <div className="flex items-center gap-2 w-max">
              {issues.map((issue) => {
                const isSelected = issue.week_key === activeIssue.week_key;
                return (
                  <button
                    key={issue.week_key}
                    type="button"
                    data-select-issue-mobile={issue.week_key}
                    onClick={() => handleSelectIssue(issue.week_key)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-mono transition-colors shrink-0 ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400 font-semibold'
                        : 'bg-white text-slate-700 border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800'
                    }`}
                  >
                    #{issue.issue_number} · {issue.week_key}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 主体双栏：左卷宗目录 + 邮件订阅卡，右社论正刊 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* 左侧边栏：历史期次卷宗目录 + 邮件订阅卡片 */}
            <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-20 min-w-0">
              {/* 历史期次卷宗目录 */}
              <section
                aria-label="历史期次卷宗目录"
                className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden"
              >
                <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                    <h2 className="text-xs font-semibold tracking-wider uppercase text-slate-700 dark:text-slate-200">
                      历史期次卷宗目录
                    </h2>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    {archiveQuery.trim()
                      ? `命中 ${filteredIssues.length}/${issues.length} 期`
                      : `最近 ${issues.length} 期`}
                  </span>
                </div>

                {/* 跨期关键词 / 热词快速过滤 */}
                <div className="px-3.5 py-3 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/40 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      data-testid="archive-search-input"
                      value={archiveQuery}
                      onChange={(e) => setArchiveQuery(e.target.value)}
                      placeholder="跨期检索关键词 / 论文 / 热词..."
                      aria-label="跨期检索历史期次"
                      className="w-full rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 pl-8 pr-8 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                    />
                    {archiveQuery && (
                      <button
                        type="button"
                        data-testid="archive-search-clear"
                        aria-label="清空跨期检索"
                        onClick={() => setArchiveQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {archiveHotKeywords.length > 0 && (
                    <div
                      data-testid="archive-hot-keywords"
                      className="flex items-center gap-1.5 flex-wrap"
                    >
                      {archiveHotKeywords.map((kw) => {
                        const isActive =
                          archiveQuery.trim().toLowerCase() === kw.name.toLowerCase();
                        return (
                          <button
                            key={kw.name}
                            type="button"
                            data-archive-hotword={kw.name}
                            onClick={() =>
                              setArchiveQuery((prev) =>
                                prev.trim().toLowerCase() === kw.name.toLowerCase() ? '' : kw.name,
                              )
                            }
                            className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition-colors ${
                              isActive
                                ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-400'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80 hover:border-slate-400 dark:hover:border-slate-500'
                            }`}
                          >
                            #{kw.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[460px] overflow-y-auto">
                  {filteredIssues.length === 0 ? (
                    <div
                      data-testid="archive-search-empty"
                      className="px-4 py-8 text-center space-y-2"
                    >
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        未在历史卷宗中检索到包含「{archiveQuery.trim()}」的期次
                      </p>
                      <button
                        type="button"
                        onClick={() => setArchiveQuery('')}
                        className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        重置检索条件
                      </button>
                    </div>
                  ) : (
                    filteredIssues.map((issue) => {
                      const isSelected = issue.week_key === activeIssue.week_key;
                      return (
                        <button
                          key={issue.week_key}
                          type="button"
                          data-select-issue={issue.week_key}
                          onClick={() => handleSelectIssue(issue.week_key)}
                          className={`w-full text-left px-4 py-3.5 transition-colors flex flex-col gap-1.5 ${
                            isSelected
                              ? 'bg-amber-50/70 dark:bg-amber-500/10 border-l-2 border-l-amber-600 dark:border-l-amber-400'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 border-l-2 border-l-transparent'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs font-mono font-semibold ${
                                isSelected
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              第 #{issue.issue_number} 期 · {issue.week_key}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                              {issue.stats.curated_count} 篇
                            </span>
                          </div>

                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            {issue.date_range_label}
                          </div>

                          {issue.lead_story && (
                            <div className="text-xs text-slate-700 dark:text-slate-300 line-clamp-1 leading-snug">
                              {issue.lead_story.title}
                            </div>
                          )}

                          <div className="flex items-center gap-2 flex-wrap pt-0.5">
                            {issue.stats.hall_of_fame_count > 0 && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                <Award className="w-2.5 h-2.5" />
                                90+ × {issue.stats.hall_of_fame_count}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 font-mono">
                              {issue.stats.estimated_word_label}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>

              {/* ✉️ 邮件订阅每周精读周刊卡片 */}
              <section
                data-testid="briefing-subscribe-card"
                className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-gradient-to-b from-slate-50/90 to-white dark:from-slate-900 dark:to-slate-900/95 p-5 shadow-sm space-y-3.5"
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      邮件订阅每周精读周刊
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      每周一封高信噪比 AI 工程与论文精读简报，零垃圾推广，随时一键退订。
                    </p>
                  </div>
                </div>

                <form onSubmit={handleSubscribeSubmit} noValidate className="space-y-2.5">
                  <label htmlFor="briefing-subscribe-email" className="sr-only">
                    订阅邮箱地址
                  </label>
                  <input
                    id="briefing-subscribe-email"
                    data-testid="subscribe-email-input"
                    type="email"
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      if (subscribeFeedback) setSubscribeFeedback(null);
                    }}
                    placeholder="engineer@company.com"
                    autoComplete="email"
                    disabled={submittingEmail}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-amber-400/30 focus:border-slate-400 dark:focus:border-amber-400/60 transition-colors"
                  />
                  <button
                    type="submit"
                    data-testid="subscribe-submit-btn"
                    disabled={submittingEmail}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 text-white dark:text-slate-950 text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {submittingEmail ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        提交订阅中...
                      </>
                    ) : (
                      <>
                        <Mail className="w-3.5 h-3.5" />
                        免费订阅每周精读
                      </>
                    )}
                  </button>
                </form>

                {subscribeFeedback && (
                  <div
                    role="status"
                    data-testid="subscribe-feedback"
                    className={`rounded-xl px-3 py-2 text-xs flex items-start gap-2 ${
                      subscribeFeedback.type === 'success'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
                        : 'bg-rose-50 text-rose-700 border border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30'
                    }`}
                  >
                    {subscribeFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    ) : (
                      <X className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    )}
                    <span>{subscribeFeedback.message}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-400">偏爱 RSS 阅读器？</span>
                  <Link
                    to="/digest"
                    data-testid="sidebar-digest-link"
                    className="inline-flex items-center gap-1 font-medium text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    <Rss className="w-3 h-3" />
                    定制专属 RSS / OPML
                  </Link>
                </div>
              </section>
            </aside>

            {/* 右侧社论级数字周刊正刊 */}
            <main className="lg:col-span-8 space-y-6 min-w-0">
              {/* 期次头版刊头卡 */}
              <SpotlightCard as="article" className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
                <div className="p-5 sm:p-8 border-b border-slate-100 dark:border-slate-800 space-y-5">
                  {/* 期号 + 日期 + 严选比率 */}
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono font-bold bg-slate-900 text-white dark:bg-amber-400 dark:text-slate-950">
                        {activeIssue.issue_code}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-500 dark:text-slate-400">
                        <Calendar className="w-3.5 h-3.5" />
                        {activeIssue.date_range_label}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                      <Sparkles className="w-3 h-3" />
                      本周 <RollingNumber value={activeIssue.stats.total_published_in_week} /> 篇产出中严选{' '}
                      <RollingNumber value={activeIssue.stats.curated_count} /> 篇
                    </span>
                  </div>

                  {/* 刊名与导语 */}
                  <div className="space-y-2.5">
                    <h2
                      data-testid="active-issue-title"
                      className="text-xl sm:text-2xl lg:text-[26px] font-bold tracking-tight text-slate-900 dark:text-slate-50 font-serif leading-snug"
                    >
                      {activeIssue.title}
                    </h2>
                    <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeIssue.editorial_dek}
                    </p>
                  </div>

                  {/* 期次关键指标条 */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">总阅读字数估算</div>
                      <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                        {activeIssue.stats.estimated_word_label}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">通读预计耗时</div>
                      <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                        约 {activeIssue.stats.estimated_read_minutes} 分钟
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">90+ 殿堂精读</div>
                      <div className="text-sm font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                        {activeIssue.stats.hall_of_fame_count} 篇
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">严选平均质量分</div>
                      <div className="text-sm font-bold font-mono text-amber-700 dark:text-amber-400 mt-0.5 tabular-nums">
                        {activeIssue.stats.avg_review_score !== null &&
                        activeIssue.stats.avg_review_score !== undefined
                          ? `${activeIssue.stats.avg_review_score} / 100`
                          : '原创专刊'}
                      </div>
                    </div>
                  </div>

                  {/* 🎧 3 分钟语音晨报播客条（浏览器原生 speechSynthesis，零服务端成本） */}
                  <div
                    data-testid="briefing-audio-player"
                    className="rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-gradient-to-r from-amber-50/80 via-white to-slate-50/80 dark:from-amber-500/10 dark:via-slate-950/80 dark:to-slate-900 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                      <button
                        type="button"
                        data-testid="briefing-audio-play-btn"
                        disabled={audioSegments.length === 0}
                        onClick={handleToggleAudioBriefing}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 dark:bg-amber-400 dark:hover:bg-amber-300 text-white dark:text-slate-950 text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                      >
                        {audioStatus === 'playing' ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            暂停播报
                          </>
                        ) : audioStatus === 'paused' ? (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            继续播报
                          </>
                        ) : (
                          <>
                            <Headphones className="w-3.5 h-3.5" />
                            🎧 听本期周刊语音简报
                          </>
                        )}
                      </button>

                      {audioStatus !== 'idle' && (
                        <button
                          type="button"
                          data-testid="briefing-audio-stop-btn"
                          onClick={stopAudioBriefing}
                          aria-label="停止语音播报"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          停止
                        </button>
                      )}

                      <div
                        data-testid="briefing-audio-status"
                        className="flex items-center gap-1.5 text-[11.5px] text-slate-600 dark:text-slate-300 min-w-0"
                      >
                        <Volume2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            audioStatus === 'playing'
                              ? 'text-amber-600 dark:text-amber-400 animate-pulse'
                              : 'text-slate-400'
                          }`}
                        />
                        {audioStatus !== 'idle' && audioSegments[audioSegmentIndex] ? (
                          <span className="truncate">
                            {audioStatus === 'playing' ? '正在串播' : '已暂停'} ·{' '}
                            <strong className="font-semibold text-slate-800 dark:text-slate-100">
                              {audioSegments[audioSegmentIndex].label}
                            </strong>{' '}
                            <span className="font-mono text-[10.5px] text-slate-400">
                              ({audioSegmentIndex + 1}/{audioSegments.length})
                            </span>
                          </span>
                        ) : (
                          <span className="truncate">
                            3 分钟语音晨报 · 导语 + 镇刊结论 + 领域突破（约 {estimatedAudioMinutes}{' '}
                            分钟）
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 倍速切换 1.0x / 1.25x / 1.5x */}
                    <div
                      className="flex items-center gap-1 shrink-0"
                      role="group"
                      aria-label="语音播报倍速"
                    >
                      {BRIEFING_AUDIO_RATES.map((rate) => {
                        const active = audioRate === rate;
                        const label = rate === 1 ? '1.0x' : `${rate}x`;
                        return (
                          <button
                            key={rate}
                            type="button"
                            data-audio-rate={String(rate)}
                            onClick={() => handleChangeAudioRate(rate)}
                            className={`px-2 py-1 rounded-md text-[11px] font-mono tabular-nums transition-colors ${
                              active
                                ? 'bg-slate-900 text-white dark:bg-amber-400 dark:text-slate-950 font-semibold'
                                : 'bg-white/80 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:border-slate-400'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 内参导出工具条 */}
                  <div className="flex items-center justify-between gap-2.5 flex-wrap pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void handleCopyMarkdown()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-medium transition-colors"
                      >
                        {copiedMd ? <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        复制团队内参 Markdown
                      </button>
                      <button
                        type="button"
                        data-testid="toggle-markdown-preview"
                        onClick={() => setShowMarkdownPreview((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        {showMarkdownPreview ? '收起内参预览' : '预览内参文本'}
                      </button>
                      <button
                        type="button"
                        data-testid="download-briefing-markdown"
                        onClick={handleDownloadMarkdown}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        下载 .md
                      </button>
                      <m.button
                        type="button"
                        whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                        data-testid="copy-briefing-im"
                        onClick={() => void handleCopyImDigest()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 dark:border-sky-500/40 bg-sky-50/70 hover:bg-sky-100/80 dark:bg-sky-500/10 dark:hover:bg-sky-500/20 text-xs font-medium text-sky-700 dark:text-sky-300 transition-colors"
                      >
                        <m.span key={copiedIm ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                          {copiedIm ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <MessageSquare className="w-3.5 h-3.5" />
                          )}
                        </m.span>
                        {copiedIm ? '已复制 IM 晨报' : '💬 复制团队 IM 晨报 (飞书/Slack)'}
                      </m.button>
                      <button
                        type="button"
                        data-testid="download-briefing-html"
                        onClick={handleDownloadHtmlEmail}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-500/40 bg-emerald-50/70 hover:bg-emerald-100/80 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 text-xs font-medium text-emerald-700 dark:text-emerald-300 transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        📧 下载独立 HTML 邮件周刊
                      </button>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      可直接粘贴至飞书 / 企微 / Slack / Notion
                    </span>
                  </div>

                  {showMarkdownPreview && (
                    <div
                      data-testid="markdown-preview-box"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100 p-4 overflow-x-auto"
                    >
                      <pre className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words">
                        {markdownDigest}
                      </pre>
                    </div>
                  )}
                </div>

                {/* 正刊正文区 */}
                <div className="p-5 sm:p-8 space-y-9">
                  {/* 1. 🏆 本期镇刊深读（Lead Story） */}
                  {activeIssue.lead_story && (
                    <section aria-label="本期镇刊深读" className="space-y-3.5">
                      <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-700 dark:text-amber-400 font-semibold">
                        <Trophy className="w-4 h-4" />
                        <span>LEAD STORY · 本期镇刊深读</span>
                      </div>

                      <div
                        data-testid="lead-story-card"
                        className="rounded-2xl border border-amber-200/90 dark:border-amber-500/30 bg-gradient-to-br from-amber-50/60 via-white to-slate-50/60 dark:from-amber-500/10 dark:via-slate-900 dark:to-slate-950 p-5 sm:p-6 space-y-3.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                              {activeIssue.lead_story.editorial_badge}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                                DOMAIN_BADGE_STYLES[activeIssue.lead_story.domain] ||
                                'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                              }`}
                            >
                              {activeIssue.lead_story.category}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-xs font-mono text-slate-500 dark:text-slate-400">
                            <span>{formatBriefingWordsLabel(activeIssue.lead_story.word_count)}</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {activeIssue.lead_story.read_time_minutes} 分钟
                            </span>
                          </div>
                        </div>

                        <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-50 leading-snug font-serif">
                          <Link
                            to={activeIssue.lead_story.url}
                            className="hover:text-amber-700 dark:hover:text-amber-300 transition-colors"
                          >
                            {activeIssue.lead_story.title}
                          </Link>
                        </h3>

                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {activeIssue.lead_story.summary}
                        </p>

                        <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {activeIssue.lead_story.tags.slice(0, 4).map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded-md text-[11px] bg-white/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                          <Link
                            to={activeIssue.lead_story.url}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline"
                          >
                            阅读镇刊全文
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      </div>
                    </section>
                  )}

                  {/* 2. ✍️ 更多本周原创深读 */}
                  {secondaryOriginals.length > 0 && (
                    <section aria-label="本周原创深度长文" className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                        <h3 className="text-xs font-mono uppercase tracking-wider font-semibold text-indigo-700 dark:text-indigo-400 flex items-center gap-2">
                          <FileText className="w-4 h-4" />
                          ORIGINAL ESSAYS · 本周原创深读
                        </h3>
                        <span className="text-xs text-slate-400 font-mono">
                          {secondaryOriginals.length} 篇
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        {secondaryOriginals.map((art) => (
                          <div
                            key={art.item_key}
                            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-indigo-300 dark:hover:border-indigo-500/40 p-4 transition-colors space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                              <span className="font-medium text-indigo-700 dark:text-indigo-300">
                                {art.category}
                              </span>
                              <span className="font-mono text-slate-400">
                                {formatBriefingWordsLabel(art.word_count)} · {art.read_time_minutes} 分钟
                              </span>
                            </div>
                            <h4 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              <Link
                                to={art.url}
                                className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                              >
                                {art.title}
                              </Link>
                            </h4>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                              {art.summary}
                            </p>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* 3. 🔬 本周五大领域突破精选 */}
                  {activeIssue.domain_highlights.length > 0 && (
                    <section aria-label="本周五大领域突破精选" className="space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                        <div className="flex items-center gap-2">
                          <Flame className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                          <h3 className="text-xs font-mono uppercase tracking-wider font-semibold text-slate-800 dark:text-slate-200">
                            DOMAIN DISPATCHES · 本周五大领域突破精选
                          </h3>
                        </div>

                        {/* 领域切换 Filter Pills */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setActiveDomain('ALL')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                              activeDomain === 'ALL'
                                ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                            }`}
                          >
                            全部 ({activeIssue.frontier_picks.length})
                          </button>
                          {activeIssue.domain_highlights.map((g) => (
                            <button
                              key={g.domain}
                              type="button"
                              onClick={() => setActiveDomain(g.domain)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                                activeDomain === g.domain
                                  ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                              }`}
                            >
                              {g.domain} ({g.count})
                            </button>
                          ))}
                        </div>
                      </div>

                      {activeTag && (
                        <div className="flex items-center justify-between gap-2 rounded-xl bg-sky-50/80 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/30 px-3.5 py-2 text-xs text-sky-800 dark:text-sky-300">
                          <span className="inline-flex items-center gap-1.5">
                            <Filter className="w-3.5 h-3.5" />
                            当前按研究热词筛选：<strong>#{activeTag}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveTag(null)}
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            <X className="w-3 h-3" />
                            清除筛选
                          </button>
                        </div>
                      )}

                      {filteredDomainHighlights.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          当前筛选条件下暂无匹配篇目，点击上方「清除筛选」查看本期全部精选。
                        </div>
                      ) : (
                        <div className="space-y-6">
                          {filteredDomainHighlights.map((group) => (
                            <div key={group.domain} className="space-y-3">
                              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`px-2.5 py-0.5 rounded-full border text-xs font-semibold ${
                                      DOMAIN_BADGE_STYLES[group.domain] ||
                                      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {group.domain}
                                  </span>
                                  <span className="text-[11px] font-mono uppercase tracking-wide text-slate-400">
                                    {group.english_label}
                                  </span>
                                </div>
                                <span className="text-[11px] text-slate-400 hidden sm:inline">
                                  {group.tagline}
                                </span>
                              </div>

                              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/30">
                                {group.items.map((item) => (
                                  <div
                                    key={item.item_key}
                                    className="p-4 sm:p-4.5 hover:bg-slate-50/70 dark:hover:bg-slate-900/60 transition-colors space-y-2"
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <h4 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 leading-snug min-w-0">
                                        <Link
                                          to={item.url}
                                          className="hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                                        >
                                          {item.title}
                                        </Link>
                                      </h4>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        {item.is_hall_of_fame ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30">
                                            <Award className="w-3 h-3" />
                                            {item.review_score} 殿堂
                                          </span>
                                        ) : item.review_score ? (
                                          <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                            {item.review_score} 分
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>

                                    <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
                                      {item.summary}
                                    </p>

                                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1 text-[11px] text-slate-400">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        {item.series_title && (
                                          <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300 font-medium">
                                            专栏 · {item.series_title}
                                          </span>
                                        )}
                                        {item.topic_tag && (
                                          <span className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-400">
                                            <Hash className="w-3 h-3" />
                                            {item.topic_tag}
                                          </span>
                                        )}
                                        <span className="font-mono">
                                          {formatBriefingWordsLabel(item.word_count)} · {item.read_time_minutes} 分钟
                                        </span>
                                      </div>

                                      <Link
                                        to={item.url}
                                        className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400"
                                      >
                                        精读原文
                                        <ArrowUpRight className="w-3 h-3" />
                                      </Link>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {/* 4. 💬 焦点思辨与社区热议 */}
                  {activeIssue.forum_discussions.length > 0 && (
                    <section aria-label="焦点思辨与社区热议" className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                        <h3 className="text-xs font-mono uppercase tracking-wider font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          COMMUNITY DEBATES · 焦点思辨与社区热议
                        </h3>
                        <Link
                          to="/forum"
                          className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
                        >
                          进入技术论坛 →
                        </Link>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {activeIssue.forum_discussions.map((th) => (
                          <Link
                            key={th.id}
                            to={th.url}
                            className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-emerald-300 dark:hover:border-emerald-500/40 p-4 transition-colors flex flex-col justify-between gap-3"
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                                <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium">
                                  {th.category}
                                </span>
                                {th.is_solved && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 font-medium">
                                    已沉淀结论
                                  </span>
                                )}
                              </div>
                              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors leading-snug line-clamp-2">
                                {th.title}
                              </h4>
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                              <span>{th.author_nickname}</span>
                              <div className="flex items-center gap-2.5">
                                <span className="inline-flex items-center gap-1">
                                  <MessageSquare className="w-3 h-3" />
                                  {th.reply_count}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <ThumbsUp className="w-3 h-3" />
                                  {th.like_count}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Eye className="w-3 h-3" />
                                  {th.view_count}
                                </span>
                              </div>
                            </div>
                          </Link>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* 5. 📊 本周研究热词云（Top Tags） */}
                  {activeIssue.top_tags.length > 0 && (
                    <section aria-label="本周研究热词云" className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                        <h3 className="text-xs font-mono uppercase tracking-wider font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                          <TagIcon className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                          RESEARCH SIGNAL CLOUD · 本周研究热词云
                        </h3>
                        <span className="text-[11px] text-slate-400">点击热词可在当期内即时筛选</span>
                      </div>

                      <div data-testid="top-tags-cloud" className="flex items-center gap-2 flex-wrap">
                        {activeIssue.top_tags.map((t) => {
                          const isSelected = activeTag === t.name;
                          return (
                            <button
                              key={t.name}
                              type="button"
                              data-tag-pill={t.name}
                              onClick={() => setActiveTag((prev) => (prev === t.name ? null : t.name))}
                              className={`inline-flex items-center gap-1.5 rounded-full border transition-colors ${getTagCloudClass(
                                t.weight,
                                isSelected,
                              )}`}
                            >
                              <span>#{t.name}</span>
                              <span className="opacity-60 font-mono text-[10px]">{t.count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>

                {/* 刊尾翻期导航 */}
                <footer className="px-5 sm:px-8 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 flex items-center justify-between gap-3 flex-wrap">
                  {prevIssue ? (
                    <button
                      type="button"
                      onClick={() => handleSelectIssue(prevIssue.week_key)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      上一期：第 #{prevIssue.issue_number} 期 ({prevIssue.week_key})
                    </button>
                  ) : (
                    <span className="text-xs text-slate-400">已到达最早一期归档</span>
                  )}

                  {nextIssue ? (
                    <button
                      type="button"
                      onClick={() => handleSelectIssue(nextIssue.week_key)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
                    >
                      下一期：第 #{nextIssue.issue_number} 期 ({nextIssue.week_key})
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="text-xs font-mono text-amber-700 dark:text-amber-400">
                      当前为最新一期
                    </span>
                  )}
                </footer>
              </SpotlightCard>
            </main>
          </div>
        </>
      )}
    </div>
  );
};

export default WeeklyBriefings;
