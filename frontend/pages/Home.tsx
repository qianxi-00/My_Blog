import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BookA,
  BookMarked,
  Calculator,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FileCode2,
  Flame,
  FlaskConical,
  FolderKanban,
  Gauge,
  GitCompareArrows,
  Hash,
  Info,
  Layers,
  LayoutGrid,
  Library,
  Microscope,
  Network,
  Radar,
  Radio,
  RefreshCw,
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
import { Button, EmptyState } from '../components/Shared';
import { CardSkeleton, Skeleton } from '../components/Skeleton';
import { HomeQuotaResetsSection } from '../components/QuotaResetCards';
import { prefetchArticleDetail } from '../api/articles';
import { prefetchHotspotDetail } from '../api/hotspots';
import { useSiteBootstrap } from '../contexts/SiteBootstrapContext';
import { getFileUrl } from '../api/config';
import { subscribe } from '../api/subscribe';
import { errorText } from '../utils/errors';
import { formatCompactNumber } from '../utils/helpers';

const AIHOT_QUICK_TABS = [
  { label: '精选动态', to: '/aihot/feed', icon: Radio },
  { label: '48h 热点榜', to: '/aihot/hot', icon: Flame },
  { label: '主题追踪', to: '/aihot/topics', icon: Hash },
  { label: '模型榜', to: '/aihot/leaderboard', icon: BarChart3 },
  { label: '额度重置', to: '/aihot/resets', icon: RefreshCw },
] as const;

type EcosystemCategory = 'all' | 'sandbox' | 'research' | 'knowledge' | 'workbench';

const ECOSYSTEM_FILTER_TABS: ReadonlyArray<{ key: EcosystemCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'sandbox', label: '交互沙盒与计算' },
  { key: 'research', label: '论文评测与拆解' },
  { key: 'knowledge', label: '图谱雷达与专著' },
  { key: 'workbench', label: '工作台与助记订阅' },
];

type HomeSectionKey = 'ecosystem' | 'aihot' | 'articles' | 'hotspots' | 'bottom';

const HOME_SECTIONS_STORAGE_KEY = 'devlog:home-sections:v1';

interface HomeSectionsState {
  collapsed: Record<HomeSectionKey, boolean>;
  ecosystemCompact: boolean;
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
};

function readHomeSectionsState(): HomeSectionsState {
  if (typeof window === 'undefined') return DEFAULT_HOME_SECTIONS_STATE;
  try {
    const raw = window.localStorage.getItem(HOME_SECTIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_HOME_SECTIONS_STATE;
    const parsed = JSON.parse(raw);
    const c = parsed?.collapsed || {};
    return {
      collapsed: {
        ecosystem: Boolean(c.ecosystem),
        aihot: Boolean(c.aihot),
        articles: Boolean(c.articles),
        hotspots: Boolean(c.hotspots),
        bottom: Boolean(c.bottom),
      },
      ecosystemCompact: Boolean(parsed?.ecosystemCompact),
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

interface EngineeringSuiteCard {
  key: string;
  category: Exclude<EcosystemCategory, 'all'>;
  featuredInCompact?: boolean;
  to: string;
  route: string;
  tag: string;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  iconWrap: string;
  hoverBorder: string;
  accentText: string;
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

  // 订阅状态
  const [subscribeEmail, setSubscribeEmail] = useState('');
  const [subscribing, setSubscribing] = useState(false);
  const [subscribeStatus, setSubscribeStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [subscribeMessage, setSubscribeMessage] = useState('');
  const [ecosystemFilter, setEcosystemFilter] = useState<EcosystemCategory>('all');
  const [sectionsState, setSectionsState] = useState<HomeSectionsState>(readHomeSectionsState);

  useEffect(() => {
    writeHomeSectionsState(sectionsState);
  }, [sectionsState]);

  const toggleSection = (key: HomeSectionKey) => {
    setSectionsState((prev) => ({
      ...prev,
      collapsed: {
        ...prev.collapsed,
        [key]: !prev.collapsed[key],
      },
    }));
  };

  const toggleEcosystemCompact = () => {
    setSectionsState((prev) => ({
      ...prev,
      collapsed: {
        ...prev.collapsed,
        ecosystem: false,
      },
      ecosystemCompact: !prev.ecosystemCompact,
    }));
  };

  const allSectionsCollapsed = (Object.values(sectionsState.collapsed) as boolean[]).every(Boolean);
  const collapsedCount = (Object.values(sectionsState.collapsed) as boolean[]).filter(Boolean).length;

  const toggleAllSections = () => {
    const nextCollapsed = !allSectionsCollapsed;
    setSectionsState((prev) => ({
      ...prev,
      collapsed: {
        ecosystem: nextCollapsed,
        aihot: nextCollapsed,
        articles: nextCollapsed,
        hotspots: nextCollapsed,
        bottom: nextCollapsed,
      },
    }));
  };

  const filteredEcosystemCards = useMemo(() => {
    if (ecosystemFilter !== 'all') {
      return ENGINEERING_SUITE_CARDS.filter((card) => card.category === ecosystemFilter);
    }
    if (sectionsState.ecosystemCompact) {
      return ENGINEERING_SUITE_CARDS.filter((card) => card.featuredInCompact);
    }
    return ENGINEERING_SUITE_CARDS;
  }, [ecosystemFilter, sectionsState.ecosystemCompact]);

  const ecosystemCounts = useMemo<Record<EcosystemCategory, number>>(
    () => ({
      all: ENGINEERING_SUITE_CARDS.length,
      sandbox: ENGINEERING_SUITE_CARDS.filter((c) => c.category === 'sandbox').length,
      research: ENGINEERING_SUITE_CARDS.filter((c) => c.category === 'research').length,
      knowledge: ENGINEERING_SUITE_CARDS.filter((c) => c.category === 'knowledge').length,
      workbench: ENGINEERING_SUITE_CARDS.filter((c) => c.category === 'workbench').length,
    }),
    [],
  );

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

  const openCommandPalette = () => {
    window.dispatchEvent(new CustomEvent('cmd-palette-open'));
  };

  const handleSubscribe = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!subscribeEmail.trim()) return;
    setSubscribing(true);
    setSubscribeStatus('idle');
    try {
      const result = await subscribe(subscribeEmail);
      if (result.success) {
        setSubscribeStatus('success');
        setSubscribeMessage(result.message);
        setSubscribeEmail('');
      } else {
        setSubscribeStatus('error');
        setSubscribeMessage(result.message);
      }
    } catch (error: any) {
      setSubscribeStatus('error');
      setSubscribeMessage(errorText(error, '订阅失败'));
    } finally {
      setSubscribing(false);
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-8 md:py-10 space-y-7 sm:space-y-10 route-stagger overflow-x-clip">
      {/* ===== 2026 赛博社论（Cyber-Editorial）不对称 Bento 首屏刊头 ===== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-w-0">
        {/* 左侧刊头：品牌定位 + 紧凑操作 + 真实动态资产指标 */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] editorial-grid-bg overflow-hidden flex flex-col justify-between min-w-0 max-w-full">
          <div className="p-4 sm:p-6 md:p-7 space-y-4 min-w-0">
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
                  <span className="truncate">DEVLOG · AI ENGINEERING &amp; RESEARCH</span>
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
                你好，我是
                <span className="text-primary-600 dark:text-primary-400">千禧</span>
                <span className="text-slate-300 dark:text-slate-700 font-normal"> / </span>
                <span className="text-slate-700 dark:text-slate-200 font-semibold text-lg sm:text-2xl xl:text-[1.75rem]">
                  AI 工程与论文精读
                </span>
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

          {/* 真实动态资产指标条（直读全站真实体量，彻底告别 5/8/6/8 低估写死） */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-slate-200/80 dark:border-slate-800/90 bg-slate-50/90 dark:bg-slate-900/80 min-w-0">
            <Link
              to="/articles"
              className="min-w-0 px-3.5 sm:px-4 py-3 border-r border-b sm:border-b-0 border-slate-200/70 dark:border-slate-800/80 hover:bg-white dark:hover:bg-slate-900 transition-colors no-underline hover:no-underline group"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                原创深度长文
              </div>
              <div className="mt-0.5 flex items-baseline gap-1 min-w-0">
                <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums font-mono shrink-0">
                  {loading && !counts ? '—' : formatCompactNumber(metricArticles)}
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
                  {loading && !counts ? '—' : formatCompactNumber(metricHotspots)}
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
                  {metricCurriculum !== null && metricCurriculum > 0
                    ? formatCompactNumber(metricCurriculum)
                    : '236'}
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
                  {metricPrompts !== null && metricPrompts > 0
                    ? formatCompactNumber(metricPrompts)
                    : '—'}
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                  条 &rarr;
                </span>
              </div>
            </Link>
          </div>
        </div>

        {/* 右侧首屏双焦点卡：1 秒零滚屏直达硬核内容 */}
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
            <Link
              to={`/articles/${featuredArticle.id}`}
              onMouseEnter={() => prefetchArticleDetail(featuredArticle.id)}
              onFocus={() => prefetchArticleDetail(featuredArticle.id)}
              className="flex-1 group card-lift rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/45 p-4 sm:p-5 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full"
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
            <Link
              to={`/hotspots/${featuredHotspot.id}`}
              onMouseEnter={() => prefetchHotspotDetail(featuredHotspot.id)}
              onFocus={() => prefetchHotspotDetail(featuredHotspot.id)}
              className="flex-1 group card-lift rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/45 p-4 sm:p-5 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full"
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
          ) : null}
        </div>
      </section>

      {/* ===== 首页模块全局收起/展开控制条 ===== */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
            <LayoutGrid className="w-3.5 h-3.5 text-primary-500" />
            首页视图
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="truncate">
            {collapsedCount === 0
              ? '5 大模块全部展开，可按需折叠保持清爽'
              : `已收起 ${collapsedCount}/5 个模块（状态已自动记忆）`}
          </span>
        </div>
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

      {/* ===== DevLog 2026 十六大极客能力生态（4×4 满格方阵 + 4×4 分类 + 可折叠） ===== */}
      <section aria-label="DevLog 2026 十六大极客能力生态" className="space-y-3.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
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
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
            >
              {sectionsState.collapsed.ecosystem ? (
                <>
                  <span>展开</span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  <span>收起</span>
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {!sectionsState.collapsed.ecosystem && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
              <div
                role="tablist"
                aria-label="筛选极客能力生态模块"
                className="flex flex-wrap items-center gap-1.5 min-w-0"
              >
                {ECOSYSTEM_FILTER_TABS.map((tab) => {
                  const active = ecosystemFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setEcosystemFilter(tab.key)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900 shadow-sm'
                          : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded-md ${
                          active
                            ? 'bg-white/15 dark:bg-slate-900/15 text-current'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {ecosystemCounts[tab.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                按 ? 唤出 24 组极客快捷键 HUD
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 min-w-0">
              {filteredEcosystemCards.map((card) => {
                const CardIcon = card.icon;
                const cardClassName = `group card-lift rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 ${card.hoverBorder} p-4 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full overflow-hidden transition-colors text-left w-full`;

                return (
                  <Link key={card.key} to={card.to} className={cardClassName}>
                    <div className="space-y-2.5 min-w-0">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${card.iconWrap}`}
                        >
                          <CardIcon className="w-4 h-4" />
                        </span>
                        <span className="text-[10px] font-mono tracking-wider text-slate-400 dark:text-slate-500 uppercase truncate">
                          {card.tag}
                        </span>
                      </div>
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                          {card.title}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2 break-words">
                          {card.desc}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px] font-mono">
                      <span className="text-slate-400 dark:text-slate-500 truncate">{card.route}</span>
                      <span className={`inline-flex items-center gap-1 font-semibold shrink-0 ${card.accentText}`}>
                        进入
                        <Icons.ArrowRight className="w-3 h-3 transition-transform duration-150 group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>

            {/* 其余 4 大生态入口与离线飞行阅读仓胶囊条（保持上方 4×4 方阵严格零缺角） */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mr-1 shrink-0">
                  扩展工具:
                </span>
                {ECOSYSTEM_COMPANION_LINKS.map((item) => {
                  const ItemIcon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
                    >
                      <ItemIcon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('devlog:open-offline-vault'))}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-200/80 dark:border-cyan-500/30 bg-cyan-50/70 dark:bg-cyan-500/10 hover:border-cyan-400 dark:hover:border-cyan-400/50 text-xs font-medium text-cyan-700 dark:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>离线飞行阅读仓</span>
              </button>
            </div>
          </>
        )}
      </section>

      {/* AI 情报速览 + 额度重置监控 */}
      <section aria-label="AI 情报速览与额度重置监控" className="space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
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
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap shrink-0"
          >
            {sectionsState.collapsed.aihot ? (
              <>
                <span>展开</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span>收起</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        {!sectionsState.collapsed.aihot && (
          <>
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-3 sm:px-5 sm:py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0 max-w-full overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 shrink-0 w-fit">
                  <Radio className="w-3.5 h-3.5" />
                  AI 情报速览
                </span>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words sm:truncate min-w-0">
                  多源实时动态流、48h 事件榜、模型参数定价对比与额度重置监控一站直达
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 min-w-0 lg:shrink-0">
                {AIHOT_QUICK_TABS.map((item) => {
                  const TabIcon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
                    >
                      <TabIcon className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
                <Link
                  to="/aihot"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-500/10 transition-colors no-underline hover:no-underline"
                >
                  <span>进入情报中心</span>
                  <Icons.ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </Link>
              </div>
            </div>

            <HomeQuotaResetsSection />
          </>
        )}
      </section>

      {/* Latest Articles */}
      <section aria-label="最新发布原创长文" className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-5 sm:mb-6 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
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
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
            >
              {sectionsState.collapsed.articles ? (
                <>
                  <span>展开</span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  <span>收起</span>
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {sectionsState.collapsed.articles ? null : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, idx) => (
              <CardSkeleton key={idx} />
            ))}
          </div>
        ) : articles.length === 0 ? (
          <EmptyState
            icon={<Icons.FileText className="w-5 h-5" />}
            title="暂无已发布文章"
            description="稍后再来查看最新技术文章"
          />
        ) : (
          <div className="space-y-4 min-w-0">
            {articles.map((article, idx) => (
              <article
                key={article.id}
                onMouseEnter={() => prefetchArticleDetail(article.id)}
                onFocus={() => prefetchArticleDetail(article.id)}
                className="cv-auto group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 transition-colors duration-150 p-4 sm:p-5 flex flex-col md:flex-row gap-4 sm:gap-5 min-w-0 max-w-full overflow-hidden"
              >
                <Link
                  to={`/articles/${article.id}`}
                  className="w-full md:w-64 lg:w-72 aspect-[16/10] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 relative shrink-0 block no-underline hover:no-underline"
                >
                  {article.cover_image ? (
                    <img
                      src={getFileUrl(article.cover_image)}
                      alt={article.title}
                      loading={idx < 2 ? 'eager' : 'lazy'}
                      decoding="async"
                      fetchPriority={idx < 2 ? 'high' : undefined}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="w-full h-full bg-slate-100 dark:bg-slate-800/90 flex flex-col items-center justify-center gap-1 text-slate-400 dark:text-slate-500">
                      <span className="text-2xl font-bold text-slate-600 dark:text-slate-300 select-none">
                        {(article.category || '文').charAt(0)}
                      </span>
                      <span className="text-[11px] font-mono uppercase tracking-wider">
                        {article.category || 'NOTE'}
                      </span>
                    </div>
                  )}
                  <span className="absolute top-2.5 left-2.5 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm px-2 py-0.5 rounded-md text-[11px] font-medium text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-800">
                    {article.category || '其它'}
                  </span>
                </Link>

                <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mb-2 tabular-nums">
                      <span>
                        {article.published_at
                          ? new Date(article.published_at).toLocaleDateString('zh-CN')
                          : ''}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">/</span>
                      <span>{article.read_time_minutes || 5} min 阅读</span>
                      <span className="text-slate-300 dark:text-slate-700">/</span>
                      <span className="inline-flex items-center gap-1">
                        <Icons.Eye className="w-3.5 h-3.5 text-slate-400" />
                        {article.view_count}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Icons.Heart className="w-3.5 h-3.5 text-slate-400" />
                        {article.like_count}
                      </span>
                    </div>

                    <h3 className="text-base sm:text-xl font-semibold text-slate-900 dark:text-white tracking-tight leading-snug mb-2 break-words">
                      <Link
                        to={`/articles/${article.id}`}
                        className="text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 no-underline hover:no-underline transition-colors"
                      >
                        {article.title}
                      </Link>
                    </h3>

                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 mb-4 break-words">
                      {article.summary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      {article.tags.map((tag) => (
                        <Link
                          key={tag.id}
                          to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                          className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 hover:text-primary-600 dark:hover:text-primary-400 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 no-underline hover:no-underline transition-colors max-w-full truncate"
                        >
                          #{tag.name}
                        </Link>
                      ))}
                    </div>
                    <Link
                      to={`/articles/${article.id}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 dark:text-primary-400 no-underline hover:no-underline shrink-0"
                    >
                      阅读全文
                      <Icons.ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Latest Hotspots */}
      <section aria-label="最新热点论文精读" className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-5 sm:mb-6 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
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
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
            >
              {sectionsState.collapsed.hotspots ? (
                <>
                  <span>展开</span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  <span>收起</span>
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {sectionsState.collapsed.hotspots ? null : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true">
            {Array.from({ length: 4 }).map((_, idx) => (
              <CardSkeleton key={idx} />
            ))}
          </div>
        ) : latestHotspots.length === 0 ? (
          <EmptyState
            icon={<Icons.TrendingUp className="w-5 h-5" />}
            title="暂无最新热点"
            description="每日 AI 论文与开源项目解读将自动更新"
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 min-w-0">
            {latestHotspots.slice(0, 8).map((item, index) => (
              <Link
                key={item.id}
                to={`/hotspots/${item.id}`}
                onMouseEnter={() => prefetchHotspotDetail(item.id)}
                onFocus={() => prefetchHotspotDetail(item.id)}
                className="cv-auto group card-lift rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 p-4 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full overflow-hidden"
              >
                <div className="space-y-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {index < 3 && (
                        <span className="px-1.5 py-0.5 rounded font-semibold tabular-nums bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 shrink-0">
                          0{index + 1}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium truncate">
                        {item.primary_category || '未分类'}
                      </span>
                    </div>
                    <span className="text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {item.published_at
                        ? new Date(item.published_at).toLocaleDateString('zh-CN')
                        : item.topic_date}
                    </span>
                  </div>

                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                    {item.title}
                  </h3>

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-3 break-words">
                    {item.summary || '暂无摘要'}
                  </p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {(item.tags || []).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {(item.tags || []).slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="px-1.5 py-0.5 rounded text-[11px] bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400 truncate max-w-[110px]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                    <span>来源 {item.source_count || 0}</span>
                    <span className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400">
                      详情
                      <Icons.ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Bottom Section: Newsletter + Tags & Quick Links */}
      <section aria-label="周刊订阅与频道入口" className="space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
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
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap shrink-0"
          >
            {sectionsState.collapsed.bottom ? (
              <>
                <span>展开</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span>收起</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        {!sectionsState.collapsed.bottom && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 min-w-0">
        {/* Newsletter Subscription */}
        <div className="lg:col-span-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7 flex flex-col justify-between gap-6 min-w-0 max-w-full overflow-hidden">
          <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-primary-50 dark:bg-primary-500/10 border border-primary-200/70 dark:border-primary-500/20 text-primary-600 dark:text-primary-400 flex items-center justify-center shrink-0">
              <Icons.Mail className="w-5 h-5" />
            </div>
            <div className="space-y-1.5 min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">周刊订阅</h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed max-w-lg break-words">
                每周精选 AI 前沿论文拆解、工程实战总结与开源工具测评，直达邮箱，拒绝噪音。
              </p>
            </div>
          </div>

          <form onSubmit={handleSubscribe} className="space-y-2.5 min-w-0">
            <div className="flex flex-col sm:flex-row gap-2 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Icons.Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-slate-500" />
                <input
                  type="email"
                  value={subscribeEmail}
                  onChange={(e) => setSubscribeEmail(e.target.value)}
                  placeholder="输入您的邮箱地址..."
                  className="w-full min-w-0 pl-9 pr-3 py-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 transition-colors"
                />
              </div>
              <Button
                type="submit"
                size="md"
                disabled={subscribing || subscribeStatus === 'success'}
                className="sm:min-w-[120px] h-[42px] shrink-0"
              >
                {subscribing ? (
                  <Icons.RefreshCw className="w-4 h-4 animate-spin" />
                ) : subscribeStatus === 'success' ? (
                  <Icons.Check className="w-4 h-4" />
                ) : (
                  <Icons.Send className="w-4 h-4" />
                )}
                {subscribing ? '提交中' : subscribeStatus === 'success' ? '已订阅' : '立即订阅'}
              </Button>
            </div>

            {subscribeStatus === 'error' && (
              <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-500/20 px-3 py-1.5 rounded-lg break-words">
                {subscribeMessage}
              </p>
            )}
            {subscribeStatus === 'success' && subscribeMessage && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/20 px-3 py-1.5 rounded-lg break-words">
                {subscribeMessage}
              </p>
            )}
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500 pt-3 border-t border-slate-100 dark:border-slate-800">
            <span>仅发送精选技术更新，绝无垃圾邮件</span>
            <span className="inline-flex items-center gap-1">
              <Icons.Check className="w-3.5 h-3.5 text-emerald-500" />
              随时一键退订
            </span>
          </div>
        </div>

        {/* Sidebar: Tags & Quick Links */}
        <div className="lg:col-span-2 flex flex-col gap-5 min-w-0 max-w-full">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex-1 min-w-0">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3.5 flex items-center gap-1.5">
              <Icons.Tags className="w-3.5 h-3.5 text-primary-500" />
              热门标签
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {tags.length > 0 ? (
                tags.map((tag) => (
                  <Link
                    key={tag.id}
                    to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors max-w-full truncate"
                  >
                    #{tag.name}
                  </Link>
                ))
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">暂无标签</span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 min-w-0">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3.5 flex items-center gap-1.5">
              <Icons.Link className="w-3.5 h-3.5 text-primary-500" />
              频道入口
            </h4>
            <div className="grid grid-cols-2 gap-2">
              {[
                { to: '/articles', icon: Icons.FileText, label: '全部文章' },
                { to: '/hotspots', icon: Icons.TrendingUp, label: 'AI 热点' },
                { to: '/workspace', icon: FolderKanban, label: '科研工作台' },
                { to: '/inspector', icon: Microscope, label: '机制显微镜' },
                { to: '/briefings', icon: BookMarked, label: '精读周刊' },
                { to: '/about', icon: Info, label: '关于与架构' },
                { to: '/constellation', icon: Network, label: '神经星图' },
                { to: '/lab', icon: FlaskConical, label: '算法实验室' },
                { to: '/compare', icon: GitCompareArrows, label: '架构对决' },
                { to: '/deck', icon: Layers, label: '记忆闪卡' },
                { to: '/observatory', icon: Activity, label: '工程观测台' },
                { to: '/digest', icon: Rss, label: '定制 RSS' },
                { to: '/aihot', icon: Radio, label: 'AI 情报中心' },
                { to: '/prompts', icon: Icons.Bot, label: '提示词库' },
                { to: '/forum', icon: Icons.MessageSquare, label: '技术论坛' },
                { to: '/archives', icon: Icons.Archive, label: '技术栈归档' },
              ].map((entry) => {
                const EntryIcon = entry.icon;
                return (
                  <Link
                    key={entry.to}
                    to={entry.to}
                    className="flex items-center gap-2 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-primary-300 dark:hover:border-primary-500/40 hover:bg-white dark:hover:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 no-underline hover:no-underline transition-colors min-w-0"
                  >
                    <EntryIcon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                    <span className="truncate">{entry.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
        </div>
        )}
      </section>
    </div>
  );
};

export default Home;
