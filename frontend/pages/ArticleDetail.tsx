import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  ExternalLink,
  Library,
  Microscope,
  Printer,
  Swords,
  X,
} from 'lucide-react';
import { DetailSkeleton } from '../components/Skeleton';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { Icons } from '../components/Icons';
import { Button } from '../components/Shared';
import PreRenderedArticle from '../components/PreRenderedArticle';
import ReactionBar from '../components/ReactionBar';
import SelectionQuoteToolbar from '../components/SelectionQuoteToolbar';
import ReaderStudioBar, { getReaderThemeClasses } from '../components/ReaderStudioBar';
import ArticleNotebookDrawer from '../components/ArticleNotebookDrawer';
import ConceptGlossaryPopover from '../components/ConceptGlossaryPopover';
import { useToast } from '../components/Toast';
import {
  AdjacentArticleItem,
  Article,
  ArticleListItem,
  getArticleBySlug,
  getArticleFast,
  getArticleLikeStatus,
  getCachedArticleDetail,
  likeArticle,
  prefetchArticleDetail,
} from '../api/articles';
import { getArticleComments, submitComment, likeComment, reportComment, Comment } from '../api/comments';
import { sendViewBeacon } from '../api/stats';
import { getFileUrl } from '../api/config';
import FloatingActions from '../components/FloatingActions';
import ArticleSidebar from '../components/ArticleSidebar';
import Avatar from '../components/Avatar';
import ReadingOutline, {
  ReadingOutlineMobileDrawer,
  ReadingOutlineTrigger,
} from '../components/ReadingOutline';
import ReadingProgressBar from '../components/ReadingProgressBar';
import { extractHeadingsFromMarkdown } from '../utils/headings';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';
import { copyToClipboard } from '../utils/helpers';
import { recordRecentVisit } from '../utils/commandHistory';
import {
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
  toggleRoadmapNodeCompleted,
} from '../utils/studyCalendar';
import {
  buildForumDiscussionUrl,
  isLabRelevantTopic,
  readDocNotes,
  ReaderNoteItem,
  ReaderPreferences,
  readReaderPrefs,
  writeReaderPrefs,
} from '../utils/readerNotes';
import {
  computeDocumentScrollPercent,
  computeScrollYForPercent,
  getReadingPosition,
  isEligibleLongRead,
  makeReadingDocKey,
  READING_POS_MIN_PERCENT,
  ReadingPositionEntry,
  RESUME_BANNER_AUTO_DISMISS_MS,
  saveReadingPosition,
} from '../utils/readingPosition';

// 仅在缺失预渲染 rendered_html 或存在 Markdown 评论时按需加载，ArticleDetail chunk 零静态依赖 remark/mermaid
const LazyMarkdownContent = lazyWithRetry(() => import('../components/MarkdownContent'));

interface CommentWithUser extends Comment {
  user?: { username: string; display_name?: string; avatar_url?: string };
}

interface AcademicFigureItem {
  src: string;
  alt: string;
}

const FIGURE_ZOOM_LEVELS = [1, 2, 2.5] as const;
type FigureZoomLevel = (typeof FIGURE_ZOOM_LEVELS)[number];

const resolveFigureCaption = (img: HTMLImageElement): string => {
  const alt = img.getAttribute('alt')?.trim();
  if (alt) return alt;
  const figcaption = img.closest('figure')?.querySelector('figcaption')?.textContent?.trim();
  return figcaption || '';
};

const getEligibleProseImages = (rootEl: HTMLElement): HTMLImageElement[] =>
  Array.from(rootEl.querySelectorAll<HTMLImageElement>('img')).filter((img) => {
    if (img.classList.contains('no-lightbox')) return false;
    if (img.closest('.katex')) return false;
    return Boolean(img.currentSrc || img.getAttribute('src') || img.src);
  });

const getFigureSrc = (img: HTMLImageElement): string =>
  img.currentSrc || img.getAttribute('src') || img.src || '';

const resolveAbsoluteFigureUrl = (src: string): string => {
  if (!src) return '';
  if (typeof window === 'undefined') return src;
  try {
    return new URL(src, window.location.href).href;
  } catch {
    return src;
  }
};

const DEFAULT_SITE_TITLE = '千禧的个人博客 — AI 与大模型实战笔记';

const REPORT_REASONS = [
  { value: 'spam', label: '垃圾广告' },
  { value: 'abuse', label: '辱骂攻击' },
  { value: 'illegal', label: '违法信息' },
  { value: 'porn', label: '色情低俗' },
  { value: 'misleading', label: '虚假信息' },
  { value: 'other', label: '其他原因' },
];

/** 估算长文阅读总时长（分钟），按中文阅读速度 ~420 字/分钟计算，最少 1 分钟。 */
export const estimateReadingMinutes = (text?: string | null): number => {
  if (!text) return 1;
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[.*?\]\(.*?\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_~>|]/g, ' ')
    .replace(/\s+/g, '');
  if (!plain.length) return 1;
  return Math.max(1, Math.ceil(plain.length / 420));
};

/** 计算归一化阅读进度百分比（0~100）。 */
export const computeReadingProgressPercent = (
  scrollOffset: number,
  scrollHeight: number,
  viewportHeight: number,
): number => {
  const scrollable = Math.max(0, scrollHeight - viewportHeight);
  if (scrollable <= 0) return 100;
  const ratio = Math.max(0, scrollOffset) / scrollable;
  return Math.min(100, Math.max(0, Math.round(ratio * 100)));
};

/** 格式化目录顶部微仪表文案与剩余分钟数。 */
export const formatReadingStatusLabel = (
  percent: number,
  totalMinutes: number,
): { text: string; remainingMinutes: number; completed: boolean } => {
  const safePct = Math.min(100, Math.max(0, Math.round(Number.isFinite(percent) ? percent : 0)));
  const safeTotal = Math.max(1, Math.ceil(Number.isFinite(totalMinutes) ? totalMinutes : 1));
  if (safePct >= 98) {
    return { text: '✓ 全文已读完', remainingMinutes: 0, completed: true };
  }
  const remainingMinutes = Math.max(1, Math.ceil((safeTotal * (100 - safePct)) / 100));
  if (safePct <= 0) {
    return {
      text: `已读 0% · 预计约 ${safeTotal} 分钟`,
      remainingMinutes: safeTotal,
      completed: false,
    };
  }
  return {
    text: `已读 ${safePct}% · 剩余约 ${remainingMinutes} 分钟`,
    remainingMinutes,
    completed: false,
  };
};

const ArticleDetail: React.FC = () => {
  const { id, slug } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const proseContainerRef = useRef<HTMLElement | null>(null);
  const commentTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [introOpen, setIntroOpen] = useState(true);

  const numericId = id && !Number.isNaN(parseInt(id, 10)) ? parseInt(id, 10) : null;
  const cachedInitial = numericId ? getCachedArticleDetail(numericId) : undefined;

  const [article, setArticle] = useState<Article | null>(cachedInitial ?? null);
  const [comments, setComments] = useState<CommentWithUser[]>([]);
  const [loading, setLoading] = useState(!cachedInitial);
  const [commentText, setCommentText] = useState('');
  const [nickname, setNickname] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeHeading, setActiveHeading] = useState<string>('');
  const [prevArticle, setPrevArticle] = useState<AdjacentArticleItem | null>(cachedInitial?.prev ?? null);
  const [nextArticle, setNextArticle] = useState<AdjacentArticleItem | null>(cachedInitial?.next ?? null);
  const [relatedArticles] = useState<ArticleListItem[]>([]);

  // 回复相关状态
  const [replyingTo, setReplyingTo] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyNickname, setReplyNickname] = useState('');

  // 举报相关状态
  const [reportingComment, setReportingComment] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportDescription, setReportDescription] = useState('');

  // 点赞状态缓存
  const [likedComments, setLikedComments] = useState<Set<number>>(new Set());

  // 长评论展开状态
  const [expandedTexts, setExpandedTexts] = useState<Set<number>>(new Set());
  // 深层回复展开状态
  const [expandedNested, setExpandedNested] = useState<Set<number>>(new Set());

  const COMMENT_MAX_LEN = 200;
  const NESTED_REPLY_LIMIT = 2;

  const toggleText = (commentId: number) => setExpandedTexts(prev => {
    const next = new Set(prev);
    next.has(commentId) ? next.delete(commentId) : next.add(commentId);
    return next;
  });

  const collectAllDescendantIds = (comment: Comment): number[] => {
    const ids: number[] = [];
    for (const reply of (comment.replies || [])) {
      ids.push(reply.id);
      ids.push(...collectAllDescendantIds(reply));
    }
    return ids;
  };

  const findCommentById = (list: Comment[], targetId: number): Comment | null => {
    for (const c of list) {
      if (c.id === targetId) return c;
      const found = findCommentById(c.replies || [], targetId);
      if (found) return found;
    }
    return null;
  };

  const toggleNested = (commentId: number) => setExpandedNested(prev => {
    const next = new Set(prev);
    const target = findCommentById(comments, commentId);
    const descendantIds = target ? collectAllDescendantIds(target) : [];
    if (next.has(commentId)) {
      next.delete(commentId);
      descendantIds.forEach(did => next.delete(did));
    } else {
      next.add(commentId);
      descendantIds.forEach(did => next.add(did));
    }
    return next;
  });

  const [articleLiked, setArticleLiked] = useState(false);
  const [articleLikeCount, setArticleLikeCount] = useState(cachedInitial?.like_count || 0);
  const [expandedReplies, setExpandedReplies] = useState<Record<number, boolean>>({});
  const [showMobileTOC, setShowMobileTOC] = useState(false);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPreferences>(() => readReaderPrefs());
  const [zenMode, setZenMode] = useState(false);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [notes, setNotes] = useState<ReaderNoteItem[]>([]);
  const [readProgressPct, setReadProgressPct] = useState(0);
  const [roadmapExtraKeys, setRoadmapExtraKeys] = useState<string[]>(() =>
    readRoadmapExtraKeys(),
  );
  const [resumePrompt, setResumePrompt] = useState<ReadingPositionEntry | null>(null);
  const [lightboxFigures, setLightboxFigures] = useState<AcademicFigureItem[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<FigureZoomLevel>(1);
  const resumeDismissTimerRef = useRef<number | null>(null);
  const activeHeadingRef = useRef<string>('');

  const activeLightboxFigure =
    lightboxIndex !== null && lightboxIndex >= 0 && lightboxIndex < lightboxFigures.length
      ? lightboxFigures[lightboxIndex]
      : null;

  const closeFigureLightbox = useCallback(() => {
    setLightboxIndex(null);
    setLightboxZoom(1);
  }, []);

  const stepFigureLightbox = useCallback((delta: number) => {
    setLightboxIndex((prev) => {
      if (prev === null || lightboxFigures.length <= 1) return prev;
      return (prev + delta + lightboxFigures.length) % lightboxFigures.length;
    });
    setLightboxZoom(1);
  }, [lightboxFigures.length]);

  const handleCopyFigureLink = useCallback(async () => {
    if (!activeLightboxFigure) return;
    const url = resolveAbsoluteFigureUrl(activeLightboxFigure.src);
    const ok = await copyToClipboard(url);
    showToast(ok ? '原图链接已复制' : '复制链接失败，请手动复制', ok ? 'success' : 'error');
  }, [activeLightboxFigure, showToast]);

  // 学术配图灯箱：捕获阶段拦截 .prose img 与 [data-media-zoom="img"] 点击，
  // 避免与 PreRenderedArticle / ZoomableMarkdownImage 的冒泡阶段旧灯箱重复叠层；
  // 明确放行 KaTeX 公式放大镜与 Mermaid SVG 矢量灯箱。
  useEffect(() => {
    setLightboxIndex(null);
    setLightboxFigures([]);
    setLightboxZoom(1);

    const proseEl = proseContainerRef.current;
    if (!proseEl || loading || !article) return;

    const handleCaptureClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.katex') || target.closest('[data-media-zoom="svg"]')) return;

      let clickedImg: HTMLImageElement | null = null;
      const imgZoomBtn = target.closest<HTMLElement>('[data-media-zoom="img"]');
      if (imgZoomBtn) {
        const wrap = imgZoomBtn.closest('.media-zoom-wrap');
        clickedImg = wrap?.querySelector<HTMLImageElement>('img') ?? null;
      } else {
        clickedImg = target.closest<HTMLImageElement>('img');
      }

      if (!clickedImg || !proseEl.contains(clickedImg)) return;
      if (clickedImg.classList.contains('no-lightbox') || clickedImg.closest('.katex')) return;

      const eligibleImgs = getEligibleProseImages(proseEl);
      const clickedIdx = eligibleImgs.indexOf(clickedImg);
      if (clickedIdx < 0) return;

      event.preventDefault();
      event.stopPropagation();

      setLightboxFigures(
        eligibleImgs.map((img) => ({
          src: getFigureSrc(img),
          alt: resolveFigureCaption(img),
        })),
      );
      setLightboxIndex(clickedIdx);
      setLightboxZoom(1);
    };

    proseEl.addEventListener('click', handleCaptureClick, true);
    return () => {
      proseEl.removeEventListener('click', handleCaptureClick, true);
    };
  }, [article?.id, article?.rendered_html, article?.content_md, loading]);

  // 灯箱键盘巡航与背景滚动锁定（Esc 关闭、←/→ 切换）
  useEffect(() => {
    if (!activeLightboxFigure || typeof window === 'undefined') return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeFigureLightbox();
      } else if (event.key === 'ArrowLeft') {
        if (lightboxFigures.length > 1) {
          event.preventDefault();
          stepFigureLightbox(-1);
        }
      } else if (event.key === 'ArrowRight') {
        if (lightboxFigures.length > 1) {
          event.preventDefault();
          stepFigureLightbox(1);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [activeLightboxFigure, closeFigureLightbox, lightboxFigures.length, stepFigureLightbox]);

  useEffect(() => {
    activeHeadingRef.current = activeHeading;
  }, [activeHeading]);

  const clearResumeDismissTimer = useCallback(() => {
    if (resumeDismissTimerRef.current !== null) {
      window.clearTimeout(resumeDismissTimerRef.current);
      resumeDismissTimerRef.current = null;
    }
  }, []);

  const handleDismissResume = useCallback(() => {
    clearResumeDismissTimer();
    setResumePrompt(null);
  }, [clearResumeDismissTimer]);

  const handleResumeReading = useCallback(() => {
    if (!resumePrompt || typeof window === 'undefined') return;
    const targetY = computeScrollYForPercent(
      resumePrompt.percent,
      document.documentElement.scrollHeight,
      window.innerHeight,
      resumePrompt.scrollY,
    );
    clearResumeDismissTimer();
    setResumePrompt(null);
    window.scrollTo({ top: targetY, behavior: 'smooth' });
  }, [clearResumeDismissTimer, resumePrompt]);

  // 再次打开未读完长文时提示一键续读（6 秒无操作自动淡出）
  useEffect(() => {
    clearResumeDismissTimer();
    if (loading || !article?.id || typeof window === 'undefined') {
      setResumePrompt(null);
      return;
    }
    const docKey = makeReadingDocKey('article', article.id);
    const saved = getReadingPosition(docKey);
    if (saved && (window.scrollY || 0) < 160) {
      setResumePrompt(saved);
      resumeDismissTimerRef.current = window.setTimeout(() => {
        setResumePrompt(null);
        resumeDismissTimerRef.current = null;
      }, RESUME_BANNER_AUTO_DISMISS_MS);
    } else {
      setResumePrompt(null);
    }
    return () => {
      clearResumeDismissTimer();
    };
  }, [article?.id, clearResumeDismissTimer, loading]);

  // 节流记忆长文阅读进度（10%~92% 写入环形 LRU，>93% 自动清除）
  useEffect(() => {
    if (loading || !article?.id || typeof window === 'undefined') return;
    const docKey = makeReadingDocKey('article', article.id);
    const docTitle = article.title;
    let throttleTimer: number | null = null;
    let lastFlushTs = 0;

    const flushProgress = () => {
      throttleTimer = null;
      lastFlushTs = Date.now();
      const scrollY = window.scrollY || 0;
      const scrollHeight = document.documentElement.scrollHeight;
      const viewportHeight = window.innerHeight;
      if (!isEligibleLongRead(scrollHeight, viewportHeight)) return;

      const pct = computeDocumentScrollPercent(scrollY, scrollHeight, viewportHeight);
      if (pct >= READING_POS_MIN_PERCENT) {
        setResumePrompt((prev) => (prev ? null : prev));
      }
      saveReadingPosition(docKey, pct, {
        scrollY,
        headingId: activeHeadingRef.current || undefined,
        title: docTitle,
      });
    };

    const handleScroll = () => {
      const elapsed = Date.now() - lastFlushTs;
      if (elapsed >= 400) {
        if (throttleTimer !== null) {
          window.clearTimeout(throttleTimer);
          throttleTimer = null;
        }
        flushProgress();
      } else if (throttleTimer === null) {
        throttleTimer = window.setTimeout(flushProgress, 400 - elapsed);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
      }
    };
  }, [article?.id, article?.title, loading]);

  useEffect(() => {
    if (article?.id) {
      setNotes(readDocNotes('article', article.id));
    } else {
      setNotes([]);
    }
  }, [article?.id]);

  const handleChangePrefs = useCallback((next: ReaderPreferences) => {
    setReaderPrefs(writeReaderPrefs(next));
  }, []);

  const handleToggleZen = useCallback(() => {
    setZenMode((prev) => !prev);
  }, []);

  const handleQuoteToComment = useCallback((selectedText: string) => {
    const quoteBlock = `> ${selectedText.replace(/\n+/g, '\n> ')}\n\n`;
    setCommentText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${quoteBlock}` : quoteBlock));
    window.setTimeout(() => {
      document.getElementById('comments-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const ta = commentTextareaRef.current;
      if (ta) {
        ta.focus();
        const len = ta.value.length;
        ta.setSelectionRange(len, len);
      }
    }, 60);
  }, []);

  const conceptScanText = useMemo(() => {
    if (article?.content_md) return article.content_md;
    if (article?.rendered_html) return article.rendered_html.replace(/<[^>]+>/g, ' ');
    return '';
  }, [article?.content_md, article?.rendered_html]);

  const estimatedReadMinutes = useMemo(() => {
    if (article?.read_time_minutes && article.read_time_minutes > 0) {
      return Math.max(1, Math.ceil(article.read_time_minutes));
    }
    return estimateReadingMinutes(conceptScanText || article?.summary || '');
  }, [article?.read_time_minutes, article?.summary, conceptScanText]);

  const readingStatus = useMemo(
    () => formatReadingStatusLabel(readProgressPct, estimatedReadMinutes),
    [readProgressPct, estimatedReadMinutes],
  );

  const articleNodeKey = article?.id ? `article:${article.id}` : '';
  const articleCompleted = useMemo(
    () => (articleNodeKey ? roadmapExtraKeys.includes(articleNodeKey) : false),
    [articleNodeKey, roadmapExtraKeys],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncProgress = () => setRoadmapExtraKeys(readRoadmapExtraKeys());
    syncProgress();
    window.addEventListener(ROADMAP_PROGRESS_EVENT, syncProgress);
    window.addEventListener('storage', syncProgress);
    return () => {
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, syncProgress);
      window.removeEventListener('storage', syncProgress);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!article) {
      setReadProgressPct(0);
      return;
    }

    let rafId = 0;
    const updateReadProgress = () => {
      rafId = 0;
      const proseEl = proseContainerRef.current;
      if (proseEl) {
        const rect = proseEl.getBoundingClientRect();
        const readableSpan = rect.height - window.innerHeight * 0.65;
        if (readableSpan <= 0) {
          setReadProgressPct(100);
          return;
        }
        const scrolledIntoProse = Math.max(0, window.innerHeight * 0.35 - rect.top);
        const pct = computeReadingProgressPercent(scrolledIntoProse, readableSpan, 0);
        setReadProgressPct((prev) => (prev === pct ? prev : pct));
        return;
      }
      const pct = computeReadingProgressPercent(
        window.scrollY || 0,
        document.documentElement.scrollHeight,
        window.innerHeight,
      );
      setReadProgressPct((prev) => (prev === pct ? prev : pct));
    };

    const scheduleUpdate = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateReadProgress);
      }
    };

    updateReadProgress();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [article?.id, loading]);

  const handleToggleArticleCompleted = useCallback(() => {
    if (!articleNodeKey) return;
    const res = toggleRoadmapNodeCompleted({
      node_id: articleNodeKey,
      kind: 'article',
      series_key: null,
      lesson_order: null,
    });
    setRoadmapExtraKeys(res.extraKeys);
  }, [articleNodeKey]);

  const handleExportPdf = useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }, []);

  const themeClasses = useMemo(() => getReaderThemeClasses(readerPrefs), [readerPrefs]);
  const articleTagNames = useMemo(
    () => (article?.tags || []).map((t) => t.name).filter(Boolean),
    [article?.tags],
  );
  const labRelevant = useMemo(
    () =>
      article
        ? isLabRelevantTopic({
            title: article.title,
            category: article.category,
            tags: articleTagNames,
            summary: article.summary,
          })
        : false,
    [article, articleTagNames],
  );

  // 优先使用预渲染产出的 data.toc，缺失时再回退到轻量正则提取
  const headings = useMemo(() => {
    if (Array.isArray(article?.toc) && article.toc.length > 0) {
      return article.toc;
    }
    if (!article?.content_md) return [];
    return extractHeadingsFromMarkdown(article.content_md);
  }, [article?.toc, article?.content_md]);

  const activeHeadingIndex = useMemo(
    () => headings.findIndex((h) => h.id === activeHeading),
    [headings, activeHeading],
  );

  useEffect(() => {
    if (headings.length === 0) {
      setActiveHeading('');
      return;
    }

    const handleScroll = () => {
      const headingElements = headings
        .map(h => ({
          id: h.id,
          element: document.getElementById(h.id)
        }))
        .filter(h => h.element);

      if (headingElements.length === 0) return;

      if ((window.innerHeight + window.scrollY) >= document.documentElement.scrollHeight - 150) {
        setActiveHeading(headingElements[headingElements.length - 1].id);
        return;
      }

      let current = headingElements[0].id;
      for (const { id: headingId, element } of headingElements) {
        if (element) {
          const rect = element.getBoundingClientRect();
          if (rect.top < 140) {
            current = headingId;
          }
        }
      }
      setActiveHeading(current);
    };

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [headings]);

  useEffect(() => {
    let alive = true;

    const loadSecondary = (articleId: number) => {
      // 评论与点赞状态完全异步后置，绝不阻塞正文可见
      getArticleLikeStatus(articleId)
        .then((likeStatus) => {
          if (alive) setArticleLiked(likeStatus.liked);
        })
        .catch(() => {});

      getArticleComments(articleId)
        .then((commentsRes) => {
          if (alive) setComments(commentsRes || []);
        })
        .catch(() => {});

      sendViewBeacon('article', articleId);
    };

    const fetchData = async () => {
      if (!numericId && !slug) return;

      const cached = numericId ? getCachedArticleDetail(numericId) : undefined;
      if (cached) {
        setArticle(cached);
        setArticleLikeCount(cached.like_count || 0);
        setPrevArticle(cached.prev ?? null);
        setNextArticle(cached.next ?? null);
        setComments([]);
        setLoading(false);
        loadSecondary(cached.id);
        return;
      }

      setLoading(true);
      setComments([]);
      try {
        let articleRes: Article;

        if (numericId) {
          articleRes = await getArticleFast(numericId);
        } else if (slug) {
          articleRes = await getArticleBySlug(slug);
        } else {
          throw new Error('无效的文章标识');
        }

        if (!alive) return;
        setArticle(articleRes);
        setArticleLikeCount(articleRes.like_count || 0);
        setPrevArticle(articleRes.prev ?? null);
        setNextArticle(articleRes.next ?? null);
        setLoading(false);

        loadSecondary(articleRes.id);
      } catch (error) {
        console.error('获取文章失败:', error);
        if (alive) {
          setArticle(null);
          setLoading(false);
        }
      }
    };

    fetchData();
    return () => {
      alive = false;
    };
  }, [numericId, slug]);

  useEffect(() => {
    if (!article?.title) return;
    const prevTitle = document.title;
    document.title = `${article.title} · DevLog`;
    recordRecentVisit({
      path: `/articles/${article.id}`,
      title: article.title,
      type: 'article',
      category: article.category || undefined,
    });
    return () => {
      document.title = prevTitle || DEFAULT_SITE_TITLE;
    };
  }, [article?.id, article?.title, article?.category]);

  const refreshComments = async () => {
    if (!article) return;
    const commentsRes = await getArticleComments(article.id);
    setComments(commentsRes);
  };

  const handleSubmitComment = async () => {
    if (!article || !commentText.trim()) {
      showToast('请填写评论内容', 'info');
      return;
    }
    setSubmitting(true);
    try {
      await submitComment(article.id, isAuthenticated ? { content: commentText } : { nickname: nickname.trim() || undefined, content: commentText });
      setCommentText('');
      await refreshComments();
    } catch (error: any) {
      showToast(errorText(error, '提交失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReply = async (parentId: number) => {
    if (!article || !replyText.trim() || (!isAuthenticated && !replyNickname.trim())) {
      showToast('请填写昵称和回复内容', 'info');
      return;
    }
    try {
      await submitComment(article.id, isAuthenticated
        ? { content: replyText, parent_id: parentId }
        : { nickname: replyNickname, content: replyText, parent_id: parentId });
      setReplyText('');
      setReplyingTo(null);
      setExpandedReplies(prev => ({ ...prev, [parentId]: true }));
      await refreshComments();
    } catch (error: any) {
      showToast(errorText(error, '回复失败'), 'error');
    }
  };

  const updateCommentLikeInTree = (list: CommentWithUser[], commentId: number, liked: boolean, delta: number): CommentWithUser[] =>
    list.map((c) => {
      if (c.id === commentId) {
        return { ...c, like_count: Math.max(0, (c.like_count || 0) + delta) };
      }
      if (c.replies && c.replies.length > 0) {
        return { ...c, replies: updateCommentLikeInTree(c.replies, commentId, liked, delta) };
      }
      return c;
    });

  const setCommentLikeCountInTree = (list: CommentWithUser[], commentId: number, likeCount: number): CommentWithUser[] =>
    list.map((c) => {
      if (c.id === commentId) return { ...c, like_count: likeCount };
      if (c.replies && c.replies.length > 0) return { ...c, replies: setCommentLikeCountInTree(c.replies, commentId, likeCount) };
      return c;
    });

  const handleLike = async (commentId: number) => {
    const willLike = !likedComments.has(commentId);
    setLikedComments(prev => {
      const next = new Set(prev);
      if (willLike) next.add(commentId); else next.delete(commentId);
      return next;
    });
    setComments(prev => updateCommentLikeInTree(prev, commentId, willLike, willLike ? 1 : -1));
    try {
      const result = await likeComment(commentId);
      setComments(prev => setCommentLikeCountInTree(prev, commentId, result.like_count));
      if (result.liked !== willLike) {
        setLikedComments(prev => {
          const next = new Set(prev);
          if (result.liked) next.add(commentId); else next.delete(commentId);
          return next;
        });
      }
    } catch (error: any) {
      setLikedComments(prev => {
        const next = new Set(prev);
        if (willLike) next.delete(commentId); else next.add(commentId);
        return next;
      });
      setComments(prev => updateCommentLikeInTree(prev, commentId, !willLike, willLike ? -1 : 1));
      console.error('点赞失败:', error);
    }
  };

  const handleReport = async (commentId: number) => {
    if (!reportReason) {
      showToast('请选择举报原因', 'info');
      return;
    }
    try {
      await reportComment(commentId, { reason: reportReason, description: reportDescription });
      showToast('举报成功，我们会尽快处理', 'success');
      setReportingComment(null);
      setReportReason('');
      setReportDescription('');
    } catch (error: any) {
      showToast(errorText(error, '举报失败'), 'error');
    }
  };

  const handleArticleLike = async () => {
    if (!article) return;
    try {
      const result = await likeArticle(article.id);
      setArticleLiked(result.liked);
      setArticleLikeCount(result.like_count);
    } catch (error: any) {
      console.error('文章点赞失败:', error);
    }
  };

  const toggleReplies = (commentId: number) => {
    setExpandedReplies(prev => {
      const willExpand = !prev[commentId];
      if (willExpand) {
        const comment = comments.find(c => c.id === commentId);
        if (comment) {
          const allIds = collectAllDescendantIds(comment);
          setExpandedNested(prevNested => {
            const next = new Set(prevNested);
            allIds.forEach(cid => next.add(cid));
            return next;
          });
        }
      } else {
        const comment = comments.find(c => c.id === commentId);
        if (comment) {
          const allIds = collectAllDescendantIds(comment);
          setExpandedNested(prevNested => {
            const next = new Set(prevNested);
            allIds.forEach(cid => next.delete(cid));
            return next;
          });
        }
      }
      return { ...prev, [commentId]: willExpand };
    });
  };

  if (loading) {
    return <DetailSkeleton />;
  }

  if (!article) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <h1 className="text-2xl font-bold text-slate-800 dark:text-white mb-4 transition-colors">文章不存在</h1>
        <Link to="/articles" className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors">返回文章列表</Link>
      </div>
    );
  }

  const hasPreRendered = Boolean(article.rendered_html && article.rendered_html.trim().length > 0);

  const getCommentDisplayName = (comment: CommentWithUser) => comment.is_admin_reply
    ? '作者'
    : (comment.user?.display_name || comment.user?.username || comment.nickname || '匿名读者');

  const countAllComments = (list: Comment[]): number =>
    list.reduce((acc, c) => acc + 1 + countAllComments(c.replies || []), 0);

  const MAX_REPLY_DEPTH = 2;

  const renderCommentMarkdown = (text: string) => (
    <Suspense fallback={<p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{text}</p>}>
      <LazyMarkdownContent compact enableMermaid={false} allowHtml={false} className="dark:text-slate-300 transition-colors">
        {text}
      </LazyMarkdownContent>
    </Suspense>
  );

  const renderReply = (reply: CommentWithUser, depth: number = 1) => {
    const isLong = reply.content.length > COMMENT_MAX_LEN;
    const isTextExpanded = expandedTexts.has(reply.id);
    const nestedReplies = reply.replies || [];
    const isNestedExpanded = expandedNested.has(reply.id);

    const foldedByDepth = depth >= MAX_REPLY_DEPTH && nestedReplies.length > 0;
    const visibleNested = isNestedExpanded
      ? nestedReplies
      : (foldedByDepth ? [] : nestedReplies.slice(0, NESTED_REPLY_LIMIT));
    const showToggle = foldedByDepth || nestedReplies.length > NESTED_REPLY_LIMIT;

    return (
      <div key={reply.id} className={`py-3 transition-colors ${
        reply.is_admin_reply
          ? 'rounded-xl bg-primary-50/50 dark:bg-primary-500/5 border border-primary-200/60 dark:border-primary-500/20 border-l-[3px] border-l-primary-500 dark:border-l-primary-400 px-3.5 my-1'
          : ''
      }`}>
        <div className="flex gap-3">
          {reply.user ? (
            <Avatar name={getCommentDisplayName(reply)} avatarUrl={reply.user.avatar_url} className="w-7 h-7 text-sm" />
          ) : (
            <img
              src={getFileUrl(reply.avatar_url) || `https://api.dicebear.com/7.x/avataaars/svg?seed=${getCommentDisplayName(reply)}`}
              alt={getCommentDisplayName(reply)}
              className={`w-7 h-7 rounded-full bg-slate-200 dark:bg-slate-700 flex-shrink-0 transition-colors ${reply.is_admin_reply ? 'ring-2 ring-primary-400/60' : ''}`}
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
              <span className={`text-sm font-medium transition-colors ${reply.is_admin_reply ? 'text-primary-600 dark:text-primary-400' : 'text-slate-700 dark:text-slate-300'}`}>
                {getCommentDisplayName(reply)}
              </span>
              {reply.is_admin_reply ? (
                <span className="px-1.5 py-0.5 text-[10px] bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-500/30 rounded font-medium transition-colors">作者</span>
              ) : reply.user && (
                <span className="px-1.5 py-0.5 text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded border border-slate-200/80 dark:border-slate-700 transition-colors">用户</span>
              )}
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums transition-colors">{new Date(reply.created_at).toLocaleDateString('zh-CN')}</span>
            </div>
            {isLong && !isTextExpanded ? (
              <div>
                {renderCommentMarkdown(reply.content.slice(0, COMMENT_MAX_LEN) + '...')}
                <button onClick={() => toggleText(reply.id)} className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 mt-1">展开全文</button>
              </div>
            ) : (
              <div>
                {renderCommentMarkdown(reply.content)}
                {isLong && <button onClick={() => toggleText(reply.id)} className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 mt-1">收起</button>}
              </div>
            )}
            <div className="flex items-center gap-4 mt-2 text-xs text-slate-400 dark:text-slate-500">
              <button
                onClick={() => handleLike(reply.id)}
                className={`flex items-center gap-1 hover:text-red-500 transition-colors tabular-nums ${likedComments.has(reply.id) ? 'text-red-500' : ''}`}
              >
                <Icons.Heart
                  key={`${reply.id}-${likedComments.has(reply.id)}`}
                  className={`w-3.5 h-3.5 ${likedComments.has(reply.id) ? 'fill-red-500 like-pop' : ''}`}
                />
                <span>{reply.like_count || 0}</span>
              </button>
              <button
                onClick={() => {
                  if (replyingTo !== reply.id) setReplyText('');
                  setReplyingTo(replyingTo === reply.id ? null : reply.id);
                  setReplyNickname(nickname);
                }}
                className="hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                回复
              </button>
            </div>
            {replyingTo === reply.id && renderReplyForm(reply.id, getCommentDisplayName(reply))}
            {nestedReplies.length > 0 && (
              <div className="mt-2 pl-3 border-l-2 border-slate-200 dark:border-slate-700 transition-colors">
                {visibleNested.length > 0 && (
                  <div className="space-y-0 divide-y divide-slate-100 dark:divide-slate-800 transition-colors">
                    {visibleNested.map(nested => renderReply(nested, depth + 1))}
                  </div>
                )}
                {showToggle && (
                  <button
                    onClick={() => toggleNested(reply.id)}
                    className="mt-1 text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 font-medium flex items-center gap-1"
                  >
                    {isNestedExpanded
                      ? '收起回复 ↑'
                      : foldedByDepth
                        ? `展开 ${countAllComments(nestedReplies)} 条回复 ↓`
                        : `展开更多回复 (${nestedReplies.length - NESTED_REPLY_LIMIT}条) ↓`}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderReplyForm = (targetId: number, displayName: string) => (
    <div className="mt-4 bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-4 transition-colors">
      {!isAuthenticated && (
        <input
          type="text"
          placeholder="你的昵称"
          value={replyNickname}
          onChange={(e) => setReplyNickname(e.target.value)}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none mb-3 dark:text-white transition-colors"
        />
      )}
      <textarea
        placeholder={`回复 @${displayName}...`}
        value={replyText}
        onChange={(e) => setReplyText(e.target.value)}
        className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-lg p-3 text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none resize-none h-20 dark:text-white transition-colors"
      ></textarea>
      <div className="flex justify-end gap-2 mt-2">
        <button onClick={() => setReplyingTo(null)} className="px-3 py-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">取消</button>
        <Button size="sm" onClick={() => handleSubmitReply(targetId)}>发送</Button>
      </div>
    </div>
  );

  const renderComment = (comment: CommentWithUser) => {
    const replies = comment.replies || [];
    const isExpanded = expandedReplies[comment.id];
    const visibleReplies = isExpanded ? replies : replies.slice(0, 2);
    const hasMoreReplies = replies.length > 2;

    return (
      <div key={comment.id} className={`py-5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 transition-colors ${
        comment.is_admin_reply
          ? 'rounded-xl bg-primary-50/50 dark:bg-primary-500/5 border border-primary-200/60 dark:border-primary-500/20 border-l-[3px] border-l-primary-500 dark:border-l-primary-400 px-4 my-1.5'
          : ''
      }`}>
        <div className="flex gap-3">
          {comment.user ? (
            <Avatar name={getCommentDisplayName(comment)} avatarUrl={comment.user.avatar_url} className="w-10 h-10 text-lg" />
          ) : (
            <img
              src={getFileUrl(comment.avatar_url) || `https://api.dicebear.com/7.x/avataaars/svg?seed=${getCommentDisplayName(comment)}`}
              alt={getCommentDisplayName(comment)}
              className={`w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-700 flex-shrink-0 transition-colors ${comment.is_admin_reply ? 'ring-2 ring-primary-400/60' : ''}`}
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2">
              <span className={`font-medium transition-colors ${comment.is_admin_reply ? 'text-primary-600 dark:text-primary-400' : 'text-slate-800 dark:text-slate-200'}`}>
                {getCommentDisplayName(comment)}
              </span>
              {comment.is_admin_reply ? (
                <span className="px-2 py-0.5 text-[10px] bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-500/30 rounded font-medium transition-colors">作者</span>
              ) : comment.user && (
                <span className="px-2 py-0.5 text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded font-medium border border-slate-200/80 dark:border-slate-700 transition-colors">用户</span>
              )}
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums transition-colors">{new Date(comment.created_at).toLocaleDateString('zh-CN')}</span>
            </div>
            {comment.content.length > COMMENT_MAX_LEN && !expandedTexts.has(comment.id) ? (
              <div>
                {renderCommentMarkdown(comment.content.slice(0, COMMENT_MAX_LEN) + '...')}
                <button onClick={() => toggleText(comment.id)} className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 mt-1">展开全文</button>
              </div>
            ) : (
              <div>
                {renderCommentMarkdown(comment.content)}
                {comment.content.length > COMMENT_MAX_LEN && <button onClick={() => toggleText(comment.id)} className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 mt-1">收起</button>}
              </div>
            )}

            <div className="flex items-center gap-5 text-sm text-slate-400 dark:text-slate-500 transition-colors">
              <button
                onClick={() => handleLike(comment.id)}
                className={`flex items-center gap-1.5 hover:text-red-500 transition-colors ${likedComments.has(comment.id) ? 'text-red-500' : ''}`}
              >
                <Icons.Heart
                  key={`${comment.id}-${likedComments.has(comment.id)}`}
                  className={`w-4 h-4 ${likedComments.has(comment.id) ? 'fill-red-500 like-pop' : ''}`}
                />
                <span>{comment.like_count || 0}</span>
              </button>
              <button
                onClick={() => {
                  if (replyingTo !== comment.id) setReplyText('');
                  setReplyingTo(replyingTo === comment.id ? null : comment.id);
                  setReplyNickname(nickname);
                }}
                className="hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                回复
              </button>
              {!comment.is_admin_reply && (
                <button
                  onClick={() => setReportingComment(reportingComment === comment.id ? null : comment.id)}
                  className="hover:text-red-500 dark:hover:text-red-400 transition-colors ml-auto"
                >
                  举报
                </button>
              )}
            </div>

            {replyingTo === comment.id && renderReplyForm(comment.id, getCommentDisplayName(comment))}

            {reportingComment === comment.id && (
              <div className="mt-4 bg-red-50 dark:bg-red-900/10 rounded-xl p-4 border border-red-100 dark:border-red-900/30 transition-colors">
                <div className="text-sm font-medium text-red-700 dark:text-red-400 mb-3 transition-colors">举报原因</div>
                <div className="flex flex-wrap gap-2 mb-3">
                  {REPORT_REASONS.map(r => (
                    <button
                      key={r.value}
                      onClick={() => setReportReason(r.value)}
                      className={`px-3 py-1.5 rounded-lg text-sm transition-all ${reportReason === r.value
                        ? 'bg-red-500 text-white'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-red-300 dark:hover:border-red-700'
                        }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <textarea
                  placeholder="补充说明（可选）"
                  value={reportDescription}
                  onChange={(e) => setReportDescription(e.target.value)}
                  className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-3 text-sm focus:outline-none resize-none h-16 dark:text-white transition-colors"
                ></textarea>
                <div className="flex justify-end gap-2 mt-2">
                  <button onClick={() => { setReportingComment(null); setReportReason(''); }} className="px-3 py-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors">取消</button>
                  <button onClick={() => handleReport(comment.id)} className="px-4 py-1.5 text-sm bg-red-500 text-white rounded-lg hover:bg-red-600 transition-colors">提交</button>
                </div>
              </div>
            )}

            {replies.length > 0 && (
              <div className="mt-4 pl-3 border-l-2 border-slate-200 dark:border-slate-700 transition-colors">
                <div className="space-y-0 divide-y divide-slate-100 dark:divide-slate-800 transition-colors">
                  {visibleReplies.map(reply => renderReply(reply))}
                </div>
                {hasMoreReplies && (
                  <button
                    onClick={() => toggleReplies(comment.id)}
                    className="mt-2 text-sm text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-medium transition-colors"
                  >
                    {isExpanded ? '收起 ↑' : `查看更多回复 (${replies.length - 2}条)`}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const handleScrollToComments = () => {
    const commentsSection = document.getElementById('comments-section');
    if (commentsSection) {
      commentsSection.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const canonicalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/articles/${article.id}` : `/articles/${article.id}`;
  const forumDiscussionUrl = buildForumDiscussionUrl('article', article.id, article.title);
  const compareUrl = `/compare?ids=a:${article.id}`;
  const deconstructUrl = `/deconstruct?article_id=${article.id}`;

  const readingGaugeCard = (
    <section
      aria-label="阅读进度与剩余时间"
      data-testid="toc-reading-gauge"
      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 p-3 space-y-2.5 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-[11px] font-semibold tabular-nums leading-tight ${
            readingStatus.completed
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-slate-700 dark:text-slate-200'
          }`}
          aria-live="polite"
        >
          {readingStatus.text}
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={readProgressPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="全文阅读进度"
        className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${
            readingStatus.completed
              ? 'bg-emerald-500 dark:bg-emerald-400'
              : 'bg-primary-500 dark:bg-primary-400'
          }`}
          style={{ width: `${Math.min(100, Math.max(0, readProgressPct))}%` }}
        />
      </div>

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={handleToggleArticleCompleted}
          aria-pressed={articleCompleted}
          className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
            articleCompleted
              ? 'border-emerald-300/90 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/25'
              : 'border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
          }`}
        >
          {articleCompleted ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Circle className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          )}
          <span>{articleCompleted ? '已通关研读' : '标记已通关研读'}</span>
        </button>
        <Link
          to="/collections"
          className="w-full inline-flex items-center justify-between rounded-lg px-2.5 py-1 text-[11px] font-medium text-primary-700 dark:text-primary-300 bg-primary-50/70 dark:bg-primary-500/10 hover:bg-primary-100/80 dark:hover:bg-primary-500/20 no-underline hover:no-underline transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Library className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">所属专著书架</span>
          </span>
          <Icons.ArrowRight className="w-3 h-3 shrink-0" />
        </Link>
      </div>
    </section>
  );

  return (
    <div
      data-zen-mode={zenMode ? 'true' : 'false'}
      data-paper-theme={readerPrefs.paperTheme}
      className={`relative min-h-screen ${themeClasses.pageBgClass} pb-28 md:pb-24`}
    >
      <ReadingProgressBar />

      {resumePrompt && (
        <div
          role="status"
          aria-live="polite"
          data-testid="resume-reading-banner"
          data-quote-ignore="true"
          className="fixed top-20 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-24px)] flex items-center gap-2 rounded-full border border-indigo-200/90 dark:border-indigo-500/40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3.5 py-2 shadow-xl shadow-slate-900/10 dark:shadow-black/40 text-xs sm:text-[13px] print:hidden animate-fade-in"
        >
          <button
            type="button"
            data-testid="resume-reading-action"
            onClick={handleResumeReading}
            className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-100 hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer truncate"
          >
            <span aria-hidden="true">📖</span>
            <span className="truncate">上次读到 {resumePrompt.percent}%，点击一键续读 →</span>
          </button>
          <button
            type="button"
            data-testid="resume-reading-close"
            onClick={handleDismissResume}
            aria-label="关闭续读提示"
            className="inline-flex items-center justify-center w-5 h-5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      <div className="max-w-screen-2xl mx-auto flex gap-0">
        {/* 侧边栏阅读进度仪表与目录 */}
        {!zenMode && (
          <aside
            aria-label="阅读进度与目录大纲"
            className="hidden xl:block w-56 2xl:w-60 flex-shrink-0 pt-8 ml-4 2xl:ml-6 no-print"
          >
            <div className="sticky top-24 space-y-3">
              {readingGaugeCard}
              {headings.length > 1 && (
                <ReadingOutline
                  headings={headings}
                  activeId={activeHeading}
                  asideClassName="w-full [&>div]:static [&>div>nav]:max-h-[calc(100vh-20rem)]"
                />
              )}
            </div>
          </aside>
        )}

        {/* 主要内容 */}
        <main className="flex-1 min-w-0">
          <div className={`${zenMode ? 'max-w-[860px]' : 'max-w-4xl'} mx-auto px-3.5 sm:px-6 py-5 sm:py-8 relative transition-all duration-300`}>

            {/* 面包屑与文章头 */}
            <div className="mb-5 sm:mb-6">
              <div className="flex items-center justify-between gap-2 sm:gap-3 mb-4 sm:mb-5">
                <button
                  type="button"
                  onClick={() => window.history.length > 1 ? navigate(-1) : navigate('/articles')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 group transition-colors shrink-0"
                >
                  <Icons.ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
                  返回
                </button>

                {!zenMode && headings.length > 1 && (
                  <ReadingOutlineTrigger
                    count={headings.length}
                    activeIndex={activeHeadingIndex}
                    onClick={() => setShowMobileTOC(true)}
                  />
                )}
              </div>

              <h1 className="text-2xl sm:text-4xl sm:leading-tight tracking-tight font-bold text-slate-900 dark:text-white mb-4 sm:mb-5 break-words transition-colors">
                {article.is_pinned && (
                  <span
                    className="inline-flex items-center align-middle mr-2.5 px-2 py-0.5 rounded-md text-xs font-medium bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/20"
                    title="置顶文章"
                  >
                    置顶
                  </span>
                )}
                {article.title}
              </h1>

              <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-2 text-xs sm:text-sm text-slate-500 dark:text-slate-400 transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={getFileUrl(article.author?.avatar_url) || `https://api.dicebear.com/7.x/notionists/svg?seed=${article.author?.username || 'admin'}`}
                    className="w-7 h-7 rounded-full border border-slate-200/80 dark:border-slate-700 transition-colors shrink-0"
                    alt="Author"
                  />
                  <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[160px] sm:max-w-none">{article.author?.display_name || article.author?.username || '管理员'}</span>
                </div>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Icons.Calendar className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                  {article.published_at ? new Date(article.published_at).toLocaleDateString('zh-CN') : '未发布'}
                </span>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Icons.Clock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                  {article.read_time_minutes || 5} 分钟阅读
                </span>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums" title="阅读量">
                  <Icons.Eye className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                  {article.view_count}
                </span>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  title="导出为白底黑墨学术 PDF"
                  className="no-print inline-flex items-center gap-1.5 rounded-md border border-slate-200/80 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
                >
                  <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>导出 PDF</span>
                </button>
              </div>
            </div>

            {/* 文章内容 */}
            <div className={`${themeClasses.cardClass} rounded-2xl border p-4 sm:p-8 md:p-10 mb-6 sm:mb-8 min-w-0 overflow-x-clip transition-colors duration-300`}>
              <div className="mb-5 sm:mb-6">
                <ReaderStudioBar
                  docKey={`article:${article.id}`}
                  title={article.title}
                  proseContainerRef={proseContainerRef}
                  fallbackMarkdown={article.content_md || article.summary || ''}
                  prefs={readerPrefs}
                  onChangePrefs={handleChangePrefs}
                  zenMode={zenMode}
                  onToggleZen={handleToggleZen}
                  noteCount={notes.length}
                  onOpenNotebook={() => setNotebookOpen(true)}
                />
              </div>
              <ConceptGlossaryPopover
                proseContainerRef={proseContainerRef}
                title={article.title}
                summary={article.summary}
                tags={articleTagNames}
                contentText={conceptScanText}
                className="mb-5 sm:mb-6"
              />
              {(() => {
                let intro: { summary?: string; questions?: string[] } | null = null;
                try {
                  intro = article.ai_intro ? JSON.parse(article.ai_intro) : null;
                } catch {
                  intro = null;
                }
                const hasAiIntro = Boolean(intro?.summary && intro.summary.trim().length > 0);
                const introQuestions = Array.isArray(intro?.questions)
                  ? intro.questions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
                  : [];
                const askPoro = (q: string) => {
                  window.dispatchEvent(
                    new CustomEvent('poro-ask', {
                      detail: { question: `关于《${article.title}》：${q}` },
                    }),
                  );
                };

                return (
                  <>
                    {article.summary && (
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 border-l-[3px] border-l-primary-500 dark:border-l-primary-400 bg-slate-50/85 dark:bg-slate-800/40 px-4 py-3.5 sm:px-5 sm:py-4 mb-5 sm:mb-6 transition-colors">
                        <div className="flex items-start gap-3">
                          <Icons.FileText className="w-4 h-4 text-primary-500 dark:text-primary-400 shrink-0 mt-1" />
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1">
                              文章摘要
                            </div>
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-[15px] break-words transition-colors">
                              {article.summary}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {hasAiIntro && intro && (
                      <section
                        aria-label="30秒核心导读"
                        className="mb-6 sm:mb-7 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 overflow-hidden transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-slate-200/70 dark:border-slate-800/80">
                          <div className="flex items-center gap-2 min-w-0">
                            <span aria-hidden="true" className="text-sm">⚡</span>
                            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white tracking-tight">
                              30s 核心导读
                            </span>
                            <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                              AI 提炼
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIntroOpen((prev) => !prev)}
                            aria-expanded={introOpen}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors shrink-0"
                          >
                            <span>{introOpen ? '收起' : '展开'}</span>
                            <Icons.ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-150 ${introOpen ? 'rotate-180' : ''}`}
                            />
                          </button>
                        </div>

                        {introOpen && (
                          <div className="px-4 sm:px-5 py-4 space-y-3.5">
                            <p className="text-slate-600 dark:text-slate-300 leading-relaxed text-sm sm:text-[15px] break-words">
                              {intro.summary}
                            </p>
                            {introQuestions.length > 0 && (
                              <div>
                                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                                  想深入？点击问题让小魄罗继续追问
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {introQuestions.map((q, i) => (
                                    <button
                                      key={i}
                                      type="button"
                                      onClick={() => askPoro(q)}
                                      className="group inline-flex items-start gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-1.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 max-w-full transition-colors"
                                    >
                                      <Icons.MessageSquare className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400 shrink-0 mt-0.5" />
                                      <span className="break-words">{q}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </section>
                    )}
                  </>
                );
              })()}

              <article
                ref={proseContainerRef}
                className={`prose prose-slate dark:prose-invert prose-base sm:prose-lg min-w-0 max-w-none pb-24 prose-headings:scroll-mt-24 prose-headings:tracking-tight prose-a:text-primary-600 dark:prose-a:text-primary-400 prose-a:no-underline hover:prose-a:underline prose-img:rounded-xl transition-colors ${themeClasses.proseSizeClass} ${themeClasses.proseThemeClass}`}
              >
                {hasPreRendered ? (
                  <PreRenderedArticle html={article.rendered_html as string} className={`!max-w-none ${themeClasses.proseThemeClass}`} />
                ) : article.content_md ? (
                  <Suspense fallback={<div className="py-8 text-center text-sm text-slate-400">正在渲染文章内容...</div>}>
                    <LazyMarkdownContent allowHtml className={`!max-w-none ${themeClasses.proseThemeClass}`}>{article.content_md}</LazyMarkdownContent>
                  </Suspense>
                ) : (
                  <p className="text-slate-400 dark:text-slate-500 text-center py-8 transition-colors">暂无内容</p>
                )}
              </article>

              <SelectionQuoteToolbar
                containerRef={proseContainerRef}
                title={article.title}
                url={canonicalUrl}
                onQuoteToComment={handleQuoteToComment}
              />
            </div>

            {/* 极客微互动表情反应条 */}
            <ReactionBar targetType="article" targetId={article.id} className="mb-4" />

            {/* 社区思辨与算法实验室联动入口 */}
            <div
              data-quote-ignore="true"
              className="mb-6 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 transition-colors"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  延伸思辨与代码验证
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {labRelevant
                    ? '本文涉及 RL / 优化器 / 推理架构核心原理，欢迎发起论坛思辨或前往算法实验室直观调参'
                    : '有不同观点、反例或实践补充？一键带入极客社区发起专题讨论'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to={forumDiscussionUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline"
                >
                  <span aria-hidden="true">💬</span>
                  <span>在极客论坛发起本文专题思辨</span>
                </Link>
                <Link
                  to="/lab"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline ${
                    labRelevant
                      ? 'border-indigo-300/90 dark:border-indigo-500/45 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25'
                      : 'border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
                  }`}
                >
                  <span aria-hidden="true">🧪</span>
                  <span>打开算法实验室</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('devlog:open-citation', {
                        detail: {
                          type: 'article',
                          id: article.id,
                          slug: article.slug,
                          title: article.title,
                          author: article.author?.username || 'QianXi',
                          publishedAt: article.published_at || article.created_at,
                          category: article.category,
                          summary: article.summary,
                          content: article.content_md || article.summary,
                          url: canonicalUrl,
                        },
                      }),
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <span aria-hidden="true">📑</span>
                  <span>引用本文</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('devlog:open-offline-vault', {
                        detail: {
                          kind: 'article',
                          id: article.id,
                          title: article.title,
                          slug: article.slug,
                          summary: article.summary,
                          category: article.category,
                          contentMd: article.content_md,
                          renderedHtml: article.rendered_html,
                          publishedAt: article.published_at || article.created_at,
                          autoSave: true,
                        },
                      }),
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <span aria-hidden="true">📥</span>
                  <span>离线缓存</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('devlog:open-share-poster', {
                        detail: {
                          type: 'article',
                          id: article.id,
                          title: article.title,
                          subtitle: article.summary || '',
                          quote: article.summary || '',
                          category: article.category || '原创文章',
                          tags: articleTagNames,
                          url: canonicalUrl,
                          metrics: {
                            views: article.view_count,
                            likes: articleLikeCount,
                            readMinutes: article.read_time_minutes || 5,
                          },
                        },
                      }),
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-amber-300 dark:hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <span aria-hidden="true">🖼️</span>
                  <span>生成分享海报</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="no-print inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 hover:text-slate-900 dark:hover:text-white px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>导出 PDF</span>
                </button>
                <Link
                  to={compareUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200/90 dark:border-sky-500/40 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline"
                >
                  <Swords className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>加入对比</span>
                </Link>
                <Link
                  to={deconstructUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200/90 dark:border-violet-500/40 bg-violet-50/70 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-100/80 dark:hover:bg-violet-500/20 px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline"
                >
                  <Microscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>四棱镜拆解</span>
                </Link>
                <Link
                  to="/collections"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline"
                >
                  <Library className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>专著书架</span>
                </Link>
                <button
                  type="button"
                  onClick={handleToggleArticleCompleted}
                  aria-pressed={articleCompleted}
                  className={`xl:hidden inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    articleCompleted
                      ? 'border-emerald-300/90 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/25'
                      : 'border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
                  }`}
                >
                  {articleCompleted ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  )}
                  <span>{articleCompleted ? '已通关研读' : '标记已通关研读'}</span>
                </button>
              </div>
            </div>

            {/* 文章底部标签与分享 */}
            <div className="border-t border-slate-200/80 dark:border-slate-800 pt-5 sm:pt-6 mb-6 sm:mb-8 transition-colors">
              <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
                {article.tags && article.tags.length > 0 ? (
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <Icons.Tags className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0 transition-colors" />
                    {article.tags.map(tag => (
                      <Link key={tag.id} to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                        className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 rounded-md text-xs font-medium hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline">
                        #{tag.name}
                      </Link>
                    ))}
                  </div>
                ) : <div></div>}

                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleArticleLike}
                    className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-colors text-xs border tabular-nums ${articleLiked
                      ? 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 border-red-200 dark:border-red-500/30'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-red-200 dark:hover:border-red-500/40 hover:text-red-500 dark:hover:text-red-400'
                      }`}
                  >
                    <Icons.ThumbsUp className={`w-3.5 h-3.5 ${articleLiked ? 'fill-current' : ''}`} />
                    <span>{articleLiked ? '已赞' : '点赞'}</span>
                    <span className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-[11px] transition-colors">{articleLikeCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(window.location.href);
                      showToast('文章链接已复制', 'success');
                    }}
                    className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors text-xs font-medium"
                  >
                    <Icons.Share2 className="w-3.5 h-3.5" />
                    <span>分享</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 上一篇/下一篇导航 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-6 sm:mb-8">
              {prevArticle ? (
                <Link
                  to={`/articles/${prevArticle.id}`}
                  onMouseEnter={() => prefetchArticleDetail(prevArticle.id)}
                  onFocus={() => prefetchArticleDetail(prevArticle.id)}
                  className="group min-w-0 p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors bg-white dark:bg-slate-900/90 relative overflow-hidden no-underline hover:no-underline"
                >
                  <div className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 mb-1 flex items-center gap-1 transition-colors">
                    <Icons.ArrowLeft className="w-3 h-3" /> 上一篇
                  </div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-1 break-words transition-colors">{prevArticle.title}</div>
                </Link>
              ) : (
                <div className="p-4 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 flex items-center justify-center text-xs transition-colors">已是第一篇</div>
              )}

              {nextArticle ? (
                <Link
                  to={`/articles/${nextArticle.id}`}
                  onMouseEnter={() => prefetchArticleDetail(nextArticle.id)}
                  onFocus={() => prefetchArticleDetail(nextArticle.id)}
                  className="group min-w-0 p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors bg-white dark:bg-slate-900/90 relative overflow-hidden text-right no-underline hover:no-underline"
                >
                  <div className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 mb-1 flex items-center gap-1 justify-end transition-colors">
                    下一篇 <Icons.ChevronRight className="w-3 h-3" />
                  </div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-1 break-words transition-colors">{nextArticle.title}</div>
                </Link>
              ) : (
                <div className="p-4 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 flex items-center justify-center text-xs transition-colors">已是最后一篇</div>
              )}
            </div>

            {/* 评论区 */}
            <div id="comments-section" className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-8 transition-colors">
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-5 sm:mb-6 flex items-center gap-2 transition-colors">
                <Icons.MessageCircle className="w-5 h-5 text-primary-500 dark:text-primary-400" />
                评论 <span className="text-slate-400 dark:text-slate-500 text-sm font-normal tabular-nums">({countAllComments(comments)})</span>
              </h3>

              <div className="bg-slate-50/80 dark:bg-slate-950/50 rounded-xl p-3.5 sm:p-5 mb-6 sm:mb-7 border border-slate-200/80 dark:border-slate-800 transition-colors">
                <div className="flex gap-2.5 sm:gap-3.5 mb-2">
                  <div className="hidden sm:flex w-9 h-9 rounded-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 items-center justify-center text-sm font-semibold text-slate-600 dark:text-slate-300 flex-shrink-0 transition-colors">
                    {nickname ? nickname[0].toUpperCase() : <Icons.User className="w-4 h-4 text-slate-400 dark:text-slate-500" />}
                  </div>
                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input type="text" placeholder="你的昵称（可选）" value={nickname} onChange={(e) => setNickname(e.target.value)}
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-lg px-3.5 py-2 text-sm focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 focus:outline-none dark:text-white transition-colors" />
                      <input type="email" placeholder="邮箱（可选）"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-lg px-3.5 py-2 text-sm focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 focus:outline-none dark:text-white transition-colors" />
                    </div>
                    <textarea
                      ref={commentTextareaRef}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-lg p-3.5 text-sm focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 focus:outline-none resize-none h-28 dark:text-white transition-colors"
                      placeholder="写下你的想法..."
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                    ></textarea>
                    <div className="flex justify-end">
                      <Button onClick={handleSubmitComment} disabled={submitting} className="bg-primary-600 dark:bg-primary-500 hover:bg-primary-700 dark:hover:bg-primary-600 text-white px-5">
                        {submitting ? '发布中...' : (
                          <span className="flex items-center gap-2"><Icons.Send className="w-3.5 h-3.5" /> 发布评论</span>
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              {comments.length === 0 ? (
                <div className="text-center text-slate-400 dark:text-slate-500 py-10 bg-slate-50/50 dark:bg-slate-950/30 rounded-xl border border-dashed border-slate-200/80 dark:border-slate-800 transition-colors">
                  <Icons.MessageCircle className="w-7 h-7 mx-auto mb-2.5 text-slate-300 dark:text-slate-600" />
                  <p className="text-sm">还没有评论，来抢沙发吧！</p>
                </div>
              ) : (
                <div className="space-y-4">{comments.map(comment => renderComment(comment))}</div>
              )}
            </div>
          </div>
        </main>

        {/* 右侧边栏（Zen 模式下隐藏；1280px~1679px 为右侧悬浮圆钮预留 64px 安全避让轨，确保 0 像素重叠） */}
        {!zenMode && (
          <div
            data-article-sidebar-rail="true"
            className="pt-8 xl:pr-16 min-[1680px]:pr-0"
          >
            <ArticleSidebar article={article} relatedArticles={relatedArticles} />
          </div>
        )}
      </div>

      {/* 悬浮操作栏（Zen 模式下隐藏） */}
      {!zenMode && (
        <FloatingActions
          likeCount={articleLikeCount}
          liked={articleLiked}
          commentCount={comments.length}
          onLike={handleArticleLike}
          onScrollToComments={handleScrollToComments}
        />
      )}

      {/* 科研随文笔记抽屉 */}
      <ArticleNotebookDrawer
        open={notebookOpen}
        onClose={() => setNotebookOpen(false)}
        docType="article"
        docId={article.id}
        title={article.title}
        url={canonicalUrl}
        category={article.category}
        tags={articleTagNames}
        summary={article.summary}
        activeHeading={activeHeading}
        proseContainerRef={proseContainerRef}
        notes={notes}
        onNotesChange={setNotes}
      />

      {/* 移动端目录抽屉 */}
      <ReadingOutlineMobileDrawer
        open={showMobileTOC}
        onClose={() => setShowMobileTOC(false)}
        headings={headings}
        activeId={activeHeading}
      />

      {/* 学术配图高清灯箱 2.0 */}
      {activeLightboxFigure &&
        lightboxIndex !== null &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="学术配图高清灯箱"
            data-testid="academic-figure-lightbox"
            data-quote-ignore="true"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeFigureLightbox();
            }}
            className="fixed inset-0 z-[120] flex flex-col bg-slate-950/92 backdrop-blur-md text-slate-100 select-none print:hidden"
          >
            {/* 顶部控制栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-3 border-b border-white/10 bg-slate-950/75">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  data-testid="lightbox-counter"
                  className="inline-flex items-center rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-mono font-medium tabular-nums text-white"
                >
                  图 {lightboxIndex + 1} / {lightboxFigures.length}
                </span>
                <div
                  role="group"
                  aria-label="图片缩放倍率"
                  className="inline-flex items-center rounded-lg border border-white/15 bg-white/5 p-0.5"
                >
                  {FIGURE_ZOOM_LEVELS.map((level) => {
                    const active = lightboxZoom === level;
                    return (
                      <button
                        key={level}
                        type="button"
                        aria-pressed={active}
                        data-testid={`lightbox-zoom-${level}`}
                        onClick={() => setLightboxZoom(level)}
                        className={`px-2.5 py-1 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-500 text-white shadow-sm'
                            : 'text-slate-300 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {level}×
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  data-testid="lightbox-copy-link"
                  onClick={handleCopyFigureLink}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs font-medium text-slate-100 transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">复制原图链接</span>
                </button>
                <a
                  href={resolveAbsoluteFigureUrl(activeLightboxFigure.src)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="lightbox-open-new-tab"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs font-medium text-slate-100 no-underline hover:no-underline transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">新标签打开原图</span>
                </a>
                <button
                  type="button"
                  aria-label="关闭灯箱"
                  data-testid="lightbox-close"
                  onClick={closeFigureLightbox}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-white/15 bg-white/5 hover:bg-rose-500/80 hover:border-rose-400 text-slate-100 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 中央舞台（支持 1× / 2× / 2.5× 缩放与滚动审阅） */}
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget) closeFigureLightbox();
              }}
              className="relative flex-1 min-h-0 flex items-center justify-center overflow-auto p-4 sm:p-8"
            >
              {lightboxFigures.length > 1 && (
                <button
                  type="button"
                  aria-label="上一张配图"
                  data-testid="lightbox-prev"
                  onClick={() => stepFigureLightbox(-1)}
                  className="fixed left-3 sm:left-6 top-1/2 -translate-y-1/2 z-10 inline-flex items-center justify-center w-10 h-10 rounded-full border border-white/20 bg-slate-900/80 hover:bg-slate-800 text-white shadow-lg transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                </button>
              )}

              <img
                src={activeLightboxFigure.src}
                alt={activeLightboxFigure.alt || `图 ${lightboxIndex + 1}`}
                data-testid="lightbox-image"
                data-zoom={String(lightboxZoom)}
                draggable={false}
                style={{
                  transform: `scale(${lightboxZoom})`,
                  transformOrigin: 'center center',
                }}
                className="max-h-[calc(100vh-11rem)] max-w-[calc(100vw-4rem)] object-contain rounded-lg bg-white/95 p-1 shadow-2xl transition-transform duration-150 ease-out"
              />

              {lightboxFigures.length > 1 && (
                <button
                  type="button"
                  aria-label="下一张配图"
                  data-testid="lightbox-next"
                  onClick={() => stepFigureLightbox(1)}
                  className="fixed right-3 sm:right-6 top-1/2 -translate-y-1/2 z-10 inline-flex items-center justify-center w-10 h-10 rounded-full border border-white/20 bg-slate-900/80 hover:bg-slate-800 text-white shadow-lg transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* 底部图注与快捷键提示 */}
            <div className="px-4 sm:px-6 py-3 border-t border-white/10 bg-slate-950/75 text-center space-y-1">
              {activeLightboxFigure.alt && (
                <p
                  data-testid="lightbox-caption"
                  className="text-xs sm:text-sm text-slate-200 max-w-4xl mx-auto break-words leading-relaxed"
                >
                  {activeLightboxFigure.alt}
                </p>
              )}
              <p className="text-[11px] text-slate-400">
                {lightboxFigures.length > 1 ? '方向键 ← / → 切换配图 · ' : ''}
                点击背景或按 Esc 关闭
              </p>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default ArticleDetail;
