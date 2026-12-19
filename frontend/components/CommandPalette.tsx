import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Archive,
  BarChart3,
  BookA,
  BookMarked,
  BookOpen,
  Bot,
  Calculator,
  Clock,
  Compass,
  CornerDownLeft,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Flame,
  FlaskConical,
  FolderKanban,
  Gauge,
  GitCompareArrows,
  GraduationCap,
  Hash,
  History,
  Home,
  Info,
  Keyboard,
  Layers,
  LayoutDashboard,
  Library,
  Loader2,
  MessageSquare,
  Microscope,
  Moon,
  Network,
  Newspaper,
  PenLine,
  Radar,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Rss,
  ScanSearch,
  Search,
  Shuffle,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  TrendingUp,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import { getRandomPick } from '../api/stats';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from './Toast';
import { copyToClipboard } from '../utils/helpers';
import { withViewTransition } from '../utils/viewTransitions';
import {
  GLOSSARY_CLUSTER_MAP,
  GlossaryTerm,
  searchGlossaryTerms,
} from '../utils/glossaryCatalog';
import {
  clearRecentSearches,
  clearRecentVisits,
  readRecentSearches,
  readRecentVisits,
  RecentVisitItem,
  recordRecentSearch,
  recordRecentVisit,
} from '../utils/commandHistory';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export type SearchFacetKey = 'all' | 'article' | 'hotspot' | 'prompt' | 'forum';

export interface SearchFacets {
  all: number;
  article: number;
  hotspot: number;
  prompt: number;
  forum: number;
}

export const SEARCH_FACET_TABS: ReadonlyArray<{
  key: SearchFacetKey;
  label: string;
  isOriginal?: boolean;
}> = [
  { key: 'all', label: '全部' },
  { key: 'article', label: '★ 原创长文', isOriginal: true },
  { key: 'hotspot', label: '论文精读' },
  { key: 'prompt', label: 'Prompt' },
  { key: 'forum', label: '极客论坛' },
];

interface AiFeedEntry {
  id: string;
  title: string;
  originalTitle?: string;
  summary?: string;
  reason?: string;
  category?: string;
  sourceName?: string;
  url?: string;
  aiScore?: number;
}

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  badge?: string;
  isOriginal?: boolean;
  titleHit?: boolean;
  keywords?: string;
  deepRoute?: string;
  external?: boolean;
  icon: React.ReactNode;
  onSelect: () => void;
}

export interface DeepActionPreset {
  id: string;
  path: string;
  title: string;
  subtitle: string;
  badge: string;
  keywords: string;
  visitCategory: string;
}

export const DEEP_ACTION_PRESETS: ReadonlyArray<DeepActionPreset> = [
  {
    id: 'deep-deck-exam',
    path: '/deck?mode=exam',
    title: '🎓 五大 AI 专栏通关认证统考 & 荣誉证书',
    subtitle: '闭卷通关考核 · 自动签发可验证数字荣誉证书（支持 1-4 快捷作答）',
    badge: '/deck?mode=exam',
    keywords: 'exam cert certificate 统考 认证 证书 荣誉 闭卷 考试 毕业 通关',
    visitCategory: '认证统考',
  },
  {
    id: 'deep-deck-quiz',
    path: '/deck?mode=quiz',
    title: '🎯 10 题极速闯关测验',
    subtitle: '基于 SM-2 卡组的即时随机抽考 · 1-4 选答与 Enter 下一题',
    badge: '/deck?mode=quiz',
    keywords: 'quiz test 抽考 测验 闯关 刷题 随机 10题',
    visitCategory: '闪卡测验',
  },
  {
    id: 'deep-calc-pd-disagg',
    path: '/calculators?tab=pd-disagg',
    title: '🔀 Prefill-Decode (PD) 分离与 KV 传输仿真器',
    subtitle: 'Mooncake / Dynamo 跨机 KV 传输带宽、TTFT/TPOT 收益与配比仿真',
    badge: 'tab=pd-disagg',
    keywords: 'pd disagg disaggregated mooncake dynamo kv-transfer 分离 prefill decode 传输 带宽',
    visitCategory: '系统计算器',
  },
  {
    id: 'deep-calc-quant',
    path: '/calculators?tab=quant',
    title: '⚖️ 全精度后训练量化损益帕累托计算器',
    subtitle: 'FP8 / AWQ / INT4 / NF4 / BitNet 显存压缩、吞吐与精度损失对比',
    badge: 'tab=quant',
    keywords: 'quant quantization fp8 awq int4 nf4 bitnet 量化 后训练 帕累托 损益',
    visitCategory: '系统计算器',
  },
  {
    id: 'deep-calc-serving',
    path: '/calculators?tab=serving',
    title: '🚀 在线推理并发与自建 vs API 盈亏平衡计算器',
    subtitle: 'vLLM / SGLang 并发 SLA 延迟预算与自建 GPU vs 云端 API ROI 测算',
    badge: 'tab=serving',
    keywords: 'serving vllm sglang sla roi breakeven 并发 推理 盈亏平衡 自建 成本',
    visitCategory: '系统计算器',
  },
  {
    id: 'deep-calc-training',
    path: '/calculators?tab=training',
    title: '🧮 训练显存与 ZeRO/FSDP 集群算力计算器',
    subtitle: '模型权重、梯度、优化器状态与激活值显存拆解及 MFU 估算',
    badge: 'tab=training',
    keywords: 'training zero fsdp dp tp pp mfu 训练 显存 算力 集群',
    visitCategory: '系统计算器',
  },
  {
    id: 'deep-inspector-paged-kv',
    path: '/inspector?lens=paged-kv',
    title: '🧱 PagedAttention & Radix 前缀共享物理块显微镜',
    subtitle: '连续预分配 vs vLLM 分页 vs SGLang Radix RefCount 显存碎片仿真',
    badge: 'lens=paged-kv',
    keywords: 'paged pagedattention radix prefix kv块 分页 物理块 碎片 共享 前缀',
    visitCategory: '机制显微镜',
  },
  {
    id: 'deep-inspector-mtp-tree',
    path: '/inspector?lens=mtp-tree',
    title: '🌲 DeepSeek MTP / EAGLE 树状投机解码透镜',
    subtitle: '接受率 α × 预测深度 K × 树宽 B · 加速比拐点 K* 与负优化边界',
    badge: 'lens=mtp-tree',
    keywords: 'mtp eagle speculative tree draft verify 投机 解码 树状 预测 加速比',
    visitCategory: '机制显微镜',
  },
  {
    id: 'deep-inspector-attention',
    path: '/inspector?lens=attention',
    title: '🔍 注意力掩码与 MLA 潜空间热力图透镜',
    subtitle: 'Causal / SWA / Sink / Prefix-LM 掩码及 MHA vs GQA vs MLA 压缩比',
    badge: 'lens=attention',
    keywords: 'attention attn mask causal swa sink prefix-lm gqa mha 注意力 掩码 热力图 潜空间',
    visitCategory: '机制显微镜',
  },
  {
    id: 'deep-inspector-precision',
    path: '/inspector?lens=precision',
    title: '🔬 IEEE FP8 / BF16 / NF4 位翻转实验台',
    subtitle: '点击翻转 0/1 位 · 实时观测 E4M3 vs E5M2 上下溢与量化误差',
    badge: 'lens=precision',
    keywords: 'fp8-bits precision bf16 fp16 fp32 e4m3 e5m2 nf4 bits bitflip ieee 位翻转 精度 解剖',
    visitCategory: '机制显微镜',
  },
  {
    id: 'deep-radar-stack-builder',
    path: '/radar#radar-stack-builder',
    title: '🛠️ CTO 团队 AI 技术栈评估器 & ADR 导出',
    subtitle: '按场景组合推理/编排/检索技术栈，一键导出架构决策记录 (ADR)',
    badge: '#radar-stack-builder',
    keywords: 'adr stack builder cto 技术栈 选型 评估 架构决策',
    visitCategory: '技术雷达',
  },
  {
    id: 'deep-benchmarks-duel',
    path: '/benchmarks#radar-duel',
    title: '⚔️ 模型六维雷达比武台',
    subtitle: '双模型或多模型六维能力雷达叠加对决与强弱项量化对比',
    badge: '#radar-duel',
    keywords: 'duel battle pk radar 比武 对决 雷达 六维 评测',
    visitCategory: '模型评测',
  },
  {
    id: 'deep-benchmarks-api-bill',
    path: '/benchmarks#api-bill-simulator',
    title: '💸 月度 API 账单与缓存命中模拟器',
    subtitle: '按日请求量、输入/输出 Token 与 Prompt Cache 命中率测算月账单',
    badge: '#api-bill-simulator',
    keywords: 'bill api cost cache simulator billing 账单 月度 缓存 费用 模拟器 价格',
    visitCategory: '模型评测',
  },
  {
    id: 'deep-observatory-etag',
    path: '/observatory',
    title: '⚡ 全站 HTTP 304 零拷贝缓存基准与 SAG2 观测台',
    subtitle: '实测公开端点 Weak ETag 304 命中率、载荷节省与 SAG2 检索延迟',
    badge: 'HTTP 304',
    keywords: '304 etag not-modified sag2 latency cache 零拷贝 缓存 基准 延迟 观测',
    visitCategory: '透明观测台',
  },
  {
    id: 'deep-workspace-passport',
    path: '/workspace',
    title: '🧠 个人研究工作台 & 数字学术护照',
    subtitle: '跨设备导出/导入全站学习进度、书签、闪卡、论文批注与第二大脑笔记',
    badge: 'Passport',
    keywords: 'passport brain notes research 护照 数字护照 第二大脑 笔记 研究 工作台',
    visitCategory: '科研工作台',
  },
  {
    id: 'deep-workspace-export',
    path: '/workspace?tab=export',
    title: '📦 导出个人 Research OS 全量护照备份',
    subtitle: '直达工作台数据导出中心，备份或迁移 JSON 研究档案',
    badge: 'tab=export',
    keywords: 'export backup json migration 备份 导出 迁移 档案',
    visitCategory: '科研工作台',
  },
];

export const scoreDeepActionMatch = (preset: DeepActionPreset, query: string): number => {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const keywordTokens = preset.keywords.toLowerCase().split(/\s+/).filter(Boolean);
  const titleLower = preset.title.toLowerCase();
  const pathLower = preset.path.toLowerCase();
  const subtitleLower = preset.subtitle.toLowerCase();
  const haystack = `${titleLower} ${subtitleLower} ${pathLower} ${preset.keywords.toLowerCase()}`;

  if (keywordTokens.includes(q)) return 100;
  if (pathLower.includes(q)) return 90;
  if (titleLower.includes(q)) return 85;
  if (keywordTokens.some((tok) => tok.startsWith(q) && q.length >= 2)) return 70;
  if (subtitleLower.includes(q)) return 55;
  const queryTokens = q.split(/\s+/).filter(Boolean);
  if (queryTokens.length > 1 && queryTokens.every((tok) => haystack.includes(tok))) {
    return 45;
  }
  return 0;
};

interface RemoteResults {
  articles: Array<{
    id: number;
    title: string;
    slug?: string | null;
    url?: string;
    summary?: string;
    snippet?: string;
    category?: string;
    score?: number;
    title_hit?: boolean;
    is_original?: boolean;
  }>;
  hotspots: Array<{
    id: number;
    title: string;
    slug?: string | null;
    url?: string;
    summary?: string;
    snippet?: string;
    primary_category?: string;
    category?: string;
    heat_score?: number;
    score?: number;
    title_hit?: boolean;
  }>;
  prompts: Array<{
    id: number;
    title: string;
    url?: string;
    description?: string;
    snippet?: string;
    category?: string;
    score?: number;
    title_hit?: boolean;
  }>;
  threads: Array<{
    id: number;
    title: string;
    url?: string;
    snippet?: string;
    category_name?: string | null;
    reply_count?: number;
    score?: number;
    title_hit?: boolean;
  }>;
  facets?: SearchFacets;
}

const EMPTY_FACETS: SearchFacets = {
  all: 0,
  article: 0,
  hotspot: 0,
  prompt: 0,
  forum: 0,
};

const EMPTY_REMOTE: RemoteResults = {
  articles: [],
  hotspots: [],
  prompts: [],
  threads: [],
  facets: EMPTY_FACETS,
};

const parseFacets = (
  raw: any,
  fallbackCounts: { article: number; hotspot: number; prompt: number; forum: number },
): SearchFacets => {
  if (raw && typeof raw === 'object' && typeof raw.all === 'number') {
    const article = Math.max(0, Number(raw.article) || 0);
    const hotspot = Math.max(0, Number(raw.hotspot) || 0);
    const prompt = Math.max(0, Number(raw.prompt) || 0);
    const forum = Math.max(0, Number(raw.forum) || 0);
    const all = Math.max(0, Number(raw.all) || article + hotspot + prompt + forum);
    return { all, article, hotspot, prompt, forum };
  }
  const all =
    fallbackCounts.article +
    fallbackCounts.hotspot +
    fallbackCounts.prompt +
    fallbackCounts.forum;
  return { all, ...fallbackCounts };
};

const cleanSnippet = (raw?: string | null): string | undefined => {
  if (!raw) return undefined;
  const cleaned = raw.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return cleaned || undefined;
};

// 模块级懒加载缓存：整个会话最多请求一次 /data/ai-feed.json
let aiFeedPromise: Promise<AiFeedEntry[]> | null = null;

const normalizeAiFeedItem = (raw: any, idx: number): AiFeedEntry | null => {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || raw.originalTitle || '').trim();
  if (!title) return null;
  const url = String(raw.aihotUrl || raw.originalUrl || raw.url || '').trim() || undefined;
  return {
    id: String(raw.id || raw.publicId || url || idx),
    title,
    originalTitle: raw.originalTitle ? String(raw.originalTitle) : undefined,
    summary: raw.summary ? String(raw.summary) : undefined,
    reason: raw.reason ? String(raw.reason) : undefined,
    category: raw.category ? String(raw.category) : undefined,
    sourceName: raw.sourceName ? String(raw.sourceName) : raw.source ? String(raw.source) : undefined,
    url,
    aiScore: typeof raw.aiScore === 'number' ? raw.aiScore : typeof raw.score === 'number' ? raw.score : undefined,
  };
};

const loadAiFeedOnce = (): Promise<AiFeedEntry[]> => {
  if (aiFeedPromise) return aiFeedPromise;
  aiFeedPromise = fetch('/data/ai-feed.json', { credentials: 'same-origin' })
    .then((res) => {
      if (!res.ok) return [];
      return res.json().then((payload: any) => {
        const list = [
          ...(Array.isArray(payload?.selected) ? payload.selected : []),
          ...(Array.isArray(payload?.all) ? payload.all : []),
          ...(Array.isArray(payload?.items) ? payload.items : []),
        ];
        const seen = new Set<string>();
        const deduped: AiFeedEntry[] = [];
        list.forEach((raw, idx) => {
          const entry = normalizeAiFeedItem(raw, idx);
          if (!entry) return;
          const key = entry.id || entry.title;
          if (seen.has(key)) return;
          seen.add(key);
          deduped.push(entry);
        });
        return deduped;
      });
    })
    .catch(() => []);
  return aiFeedPromise;
};

const fuzzyMatch = (haystack: string, needle: string): boolean => {
  const q = needle.trim().toLowerCase();
  if (!q) return true;
  const target = haystack.toLowerCase();
  if (target.includes(q)) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((token) => target.includes(token))) {
    return true;
  }
  if (q.length <= 16 && /^[a-z0-9-]+$/i.test(q)) {
    let pos = 0;
    for (let i = 0; i < target.length && pos < q.length; i += 1) {
      if (target[i] === q[pos]) pos += 1;
    }
    return pos === q.length;
  }
  return false;
};

const visitTypeIcon = (type: RecentVisitItem['type']) => {
  switch (type) {
    case 'article':
      return <FileText className="w-4 h-4" />;
    case 'hotspot':
      return <TrendingUp className="w-4 h-4" />;
    case 'prompt':
      return <Sparkles className="w-4 h-4" />;
    default:
      return <Clock className="w-4 h-4" />;
  }
};

const visitTypeLabel = (type: RecentVisitItem['type']) => {
  switch (type) {
    case 'article':
      return '文章';
    case 'hotspot':
      return '热点';
    case 'prompt':
      return '提示词';
    default:
      return '页面';
  }
};

const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { isAdmin } = useAuth();
  const { showToast } = useToast();

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);
  const facetReqSeqRef = useRef(0);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeFacet, setActiveFacet] = useState<SearchFacetKey>('all');
  const [searching, setSearching] = useState(false);
  const [randomBusy, setRandomBusy] = useState(false);
  const [remote, setRemote] = useState<RemoteResults>(EMPTY_REMOTE);
  const [aiFeed, setAiFeed] = useState<AiFeedEntry[]>([]);
  const [recentVisits, setRecentVisits] = useState<RecentVisitItem[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const go = useCallback(
    (path: string, visitMeta?: Omit<RecentVisitItem, 'visitedAt' | 'path'>) => {
      if (visitMeta) {
        setRecentVisits(recordRecentVisit({ path, ...visitMeta }));
      }
      onClose();
      navigate(path);
    },
    [navigate, onClose],
  );

  const handleOpenPoro = useCallback(
    (question?: string) => {
      onClose();
      if (question && question.trim()) {
        window.dispatchEvent(
          new CustomEvent('poro-ask', {
            detail: { question: question.trim() },
          }),
        );
      } else {
        window.dispatchEvent(new CustomEvent('poro-toggle'));
      }
    },
    [onClose],
  );

  const handleRandomRoam = useCallback(async () => {
    if (randomBusy) return;
    setRandomBusy(true);
    try {
      const picked = await getRandomPick();
      const targetUrl =
        picked.url ||
        (picked.type === 'article' ? `/articles/${picked.id}` : `/hotspots/${picked.id}`);
      setRecentVisits(
        recordRecentVisit({
          path: targetUrl,
          title: picked.title,
          type: picked.type === 'article' ? 'article' : 'hotspot',
          category: picked.category || undefined,
        }),
      );
      onClose();
      navigate(targetUrl);
      showToast(`随机漫游：${picked.title}`, 'info');
    } catch {
      showToast('随机漫游暂不可用，请稍后重试', 'error');
    } finally {
      setRandomBusy(false);
    }
  }, [navigate, onClose, randomBusy, showToast]);

  const handleCopyRss = useCallback(async () => {
    const feedUrl = `${window.location.origin}/feed.xml`;
    const ok = await copyToClipboard(feedUrl);
    onClose();
    if (ok) {
      showToast(`已复制 RSS 订阅地址：${feedUrl}`, 'success');
    } else {
      showToast('复制 RSS 订阅地址失败', 'error');
    }
  }, [onClose, showToast]);

  // 打开时聚焦输入框、刷新 localStorage 历史并懒拉一次 AIHOT 动态流
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setRemote(EMPTY_REMOTE);
    setActiveFacet('all');
    setActiveIndex(0);
    setRecentVisits(readRecentVisits());
    setRecentSearches(readRecentSearches());
    window.setTimeout(() => inputRef.current?.focus(), 20);
    loadAiFeedOnce().then((items) => setAiFeed(items));
  }, [open]);

  // 禁止底层页面滚动
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // 200ms 防抖单请求统一 BM25 倒排检索（GET /api/v1/search），404 时优雅回退旧 4 接口
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      reqSeqRef.current += 1;
      facetReqSeqRef.current += 1;
      setRemote(EMPTY_REMOTE);
      setActiveFacet('all');
      setSearching(false);
      return;
    }

    setSearching(true);
    const seq = ++reqSeqRef.current;
    facetReqSeqRef.current += 1;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        const res = await api.get('/search', {
          params: { q: trimmed, limit: 6 },
          signal: controller.signal,
        });
        if (seq !== reqSeqRef.current) return;
        const payload = res.data?.data ?? res.data ?? {};
        const articles = Array.isArray(payload.articles) ? payload.articles : [];
        const hotspots = Array.isArray(payload.hotspots) ? payload.hotspots : [];
        const prompts = Array.isArray(payload.prompts) ? payload.prompts : [];
        const threads = Array.isArray(payload.threads) ? payload.threads : [];
        setRemote({
          articles,
          hotspots,
          prompts,
          threads,
          facets: parseFacets(payload.facets, {
            article: articles.length,
            hotspot: hotspots.length,
            prompt: prompts.length,
            forum: threads.length,
          }),
        });
      } catch (err: any) {
        if (controller.signal.aborted || seq !== reqSeqRef.current) return;
        if (err?.response?.status === 404) {
          const [articlesRes, hotspotsRes, promptsRes, threadsRes] = await Promise.allSettled([
            api.get('/articles', { params: { search: trimmed, page_size: 5, status: 'published' }, signal: controller.signal }),
            api.get('/hotspots', { params: { q: trimmed, page_size: 5, status: 'published' }, signal: controller.signal }),
            api.get('/prompts', { params: { search: trimmed, page_size: 4 }, signal: controller.signal }),
            api.get('/forum/threads', { params: { q: trimmed, page_size: 4 }, signal: controller.signal }),
          ]);
          if (controller.signal.aborted || seq !== reqSeqRef.current) return;

          const pickList = (r: PromiseSettledResult<any>) => {
            if (r.status !== 'fulfilled') return [];
            const data = r.value?.data;
            if (Array.isArray(data?.data)) return data.data;
            if (Array.isArray(data)) return data;
            return [];
          };

          const articles = pickList(articlesRes);
          const hotspots = pickList(hotspotsRes);
          const prompts = pickList(promptsRes);
          const threads = pickList(threadsRes);
          setRemote({
            articles,
            hotspots,
            prompts,
            threads,
            facets: parseFacets(null, {
              article: articles.length,
              hotspot: hotspots.length,
              prompt: prompts.length,
              forum: threads.length,
            }),
          });
        } else {
          setRemote(EMPTY_REMOTE);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setSearching(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const effectiveFacets = useMemo<SearchFacets>(() => {
    return parseFacets(remote.facets, {
      article: remote.articles.length,
      hotspot: remote.hotspots.length,
      prompt: remote.prompts.length,
      forum: remote.threads.length,
    });
  }, [remote]);

  const hasFacetResults = query.trim().length > 0 && effectiveFacets.all > 0;

  // 切到单域分面且该域全库命中数 > 初始已加载条数时，按需用 doc_type 扩展拉取至最多 12 条（不影响 0ms 即时切换）
  useEffect(() => {
    if (!open || activeFacet === 'all') return;
    const trimmed = query.trim();
    if (!trimmed) return;

    const loadedCount =
      activeFacet === 'article'
        ? remote.articles.length
        : activeFacet === 'hotspot'
          ? remote.hotspots.length
          : activeFacet === 'prompt'
            ? remote.prompts.length
            : remote.threads.length;
    const totalCount = effectiveFacets[activeFacet];
    if (totalCount <= loadedCount || loadedCount >= 12) return;

    const fSeq = ++facetReqSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.get('/search', {
          params: { q: trimmed, doc_type: activeFacet, limit: 12 },
          signal: controller.signal,
        });
        if (controller.signal.aborted || fSeq !== facetReqSeqRef.current) return;
        const payload = res.data?.data ?? res.data ?? {};
        setRemote((prev) => {
          const next: RemoteResults = { ...prev };
          if (activeFacet === 'article' && Array.isArray(payload.articles)) {
            next.articles = payload.articles;
          } else if (activeFacet === 'hotspot' && Array.isArray(payload.hotspots)) {
            next.hotspots = payload.hotspots;
          } else if (activeFacet === 'prompt' && Array.isArray(payload.prompts)) {
            next.prompts = payload.prompts;
          } else if (activeFacet === 'forum' && Array.isArray(payload.threads)) {
            next.threads = payload.threads;
          }
          if (payload.facets && typeof payload.facets === 'object') {
            next.facets = parseFacets(payload.facets, {
              article: next.articles.length,
              hotspot: next.hotspots.length,
              prompt: next.prompts.length,
              forum: next.threads.length,
            });
          }
          return next;
        });
      } catch {
        // 已有初始分域结果，扩展拉取失败静默保留当前已加载列表
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    activeFacet,
    effectiveFacets,
    open,
    query,
    remote.articles.length,
    remote.hotspots.length,
    remote.prompts.length,
    remote.threads.length,
  ]);

  // 极客快捷指令流 + 导航命令
  const quickActions = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      {
        id: 'action-theme',
        group: '极客快捷指令',
        title: theme === 'dark' ? '切换到亮色主题' : '切换到暗色主题',
        subtitle: '一键切换全站亮暗外观配色',
        keywords: 'theme dark light 主题 暗黑 亮色 外观 切换',
        badge: theme === 'dark' ? 'Light' : 'Dark',
        icon: theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />,
        onSelect: () => {
          const nextDark = theme !== 'dark';
          onClose();
          void withViewTransition(() => {
            document.documentElement.classList.toggle('dark', nextDark);
            toggleTheme();
          });
        },
      },
      {
        id: 'action-random-roam',
        group: '极客快捷指令',
        title: randomBusy ? '正在抽取硬核文章…' : '随机漫游一篇硬核文章',
        subtitle: '手气不错 · 随机直达原创长文或高分论文精读',
        keywords: 'random roam lucky 随机 漫游 手气不错 硬核 文章',
        badge: 'Random',
        icon: randomBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Shuffle className="w-4 h-4" />,
        onSelect: () => {
          void handleRandomRoam();
        },
      },
      {
        id: 'action-constellation',
        group: '极客快捷指令',
        title: '打开神经知识星图',
        subtitle: '2D 星系交互图谱 + 五维 56 讲 AI 课程本地打卡矩阵',
        keywords: 'constellation graph neural map 星图 知识图谱 关系 56讲 打卡 学习路径',
        badge: '/constellation',
        icon: <Network className="w-4 h-4" />,
        onSelect: () => go('/constellation'),
      },
      {
        id: 'action-code-lab',
        group: '极客快捷指令',
        title: '打开算法与显存实验室',
        subtitle: 'Muon / GRPO / FlashAttention / KV-Cache 浏览器端实时仿真与代码沙箱',
        keywords: 'lab playground code pyodide muon grpo flashattention kv cache 实验室 沙箱 显存 仿真 算法',
        badge: '/lab',
        icon: <FlaskConical className="w-4 h-4" />,
        onSelect: () => go('/lab'),
      },
      {
        id: 'action-observatory',
        group: '极客快捷指令',
        title: '打开 AI 工程透明观测台',
        subtitle: 'Agentic-SAG2 只读语料指标、Anti-Slop v3 质量分布与开放协议',
        keywords: 'observatory telemetry sag2 anti-slop metrics 观测台 遥测 指标 透明 质量',
        badge: '/observatory',
        icon: <Activity className="w-4 h-4" />,
        onSelect: () => go('/observatory'),
      },
      {
        id: 'action-compare',
        group: '极客快捷指令',
        title: '打开架构对决矩阵',
        subtitle: '主流大模型与推理框架多维横向 PK 对比矩阵',
        keywords: 'compare vs battle pk matrix benchmark 架构 对决 对比 矩阵 横向',
        badge: '/compare',
        icon: <GitCompareArrows className="w-4 h-4" />,
        onSelect: () => go('/compare'),
      },
      {
        id: 'action-deck',
        group: '极客快捷指令',
        title: '打开间隔重复闪卡',
        subtitle: '基于 SM-2 记忆曲线的核心概念主动回忆复习卡组',
        keywords: 'deck flashcard srs sm2 anki review memory 闪卡 复习 记忆 间隔重复',
        badge: 'SM-2',
        icon: <Layers className="w-4 h-4" />,
        onSelect: () => go('/deck'),
      },
      {
        id: 'action-digest',
        group: '极客快捷指令',
        title: '打开定制 RSS 订阅',
        subtitle: '按主题与信噪比定制专属 RSS / JSON 订阅聚合源',
        keywords: 'digest rss feed custom subscribe filter 定制 订阅 聚合 高信噪比',
        badge: '/digest',
        icon: <Rss className="w-4 h-4" />,
        onSelect: () => go('/digest'),
      },
      {
        id: 'action-radar',
        group: '极客快捷指令',
        title: '打开 AI 技术雷达与演进史',
        subtitle: '四象限技术成熟度雷达与大模型关键演进时间线（g → t）',
        keywords: 'radar timeline evolution ai 技术雷达 演进 时间线 象限 成熟度',
        badge: '/radar',
        icon: <Radar className="w-4 h-4" />,
        onSelect: () => go('/radar'),
      },
      {
        id: 'action-deconstruct',
        group: '极客快捷指令',
        title: '打开论文拆解与反 Slop 体检台',
        subtitle: 'SSE 流式审稿诊断、证据链拆解与反 Slop 质量体检（g → x）',
        keywords: 'deconstruct critic anti-slop paper review 论文 拆解 体检 反slop 审稿',
        badge: '/deconstruct',
        icon: <ScanSearch className="w-4 h-4" />,
        onSelect: () => go('/deconstruct'),
      },
      {
        id: 'action-glossary',
        group: '极客快捷指令',
        title: '打开核心概念词典',
        subtitle: 'AI 核心术语公式直觉与站内延伸阅读双向索引（g → w）',
        keywords: 'glossary dictionary concept term wiki 概念 词典 术语 百科 公式',
        badge: '/glossary',
        icon: <BookA className="w-4 h-4" />,
        onSelect: () => go('/glossary'),
      },
      {
        id: 'action-roadmaps',
        group: '极客快捷指令',
        title: '打开六大通关路线图',
        subtitle: '原创长文 × 56 讲教学专栏融合技能树与 .ics 日历课表导出（g → k）',
        keywords: 'roadmap roadmaps track path ics calendar 路线图 通关 技能树 学习计划 日历',
        badge: '/roadmaps',
        icon: <RouteIcon className="w-4 h-4" />,
        onSelect: () => go('/roadmaps'),
      },
      {
        id: 'action-benchmarks',
        group: '极客快捷指令',
        title: '打开模型帕累托与显卡匹配',
        subtitle: '2026 主流大模型成本/性能帕累托前沿与本地 GPU 显存匹配器（g → b）',
        keywords: 'benchmark benchmarks pareto gpu vram tok/s 帕累托 评测 显卡 显存 匹配 部署',
        badge: '/benchmarks',
        icon: <Gauge className="w-4 h-4" />,
        onSelect: () => go('/benchmarks'),
      },
      {
        id: 'action-studio',
        group: '极客快捷指令',
        title: '打开架构图与公式工坊',
        subtitle: 'Mermaid 矢量架构图导出 SVG/2×PNG 与 KaTeX 数学公式推导板（g → u）',
        keywords: 'studio mermaid katex latex svg png diagram formula 架构图 公式 工坊 推导',
        badge: '/studio',
        icon: <Workflow className="w-4 h-4" />,
        onSelect: () => go('/studio'),
      },
      {
        id: 'action-papers',
        group: '极客快捷指令',
        title: '打开论文与代码探索器',
        subtitle: 'arXiv 前沿论文脉冲、开源代码仓库链接与一键直达精读（g → e）',
        keywords: 'papers paper explorer arxiv github code 论文 代码 库 探索器 脉冲',
        badge: '/papers',
        icon: <FileCode2 className="w-4 h-4" />,
        onSelect: () => go('/papers'),
      },
      {
        id: 'action-calculators',
        group: '极客快捷指令',
        title: '打开 AI 系统与显存计算器',
        subtitle: '参数显存 / KV-Cache / 训练算力与推理吞吐工程计算套件（g → v）',
        keywords: 'calculator calculators vram flops kv cache throughput bandwidth 系统 显存 算力 计算器',
        badge: '/calculators',
        icon: <Calculator className="w-4 h-4" />,
        onSelect: () => go('/calculators'),
      },
      {
        id: 'action-collections',
        group: '极客快捷指令',
        title: '打开技术专著书架',
        subtitle: '体系化专题合集、跨语料深度长文书架与系列阅读进度（g → z）',
        keywords: 'collections bookshelf series monograph 专著 书架 合集 专题 系列 阅读',
        badge: '/collections',
        icon: <Library className="w-4 h-4" />,
        onSelect: () => go('/collections'),
      },
      {
        id: 'action-workspace',
        group: '极客快捷指令',
        title: '打开个人科研工作台',
        subtitle: '集中管理书签收藏、论文批注、阅读历史与学习进度（g → y）',
        keywords: 'workspace hub bookmarks notes progress 工作台 书签 批注 进度 看板',
        badge: '/workspace',
        icon: <FolderKanban className="w-4 h-4" />,
        onSelect: () => go('/workspace'),
      },
      {
        id: 'action-inspector',
        group: '极客快捷指令',
        title: '打开 LLM 内部机制显微镜',
        subtitle: 'Token 分词、注意力权重、RoPE 与采样参数实时可视化（g → i）',
        keywords: 'inspector token tokenizer attention rope sampling 显微镜 分词 注意力 采样 机制',
        badge: '/inspector',
        icon: <Microscope className="w-4 h-4" />,
        onSelect: () => go('/inspector'),
      },
      {
        id: 'action-briefings',
        group: '极客快捷指令',
        title: '打开 AI 工程精读周刊',
        subtitle: '每周深度精选刊期归档、论文脉络与可复用工程结论（g → n）',
        keywords: 'briefings newsletter weekly digest issue 周刊 简报 刊期 归档 精读',
        badge: '/briefings',
        icon: <BookMarked className="w-4 h-4" />,
        onSelect: () => go('/briefings'),
      },
      {
        id: 'action-about',
        group: '极客快捷指令',
        title: '打开关于与系统架构',
        subtitle: 'DevLog 站长自述、设计哲学、SAG2 只读架构白皮书（g → j）',
        keywords: 'about architecture manifesto stack 关于 架构 白皮书 自述 栈',
        badge: '/about',
        icon: <Info className="w-4 h-4" />,
        onSelect: () => go('/about'),
      },
      {
        id: 'action-offline-vault',
        group: '极客快捷指令',
        title: '打开离线飞行阅读仓',
        subtitle: '查看与管理本地 PWA 离线缓存文章（快捷键 O）',
        keywords: 'offline vault pwa cache flight reading 离线 阅读仓 缓存 飞行模式',
        badge: 'O',
        icon: <Download className="w-4 h-4" />,
        onSelect: () => {
          onClose();
          window.dispatchEvent(new CustomEvent('devlog:open-offline-vault'));
        },
      },
      {
        id: 'action-shortcuts',
        group: '极客快捷指令',
        title: '查看键盘快捷键指南',
        subtitle: '弹出 Raycast 风格 g 双键序列导航与全站快捷键 HUD（快捷键 ?）',
        keywords: 'keyboard shortcuts help hud keys 快捷键 键盘 指南 帮助',
        badge: '?',
        icon: <Keyboard className="w-4 h-4" />,
        onSelect: () => {
          onClose();
          window.dispatchEvent(new CustomEvent('devlog:open-shortcuts'));
        },
      },
      {
        id: 'action-curriculum',
        group: '极客快捷指令',
        title: '直达 AI 教学专栏（56 讲打卡）',
        subtitle: '5 大系统路径 56 讲：具身 VLA / Agent / 推理 / RL / 多模态',
        keywords: 'curriculum series track learning path 教学 专栏 课程 体系 路径',
        badge: '56 讲',
        icon: <GraduationCap className="w-4 h-4" />,
        onSelect: () => go('/constellation?view=curriculum'),
      },
      {
        id: 'action-prompt-workbench',
        group: '极客快捷指令',
        title: '打开 Prompt A/B 竞技场与工作台',
        subtitle: '双路流式盲测、实时 Diff、本地 Fork 与多语言 SDK 代码生成',
        keywords: 'prompt workbench lab arena ab diff sdk 提示词 工作台 实验室 竞技场 模板',
        badge: '/prompts',
        icon: <Terminal className="w-4 h-4" />,
        onSelect: () => go('/prompts'),
      },
      {
        id: 'action-copy-rss',
        group: '极客快捷指令',
        title: '复制 RSS 订阅地址',
        subtitle: '复制 /feed.xml 链接到剪贴板（亦支持 /feed.json）',
        keywords: 'rss atom feed xml json 订阅 复制',
        badge: 'RSS',
        icon: <Rss className="w-4 h-4" />,
        onSelect: () => {
          void handleCopyRss();
        },
      },
      {
        id: 'action-ai-qa',
        group: '极客快捷指令',
        title: '唤起 AI 深度问答',
        subtitle: '打开小魄罗多跳检索助手，针对全站文章与论文自由提问',
        keywords: 'ai ask chat poro 问答 助手 小魄罗 对话',
        badge: 'SAG2 AI',
        icon: <Bot className="w-4 h-4" />,
        onSelect: () => handleOpenPoro(),
      },
      {
        id: 'action-write',
        group: '极客快捷指令',
        title: '写文章',
        subtitle: '打开创作编辑器撰写新文章',
        keywords: 'write article post 写文章 创作 投稿',
        icon: <PenLine className="w-4 h-4" />,
        onSelect: () => go('/write'),
      },
      {
        id: 'action-forum-new',
        group: '极客快捷指令',
        title: '论坛发帖',
        subtitle: '在技术社区发起新话题或提问',
        keywords: 'forum new thread 发帖 提问 讨论 社区',
        icon: <MessageSquare className="w-4 h-4" />,
        onSelect: () => go('/forum/new'),
      },
      ...(isAdmin
        ? [
            {
              id: 'action-admin',
              group: '极客快捷指令',
              title: '管理后台',
              subtitle: '进入博客与流水线运维控制台',
              keywords: 'admin dashboard console 管理 后台 运维',
              badge: 'Admin',
              icon: <LayoutDashboard className="w-4 h-4" />,
              onSelect: () => go('/admin'),
            },
          ]
        : []),
      {
        id: 'nav-aihot-feed',
        group: 'AI 情报中心',
        title: '精选动态流',
        subtitle: '实时 AI 行业信号、评分筛选与未读追踪',
        keywords: 'aihot feed ai 情报 动态 流 精选',
        badge: '/aihot/feed',
        icon: <Radio className="w-4 h-4" />,
        onSelect: () => go('/aihot/feed'),
      },
      {
        id: 'nav-aihot-hot',
        group: 'AI 情报中心',
        title: '48h 热点榜',
        subtitle: '多源交叉验证的 48 小时事件时间线',
        keywords: 'aihot hot top10 热点榜 事件 时间线',
        badge: '/aihot/hot',
        icon: <Flame className="w-4 h-4" />,
        onSelect: () => go('/aihot/hot'),
      },
      {
        id: 'nav-aihot-topics',
        group: 'AI 情报中心',
        title: '主题追踪',
        subtitle: '按公司与模型 / 技术方向聚合追踪',
        keywords: 'aihot topics 主题 追踪 公司 openai anthropic deepseek agent',
        badge: '/aihot/topics',
        icon: <Hash className="w-4 h-4" />,
        onSelect: () => go('/aihot/topics'),
      },
      {
        id: 'nav-aihot-digest',
        group: 'AI 情报中心',
        title: 'AI 日报与周月报',
        subtitle: '每日精选简报与周期深度复盘',
        keywords: 'aihot digest daily weekly 日报 周报 月报',
        badge: '/aihot/digest',
        icon: <Newspaper className="w-4 h-4" />,
        onSelect: () => go('/aihot/digest'),
      },
      {
        id: 'nav-aihot-leaderboard',
        group: 'AI 情报中心',
        title: '模型榜对比',
        subtitle: '开源/闭源大模型评分、上下文与定价对比',
        keywords: 'aihot leaderboard model 模型榜 排行 对比 价格',
        badge: '/aihot/leaderboard',
        icon: <BarChart3 className="w-4 h-4" />,
        onSelect: () => go('/aihot/leaderboard'),
      },
      {
        id: 'nav-aihot-resets',
        group: 'AI 情报中心',
        title: '额度重置监控',
        subtitle: 'Codex / Antigravity / Claude / Grok 重置周期',
        keywords: 'aihot resets quota 额度 重置 监控',
        badge: '/aihot/resets',
        icon: <RefreshCw className="w-4 h-4" />,
        onSelect: () => go('/aihot/resets'),
      },
      {
        id: 'nav-home',
        group: '页面导航',
        title: '首页',
        subtitle: '返回博客首页概览',
        keywords: 'home index 首页',
        icon: <Home className="w-4 h-4" />,
        onSelect: () => go('/'),
      },
      {
        id: 'nav-articles',
        group: '页面导航',
        title: '全部文章',
        subtitle: '浏览原创技术文章与工程笔记',
        keywords: 'articles blog 文章 博客 目录',
        icon: <BookOpen className="w-4 h-4" />,
        onSelect: () => go('/articles'),
      },
      {
        id: 'nav-hotspots',
        group: '页面导航',
        title: 'AI 热点解读',
        subtitle: '每日精选 arXiv 论文与开源项目深度解读',
        keywords: 'hotspots paper arxiv 热点 论文 解读',
        icon: <TrendingUp className="w-4 h-4" />,
        onSelect: () => go('/hotspots'),
      },
      {
        id: 'nav-forum',
        group: '页面导航',
        title: '技术论坛',
        subtitle: '社区问答与技术讨论区',
        keywords: 'forum community 论坛 社区 讨论',
        icon: <MessageSquare className="w-4 h-4" />,
        onSelect: () => go('/forum'),
      },
      {
        id: 'nav-archives',
        group: '页面导航',
        title: '归档',
        subtitle: '按时间与主题回溯历史内容',
        keywords: 'archives timeline 归档 时间轴',
        icon: <Archive className="w-4 h-4" />,
        onSelect: () => go('/archives'),
      },
    ];
    return items;
  }, [go, handleCopyRss, handleOpenPoro, handleRandomRoam, isAdmin, onClose, randomBusy, theme, toggleTheme]);

  // 0.2ms 纯本地概念与公式即时直答卡（零网络等待，置顶于 FTS5 远程结果上方）
  const instantConcept = useMemo<GlossaryTerm | null>(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return null;
    const raw = trimmed.toLowerCase();
    const hits = searchGlossaryTerms({ query: trimmed });
    if (hits.length === 0) return null;
    const top = hits[0];
    const matchesIdentity =
      top.id.toLowerCase() === raw ||
      top.term.toLowerCase().includes(raw) ||
      top.zhName.toLowerCase().includes(raw) ||
      top.aliases.some((a) => a.toLowerCase().includes(raw));
    if (!matchesIdentity) return null;
    return top;
  }, [query]);

  // DevLog v6 高阶子透镜 0ms 深链直达命令
  const deepActionIcon = (id: string) => {
    if (id.startsWith('deep-deck')) return <GraduationCap className="w-4 h-4" />;
    if (id.startsWith('deep-calc')) return <Calculator className="w-4 h-4" />;
    if (id.startsWith('deep-inspector')) return <Microscope className="w-4 h-4" />;
    if (id.startsWith('deep-radar')) return <Radar className="w-4 h-4" />;
    if (id.startsWith('deep-benchmarks')) return <Gauge className="w-4 h-4" />;
    if (id.startsWith('deep-observatory')) return <Activity className="w-4 h-4" />;
    return <FolderKanban className="w-4 h-4" />;
  };

  const deepActions = useMemo<Array<{ preset: DeepActionPreset; item: PaletteItem }>>(() => {
    return DEEP_ACTION_PRESETS.map((preset) => ({
      preset,
      item: {
        id: preset.id,
        group: 'v6 子透镜直达',
        title: preset.title,
        subtitle: preset.subtitle,
        badge: preset.badge,
        keywords: preset.keywords,
        deepRoute: preset.path,
        icon: deepActionIcon(preset.id),
        onSelect: () => {
          const trimmedQuery = query.trim();
          if (trimmedQuery) {
            setRecentSearches(recordRecentSearch(trimmedQuery));
          }
          go(preset.path, {
            title: preset.title,
            type: 'page',
            category: preset.visitCategory,
          });
        },
      },
    }));
  }, [go, query]);

  // 合并所有结果项
  const allItems = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();

    const matchedQuick = quickActions.filter((item) =>
      fuzzyMatch(`${item.title} ${item.subtitle || ''} ${item.keywords || ''}`, trimmed),
    );

    if (!trimmed) {
      const visitItems: PaletteItem[] = recentVisits.map((v) => ({
        id: `recent-visit-${v.path}`,
        group: '最近浏览',
        title: v.title,
        subtitle: v.path,
        badge: v.category || visitTypeLabel(v.type),
        icon: visitTypeIcon(v.type),
        onSelect: () => go(v.path, { title: v.title, type: v.type, category: v.category }),
      }));

      const searchItems: PaletteItem[] = recentSearches.map((term) => ({
        id: `recent-search-${term}`,
        group: '最近搜索',
        title: term,
        subtitle: '点击立即重新执行全站 BM25 检索',
        badge: '历史查询',
        icon: <History className="w-4 h-4" />,
        onSelect: () => {
          setQuery(term);
          setActiveFacet('all');
          setActiveIndex(0);
          inputRef.current?.focus();
        },
      }));

      return [...visitItems, ...searchItems, ...matchedQuick, ...deepActions.map((d) => d.item)];
    }

    const matchedDeepActions: PaletteItem[] = deepActions
      .map((entry) => ({
        item: entry.item,
        score: scoreDeepActionMatch(entry.preset, trimmed),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);

    const rememberSearch = () => {
      setRecentSearches(recordRecentSearch(trimmed));
    };

    const articleItems: PaletteItem[] = remote.articles.map((a) => ({
      id: `article-${a.id}`,
      group: '★ 原创长文',
      title: a.title,
      subtitle: cleanSnippet(a.snippet) || a.summary,
      badge: a.category || '原创',
      isOriginal: true,
      titleHit: Boolean(a.title_hit),
      icon: <FileText className="w-4 h-4" />,
      onSelect: () => {
        rememberSearch();
        const target = a.url || `/articles/${a.slug || a.id}`;
        go(target, { title: a.title, type: 'article', category: a.category });
      },
    }));

    const hotspotItems: PaletteItem[] = remote.hotspots.map((h) => ({
      id: `hotspot-${h.id}`,
      group: '论文精读',
      title: h.title,
      subtitle: cleanSnippet(h.snippet) || h.summary,
      badge: h.primary_category || h.category || '热点',
      titleHit: Boolean(h.title_hit),
      icon: <TrendingUp className="w-4 h-4" />,
      onSelect: () => {
        rememberSearch();
        go(h.url || `/hotspots/${h.id}`, {
          title: h.title,
          type: 'hotspot',
          category: h.primary_category || h.category,
        });
      },
    }));

    const promptItems: PaletteItem[] = remote.prompts.map((p) => ({
      id: `prompt-${p.id}`,
      group: 'Prompt',
      title: p.title,
      subtitle: cleanSnippet(p.snippet) || p.description,
      badge: p.category,
      titleHit: Boolean(p.title_hit),
      icon: <Sparkles className="w-4 h-4" />,
      onSelect: () => {
        rememberSearch();
        go(p.url || `/prompts/${p.id}`, { title: p.title, type: 'prompt', category: p.category });
      },
    }));

    const threadItems: PaletteItem[] = remote.threads.map((t) => {
      const cleaned = cleanSnippet(t.snippet);
      const distinctSnippet = cleaned && cleaned !== t.title.trim() ? cleaned : undefined;
      return {
        id: `thread-${t.id}`,
        group: '极客论坛',
        title: t.title,
        subtitle: distinctSnippet || (t.category_name ? `版块：${t.category_name}` : undefined),
        badge: t.reply_count != null ? `${t.reply_count} 回复` : t.category_name || undefined,
        titleHit: Boolean(t.title_hit),
        icon: <MessageSquare className="w-4 h-4" />,
        onSelect: () => {
          rememberSearch();
          go(t.url || `/forum/threads/${t.id}`, { title: t.title, type: 'page', category: '论坛' });
        },
      };
    });

    if (activeFacet === 'article') return articleItems;
    if (activeFacet === 'hotspot') return hotspotItems;
    if (activeFacet === 'prompt') return promptItems;
    if (activeFacet === 'forum') return threadItems;

    const aiFeedMatches: PaletteItem[] = aiFeed
      .filter((entry) =>
        fuzzyMatch(
          `${entry.title} ${entry.originalTitle || ''} ${entry.summary || ''} ${entry.reason || ''} ${entry.sourceName || ''} ${entry.category || ''}`,
          trimmed,
        ),
      )
      .slice(0, 5)
      .map((entry) => ({
        id: `aifeed-${entry.id}`,
        group: 'AI 情报动态',
        title: entry.title,
        subtitle: entry.reason || entry.summary || entry.sourceName,
        badge: entry.aiScore != null ? `${entry.aiScore}分` : entry.sourceName || 'AIHOT',
        external: Boolean(entry.url),
        icon: <Compass className="w-4 h-4" />,
        onSelect: () => {
          rememberSearch();
          onClose();
          if (entry.url && /^https?:\/\//i.test(entry.url)) {
            window.open(entry.url, '_blank', 'noopener,noreferrer');
          } else {
            navigate('/aihot/feed');
          }
        },
      }));

    const askPoroItem: PaletteItem = {
      id: `ask-poro-${trimmed}`,
      group: 'AI 深度问答',
      title: `向小魄罗提问：「${trimmed}」`,
      subtitle: '唤起站内多跳 SAG2 检索与深度思考直接解答',
      badge: 'AI 伴读',
      icon: <Bot className="w-4 h-4" />,
      onSelect: () => {
        rememberSearch();
        handleOpenPoro(trimmed);
      },
    };

    return [
      ...matchedDeepActions,
      ...articleItems,
      ...hotspotItems,
      ...aiFeedMatches,
      ...promptItems,
      ...threadItems,
      ...matchedQuick,
      askPoroItem,
    ];
  }, [activeFacet, aiFeed, deepActions, go, handleOpenPoro, navigate, onClose, query, quickActions, recentSearches, recentVisits, remote]);

  // 分组渲染结构，同时记录扁平索引供键盘导航使用
  const grouped = useMemo(() => {
    const groups: Array<{ name: string; items: Array<PaletteItem & { flatIndex: number }> }> = [];
    const map = new Map<string, Array<PaletteItem & { flatIndex: number }>>();
    allItems.forEach((item, flatIndex) => {
      let bucket = map.get(item.group);
      if (!bucket) {
        bucket = [];
        map.set(item.group, bucket);
        groups.push({ name: item.group, items: bucket });
      }
      bucket.push({ ...item, flatIndex });
    });
    return groups;
  }, [allItems]);

  // 结果长度变化时矫正高亮索引
  useEffect(() => {
    setActiveIndex((prev) => {
      if (allItems.length === 0) return 0;
      return Math.min(prev, allItems.length - 1);
    });
  }, [allItems.length]);

  // 键盘上下移动时保持高亮项在视口内
  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-cmd-index="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  // 键盘导航
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab' && hasFacetResults) {
        event.preventDefault();
        setActiveFacet((prev) => {
          const idx = SEARCH_FACET_TABS.findIndex((t) => t.key === prev);
          const step = event.shiftKey ? -1 : 1;
          const nextIdx = (idx + step + SEARCH_FACET_TABS.length) % SEARCH_FACET_TABS.length;
          return SEARCH_FACET_TABS[nextIdx].key;
        });
        setActiveIndex(0);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (allItems.length > 0) {
          setActiveIndex((prev) => (prev + 1) % allItems.length);
        }
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (allItems.length > 0) {
          setActiveIndex((prev) => (prev - 1 + allItems.length) % allItems.length);
        }
        return;
      }
      if (event.key === 'Enter' && !event.isComposing) {
        const target = allItems[activeIndex];
        if (target) {
          event.preventDefault();
          target.onSelect();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeIndex, allItems, hasFacetResults, onClose, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[8vh] sm:px-4 sm:pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="全站命令与搜索面板"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Palette Window */}
      <div className="relative z-10 w-full max-w-2xl rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[82vh] sm:max-h-[76vh]">
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 sm:py-3.5 border-b border-slate-200/80 dark:border-slate-800">
          {searching ? (
            <Loader2 className="w-4 h-4 text-primary-500 animate-spin shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveFacet('all');
              setActiveIndex(0);
            }}
            placeholder="搜索文章、概念公式、v6 子透镜（PD / MTP / 证书 / 304 / ADR / 账单）或极客指令…"
            className="flex-1 min-w-0 bg-transparent text-base sm:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveFacet('all');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="清空搜索"
              className="p-1.5 sm:p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭搜索面板"
            className="sm:hidden shrink-0 px-2 py-1 rounded-md text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            取消
          </button>
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-medium text-slate-400 dark:text-slate-400">
            ESC
          </kbd>
        </div>

        {/* 四域分面即时筛选胶囊栏（有远程搜索命中时展示，支持点击或 Tab 秒切） */}
        {hasFacetResults && (
          <div
            data-testid="search-facets-bar"
            role="tablist"
            aria-label="搜索结果分域筛选"
            className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/50"
          >
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 py-0.5">
              {SEARCH_FACET_TABS.map((tab) => {
                const count = effectiveFacets[tab.key];
                const isSelected = activeFacet === tab.key;
                const activeClasses = tab.isOriginal
                  ? 'border-amber-300 dark:border-cyan-500/60 bg-gradient-to-r from-amber-50 via-amber-100/80 to-cyan-50 dark:from-amber-500/20 dark:via-cyan-500/20 dark:to-cyan-500/25 text-amber-900 dark:text-cyan-200 shadow-xs'
                  : 'border-slate-900 dark:border-primary-500/60 bg-slate-900 dark:bg-primary-500/20 text-white dark:text-primary-200 shadow-xs';
                const idleClasses = tab.isOriginal
                  ? 'border-amber-200/80 dark:border-amber-500/25 bg-amber-50/50 dark:bg-amber-500/5 text-amber-800 dark:text-amber-300 hover:border-amber-300 dark:hover:border-cyan-500/40'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100';
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`search-facet-${tab.key}`}
                    onClick={() => {
                      setActiveFacet(tab.key);
                      setActiveIndex(0);
                      inputRef.current?.focus();
                    }}
                    className={`inline-flex items-center gap-1 shrink-0 px-2.5 py-1 rounded-full border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                      isSelected ? activeClasses : idleClasses
                    } ${count === 0 && !isSelected ? 'opacity-60' : ''}`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`tabular-nums text-[10.5px] ${
                        isSelected
                          ? tab.isOriginal
                            ? 'text-amber-700 dark:text-cyan-300'
                            : 'text-white/80 dark:text-primary-300'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="hidden sm:inline-flex items-center gap-1 shrink-0 text-[10.5px] text-slate-400 dark:text-slate-500">
              <kbd className="px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-mono">
                Tab
              </kbd>
              切流
            </span>
          </div>
        )}

        {/* Results */}
        <div ref={listRef} className="flex-1 overflow-y-auto overflow-x-hidden py-2 px-1.5 sm:px-2 space-y-3">
          {/* ⚡ 0.2ms 本地概念公式即时直答卡（无需等待后端 FTS5 返回） */}
          {instantConcept && (() => {
            const clusterMeta = GLOSSARY_CLUSTER_MAP[instantConcept.cluster];
            return (
              <div
                data-testid="instant-concept-card"
                className="mx-1 rounded-xl border border-sky-200/90 dark:border-sky-500/35 bg-gradient-to-br from-sky-50/90 via-white to-slate-50/80 dark:from-sky-950/45 dark:via-slate-900/95 dark:to-slate-900/80 p-3 sm:p-3.5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-100/90 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/30 text-[10.5px] font-mono font-semibold shrink-0">
                      <Zap className="w-3 h-3" />
                      概念直答 · &lt;0.2ms
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] font-medium shrink-0 ${clusterMeta.badgeClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${clusterMeta.dotClass}`} />
                      {clusterMeta.shortLabel}
                    </span>
                  </div>
                  <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500 uppercase tracking-wider shrink-0">
                    {instantConcept.difficulty}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                  <span className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                    {instantConcept.term}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    {instantConcept.zhName}
                  </span>
                </div>

                <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {instantConcept.intuition}
                </p>

                <div className="mt-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-950/75 px-2.5 py-1.5 overflow-x-auto">
                  <code className="block text-[11.5px] font-mono text-sky-800 dark:text-sky-300 whitespace-nowrap">
                    {instantConcept.formula}
                  </code>
                </div>

                <div className="mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    复杂度：{instantConcept.complexity}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setRecentSearches(recordRecentSearch(query.trim()));
                        go(`/glossary?term=${encodeURIComponent(instantConcept.id)}`, {
                          title: `词典 · ${instantConcept.term}`,
                          type: 'page',
                          category: '概念词典',
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-sky-400 dark:hover:border-sky-500/60 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:text-sky-700 dark:hover:text-sky-300 transition-colors"
                    >
                      <BookA className="w-3 h-3" />
                      <span>查看词典</span>
                    </button>
                    {instantConcept.labLink && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecentSearches(recordRecentSearch(query.trim()));
                          go(instantConcept.labLink!.to, {
                            title: instantConcept.labLink!.label,
                            type: 'page',
                            category: '实验室',
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-sky-500 text-white hover:bg-slate-800 dark:hover:bg-sky-400 text-[11px] font-semibold transition-colors"
                      >
                        <FlaskConical className="w-3 h-3" />
                        <span>去 /lab 实验</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {grouped.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {searching
                  ? '正在检索全站内容...'
                  : activeFacet !== 'all' && hasFacetResults
                    ? `当前分域下暂无与「${query.trim()}」匹配的结果`
                    : `未找到与「${query.trim()}」匹配的结果`}
              </p>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                {activeFacet !== 'all' && hasFacetResults ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFacet('all');
                      setActiveIndex(0);
                      inputRef.current?.focus();
                    }}
                    className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
                  >
                    按 Tab 切换其他分域，或返回「全部 ({effectiveFacets.all})」
                  </button>
                ) : (
                  '尝试输入关键词如 DeepSeek、Agent、RAG、模型榜或切换主题'
                )}
              </p>
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.name}>
                <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {group.name}
                  </span>
                  <div className="flex items-center gap-2">
                    {group.name === '最近浏览' && (
                      <button
                        type="button"
                        onClick={() => {
                          clearRecentVisits();
                          setRecentVisits([]);
                        }}
                        className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 hover:text-rose-500 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>清空</span>
                      </button>
                    )}
                    {group.name === '最近搜索' && (
                      <button
                        type="button"
                        onClick={() => {
                          clearRecentSearches();
                          setRecentSearches([]);
                        }}
                        className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 hover:text-rose-500 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>清空</span>
                      </button>
                    )}
                    <span className="text-[11px] text-slate-400 dark:text-slate-600 tabular-nums">
                      {group.items.length}
                    </span>
                  </div>
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const isActive = item.flatIndex === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-cmd-index={item.flatIndex}
                        data-deep-route={item.deepRoute}
                        data-testid={item.deepRoute ? 'cmdk-deep-action' : undefined}
                        onMouseEnter={() => setActiveIndex(item.flatIndex)}
                        onClick={item.onSelect}
                        className={`w-full min-h-[44px] text-left px-2.5 py-2.5 sm:py-2 rounded-lg flex items-center gap-2.5 sm:gap-3 transition-colors duration-100 ${
                          isActive
                            ? 'bg-primary-50/90 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <span
                          className={`shrink-0 w-7 h-7 rounded-md border flex items-center justify-center ${
                            isActive
                              ? 'border-primary-200 dark:border-primary-500/30 bg-white dark:bg-slate-900 text-primary-600 dark:text-primary-400'
                              : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {item.icon}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                            <span className="text-sm font-medium truncate">{item.title}</span>
                            {item.isOriginal && (
                              <span
                                data-testid="original-article-badge"
                                className="inline-flex items-center gap-0.5 shrink-0 px-1.5 py-0.5 rounded-md border border-amber-300/85 dark:border-cyan-500/45 bg-gradient-to-r from-amber-50 via-amber-100/80 to-cyan-50 dark:from-amber-500/15 dark:via-cyan-500/15 dark:to-cyan-500/20 text-amber-800 dark:text-cyan-300 text-[10.5px] font-semibold tracking-tight whitespace-nowrap"
                              >
                                ★ 原创深文
                              </span>
                            )}
                            {item.external && (
                              <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                            )}
                          </div>
                          {item.subtitle && (
                            <p
                              className={`text-xs truncate mt-0.5 ${
                                isActive
                                  ? 'text-primary-600/80 dark:text-primary-300/80'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {item.subtitle}
                            </p>
                          )}
                        </div>
                        {item.badge && (
                          <span
                            className={`shrink-0 max-w-[92px] sm:max-w-[140px] truncate px-1.5 sm:px-2 py-0.5 rounded text-[11px] font-medium tabular-nums border ${
                              isActive
                                ? 'border-primary-200/80 dark:border-primary-500/30 bg-white/80 dark:bg-slate-900/80 text-primary-700 dark:text-primary-300'
                                : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
          <div className="hidden sm:flex items-center gap-3 shrink-0">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]">↑</kbd>
              <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]">↓</kbd>
              选择
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]">
                <CornerDownLeft className="w-2.5 h-2.5 inline" />
              </kbd>
              打开
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-mono">
                Tab
              </kbd>
              分域
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-mono">
                ?
              </kbd>
              快捷键
            </span>
          </div>
          <span className="tabular-nums truncate">BM25 倒排检索 · 0ms 子透镜直达 · 极客指令流</span>
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
