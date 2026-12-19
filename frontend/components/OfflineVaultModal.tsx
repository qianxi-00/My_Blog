import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  CloudOff,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Flame,
  GraduationCap,
  HardDrive,
  Loader2,
  Package,
  Plane,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { getHomeBootstrap, type HomeBootstrapData } from '../api/stats';
import { getLearningPaths, type LearningPath } from '../api/hotspots';
import PreRenderedArticle from './PreRenderedArticle';
import {
  cacheCurriculumTrackToVault,
  clearOfflineVault,
  exportVaultPayloadToFile,
  FALLBACK_CURRICULUM_TRACKS,
  formatBytes,
  formatQuotaPercent,
  getVaultStats,
  loadVaultSearchIndex,
  makeVaultKey,
  normalizeOpenVaultEventDetail,
  OFFLINE_VAULT_CHANGED_EVENT,
  OFFLINE_VAULT_EVENT,
  readStorageQuotaEstimate,
  readVaultIndex,
  readVaultPayload,
  removeItemFromVault,
  saveItemToVault,
  searchVaultItems,
  type CurriculumPackProgress,
  type OfflineVaultItemKind,
  type OfflineVaultItemMeta,
  type OfflineVaultKindFilter,
  type OfflineVaultPayload,
  type OpenOfflineVaultEventDetail,
  type SaveVaultItemInput,
  type StorageQuotaSnapshot,
} from '../utils/offlineVault';

type ModalTab = 'vault' | 'packs' | 'quick';

export interface OfflineVaultModalProps {
  /** 可选：测试或独立演示场景直接打开 */
  initialOpen?: boolean;
}

const RouterNavigateBridge: React.FC<{
  navRef: React.MutableRefObject<((to: string) => void) | null>;
}> = ({ navRef }) => {
  const navigate = useNavigate();
  navRef.current = navigate;
  return null;
};

function formatSavedTime(iso: string): string {
  try {
    const d = new Date(iso);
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

/** 纯文本/Markdown 轻量离线兜底渲染（当无预渲染 HTML 时使用，零外部解析依赖） */
const FallbackOfflineMarkdownView: React.FC<{ markdown: string }> = ({ markdown }) => {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const out: Array<{ type: 'h2' | 'h3' | 'code' | 'quote' | 'p'; text: string }> = [];
    let inCode = false;
    let codeBuf: string[] = [];
    let paraBuf: string[] = [];

    const flushPara = () => {
      const joined = paraBuf.join('\n').trim();
      if (joined) out.push({ type: 'p', text: joined });
      paraBuf = [];
    };

    for (const line of lines) {
      if (line.trim().startsWith('```')) {
        if (inCode) {
          out.push({ type: 'code', text: codeBuf.join('\n') });
          codeBuf = [];
          inCode = false;
        } else {
          flushPara();
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) {
        flushPara();
        continue;
      }
      if (trimmed.startsWith('## ')) {
        flushPara();
        out.push({ type: 'h2', text: trimmed.replace(/^#+\s*/, '') });
      } else if (trimmed.startsWith('### ') || trimmed.startsWith('# ')) {
        flushPara();
        out.push({ type: 'h3', text: trimmed.replace(/^#+\s*/, '') });
      } else if (trimmed.startsWith('> ')) {
        flushPara();
        out.push({ type: 'quote', text: trimmed.replace(/^>\s*/, '') });
      } else {
        paraBuf.push(line);
      }
    }
    if (inCode && codeBuf.length > 0) {
      out.push({ type: 'code', text: codeBuf.join('\n') });
    }
    flushPara();
    return out;
  }, [markdown]);

  return (
    <div className="space-y-4 text-sm leading-7 text-slate-700 dark:text-slate-200">
      {blocks.map((block, idx) => {
        if (block.type === 'h2') {
          return (
            <h2
              key={idx}
              className="text-lg font-bold tracking-tight text-slate-900 dark:text-white pt-3 border-t border-slate-200/70 dark:border-slate-800/80"
            >
              {block.text}
            </h2>
          );
        }
        if (block.type === 'h3') {
          return (
            <h3 key={idx} className="text-base font-semibold text-slate-900 dark:text-slate-100 pt-2">
              {block.text}
            </h3>
          );
        }
        if (block.type === 'code') {
          return (
            <pre
              key={idx}
              className="p-3.5 rounded-xl bg-slate-900 text-slate-100 text-xs overflow-x-auto font-mono leading-relaxed"
            >
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={idx}
              className="pl-3.5 border-l-2 border-sky-500 text-slate-600 dark:text-slate-300 italic"
            >
              {block.text}
            </blockquote>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap break-words">
            {block.text}
          </p>
        );
      })}
    </div>
  );
};

const OfflineVaultModal: React.FC<OfflineVaultModalProps> = ({ initialOpen = false }) => {
  const [open, setOpen] = useState(initialOpen);
  const [activeTab, setActiveTab] = useState<ModalTab>('vault');
  const [items, setItems] = useState<OfflineVaultItemMeta[]>(() => readVaultIndex());
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [swReady, setSwReady] = useState<boolean>(false);
  const [quotaSnapshot, setQuotaSnapshot] = useState<StorageQuotaSnapshot | null>(null);

  // 搜索、全文索引与分类筛选
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<OfflineVaultKindFilter>('all');
  const [fullTextIndex, setFullTextIndex] = useState<Record<string, string>>({});
  const [indexingFullText, setIndexingFullText] = useState(false);

  // 专栏整包状态
  const [tracks, setTracks] = useState<LearningPath[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(false);
  const [packProgress, setPackProgress] = useState<CurriculumPackProgress | null>(null);
  const [focusedTrackKey, setFocusedTrackKey] = useState<string | null>(null);
  const packAbortRef = useRef<AbortController | null>(null);

  // 快速缓存单篇 / 近期文章热点
  const [bootstrap, setBootstrap] = useState<HomeBootstrapData | null>(null);
  const [loadingBootstrap, setLoadingBootstrap] = useState(false);
  const [savingKeys, setSavingKeys] = useState<Record<string, boolean>>({});
  const [manualKind, setManualKind] = useState<OfflineVaultItemKind>('hotspot');
  const [manualId, setManualId] = useState('');

  // 状态提示与清空二次确认
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(
    null,
  );
  const [confirmClear, setConfirmClear] = useState(false);

  // 离线直读阅读器预览状态
  const [readerPayload, setReaderPayload] = useState<OfflineVaultPayload | null>(null);
  const [loadingReader, setLoadingReader] = useState(false);
  const [readerNotice, setReaderNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  const inRouter = useInRouterContext();
  const navRef = useRef<((to: string) => void) | null>(null);

  const stats = useMemo(() => getVaultStats(items), [items]);
  const cachedKeySet = useMemo(() => new Set(items.map((item) => item.key)), [items]);

  const refreshEstimate = useCallback(async (overrideTotalBytes?: number) => {
    const totalBytes =
      typeof overrideTotalBytes === 'number'
        ? overrideTotalBytes
        : getVaultStats(readVaultIndex()).totalBytes;
    const snapshot = await readStorageQuotaEstimate(totalBytes);
    setQuotaSnapshot(snapshot);
  }, []);

  const refreshItems = useCallback(() => {
    const next = readVaultIndex();
    setItems(next);
    void refreshEstimate(getVaultStats(next).totalBytes);
  }, [refreshEstimate]);

  const handleSaveSingle = useCallback(
    async (input: SaveVaultItemInput) => {
      const key = makeVaultKey(input.kind, input.id);
      setSavingKeys((prev) => ({ ...prev, [key]: true }));
      setNotice({ tone: 'info', text: `正在离线打包「${input.title || `#${input.id}`}」…` });
      try {
        const saved = await saveItemToVault(input);
        refreshItems();
        setNotice({
          tone: 'success',
          text: `已存入离线飞行仓：「${saved.title}」（${formatBytes(saved.sizeBytes)}）`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '缓存失败，请确认网络畅通后重试';
        setNotice({ tone: 'error', text: msg });
      } finally {
        setSavingKeys((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [refreshItems],
  );

  // 监听全局 devlog:open-offline-vault、离线仓变更与在线/离线状态
  useEffect(() => {
    const onOpenEvent = (event: Event) => {
      const custom = event as CustomEvent<OpenOfflineVaultEventDetail | undefined>;
      const normalized = normalizeOpenVaultEventDetail(custom.detail);
      setOpen(true);
      setReaderPayload(null);
      setReaderNotice(null);
      setConfirmClear(false);
      refreshItems();

      if (normalized.trackKey) {
        setFocusedTrackKey(normalized.trackKey);
        setActiveTab('packs');
      } else if (normalized.tab) {
        setActiveTab(normalized.tab);
      } else {
        setActiveTab('vault');
      }

      if (normalized.item) {
        if (normalized.item.autoSave !== false) {
          void handleSaveSingle(normalized.item);
        }
      }
    };

    const onVaultChanged = () => {
      setItems(readVaultIndex());
    };

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener(OFFLINE_VAULT_EVENT, onOpenEvent);
    window.addEventListener(OFFLINE_VAULT_CHANGED_EVENT, onVaultChanged);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener(OFFLINE_VAULT_EVENT, onOpenEvent);
      window.removeEventListener(OFFLINE_VAULT_CHANGED_EVENT, onVaultChanged);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [handleSaveSingle, refreshItems]);

  // 检测 Service Worker 控制状态
  useEffect(() => {
    if (!open) return;
    let alive = true;
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        if (navigator.serviceWorker.controller) {
          setSwReady(true);
        } else {
          navigator.serviceWorker.getRegistration?.().then((reg) => {
            if (alive && reg && (reg.active || reg.waiting)) {
              setSwReady(true);
            }
          });
        }
      }
    } catch {
      // ignore
    }
    return () => {
      alive = false;
    };
  }, [open]);

  // 打开时按需拉取教学专栏目录与近期文章（断网自动兜底，不阻断离线直读）
  useEffect(() => {
    if (!open) return;
    void refreshEstimate();

    if (activeTab === 'packs' && tracks.length === 0 && !loadingTracks) {
      setLoadingTracks(true);
      getLearningPaths()
        .then((res) => {
          if (res && Array.isArray(res.tracks) && res.tracks.length > 0) {
            setTracks(res.tracks);
          }
        })
        .catch(() => {
          // 离线时使用兜底元数据展示已缓存进度
        })
        .finally(() => setLoadingTracks(false));
    }

    if (activeTab === 'quick' && !bootstrap && !loadingBootstrap) {
      setLoadingBootstrap(true);
      getHomeBootstrap()
        .then((data) => setBootstrap(data))
        .catch(() => {
          // 离线静默降级
        })
        .finally(() => setLoadingBootstrap(false));
    }
  }, [open, activeTab, tracks.length, loadingTracks, bootstrap, loadingBootstrap, refreshEstimate]);

  // 键盘 ESC 与锁体滚动
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (readerPayload) {
          setReaderPayload(null);
          setReaderNotice(null);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, readerPayload]);

  // 弹窗开启时在内存构建离线正文全文检索索引（不改动轻量 localStorage 元数据索引）
  useEffect(() => {
    if (!open || items.length === 0) {
      if (items.length === 0) {
        setFullTextIndex({});
      }
      return;
    }
    let alive = true;
    setIndexingFullText(true);
    void loadVaultSearchIndex(items)
      .then((idx) => {
        if (alive) setFullTextIndex(idx);
      })
      .finally(() => {
        if (alive) setIndexingFullText(false);
      });
    return () => {
      alive = false;
    };
  }, [open, items]);

  const handleOpenOfflineReader = async (item: OfflineVaultItemMeta) => {
    setLoadingReader(true);
    setReaderNotice(null);
    try {
      const payload = await readVaultPayload(item.kind, item.id);
      if (!payload) {
        setNotice({
          tone: 'error',
          text: '该篇目的离线正文已被浏览器清理，请在联网状态下重新缓存。',
        });
        return;
      }
      setReaderPayload(payload);
    } finally {
      setLoadingReader(false);
    }
  };

  const handleExportReader = (format: 'md' | 'html') => {
    if (!readerPayload) return;
    try {
      const result = exportVaultPayloadToFile(readerPayload, format);
      if (result.ok) {
        setReaderNotice({
          tone: 'success',
          text: `已导出「${result.filename}」（${formatBytes(result.bytes)}）`,
        });
      } else {
        setReaderNotice({
          tone: 'error',
          text: '当前环境不支持直接下载文件，请使用桌面或移动端浏览器打开后导出。',
        });
      }
    } catch {
      setReaderNotice({
        tone: 'error',
        text: '导出失败，请稍后重试。',
      });
    }
  };

  const handleNavigateRoute = (routePath: string) => {
    setOpen(false);
    if (inRouter && navRef.current) {
      navRef.current(routePath);
    } else {
      window.location.assign(routePath);
    }
  };

  const handleRemoveItem = async (item: OfflineVaultItemMeta) => {
    await removeItemFromVault(item.kind, item.id);
    refreshItems();
    setNotice({ tone: 'info', text: `已从离线仓移除「${item.title}」` });
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    await clearOfflineVault();
    setConfirmClear(false);
    setReaderPayload(null);
    setReaderNotice(null);
    setFullTextIndex({});
    refreshItems();
    setNotice({ tone: 'success', text: '离线飞行阅读仓已清空，本地缓存空间已全部释放。' });
  };

  const handlePackTrack = async (track: LearningPath) => {
    if (packProgress) return;
    if (!track.lessons || track.lessons.length === 0) {
      setNotice({ tone: 'error', text: '该专栏暂无已发布讲次可打包，请联网后重试。' });
      return;
    }

    const controller = new AbortController();
    packAbortRef.current = controller;
    setNotice({ tone: 'info', text: `开始打包专栏《${track.title}》（共 ${track.lessons.length} 讲）…` });

    const result = await cacheCurriculumTrackToVault(track, {
      concurrency: 3,
      signal: controller.signal,
      onProgress: (p) => setPackProgress(p),
    });

    packAbortRef.current = null;
    setPackProgress(null);
    refreshItems();

    if (result.cancelled) {
      setNotice({
        tone: 'info',
        text: `已暂停专栏打包：已离线保存 ${result.saved.length} 讲。`,
      });
    } else if (result.failedIds.length > 0) {
      setNotice({
        tone: 'error',
        text: `《${track.title}》完成 ${result.saved.length} 讲，${result.failedIds.length} 讲拉取失败（可稍后重试）。`,
      });
    } else {
      setNotice({
        tone: 'success',
        text: `专栏《${track.title}》全部 ${result.saved.length} 讲已打包进离线飞行仓！断网亦可畅读。`,
      });
    }
  };

  const handleCancelPack = () => {
    packAbortRef.current?.abort();
  };

  const handleManualCacheSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numericId = Number.parseInt(manualId.trim(), 10);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      setNotice({ tone: 'error', text: '请输入有效的正整数文章或热点 ID。' });
      return;
    }
    void handleSaveSingle({ kind: manualKind, id: numericId });
    setManualId('');
  };

  const filteredMatches = useMemo(
    () => searchVaultItems(items, searchQuery, kindFilter, fullTextIndex),
    [items, searchQuery, kindFilter, fullTextIndex],
  );

  const effectiveQuota: StorageQuotaSnapshot = useMemo(
    () =>
      quotaSnapshot || {
        supported: false,
        usageBytes: stats.totalBytes,
        quotaBytes: 0,
        availableBytes: 0,
        usagePercent: 0,
        vaultSharePercent: 0,
      },
    [quotaSnapshot, stats.totalBytes],
  );

  const displayTracks: LearningPath[] = useMemo(() => {
    if (tracks.length > 0) return tracks;
    return FALLBACK_CURRICULUM_TRACKS.map((t) => ({
      ...t,
      published_count: stats.trackCounts[t.series_key] || 0,
      completed: false,
      lessons: [],
    }));
  }, [tracks, stats.trackCounts]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <>
      {inRouter && <RouterNavigateBridge navRef={navRef} />}
      <div
        className="fixed inset-0 z-[115] flex items-center justify-center p-2 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="离线飞行阅读仓"
        onClick={() => setOpen(false)}
      >
        <div
          className="fixed inset-0 bg-slate-950/65 dark:bg-black/75 backdrop-blur-sm"
          aria-hidden="true"
        />

        <div
          className="relative z-10 w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* 顶部栏：品牌 + 断网实时指示灯 + 关闭 */}
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="shrink-0 w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow-sm">
                <Plane className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
                    离线飞行阅读仓
                  </h2>
                  <span
                    data-testid="vault-network-indicator"
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      isOnline
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    }`}
                  >
                    {isOnline ? (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        <Wifi className="w-3 h-3" />
                        <span>在线同步就绪</span>
                      </>
                    ) : (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                        <WifiOff className="w-3 h-3" />
                        <span>离线飞行模式 · 本地直读</span>
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  预拉取技术长文与 56 讲 AI 教学专栏至浏览器 Cache Storage，高铁/航班断网秒开畅读
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭离线阅读仓"
              className="shrink-0 p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* 统计仪表条 + 浏览器存储配额微仪表（在非阅读预览态显示） */}
          {!readerPayload && (
            <div className="px-4 sm:px-6 py-3 border-b border-slate-200/70 dark:border-slate-800/80 bg-white dark:bg-slate-900 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <BookOpen className="w-3.5 h-3.5 text-sky-500" />
                    <span>
                      已缓存 <strong className="text-slate-900 dark:text-white">{stats.count}</strong> 篇
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-indigo-500" />
                    <span>
                      阅读仓占用 <strong className="text-slate-900 dark:text-white">{formatBytes(stats.totalBytes)}</strong>
                    </span>
                  </span>
                  {swReady && (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>PWA 引擎就绪</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearAll()}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium border transition-colors ${
                        confirmClear
                          ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                          : 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-500/30 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{confirmClear ? '再次点击确认清空' : '清空释放空间'}</span>
                    </button>
                  )}
                  {confirmClear && (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-2 py-1.5 rounded-lg text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      取消
                    </button>
                  )}
                </div>
              </div>

              <div
                data-testid="vault-quota-meter"
                className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 text-[11px] text-slate-500 dark:text-slate-400"
              >
                <div className="flex-1 min-w-0 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  {effectiveQuota.supported ? (
                    <>
                      <div
                        className="h-full bg-indigo-500 transition-all duration-300"
                        style={{
                          width: `${effectiveQuota.vaultSharePercent}%`,
                          minWidth: stats.totalBytes > 0 ? '3px' : undefined,
                        }}
                        title={`阅读仓占用 ${formatBytes(stats.totalBytes)}`}
                      />
                      <div
                        className={`h-full transition-all duration-300 ${
                          effectiveQuota.usagePercent >= 90
                            ? 'bg-rose-500'
                            : effectiveQuota.usagePercent >= 70
                            ? 'bg-amber-500'
                            : 'bg-sky-400/75'
                        }`}
                        style={{
                          width: `${Math.max(0, effectiveQuota.usagePercent - effectiveQuota.vaultSharePercent)}%`,
                          minWidth:
                            effectiveQuota.usageBytes > stats.totalBytes ? '2px' : undefined,
                        }}
                        title={`站点其他缓存 ${formatBytes(Math.max(0, effectiveQuota.usageBytes - stats.totalBytes))}`}
                      />
                    </>
                  ) : (
                    <div
                      className="h-full bg-indigo-500/80 transition-all duration-300"
                      style={{
                        width: `${Math.min(100, stats.totalBytes > 0 ? Math.max(4, Math.round((stats.totalBytes / (50 * 1024 * 1024)) * 100)) : 0)}%`,
                      }}
                    />
                  )}
                </div>
                <span className="shrink-0 tabular-nums">
                  {effectiveQuota.supported ? (
                    <>
                      已用 {formatBytes(effectiveQuota.usageBytes)} / {formatBytes(effectiveQuota.quotaBytes)}
                      （占比 {formatQuotaPercent(effectiveQuota.usagePercent, effectiveQuota.usageBytes)} · 可用{' '}
                      {formatBytes(effectiveQuota.availableBytes)}）
                    </>
                  ) : (
                    <>已缓存 {formatBytes(stats.totalBytes)}（当前浏览器未提供配额估算）</>
                  )}
                </span>
              </div>
            </div>
          )}

          {/* 提示条 */}
          {notice && !readerPayload && (
            <div
              className={`px-4 sm:px-6 py-2.5 text-xs flex items-center justify-between gap-2 border-b ${
                notice.tone === 'success'
                  ? 'bg-emerald-50/90 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-500/20'
                  : notice.tone === 'error'
                  ? 'bg-rose-50/90 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200/70 dark:border-rose-500/20'
                  : 'bg-sky-50/90 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-200/70 dark:border-sky-500/20'
              }`}
            >
              <span className="truncate">{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="关闭提示"
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 离线直读阅读器预览模式 */}
          {readerPayload ? (
            <div className="flex-1 overflow-y-auto flex flex-col">
              <div className="sticky top-0 z-10 px-4 sm:px-6 py-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReaderPayload(null);
                    setReaderNotice(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回离线书库</span>
                </button>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                    <CloudOff className="w-3 h-3" />
                    <span>离线本地直读</span>
                  </span>
                  <button
                    type="button"
                    data-testid="vault-export-md"
                    onClick={() => handleExportReader('md')}
                    title="导出独立 Markdown 文件（.md）"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-sky-500" />
                    <span>导出 .md</span>
                  </button>
                  <button
                    type="button"
                    data-testid="vault-export-html"
                    onClick={() => handleExportReader('html')}
                    title="导出自包含学术排版离线网页（.html）"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-colors"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    <span>导出 .html</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavigateRoute(readerPayload.meta.routePath)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <span>打开原页</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {readerNotice && (
                <div
                  data-testid="vault-reader-notice"
                  className={`px-4 sm:px-6 py-2 text-xs flex items-center justify-between gap-2 border-b ${
                    readerNotice.tone === 'success'
                      ? 'bg-emerald-50/90 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-500/20'
                      : 'bg-rose-50/90 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200/70 dark:border-rose-500/20'
                  }`}
                >
                  <span className="truncate">{readerNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setReaderNotice(null)}
                    aria-label="关闭导出提示"
                    className="shrink-0 opacity-70 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <article className="px-4 sm:px-8 py-6 max-w-3xl mx-auto w-full">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-3">
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-medium text-slate-700 dark:text-slate-200">
                    {readerPayload.meta.kind === 'article' ? '原创文章' : '前沿热点 / 专栏'}
                  </span>
                  {readerPayload.meta.seriesTitle && (
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                      {readerPayload.meta.seriesTitle}
                      {readerPayload.meta.lessonOrder ? ` · 第 ${readerPayload.meta.lessonOrder} 讲` : ''}
                    </span>
                  )}
                  {readerPayload.meta.category && <span>{readerPayload.meta.category}</span>}
                  <span>缓存于 {formatSavedTime(readerPayload.meta.savedAt)}</span>
                </div>

                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug mb-4">
                  {readerPayload.meta.title}
                </h1>

                {readerPayload.summary && (
                  <div className="mb-6 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {readerPayload.summary}
                  </div>
                )}

                {readerPayload.renderedHtml ? (
                  <PreRenderedArticle
                    html={readerPayload.renderedHtml}
                    className="prose prose-slate dark:prose-invert max-w-none"
                  />
                ) : readerPayload.contentMd ? (
                  <FallbackOfflineMarkdownView markdown={readerPayload.contentMd} />
                ) : (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    该离线条目暂无正文内容，请联网后重新同步。
                  </p>
                )}

                {readerPayload.sources && readerPayload.sources.length > 0 && (
                  <div className="mt-8 pt-5 border-t border-slate-200 dark:border-slate-800">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
                      参考信源（离线留档）
                    </h3>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                      {readerPayload.sources.map((src, idx) => (
                        <li key={idx} className="break-all">
                          {src.title || src.name || src.url}{' '}
                          {src.url && (
                            <span className="text-slate-400 dark:text-slate-500">({src.url})</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            </div>
          ) : (
            <>
              {/* 标签切换栏 */}
              <div className="px-4 sm:px-6 pt-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setActiveTab('vault')}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border-b-2 transition-colors ${
                    activeTab === 'vault'
                      ? 'border-sky-500 text-sky-600 dark:text-sky-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>已离线书库 ({stats.count})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('packs')}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border-b-2 transition-colors ${
                    activeTab === 'packs'
                      ? 'border-sky-500 text-sky-600 dark:text-sky-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <GraduationCap className="w-4 h-4" />
                  <span>AI 教学专栏整包离线</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('quick')}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border-b-2 transition-colors ${
                    activeTab === 'quick'
                      ? 'border-sky-500 text-sky-600 dark:text-sky-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>缓存单篇 / 近期精读</span>
                </button>
              </div>

              {/* 主体内容区 */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6">
                {/* Tab 1: 已离线书库 */}
                {activeTab === 'vault' && (
                  <div className="space-y-4">
                    {items.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                          <div className="relative flex-1">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              data-testid="vault-search-input"
                              value={searchQuery}
                              onChange={(e) => setSearchQuery(e.target.value)}
                              placeholder="搜索标题、摘要、专栏或已缓存正文全文…"
                              className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                            />
                            {searchQuery && (
                              <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                aria-label="清空搜索词"
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 text-xs">
                            {(['all', 'article', 'hotspot'] as const).map((k) => (
                              <button
                                key={k}
                                type="button"
                                data-testid={`vault-filter-${k}`}
                                onClick={() => setKindFilter(k)}
                                className={`px-2.5 py-1.5 rounded-lg font-medium border transition-colors ${
                                  kindFilter === k
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {k === 'all'
                                  ? `全部 (${stats.count})`
                                  : k === 'article'
                                  ? `原创深文 (${stats.articleCount})`
                                  : `前沿与专栏 (${stats.hotspotCount})`}
                              </button>
                            ))}
                          </div>
                        </div>

                        {(searchQuery.trim() || kindFilter !== 'all' || indexingFullText) && (
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-0.5">
                            <span>
                              {searchQuery.trim() || kindFilter !== 'all'
                                ? `命中 ${filteredMatches.length} / ${stats.count} 篇（含正文全文检索）`
                                : '已准备就绪，支持按标题、摘要与正文全文检索'}
                            </span>
                            {indexingFullText && (
                              <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>正在建立正文索引…</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {filteredMatches.length === 0 ? (
                      <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
                        <Plane className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
                        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                          {items.length === 0
                            ? '离线飞行阅读仓还是空的'
                            : '没有匹配当前筛选条件的离线篇目'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                          点击下方「一键打包整条 AI 教学专栏」，或在任意文章/热点详情页点「离线缓存」，登机断网前 10 秒备好整套干货！
                        </p>
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                          {items.length > 0 && (searchQuery.trim() || kindFilter !== 'all') && (
                            <button
                              type="button"
                              onClick={() => {
                                setSearchQuery('');
                                setKindFilter('all');
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>清除筛选</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveTab('packs')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium transition-colors"
                          >
                            <Package className="w-3.5 h-3.5" />
                            <span>去打包 AI 教学专栏</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveTab('quick')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>缓存近期精读</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {filteredMatches.map(({ item, matchedIn, snippet }) => (
                          <div
                            key={item.key}
                            data-testid={`vault-item-${item.key}`}
                            className="p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-sky-400/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium ${
                                    item.kind === 'article'
                                      ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                                      : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {item.kind === 'article' ? (
                                    <FileText className="w-3 h-3" />
                                  ) : (
                                    <Flame className="w-3 h-3" />
                                  )}
                                  <span>{item.kind === 'article' ? '原创深文' : '前沿与专栏'}</span>
                                </span>
                                {item.seriesTitle && (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                                    {item.seriesTitle}
                                    {item.lessonOrder ? ` · 第${item.lessonOrder}讲` : ''}
                                  </span>
                                )}
                                {item.category && !item.seriesTitle && (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {item.category}
                                  </span>
                                )}
                                {(matchedIn === 'content' || matchedIn === 'summary') && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                                    {matchedIn === 'content' ? '正文命中' : '摘要命中'}
                                  </span>
                                )}
                              </div>
                              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug line-clamp-1">
                                {item.title}
                              </h3>
                              {snippet && (
                                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 line-clamp-2">
                                  {snippet}
                                </p>
                              )}
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                                <span>大小 {formatBytes(item.sizeBytes)}</span>
                                {item.imageUrls.length > 0 && (
                                  <span>含 {item.imageUrls.length} 张离线配图</span>
                                )}
                                <span>缓存于 {formatSavedTime(item.savedAt)}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={loadingReader}
                                onClick={() => void handleOpenOfflineReader(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white transition-colors disabled:opacity-50"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                <span>离线直读</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleNavigateRoute(item.routePath)}
                                title="跳转到原详情页"
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRemoveItem(item)}
                                title="移出离线仓"
                                aria-label={`移出离线仓 ${item.title}`}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 2: 教学专栏整包离线 */}
                {activeTab === 'packs' && (
                  <div className="space-y-4">
                    {packProgress && (
                      <div className="p-4 rounded-xl border border-sky-300/70 dark:border-sky-500/35 bg-sky-50/70 dark:bg-sky-500/10 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Loader2 className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-spin shrink-0" />
                            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                              正在离线打包《{packProgress.seriesTitle}》
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={handleCancelPack}
                            className="shrink-0 text-xs px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                          >
                            暂停
                          </button>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-sky-500 to-indigo-500 transition-all duration-300"
                            style={{
                              width: `${
                                packProgress.total > 0
                                  ? Math.round(
                                      ((packProgress.completed + packProgress.failed) /
                                        packProgress.total) *
                                        100,
                                    )
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                          <span className="truncate">
                            当前：{packProgress.currentTitle || '准备中…'}
                          </span>
                          <span className="shrink-0 font-mono">
                            {packProgress.completed}/{packProgress.total} 讲
                          </span>
                        </div>
                      </div>
                    )}

                    {loadingTracks && tracks.length === 0 ? (
                      <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                        <span>正在加载 5 条 AI 系统教学专栏目录…</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {displayTracks.map((track) => {
                          const totalAvailable =
                            track.lessons.length > 0 ? track.lessons.length : track.total_lessons;
                          const cachedCount = stats.trackCounts[track.series_key] || 0;
                          const isFullyCached = totalAvailable > 0 && cachedCount >= totalAvailable;
                          const isFocused = focusedTrackKey === track.series_key;
                          const isPackingThis = packProgress?.seriesKey === track.series_key;

                          return (
                            <div
                              key={track.series_key}
                              className={`p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${
                                isFocused
                                  ? 'border-sky-500 bg-sky-50/40 dark:bg-sky-500/10'
                                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70'
                              }`}
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                                    {track.primary_category || 'AI 教学专栏'}
                                  </span>
                                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                    已离线 {cachedCount}/{totalAvailable} 讲
                                  </span>
                                </div>
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                                  {track.title}
                                </h3>
                                {track.subtitle && (
                                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                                    {track.subtitle}
                                  </p>
                                )}
                              </div>

                              <div className="space-y-2">
                                <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      isFullyCached ? 'bg-emerald-500' : 'bg-sky-500'
                                    }`}
                                    style={{
                                      width: `${
                                        totalAvailable > 0
                                          ? Math.min(100, Math.round((cachedCount / totalAvailable) * 100))
                                          : 0
                                      }%`,
                                    }}
                                  />
                                </div>
                                <button
                                  type="button"
                                  disabled={
                                    Boolean(packProgress) || !isOnline || track.lessons.length === 0
                                  }
                                  onClick={() => void handlePackTrack(track)}
                                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors disabled:opacity-50 ${
                                    isFullyCached
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                                      : 'bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-700'
                                  }`}
                                >
                                  {isPackingThis ? (
                                    <>
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      <span>打包中…</span>
                                    </>
                                  ) : isFullyCached ? (
                                    <>
                                      <RefreshCw className="w-3.5 h-3.5" />
                                      <span>已完整离线 · 重新同步更新</span>
                                    </>
                                  ) : (
                                    <>
                                      <Download className="w-3.5 h-3.5" />
                                      <span>
                                        {track.lessons.length > 0
                                          ? `一键打包全部 ${track.lessons.length} 讲`
                                          : '需联网加载专栏讲次'}
                                      </span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 3: 缓存单篇 / 近期精读 */}
                {activeTab === 'quick' && (
                  <div className="space-y-5">
                    <form
                      onSubmit={handleManualCacheSubmit}
                      className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
                    >
                      <select
                        value={manualKind}
                        onChange={(e) => setManualKind(e.target.value as OfflineVaultItemKind)}
                        aria-label="内容类型"
                        className="px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                      >
                        <option value="hotspot">AI 热点 / 专栏</option>
                        <option value="article">原创文章</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={manualId}
                        onChange={(e) => setManualId(e.target.value)}
                        placeholder="输入任意文章或热点 ID（如 1059）一键离线…"
                        className="flex-1 px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                      />
                      <button
                        type="submit"
                        disabled={!isOnline}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-medium transition-colors disabled:opacity-50"
                      >
                        <Download className="w-4 h-4" />
                        <span>立即缓存</span>
                      </button>
                    </form>

                    {loadingBootstrap ? (
                      <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                        <span>正在加载近期精选文章与热点…</span>
                      </div>
                    ) : bootstrap ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            近期原创深度长文
                          </h3>
                          {(bootstrap.articles || []).slice(0, 6).map((art) => {
                            const key = makeVaultKey('article', art.id);
                            const cached = cachedKeySet.has(key);
                            const busy = Boolean(savingKeys[key]);
                            return (
                              <div
                                key={art.id}
                                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-1">
                                    {art.title}
                                  </p>
                                  <p className="text-[11px] text-slate-400 mt-0.5">
                                    {art.category || '原创文章'} · #{art.id}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={busy || !isOnline}
                                  onClick={() =>
                                    void handleSaveSingle({
                                      kind: 'article',
                                      id: art.id,
                                      title: art.title,
                                      slug: art.slug,
                                      category: art.category,
                                      summary: art.summary,
                                      publishedAt: art.published_at,
                                    })
                                  }
                                  className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
                                    cached
                                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {busy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : cached ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                  <span>{cached ? '已离线' : '缓存'}</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            近期 AI 前沿热点精读
                          </h3>
                          {(bootstrap.hotspots || []).slice(0, 6).map((hot) => {
                            const key = makeVaultKey('hotspot', hot.id);
                            const cached = cachedKeySet.has(key);
                            const busy = Boolean(savingKeys[key]);
                            return (
                              <div
                                key={hot.id}
                                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 line-clamp-1">
                                    {hot.title}
                                  </p>
                                  <p className="text-[11px] text-slate-400 mt-0.5">
                                    {hot.series_title || hot.primary_category || 'AI 热点'} · #{hot.id}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={busy || !isOnline}
                                  onClick={() =>
                                    void handleSaveSingle({
                                      kind: 'hotspot',
                                      id: hot.id,
                                      title: hot.title,
                                      slug: hot.slug,
                                      category: hot.primary_category,
                                      summary: hot.summary,
                                      seriesKey: hot.series_key,
                                      seriesTitle: hot.series_title,
                                      lessonOrder: hot.lesson_order,
                                      publishedAt: hot.published_at || hot.topic_date,
                                    })
                                  }
                                  className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
                                    cached
                                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {busy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : cached ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                  <span>{cached ? '已离线' : '缓存'}</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                        当前离线状态无法拉取新列表，可切换至「已离线书库」直接阅读已缓存内容。
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
};

export default OfflineVaultModal;
