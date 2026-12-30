import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BookA,
  BookMarked,
  Calculator,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  FileCode2,
  Flame,
  FlaskConical,
  FolderKanban,
  Gauge,
  GitCompareArrows,
  Info,
  Layers,
  LayoutGrid,
  Library,
  Microscope,
  Network,
  Radar,
  Radio,
  RotateCcw,
  Route as RouteIcon,
  Rows3,
  Rss,
  ScanSearch,
  Search,
  Sparkles,
  Swords,
  Workflow,
  Zap,
} from 'lucide-react';
import { Icons } from '../components/Icons';
import { Button } from '../components/Shared';
import { Skeleton } from '../components/Skeleton';
import { HomeNewsletterHub } from '../components/HomeNewsletterHub';
import {
  BorderBeam,
  EditorialAuroraBackdrop,
  LiquidGlassSurface,
  RollingNumber,
  ShinyText,
  SplitText,
  SpotlightCard,
} from '../components/motion';
import {
  HomeSortableEcosystemGrid,
  type EcosystemCategory,
  type EngineeringSuiteCard,
} from '../components/home/HomeSortableEcosystemGrid';
import {
  DEFAULT_HOME_SECTION_ORDER,
  HomeAihotSectionBody,
  HomeArticlesSectionBody,
  HomeHotspotsSectionBody,
  HomeSortableSections,
  isCustomHomeSectionOrder,
  normalizeHomeSectionOrder,
  type HomeSectionDefinition,
  type HomeSectionKey,
} from '../components/home/HomeSortableSections';
import { prefetchArticleDetail } from '../api/articles';
import { prefetchHotspotDetail } from '../api/hotspots';
import { useSiteBootstrap } from '../contexts/SiteBootstrapContext';
import { getFileUrl } from '../api/config';
import { formatCompactNumber } from '../utils/helpers';

const HOME_SECTIONS_STORAGE_KEY = 'devlog:home-sections:v1';

interface HomeSectionsState {
  collapsed: Record<HomeSectionKey, boolean>;
  ecosystemCompact: boolean;
  sectionOrder?: HomeSectionKey[];
  ecosystemOrder?: string[];
}

const DEFAULT_HOME_SECTIONS_STATE: HomeSectionsState = {
  collapsed: {
    ecosystem: false,
    aihot: false,
    articles: false,
    hotspots: false,
    bottom: false,
  },
  ecosystemCompact: false,
  sectionOrder: [...DEFAULT_HOME_SECTION_ORDER],
  ecosystemOrder: [],
};

function readHomeSectionsState(): HomeSectionsState {
  if (typeof window === 'undefined') return DEFAULT_HOME_SECTIONS_STATE;
  try {
    const raw = window.localStorage.getItem(HOME_SECTIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_HOME_SECTIONS_STATE;
    const parsed = JSON.parse(raw);
    const c = parsed?.collapsed || {};
    const parsedSectionOrder = Array.isArray(parsed?.sectionOrder)
      ? normalizeHomeSectionOrder(
          parsed.sectionOrder.filter((item: unknown): item is string => typeof item === 'string'),
        )
      : [...DEFAULT_HOME_SECTION_ORDER];
    const parsedEcosystemOrder = Array.isArray(parsed?.ecosystemOrder)
      ? parsed.ecosystemOrder.filter((item: unknown): item is string => typeof item === 'string')
      : [];
    return {
      collapsed: {
        ecosystem: Boolean(c.ecosystem),
        aihot: Boolean(c.aihot),
        articles: Boolean(c.articles),
        hotspots: Boolean(c.hotspots),
        bottom: Boolean(c.bottom),
      },
      ecosystemCompact: Boolean(parsed?.ecosystemCompact),
      sectionOrder: parsedSectionOrder,
      ecosystemOrder: parsedEcosystemOrder,
    };
  } catch {
    return DEFAULT_HOME_SECTIONS_STATE;
  }
}

function writeHomeSectionsState(state: HomeSectionsState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HOME_SECTIONS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function getKpiNumberFormat(value: number): Intl.NumberFormatOptions | undefined {
  return Math.abs(value) >= 10_000
    ? { notation: 'compact', maximumFractionDigits: 1 }
    : undefined;
}

// 严格 4 分类 × 4 板块 = 16 个旗舰板块（桌面端 4×4 满格方阵 / 平板 2×8 满格方阵，绝不留缺角）
const ENGINEERING_SUITE_CARDS: readonly EngineeringSuiteCard[] = [
  // ① 交互沙盒与计算 (4)
  {
    key: 'lab',
    category: 'sandbox',
    featuredInCompact: true,
    to: '/lab',
    route: '/lab',
    tag: 'WASM · WEB WORKER',
    title: '算法与显存实验室',
    desc: 'Muon / GRPO / FlashAttention / KV-Cache 浏览器端零负载实时仿真。',
    icon: FlaskConical,
    iconWrap:
      'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-200/70 dark:border-indigo-500/25',
    hoverBorder: 'hover:border-indigo-300/90 dark:hover:border-indigo-500/50',
    accentText: 'text-indigo-600 dark:text-indigo-400',
  },
  {
    key: 'calculators',
    category: 'sandbox',
    to: '/calculators',
    route: '/calculators',
    tag: 'VRAM · FLOPS · KV',
    title: '系统与显存计算器',
    desc: '参数/激活显存、KV-Cache、训练算力与多卡吞吐带宽一站式估算。',
    icon: Calculator,
    iconWrap:
      'bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-200/70 dark:border-sky-500/25',
    hoverBorder: 'hover:border-sky-300/90 dark:hover:border-sky-500/50',
    accentText: 'text-sky-600 dark:text-sky-400',
  },
  {
    key: 'inspector',
    category: 'sandbox',
    featuredInCompact: true,
    to: '/inspector',
    route: '/inspector',
    tag: 'TOKEN · ATTENTION',
    title: 'LLM 内部机制显微镜',
    desc: 'Token 分词、注意力权重、RoPE 位置编码与采样参数实时可视化。',
    icon: Microscope,
    iconWrap:
      'bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-200/70 dark:border-cyan-500/25',
    hoverBorder: 'hover:border-cyan-300/90 dark:hover:border-cyan-500/50',
    accentText: 'text-cyan-700 dark:text-cyan-400',
  },
  {
    key: 'studio',
    category: 'sandbox',
    to: '/studio',
    route: '/studio',
    tag: 'MERMAID · KATEX',
    title: '架构图与公式工坊',
    desc: '12 套 AI 系统 Mermaid 架构图模板实时导出 SVG/2×PNG 与 KaTeX 推导板。',
    icon: Workflow,
    iconWrap:
      'bg-purple-50 dark:bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-200/70 dark:border-purple-500/25',
    hoverBorder: 'hover:border-purple-300/90 dark:hover:border-purple-500/50',
    accentText: 'text-purple-600 dark:text-purple-400',
  },
  // ② 论文评测与拆解 (4)
  {
    key: 'papers',
    category: 'research',
    featuredInCompact: true,
    to: '/papers',
    route: '/papers',
    tag: 'ARXIV · CODE HUB',
    title: '论文与代码探索器',
    desc: '聚合 arXiv 前沿论文脉冲与开源代码链接，按方向快速筛选并直达精读。',
    icon: FileCode2,
    iconWrap:
      'bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-200/70 dark:border-cyan-500/25',
    hoverBorder: 'hover:border-cyan-300/90 dark:hover:border-cyan-500/50',
    accentText: 'text-cyan-700 dark:text-cyan-400',
  },
  {
    key: 'benchmarks',
    category: 'research',
    to: '/benchmarks',
    route: '/benchmarks',
    tag: 'PARETO · GPU MATCH',
    title: '模型帕累托与显卡匹配',
    desc: 'AIHOT / Artificial Analysis / OpenRouter 实时同步 2026-12 旗舰与小模型帕累托 + 本地 GPU 匹配。',
    icon: Gauge,
    iconWrap:
      'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200/70 dark:border-emerald-500/25',
    hoverBorder: 'hover:border-emerald-300/90 dark:hover:border-emerald-500/50',
    accentText: 'text-emerald-700 dark:text-emerald-400',
  },
  {
    key: 'compare',
    category: 'research',
    to: '/compare',
    route: '/compare',
    tag: 'MATRIX · SIDE-BY-SIDE',
    title: '架构对决矩阵',
    desc: '主流大模型、注意力机制与推理框架多维横向 PK 对比。',
    icon: GitCompareArrows,
    iconWrap:
      'bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-200/70 dark:border-rose-500/25',
    hoverBorder: 'hover:border-rose-300/90 dark:hover:border-rose-500/50',
    accentText: 'text-rose-600 dark:text-rose-400',
  },
  {
    key: 'deconstruct',
    category: 'research',
    to: '/deconstruct',
    route: '/deconstruct',
    tag: 'CRITIC · ANTI-SLOP',
    title: '论文拆解与反 Slop 体检',
    desc: 'SSE 流式审稿诊断、核心公式与证据链结构化拆解体检台。',
    icon: ScanSearch,
    iconWrap:
      'bg-fuchsia-50 dark:bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400 border-fuchsia-200/70 dark:border-fuchsia-500/25',
    hoverBorder: 'hover:border-fuchsia-300/90 dark:hover:border-fuchsia-500/50',
    accentText: 'text-fuchsia-600 dark:text-fuchsia-400',
  },
  // ③ 图谱雷达与专著 (4)
  {
    key: 'constellation',
    category: 'knowledge',
    to: '/constellation',
    route: '/constellation',
    tag: '20 TRACKS · 236 LECTURES',
    title: '神经知识星图',
    desc: '全站知识图谱拓扑与一至四期 20 条 AI 系统教学专栏 236 讲学习星轨打卡。',
    icon: Network,
    iconWrap:
      'bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-200/70 dark:border-sky-500/25',
    hoverBorder: 'hover:border-sky-300/90 dark:hover:border-sky-500/50',
    accentText: 'text-sky-600 dark:text-sky-400',
  },
  {
    key: 'radar',
    category: 'knowledge',
    to: '/radar',
    route: '/radar',
    tag: 'RADAR · TIMELINE',
    title: 'AI 技术雷达与演进史',
    desc: '采纳/试验/评估/暂缓四象限雷达图与大模型关键演进时间线。',
    icon: Radar,
    iconWrap:
      'bg-teal-50 dark:bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-200/70 dark:border-teal-500/25',
    hoverBorder: 'hover:border-teal-300/90 dark:hover:border-teal-500/50',
    accentText: 'text-teal-600 dark:text-teal-400',
  },
  {
    key: 'roadmaps',
    category: 'knowledge',
    to: '/roadmaps',
    route: '/roadmaps',
    tag: 'TREE · .ICS PLAN',
    title: '六大通关路线图',
    desc: '融合 57 篇原创深文与一至四期 236 讲教学专栏的跨语料技能树，支持 .ics 日历课表导出。',
    icon: RouteIcon,
    iconWrap:
      'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-200/70 dark:border-blue-500/25',
    hoverBorder: 'hover:border-blue-300/90 dark:hover:border-blue-500/50',
    accentText: 'text-blue-600 dark:text-blue-400',
  },
  {
    key: 'collections',
    category: 'knowledge',
    to: '/collections',
    route: '/collections',
    tag: 'SERIES · BOOKSHELF',
    title: '技术专著书架',
    desc: '将全站原创长文与系统专栏编排成可沉浸连读的技术专著与主题书架。',
    icon: Library,
    iconWrap:
      'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-200/70 dark:border-amber-500/25',
    hoverBorder: 'hover:border-amber-300/90 dark:hover:border-amber-500/50',
    accentText: 'text-amber-700 dark:text-amber-400',
  },
  // ④ 工作台与助记订阅 (4)
  {
    key: 'workspace',
    category: 'workbench',
    featuredInCompact: true,
    to: '/workspace',
    route: '/workspace',
    tag: 'HUB · BOOKMARKS · NOTES',
    title: '个人科研工作台',
    desc: '统一管理书签收藏、论文批注、阅读历史与学习进度个人看板。',
    icon: FolderKanban,
    iconWrap:
      'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-200/70 dark:border-indigo-500/25',
    hoverBorder: 'hover:border-indigo-300/90 dark:hover:border-indigo-500/50',
    accentText: 'text-indigo-600 dark:text-indigo-400',
  },
  {
    key: 'prompts',
    category: 'workbench',
    to: '/prompts',
    route: '/prompts',
    tag: 'SSE · DIFF · SDK',
    title: 'Prompt A/B 竞技场',
    desc: '双路流式盲测、实时词级 Diff、本地 Fork 派生仓与多语言 SDK 代码生成。',
    icon: Swords,
    iconWrap:
      'bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-200/70 dark:border-amber-500/25',
    hoverBorder: 'hover:border-amber-300/90 dark:hover:border-amber-500/50',
    accentText: 'text-amber-600 dark:text-amber-400',
  },
  {
    key: 'deck',
    category: 'workbench',
    to: '/deck',
    route: '/deck',
    tag: 'SM-2 · ACTIVE RECALL',
    title: '间隔重复闪卡',
    desc: '基于 SM-2 记忆曲线的 AI 核心概念主动回忆与本地复习卡组。',
    icon: Layers,
    iconWrap:
      'bg-violet-50 dark:bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-200/70 dark:border-violet-500/25',
    hoverBorder: 'hover:border-violet-300/90 dark:hover:border-violet-500/50',
    accentText: 'text-violet-600 dark:text-violet-400',
  },
  {
    key: 'digest',
    category: 'workbench',
    to: '/digest',
    route: '/digest',
    tag: 'FEED · SIGNAL FILTER',
    title: '定制 RSS 订阅',
    desc: '按主题、评分阈值与更新频率定制高信噪比专属 RSS / JSON 订阅源。',
    icon: Rss,
    iconWrap:
      'bg-orange-50 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-200/70 dark:border-orange-500/25',
    hoverBorder: 'hover:border-orange-300/90 dark:hover:border-orange-500/50',
    accentText: 'text-orange-600 dark:text-orange-400',
  },
];

// 其余 4 大研究生态入口 + 离线仓（置于 4×4 方阵底栏胶囊条，绝不破坏满行方阵）
const ECOSYSTEM_COMPANION_LINKS = [
  { to: '/briefings', label: 'AI 工程精读周刊', icon: BookMarked },
  { to: '/observatory', label: '透明观测台', icon: Activity },
  { to: '/glossary', label: '核心概念词典', icon: BookA },
  { to: '/about', label: '关于与系统架构', icon: Info },
] as const;

const SECTION_TOGGLE_BTN_CLASS =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap shrink-0';

const SectionToggleContent: React.FC<{ collapsed: boolean }> = ({ collapsed }) =>
  collapsed ? (
    <>
      <span>展开</span>
      <ChevronDown className="w-3.5 h-3.5" />
    </>
  ) : (
    <>
      <span>收起</span>
      <ChevronUp className="w-3.5 h-3.5" />
    </>
  );

const Home: React.FC = () => {
  const {
    articles,
    hotspots: latestHotspots,
    tags,
    settings,
    counts,
    loading,
  } = useSiteBootstrap();

  // 简洁首页 SEO 标题
  useEffect(() => {
    const prev = document.title;
    document.title = settings?.site_title
      ? `${settings.site_title} · DevLog AI 工程与论文精读`
      : 'DevLog · 千禧的个人博客 · AI 工程与论文精读';
    return () => {
      document.title = prev;
    };
  }, [settings?.site_title]);

  const [ecosystemFilter, setEcosystemFilter] = useState<EcosystemCategory>('all');
  const [sectionsState, setSectionsState] = useState<HomeSectionsState>(readHomeSectionsState);

  useEffect(() => {
    writeHomeSectionsState(sectionsState);
  }, [sectionsState]);

  const toggleSection = useCallback((key: HomeSectionKey) => {
    setSectionsState((prev) => ({
      ...prev,
      collapsed: {
        ...prev.collapsed,
        [key]: !prev.collapsed[key],
      },
    }));
  }, []);

  const toggleEcosystemCompact = useCallback(() => {
    setSectionsState((prev) => ({
      ...prev,
      collapsed: {
        ...prev.collapsed,
        ecosystem: false,
      },
      ecosystemCompact: !prev.ecosystemCompact,
    }));
  }, []);

  const handleSectionOrderChange = useCallback((nextOrder: HomeSectionKey[]) => {
    setSectionsState((prev) => ({
      ...prev,
      sectionOrder: nextOrder,
    }));
  }, []);

  const handleResetSectionOrder = useCallback(() => {
    setSectionsState((prev) => ({
      ...prev,
      sectionOrder: [...DEFAULT_HOME_SECTION_ORDER],
    }));
  }, []);

  const handleEcosystemOrderChange = useCallback((nextOrder: string[]) => {
    setSectionsState((prev) => ({
      ...prev,
      ecosystemOrder: nextOrder,
    }));
  }, []);

  const handleResetEcosystemOrder = useCallback(() => {
    setSectionsState((prev) => ({
      ...prev,
      ecosystemOrder: [],
    }));
  }, []);

  const allSectionsCollapsed = (Object.values(sectionsState.collapsed) as boolean[]).every(Boolean);
  const collapsedCount = (Object.values(sectionsState.collapsed) as boolean[]).filter(Boolean).length;
  const hasCustomSectionOrder = useMemo(
    () => isCustomHomeSectionOrder(sectionsState.sectionOrder),
    [sectionsState.sectionOrder],
  );

  const toggleAllSections = useCallback(() => {
    setSectionsState((prev) => {
      const allCollapsed = (Object.values(prev.collapsed) as boolean[]).every(Boolean);
      const nextCollapsed = !allCollapsed;
      return {
        ...prev,
        collapsed: {
          ecosystem: nextCollapsed,
          aihot: nextCollapsed,
          articles: nextCollapsed,
          hotspots: nextCollapsed,
          bottom: nextCollapsed,
        },
      };
    });
  }, []);

  // 右侧首屏双焦点：旗舰原创精选 + 最新高分前沿精读
  const featuredArticle = articles[0] || null;
  const featuredHotspot = useMemo(() => {
    if (latestHotspots.length === 0) return null;
    return [...latestHotspots].sort((a, b) => {
      const scoreA = Number(a.review_score ?? a.heat_score ?? 0);
      const scoreB = Number(b.review_score ?? b.heat_score ?? 0);
      return scoreB - scoreA;
    })[0];
  }, [latestHotspots]);

  const metricArticles = counts?.articles && counts.articles > 0 ? counts.articles : articles.length;
  const metricHotspots =
    counts?.hotspots && counts.hotspots > 0 ? counts.hotspots : latestHotspots.length;
  const metricCurriculum = counts?.curriculum_lessons ?? null;
  const metricPrompts = counts?.prompts ?? null;
  const curriculumDisplayValue =
    metricCurriculum !== null && metricCurriculum > 0 ? metricCurriculum : 236;

  const openCommandPalette = () => {
    window.dispatchEvent(new CustomEvent('cmd-palette-open'));
  };

  const homeSections: HomeSectionDefinition[] = [
    {
      key: 'ecosystem',
      ariaLabel: 'DevLog 2026 十六大极客能力生态',
      title: 'DevLog 2026 十六大极客能力生态',
      collapsed: sectionsState.collapsed.ecosystem,
      sectionClassName: 'space-y-3.5 min-w-0',
      bodyClassName: 'min-w-0',
      renderHeader: (dragHandle) => (
        <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {dragHandle}
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900 shrink-0">
              <Zap className="w-3.5 h-3.5" />
            </span>
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
              DevLog 2026 十六大极客能力生态
            </h2>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
              {sectionsState.collapsed.ecosystem
                ? '16 板块 · 已收起'
                : ecosystemFilter === 'all' && sectionsState.ecosystemCompact
                  ? '精选 1 行 · 4/16'
                  : '4×4 满格方阵'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!sectionsState.collapsed.ecosystem && ecosystemFilter === 'all' && (
              <button
                type="button"
                data-testid="toggle-ecosystem-compact"
                onClick={toggleEcosystemCompact}
                className={SECTION_TOGGLE_BTN_CLASS}
              >
                {sectionsState.ecosystemCompact ? (
                  <>
                    <LayoutGrid className="w-3.5 h-3.5 text-primary-500" />
                    <span>展开 4×4</span>
                  </>
                ) : (
                  <>
                    <Rows3 className="w-3.5 h-3.5 text-primary-500" />
                    <span>精简 1 行</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              data-testid="toggle-section-ecosystem"
              aria-expanded={!sectionsState.collapsed.ecosystem}
              onClick={() => toggleSection('ecosystem')}
              className={SECTION_TOGGLE_BTN_CLASS}
            >
              <SectionToggleContent collapsed={sectionsState.collapsed.ecosystem} />
            </button>
          </div>
        </div>
      ),
      renderBody: () => (
        <HomeSortableEcosystemGrid
          cards={ENGINEERING_SUITE_CARDS}
          companionLinks={ECOSYSTEM_COMPANION_LINKS}
          ecosystemFilter={ecosystemFilter}
          onFilterChange={setEcosystemFilter}
          ecosystemCompact={sectionsState.ecosystemCompact}
          ecosystemOrder={sectionsState.ecosystemOrder}
          onOrderChange={handleEcosystemOrderChange}
          onResetOrder={handleResetEcosystemOrder}
        />
      ),
    },
    {
      key: 'aihot',
      ariaLabel: 'AI 情报速览与额度重置监控',
      title: 'AI 情报速览与额度重置',
      collapsed: sectionsState.collapsed.aihot,
      sectionClassName: 'space-y-4 min-w-0',
      bodyClassName: 'space-y-4 min-w-0',
      renderHeader: (dragHandle) => (
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {dragHandle}
            <Radio className="w-4 h-4 text-primary-500 shrink-0" />
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
              AI 情报速览与额度重置
            </h2>
            {sectionsState.collapsed.aihot && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                已收起
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="toggle-section-aihot"
            aria-expanded={!sectionsState.collapsed.aihot}
            onClick={() => toggleSection('aihot')}
            className={SECTION_TOGGLE_BTN_CLASS}
          >
            <SectionToggleContent collapsed={sectionsState.collapsed.aihot} />
          </button>
        </div>
      ),
      renderBody: () => <HomeAihotSectionBody />,
    },
    {
      key: 'articles',
      ariaLabel: '最新发布原创长文',
      title: '最新发布',
      collapsed: sectionsState.collapsed.articles,
      sectionClassName: 'min-w-0',
      bodyClassName: 'pt-5 sm:pt-6 min-w-0',
      renderHeader: (dragHandle) => (
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            {dragHandle}
            <Icons.FileText className="w-4 h-4 text-primary-500 shrink-0" />
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white truncate">
              最新发布
            </h2>
            {sectionsState.collapsed.articles && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                共 {articles.length} 篇 · 已收起
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/articles"
              className="hidden sm:inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
            >
              浏览全部文章
              <Icons.ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <button
              type="button"
              data-testid="toggle-section-articles"
              aria-expanded={!sectionsState.collapsed.articles}
              onClick={() => toggleSection('articles')}
              className={SECTION_TOGGLE_BTN_CLASS}
            >
              <SectionToggleContent collapsed={sectionsState.collapsed.articles} />
            </button>
          </div>
        </div>
      ),
      renderBody: () => <HomeArticlesSectionBody articles={articles} loading={loading} />,
    },
    {
      key: 'hotspots',
      ariaLabel: '最新热点论文精读',
      title: '最新热点',
      collapsed: sectionsState.collapsed.hotspots,
      sectionClassName: 'min-w-0',
      bodyClassName: 'pt-5 sm:pt-6 min-w-0',
      renderHeader: (dragHandle) => (
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            {dragHandle}
            <Icons.TrendingUp className="w-4 h-4 text-primary-500 shrink-0" />
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white truncate">
              最新热点
            </h2>
            {sectionsState.collapsed.hotspots && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                共 {latestHotspots.length} 篇 · 已收起
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/hotspots"
              className="hidden sm:inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
            >
              查看热点频道
              <Icons.ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <button
              type="button"
              data-testid="toggle-section-hotspots"
              aria-expanded={!sectionsState.collapsed.hotspots}
              onClick={() => toggleSection('hotspots')}
              className={SECTION_TOGGLE_BTN_CLASS}
            >
              <SectionToggleContent collapsed={sectionsState.collapsed.hotspots} />
            </button>
          </div>
        </div>
      ),
      renderBody: () => <HomeHotspotsSectionBody hotspots={latestHotspots} loading={loading} />,
    },
    {
      key: 'bottom',
      ariaLabel: '周刊订阅与频道入口',
      title: '周刊订阅与频道入口',
      collapsed: sectionsState.collapsed.bottom,
      sectionClassName: 'space-y-4 min-w-0',
      bodyClassName: 'min-w-0',
      renderHeader: (dragHandle) => (
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {dragHandle}
            <Icons.Mail className="w-4 h-4 text-primary-500 shrink-0" />
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
              周刊订阅与频道入口
            </h2>
            {sectionsState.collapsed.bottom && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                已收起
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="toggle-section-bottom"
            aria-expanded={!sectionsState.collapsed.bottom}
            onClick={() => toggleSection('bottom')}
            className={SECTION_TOGGLE_BTN_CLASS}
          >
            <SectionToggleContent collapsed={sectionsState.collapsed.bottom} />
          </button>
        </div>
      ),
      renderBody: () => (
        <HomeNewsletterHub
          tags={tags}
          featuredArticle={featuredArticle}
          featuredHotspot={featuredHotspot}
        />
      ),
    },
  ];

  return (
    <div className="w-full max-w-6xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-8 md:py-10 space-y-7 sm:space-y-10 route-stagger overflow-x-clip">
      {/* ===== 2026 赛博社论（Cyber-Editorial）不对称 Bento 首屏刊头 ===== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-w-0">
        {/* 左侧刊头：品牌定位 + 紧凑操作 + 真实动态资产指标 */}
        <div className="lg:col-span-7 relative rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] editorial-grid-bg overflow-hidden flex flex-col justify-between min-w-0 max-w-full">
          <EditorialAuroraBackdrop intensity="subtle" showGrid={false} />
          <div className="relative z-10 p-4 sm:p-6 md:p-7 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl overflow-hidden bg-slate-900 dark:bg-slate-800 ring-1 ring-slate-200/90 dark:ring-slate-700 shrink-0 flex items-center justify-center">
                  {settings?.admin_avatar ? (
                    <img
                      src={getFileUrl(settings.admin_avatar)}
                      alt="千禧头像"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-sm font-bold text-white select-none">千</span>
                  )}
                </div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.08em] sm:tracking-[0.12em] text-slate-500 dark:text-slate-400 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary-500 shrink-0" />
                  <ShinyText speedSeconds={6} className="truncate">
                    DEVLOG · AI ENGINEERING &amp; RESEARCH
                  </ShinyText>
                </div>
              </div>

              <a
                href="/feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                title="订阅 RSS Feed"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors shrink-0"
              >
                <Rss className="w-3 h-3 text-primary-500" />
                <span>RSS</span>
              </a>
            </div>

            <div className="space-y-2 min-w-0">
              <h1 className="text-[22px] sm:text-3xl xl:text-[2.15rem] font-bold tracking-tight text-slate-900 dark:text-white leading-[1.24] break-words">
                <SplitText as="span" text="你好，我是" staggerMs={18} />
                <SplitText
                  as="span"
                  text="千禧"
                  delayMs={90}
                  staggerMs={22}
                  className="text-primary-600 dark:text-primary-400"
                />
                <span className="text-slate-300 dark:text-slate-700 font-normal"> / </span>
                <SplitText
                  as="span"
                  text="AI 工程与论文精读"
                  delayMs={150}
                  staggerMs={18}
                  className="text-slate-700 dark:text-slate-200 font-semibold text-lg sm:text-2xl xl:text-[1.75rem]"
                />
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl break-words">
                {settings?.site_description ||
                  '持续拆解大模型核心架构、arXiv 前沿论文、系统工程实战与可复用 AI 工作流。'}
              </p>
            </div>

            {/* 紧凑操作栏（390px 友好折行，零右缘裁切） */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5 min-w-0 max-w-full">
              <Link to="/articles" className="no-underline hover:no-underline">
                <Button size="sm" className="sm:h-9 sm:px-3.5 sm:text-xs">
                  <Icons.BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>原创长文</span>
                </Button>
              </Link>
              <Link to="/hotspots" className="no-underline hover:no-underline">
                <Button size="sm" variant="outline" className="sm:h-9 sm:px-3.5 sm:text-xs">
                  <Icons.TrendingUp className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <span>前沿精读</span>
                </Button>
              </Link>
              <Link to="/aihot" className="no-underline hover:no-underline">
                <Button size="sm" variant="outline" className="sm:h-9 sm:px-3.5 sm:text-xs">
                  <Radio className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>AI 情报</span>
                </Button>
              </Link>
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="打开命令面板 (Cmd+K)"
                className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors"
              >
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-mono text-[11px]">⌘K</span>
              </button>
              {settings?.contact?.github && (
                <a
                  href={settings.contact.github}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="GitHub"
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 transition-colors no-underline hover:no-underline shrink-0"
                >
                  <Icons.Github className="w-4 h-4" />
                </a>
              )}
            </div>
          </div>

          {/* 真实动态资产指标条（直读全站真实体量 + RollingNumber 滚动数字） */}
          <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 border-t border-slate-200/80 dark:border-slate-800/90 bg-slate-50/90 dark:bg-slate-900/80 min-w-0">
            <Link
              to="/articles"
              className="min-w-0 px-3.5 sm:px-4 py-3 border-r border-b sm:border-b-0 border-slate-200/70 dark:border-slate-800/80 hover:bg-white dark:hover:bg-slate-900 transition-colors no-underline hover:no-underline group"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                原创深度长文
              </div>
              <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums font-mono shrink-0">
                  {loading && !counts ? (
                    '—'
                  ) : (
                    <RollingNumber
                      value={metricArticles}
                      locales="zh-CN"
                      format={getKpiNumberFormat(metricArticles)}
                    />
                  )}
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                  篇 &rarr;
                </span>
              </div>
            </Link>

            <Link
              to="/hotspots"
              className="min-w-0 px-3.5 sm:px-4 py-3 sm:border-r border-b sm:border-b-0 border-slate-200/70 dark:border-slate-800/80 hover:bg-white dark:hover:bg-slate-900 transition-colors no-underline hover:no-underline group"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                前沿论文精读
              </div>
              <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums font-mono shrink-0">
                  {loading && !counts ? (
                    '—'
                  ) : (
                    <RollingNumber
                      value={metricHotspots}
                      locales="zh-CN"
                      format={getKpiNumberFormat(metricHotspots)}
                    />
                  )}
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                  篇 &rarr;
                </span>
              </div>
            </Link>

            <Link
              to="/constellation?view=curriculum"
              className="min-w-0 px-3.5 sm:px-4 py-3 border-r border-slate-200/70 dark:border-slate-800/80 hover:bg-white dark:hover:bg-slate-900 transition-colors no-underline hover:no-underline group"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                系统教学专栏
              </div>
              <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums font-mono shrink-0">
                  <RollingNumber
                    value={curriculumDisplayValue}
                    locales="zh-CN"
                    format={getKpiNumberFormat(curriculumDisplayValue)}
                  />
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                  讲 &rarr;
                </span>
              </div>
            </Link>

            <Link
              to="/prompts"
              className="min-w-0 px-3.5 sm:px-4 py-3 hover:bg-white dark:hover:bg-slate-900 transition-colors no-underline hover:no-underline group"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                精选提示词
              </div>
              <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums font-mono shrink-0">
                  {metricPrompts !== null && metricPrompts > 0 ? (
                    <RollingNumber
                      value={metricPrompts}
                      locales="zh-CN"
                      format={getKpiNumberFormat(metricPrompts)}
                    />
                  ) : (
                    '—'
                  )}
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                  条 &rarr;
                </span>
              </div>
            </Link>
          </div>
        </div>

        {/* 右侧首屏双焦点卡：液态玻璃光学层 + 旋转边框光束 + 指针聚光 */}
        <div className="lg:col-span-5 flex flex-col gap-3.5 min-w-0 max-w-full">
          {/* 焦点卡 1：旗舰原创精选 */}
          {loading ? (
            <div className="flex-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-2.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-3.5 w-5/6" />
              <Skeleton className="h-3.5 w-2/3" />
            </div>
          ) : featuredArticle ? (
            <LiquidGlassSurface
              cornerRadius={16}
              displacementScale={28}
              elasticity={0.04}
              className="flex-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 hover:border-primary-300/90 dark:hover:border-primary-500/45 card-lift transition-colors min-w-0 max-w-full"
              innerClassName="relative z-10 w-full h-full flex flex-col"
            >
              <BorderBeam duration={10} borderWidth={1.5} className="z-20" />
              <SpotlightCard className="flex-1 flex flex-col rounded-[inherit] min-w-0">
                <Link
                  to={`/articles/${featuredArticle.id}`}
                  onMouseEnter={() => prefetchArticleDetail(featuredArticle.id)}
                  onFocus={() => prefetchArticleDetail(featuredArticle.id)}
                  className="relative z-10 flex-1 group p-4 sm:p-5 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full"
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono font-semibold bg-slate-900 text-white dark:bg-white dark:text-slate-900 shrink-0">
                        <Sparkles className="w-3 h-3 text-sky-400 dark:text-sky-600" />
                        旗舰原创精选
                      </span>
                      <span className="text-slate-400 dark:text-slate-500 tabular-nums truncate">
                        {featuredArticle.category || '技术专栏'} · {featuredArticle.read_time_minutes || 6} min
                      </span>
                    </div>

                    <h2 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                      {featuredArticle.title}
                    </h2>

                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 break-words">
                      {featuredArticle.summary || '点击阅读深度工程与模型原理拆解全文。'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    <span className="truncate">
                      {featuredArticle.published_at
                        ? new Date(featuredArticle.published_at).toLocaleDateString('zh-CN')
                        : '最新精选'}
                      {' · '}
                      {formatCompactNumber(featuredArticle.view_count || 0)} 阅读
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-primary-600 dark:text-primary-400 shrink-0">
                      立即精读
                      <Icons.ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </Link>
              </SpotlightCard>
            </LiquidGlassSurface>
          ) : null}

          {/* 焦点卡 2：最新高分前沿精读 */}
          {loading ? (
            <div className="flex-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-2.5">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-3.5 w-5/6" />
              <Skeleton className="h-3.5 w-2/3" />
            </div>
          ) : featuredHotspot ? (
            <LiquidGlassSurface
              cornerRadius={16}
              displacementScale={28}
              elasticity={0.04}
              className="flex-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 hover:border-primary-300/90 dark:hover:border-primary-500/45 card-lift transition-colors min-w-0 max-w-full"
              innerClassName="relative z-10 w-full h-full flex flex-col"
            >
              <BorderBeam
                duration={12}
                borderWidth={1.5}
                colorFrom="rgba(56, 189, 248, 0.85)"
                colorTo="rgba(16, 185, 129, 0.72)"
                className="z-20"
              />
              <SpotlightCard className="flex-1 flex flex-col rounded-[inherit] min-w-0">
                <Link
                  to={`/hotspots/${featuredHotspot.id}`}
                  onMouseEnter={() => prefetchHotspotDetail(featuredHotspot.id)}
                  onFocus={() => prefetchHotspotDetail(featuredHotspot.id)}
                  className="relative z-10 flex-1 group p-4 sm:p-5 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full"
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono font-semibold bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/25 shrink-0">
                        <Flame className="w-3 h-3" />
                        高分前沿精读
                      </span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {featuredHotspot.primary_category && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium truncate max-w-[110px]">
                            {featuredHotspot.primary_category}
                          </span>
                        )}
                        {(featuredHotspot.review_score || featuredHotspot.heat_score) ? (
                          <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                            {Math.round(Number(featuredHotspot.review_score || featuredHotspot.heat_score))}分
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <h2 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                      {featuredHotspot.title}
                    </h2>

                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 break-words">
                      {featuredHotspot.summary || '基于一手论文与工程信源的机制拆解与落地边界分析。'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    <span className="truncate">
                      {featuredHotspot.published_at
                        ? new Date(featuredHotspot.published_at).toLocaleDateString('zh-CN')
                        : featuredHotspot.topic_date}
                      {' · '}来源 {featuredHotspot.source_count || 0}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-primary-600 dark:text-primary-400 shrink-0">
                      进入拆解
                      <Icons.ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </Link>
              </SpotlightCard>
            </LiquidGlassSurface>
          ) : null}
        </div>
      </section>

      {/* ===== 首页模块全局收起/展开与排序控制条 ===== */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
            <LayoutGrid className="w-3.5 h-3.5 text-primary-500" />
            首页视图
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="truncate">
            {collapsedCount === 0
              ? '5 大模块支持自由拖拽换序与折叠记忆'
              : `已收起 ${collapsedCount}/5 个模块（状态与顺序已自动记忆）`}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasCustomSectionOrder && (
            <button
              type="button"
              data-testid="reset-sections-order"
              onClick={handleResetSectionOrder}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-950/60 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-primary-500" />
              <span>恢复默认顺序</span>
            </button>
          )}
          <button
            type="button"
            data-testid="toggle-all-sections-btn"
            onClick={toggleAllSections}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            {allSectionsCollapsed ? (
              <>
                <ChevronsUpDown className="w-3.5 h-3.5 text-primary-500" />
                <span>展开全部模块</span>
              </>
            ) : (
              <>
                <ChevronsDownUp className="w-3.5 h-3.5 text-primary-500" />
                <span>收起全部模块</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ===== 5 大首页主体模块（拖拽自由换序 + SpringCollapse 弹簧收起/展开） ===== */}
      <HomeSortableSections
        sections={homeSections}
        sectionOrder={sectionsState.sectionOrder}
        onOrderChange={handleSectionOrderChange}
      />
    </div>
  );
};

export default Home;
