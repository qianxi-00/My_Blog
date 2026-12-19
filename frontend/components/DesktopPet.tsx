import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronsDownUp, ChevronsUpDown, Download, Square } from 'lucide-react';
import { Icons } from './Icons';
import { ChatSession, ContextUsage } from '../api/chat';
import { useConfirm } from './ConfirmDialog';
import { useToast } from './Toast';
import { useAuth } from '../contexts/AuthContext';
import { copyToClipboard } from '../utils/helpers';
import { downloadMarkdownFile } from '../utils/readerNotes';
import { ChatComposerExtras } from './chat/ChatComposerExtras';
import {
  BubbleReason,
  DEBUG_QUERY_KEY,
  DEBUG_STORAGE_KEY,
  DEFAULT_PANEL_SIZE,
  FALLBACK_PET_SRC,
  FUN_BUBBLE_POOLS,
  PET_THEMES,
  PET_VARIANTS,
  PanelSize,
  PetChatMessage,
  PetThemeId,
  PetVariant,
  SAFE_BOTTOM_DESKTOP,
  SAFE_BOTTOM_MOBILE,
  SAFE_TOP_DESKTOP,
  STORAGE_KEYS,
  clampPanelSize,
  clampPosition,
  formatTime,
  getSafeSrc,
  isReadingDetailRoute,
} from './pet/petConfig';
import { usePetSessionHistory } from './pet/petHistory';
import { usePetChatStream } from './pet/usePetChatStream';
import {
  PetChatBubble,
  buildPoroExportFilename,
  compilePoroSessionMarkdown,
} from './pet/PetChatBubble';
import { PetContextStarters } from './pet/PetContextStarters';
import { getContextStarterPrompts } from './pet/contextPrompts';
import { PetHistoryPopover, PetSyncStatusStrip } from './pet/PetHistoryPopover';
import { PetSkinMenu } from './pet/PetSkinMenu';

// 保持既有导出契约，供单测与外部路由守卫复用
export { isReadingDetailRoute } from './pet/petConfig';
export { buildPoroExportFilename, compilePoroSessionMarkdown } from './pet/PetChatBubble';

const DesktopPet: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [session, setSession] = useState<ChatSession | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const [messages, setMessages] = useState<PetChatMessage[]>([
    {
      id: '1',
      role: 'assistant',
      content: '嗨！我是咕嘎～ 有什么可以帮你的吗？',
      timestamp: new Date(),
    },
  ]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // 双开关（默认均关闭）+ 实时 500K 上下文 + 全局折叠控制
  const [enableThinking, setEnableThinking] = useState(false);
  const [enableWebSearch, setEnableWebSearch] = useState(false);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [collapseVersion, setCollapseVersion] = useState(0);
  const [chainForceExpanded, setChainForceExpanded] = useState<boolean | null>(null);
  const [msgForceCollapsed, setMsgForceCollapsed] = useState<boolean | null>(null);

  const resetCollapseState = useCallback(() => {
    setAllCollapsed(false);
    setChainForceExpanded(null);
    setMsgForceCollapsed(null);
  }, []);

  const handleToggleAllCollapse = () => {
    const nextCollapsed = !allCollapsed;
    setAllCollapsed(nextCollapsed);
    setChainForceExpanded(!nextCollapsed);
    setMsgForceCollapsed(nextCollapsed);
    setCollapseVersion((v) => v + 1);
  };

  const lastAssistantId = useMemo(
    () => [...messages].reverse().find((m) => m.role === 'assistant')?.id,
    [messages],
  );

  // 登录用户跨设备双向同步历史（抽离至 pet/petHistory.ts）
  const {
    historyOpen,
    setHistoryOpen,
    historyList,
    historyLoading,
    refreshHistoryList,
    toggleHistory,
    openSessionById,
    resumeSession,
    handleDeleteHistoryItem,
    handleBatchDeleteHistoryBucket,
  } = usePetSessionHistory({
    isAuthenticated,
    session,
    setSession,
    setMessages,
    setContextUsage,
    setEnableThinking,
    setEnableWebSearch,
    resetCollapseState,
    confirm,
    showToast,
  });

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));
  const [position, setPosition] = useState({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = useState(false);
  const [variantId, setVariantId] = useState('default');
  const [petThemeId, setPetThemeId] = useState<PetThemeId>('cute');
  const latestPositionRef = useRef({ x: 24, y: 24 });
  const [bubbleVisible, setBubbleVisible] = useState(false);
  const [bubbleText, setBubbleText] = useState('');
  const [skinMenuSource, setSkinMenuSource] = useState<'top' | 'bottom' | null>(null);
  const [debugEnabled, setDebugEnabled] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugLogs, setDebugLogs] = useState<Array<{ time: string; reason: string }>>([]);
  const [debugBadge, setDebugBadge] = useState(0);
  const [imageErrorTick, setImageErrorTick] = useState(0);
  const location = useLocation();
  const [pageTitle, setPageTitle] = useState(() =>
    typeof document !== 'undefined' ? document.title : '',
  );
  const [drawerMode, setDrawerMode] = useState<'partial' | 'full'>('partial');
  const [drawerDrag, setDrawerDrag] = useState(0);
  const [drawerDragging, setDrawerDragging] = useState(false);
  const [panelSize, setPanelSize] = useState<PanelSize>(DEFAULT_PANEL_SIZE);
  const [panelResizing, setPanelResizing] = useState(false);
  const failedImageRef = useRef(new Set<string>());
  const drawerStartRef = useRef(0);
  const panelResizeRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    startWidth: DEFAULT_PANEL_SIZE.width,
    startHeight: DEFAULT_PANEL_SIZE.height,
    direction: 'right' as 'left' | 'right',
  });

  const bubbleTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    moved: false,
    allowClick: true,
  });
  const bubbleStatsRef = useRef({ count: 0, lastAt: 0 });
  const bubbleCursorRef = useRef<Record<string, number>>({});
  const lastBubbleTextRef = useRef<string>('');
  const triggerFlagsRef = useRef({
    welcome: false,
    scroll: false,
    copy: false,
    article: false,
    idle: false,
    back: false,
  });
  const skinMenuRef = useRef<HTMLDivElement>(null);

  const isMobile = viewport.width > 0 && viewport.width < 768;
  const isReadingDetail = useMemo(
    () => isReadingDetailRoute(location.pathname),
    [location.pathname],
  );
  const contextStarterSet = useMemo(
    () => getContextStarterPrompts(location.pathname, pageTitle),
    [location.pathname, pageTitle],
  );
  const isEmptyConversation = messages.length <= 1;
  const hasExportableConversation = useMemo(
    () => messages.some((m) => m.role === 'user' && Boolean(m.content?.trim())),
    [messages],
  );
  const currentSourcePath = `${location.pathname}${location.search}`;

  const handleExportResearchMemo = useCallback(
    async (copyOnly = false) => {
      if (!hasExportableConversation) {
        showToast('当前还没有可导出的研究问答内容', 'info');
        return;
      }
      const markdown = compilePoroSessionMarkdown({
        messages,
        sessionTitle: session?.title,
        sourcePath: currentSourcePath,
        sourceTitle: pageTitle,
        includeThinking: true,
      });
      if (copyOnly) {
        const copied = await copyToClipboard(markdown);
        showToast(copied ? '已复制研究问答纪要 Markdown' : '复制失败，请稍后重试', copied ? 'success' : 'error');
        return;
      }
      const filename = buildPoroExportFilename(session?.title || pageTitle);
      const downloaded = downloadMarkdownFile(filename, markdown);
      if (downloaded) {
        showToast('已导出研究问答纪要 (.md)', 'success');
        return;
      }
      const copied = await copyToClipboard(markdown);
      showToast(
        copied ? '已复制研究问答纪要 Markdown' : '导出失败，请稍后重试',
        copied ? 'success' : 'error',
      );
    },
    [hasExportableConversation, messages, session?.title, currentSourcePath, pageTitle, showToast],
  );

  // 打开面板或切换路由时同步 document.title（兼容文章/热点详情页异步加载标题）
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncTitle = () => setPageTitle(document.title || '');
    syncTitle();
    if (!isOpen) return;

    const titleEl = document.querySelector('title');
    if (!titleEl || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(syncTitle);
    observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [location.pathname, isOpen]);
  const avatarSize = isMobile ? 64 : 88;

  const currentVariant = useMemo(
    () => PET_VARIANTS.find((item) => item.id === variantId) || PET_VARIANTS[0],
    [variantId],
  );
  const currentTheme = PET_THEMES[petThemeId] || PET_THEMES.cute;
  const safeTop = isMobile ? 12 : SAFE_TOP_DESKTOP;
  const safeBottom = isMobile ? SAFE_BOTTOM_MOBILE : SAFE_BOTTOM_DESKTOP;

  const avatarSrc = useMemo(
    () => getSafeSrc(currentVariant.src, failedImageRef.current, FALLBACK_PET_SRC),
    [currentVariant.src, imageErrorTick],
  );

  const markVariantImageFailed = useCallback((src: string) => {
    if (!failedImageRef.current.has(src)) {
      failedImageRef.current.add(src);
      setImageErrorTick((tick) => tick + 1);
    }
  }, []);

  const recordDebug = (reason: string) => {
    if (!debugEnabled) return;
    const time = formatTime(new Date());
    setDebugLogs((prev) => [{ time, reason }, ...prev].slice(0, 20));
    setDebugBadge((prev) => prev + 1);
  };

  // 流式对话、附件 OCR / 语音转写与新对话重置（抽离至 pet/usePetChatStream.ts）
  const {
    input,
    setInput,
    loading,
    petInputRef,
    initSession,
    handleStopStream,
    handleVoiceTranscript,
    handleSend,
    handleClearChat,
    attachments,
    isDraggingOver,
    addFiles,
    removeAttachment,
    handlePaste,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    readyAttachmentIds,
    hasPendingAttachments,
    pendingAttachmentTokens,
  } = usePetChatStream({
    isAuthenticated,
    variantLabel: currentVariant.label,
    session,
    setSession,
    setMessages,
    enableThinking,
    setEnableThinking,
    enableWebSearch,
    setEnableWebSearch,
    setContextUsage,
    resetCollapseState,
    refreshHistoryList,
    confirm,
    showToast,
    recordDebug,
  });

  useEffect(() => {
    if (!input && petInputRef.current) petInputRef.current.style.height = 'auto';
  }, [input, petInputRef]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    latestPositionRef.current = position;
  }, [position]);

  const clearBubbleTimer = () => {
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
  };

  const hideBubble = () => {
    clearBubbleTimer();
    setBubbleVisible(false);
  };

  const toggleSkinMenu = (source: 'top' | 'bottom') => {
    setSkinMenuSource((prev) => (prev === source ? null : source));
  };
  const closeSkinMenu = () => setSkinMenuSource(null);

  const pickNextFunBubble = useCallback((reason: BubbleReason) => {
    const pool = FUN_BUBBLE_POOLS[reason] || FUN_BUBBLE_POOLS.carousel;
    const cursor = bubbleCursorRef.current[reason] ?? 0;
    bubbleCursorRef.current[reason] = cursor + 1;
    let candidate = pool[cursor % pool.length];
    if (candidate === lastBubbleTextRef.current) {
      const altPool = FUN_BUBBLE_POOLS.carousel;
      candidate = altPool[(cursor + 1) % altPool.length];
    }
    return candidate;
  }, []);

  const showBubble = useCallback(
    (reason: BubbleReason, options?: { minCooldownMs?: number }) => {
      if (isMobile || isReadingDetail || isOpen || isDragging) return false;
      const now = Date.now();
      const cooldownMs = options?.minCooldownMs ?? 18000;
      if (now - bubbleStatsRef.current.lastAt < cooldownMs) return false;

      const nextText = pickNextFunBubble(reason);
      bubbleStatsRef.current.count += 1;
      bubbleStatsRef.current.lastAt = now;
      lastBubbleTextRef.current = nextText;

      setBubbleText(nextText);
      setBubbleVisible(true);
      recordDebug(`bubble:${reason}`);

      clearBubbleTimer();
      bubbleTimerRef.current = window.setTimeout(() => {
        setBubbleVisible(false);
      }, 7000);
      return true;
    },
    [isMobile, isReadingDetail, isOpen, isDragging, pickNextFunBubble],
  );

  useEffect(() => {
    const updateViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  useEffect(() => {
    if (!viewport.width || !viewport.height) return;

    const storedVariant = localStorage.getItem(STORAGE_KEYS.variant);
    if (storedVariant) setVariantId(storedVariant);

    const storedTheme = localStorage.getItem(STORAGE_KEYS.theme) as PetThemeId | null;
    if (storedTheme && PET_THEMES[storedTheme]) setPetThemeId(storedTheme);

    const storedPanelSize = localStorage.getItem(STORAGE_KEYS.panelSize);
    if (storedPanelSize) {
      try {
        const parsed = JSON.parse(storedPanelSize) as PanelSize;
        if (Number.isFinite(parsed.width) && Number.isFinite(parsed.height)) {
          setPanelSize(clampPanelSize(parsed, viewport.width, viewport.height));
        }
      } catch {
        localStorage.removeItem(STORAGE_KEYS.panelSize);
      }
    }

    const storedPosition = localStorage.getItem(STORAGE_KEYS.position);
    if (storedPosition) {
      try {
        const parsed = JSON.parse(storedPosition) as { x: number; y: number };
        setPosition(
          clampPosition(parsed.x, parsed.y, viewport.width, viewport.height, avatarSize, safeTop, safeBottom),
        );
      } catch {
        localStorage.removeItem(STORAGE_KEYS.position);
      }
    } else {
      const defaultX = 24;
      const defaultY = viewport.height - avatarSize - safeBottom;
      setPosition(
        clampPosition(defaultX, defaultY, viewport.width, viewport.height, avatarSize, safeTop, safeBottom),
      );
    }

    const queryParams = new URLSearchParams(window.location.search);
    const queryDebug = queryParams.get(DEBUG_QUERY_KEY);
    const storedDebug = localStorage.getItem(DEBUG_STORAGE_KEY);
    const enabled = queryDebug === '1' || storedDebug === '1';
    if (queryDebug === '1') localStorage.setItem(DEBUG_STORAGE_KEY, '1');
    setDebugEnabled(enabled);
  }, [viewport.width, viewport.height, avatarSize, safeTop, safeBottom]);

  useEffect(() => {
    if (!viewport.width || !viewport.height) return;
    setPosition((prev) =>
      clampPosition(prev.x, prev.y, viewport.width, viewport.height, avatarSize, safeTop, safeBottom),
    );
  }, [viewport.width, viewport.height, avatarSize, safeTop, safeBottom]);

  useEffect(() => {
    if (!viewport.width || !viewport.height || isMobile) return;
    setPanelSize((prev) => clampPanelSize(prev, viewport.width, viewport.height));
  }, [viewport.width, viewport.height, isMobile]);

  useEffect(() => {
    if (isMobile) return;
    localStorage.setItem(STORAGE_KEYS.panelSize, JSON.stringify(panelSize));
  }, [panelSize, isMobile]);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isOpen]);

  useEffect(() => {
    if (isOpen) {
      hideBubble();
      recordDebug('panel:open');
      closeSkinMenu();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!skinMenuSource) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (skinMenuRef.current && !skinMenuRef.current.contains(event.target as Node)) {
        closeSkinMenu();
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [skinMenuSource]);

  useEffect(() => {
    if ((isMobile || isReadingDetail) && bubbleVisible) hideBubble();
  }, [isMobile, isReadingDetail, bubbleVisible]);

  useEffect(() => {
    if (isMobile || triggerFlagsRef.current.welcome || isOpen || isDragging) return;
    const timer = window.setTimeout(() => {
      if (showBubble('welcome', { minCooldownMs: 0 })) triggerFlagsRef.current.welcome = true;
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isMobile || isOpen || isDragging) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') showBubble('carousel', { minCooldownMs: 25000 });
    }, 32000);
    return () => window.clearInterval(interval);
  }, [isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isMobile || isOpen || isDragging) return;
    const path = location.pathname || '';
    if (path.includes('/article/') || path.includes('/articles/') || path.includes('/hotspots/')) {
      if (!triggerFlagsRef.current.article && showBubble('article', { minCooldownMs: 12000 })) {
        triggerFlagsRef.current.article = true;
      }
    }
  }, [location.pathname, isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isMobile) return;
    const handleScroll = () => {
      if (isOpen || isDragging || triggerFlagsRef.current.scroll) return;
      const scrollHeight = document.documentElement.scrollHeight;
      const scrollTop = window.scrollY || document.documentElement.scrollTop;
      const progress = (scrollTop + window.innerHeight) / Math.max(scrollHeight, 1);
      if (progress > 0.6 && showBubble('scroll', { minCooldownMs: 15000 })) {
        triggerFlagsRef.current.scroll = true;
      }
    };
    const handleCopy = () => {
      if (isOpen || isDragging || triggerFlagsRef.current.copy) return;
      if (showBubble('copy', { minCooldownMs: 12000 })) triggerFlagsRef.current.copy = true;
    };
    const handleVisibility = () => {
      if (isOpen || isDragging) return;
      if (
        document.visibilityState === 'visible' &&
        !triggerFlagsRef.current.back &&
        showBubble('back', { minCooldownMs: 18000 })
      ) {
        triggerFlagsRef.current.back = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('copy', handleCopy);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isMobile) return;
    const resetIdleTimer = () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      if (isOpen || isDragging) return;
      idleTimerRef.current = window.setTimeout(() => {
        if (!triggerFlagsRef.current.idle && showBubble('idle', { minCooldownMs: 18000 })) {
          triggerFlagsRef.current.idle = true;
        }
      }, 22000);
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'scroll',
      'touchstart',
    ];
    activityEvents.forEach((event) =>
      window.addEventListener(event, resetIdleTimer, { passive: true }),
    );
    resetIdleTimer();
    return () => {
      activityEvents.forEach((event) => window.removeEventListener(event, resetIdleTimer));
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, [isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isOpen && !session) void initSession();
  }, [isOpen]);

  const handlePointerDown = (event: React.PointerEvent, allowClick: boolean) => {
    if (event.button !== 0) return;
    if (isMobile) {
      if (allowClick) setIsOpen((prev) => !prev);
      return;
    }
    event.preventDefault();
    dragStateRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
      moved: false,
      allowClick,
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (!dragStateRef.current.active || !viewport.width || !viewport.height) return;
      const dx = moveEvent.clientX - dragStateRef.current.startX;
      const dy = moveEvent.clientY - dragStateRef.current.startY;
      if (!dragStateRef.current.moved && Math.hypot(dx, dy) > 3) {
        dragStateRef.current.moved = true;
        setIsDragging(true);
      }
      setPosition(
        clampPosition(
          dragStateRef.current.originX + dx,
          dragStateRef.current.originY + dy,
          viewport.width,
          viewport.height,
          avatarSize,
          safeTop,
          safeBottom,
        ),
      );
    };

    const handlePointerUp = () => {
      dragStateRef.current.active = false;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      if (dragStateRef.current.moved) {
        setIsDragging(false);
        localStorage.setItem(STORAGE_KEYS.position, JSON.stringify(latestPositionRef.current));
        return;
      }
      if (dragStateRef.current.allowClick) setIsOpen((prev) => !prev);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
  };

  const handleBubbleClick = () => {
    hideBubble();
    setIsOpen(true);
    recordDebug('bubble:click');
  };

  const handleThemeSelect = (nextTheme: PetThemeId) => {
    setPetThemeId(nextTheme);
    localStorage.setItem(STORAGE_KEYS.theme, nextTheme);
    recordDebug(`theme:${nextTheme}`);
  };

  const handleVariantSelect = (variant: PetVariant) => {
    setVariantId(variant.id);
    localStorage.setItem(STORAGE_KEYS.variant, variant.id);
    closeSkinMenu();
    recordDebug(`variant:${variant.id}`);
  };

  const panelWidth = isMobile ? Math.min(viewport.width, 420) : panelSize.width;
  const panelHeight = isMobile ? Math.min(Math.round(viewport.height * 0.78), 620) : panelSize.height;
  const drawerHeight = drawerMode === 'full' ? viewport.height : panelHeight;

  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const openSessionByIdRef = useRef(openSessionById);
  openSessionByIdRef.current = openSessionById;

  useEffect(() => {
    const win = window as Window & {
      __poroMounted?: boolean;
      __pendingPoroAction?: 'toggle' | 'open' | null;
    };
    win.__poroMounted = true;

    if (win.__pendingPoroAction === 'open') {
      win.__pendingPoroAction = null;
      setIsOpen(true);
    } else if (win.__pendingPoroAction === 'toggle') {
      win.__pendingPoroAction = null;
      setIsOpen((prev) => !prev);
    }

    const onPoroToggle = () => setIsOpen((prev) => !prev);
    const onPoroAsk = (e: Event) => {
      const question = (e as CustomEvent<{ question?: string }>).detail?.question;
      if (!question) return;
      setIsOpen(true);
      void handleSendRef.current(question);
    };
    const onPoroOpenSession = (e: Event) => {
      const sessionId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (!sessionId) return;
      setIsOpen(true);
      void openSessionByIdRef.current(sessionId);
    };

    window.addEventListener('poro-toggle', onPoroToggle);
    window.addEventListener('poro-ask', onPoroAsk);
    window.addEventListener('poro-open-session', onPoroOpenSession);
    return () => {
      win.__poroMounted = false;
      window.removeEventListener('poro-toggle', onPoroToggle);
      window.removeEventListener('poro-ask', onPoroAsk);
      window.removeEventListener('poro-open-session', onPoroOpenSession);
    };
  }, []);

  useEffect(() => {
    if (isMobile && isOpen) {
      document.body.style.overflow = 'hidden';
      setDrawerMode('partial');
      setDrawerDrag(0);
      return () => {
        document.body.style.overflow = '';
        setDrawerDrag(0);
      };
    }
    return undefined;
  }, [isMobile, isOpen]);

  const panelDirection = useMemo(() => {
    if (!viewport.width || !viewport.height) return 'right';
    if (isMobile) return 'drawer';
    if (isReadingDetail) return 'left';
    return position.x + avatarSize / 2 > viewport.width / 2 ? 'left' : 'right';
  }, [viewport.width, viewport.height, position.x, avatarSize, isMobile, isReadingDetail]);

  const bubbleDirection = useMemo(() => {
    if (!viewport.width || !viewport.height) return 'right';
    const isLeft = position.x + avatarSize / 2 <= viewport.width / 2;
    const isTop = position.y + avatarSize / 2 <= viewport.height / 2;
    if (isTop && isLeft) return 'right-bottom';
    if (isTop && !isLeft) return 'left-bottom';
    if (!isTop && isLeft) return 'right-top';
    return 'left-top';
  }, [viewport.width, viewport.height, position.x, position.y, avatarSize]);

  const handlePanelResizePointerDown = (
    event: React.PointerEvent,
    direction: 'left' | 'right',
  ) => {
    if (isMobile) return;
    event.preventDefault();
    event.stopPropagation();
    panelResizeRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      startWidth: panelSize.width,
      startHeight: panelSize.height,
      direction,
    };
    setPanelResizing(true);
    recordDebug('panel:resize-start');

    const handleMove = (moveEvent: PointerEvent) => {
      const state = panelResizeRef.current;
      if (!state.active) return;
      const deltaX =
        state.direction === 'right'
          ? moveEvent.clientX - state.startX
          : state.startX - moveEvent.clientX;
      const deltaY = moveEvent.clientY - state.startY;
      setPanelSize(
        clampPanelSize(
          { width: state.startWidth + deltaX, height: state.startHeight + deltaY },
          viewport.width,
          viewport.height,
        ),
      );
    };

    const handleUp = () => {
      panelResizeRef.current.active = false;
      setPanelResizing(false);
      recordDebug('panel:resize-end');
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp, { once: true });
  };

  const handleDrawerPointerDown = (event: React.PointerEvent) => {
    if (!isMobile) return;
    event.preventDefault();
    event.stopPropagation();
    drawerStartRef.current = event.clientY;
    setDrawerDragging(true);

    const handleMove = (moveEvent: PointerEvent) => {
      setDrawerDrag(moveEvent.clientY - drawerStartRef.current);
    };

    const handleUp = (upEvent: PointerEvent) => {
      const delta = upEvent.clientY - drawerStartRef.current;
      setDrawerDragging(false);
      setDrawerDrag(0);
      if (delta < -80) {
        setDrawerMode('full');
        recordDebug('drawer:full');
      } else if (delta > 80) {
        setIsOpen(false);
        recordDebug('drawer:close');
      }
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp, { once: true });
  };

  const renderPetComposer = () => (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`p-2.5 ${currentTheme.panelBg} border-t border-slate-200/70 dark:border-slate-700/70 transition-colors space-y-2`}
    >
      {!isEmptyConversation && (
        <PetContextStarters
          starterSet={contextStarterSet}
          theme={currentTheme}
          mode="strip"
          disabled={loading}
          onSelectPrompt={(prompt) => void handleSend(prompt)}
        />
      )}

      <ChatComposerExtras
        enableThinking={enableThinking}
        onToggleThinking={() => setEnableThinking((v) => !v)}
        enableWebSearch={enableWebSearch}
        onToggleWebSearch={() => setEnableWebSearch((v) => !v)}
        attachments={attachments}
        onAddFiles={addFiles}
        onRemoveAttachment={removeAttachment}
        onVoiceTranscript={handleVoiceTranscript}
        contextUsage={contextUsage}
        pendingAttachmentTokens={pendingAttachmentTokens}
        disabled={loading}
        compact
        onToast={showToast}
      />

      <div
        className={`relative rounded-xl border transition-all ${
          isDraggingOver
            ? 'border-sky-500 ring-2 ring-sky-500/25 bg-sky-50/40 dark:bg-sky-950/30'
            : 'border-slate-200/80 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/80 focus-within:border-sky-400 dark:focus-within:border-sky-500'
        }`}
        style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
      >
        <textarea
          rows={1}
          ref={petInputRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
          }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={
            isDraggingOver
              ? '松手即可上传图片 / PDF / 音频…'
              : hasPendingAttachments
                ? '附件解析中，就绪后即可发送…'
                : '问点什么…（支持 Ctrl+V 粘贴截图 / Enter 发送）'
          }
          disabled={loading}
          className="w-full pl-3.5 pr-11 py-2 bg-transparent text-sm transition-all disabled:opacity-50 text-slate-800 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none resize-none overflow-y-auto max-h-28"
        />
        {loading ? (
          <button
            type="button"
            onClick={handleStopStream}
            title="停止生成"
            className="absolute right-1.5 bottom-1.5 p-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={hasPendingAttachments || (!input.trim() && readyAttachmentIds.length === 0)}
            title="发送"
            className="absolute right-1.5 bottom-1.5 p-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 rounded-lg transition-colors disabled:opacity-40"
          >
            <Icons.Send className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  // 移动端（< 768px）：零悬浮球、零冗余资源加载，仅按需展开全宽底抽屉
  if (isMobile) {
    return (
      <>
        {isOpen && (
          <div
            className="fixed inset-0 z-[60] overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-label="小魄罗 AI 助手"
            style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
          >
            <button
              type="button"
              aria-label="关闭小魄罗对话"
              className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
              onClick={() => setIsOpen(false)}
            />
            <div
              className={`absolute bottom-0 left-0 right-0 w-full max-w-full rounded-t-2xl ${currentTheme.panelBg} ${currentTheme.panelShadow} ${currentTheme.panelBorder} flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] ${drawerDragging ? 'transition-none' : 'transition-all duration-200'}`}
              style={{
                height: drawerHeight,
                maxHeight: '100dvh',
                transform: `translateY(${Math.max(drawerDrag, 0)}px)`,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className={`flex flex-col gap-2 px-3.5 pt-2.5 pb-2 text-white shrink-0 ${currentTheme.panelHeaderBg}`}
                onPointerDown={handleDrawerPointerDown}
              >
                <div className="flex justify-center">
                  <div className="h-1 w-10 rounded-full bg-white/70" />
                </div>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={avatarSrc}
                      alt="小魄罗"
                      loading="lazy"
                      decoding="async"
                      className="w-7 h-7 rounded-full bg-white/80 p-0.5 shrink-0"
                      onError={() => markVariantImageFailed(currentVariant.src)}
                    />
                    <span className="font-bold truncate">小魄罗</span>
                    <span className="text-xs opacity-80 shrink-0">{currentVariant.label}</span>
                  </div>
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {hasExportableConversation && (
                      <button
                        type="button"
                        onClick={(e) => void handleExportResearchMemo(e.shiftKey)}
                        data-testid="pet-export-markdown-btn"
                        className="hover:bg-white/20 p-1.5 rounded transition-colors"
                        title="导出研究问答纪要 (.md)（按住 Shift 点击可仅复制）"
                        aria-label="导出研究问答纪要 (.md)"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                    )}
                    {messages.length > 2 && (
                      <button
                        type="button"
                        onClick={handleToggleAllCollapse}
                        className="hover:bg-white/20 p-1.5 rounded transition-colors"
                        title={allCollapsed ? '全部展开' : '全部收起'}
                        aria-label={allCollapsed ? '全部展开' : '全部收起'}
                      >
                        {allCollapsed ? (
                          <ChevronsUpDown className="w-4 h-4" />
                        ) : (
                          <ChevronsDownUp className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void toggleHistory()}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="同步历史"
                      aria-label="同步历史"
                    >
                      <Icons.Clock className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleThemeSelect(petThemeId === 'cute' ? 'minimal' : 'cute')}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="切换风格"
                      aria-label="切换风格"
                    >
                      {petThemeId === 'cute' ? (
                        <Icons.Moon className="w-4 h-4" />
                      ) : (
                        <Icons.Sun className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSkinMenu('top')}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="变装"
                      aria-label="变装"
                    >
                      <Icons.Sparkles className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleClearChat()}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="开启新对话"
                      aria-label="开启新对话"
                    >
                      <Icons.RefreshCw className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsOpen(false)}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="关闭"
                      aria-label="关闭"
                    >
                      <Icons.ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              <PetSyncStatusStrip
                isAuthenticated={isAuthenticated}
                onToggleHistory={() => void toggleHistory()}
                onClosePanel={() => setIsOpen(false)}
              />

              {historyOpen && (
                <PetHistoryPopover
                  isMobileSheet
                  isAuthenticated={isAuthenticated}
                  historyLoading={historyLoading}
                  historyList={historyList}
                  activeSession={session}
                  theme={currentTheme}
                  onCloseHistory={() => setHistoryOpen(false)}
                  onClosePanel={() => setIsOpen(false)}
                  onResumeSession={(item) => void resumeSession(item)}
                  onDeleteItem={(e, item) => void handleDeleteHistoryItem(e, item)}
                  onBatchDeleteBucket={(b, c) => void handleBatchDeleteHistoryBucket(b, c)}
                />
              )}

              {skinMenuSource === 'top' && (
                <PetSkinMenu
                  layout="mobile-inline"
                  currentTheme={currentTheme}
                  petThemeId={petThemeId}
                  currentVariantId={currentVariant.id}
                  failedImages={failedImageRef}
                  onImageError={() => setImageErrorTick((tick) => tick + 1)}
                  onSelectTheme={handleThemeSelect}
                  onSelectVariant={handleVariantSelect}
                />
              )}

              <div
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-3.5 bg-gradient-to-b from-slate-50/40 to-white/80 dark:from-slate-900/40 dark:to-slate-800/70"
                style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
              >
                {messages.map((msg) => (
                  <PetChatBubble
                    key={msg.id}
                    msg={msg}
                    theme={currentTheme}
                    avatarSrc={avatarSrc}
                    currentVariantSrc={currentVariant.src}
                    failedImages={failedImageRef}
                    onAvatarError={() => setImageErrorTick((tick) => tick + 1)}
                    messages={messages}
                    showEscalate={msg.id === lastAssistantId}
                    onNavigate={() => setIsOpen(false)}
                    onToast={showToast}
                    sourcePath={currentSourcePath}
                    sourceTitle={pageTitle}
                    chainForceExpanded={chainForceExpanded}
                    msgForceCollapsed={msgForceCollapsed}
                    collapseVersion={collapseVersion}
                  />
                ))}
                {isEmptyConversation && (
                  <PetContextStarters
                    starterSet={contextStarterSet}
                    theme={currentTheme}
                    mode="empty"
                    disabled={loading}
                    onSelectPrompt={(prompt) => void handleSend(prompt)}
                  />
                )}
                <div ref={messagesEndRef} />
              </div>

              {renderPetComposer()}
            </div>
          </div>
        )}
        {confirmDialog}
      </>
    );
  }

  return (
    <div
      className={`fixed z-40 flex flex-col gap-3 transition-colors duration-300 ${
        isReadingDetail ? 'right-5 bottom-5 items-end' : 'items-start'
      }`}
      style={
        isReadingDetail
          ? { pointerEvents: 'auto', writingMode: 'horizontal-tb', textOrientation: 'mixed' }
          : {
              left: position.x,
              top: position.y,
              pointerEvents: 'auto',
              writingMode: 'horizontal-tb',
              textOrientation: 'mixed',
            }
      }
    >
      {isOpen && (
        <div
          className={`absolute bottom-full ${panelDirection === 'left' ? 'right-0' : 'left-0'} mb-3 ${currentTheme.panelBg} rounded-2xl ${currentTheme.panelShadow} ${currentTheme.panelBorder} flex flex-col overflow-hidden transition-all duration-200 ${isDragging || panelResizing ? 'opacity-90 scale-[0.99]' : 'opacity-100 scale-100'}`}
          style={{ width: panelWidth, height: panelHeight }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label="拖拽缩放聊天框"
            title="拖拽缩放聊天框"
            className={`absolute bottom-2 ${panelDirection === 'left' ? 'left-2 cursor-nesw-resize' : 'right-2 cursor-nwse-resize'} z-20 h-5 w-5 rounded-md bg-white/70 dark:bg-slate-700/70 border border-slate-200/80 dark:border-slate-600/70 shadow-sm hover:bg-white dark:hover:bg-slate-600 transition-colors`}
            onPointerDown={(event) =>
              handlePanelResizePointerDown(event, panelDirection === 'left' ? 'left' : 'right')
            }
          >
            <span
              className={`absolute bottom-1 ${panelDirection === 'left' ? 'left-1' : 'right-1'} h-2.5 w-2.5 border-b-2 ${panelDirection === 'left' ? 'border-l-2' : 'border-r-2'} border-slate-400 dark:border-slate-300`}
            />
          </button>

          <div
            className={`${currentTheme.panelHeaderBg} px-4 py-3 flex justify-between items-center text-white cursor-move transition-colors pet-drag-handle`}
            onPointerDown={(event) => handlePointerDown(event, false)}
          >
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={avatarSrc}
                alt="小魄罗"
                loading="lazy"
                decoding="async"
                className="w-7 h-7 rounded-full bg-white/80 p-0.5 shrink-0"
                onError={() => markVariantImageFailed(currentVariant.src)}
              />
              <span className="font-bold truncate">小魄罗</span>
              <span className="text-xs opacity-75 shrink-0">{currentVariant.label}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {hasExportableConversation && (
                <button
                  type="button"
                  onClick={(e) => void handleExportResearchMemo(e.shiftKey)}
                  data-testid="pet-export-markdown-btn"
                  className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  title="导出研究问答纪要 (.md)（按住 Shift 点击可仅复制）"
                  aria-label="导出研究问答纪要 (.md)"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <Download className="w-4 h-4" />
                </button>
              )}
              {messages.length > 2 && (
                <button
                  type="button"
                  onClick={handleToggleAllCollapse}
                  className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  title={allCollapsed ? '全部展开' : '全部收起'}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {allCollapsed ? (
                    <ChevronsUpDown className="w-4 h-4" />
                  ) : (
                    <ChevronsDownUp className="w-4 h-4" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleHistory()}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="我的同步历史（登录后可用）"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.Clock className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleThemeSelect(petThemeId === 'cute' ? 'minimal' : 'cute')}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="切换风格"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {petThemeId === 'cute' ? (
                  <Icons.Moon className="w-4 h-4" />
                ) : (
                  <Icons.Sun className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => toggleSkinMenu('top')}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="变装"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.Sparkles className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleClearChat()}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="开启新对话"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.RefreshCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          <PetSyncStatusStrip
            isAuthenticated={isAuthenticated}
            onToggleHistory={() => void toggleHistory()}
          />

          {historyOpen && (
            <PetHistoryPopover
              isAuthenticated={isAuthenticated}
              historyLoading={historyLoading}
              historyList={historyList}
              activeSession={session}
              theme={currentTheme}
              onCloseHistory={() => setHistoryOpen(false)}
              onClosePanel={() => setIsOpen(false)}
              onResumeSession={(item) => void resumeSession(item)}
              onDeleteItem={(e, item) => void handleDeleteHistoryItem(e, item)}
              onBatchDeleteBucket={(b, c) => void handleBatchDeleteHistoryBucket(b, c)}
            />
          )}

          {skinMenuSource === 'top' && (
            <PetSkinMenu
              layout="desktop-top"
              menuRef={skinMenuRef}
              currentTheme={currentTheme}
              petThemeId={petThemeId}
              currentVariantId={currentVariant.id}
              failedImages={failedImageRef}
              onImageError={() => setImageErrorTick((tick) => tick + 1)}
              onSelectTheme={handleThemeSelect}
              onSelectVariant={handleVariantSelect}
            />
          )}

          <div
            className="flex-1 overflow-y-auto p-3.5 space-y-3.5 bg-gradient-to-b from-slate-50/40 to-white/80 dark:from-slate-900/40 dark:to-slate-800/70 transition-colors"
            style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
          >
            {messages.map((msg) => (
              <PetChatBubble
                key={msg.id}
                msg={msg}
                theme={currentTheme}
                avatarSrc={avatarSrc}
                currentVariantSrc={currentVariant.src}
                failedImages={failedImageRef}
                onAvatarError={() => setImageErrorTick((tick) => tick + 1)}
                messages={messages}
                showEscalate={msg.id === lastAssistantId}
                onToast={showToast}
                sourcePath={currentSourcePath}
                sourceTitle={pageTitle}
                chainForceExpanded={chainForceExpanded}
                msgForceCollapsed={msgForceCollapsed}
                collapseVersion={collapseVersion}
              />
            ))}
            {isEmptyConversation && (
              <PetContextStarters
                starterSet={contextStarterSet}
                theme={currentTheme}
                mode="empty"
                disabled={loading}
                onSelectPrompt={(prompt) => void handleSend(prompt)}
              />
            )}
            <div ref={messagesEndRef} />
          </div>

          {renderPetComposer()}
        </div>
      )}

      <div className="relative">
        {isReadingDetail ? (
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            data-testid="pet-detail-capsule"
            aria-label={isOpen ? '收起小魄罗 AI 伴读' : '打开小魄罗 AI 伴读'}
            title="AI 伴读助手（点击展开问答）"
            className={`group inline-flex items-center gap-2 rounded-full border pl-1.5 pr-3 py-1.5 text-xs font-medium shadow-md transition-all duration-150 ${
              isOpen
                ? 'border-primary-400/70 bg-slate-900 text-white dark:bg-white dark:text-slate-900 dark:border-white'
                : 'border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500/60 hover:text-primary-600 dark:hover:text-primary-400'
            }`}
          >
            <span className="relative w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center overflow-hidden p-0.5 shrink-0">
              <img
                src={avatarSrc}
                alt="小魄罗"
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain"
                draggable={false}
                onError={() => markVariantImageFailed(currentVariant.src)}
              />
              <span className="absolute bottom-0 right-0 w-2 h-2 bg-emerald-500 border border-white dark:border-slate-900 rounded-full" />
            </span>
            <span className="whitespace-nowrap">{isOpen ? '收起伴读' : 'AI 伴读'}</span>
          </button>
        ) : (
          <>
            {bubbleVisible && !isOpen && !isDragging && (
              <button
                type="button"
                onClick={handleBubbleClick}
                className={`pet-proactive-bubble absolute z-30 w-max min-w-[140px] max-w-[215px] sm:max-w-[260px] text-left whitespace-normal text-[13px] font-medium leading-snug border border-slate-200/80 dark:border-slate-700/80 fade-up ${currentTheme.bubbleBg} ${currentTheme.bubbleText} ${currentTheme.bubbleShadow} ${bubbleDirection.startsWith('right') ? 'left-full ml-3' : 'right-full mr-3'} ${bubbleDirection.endsWith('top') ? 'bottom-6' : 'top-1/2 -translate-y-1/2'} px-3.5 py-2.5 rounded-2xl ${bubbleDirection.startsWith('right') ? 'rounded-bl-sm' : 'rounded-br-sm'}`}
                style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
              >
                <span className="block">{bubbleText}</span>
                <span
                  aria-hidden="true"
                  className={`absolute w-2.5 h-2.5 rotate-45 ${currentTheme.bubbleTail} ${bubbleDirection.startsWith('right') ? '-left-[5px] border-l border-b border-slate-200/80 dark:border-slate-700/80' : '-right-[5px] border-r border-t border-slate-200/80 dark:border-slate-700/80'} ${bubbleDirection.endsWith('top') ? 'bottom-4' : 'top-1/2 -translate-y-1/2'}`}
                />
              </button>
            )}

            <div
              className="pet-avatar-container relative group cursor-pointer"
              onPointerDown={(event) => handlePointerDown(event, true)}
              style={{ cursor: isDragging ? 'grabbing' : isMobile ? 'pointer' : 'grab' }}
            >
              {debugEnabled && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setDebugOpen((prev) => !prev);
                    setDebugBadge(0);
                  }}
                  className="absolute -top-2 right-0 z-10 w-6 h-6 rounded-full bg-slate-900/80 text-white text-[10px] font-semibold flex items-center justify-center"
                  title="调试面板"
                >
                  {debugBadge > 9 ? '9+' : debugBadge}
                </button>
              )}

              {!isOpen && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleSkinMenu('bottom');
                  }}
                  className={`absolute -top-2 -left-2 z-10 w-7 h-7 rounded-full ${currentTheme.panelBg} ${currentTheme.panelBorder} shadow-sm flex items-center justify-center ${currentTheme.messageAssistantText} hover:scale-105 transition-transform`}
                  title="切换变装"
                >
                  <Icons.Sparkles className="w-3.5 h-3.5" />
                </button>
              )}

              {debugOpen && debugEnabled && (
                <div
                  className={`absolute bottom-full right-0 mb-3 w-56 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-3 text-xs ${currentTheme.messageAssistantText}`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold">触发调试</span>
                    <button
                      type="button"
                      onClick={() => setDebugOpen(false)}
                      className="text-slate-400 hover:text-slate-600"
                    >
                      关闭
                    </button>
                  </div>
                  <div className="mb-2">次数：{debugLogs.length}</div>
                  <div className="max-h-32 overflow-y-auto space-y-1">
                    {debugLogs.length === 0 && <div className="text-slate-400">暂无记录</div>}
                    {debugLogs.map((item, index) => (
                      <div key={`${item.time}-${index}`} className="flex justify-between gap-2">
                        <span className="text-slate-400">{item.time}</span>
                        <span className="truncate">{item.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {skinMenuSource === 'bottom' && !isOpen && (
                <PetSkinMenu
                  layout="desktop-bottom"
                  menuRef={skinMenuRef}
                  currentTheme={currentTheme}
                  petThemeId={petThemeId}
                  currentVariantId={currentVariant.id}
                  failedImages={failedImageRef}
                  onImageError={() => setImageErrorTick((tick) => tick + 1)}
                  onSelectTheme={handleThemeSelect}
                  onSelectVariant={handleVariantSelect}
                />
              )}

              <div
                className={`rounded-full ${currentTheme.avatarBg} flex items-center justify-center ${currentTheme.avatarShadow} transition-transform duration-200 overflow-hidden ${currentTheme.avatarBorder} p-2 ${!isOpen ? 'hover:scale-105' : ''}`}
                style={{ width: avatarSize, height: avatarSize }}
              >
                <img
                  src={avatarSrc}
                  alt="小魄罗桌宠"
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-contain transition-transform duration-200"
                  draggable={false}
                  onError={() => markVariantImageFailed(currentVariant.src)}
                />
              </div>

              <span className="absolute bottom-1 right-1 w-3.5 h-3.5 bg-green-500 border-2 border-white/70 dark:border-slate-700/70 rounded-full shadow-sm" />
            </div>
          </>
        )}
      </div>

      {confirmDialog}
    </div>
  );
};

export default DesktopPet;
