import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Check,
  Code,
  Code2,
  Eye,
  Filter,
  Flame,
  Link2,
  PencilLine,
  Quote,
  RotateCcw,
  ShieldCheck,
  Sigma,
  Sparkles,
} from 'lucide-react';
import { Icons } from './Icons';
import MarkdownContent from './MarkdownContent';
import { useToast } from './Toast';
import { copyToClipboard } from '../utils/helpers';
import {
  Comment,
  getHotspotComments,
  likeComment,
  reportComment,
  submitHotspotComment,
} from '../api/comments';

export interface HotspotCommentsProps {
  hotspotId: number;
  hotspotTitle: string;
}

export type CommentIntentId = 'perspective' | 'repro' | 'boundary' | 'formula';
export type PeerReviewIntentId = 'repro' | 'derivation' | 'baseline' | 'engineering';
export type CommentSortMode = 'latest' | 'oldest' | 'hot';
export type CommentIntentFilter = 'all' | PeerReviewIntentId;
export type MarkdownSnippetKind = 'inline-code' | 'code-block' | 'quote' | 'formula';

const NOOP_TOAST = (_message: string, _type?: 'success' | 'error' | 'info') => {};

function useSafeToast(): (message: string, type?: 'success' | 'error' | 'info') => void {
  try {
    return useToast().showToast;
  } catch {
    return NOOP_TOAST;
  }
}

export interface CommentIntentTag {
  id: CommentIntentId;
  emoji: string;
  label: string;
  marker: string;
  hint: string;
  pillActiveClass: string;
  badgeClass: string;
}

export interface PeerReviewIntentPill {
  id: PeerReviewIntentId;
  canonicalId: CommentIntentId;
  emoji: string;
  label: string;
  marker: string;
  hint: string;
  pillActiveClass: string;
  badgeClass: string;
}

export interface FeynmanIcebreakerTemplate {
  id: 'challenge-assumption' | 'vram-bottleneck' | 'deployment-boundary';
  title: string;
  subtitle: string;
  emoji: string;
  intentId: PeerReviewIntentId;
  buildContent: (hotspotTitle: string) => string;
}

export const COMMENT_INTENT_TAGS: readonly CommentIntentTag[] = [
  {
    id: 'perspective',
    emoji: '💡',
    label: '补充视角',
    marker: '[💡 补充视角]',
    hint: '补充行业案例、延伸论文或工程实践视角',
    pillActiveClass:
      'border-amber-400 bg-amber-50 text-amber-800 shadow-xs dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-200',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-200',
  },
  {
    id: 'repro',
    emoji: '🧪',
    label: '复现反馈',
    marker: '[🧪 复现反馈]',
    hint: '分享复现环境、实测指标或踩坑记录',
    pillActiveClass:
      'border-emerald-400 bg-emerald-50 text-emerald-800 shadow-xs dark:border-emerald-500/60 dark:bg-emerald-500/15 dark:text-emerald-200',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-200',
  },
  {
    id: 'boundary',
    emoji: '🔍',
    label: '边界/勘误探讨',
    marker: '[🔍 边界/勘误探讨]',
    hint: '探讨适用边界、反例条件或指出文中细节勘误',
    pillActiveClass:
      'border-rose-400 bg-rose-50 text-rose-800 shadow-xs dark:border-rose-500/60 dark:bg-rose-500/15 dark:text-rose-200',
    badgeClass:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-200',
  },
  {
    id: 'formula',
    emoji: '❓',
    label: '公式/细节追问',
    marker: '[❓ 公式/细节追问]',
    hint: '追问推导步骤、符号假设或算法实现细节（支持 $LaTeX$）',
    pillActiveClass:
      'border-indigo-400 bg-indigo-50 text-indigo-800 shadow-xs dark:border-indigo-500/60 dark:bg-indigo-500/15 dark:text-indigo-200',
    badgeClass:
      'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-200',
  },
] as const;

export const PEER_REVIEW_INTENT_PILLS: readonly PeerReviewIntentPill[] = [
  {
    id: 'repro',
    canonicalId: 'repro',
    emoji: '🧪',
    label: '复现反馈',
    marker: '[🧪 复现反馈]',
    hint: '分享复现环境、显存/吞吐实测指标或踩坑记录',
    pillActiveClass:
      'border-emerald-400 bg-emerald-50 text-emerald-800 shadow-xs dark:border-emerald-500/60 dark:bg-emerald-500/15 dark:text-emerald-200',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-200',
  },
  {
    id: 'derivation',
    canonicalId: 'formula',
    emoji: '❓',
    label: '推导追问',
    marker: '[❓ 推导追问]',
    hint: '追问公式推导步骤、符号假设或理论边界（支持 $LaTeX$）',
    pillActiveClass:
      'border-indigo-400 bg-indigo-50 text-indigo-800 shadow-xs dark:border-indigo-500/60 dark:bg-indigo-500/15 dark:text-indigo-200',
    badgeClass:
      'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-200',
  },
  {
    id: 'baseline',
    canonicalId: 'boundary',
    emoji: '⚖️',
    label: '基线对比',
    marker: '[⚖️ 基线对比]',
    hint: '质疑实验公平性、对比主流基线或补充反例边界',
    pillActiveClass:
      'border-rose-400 bg-rose-50 text-rose-800 shadow-xs dark:border-rose-500/60 dark:bg-rose-500/15 dark:text-rose-200',
    badgeClass:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-200',
  },
  {
    id: 'engineering',
    canonicalId: 'perspective',
    emoji: '💡',
    label: '工程补充',
    marker: '[💡 工程补充]',
    hint: '补充生产落地经验、算子优化思路或延伸论文视角',
    pillActiveClass:
      'border-amber-400 bg-amber-50 text-amber-800 shadow-xs dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-200',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-200',
  },
] as const;

export const FEYNMAN_ICEBREAKER_TEMPLATES: readonly FeynmanIcebreakerTemplate[] = [
  {
    id: 'challenge-assumption',
    title: '质疑实验假设',
    subtitle: '核查基线公平性与消融变量',
    emoji: '⚖️',
    intentId: 'baseline',
    buildContent: (hotspotTitle: string) =>
      `针对《${hotspotTitle}》的实验假设，有两点想与大家探讨：\n- **基线对齐**：对比方案是否在相同的算力预算与上下文长度下评测？\n- **增益归因**：核心指标提升主要来自架构创新，还是数据配比/超参调优？`,
  },
  {
    id: 'vram-bottleneck',
    title: '探讨显存瓶颈',
    subtitle: '评估长序列 KV Cache 与量化开销',
    emoji: '🧪',
    intentId: 'repro',
    buildContent: (hotspotTitle: string) =>
      `关于《${hotspotTitle}》在真实硬件上的显存与吞吐表现：\n- **显存峰值**：在 \`batch_size=8\`、长上下文场景下，KV Cache 与激活值占用是否成为瓶颈？\n- **精度权衡**：启用 \`BF16\` / \`FP8\` 后，实测吞吐提升与精度回落大概在什么区间？`,
  },
  {
    id: 'deployment-boundary',
    title: '追问落地边界',
    subtitle: '讨论分布偏移与工程维护权衡',
    emoji: '❓',
    intentId: 'derivation',
    buildContent: (hotspotTitle: string) =>
      `想进一步追问《${hotspotTitle}》在生产落地中的边界条件：\n- **失效前提**：在分布偏移或低资源条件下，文中的关键结论（如复杂度 $O(N)$）是否依然成立？\n- **工程取舍**：相比当前成熟基线，落地该方案引入的额外推理延迟或维护成本在哪？`,
  },
] as const;

const INTENT_BY_ID = new Map<CommentIntentId, CommentIntentTag>(
  COMMENT_INTENT_TAGS.map((tag) => [tag.id, tag]),
);

const PEER_PILL_BY_ID = new Map<PeerReviewIntentId, PeerReviewIntentPill>(
  PEER_REVIEW_INTENT_PILLS.map((pill) => [pill.id, pill]),
);

const CANONICAL_TO_PEER_ID: Record<CommentIntentId, PeerReviewIntentId> = {
  repro: 'repro',
  formula: 'derivation',
  boundary: 'baseline',
  perspective: 'engineering',
};

const INTENT_BY_LABEL = new Map<string, CommentIntentTag>([
  ...COMMENT_INTENT_TAGS.map((tag): [string, CommentIntentTag] => [tag.label, tag]),
  ...PEER_REVIEW_INTENT_PILLS.map((pill): [string, CommentIntentTag] => [
    pill.label,
    {
      id: pill.canonicalId,
      emoji: pill.emoji,
      label: pill.label,
      marker: pill.marker,
      hint: pill.hint,
      pillActiveClass: pill.pillActiveClass,
      badgeClass: pill.badgeClass,
    },
  ]),
]);

const INTENT_PREFIX_RE =
  /^\s*\[(?:(?:💡|🧪|🔍|❓|⚖️)\s*)?(补充视角|复现反馈|边界\/勘误探讨|公式\/细节追问|推导追问|基线对比|工程补充)\](?:[ \t]*\r?\n|[ \t]+|$)/;

/**
 * 解析评论正文头部的极客探讨意图标记，返回命中的规范徽章对象与剥离标记后的正文。
 */
export const parseCommentIntent = (
  rawContent: string,
): { intent: CommentIntentTag | null; body: string } => {
  const source = rawContent || '';
  const match = INTENT_PREFIX_RE.exec(source);
  if (!match) {
    return { intent: null, body: source };
  }
  const intent = INTENT_BY_LABEL.get(match[1]) ?? null;
  if (!intent) {
    return { intent: null, body: source };
  }
  return {
    intent,
    body: source.slice(match[0].length),
  };
};

/**
 * 将所选探讨意图标签规范地拼接到提交正文头部（自动去重避免重复前缀）。
 */
export const composeCommentWithIntent = (
  rawContent: string,
  intentId: CommentIntentId | null,
): string => {
  const trimmed = rawContent.trim();
  if (!trimmed) return '';
  if (!intentId) return trimmed;
  const tag = INTENT_BY_ID.get(intentId);
  if (!tag) return trimmed;
  const { body } = parseCommentIntent(trimmed);
  const cleanBody = body.trim();
  return cleanBody ? `${tag.marker}\n${cleanBody}` : tag.marker;
};

/**
 * 将 Wave 20 同行评议意图胶囊规范拼接到提交正文头部（自动去重避免重复前缀）。
 */
export const composeCommentWithPeerIntent = (
  rawContent: string,
  peerIntentId: PeerReviewIntentId | null,
): string => {
  const trimmed = rawContent.trim();
  if (!trimmed) return '';
  if (!peerIntentId) return trimmed;
  const pill = PEER_PILL_BY_ID.get(peerIntentId);
  if (!pill) return trimmed;
  const { body } = parseCommentIntent(trimmed);
  const cleanBody = body.trim();
  return cleanBody ? `${pill.marker}\n${cleanBody}` : pill.marker;
};

/**
 * 向评论草稿头部插入或替换规范同行评议意图前缀（纯函数，防止重复前缀）。
 */
export const insertIntentPrefix = (
  rawContent: string,
  peerIntentId: PeerReviewIntentId,
): string => {
  const pill = PEER_PILL_BY_ID.get(peerIntentId);
  if (!pill) return rawContent;
  const { body } = parseCommentIntent(rawContent || '');
  const cleanBody = body.trim();
  return cleanBody ? `${pill.marker}\n${cleanBody}` : `${pill.marker} `;
};

/**
 * 将解析后的意图对象映射至 Wave 20 筛选桶 ID。
 */
export const getCommentPeerIntentId = (
  comment: Pick<Comment, 'content'>,
): PeerReviewIntentId | null => {
  const { intent } = parseCommentIntent(comment.content);
  if (!intent) return null;
  return CANONICAL_TO_PEER_ID[intent.id] ?? null;
};

const CODE_OR_FORMULA_RE =
  /```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]+?\$\$|\$(?!\s)(?!\d+(?:\.\d+)?\b)(?:[^$\n\u4e00-\u9fff]*[A-Za-z\\_=^<>+*()[\]{}][^$\n\u4e00-\u9fff]*)(?<!\s)\$/;

/**
 * 判断单条评论正文是否包含代码块、行内代码或 LaTeX 公式。
 */
export const commentHasCodeOrFormula = (comment: Pick<Comment, 'content'>): boolean =>
  CODE_OR_FORMULA_RE.test(comment.content || '');

const commentTreeMatches = (
  comment: Comment,
  predicate: (node: Comment) => boolean,
): boolean => {
  if (predicate(comment)) return true;
  if (!comment.replies?.length) return false;
  return comment.replies.some((reply) => commentTreeMatches(reply, predicate));
};

/**
 * 按同行评议意图与「含代码/公式」条件筛选主讨论列表（纯函数，不修改原数组）。
 */
export const filterComments = (
  items: Comment[],
  options: {
    intent?: CommentIntentFilter;
    onlyCodeOrFormula?: boolean;
  },
): Comment[] => {
  const targetIntent = options.intent ?? 'all';
  const onlyTech = Boolean(options.onlyCodeOrFormula);

  if (targetIntent === 'all' && !onlyTech) {
    return [...items];
  }

  return items.filter((item) => {
    const matchesIntent =
      targetIntent === 'all' ||
      commentTreeMatches(item, (node) => getCommentPeerIntentId(node) === targetIntent);
    const matchesTech = !onlyTech || commentTreeMatches(item, commentHasCodeOrFormula);
    return matchesIntent && matchesTech;
  });
};

/**
 * 判断评论是否为站长/管理员官方认证回复。
 */
export const isCommentSiteAuthor = (comment: Pick<Comment, 'is_admin_reply'>): boolean =>
  Boolean(comment.is_admin_reply);

const toTimestamp = (value?: string): number => {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * 评论列表前端即时排序（纯函数，不修改原数组）：
 * - hot: 按点赞数降序，同赞按发布时间降序、ID 降序
 * - latest: 按发布时间降序，同时刻按 ID 降序
 * - oldest: 按发布时间升序，同时刻按 ID 升序
 */
export const sortComments = (items: Comment[], mode: CommentSortMode): Comment[] => {
  const copy = [...items];
  copy.sort((a, b) => {
    if (mode === 'hot') {
      const likeDiff = (b.like_count || 0) - (a.like_count || 0);
      if (likeDiff !== 0) return likeDiff;
    }
    const timeDiff = toTimestamp(b.created_at) - toTimestamp(a.created_at);
    if (mode === 'oldest') {
      if (timeDiff !== 0) return -timeDiff;
      return a.id - b.id;
    }
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });
  return copy;
};

/**
 * 生成单条评论的永久锚点链接（保留原路径与查询参数，规范替换为 #comment-{id}）。
 */
export const buildCommentAnchorUrl = (commentId: number, currentHref?: string): string => {
  const raw =
    currentHref ?? (typeof window !== 'undefined' && window.location ? window.location.href : '');
  const base = raw.split('#')[0];
  return `${base}#comment-${commentId}`;
};

/**
 * 向 Markdown 文本指定选区插入行内代码 / 代码块 / 引用 / 公式片段，并返回新文本与光标区间。
 */
export const insertMarkdownSnippet = (
  value: string,
  start: number,
  end: number,
  kind: MarkdownSnippetKind,
): { nextValue: string; selectionStart: number; selectionEnd: number } => {
  const safeStart = Math.max(0, Math.min(start, value.length));
  const safeEnd = Math.max(safeStart, Math.min(end, value.length));
  const selected = value.slice(safeStart, safeEnd);

  if (kind === 'inline-code') {
    const inner = selected || 'code';
    const inserted = `\`${inner}\``;
    return {
      nextValue: value.slice(0, safeStart) + inserted + value.slice(safeEnd),
      selectionStart: safeStart + 1,
      selectionEnd: safeStart + 1 + inner.length,
    };
  }

  if (kind === 'formula') {
    const inner = selected || '\\mathcal{L}(\\theta)';
    const inserted = `$${inner}$`;
    return {
      nextValue: value.slice(0, safeStart) + inserted + value.slice(safeEnd),
      selectionStart: safeStart + 1,
      selectionEnd: safeStart + 1 + inner.length,
    };
  }

  if (kind === 'code-block') {
    const inner = selected || '# 粘贴复现片段或输出';
    const needLeadingNl = safeStart > 0 && value[safeStart - 1] !== '\n';
    const prefix = `${needLeadingNl ? '\n' : ''}\`\`\`python\n`;
    const suffix = '\n```\n';
    const inserted = `${prefix}${inner}${suffix}`;
    return {
      nextValue: value.slice(0, safeStart) + inserted + value.slice(safeEnd),
      selectionStart: safeStart + prefix.length,
      selectionEnd: safeStart + prefix.length + inner.length,
    };
  }

  // quote
  const body = selected
    ? selected
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    : '> 引用原文或关键结论';
  const needLeadingNl = safeStart > 0 && value[safeStart - 1] !== '\n';
  const prefix = needLeadingNl ? '\n' : '';
  const inserted = `${prefix}${body}`;
  const caret = safeStart + inserted.length;
  return {
    nextValue: value.slice(0, safeStart) + inserted + value.slice(safeEnd),
    selectionStart: selected ? caret : safeStart + prefix.length + 2,
    selectionEnd: caret,
  };
};

const countAllComments = (items: Comment[]): number =>
  items.reduce((total, item) => total + 1 + countAllComments(item.replies || []), 0);

const updateCommentTree = (
  items: Comment[],
  commentId: number,
  updater: (comment: Comment) => Comment,
): Comment[] =>
  items.map((item) => {
    if (item.id === commentId) return updater(item);
    if (item.replies?.length) {
      return { ...item, replies: updateCommentTree(item.replies, commentId, updater) };
    }
    return item;
  });

const getDisplayName = (comment: Comment) => {
  if (isCommentSiteAuthor(comment)) {
    return comment.admin_display_name?.trim() || '作者';
  }
  return comment.nickname?.trim() || '匿名读者';
};

const avatarFallback = (comment: Comment) =>
  `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(getDisplayName(comment))}`;

interface FeedbackBanner {
  type: 'success' | 'error' | 'info';
  message: string;
}

const HotspotComments: React.FC<HotspotCommentsProps> = ({ hotspotId, hotspotTitle }) => {
  const showToast = useSafeToast();
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [content, setContent] = useState('');
  const [selectedIntent, setSelectedIntent] = useState<PeerReviewIntentId | null>(null);
  const [editorTab, setEditorTab] = useState<'edit' | 'preview'>('edit');
  const [sortMode, setSortMode] = useState<CommentSortMode>('latest');
  const [intentFilter, setIntentFilter] = useState<CommentIntentFilter>('all');
  const [onlyCodeOrFormula, setOnlyCodeOrFormula] = useState(false);
  const [replyingTo, setReplyingTo] = useState<number | null>(null);
  const [replyNickname, setReplyNickname] = useState('');
  const [replyEmail, setReplyEmail] = useState('');
  const [replyContent, setReplyContent] = useState('');
  const [replyPreview, setReplyPreview] = useState(false);
  const [likedComments, setLikedComments] = useState<Set<number>>(new Set());
  const [reportingComment, setReportingComment] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportDescription, setReportDescription] = useState('');
  const [copiedAnchorId, setCopiedAnchorId] = useState<number | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);
  const [error, setError] = useState('');

  const rootTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const anchorTimerRef = useRef<number | null>(null);

  const totalComments = useMemo(() => countAllComments(comments), [comments]);
  const intentCounts = useMemo(() => {
    const counts: Record<PeerReviewIntentId, number> = {
      repro: 0,
      derivation: 0,
      baseline: 0,
      engineering: 0,
    };
    let techCount = 0;
    for (const item of comments) {
      for (const pill of PEER_REVIEW_INTENT_PILLS) {
        if (commentTreeMatches(item, (node) => getCommentPeerIntentId(node) === pill.id)) {
          counts[pill.id] += 1;
        }
      }
      if (commentTreeMatches(item, commentHasCodeOrFormula)) {
        techCount += 1;
      }
    }
    return { byIntent: counts, techCount };
  }, [comments]);

  const filteredComments = useMemo(
    () =>
      filterComments(comments, {
        intent: intentFilter,
        onlyCodeOrFormula,
      }),
    [comments, intentFilter, onlyCodeOrFormula],
  );
  const sortedComments = useMemo(
    () => sortComments(filteredComments, sortMode),
    [filteredComments, sortMode],
  );
  const activeIntentTag = useMemo(
    () => (selectedIntent ? PEER_PILL_BY_ID.get(selectedIntent) ?? null : null),
    [selectedIntent],
  );
  const previewModel = useMemo(() => {
    const composed = composeCommentWithPeerIntent(content, selectedIntent);
    return parseCommentIntent(composed);
  }, [content, selectedIntent]);

  const hasActiveFilters = intentFilter !== 'all' || onlyCodeOrFormula;

  const showFeedback = useCallback(
    (message: string, type: FeedbackBanner['type'] = 'info') => {
      showToast(message, type);
      setFeedback({ message, type });
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      feedbackTimerRef.current = window.setTimeout(() => {
        setFeedback(null);
      }, 3200);
    },
    [showToast],
  );

  const loadComments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await getHotspotComments(hotspotId);
      setComments(response || []);
    } catch (loadError) {
      console.error('获取热点评论失败:', loadError);
      setComments([]);
      setError('评论加载失败，请稍后重试。');
    } finally {
      setLoading(false);
    }
  }, [hotspotId]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      if (anchorTimerRef.current !== null) window.clearTimeout(anchorTimerRef.current);
    };
  }, []);

  // 支持携带 #comment-{id} 锚点访问时自动高亮定位
  useEffect(() => {
    if (loading || comments.length === 0 || typeof window === 'undefined') return;
    const match = /^#comment-(\d+)$/.exec(window.location.hash || '');
    if (!match) return;
    const targetId = Number(match[1]);
    if (!Number.isFinite(targetId)) return;
    const el = document.getElementById(`comment-${targetId}`);
    if (el) {
      setHighlightedCommentId(targetId);
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [loading, comments.length]);

  const handleQuickInsert = useCallback(
    (kind: MarkdownSnippetKind) => {
      const el = rootTextareaRef.current;
      const start = el ? el.selectionStart ?? content.length : content.length;
      const end = el ? el.selectionEnd ?? content.length : content.length;
      const { nextValue, selectionStart, selectionEnd } = insertMarkdownSnippet(
        content,
        start,
        end,
        kind,
      );
      setContent(nextValue);
      if (editorTab !== 'edit') {
        setEditorTab('edit');
      }
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          const target = rootTextareaRef.current;
          if (!target) return;
          target.focus();
          target.setSelectionRange(selectionStart, selectionEnd);
        });
      }
    },
    [content, editorTab],
  );

  const handleRootContentChange = useCallback(
    (nextVal: string) => {
      setContent(nextVal);
      // 划词引用 toolbar 会直接往首 textarea 注入内容；若当前在预览态，自动切回编辑态方便补充观点
      if (editorTab === 'preview') {
        setEditorTab('edit');
      }
    },
    [editorTab],
  );

  const handleApplyIcebreaker = useCallback(
    (template: FeynmanIcebreakerTemplate) => {
      const generated = template.buildContent(hotspotTitle);
      setSelectedIntent(template.intentId);
      setContent(generated);
      setEditorTab('edit');
      showFeedback(`已填入「${template.title}」费曼研讨模板，可按需修改后发布`, 'info');
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          const target = rootTextareaRef.current;
          if (!target) return;
          target.focus();
          if (typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
          target.setSelectionRange(generated.length, generated.length);
        });
      }
    },
    [hotspotTitle, showFeedback],
  );

  const handleSubmitRoot = async () => {
    const composed = composeCommentWithPeerIntent(content, selectedIntent);
    const { body } = parseCommentIntent(composed);
    if (!content.trim() || !body.trim()) {
      showFeedback('请填写评论内容后再发布', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await submitHotspotComment(hotspotId, {
        nickname: nickname.trim() || undefined,
        email: email.trim() || undefined,
        content: composed,
      });
      setContent('');
      setSelectedIntent(null);
      setEditorTab('edit');
      showFeedback('评论发布成功', 'success');
      await loadComments();
    } catch (submitError) {
      console.error('提交热点评论失败:', submitError);
      showFeedback('提交失败，请稍后重试', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReply = async (parentId: number) => {
    if (!replyContent.trim()) {
      showFeedback('请填写回复内容', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await submitHotspotComment(hotspotId, {
        nickname: replyNickname.trim() || undefined,
        email: replyEmail.trim() || undefined,
        content: replyContent.trim(),
        parent_id: parentId,
      });
      setReplyingTo(null);
      setReplyContent('');
      setReplyNickname('');
      setReplyEmail('');
      setReplyPreview(false);
      showFeedback('回复已发送', 'success');
      await loadComments();
    } catch (submitError) {
      console.error('提交热点回复失败:', submitError);
      showFeedback('回复失败，请稍后重试', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLike = async (commentId: number) => {
    try {
      const response = await likeComment(commentId);
      setComments((prev) =>
        updateCommentTree(prev, commentId, (comment) => ({
          ...comment,
          like_count: response.like_count,
        })),
      );
      setLikedComments((prev) => {
        const next = new Set(prev);
        if (response.liked) next.add(commentId);
        else next.delete(commentId);
        return next;
      });
    } catch (likeError) {
      console.error('点赞热点评论失败:', likeError);
      showFeedback('点赞失败，请稍后重试', 'error');
    }
  };

  const handleCopyAnchor = async (commentId: number) => {
    const anchorUrl = buildCommentAnchorUrl(commentId);
    const ok = await copyToClipboard(anchorUrl);
    if (ok) {
      setCopiedAnchorId(commentId);
      setHighlightedCommentId(commentId);
      if (anchorTimerRef.current !== null) {
        window.clearTimeout(anchorTimerRef.current);
      }
      anchorTimerRef.current = window.setTimeout(() => {
        setCopiedAnchorId(null);
      }, 2000);
      showFeedback(`已复制评论锚点链接 #comment-${commentId}`, 'success');
    } else {
      showFeedback('复制失败，请手动复制地址栏链接', 'error');
    }
  };

  const handleReport = async (commentId: number) => {
    if (!reportReason.trim()) {
      showFeedback('请填写举报原因', 'error');
      return;
    }

    try {
      await reportComment(commentId, {
        reason: reportReason.trim(),
        description: reportDescription.trim() || undefined,
      });
      setReportingComment(null);
      setReportReason('');
      setReportDescription('');
      showFeedback('举报已提交，感谢共同维护讨论质量', 'success');
    } catch (reportError) {
      console.error('举报热点评论失败:', reportError);
      showFeedback('举报失败，请稍后重试', 'error');
    }
  };

  const renderComment = (comment: Comment, depth = 0): React.ReactNode => {
    const isReplying = replyingTo === comment.id;
    const isReporting = reportingComment === comment.id;
    const replies = comment.replies || [];
    const displayName = getDisplayName(comment);
    const isSiteAuthor = isCommentSiteAuthor(comment);
    const isCopied = copiedAnchorId === comment.id;
    const isHighlighted = highlightedCommentId === comment.id;
    const { intent, body } = parseCommentIntent(comment.content);

    return (
      <div
        key={comment.id}
        id={`comment-${comment.id}`}
        data-comment-id={comment.id}
        className={`scroll-mt-24 rounded-2xl border transition-colors ${
          isHighlighted
            ? 'border-primary-400 ring-2 ring-primary-500/20 dark:border-primary-400/70'
            : isSiteAuthor
              ? 'border-primary-200/90 dark:border-primary-500/40'
              : 'border-slate-200/80 dark:border-slate-700'
        } ${
          isSiteAuthor
            ? 'bg-primary-50/30 dark:bg-primary-950/20'
            : 'bg-white dark:bg-slate-800'
        } shadow-sm ${depth > 0 ? 'ml-3 sm:ml-6 md:ml-8 mt-3.5' : ''}`}
      >
        <div className="p-4 md:p-5">
          <div className="flex items-start gap-3">
            <img
              src={comment.avatar_url || avatarFallback(comment)}
              alt={displayName}
              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full border object-cover shrink-0 ${
                isSiteAuthor
                  ? 'border-primary-300 dark:border-primary-500/60 bg-primary-50 dark:bg-primary-950/50'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900'
              }`}
            />
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span
                  className={`font-semibold ${
                    isSiteAuthor
                      ? 'text-primary-700 dark:text-primary-300'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {displayName}
                </span>

                {isSiteAuthor && (
                  <span
                    data-badge="site-author"
                    className="inline-flex items-center gap-1 rounded-full bg-primary-600 text-white dark:bg-primary-500/20 dark:text-primary-200 px-2 py-0.5 text-[11px] font-semibold border border-primary-600/20 dark:border-primary-400/40"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    站长 · Author
                  </span>
                )}

                {intent && (
                  <span
                    data-intent-badge={intent.id}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${intent.badgeClass}`}
                  >
                    <span aria-hidden="true">{intent.emoji}</span>
                    <span>{intent.label}</span>
                  </span>
                )}

                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  {new Date(comment.created_at).toLocaleString('zh-CN')}
                </span>
              </div>

              <div className="mt-3 text-sm text-slate-700 dark:text-slate-300 leading-7 break-words">
                <MarkdownContent
                  compact
                  allowCompactComponents
                  enableMermaid={false}
                  allowHtml={false}
                  className="!max-w-none dark:text-slate-300"
                >
                  {body || comment.content}
                </MarkdownContent>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={() => void handleLike(comment.id)}
                  className={`inline-flex items-center gap-1.5 hover:text-red-500 transition-colors ${
                    likedComments.has(comment.id) ? 'text-red-500 font-medium' : ''
                  }`}
                >
                  <span>{likedComments.has(comment.id) ? '❤️' : '🤍'}</span>
                  <span className="tabular-nums">{comment.like_count || 0}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setReplyingTo(isReplying ? null : comment.id);
                    setReplyPreview(false);
                    setReportingComment(null);
                  }}
                  className="inline-flex items-center gap-1.5 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Icons.MessageSquare className="w-3.5 h-3.5" /> 回复
                </button>

                <button
                  type="button"
                  data-copy-anchor={comment.id}
                  onClick={() => void handleCopyAnchor(comment.id)}
                  title={`复制永久锚点 #comment-${comment.id}`}
                  className={`inline-flex items-center gap-1 transition-colors ${
                    isCopied
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : 'hover:text-primary-600 dark:hover:text-primary-400'
                  }`}
                >
                  {isCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>已复制锚点</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" />
                      <span>复制锚点</span>
                    </>
                  )}
                </button>

                {!isSiteAuthor && (
                  <button
                    type="button"
                    onClick={() => {
                      setReportingComment(isReporting ? null : comment.id);
                      setReplyingTo(null);
                    }}
                    className="inline-flex items-center gap-1.5 hover:text-amber-600 dark:hover:text-amber-400 transition-colors ml-auto"
                  >
                    <Icons.Bell className="w-3.5 h-3.5" /> 举报
                  </button>
                )}
              </div>

              {isReplying && (
                <div className="mt-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="你的昵称（可选）"
                      value={replyNickname}
                      onChange={(event) => setReplyNickname(event.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                    <input
                      type="email"
                      placeholder="邮箱（可选）"
                      value={replyEmail}
                      onChange={(event) => setReplyEmail(event.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden">
                    <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-900/60">
                      <div className="inline-flex items-center gap-1 text-xs">
                        <button
                          type="button"
                          onClick={() => setReplyPreview(false)}
                          className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                            !replyPreview
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyPreview(true)}
                          className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                            replyPreview
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          预览
                        </button>
                      </div>
                      <span className="text-[11px] text-slate-400">支持 Markdown / $LaTeX$</span>
                    </div>

                    {!replyPreview ? (
                      <textarea
                        value={replyContent}
                        onChange={(event) => setReplyContent(event.target.value)}
                        placeholder={`回复 @${displayName} ...`}
                        className="w-full h-24 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white resize-none focus:outline-none"
                      />
                    ) : (
                      <div className="min-h-[6rem] px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-300">
                        {replyContent.trim() ? (
                          <MarkdownContent
                            compact
                            allowCompactComponents
                            enableMermaid={false}
                            allowHtml={false}
                            className="!max-w-none dark:text-slate-300"
                          >
                            {replyContent}
                          </MarkdownContent>
                        ) : (
                          <span className="text-xs text-slate-400">暂无回复内容可预览</span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingTo(null);
                        setReplyPreview(false);
                      }}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSubmitReply(comment.id)}
                      className="px-4 py-2 rounded-xl bg-primary-600 text-white text-sm font-semibold hover:bg-primary-500 transition-colors disabled:opacity-60"
                    >
                      发送回复
                    </button>
                  </div>
                </div>
              )}

              {isReporting && (
                <div className="mt-4 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-500/10 p-4 space-y-3">
                  <input
                    type="text"
                    value={reportReason}
                    onChange={(event) => setReportReason(event.target.value)}
                    placeholder="举报原因（如垃圾广告 / 恶意攻击）"
                    className="w-full rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <textarea
                    value={reportDescription}
                    onChange={(event) => setReportDescription(event.target.value)}
                    placeholder="补充说明（可选）"
                    className="w-full h-20 rounded-2xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReportingComment(null)}
                      className="px-4 py-2 rounded-xl border border-amber-200 dark:border-amber-800 text-sm text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/10 transition-colors"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReport(comment.id)}
                      className="px-4 py-2 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors"
                    >
                      提交举报
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {replies.length > 0 && (
          <div className="px-4 md:px-5 pb-4 md:pb-5">
            <div className="border-l border-dashed border-slate-200 dark:border-slate-700 pl-1">
              {replies.map((reply) => renderComment(reply, depth + 1))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const quickToolBtnCls =
    'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/75 dark:hover:bg-slate-700/80 hover:text-slate-900 dark:hover:text-white transition-colors';

  return (
    <section
      id="hotspot-comments"
      className="rounded-[28px] border border-slate-200/80 dark:border-slate-700 bg-white/95 dark:bg-slate-800/95 shadow-sm overflow-hidden"
    >
      <div className="px-5 sm:px-6 md:px-7 py-5 border-b border-slate-100 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900/40">
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-1.5 h-6 rounded-full bg-primary-500" />
              <h2 className="text-xl font-black text-slate-900 dark:text-white">读者讨论</h2>
            </div>
            <p className="mt-1.5 text-sm leading-6 text-slate-500 dark:text-slate-400">
              欢迎补充视角、反馈复现结果、探讨边界条件或追问公式细节。
            </p>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 px-3 py-1.5 text-xs font-semibold border border-slate-200 dark:border-slate-600 tabular-nums">
            <Icons.MessageCircle className="w-3.5 h-3.5" /> {totalComments} 条讨论
          </div>
        </div>
      </div>

      <div className="p-5 sm:p-6 md:p-7 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_220px] gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 p-4 min-w-0">
            <div className="text-xs text-slate-400 dark:text-slate-500 mb-1.5">当前话题</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 break-words">
              {hotspotTitle}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              选中正文句子可一键「引用探讨」，支持 Markdown 与 $LaTeX$ 公式实时预览。
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 p-4">
            <div className="text-xs text-slate-400 dark:text-slate-500 mb-1.5">参与情况</div>
            <div className="text-2xl font-black text-slate-900 dark:text-white tabular-nums">
              {totalComments}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              包含主评论与全部楼层回复。
            </div>
          </div>
        </div>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            data-testid="comment-feedback"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
              feedback.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300'
                : feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                  : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200'
            }`}
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="关闭提示"
              className="text-current opacity-65 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        {/* 极客结构化同行评议输入框 */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/50 p-4 sm:p-5 space-y-3.5">
          {/* 4 大同行评议意图快捷标签 */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                同行评议意图标签（可选）
              </span>
              {activeIntentTag && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeIntentTag.hint}
                </span>
              )}
            </div>
            <div
              role="group"
              aria-label="同行评议意图快捷标签"
              className="flex flex-wrap items-center gap-2"
            >
              {PEER_REVIEW_INTENT_PILLS.map((pill) => {
                const isSelected = selectedIntent === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    data-intent-pill={pill.canonicalId}
                    data-peer-intent-pill={pill.id}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedIntent(isSelected ? null : pill.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all ${
                      isSelected
                        ? pill.pillActiveClass
                        : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-white'
                    }`}
                  >
                    <span aria-hidden="true">{pill.emoji}</span>
                    <span>{pill.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              placeholder="你的昵称（可选）"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="邮箱（可选）"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          {/* 编辑 / 实时 Markdown 预览 + 快捷插入工具栏 */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden focus-within:border-primary-500/80 focus-within:ring-2 focus-within:ring-primary-500/15 transition-colors">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-900/60">
              <div
                role="tablist"
                aria-label="评论编辑器视图切换"
                className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  data-editor-tab="edit"
                  aria-selected={editorTab === 'edit'}
                  onClick={() => setEditorTab('edit')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    editorTab === 'edit'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <PencilLine className="w-3.5 h-3.5" />
                  编辑
                </button>
                <button
                  type="button"
                  role="tab"
                  data-editor-tab="preview"
                  aria-selected={editorTab === 'preview'}
                  onClick={() => setEditorTab('preview')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    editorTab === 'preview'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  实时预览
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1" aria-label="快捷 Markdown 插入">
                <button
                  type="button"
                  data-md-tool="inline-code"
                  aria-label="插入行内代码"
                  title="插入行内代码 (`code`)"
                  onClick={() => handleQuickInsert('inline-code')}
                  className={quickToolBtnCls}
                >
                  <Code className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">行内代码</span>
                </button>
                <button
                  type="button"
                  data-md-tool="code-block"
                  aria-label="插入代码块"
                  title="插入围栏代码块"
                  onClick={() => handleQuickInsert('code-block')}
                  className={quickToolBtnCls}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">代码块</span>
                </button>
                <button
                  type="button"
                  data-md-tool="quote"
                  aria-label="插入引用"
                  title="插入引用块 (> )"
                  onClick={() => handleQuickInsert('quote')}
                  className={quickToolBtnCls}
                >
                  <Quote className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">引用</span>
                </button>
                <button
                  type="button"
                  data-md-tool="formula"
                  aria-label="插入行内公式"
                  title="插入 LaTeX 公式 ($...$)"
                  onClick={() => handleQuickInsert('formula')}
                  className={quickToolBtnCls}
                >
                  <Sigma className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">公式</span>
                </button>
              </div>
            </div>

            {/* 保持首 textarea 常驻 DOM，确保 SelectionQuoteToolbar 划词引用在编辑/预览任一状态下均可命中 */}
            <textarea
              ref={rootTextareaRef}
              data-testid="comment-textarea"
              value={content}
              onChange={(event) => handleRootContentChange(event.target.value)}
              placeholder={
                activeIntentTag
                  ? `${activeIntentTag.marker} ${activeIntentTag.hint}……`
                  : '留下你对这个话题的判断、复现反馈、边界探讨或公式追问（支持 Markdown 与 $LaTeX$）……'
              }
              className={
                editorTab === 'preview'
                  ? 'hidden'
                  : 'block w-full min-h-[120px] bg-white dark:bg-slate-800 px-4 py-3 text-sm leading-relaxed text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-y focus:outline-none'
              }
            />

            {editorTab === 'preview' && (
              <div
                data-testid="comment-preview"
                className="min-h-[120px] px-4 py-3 text-sm text-slate-700 dark:text-slate-200 leading-7 bg-white dark:bg-slate-800"
              >
                {previewModel.intent && (
                  <div className="mb-2.5">
                    <span
                      data-preview-intent-badge={previewModel.intent.id}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${previewModel.intent.badgeClass}`}
                    >
                      <span aria-hidden="true">{previewModel.intent.emoji}</span>
                      <span>{previewModel.intent.label}</span>
                    </span>
                  </div>
                )}
                {previewModel.body.trim() ? (
                  <MarkdownContent
                    compact
                    allowCompactComponents
                    enableMermaid={false}
                    allowHtml={false}
                    className="!max-w-none dark:text-slate-200"
                  >
                    {previewModel.body}
                  </MarkdownContent>
                ) : (
                  <div className="py-7 text-center text-xs text-slate-400 dark:text-slate-500">
                    暂无内容可预览，请切换到「编辑」输入 Markdown 或 $LaTeX$ 公式
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-t border-slate-100 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/50 text-[11px] text-slate-400 dark:text-slate-500">
              <span>支持 Markdown / 代码块 / $LaTeX$ 公式 · 默认禁用原始 HTML</span>
              <span className="font-mono tabular-nums">{content.length} 字</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-xs text-slate-400 dark:text-slate-500">
              {activeIntentTag
                ? `发布时将自动附带 ${activeIntentTag.marker} 探讨徽章`
                : '理性讨论、友善表达，会让这条内容更有价值。'}
            </div>
            <button
              type="button"
              onClick={() => void handleSubmitRoot()}
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary-600 text-white text-sm font-semibold hover:bg-primary-500 transition-colors disabled:opacity-60"
            >
              <Icons.Send className="w-4 h-4" />
              {submitting ? '提交中...' : '发布评论'}
            </button>
          </div>
        </div>

        {/* 意图快筛 + 含代码公式筛选 + 排序切换栏 */}
        {!loading && !error && comments.length > 0 && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                {hasActiveFilters
                  ? `已筛选 ${sortedComments.length} / ${comments.length} 条主讨论`
                  : `共 ${comments.length} 条主讨论（含回复 ${totalComments} 条）`}
              </div>
              <div
                role="group"
                aria-label="评论排序方式"
                className="flex flex-wrap items-center rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/60 p-0.5"
              >
                <button
                  type="button"
                  data-sort-mode="hot"
                  aria-pressed={sortMode === 'hot'}
                  onClick={() => setSortMode('hot')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    sortMode === 'hot'
                      ? 'bg-white text-rose-600 shadow-xs dark:bg-slate-800 dark:text-rose-400'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  🔥 高赞优先
                </button>
                <button
                  type="button"
                  data-sort-mode="latest"
                  aria-pressed={sortMode === 'latest'}
                  onClick={() => setSortMode('latest')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    sortMode === 'latest'
                      ? 'bg-white text-primary-600 shadow-xs dark:bg-slate-800 dark:text-primary-400'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <ArrowDownWideNarrow className="w-3.5 h-3.5" />
                  🕒 最新优先
                </button>
                <button
                  type="button"
                  data-sort-mode="oldest"
                  aria-pressed={sortMode === 'oldest'}
                  onClick={() => setSortMode('oldest')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    sortMode === 'oldest'
                      ? 'bg-white text-primary-600 shadow-xs dark:bg-slate-800 dark:text-primary-400'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <ArrowUpNarrowWide className="w-3.5 h-3.5" />
                  📜 最早优先
                </button>
              </div>
            </div>

            <div
              role="group"
              aria-label="评论意图与内容快筛"
              className="flex flex-wrap items-center gap-2"
            >
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                <Filter className="w-3 h-3" />
                筛选
              </span>
              <button
                type="button"
                data-filter-intent="all"
                aria-pressed={intentFilter === 'all'}
                onClick={() => setIntentFilter('all')}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  intentFilter === 'all'
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
                }`}
              >
                全部
                <span className="font-mono text-[11px] opacity-75">{comments.length}</span>
              </button>

              {PEER_REVIEW_INTENT_PILLS.map((pill) => {
                const active = intentFilter === pill.id;
                const count = intentCounts.byIntent[pill.id];
                return (
                  <button
                    key={pill.id}
                    type="button"
                    data-filter-intent={pill.id}
                    aria-pressed={active}
                    onClick={() => setIntentFilter(active ? 'all' : pill.id)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? pill.pillActiveClass
                        : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
                    }`}
                  >
                    <span aria-hidden="true">{pill.emoji}</span>
                    <span>{pill.label}</span>
                    <span className="font-mono text-[11px] opacity-75">{count}</span>
                  </button>
                );
              })}

              <button
                type="button"
                data-filter-code-formula="true"
                aria-pressed={onlyCodeOrFormula}
                onClick={() => setOnlyCodeOrFormula((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  onlyCodeOrFormula
                    ? 'border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200'
                    : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>含代码/公式</span>
                <span className="font-mono text-[11px] opacity-75">{intentCounts.techCount}</span>
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  data-filter-reset="true"
                  onClick={() => {
                    setIntentFilter('all');
                    setOnlyCodeOrFormula(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  重置
                </button>
              )}
            </div>
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 p-8 text-center text-slate-500 dark:text-slate-400">
            正在加载评论...
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-500/10 p-5 text-sm text-red-600 dark:text-red-300">
            {error}
          </div>
        ) : comments.length === 0 ? (
          <div
            data-testid="empty-comments-icebreaker"
            className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 bg-slate-50/70 dark:bg-slate-900/40 p-6 sm:p-8 text-center space-y-4"
          >
            <div>
              <div className="text-3xl mb-2 opacity-75">💬</div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                还没有评论，选一枚费曼研讨破冰模板开启第一条硬核同行评议
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                点击下方模板可一键带入意图标签与结构化讨论框架，发布前支持 Markdown 实时预览
              </p>
            </div>
            <div
              role="group"
              aria-label="费曼研讨破冰模板"
              className="flex flex-wrap items-center justify-center gap-2.5"
            >
              {FEYNMAN_ICEBREAKER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-icebreaker-template={tpl.id}
                  onClick={() => handleApplyIcebreaker(tpl)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-left text-xs transition-all hover:border-primary-400 hover:shadow-xs dark:hover:border-primary-500/60"
                >
                  <span aria-hidden="true" className="text-base leading-none">
                    {tpl.emoji}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-800 dark:text-slate-100">
                      {tpl.title}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {tpl.subtitle}
                    </span>
                  </span>
                  <Sparkles className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        ) : sortedComments.length === 0 ? (
          <div
            data-testid="filtered-empty-comments"
            className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 bg-slate-50/70 dark:bg-slate-900/40 p-7 text-center space-y-3"
          >
            <p className="text-sm text-slate-600 dark:text-slate-300">
              当前筛选条件下暂无匹配的同行评议记录
            </p>
            <button
              type="button"
              onClick={() => {
                setIntentFilter('all');
                setOnlyCodeOrFormula(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              显示全部讨论
            </button>
          </div>
        ) : (
          <div className="space-y-4" data-testid="comment-list">
            {sortedComments.map((comment) => renderComment(comment))}
          </div>
        )}
      </div>
    </section>
  );
};

export default HotspotComments;
