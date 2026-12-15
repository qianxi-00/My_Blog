import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  BarChart3,
  BookOpen,
  Compass,
  CornerDownLeft,
  ExternalLink,
  FileText,
  Flame,
  Hash,
  Home,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Moon,
  Newspaper,
  PenLine,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Terminal,
  TrendingUp,
  X,
} from 'lucide-react';
import api from '../api/config';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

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
  keywords?: string;
  external?: boolean;
  icon: React.ReactNode;
  onSelect: () => void;
}

interface RemoteResults {
  articles: Array<{ id: number; title: string; summary?: string; snippet?: string; category?: string }>;
  hotspots: Array<{ id: number; title: string; summary?: string; snippet?: string; primary_category?: string; category?: string; heat_score?: number }>;
  prompts: Array<{ id: number; title: string; description?: string; snippet?: string; category?: string }>;
  threads: Array<{ id: number; title: string; snippet?: string; category_name?: string | null; reply_count?: number }>;
}

const EMPTY_REMOTE: RemoteResults = {
  articles: [],
  hotspots: [],
  prompts: [],
  threads: [],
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
  // 多词空格拆分匹配
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((token) => target.includes(token))) {
    return true;
  }
  // 轻量字符子序列模糊匹配（仅限短英文/拼音缩写）
  if (q.length <= 16 && /^[a-z0-9-]+$/i.test(q)) {
    let pos = 0;
    for (let i = 0; i < target.length && pos < q.length; i += 1) {
      if (target[i] === q[pos]) pos += 1;
    }
    return pos === q.length;
  }
  return false;
};

const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { isAdmin } = useAuth();

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [remote, setRemote] = useState<RemoteResults>(EMPTY_REMOTE);
  const [aiFeed, setAiFeed] = useState<AiFeedEntry[]>([]);

  const go = useCallback(
    (path: string) => {
      onClose();
      navigate(path);
    },
    [navigate, onClose],
  );

  // 打开时聚焦输入框并懒拉一次 AIHOT 动态流
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setRemote(EMPTY_REMOTE);
    setActiveIndex(0);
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

  // 220ms 防抖单请求统一 BM25 倒排检索（GET /api/v1/search），仅当接口返回 404 时优雅回退旧 4 接口
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      reqSeqRef.current += 1;
      setRemote(EMPTY_REMOTE);
      setSearching(false);
      return;
    }

    setSearching(true);
    const seq = ++reqSeqRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        const res = await api.get('/search', {
          params: { q: trimmed, limit: 6 },
          signal: controller.signal,
        });
        if (seq !== reqSeqRef.current) return;
        const payload = res.data?.data ?? res.data ?? {};
        setRemote({
          articles: Array.isArray(payload.articles) ? payload.articles : [],
          hotspots: Array.isArray(payload.hotspots) ? payload.hotspots : [],
          prompts: Array.isArray(payload.prompts) ? payload.prompts : [],
          threads: Array.isArray(payload.threads) ? payload.threads : [],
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

          setRemote({
            articles: pickList(articlesRes),
            hotspots: pickList(hotspotsRes),
            prompts: pickList(promptsRes),
            threads: pickList(threadsRes),
          });
        } else {
          setRemote(EMPTY_REMOTE);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setSearching(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  // 快捷导航与动作
  const quickActions = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      {
        id: 'action-theme',
        group: '快捷操作',
        title: theme === 'dark' ? '切换到亮色主题' : '切换到暗色主题',
        subtitle: '立即切换全站外观配色',
        keywords: 'theme dark light 主题 暗黑 亮色 外观',
        icon: theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />,
        onSelect: () => {
          toggleTheme();
          onClose();
        },
      },
      {
        id: 'action-write',
        group: '快捷操作',
        title: '写文章',
        subtitle: '打开创作编辑器撰写新文章',
        keywords: 'write article post 写文章 创作 投稿',
        icon: <PenLine className="w-4 h-4" />,
        onSelect: () => go('/write'),
      },
      {
        id: 'action-forum-new',
        group: '快捷操作',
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
              group: '快捷操作',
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
        id: 'nav-prompts',
        group: '页面导航',
        title: '提示词库',
        subtitle: '高质量开发、写作与思考 Prompt 精选',
        keywords: 'prompts 提示词 库',
        icon: <Terminal className="w-4 h-4" />,
        onSelect: () => go('/prompts'),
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
  }, [go, isAdmin, onClose, theme, toggleTheme]);

  // 合并所有结果项
  const allItems = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();

    const matchedQuick = quickActions.filter((item) =>
      fuzzyMatch(`${item.title} ${item.subtitle || ''} ${item.keywords || ''}`, trimmed),
    );

    if (!trimmed) {
      return matchedQuick;
    }

    const articleItems: PaletteItem[] = remote.articles.map((a) => ({
      id: `article-${a.id}`,
      group: '文章',
      title: a.title,
      subtitle: cleanSnippet(a.snippet) || a.summary,
      badge: a.category || '文章',
      icon: <FileText className="w-4 h-4" />,
      onSelect: () => go(`/articles/${a.id}`),
    }));

    const hotspotItems: PaletteItem[] = remote.hotspots.map((h) => ({
      id: `hotspot-${h.id}`,
      group: 'AI 热点',
      title: h.title,
      subtitle: cleanSnippet(h.snippet) || h.summary,
      badge: h.primary_category || h.category || '热点',
      icon: <TrendingUp className="w-4 h-4" />,
      onSelect: () => go(`/hotspots/${h.id}`),
    }));

    const promptItems: PaletteItem[] = remote.prompts.map((p) => ({
      id: `prompt-${p.id}`,
      group: '提示词',
      title: p.title,
      subtitle: cleanSnippet(p.snippet) || p.description,
      badge: p.category,
      icon: <Sparkles className="w-4 h-4" />,
      onSelect: () => go(`/prompts/${p.id}`),
    }));

    const threadItems: PaletteItem[] = remote.threads.map((t) => {
      const cleaned = cleanSnippet(t.snippet);
      const distinctSnippet = cleaned && cleaned !== t.title.trim() ? cleaned : undefined;
      return {
        id: `thread-${t.id}`,
        group: '论坛讨论',
        title: t.title,
        subtitle: distinctSnippet || (t.category_name ? `版块：${t.category_name}` : undefined),
        badge: t.reply_count != null ? `${t.reply_count} 回复` : t.category_name || undefined,
        icon: <MessageSquare className="w-4 h-4" />,
        onSelect: () => go(`/forum/threads/${t.id}`),
      };
    });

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
          onClose();
          if (entry.url && /^https?:\/\//i.test(entry.url)) {
            window.open(entry.url, '_blank', 'noopener,noreferrer');
          } else {
            navigate('/aihot/feed');
          }
        },
      }));

    return [
      ...articleItems,
      ...hotspotItems,
      ...aiFeedMatches,
      ...promptItems,
      ...threadItems,
      ...matchedQuick,
    ];
  }, [aiFeed, go, navigate, onClose, query, quickActions, remote]);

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
  }, [activeIndex, allItems, onClose, open]);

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
              setActiveIndex(0);
            }}
            placeholder="搜索文章、热点、提示词、论坛或命令..."
            className="flex-1 min-w-0 bg-transparent text-base sm:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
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

        {/* Results */}
        <div ref={listRef} className="flex-1 overflow-y-auto overflow-x-hidden py-2 px-1.5 sm:px-2 space-y-3">
          {grouped.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {searching ? '正在检索全站内容...' : `未找到与「${query.trim()}」匹配的结果`}
              </p>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                尝试输入关键词如 DeepSeek、Agent、RAG、模型榜或切换主题
              </p>
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.name}>
                <div className="px-2.5 py-1 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {group.name}
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-600 tabular-nums">
                    {group.items.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const isActive = item.flatIndex === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-cmd-index={item.flatIndex}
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
                          <div className="flex items-center gap-1.5 sm:gap-2">
                            <span className="text-sm font-medium truncate">{item.title}</span>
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
          </div>
          <span className="tabular-nums truncate">全站倒排检索 · 文章 / 热点 / 情报 / 提示词 / 论坛</span>
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
