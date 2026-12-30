import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  Activity,
  BookA,
  BookMarked,
  BookOpen,
  Calculator,
  Download,
  FileCode2,
  Flame,
  FlaskConical,
  FolderKanban,
  Gauge,
  GitCompareArrows,
  Home,
  Info,
  Keyboard,
  Layers,
  Library,
  Map,
  MessageSquare,
  Microscope,
  Network,
  Radar,
  Rss,
  ScanSearch,
  Search,
  Terminal,
  Workflow,
  X,
} from 'lucide-react';
import { withViewTransition } from '../utils/viewTransitions';
import { useMotion } from '../contexts/MotionContext';
import { MotionLevelSegmented } from './motion/MotionLevelButton';
import { EASE_EDITORIAL, SPRING_PANEL } from '../utils/motionTokens';

export const G_SEQUENCE_TIMEOUT_MS = 1200;

export const OPEN_SHORTCUTS_EVENT = 'devlog:open-shortcuts';
export const TOGGLE_SHORTCUTS_EVENT = 'devlog:toggle-shortcuts';
export const OPEN_OFFLINE_VAULT_EVENT = 'devlog:open-offline-vault';

export interface GeekNavShortcut {
  key: string;
  path: string;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const GEEK_NAV_SHORTCUTS: readonly GeekNavShortcut[] = [
  { key: 'h', path: '/', label: '首页', desc: '返回 DevLog 刊头概览', icon: Home },
  { key: 'a', path: '/articles', label: '原创文章', desc: '深度技术长文与工程笔记', icon: BookOpen },
  { key: 'r', path: '/hotspots', label: '前沿热点', desc: 'arXiv 论文与开源项目精读', icon: Flame },
  { key: 'c', path: '/constellation', label: '知识星图', desc: '关系星轨与 56 讲课程打卡', icon: Network },
  { key: 'l', path: '/lab', label: '算法实验室', desc: 'Muon / GRPO / KV-Cache 仿真', icon: FlaskConical },
  { key: 'm', path: '/compare', label: '架构对决矩阵', desc: '模型与系统方案横向 PK', icon: GitCompareArrows },
  { key: 'd', path: '/deck', label: '间隔重复闪卡', desc: 'SM-2 主动回忆知识卡片', icon: Layers },
  { key: 'p', path: '/prompts', label: 'Prompt 竞技场', desc: 'A/B 盲测、Diff 与 SDK 生成', icon: Terminal },
  { key: 'f', path: '/forum', label: '极客论坛', desc: '社区讨论与技术问答', icon: MessageSquare },
  { key: 'o', path: '/observatory', label: '透明观测台', desc: 'SAG2 语料指标与质量分布', icon: Activity },
  { key: 's', path: '/digest', label: '定制 RSS', desc: '高信噪比主题订阅聚合', icon: Rss },
  { key: 't', path: '/radar', label: '技术雷达', desc: 'AI 技术演进史与四象限雷达', icon: Radar },
  { key: 'x', path: '/deconstruct', label: '论文拆解台', desc: '反 Slop 体检与流式论文审稿', icon: ScanSearch },
  { key: 'w', path: '/glossary', label: '概念词典', desc: 'AI 核心术语与公式双向索引', icon: BookA },
  { key: 'k', path: '/roadmaps', label: '通关路线图', desc: '六大 AI 工程跨语料进阶路径', icon: Map },
  { key: 'b', path: '/benchmarks', label: '模型帕累托榜', desc: '性能成本帕累托前沿与显卡匹配', icon: Gauge },
  { key: 'u', path: '/studio', label: '架构图与公式工坊', desc: 'Mermaid 与 KaTeX 实时渲染导出', icon: Workflow },
  { key: 'e', path: '/papers', label: '论文代码库', desc: 'arXiv 论文脉冲与开源代码探索', icon: FileCode2 },
  { key: 'v', path: '/calculators', label: '系统计算器', desc: '显存/算力/吞吐/KV-Cache 工程计算', icon: Calculator },
  { key: 'z', path: '/collections', label: '技术专著书架', desc: '体系化专题合集与深度长文书架', icon: Library },
  { key: 'y', path: '/workspace', label: '科研工作台', desc: '书签收藏、阅读记录与研究看板', icon: FolderKanban },
  { key: 'i', path: '/inspector', label: '机制显微镜', desc: 'Token 分词与注意力权重可视化', icon: Microscope },
  { key: 'n', path: '/briefings', label: '精读周刊', desc: '每周 AI 工程精选刊期归档', icon: BookMarked },
  { key: 'j', path: '/about', label: '关于与架构', desc: 'DevLog 设计哲学与系统架构白皮书', icon: Info },
];

export const G_SEQUENCE_ROUTE_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  GEEK_NAV_SHORTCUTS.map((item) => [item.key, item.path]),
);

const ACTION_SHORTCUTS = [
  {
    id: 'cmd-k',
    keys: ['⌘', 'K'],
    label: '全站搜索、四域分面与 v6 子透镜直达',
    desc: 'BM25 倒排检索、0.2ms 概念直答及 PD / MTP / 证书 / 304 / ADR 等 0ms 深链',
    icon: Search,
    event: 'cmd-palette-open',
  },
  {
    id: 'offline-vault',
    keys: ['o'],
    label: '离线飞行阅读仓',
    desc: '管理本地 PWA 离线缓存文章与阅读清单',
    icon: Download,
    event: OPEN_OFFLINE_VAULT_EVENT,
  },
  {
    id: 'shortcuts-hud',
    keys: ['?'],
    label: '键盘快捷键指南',
    desc: '随时弹出或关闭本 HUD 面板',
    icon: Keyboard,
    event: TOGGLE_SHORTCUTS_EVENT,
  },
] as const;

export const CONTEXTUAL_SHORTCUT_GROUPS = [
  {
    id: 'reader-zen',
    title: '沉浸阅读与排版',
    items: [
      { keys: ['Alt', 'Z'], desc: '切换 Zen 沉浸专注阅读模式（隐藏侧栏与悬浮工具）' },
      { keys: ['Esc'], desc: '关闭排版设置面板或退出模态窗口' },
    ],
  },
  {
    id: 'lightbox',
    title: '图片与架构图灯箱',
    items: [
      { keys: ['←', '→'], desc: '在文章/热点高清大图灯箱中巡航切换上一张 / 下一张' },
      { keys: ['+', '-', '0'], desc: '放大、缩小或重置矢量图/图片缩放比例' },
      { keys: ['Esc'], desc: '关闭全屏灯箱并返回当前阅读位置' },
    ],
  },
  {
    id: 'exam-deck',
    title: '统考考场与闪卡测验',
    items: [
      { keys: ['1', '–', '4'], desc: '统考/测验模式快捷作答选项；闪卡翻面后直接 SM-2 评分' },
      { keys: ['Space', '/', 'Enter'], desc: '翻转记忆闪卡或快速进入测验下一题' },
      { keys: ['←', '→'], desc: '切换上一题 / 下一题或浏览相邻闪卡' },
    ],
  },
  {
    id: 'cmdk-flow',
    title: '命令面板 (⌘K) 效率流',
    items: [
      { keys: ['Tab', '/', '⇧Tab'], desc: '在「全部 / 原创长文 / 论文精读 / Prompt / 论坛」间秒切分域' },
      { keys: ['↑', '↓', 'Enter'], desc: '键盘巡航高亮列表，回车 0ms 直达 v6 子透镜或目标文章' },
    ],
  },
] as const;

export const DEEP_LENS_QUICK_LINKS = [
  { path: '/deck?mode=exam', label: '通关统考与证书', query: '证书' },
  { path: '/calculators?tab=pd-disagg', label: 'PD 分离仿真器', query: 'PD' },
  { path: '/calculators?tab=quant', label: '量化损益计算器', query: 'quant' },
  { path: '/inspector?lens=paged-kv', label: 'PagedAttention 块', query: 'paged' },
  { path: '/inspector?lens=mtp-tree', label: 'MTP 树状投机解码', query: 'MTP' },
  { path: '/radar#radar-stack-builder', label: 'CTO 技术栈 ADR', query: 'ADR' },
  { path: '/benchmarks#api-bill-simulator', label: '月度 API 账单', query: '账单' },
  { path: '/observatory', label: 'HTTP 304 观测台', query: '304' },
] as const;

export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as HTMLElement;
  const tagName = (el.tagName || '').toUpperCase();
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  if (el.isContentEditable) return true;
  if (typeof el.getAttribute === 'function') {
    const editableAttr = el.getAttribute('contenteditable');
    if (editableAttr !== null && editableAttr.toLowerCase() !== 'false') {
      return true;
    }
  }
  if (typeof el.closest === 'function') {
    if (el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) {
      return true;
    }
  }
  return false;
}

export function resolveGSequenceRoute(key: string): string | null {
  const normalized = key.toLowerCase();
  return G_SEQUENCE_ROUTE_MAP[normalized] ?? null;
}

function hasOtherOpenModal(selfEl: HTMLElement | null): boolean {
  if (typeof document === 'undefined') return false;
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (const dialog of dialogs) {
    if (!selfEl || dialog !== selfEl) {
      return true;
    }
  }
  return false;
}

const KeyboardShortcutsModal: React.FC = () => {
  const navigate = useNavigate();
  const { effectiveLevel } = useMotion();
  const isOff = effectiveLevel === 'off';
  const [open, setOpen] = useState(false);
  const [gArmed, setGArmed] = useState(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const gTimerRef = useRef<number | null>(null);
  const gArmedRef = useRef(false);

  const clearGArmed = useCallback(() => {
    gArmedRef.current = false;
    setGArmed(false);
    if (gTimerRef.current !== null) {
      window.clearTimeout(gTimerRef.current);
      gTimerRef.current = null;
    }
  }, []);

  const armGSequence = useCallback(() => {
    clearGArmed();
    gArmedRef.current = true;
    setGArmed(true);
    gTimerRef.current = window.setTimeout(() => {
      gArmedRef.current = false;
      setGArmed(false);
      gTimerRef.current = null;
    }, G_SEQUENCE_TIMEOUT_MS);
  }, [clearGArmed]);

  const navigateWithTransition = useCallback(
    (path: string) => {
      setOpen(false);
      clearGArmed();
      void withViewTransition(() => {
        navigate(path);
      });
    },
    [clearGArmed, navigate],
  );

  // 订阅自定义事件（供顶栏菜单 / 移动抽屉 / Cmd+K 唤起）
  useEffect(() => {
    const handleOpen = () => {
      clearGArmed();
      setOpen(true);
    };
    const handleToggle = () => {
      clearGArmed();
      setOpen((prev) => !prev);
    };
    window.addEventListener(OPEN_SHORTCUTS_EVENT, handleOpen);
    window.addEventListener(TOGGLE_SHORTCUTS_EVENT, handleToggle);
    return () => {
      window.removeEventListener(OPEN_SHORTCUTS_EVENT, handleOpen);
      window.removeEventListener(TOGGLE_SHORTCUTS_EVENT, handleToggle);
    };
  }, [clearGArmed]);

  // 弹窗开启时锁定背景滚动
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // 全局极客键盘流监听
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;

      if (event.key === 'Escape') {
        if (gArmedRef.current) {
          clearGArmed();
        }
        if (open) {
          event.preventDefault();
          setOpen(false);
        }
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        if (gArmedRef.current) clearGArmed();
        return;
      }

      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        if (gArmedRef.current) clearGArmed();
        return;
      }

      // `?`（Shift+/）随时弹出/关闭 HUD；若其他模态框正处于打开态，仅当本面板已打开时响应关闭
      if (event.key === '?') {
        if (!open && hasOtherOpenModal(modalRef.current)) return;
        event.preventDefault();
        clearGArmed();
        setOpen((prev) => !prev);
        return;
      }

      // 其他带 shift 的组合键不触发单字母/g 序列导航
      if (event.shiftKey) return;

      // 其他模态框打开时不拦截导航快捷键
      if (!open && hasOtherOpenModal(modalRef.current)) return;

      const key = event.key.toLowerCase();

      // 已处于 g 序列等待态
      if (gArmedRef.current) {
        clearGArmed();
        const targetPath = resolveGSequenceRoute(key);
        if (targetPath) {
          event.preventDefault();
          navigateWithTransition(targetPath);
          return;
        }
        // 若用户连续按了两次 g，则重新进入等待态
        if (key === 'g') {
          armGSequence();
        }
        return;
      }

      if (key === 'g') {
        if (open) return;
        event.preventDefault();
        armGSequence();
        return;
      }

      // 单键 `o`：在非输入态与非 g 序列态派发打开离线飞行阅读仓事件
      if (key === 'o') {
        if (open) setOpen(false);
        event.preventDefault();
        window.dispatchEvent(new CustomEvent(OPEN_OFFLINE_VAULT_EVENT));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [armGSequence, clearGArmed, navigateWithTransition, open]);

  // 卸载清理定时器
  useEffect(() => {
    return () => {
      if (gTimerRef.current !== null) {
        window.clearTimeout(gTimerRef.current);
      }
    };
  }, []);

  return (
    <>
      {/* `g` 双键序列等待指示器 */}
      <AnimatePresence>
      {gArmed && !open && (
        <m.div
          key="g-sequence-indicator"
          role="status"
          aria-live="polite"
          data-testid="g-sequence-indicator"
          initial={isOff ? false : { opacity: 0, y: 8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={isOff ? undefined : { opacity: 0, y: 6, scale: 0.96, transition: { duration: 0.12, ease: EASE_EDITORIAL } }}
          transition={isOff ? { duration: 0 } : SPRING_PANEL}
          className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-[65] inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-sky-400/50 bg-slate-950/90 text-slate-100 shadow-lg backdrop-blur-md text-xs font-mono pointer-events-none"
        >
          <kbd className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-sky-300 font-semibold">
            g
          </kbd>
          <span className="text-slate-400">▸</span>
          <span className="text-slate-200">等待目标键 (h/a/r/c/l/m/d/p/f/o/s/t/x/w/k/b/u/e/v/z/y/i/n/j)</span>
        </m.div>
      )}
      </AnimatePresence>

      {/* 赛博风快捷键指南 HUD */}
      <AnimatePresence>
      {open && (
        <div
          key="keyboard-shortcuts-dialog"
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-label="DevLog 极客键盘快捷键面板"
          data-testid="keyboard-shortcuts-modal"
          className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5"
        >
          <m.div
            initial={isOff ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={isOff ? undefined : { opacity: 0, transition: { duration: 0.14, ease: EASE_EDITORIAL } }}
            transition={isOff ? { duration: 0 } : { duration: 0.18, ease: EASE_EDITORIAL }}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[3px]"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          <m.div
            initial={isOff ? false : { opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={isOff ? undefined : { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.14, ease: EASE_EDITORIAL } }}
            transition={isOff ? { duration: 0 } : SPRING_PANEL}
            className="relative z-10 w-full max-w-2xl rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white/95 dark:bg-slate-950/92 backdrop-blur-xl shadow-2xl overflow-hidden flex flex-col max-h-[84vh]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/80 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-900/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-sky-500/20 border border-slate-900 dark:border-sky-500/35 text-white dark:text-sky-300 flex items-center justify-center shrink-0">
                  <Keyboard className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight truncate">
                    DevLog 极客键盘快捷键面板
                  </h2>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    RAYCAST-STYLE CHORD NAVIGATION · 点击条目亦可直达
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭快捷键面板"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {/* 动效流畅度档位 (Alt+M) */}
              <div
                data-testid="shortcuts-motion-level-row"
                className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50"
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100">
                    动效流畅度档位 (Alt+M)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    全效开启液态玻璃与环境光，精简保留弹簧交互，关闭瞬时零动画
                  </div>
                </div>
                <MotionLevelSegmented testIdPrefix="shortcuts-motion" />
              </div>

              {/* 双键导航序列 */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                    全局导航双键序列 (G CHORDS)
                  </h3>
                  <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500">
                    1.2s 窗口
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {GEEK_NAV_SHORTCUTS.map((item) => {
                    const ItemIcon = item.icon;
                    return (
                      <button
                        key={item.path}
                        type="button"
                        onClick={() => navigateWithTransition(item.path)}
                        className="group w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/60 hover:border-sky-300 dark:hover:border-sky-500/50 hover:bg-sky-50/50 dark:hover:bg-sky-500/10 text-left transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-300 flex items-center justify-center shrink-0 transition-colors">
                            <ItemIcon className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                              {item.desc}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px]">
                          <kbd className="min-w-[22px] h-[22px] px-1.5 inline-flex items-center justify-center rounded border border-slate-300/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 shadow-[0_1px_0_rgba(15,23,42,0.08)]">
                            g
                          </kbd>
                          <span className="text-slate-400 text-[10px]">→</span>
                          <kbd className="min-w-[22px] h-[22px] px-1.5 inline-flex items-center justify-center rounded border border-sky-300/80 dark:border-sky-500/40 bg-sky-50/80 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold shadow-[0_1px_0_rgba(14,165,233,0.18)]">
                            {item.key}
                          </kbd>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 单键与系统指令 */}
              <section className="space-y-2.5">
                <h3 className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  全局快捷操作 (ACTIONS)
                </h3>
                <div className="grid grid-cols-1 gap-1.5">
                  {ACTION_SHORTCUTS.map((action) => {
                    const ActionIcon = action.icon;
                    return (
                      <button
                        key={action.id}
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          window.dispatchEvent(new CustomEvent(action.event));
                        }}
                        className="group w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/60 hover:border-sky-300 dark:hover:border-sky-500/50 hover:bg-sky-50/50 dark:hover:bg-sky-500/10 text-left transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-300 flex items-center justify-center shrink-0 transition-colors">
                            <ActionIcon className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {action.label}
                            </div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                              {action.desc}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px]">
                          {action.keys.map((k) => (
                            <kbd
                              key={k}
                              className="min-w-[24px] h-[22px] px-1.5 inline-flex items-center justify-center rounded border border-slate-300/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 font-semibold shadow-[0_1px_0_rgba(15,23,42,0.08)]"
                            >
                              {k}
                            </kbd>
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 上下文阅读、灯箱与考场快捷键 */}
              <section className="space-y-2.5" data-testid="contextual-shortcuts-section">
                <h3 className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  阅读器、灯箱与考场快捷键 (CONTEXTUAL)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {CONTEXTUAL_SHORTCUT_GROUPS.map((group) => (
                    <div
                      key={group.id}
                      className="rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/50 p-3 space-y-2"
                    >
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {group.title}
                      </div>
                      <div className="space-y-1.5">
                        {group.items.map((item) => (
                          <div
                            key={item.desc}
                            className="flex items-start justify-between gap-2 text-[11px] leading-relaxed"
                          >
                            <span className="text-slate-500 dark:text-slate-400 min-w-0">
                              {item.desc}
                            </span>
                            <span className="inline-flex items-center gap-0.5 shrink-0 font-mono">
                              {item.keys.map((k, idx) =>
                                k === '/' || k === '–' ? (
                                  <span key={`${k}-${idx}`} className="text-slate-400 text-[10px] px-0.5">
                                    {k}
                                  </span>
                                ) : (
                                  <kbd
                                    key={`${k}-${idx}`}
                                    className="min-w-[20px] h-[20px] px-1 inline-flex items-center justify-center rounded border border-slate-300/80 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-[10px] font-semibold"
                                  >
                                    {k}
                                  </kbd>
                                ),
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* ⌘K v6 高阶子透镜速达 */}
              <section className="space-y-2.5" data-testid="deep-lens-shortcuts-section">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                    ⌘K 高阶子透镜 0ms 速达 (DEEP LENSES)
                  </h3>
                  <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500">
                    在 ⌘K 中直接输入关键词
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DEEP_LENS_QUICK_LINKS.map((link) => (
                    <button
                      key={link.path}
                      type="button"
                      onClick={() => navigateWithTransition(link.path)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 hover:border-sky-300 dark:hover:border-sky-500/50 hover:bg-sky-50/50 dark:hover:bg-sky-500/10 text-[11.5px] text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      <kbd className="px-1 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 border border-sky-200/80 dark:border-sky-500/35 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-semibold">
                        {link.query}
                      </kbd>
                      <span>{link.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            </div>

            {/* Footer */}
            <div className="px-4 sm:px-6 py-2.5 border-t border-slate-200/80 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">输入态自动屏蔽，绝不干扰写作与检索</span>
              <span className="inline-flex items-center gap-1 shrink-0 font-mono">
                <kbd className="px-1.5 py-0.5 rounded border border-slate-300/80 dark:border-slate-700 bg-white dark:bg-slate-950 text-[10px]">
                  ESC
                </kbd>
                关闭
              </span>
            </div>
          </m.div>
        </div>
      )}
      </AnimatePresence>
    </>
  );
};

export default KeyboardShortcutsModal;
