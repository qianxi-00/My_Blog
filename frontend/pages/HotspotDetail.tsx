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
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icons } from '../components/Icons';
import PreRenderedArticle from '../components/PreRenderedArticle';
import HotspotFloatingToolbar from '../components/HotspotFloatingToolbar';
import HotspotSeriesDirectory from '../components/HotspotSeriesDirectory';
import ReactionBar from '../components/ReactionBar';
import SelectionQuoteToolbar from '../components/SelectionQuoteToolbar';
import ReaderStudioBar, { getReaderThemeClasses } from '../components/ReaderStudioBar';
import ArticleNotebookDrawer from '../components/ArticleNotebookDrawer';
import ConceptGlossaryPopover from '../components/ConceptGlossaryPopover';
import { useToast } from '../components/Toast';
import ReadingOutline, {
  ReadingOutlineMobileDrawer,
  ReadingOutlineTrigger,
} from '../components/ReadingOutline';
import ReadingProgressBar from '../components/ReadingProgressBar';
import {
  extractHeadingsFromMarkdown,
  stripLeadingFrontmatter,
} from '../utils/headings';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import { recordRecentVisit } from '../utils/commandHistory';
import {
  isLessonCompleted,
  LEARNING_PROGRESS_EVENT,
  readCompletedLessonKeys,
  toggleLessonCompleted,
} from '../utils/learningProgress';
import {
  buildForumDiscussionUrl,
  isLabRelevantTopic,
  readDocNotes,
  ReaderNoteItem,
  ReaderPreferences,
  readReaderPrefs,
  resolveDisplayHotspotTags,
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
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { sendViewBeacon } from '../api/stats';
import {
  AdjacentHotspotItem,
  getCachedHotspotDetail,
  getHotspotDetailFast,
  getLearningPaths,
  HotTopicDetail,
  SeriesInfo,
  HotTopicSource,
  prefetchHotspotDetail,
} from '../api/hotspots';

// 仅在缺失预渲染 rendered_html 时才按需加载重型 Markdown 解析器
const LazyMarkdownContent = lazyWithRetry(() => import('../components/MarkdownContent'));
// 评论区依赖 MarkdownContent，延后到正文渲染后再挂载加载，绝不阻塞阅读首屏
const LazyHotspotComments = lazyWithRetry(() => import('../components/HotspotComments'));

const DEFAULT_SITE_TITLE = '千禧的个人博客 — AI 与大模型实战笔记';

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

export const buildHotspotSectionUrl = (hotspotId: number, headingId: string): string => {
  const basePath = `/hotspots/${hotspotId}`;
  const hash = `#${encodeURIComponent(headingId)}`;
  if (typeof window === 'undefined') return `${basePath}${hash}`;
  return `${window.location.origin}${basePath}${hash}`;
};

const SECTION_ANCHOR_BTN_CLASS =
  'section-anchor-btn no-print ml-2 inline-flex items-center justify-center align-middle rounded-md border border-transparent px-1.5 py-0.5 text-sm font-mono font-normal text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-primary-50/70 dark:hover:bg-primary-500/10 hover:border-primary-200/70 dark:hover:border-primary-500/30 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 transition-all cursor-pointer select-none';

const formatDateTime = (value?: string) => {
  if (!value) return '暂无';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN');
};

const formatDateOnly = (value?: string) => {
  if (!value) return '';
  const datePart = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart.replace(/-/g, '/') : value;
};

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

const HotspotDetail: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const numericId = id && !Number.isNaN(Number(id)) ? Number(id) : null;
  const cachedInitial = numericId ? getCachedHotspotDetail(numericId) : undefined;

  const [hotspot, setHotspot] = useState<HotTopicDetail | null>(
    cachedInitial && cachedInitial.status === 'published' ? cachedInitial : null,
  );
  const [loading, setLoading] = useState(!cachedInitial);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [activeHeading, setActiveHeading] = useState('');
  const [showMobileTOC, setShowMobileTOC] = useState(false);
  const [commentsReady, setCommentsReady] = useState(false);
  const [tldrOpen, setTldrOpen] = useState(true);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPreferences>(() => readReaderPrefs());
  const [zenMode, setZenMode] = useState(false);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [notes, setNotes] = useState<ReaderNoteItem[]>([]);
  const [dockReceded, setDockReceded] = useState(false);
  const [readProgressPct, setReadProgressPct] = useState(0);
  const [completedLessonKeys, setCompletedLessonKeys] = useState<string[]>(() =>
    readCompletedLessonKeys(),
  );
  const [resumePrompt, setResumePrompt] = useState<ReadingPositionEntry | null>(null);
  const [lightboxFigures, setLightboxFigures] = useState<AcademicFigureItem[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<FigureZoomLevel>(1);
  const resumeDismissTimerRef = useRef<number | null>(null);
  const activeHeadingRef = useRef<string>('');
  const lastScrollYRef = useRef(0);
  const proseContainerRef = useRef<HTMLElement | null>(null);

  const activeLightboxFigure =
    lightboxIndex !== null && lightboxIndex >= 0 && lightboxIndex < lightboxFigures.length
      ? lightboxFigures[lightboxIndex]
      : null;

  const closeFigureLightbox = useCallback(() => {
    setLightboxIndex(null);
    setLightboxZoom(1);
  }, []);

  const stepFigureLightbox = useCallback(
    (delta: number) => {
      setLightboxIndex((prev) => {
        if (prev === null || lightboxFigures.length <= 1) return prev;
        return (prev + delta + lightboxFigures.length) % lightboxFigures.length;
      });
      setLightboxZoom(1);
    },
    [lightboxFigures.length],
  );

  const handleCopyFigureLink = useCallback(async () => {
    if (!activeLightboxFigure) return;
    const url = resolveAbsoluteFigureUrl(activeLightboxFigure.src);
    const ok = await copyToClipboard(url);
    showToast(ok ? '原图链接已复制' : '复制链接失败，请手动复制', ok ? 'success' : 'error');
  }, [activeLightboxFigure, showToast]);

  const handleCopySectionLink = useCallback(
    async (headingId: string) => {
      if (!hotspot?.id || !headingId) return;
      const url = buildHotspotSectionUrl(hotspot.id, headingId);
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState(null, '', `#${headingId}`);
      }
      const ok = await copyToClipboard(url);
      showToast(ok ? '章节直链已复制' : '复制章节链接失败，请手动复制', ok ? 'success' : 'error');
    },
    [hotspot?.id, showToast],
  );

  // 学术配图高清灯箱 2.0：捕获阶段拦截 .prose img 与 [data-media-zoom="img"] 点击，
  // 放行 .no-lightbox、KaTeX 公式放大镜与 Mermaid SVG 矢量灯箱。
  useEffect(() => {
    setLightboxIndex(null);
    setLightboxFigures([]);
    setLightboxZoom(1);

    const proseEl = proseContainerRef.current;
    if (!proseEl || loading || !hotspot) return;

    const handleCaptureClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.katex') || target.closest('[data-media-zoom="svg"]')) return;

      const anchorBtn = target.closest<HTMLElement>('[data-section-anchor]');
      if (anchorBtn && proseEl.contains(anchorBtn)) {
        const headingId = anchorBtn.getAttribute('data-section-anchor') || '';
        if (headingId) {
          event.preventDefault();
          event.stopPropagation();
          void handleCopySectionLink(headingId);
        }
        return;
      }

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
  }, [handleCopySectionLink, hotspot?.id, hotspot?.rendered_html, hotspot?.analysis_md, loading]);

  // 为正文 h2[id]/h3[id] 注入轻量化章节深链锚点复制按钮（兼容异步 LazyMarkdownContent）
  useEffect(() => {
    const proseEl = proseContainerRef.current;
    if (!proseEl || loading || !hotspot?.id || typeof document === 'undefined') return;

    const enhanceHeadings = () => {
      const headings = proseEl.querySelectorAll<HTMLHeadingElement>('h2[id], h3[id]');
      headings.forEach((heading) => {
        const headingId = heading.id?.trim();
        if (!headingId || heading.querySelector('[data-section-anchor]')) return;

        heading.classList.add('group');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = SECTION_ANCHOR_BTN_CLASS;
        btn.setAttribute('data-section-anchor', headingId);
        btn.setAttribute('data-testid', `section-anchor-${headingId}`);
        btn.setAttribute('data-quote-ignore', 'true');
        btn.setAttribute('aria-label', '复制章节直链');
        btn.setAttribute('title', '复制本节直链');
        btn.textContent = '#';
        heading.appendChild(btn);
      });
    };

    enhanceHeadings();

    const observer =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver((mutations) => {
            const hasRelevantAddition = mutations.some((m) =>
              Array.from(m.addedNodes).some(
                (node) =>
                  node.nodeType === 1 &&
                  !(node as Element).hasAttribute?.('data-section-anchor'),
              ),
            );
            if (hasRelevantAddition) {
              enhanceHeadings();
            }
          })
        : null;

    observer?.observe(proseEl, { childList: true, subtree: true });

    return () => {
      observer?.disconnect();
    };
  }, [hotspot?.id, hotspot?.rendered_html, hotspot?.analysis_md, loading]);

  // 灯箱键盘巡航与背景滚动锁定（Esc 关闭、←/→ 循环切换）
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

  // 再次打开未读完长文时轻巧提示一键续读（6 秒无操作自动淡出）
  useEffect(() => {
    clearResumeDismissTimer();
    if (loading || !hotspot?.id || typeof window === 'undefined') {
      setResumePrompt(null);
      return;
    }
    const docKey = makeReadingDocKey('hotspot', hotspot.id);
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
  }, [clearResumeDismissTimer, hotspot?.id, loading]);

  // 节流记录热点长文阅读进度（10%~92% 存入环形 LRU，>93% 自动清除）
  useEffect(() => {
    if (loading || !hotspot?.id || typeof window === 'undefined') return;
    const docKey = makeReadingDocKey('hotspot', hotspot.id);
    const docTitle = hotspot.title;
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
  }, [hotspot?.id, hotspot?.title, loading]);

  useEffect(() => {
    setTldrOpen(true);
  }, [hotspot?.id]);

  useEffect(() => {
    if (hotspot?.id) {
      setNotes(readDocNotes('hotspot', hotspot.id));
    } else {
      setNotes([]);
    }
  }, [hotspot?.id]);

  // 向下滚动阅读时自动半透明贴底避让，上滑或抵达底部评论区时归位
  useEffect(() => {
    const handleDockScroll = () => {
      const y = window.scrollY || 0;
      const lastY = lastScrollYRef.current;
      const commentsEl = document.getElementById('hotspot-comments');
      const nearComments = Boolean(
        commentsEl && commentsEl.getBoundingClientRect().top <= window.innerHeight + 80,
      );
      const nearBottom =
        window.innerHeight + y >= document.documentElement.scrollHeight - 220;

      if (y <= 180 || nearComments || nearBottom) {
        setDockReceded(false);
      } else if (y > lastY + 10 && y > 240) {
        setDockReceded(true);
      } else if (y < lastY - 8) {
        setDockReceded(false);
      }
      lastScrollYRef.current = y;
    };

    handleDockScroll();
    window.addEventListener('scroll', handleDockScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleDockScroll);
  }, [hotspot?.id]);

  const handleChangePrefs = useCallback((next: ReaderPreferences) => {
    setReaderPrefs(writeReaderPrefs(next));
  }, []);

  const handleToggleZen = useCallback(() => {
    setZenMode((prev) => !prev);
  }, []);

  useEffect(() => {
    let alive = true;
    setCommentsReady(false);

    if (!numericId) {
      setHotspot(null);
      setError('无效的热点 ID');
      setLoading(false);
      return;
    }

    const cached = getCachedHotspotDetail(numericId);
    if (cached && cached.status === 'published') {
      setHotspot(cached);
      setError('');
      setLoading(false);
      sendViewBeacon('hotspot', cached.id);
      return;
    }

    setLoading(true);
    setError('');

    getHotspotDetailFast(numericId)
      .then((data) => {
        if (!alive) return;
        if (data.status !== 'published') {
          setHotspot(null);
          setError('该热点暂未公开');
          return;
        }
        setHotspot(data);
        sendViewBeacon('hotspot', data.id);
      })
      .catch((fetchError) => {
        if (!alive) return;
        console.error('获取热点详情失败:', fetchError);
        setError('热点详情加载失败，请稍后重试');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [numericId]);

  // 正文可见后再异步挂载评论区（1 帧后开启），确保主正文优先绘制
  useEffect(() => {
    if (loading || !hotspot) return;
    let rafId = 0;
    rafId = window.requestAnimationFrame(() => {
      setCommentsReady(true);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [loading, hotspot?.id]);

  // 更新页面标题并写入 Cmd+K 最近浏览记录（卸载时恢复）
  useEffect(() => {
    if (!hotspot?.title) return;
    const prevTitle = document.title;
    document.title = `${hotspot.title} · DevLog`;
    recordRecentVisit({
      path: `/hotspots/${hotspot.id}`,
      title: hotspot.title,
      type: 'hotspot',
      category: hotspot.primary_category || undefined,
    });
    return () => {
      document.title = prevTitle || DEFAULT_SITE_TITLE;
    };
  }, [hotspot?.id, hotspot?.title, hotspot?.primary_category]);

  // 连载专栏双保险：当浏览任意一讲时，比对轻量级全局专栏目录 /hotspots/paths，
  // 若检测到后续新章节已发布但当前静态 JSON 尚未过期，立即原地补全最新目录与上一讲/下一讲
  useEffect(() => {
    const skey = hotspot?.series_info?.series_key || hotspot?.series_key;
    if (!hotspot || !skey) return;
    let alive = true;
    getLearningPaths()
      .then((overview) => {
        if (!alive || !overview?.tracks) return;
        const track = overview.tracks.find((t) => t.series_key === skey);
        if (!track || !Array.isArray(track.lessons) || track.lessons.length === 0) return;

        const curLessons = hotspot.series_info?.lessons || [];
        const curKey = curLessons.map((l) => l.id).join(',');
        const nextKey = track.lessons.map((l) => l.id).join(',');
        if (curKey === nextKey && (hotspot.series_info?.published_count || 0) === track.lessons.length) {
          return;
        }

        const idx = track.lessons.findIndex((l) => l.id === hotspot.id);
        const prevLesson = idx > 0 ? track.lessons[idx - 1] : null;
        const nextLesson = idx >= 0 && idx + 1 < track.lessons.length ? track.lessons[idx + 1] : null;
        const mergedSeries: SeriesInfo = {
          series_key: skey,
          series_title: track.title || hotspot.series_info?.series_title || hotspot.series_title || skey,
          total_lessons: Math.max(track.total_lessons || 0, track.lessons.length),
          published_count: track.lessons.length,
          current_order: hotspot.lesson_order ?? hotspot.series_info?.current_order ?? null,
          lessons: track.lessons,
          prev_lesson: prevLesson,
          next_lesson: nextLesson,
        };
        setHotspot((prev) => (prev && prev.id === hotspot.id ? { ...prev, series_info: mergedSeries } : prev));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [hotspot?.id, hotspot?.series_key, hotspot?.series_info?.series_key]);

  const sources: HotTopicSource[] = useMemo(() => hotspot?.sources || [], [hotspot?.sources]);
  const previousItem: AdjacentHotspotItem | null = hotspot?.prev ?? null;
  const nextItem: AdjacentHotspotItem | null = hotspot?.next ?? null;

  const hasPreRendered = Boolean(hotspot?.rendered_html && hotspot.rendered_html.trim().length > 0);
  const articleMarkdown = useMemo(
    () => (hasPreRendered ? '' : stripLeadingFrontmatter(hotspot?.analysis_md || '').trim()),
    [hasPreRendered, hotspot?.analysis_md],
  );

  // 优先消费后端预提取的 data.toc，缺失时再回退到轻量正则提取
  const headingItems = useMemo(() => {
    if (Array.isArray(hotspot?.toc) && hotspot.toc.length > 0) {
      return hotspot.toc.filter((item) => item.level >= 2 && item.level <= 4);
    }
    const rawMd = stripLeadingFrontmatter(hotspot?.analysis_md || '').trim();
    if (!rawMd) return [];
    return extractHeadingsFromMarkdown(rawMd).filter((item) => item.level >= 2 && item.level <= 4);
  }, [hotspot?.toc, hotspot?.analysis_md]);

  const activeHeadingIndex = useMemo(
    () => headingItems.findIndex((item) => item.id === activeHeading),
    [headingItems, activeHeading],
  );

  useEffect(() => {
    if (headingItems.length === 0) {
      setActiveHeading('');
      return;
    }

    const handleScroll = () => {
      const candidates = headingItems
        .map((item) => ({ item, element: document.getElementById(item.id) }))
        .filter((entry) => entry.element);

      if (candidates.length === 0) return;

      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 180) {
        setActiveHeading(candidates[candidates.length - 1].item.id);
        return;
      }

      let currentId = candidates[0].item.id;
      for (const { item, element } of candidates) {
        if (element && element.getBoundingClientRect().top < 150) {
          currentId = item.id;
        }
      }
      setActiveHeading(currentId);
    };

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [headingItems]);

  const sourceTypes = useMemo(() => {
    if (!hotspot) return [] as string[];

    return Array.from(new Set([
      ...(hotspot.source_types || []),
      ...(hotspot.source_type ? [hotspot.source_type] : []),
      ...(sources.map((item) => item.source_type).filter(Boolean) as string[]),
    ])).filter((value) => value.toLowerCase() !== 'manual');
  }, [hotspot, sources]);

  const tldrPoints = useMemo(() => {
    const rawPoints = (hotspot?.key_points_json as Record<string, unknown> | undefined)?.points;
    let items: string[] = [];
    if (Array.isArray(rawPoints)) {
      items = rawPoints.map((item) => String(item ?? '').trim());
    } else if (typeof rawPoints === 'string' && rawPoints.trim()) {
      items = rawPoints
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:[-*•·]|\d+[.)、])\s*/, '').trim());
    }
    return items
      .filter((item) => item.length >= 4 && !/^(?:暂无|信息提炼失败)/.test(item))
      .slice(0, 6);
  }, [hotspot?.key_points_json]);

  const displayTags = useMemo(
    () => (hotspot ? resolveDisplayHotspotTags(hotspot) : []),
    [hotspot],
  );

  const labRelevant = useMemo(
    () =>
      hotspot
        ? isLabRelevantTopic({
            title: hotspot.title,
            category: hotspot.primary_category,
            topicTag: hotspot.topic_tag,
            tags: displayTags,
            summary: hotspot.summary,
          })
        : false,
    [displayTags, hotspot],
  );

  const themeClasses = useMemo(() => getReaderThemeClasses(readerPrefs), [readerPrefs]);

  const conceptScanText = useMemo(() => {
    if (hotspot?.analysis_md) return hotspot.analysis_md;
    if (hotspot?.rendered_html) return hotspot.rendered_html.replace(/<[^>]+>/g, ' ');
    return '';
  }, [hotspot?.analysis_md, hotspot?.rendered_html]);

  const estimatedReadMinutes = useMemo(
    () => estimateReadingMinutes(conceptScanText || hotspot?.summary || ''),
    [conceptScanText, hotspot?.summary],
  );

  const readingStatus = useMemo(
    () => formatReadingStatusLabel(readProgressPct, estimatedReadMinutes),
    [readProgressPct, estimatedReadMinutes],
  );

  const activeSeriesKey = hotspot?.series_info?.series_key || hotspot?.series_key || '';

  const currentLessonOrder = useMemo(() => {
    if (!hotspot || !activeSeriesKey) return null;
    const direct = hotspot.lesson_order ?? hotspot.series_info?.current_order;
    if (typeof direct === 'number' && Number.isInteger(direct) && direct > 0) return direct;
    const matched = hotspot.series_info?.lessons?.find((item) => item.id === hotspot.id);
    if (matched && typeof matched.lesson_order === 'number' && matched.lesson_order > 0) {
      return matched.lesson_order;
    }
    return null;
  }, [activeSeriesKey, hotspot]);

  const lessonCompleted = useMemo(() => {
    if (!activeSeriesKey || !currentLessonOrder) return false;
    return isLessonCompleted(activeSeriesKey, currentLessonOrder, completedLessonKeys);
  }, [activeSeriesKey, completedLessonKeys, currentLessonOrder]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncProgress = () => setCompletedLessonKeys(readCompletedLessonKeys());
    syncProgress();
    window.addEventListener(LEARNING_PROGRESS_EVENT, syncProgress);
    window.addEventListener('storage', syncProgress);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, syncProgress);
      window.removeEventListener('storage', syncProgress);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!hotspot) {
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
  }, [hotspot?.id, loading]);

  const handleToggleLessonCompleted = useCallback(() => {
    if (!activeSeriesKey || !currentLessonOrder) return;
    setCompletedLessonKeys(toggleLessonCompleted(activeSeriesKey, currentLessonOrder));
  }, [activeSeriesKey, currentLessonOrder]);

  const handleExportPdf = useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }, []);

  const handleQuoteToComment = useCallback((selectedText: string) => {
    setCommentsReady(true);
    const quoteBlock = `> ${selectedText.replace(/\n+/g, '\n> ')}\n\n`;
    const applyQuote = (attemptsLeft: number) => {
      const section = document.getElementById('hotspot-comments');
      const textarea = section?.querySelector('textarea') as HTMLTextAreaElement | null;
      if (textarea) {
        section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const nextVal = textarea.value.trim()
          ? `${textarea.value.trimEnd()}\n\n${quoteBlock}`
          : quoteBlock;
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(textarea, nextVal);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.focus();
        textarea.setSelectionRange(nextVal.length, nextVal.length);
        return;
      }
      if (attemptsLeft > 0) {
        window.setTimeout(() => applyQuote(attemptsLeft - 1), 120);
      }
    };
    applyQuote(15);
  }, []);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (copyError) {
      console.error('复制链接失败', copyError);
    }
  };

  if (loading) {
    return <DetailSkeleton />;
  }

  if (error || !hotspot) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-10 text-center">
          <div className="text-lg font-semibold text-slate-900 dark:text-white mb-2">{error || '未找到热点详情'}</div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">请返回热点列表重新选择内容。</p>
          <Link
            to="/hotspots"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-primary-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-primary-500 transition-colors no-underline hover:no-underline"
          >
            <Icons.ArrowLeft className="w-4 h-4" />
            返回热点列表
          </Link>
        </div>
      </div>
    );
  }

  const auxiliaryPanel = (
    <div className="space-y-4">
      <HotspotSeriesDirectory
        currentHotspotId={hotspot.id}
        seriesInfo={hotspot.series_info}
        relatedHotspots={hotspot.related_hotspots}
      />

      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3.5">内容信息</div>
        <div className="space-y-3.5 text-sm">
          <div>
            <div className="text-xs text-slate-400 dark:text-slate-500 mb-1.5">标签</div>
            <div className="flex flex-wrap gap-1.5">
              {displayTags.length > 0 ? (
                displayTags.map((tag) => (
                  <Link
                    key={tag}
                    to={`/hotspots?search=${encodeURIComponent(tag)}`}
                    title={`按标签搜索：${tag}`}
                    className="text-xs px-2.5 py-1 rounded-md bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-primary-50/60 dark:hover:bg-primary-500/10 transition-colors no-underline hover:no-underline"
                  >
                    #{tag}
                  </Link>
                ))
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">暂无标签</span>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 dark:text-slate-500">状态</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                已发布
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 dark:text-slate-500 shrink-0">更新时间</span>
              <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums text-right">
                {formatDateTime(hotspot.updated_at || hotspot.published_at)}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div id="hotspot-sources" className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">来源列表</span>
          {sources.length > 0 && (
            <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">{sources.length}</span>
          )}
        </div>
        {sources.length > 0 ? (
          <div className="space-y-2">
            {sources.map((source) => (
              <a
                key={source.id}
                href={source.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="block rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors no-underline hover:no-underline group"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                      {source.source_name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 break-all line-clamp-2">
                      {source.original_title || source.source_url}
                    </div>
                  </div>
                  <Icons.ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-primary-500 shrink-0 mt-0.5 transition-colors" />
                </div>
              </a>
            ))}
          </div>
        ) : sourceTypes.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {sourceTypes.map((source) => (
              <button
                key={source}
                type="button"
                onClick={() => navigate(`/hotspots?source=${encodeURIComponent(source)}`)}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors"
              >
                <Icons.Link className="w-3 h-3" />
                {source}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-xs text-slate-500 dark:text-slate-400">暂无来源信息</div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">继续浏览</div>
        <div className="space-y-2">
          <Link
            to="/hotspots"
            className="w-full inline-flex items-center justify-between rounded-lg px-3.5 py-2.5 bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
          >
            <span className="inline-flex items-center gap-2"><Icons.ArrowLeft className="w-3.5 h-3.5" /> 返回热点列表</span>
            <Icons.ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </Link>

          {hotspot.primary_category && (
            <button
              type="button"
              onClick={() => navigate(`/hotspots?category=${encodeURIComponent(hotspot.primary_category as string)}`)}
              className="w-full inline-flex items-center justify-between rounded-lg px-3.5 py-2.5 bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <span className="inline-flex items-center gap-2"><Icons.Folder className="w-3.5 h-3.5" /> 查看同分类热点</span>
              <Icons.ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          )}

          <button
            type="button"
            onClick={copyLink}
            className="w-full inline-flex items-center justify-between rounded-lg px-3.5 py-2.5 bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              {copied ? <Icons.Check className="w-3.5 h-3.5 text-emerald-500" /> : <Icons.Copy className="w-3.5 h-3.5" />}
              {copied ? '链接已复制' : '复制当前链接'}
            </span>
            <Icons.ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {previousItem && (
            <button
              type="button"
              onMouseEnter={() => prefetchHotspotDetail(previousItem.id)}
              onFocus={() => prefetchHotspotDetail(previousItem.id)}
              onClick={() => navigate(`/hotspots/${previousItem.id}`)}
              className="w-full text-left rounded-lg border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 bg-slate-50/60 dark:bg-slate-950/40 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors"
            >
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mb-0.5">上一篇</div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-2">{previousItem.title}</div>
            </button>
          )}

          {nextItem && (
            <button
              type="button"
              onMouseEnter={() => prefetchHotspotDetail(nextItem.id)}
              onFocus={() => prefetchHotspotDetail(nextItem.id)}
              onClick={() => navigate(`/hotspots/${nextItem.id}`)}
              className="w-full text-left rounded-lg border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 bg-slate-50/60 dark:bg-slate-950/40 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors"
            >
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mb-0.5">下一篇</div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-2">{nextItem.title}</div>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const canonicalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/hotspots/${hotspot.id}` : `/hotspots/${hotspot.id}`;
  const forumDiscussionUrl = buildForumDiscussionUrl('hotspot', hotspot.id, hotspot.title);
  const compareUrl = `/compare?ids=h:${hotspot.id}`;
  const deconstructUrl = `/deconstruct?hotspot_id=${hotspot.id}`;
  const showLeftRail = !zenMode && (headingItems.length > 1 || Boolean(activeSeriesKey));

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

      {activeSeriesKey && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-col gap-1.5">
          {currentLessonOrder && (
            <button
              type="button"
              onClick={handleToggleLessonCompleted}
              aria-pressed={lessonCompleted}
              className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                lessonCompleted
                  ? 'border-emerald-300/90 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/25'
                  : 'border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
              }`}
            >
              {lessonCompleted ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              )}
              <span>{lessonCompleted ? `第 ${currentLessonOrder} 讲已学完` : '标记本讲已学完'}</span>
            </button>
          )}
          <Link
            to="/collections"
            className="w-full inline-flex items-center justify-between rounded-lg px-2.5 py-1 text-[11px] font-medium text-primary-700 dark:text-primary-300 bg-primary-50/70 dark:bg-primary-500/10 hover:bg-primary-100/80 dark:hover:bg-primary-500/20 no-underline hover:no-underline transition-colors"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Library className="w-3 h-3 shrink-0" />
              <span className="truncate">专著书架</span>
            </span>
            <Icons.ArrowRight className="w-3 h-3 shrink-0" />
          </Link>
        </div>
      )}
    </section>
  );

  return (
    <div
      data-zen-mode={zenMode ? 'true' : 'false'}
      data-paper-theme={readerPrefs.paperTheme}
      className={`relative min-h-screen ${themeClasses.pageBgClass} pb-36 md:pb-24`}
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

      <div
        data-floating-dock-state={zenMode ? 'hidden' : dockReceded ? 'receded' : 'active'}
        className={
          zenMode
            ? 'hidden'
            : dockReceded
              ? '[&_.fixed]:opacity-25 [&_.fixed]:hover:opacity-100 [&_.fixed]:focus-within:opacity-100 [&_.fixed]:scale-95 [&_.fixed]:hover:scale-100 [&_.fixed]:transition-all [&_.fixed]:duration-300'
              : '[&_.fixed]:opacity-100 [&_.fixed]:scale-100 [&_.fixed]:transition-all [&_.fixed]:duration-300'
        }
      >
        <HotspotFloatingToolbar
          title={hotspot.title}
          category={hotspot.primary_category}
          onBackToList={() => navigate('/hotspots')}
          onScrollToTop={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          onScrollToComments={() => document.getElementById('hotspot-comments')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          onCopyLink={copyLink}
          previousItem={previousItem ? {
            label: previousItem.title,
            title: previousItem.title,
            onClick: () => navigate(`/hotspots/${previousItem.id}`),
          } : null}
          nextItem={nextItem ? {
            label: nextItem.title,
            title: nextItem.title,
            onClick: () => navigate(`/hotspots/${nextItem.id}`),
          } : null}
        />
      </div>

      <div className="max-w-screen-2xl mx-auto flex gap-0">
        {showLeftRail && (
          <aside
            aria-label="阅读进度与目录大纲"
            className="hidden xl:block w-60 flex-shrink-0 pt-8 ml-6 no-print"
          >
            <div className="sticky top-24 space-y-3">
              {readingGaugeCard}
              {headingItems.length > 1 && (
                <ReadingOutline
                  headings={headingItems}
                  activeId={activeHeading}
                  asideClassName="w-full [&>div]:static [&>div>nav]:max-h-[calc(100vh-19rem)]"
                />
              )}
            </div>
          </aside>
        )}

        <main className="flex-1 min-w-0">
          <div className={`${zenMode ? 'max-w-[860px]' : 'max-w-4xl'} mx-auto px-3.5 sm:px-6 py-5 sm:py-8 relative transition-all duration-300`}>
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-4 sm:mb-5">
              <Link
                to="/hotspots"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 group transition-colors no-underline hover:no-underline shrink-0"
              >
                <Icons.ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
                返回热点列表
              </Link>

              {!zenMode && headingItems.length > 1 && (
                <ReadingOutlineTrigger
                  count={headingItems.length}
                  activeIndex={activeHeadingIndex}
                  onClick={() => setShowMobileTOC(true)}
                />
              )}
            </div>

            <article className={`rounded-2xl border ${themeClasses.cardClass} min-w-0 overflow-x-clip transition-colors duration-300`}>
              <header className={`px-4 sm:px-8 md:px-10 pt-5 sm:pt-7 md:pt-9 pb-5 sm:pb-6 border-b ${themeClasses.headerBorderClass}`}>
                {hotspot.series_key && (
                  <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                    <Link
                      to={`/hotspots?series_key=${encodeURIComponent(hotspot.series_key)}`}
                      className="inline-flex items-center gap-1.5 rounded-md bg-primary-50 dark:bg-primary-500/10 border border-primary-200/70 dark:border-primary-500/25 px-2.5 py-1 text-primary-700 dark:text-primary-300 font-semibold hover:bg-primary-100/80 dark:hover:bg-primary-500/20 no-underline hover:no-underline transition-colors max-w-full"
                    >
                      <Icons.BookOpen className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{hotspot.series_title || hotspot.series_key}</span>
                    </Link>
                    {hotspot.lesson_order != null && (
                      <span className="inline-flex items-center rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-2 py-1 font-semibold tabular-nums shrink-0">
                        第 {hotspot.lesson_order} 讲
                      </span>
                    )}
                    {hotspot.difficulty_level && (
                      <span className="inline-flex items-center rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2 py-1 font-medium shrink-0">
                        {hotspot.difficulty_level === 'beginner'
                          ? '零基础友好'
                          : hotspot.difficulty_level === 'intermediate'
                            ? '进阶实战'
                            : hotspot.difficulty_level === 'advanced'
                              ? '深度剖析'
                              : hotspot.difficulty_level}
                      </span>
                    )}
                  </div>
                )}

                <h1 className={`font-bold tracking-tight leading-snug break-words text-slate-900 dark:text-white ${hotspot.title.length > 22 ? 'text-xl sm:text-2xl md:text-3xl' : 'text-2xl sm:text-3xl md:text-[2.125rem]'}`}>
                  {hotspot.title}
                </h1>

                {hotspot.summary && (
                  <p className="mt-3 sm:mt-3.5 text-sm md:text-[15px] text-slate-600 dark:text-slate-300 leading-7 max-w-3xl break-words">
                    {hotspot.summary}
                  </p>
                )}

                <div className="mt-4 sm:mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                  {hotspot.primary_category && (
                    <button
                      type="button"
                      onClick={() => navigate(`/hotspots?category=${encodeURIComponent(hotspot.primary_category as string)}`)}
                      className="inline-flex items-center gap-1.5 max-w-[12rem] rounded-md bg-primary-50 dark:bg-primary-500/10 border border-primary-200/70 dark:border-primary-500/20 px-2.5 py-1 text-primary-700 dark:text-primary-300 font-medium hover:bg-primary-100/80 dark:hover:bg-primary-500/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
                    >
                      <Icons.Folder className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{hotspot.primary_category}</span>
                    </button>
                  )}

                  {(hotspot.published_at || hotspot.topic_date || hotspot.created_at) && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Icons.Calendar className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      <time
                        dateTime={hotspot.published_at || hotspot.topic_date || hotspot.created_at}
                        title={formatDateTime(hotspot.published_at || hotspot.topic_date || hotspot.created_at)}
                      >
                        {formatDateOnly(hotspot.published_at || hotspot.topic_date || hotspot.created_at)}
                      </time>
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Icons.TrendingUp className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                    热度 {formatCompactNumber(hotspot.heat_score)}
                  </span>

                  <button
                    type="button"
                    onClick={copyLink}
                    className={`no-print inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${copied
                      ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'}`}
                  >
                    {copied ? <Icons.Check className="w-3.5 h-3.5" /> : <Icons.Copy className="w-3.5 h-3.5" />}
                    <span aria-live="polite" className="inline-block min-w-[3.5em] text-left">{copied ? '已复制' : '复制链接'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportPdf}
                    title="导出为白底黑墨学术 PDF"
                    className="no-print inline-flex items-center gap-1.5 rounded-md border border-slate-200/80 dark:border-slate-700 px-2.5 py-1 font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
                  >
                    <Printer className="w-3.5 h-3.5 shrink-0" />
                    <span>导出 PDF</span>
                  </button>
                </div>

                {displayTags.length > 0 && (
                  <div
                    aria-label="热点技术标签"
                    className="mt-3 flex flex-wrap items-center gap-1.5"
                  >
                    {displayTags.map((tag) => (
                      <Link
                        key={tag}
                        to={`/hotspots?search=${encodeURIComponent(tag)}`}
                        className="inline-flex items-center rounded-md bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
                      >
                        #{tag}
                      </Link>
                    ))}
                  </div>
                )}
              </header>

              <div className="px-4 sm:px-8 md:px-10 py-5 sm:py-6 md:py-8 space-y-6 min-w-0">
                <ReaderStudioBar
                  docKey={`hotspot:${hotspot.id}`}
                  title={hotspot.title}
                  proseContainerRef={proseContainerRef}
                  fallbackMarkdown={hotspot.analysis_md || hotspot.summary || ''}
                  prefs={readerPrefs}
                  onChangePrefs={handleChangePrefs}
                  zenMode={zenMode}
                  onToggleZen={handleToggleZen}
                  noteCount={notes.length}
                  onOpenNotebook={() => setNotebookOpen(true)}
                />
                <ConceptGlossaryPopover
                  proseContainerRef={proseContainerRef}
                  title={hotspot.title}
                  summary={hotspot.summary}
                  tags={displayTags}
                  contentText={conceptScanText}
                />
                {tldrPoints.length > 0 && (
                  <section
                    aria-label="30秒核心结论速览"
                    className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/85 dark:bg-slate-950/60 overflow-hidden transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200/70 dark:border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                          <span aria-hidden="true">⚡</span>
                          <span>30s 核心结论速览</span>
                        </span>
                        <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {tldrPoints.length} 条要点
                        </span>
                        {hotspot.series_key && (
                          <Link
                            to={`/hotspots?series_key=${encodeURIComponent(hotspot.series_key)}`}
                            className="inline-flex items-center gap-1 rounded-md bg-primary-50 dark:bg-primary-500/10 border border-primary-200/70 dark:border-primary-500/25 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100/70 dark:hover:bg-primary-500/20 no-underline hover:no-underline transition-colors max-w-full"
                          >
                            <Icons.BookOpen className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[12rem] sm:max-w-[16rem]">
                              {hotspot.series_info?.series_title || hotspot.series_title || hotspot.series_key}
                            </span>
                            {hotspot.lesson_order != null && (
                              <span className="font-mono tabular-nums shrink-0">
                                · 第 {hotspot.lesson_order}
                                {hotspot.series_info?.total_lessons ? `/${hotspot.series_info.total_lessons}` : ''} 讲
                              </span>
                            )}
                          </Link>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setTldrOpen((prev) => !prev)}
                        aria-expanded={tldrOpen}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors shrink-0"
                      >
                        <span>{tldrOpen ? '收起' : '展开'}</span>
                        <Icons.ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-150 ${tldrOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>

                    {tldrOpen && (
                      <ol className="px-4 sm:px-5 py-3.5 space-y-2.5">
                        {tldrPoints.map((point, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
                          >
                            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700/80 font-mono text-[11px] font-semibold tabular-nums text-primary-600 dark:text-primary-400">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="min-w-0 break-words">{point}</span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>
                )}

                <section ref={proseContainerRef} className={`min-w-0 pb-24 ${themeClasses.proseSizeClass} ${themeClasses.proseThemeClass}`}>
                  {hasPreRendered ? (
                    <PreRenderedArticle
                      html={hotspot.rendered_html as string}
                      className={`prose-headings:font-bold prose-headings:tracking-tight prose-h1:text-2xl prose-h1:sm:text-3xl prose-h1:md:text-4xl prose-h2:text-xl prose-h2:sm:text-2xl prose-h2:md:text-[1.65rem] prose-p:text-[15px] md:prose-p:text-base prose-p:leading-8 prose-li:leading-8 prose-ul:my-5 prose-ol:my-5 prose-pre:rounded-xl prose-img:rounded-xl ${themeClasses.proseThemeClass}`}
                    />
                  ) : articleMarkdown ? (
                    <Suspense fallback={<div className="py-8 text-center text-sm text-slate-400">正在渲染内容...</div>}>
                      <LazyMarkdownContent
                        className={`prose prose-slate dark:prose-invert max-w-none prose-headings:font-bold prose-headings:tracking-tight prose-h1:text-2xl prose-h1:sm:text-3xl prose-h1:md:text-4xl prose-h2:text-xl prose-h2:sm:text-2xl prose-h2:md:text-[1.65rem] prose-p:text-[15px] md:prose-p:text-base prose-p:leading-8 prose-li:leading-8 prose-ul:my-5 prose-ol:my-5 prose-pre:rounded-xl prose-img:rounded-xl ${themeClasses.proseThemeClass}`}
                      >
                        {articleMarkdown}
                      </LazyMarkdownContent>
                    </Suspense>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-6 text-sm text-slate-500 dark:text-slate-400">
                      暂无正文内容。
                    </div>
                  )}
                </section>

                <ReactionBar targetType="hotspot" targetId={hotspot.id} />

                {/* 社区思辨与算法实验室联动入口 */}
                <div
                  data-quote-ignore="true"
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/50 px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      继续深度思辨与交互验证
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {labRelevant
                        ? '本文涉及 RL / 优化器 / 推理架构核心机制，欢迎前往社区展开思辨或进实验室亲手调参'
                        : '对本文观点有不同见解或工程复现经验？一键发起极客社区专题思辨'}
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
                          : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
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
                              type: 'hotspot',
                              id: hotspot.id,
                              slug: hotspot.slug,
                              title: hotspot.title,
                              publishedAt: hotspot.published_at || hotspot.created_at,
                              category: hotspot.primary_category,
                              summary: hotspot.summary,
                              content: hotspot.analysis_md || hotspot.summary,
                              sources: hotspot.sources,
                              url: canonicalUrl,
                            },
                          }),
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 px-3 py-1.5 text-xs font-medium transition-colors"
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
                              kind: 'hotspot',
                              id: hotspot.id,
                              title: hotspot.title,
                              slug: hotspot.slug,
                              summary: hotspot.summary,
                              category: hotspot.primary_category,
                              contentMd: hotspot.analysis_md,
                              renderedHtml: hotspot.rendered_html,
                              seriesKey: hotspot.series_key,
                              publishedAt: hotspot.published_at || hotspot.created_at,
                              autoSave: true,
                            },
                          }),
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 px-3 py-1.5 text-xs font-medium transition-colors"
                    >
                      <span aria-hidden="true">📥</span>
                      <span>离线缓存</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const posterQuote = tldrPoints[0] || hotspot.summary || '';
                        window.dispatchEvent(
                          new CustomEvent('devlog:open-share-poster', {
                            detail: {
                              type: 'hotspot',
                              id: hotspot.id,
                              title: hotspot.title,
                              subtitle: hotspot.summary || posterQuote,
                              quote: posterQuote,
                              category: hotspot.primary_category || 'AI 热点',
                              tags: displayTags,
                              url: canonicalUrl,
                              metrics: {
                                heatScore: hotspot.heat_score,
                                sources: sources.length,
                              },
                            },
                          }),
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-amber-300 dark:hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 px-3 py-1.5 text-xs font-medium transition-colors"
                    >
                      <span aria-hidden="true">🖼️</span>
                      <span>生成分享海报</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPdf}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 hover:text-slate-900 dark:hover:text-white px-3 py-1.5 text-xs font-medium transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>导出 PDF</span>
                    </button>
                    <Link
                      to={compareUrl}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200/90 dark:border-sky-500/40 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline"
                    >
                      <Swords className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>送入架构对比台</span>
                    </Link>
                    <Link
                      to={deconstructUrl}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200/90 dark:border-violet-500/40 bg-violet-50/70 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-100/80 dark:hover:bg-violet-500/20 px-3 py-1.5 text-xs font-medium transition-colors no-underline hover:no-underline"
                    >
                      <Microscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>四棱镜复核</span>
                    </Link>
                  </div>
                </div>

                <SelectionQuoteToolbar
                  containerRef={proseContainerRef}
                  title={hotspot.title}
                  url={canonicalUrl}
                  onQuoteToComment={handleQuoteToComment}
                />

                {/* 系列教学专栏上下讲 / 相邻热点主栏无缝连读导航 */}
                {hotspot.series_info && (hotspot.series_info.prev_lesson || hotspot.series_info.next_lesson) ? (
                  <nav
                    aria-label="系列专栏上下讲连读导航"
                    data-testid="hotspot-chapter-nav"
                    data-quote-ignore="true"
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/50 p-4 space-y-3 print:hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="inline-flex items-center gap-2 min-w-0">
                        <Icons.BookOpen className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {hotspot.series_info.series_title}
                        </span>
                        {currentLessonOrder && (
                          <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            第 {currentLessonOrder}/{Math.max(hotspot.series_info.total_lessons || 0, hotspot.series_info.published_count || 0)} 讲
                          </span>
                        )}
                      </div>
                      <Link
                        to={`/hotspots?series_key=${encodeURIComponent(hotspot.series_info.series_key)}`}
                        className="text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:underline no-underline shrink-0"
                      >
                        查看专栏全部讲次 →
                      </Link>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {hotspot.series_info.prev_lesson ? (
                        <Link
                          to={`/hotspots/${hotspot.series_info.prev_lesson.id}`}
                          onMouseEnter={() => prefetchHotspotDetail(hotspot.series_info!.prev_lesson!.id)}
                          onFocus={() => prefetchHotspotDetail(hotspot.series_info!.prev_lesson!.id)}
                          className="group min-w-0 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors no-underline hover:no-underline"
                        >
                          <div className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 mb-1 flex items-center gap-1 transition-colors">
                            <Icons.ArrowLeft className="w-3 h-3" />
                            <span>
                              上一讲
                              {hotspot.series_info.prev_lesson.lesson_order != null
                                ? ` · 第 ${hotspot.series_info.prev_lesson.lesson_order} 讲`
                                : ''}
                            </span>
                          </div>
                          <div className="text-sm font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-1 break-words transition-colors">
                            {hotspot.series_info.prev_lesson.title}
                          </div>
                        </Link>
                      ) : (
                        <div className="p-3.5 rounded-xl border border-dashed border-slate-200/70 dark:border-slate-800/80 bg-white/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 flex items-center justify-center text-xs">
                          已是本专栏第一讲
                        </div>
                      )}

                      {hotspot.series_info.next_lesson ? (
                        <Link
                          to={`/hotspots/${hotspot.series_info.next_lesson.id}`}
                          onMouseEnter={() => prefetchHotspotDetail(hotspot.series_info!.next_lesson!.id)}
                          onFocus={() => prefetchHotspotDetail(hotspot.series_info!.next_lesson!.id)}
                          className="group min-w-0 p-3.5 rounded-xl border border-primary-200/80 dark:border-primary-500/35 bg-primary-50/40 dark:bg-primary-500/10 hover:border-primary-400 dark:hover:border-primary-400/70 transition-colors text-right no-underline hover:no-underline"
                        >
                          <div className="text-[11px] text-primary-600 dark:text-primary-400 mb-1 flex items-center justify-end gap-1 font-medium">
                            <span>
                              下一讲继续连读
                              {hotspot.series_info.next_lesson.lesson_order != null
                                ? ` · 第 ${hotspot.series_info.next_lesson.lesson_order} 讲`
                                : ''}
                            </span>
                            <Icons.ChevronRight className="w-3 h-3" />
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white group-hover:text-primary-700 dark:group-hover:text-primary-300 line-clamp-1 break-words transition-colors">
                            {hotspot.series_info.next_lesson.title}
                          </div>
                        </Link>
                      ) : (
                        <div className="p-3.5 rounded-xl border border-dashed border-slate-200/70 dark:border-slate-800/80 bg-white/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 flex items-center justify-center text-xs">
                          已读至本专栏最新一讲
                        </div>
                      )}
                    </div>
                  </nav>
                ) : (previousItem || nextItem) ? (
                  <nav
                    aria-label="相邻热点连读导航"
                    data-testid="hotspot-chapter-nav"
                    data-quote-ignore="true"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-3 print:hidden"
                  >
                    {previousItem ? (
                      <Link
                        to={`/hotspots/${previousItem.id}`}
                        onMouseEnter={() => prefetchHotspotDetail(previousItem.id)}
                        onFocus={() => prefetchHotspotDetail(previousItem.id)}
                        className="group min-w-0 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors no-underline hover:no-underline"
                      >
                        <div className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 mb-1 flex items-center gap-1 transition-colors">
                          <Icons.ArrowLeft className="w-3 h-3" /> 上一篇
                        </div>
                        <div className="text-sm font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-1 break-words transition-colors">
                          {previousItem.title}
                        </div>
                      </Link>
                    ) : (
                      <div className="p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 flex items-center justify-center text-xs">
                        已是第一篇
                      </div>
                    )}

                    {nextItem ? (
                      <Link
                        to={`/hotspots/${nextItem.id}`}
                        onMouseEnter={() => prefetchHotspotDetail(nextItem.id)}
                        onFocus={() => prefetchHotspotDetail(nextItem.id)}
                        className="group min-w-0 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors text-right no-underline hover:no-underline"
                      >
                        <div className="text-xs text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 mb-1 flex items-center justify-end gap-1 transition-colors">
                          下一篇 <Icons.ChevronRight className="w-3 h-3" />
                        </div>
                        <div className="text-sm font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-1 break-words transition-colors">
                          {nextItem.title}
                        </div>
                      </Link>
                    ) : (
                      <div className="p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500 flex items-center justify-center text-xs">
                        已是最后一篇
                      </div>
                    )}
                  </nav>
                ) : null}

                {/* <1280px 屏下收进主栏底部，保证正文阅读宽度舒适 */}
                {!zenMode && (
                  <div className="xl:hidden pt-6 border-t border-slate-200/80 dark:border-slate-800 min-w-0">
                    {auxiliaryPanel}
                  </div>
                )}

                {commentsReady && (
                  <Suspense fallback={<div id="hotspot-comments" className="py-8 text-center text-sm text-slate-400">正在加载评论区...</div>}>
                    <LazyHotspotComments hotspotId={hotspot.id} hotspotTitle={hotspot.title} />
                  </Suspense>
                )}
              </div>
            </article>
          </div>
        </main>

        {/* 右侧辅助面板（仅信息/来源/导航，无重复目录；Zen 模式下隐藏；内滚留出底部净空零遮挡） */}
        {!zenMode && (
          <aside className="hidden xl:block w-72 flex-shrink-0 pt-8 pr-6 no-print">
            <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pb-20 toc-scrollbar pr-1">
              {auxiliaryPanel}
            </div>
          </aside>
        )}
      </div>

      <ArticleNotebookDrawer
        open={notebookOpen}
        onClose={() => setNotebookOpen(false)}
        docType="hotspot"
        docId={hotspot.id}
        title={hotspot.title}
        url={canonicalUrl}
        category={hotspot.primary_category}
        tags={displayTags}
        summary={hotspot.summary}
        activeHeading={activeHeading}
        proseContainerRef={proseContainerRef}
        notes={notes}
        onNotesChange={setNotes}
      />

      <ReadingOutlineMobileDrawer
        open={showMobileTOC}
        onClose={() => setShowMobileTOC(false)}
        headings={headingItems}
        activeId={activeHeading}
      />

      {/* 热点学术配图高清灯箱 2.0 */}
      {activeLightboxFigure &&
        lightboxIndex !== null &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="热点学术配图高清灯箱"
            data-testid="hotspot-figure-lightbox"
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

export default HotspotDetail;
