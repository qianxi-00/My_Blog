import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bookmark,
  Bot,
  Braces,
  Check,
  Copy,
  Download,
  FlaskConical,
  Flame,
  GitCompare,
  GitFork,
  Heart,
  Layers,
  Package,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Swords,
  Table2,
  ThumbsUp,
  Trash2,
  TrendingUp,
  Workflow,
  X,
} from 'lucide-react';
import { Button, EmptyState, Modal } from '../components/Shared';
import { CardSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  Prompt,
  PromptCategory,
  PromptPublicSort,
  PromptPublicStats,
  getPromptPublicStats,
  getPrompts,
  likePrompt,
  recordPromptUsage,
  submitPrompt,
  unlikePrompt,
} from '../api/prompts';
import { getMyBookmarks, toggleBookmark } from '../api/users';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_BOUNCE, SPRING_TABS, useMotion } from '../components/motion';
import {
  PromptFork,
  computePromptDiff,
  deletePromptFork,
  exportPromptForksJson,
  extractPromptVariables,
  normalizePromptContent,
  readPromptForks,
  stripMarkdownForPreview,
} from '../utils/promptTemplates';
import {
  PromptQualityReport,
  evaluatePromptQuality,
} from '../utils/promptChainEngine';
import {
  PlaybookPromptItem,
  compilePromptPlaybookBundle,
  triggerTextFileDownload,
} from '../utils/agentSkillCompiler';

const CATEGORIES: Array<PromptCategory | 'All'> = [
  'All',
  'Dev',
  'Writing',
  'Business',
  'Academic',
  'Thinking',
  'Growth',
  'Other',
];

const CATEGORY_LABELS: Record<PromptCategory | 'All', string> = {
  All: '全部',
  Dev: '开发工程',
  Writing: '写作表达',
  Business: '商业产品',
  Academic: '学术科研',
  Thinking: '思维框架',
  Growth: '个人成长',
  Other: '其他场景',
};

const SORT_OPTIONS: Array<{ value: PromptPublicSort; label: string }> = [
  { value: 'popular', label: '使用最多' },
  { value: 'latest', label: '最新优先' },
  { value: 'likes', label: '点赞最多' },
];

const LOCAL_FAV_KEY = 'prompt_favorites';

const readLocalFavorites = (): number[] => {
  try {
    const raw = localStorage.getItem(LOCAL_FAV_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number') : [];
  } catch {
    return [];
  }
};

const readLocalLikedSet = (items: Prompt[]): Set<number> => {
  const set = new Set<number>();
  for (const item of items) {
    try {
      if (localStorage.getItem(`liked_prompt_${item.id}`) === 'true') {
        set.add(item.id);
      }
    } catch {
      // ignore storage error
    }
  }
  return set;
};

const PromptLibrary: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<PromptCategory | 'All'>('All');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalResultCount, setTotalResultCount] = useState(0);

  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortMode, setSortMode] = useState<PromptPublicSort>('popular');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [forksOnly, setForksOnly] = useState(false);
  const [forks, setForks] = useState<PromptFork[]>(() => readPromptForks());
  const [diffFork, setDiffFork] = useState<PromptFork | null>(null);
  const [copiedForkId, setCopiedForkId] = useState<string | null>(null);

  // 全库真实统计 + 热榜 Top 5
  const [publicStats, setPublicStats] = useState<PromptPublicStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [topPrompts, setTopPrompts] = useState<Prompt[]>([]);
  const [quickPrompt, setQuickPrompt] = useState<Prompt | null>(null);

  // 收藏（登录云端同步 / 游客本地回退）与点赞状态
  const [favoriteIds, setFavoriteIds] = useState<number[]>(() => readLocalFavorites());
  const [bookmarkBusyId, setBookmarkBusyId] = useState<number | null>(null);
  const [likedIds, setLikedIds] = useState<Set<number>>(() => new Set());
  const [likeBusyId, setLikeBusyId] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // 提交新提示词弹窗
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitForm, setSubmitForm] = useState({
    title: '',
    description: '',
    content: '',
    category: 'Dev' as PromptCategory,
  });
  const [submitting, setSubmitting] = useState(false);

  // 拉取全库统计与精选热榜 Top 5
  const loadStatsAndTop = useCallback(async () => {
    setStatsLoading(true);
    try {
      const [stats, topRes] = await Promise.all([
        getPromptPublicStats(),
        getPrompts({ page: 1, page_size: 5, sort: 'popular' }),
      ]);
      setPublicStats(stats);
      const topList = Array.isArray(topRes?.data) ? topRes.data : [];
      setTopPrompts(topList);
      setQuickPrompt((prev) => prev || topList[0] || null);
    } catch {
      // ignore non-critical sidebar stats error
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    const prev = document.title;
    document.title = 'Prompt 提示词工作台 · DevLog';
    return () => {
      document.title = prev;
    };
  }, []);

  useEffect(() => {
    void loadStatsAndTop();
  }, [loadStatsAndTop]);

  // 同步本地 Fork 派生仓（跨页返回或跨标签保存时自动刷新）
  useEffect(() => {
    const syncForks = () => setForks(readPromptForks());
    window.addEventListener('focus', syncForks);
    window.addEventListener('storage', syncForks);
    return () => {
      window.removeEventListener('focus', syncForks);
      window.removeEventListener('storage', syncForks);
    };
  }, []);

  // 同步云端/本地书签收藏
  useEffect(() => {
    let active = true;
    const syncBookmarks = async () => {
      if (!isAuthenticated) {
        setFavoriteIds(readLocalFavorites());
        return;
      }
      try {
        const res = await getMyBookmarks({ target_type: 'prompt', page: 1, page_size: 100 });
        if (!active) return;
        const ids = Array.isArray(res?.data) ? res.data.map((item) => item.target_id) : [];
        setFavoriteIds(ids);
      } catch {
        if (active) setFavoriteIds(readLocalFavorites());
      }
    };
    void syncBookmarks();
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  // 拉取服务端分页列表（真实 search + sort + category）
  useEffect(() => {
    let active = true;
    const fetchPrompts = async () => {
      setLoading(true);
      try {
        const params: {
          page: number;
          page_size: number;
          category?: PromptCategory;
          search?: string;
          sort: PromptPublicSort;
        } = {
          page,
          page_size: 20,
          sort: sortMode,
        };
        if (filter !== 'All') {
          params.category = filter;
        }
        if (searchTerm) {
          params.search = searchTerm;
        }
        const response = await getPrompts(params);
        if (!active) return;
        const items = Array.isArray(response?.data) ? response.data : [];
        setPrompts(items);
        setTotalPages(Math.max(1, response?.total_pages || 1));
        setTotalResultCount(Number(response?.total ?? items.length));
        setLikedIds(readLocalLikedSet(items));
        setQuickPrompt((prev) => prev || items[0] || null);
      } catch (error) {
        if (active) {
          showToast(errorText(error, '获取提示词列表失败'), 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchPrompts();
    return () => {
      active = false;
    };
  }, [page, filter, searchTerm, sortMode, showToast]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const visiblePrompts = useMemo(() => {
    if (!favoritesOnly) return prompts;
    return prompts.filter((item) => favoriteSet.has(item.id));
  }, [prompts, favoritesOnly, favoriteSet]);

  const categoryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of publicStats?.categories || []) {
      map.set(item.name, item.count);
    }
    return map;
  }, [publicStats]);

  // 自动隐藏全库计数为 0 的空分类 Tab（除非当前主动选中）
  const visibleCategories = useMemo(() => {
    return CATEGORIES.filter((cat) => {
      if (cat === 'All' || filter === cat) return true;
      if (!publicStats || publicStats.total <= 0) return true;
      return (categoryCountMap.get(cat) ?? 0) > 0;
    });
  }, [filter, publicStats, categoryCountMap]);

  const activeCategoryCount = useMemo(() => {
    if (!publicStats || publicStats.total <= 0) return CATEGORIES.length - 1;
    const nonEmpty = CATEGORIES.filter((c) => c !== 'All' && (categoryCountMap.get(c) ?? 0) > 0).length;
    return nonEmpty > 0 ? nonEmpty : CATEGORIES.length - 1;
  }, [publicStats, categoryCountMap]);

  // 过滤本地派生仓视图
  const visibleForks = useMemo(() => {
    const kw = searchTerm.trim().toLowerCase();
    return forks.filter((fork) => {
      if (filter !== 'All' && fork.sourceCategory !== filter) return false;
      if (!kw) return true;
      return (
        fork.title.toLowerCase().includes(kw) ||
        fork.sourceTitle.toLowerCase().includes(kw) ||
        fork.content.toLowerCase().includes(kw) ||
        (fork.note || '').toLowerCase().includes(kw)
      );
    });
  }, [forks, filter, searchTerm]);

  const activeForkDiff = useMemo(
    () => (diffFork ? computePromptDiff(diffFork.sourceContent, diffFork.content) : null),
    [diffFork],
  );

  // 缓存每条 Prompt 解析出的变量数与 0ms 五维结构质量分，避免重复扫描
  const variableCountMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of prompts) {
      map.set(p.id, extractPromptVariables(p.content).length);
    }
    for (const p of topPrompts) {
      if (!map.has(p.id)) {
        map.set(p.id, extractPromptVariables(p.content).length);
      }
    }
    return map;
  }, [prompts, topPrompts]);

  const qualityReportMap = useMemo(() => {
    const map = new Map<number, PromptQualityReport>();
    for (const p of prompts) {
      map.set(p.id, evaluatePromptQuality(p.content));
    }
    for (const p of topPrompts) {
      if (!map.has(p.id)) {
        map.set(p.id, evaluatePromptQuality(p.content));
      }
    }
    return map;
  }, [prompts, topPrompts]);

  const submitFormVars = useMemo(
    () => extractPromptVariables(submitForm.content),
    [submitForm.content],
  );

  const submitFormQuality = useMemo(
    () => evaluatePromptQuality(submitForm.content),
    [submitForm.content],
  );

  const kpiTotal = publicStats && publicStats.total > 0 ? publicStats.total : totalResultCount;
  const kpiUses =
    publicStats && publicStats.total > 0
      ? publicStats.total_uses
      : prompts.reduce((sum, item) => sum + (item.use_count || 0), 0);
  const kpiLikes =
    publicStats && publicStats.total > 0
      ? publicStats.total_likes
      : prompts.reduce((sum, item) => sum + (item.like_count || 0), 0);

  const handleApplySearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchTerm(searchInput.trim());
    setPage(1);
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setSearchTerm('');
    setPage(1);
  };

  const handleToggleBookmark = async (promptId: number) => {
    if (bookmarkBusyId === promptId) return;
    const wasBookmarked = favoriteSet.has(promptId);

    if (!isAuthenticated) {
      setFavoriteIds((prev) => {
        const next = wasBookmarked ? prev.filter((id) => id !== promptId) : [...prev, promptId];
        try {
          localStorage.setItem(LOCAL_FAV_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      showToast(wasBookmarked ? '已移出本地收藏' : '已加入本地收藏（登录后自动云端同步）', 'info');
      return;
    }

    // 登录态：乐观更新 + 云端同步
    setBookmarkBusyId(promptId);
    setFavoriteIds((prev) =>
      wasBookmarked ? prev.filter((id) => id !== promptId) : [...prev, promptId],
    );
    try {
      const res = await toggleBookmark('prompt', promptId);
      setFavoriteIds((prev) => {
        const exists = prev.includes(promptId);
        if (res.bookmarked && !exists) return [...prev, promptId];
        if (!res.bookmarked && exists) return prev.filter((id) => id !== promptId);
        return prev;
      });
      showToast(res.bookmarked ? '已收藏到云端书签' : '已取消云端收藏', 'success');
    } catch (error) {
      // 回滚
      setFavoriteIds((prev) =>
        wasBookmarked ? [...prev, promptId] : prev.filter((id) => id !== promptId),
      );
      showToast(errorText(error, '收藏同步失败'), 'error');
    } finally {
      setBookmarkBusyId(null);
    }
  };

  const handleToggleLike = async (prompt: Prompt) => {
    if (likeBusyId === prompt.id) return;
    const isLiked = likedIds.has(prompt.id);
    setLikeBusyId(prompt.id);

    try {
      if (isLiked) {
        const res = await unlikePrompt(prompt.id);
        try {
          localStorage.removeItem(`liked_prompt_${prompt.id}`);
        } catch {
          // ignore
        }
        setLikedIds((prev) => {
          const next = new Set(prev);
          next.delete(prompt.id);
          return next;
        });
        const nextCount = typeof res?.like_count === 'number' ? res.like_count : Math.max(0, (prompt.like_count || 0) - 1);
        setPrompts((prev) => prev.map((p) => (p.id === prompt.id ? { ...p, like_count: nextCount } : p)));
        setPublicStats((prev) => (prev ? { ...prev, total_likes: Math.max(0, prev.total_likes - 1) } : prev));
        showToast('已取消点赞', 'info');
      } else {
        const res = await likePrompt(prompt.id);
        try {
          localStorage.setItem(`liked_prompt_${prompt.id}`, 'true');
        } catch {
          // ignore
        }
        setLikedIds((prev) => new Set(prev).add(prompt.id));
        const nextCount = typeof res?.like_count === 'number' ? res.like_count : (prompt.like_count || 0) + 1;
        setPrompts((prev) => prev.map((p) => (p.id === prompt.id ? { ...p, like_count: nextCount } : p)));
        setPublicStats((prev) => (prev ? { ...prev, total_likes: prev.total_likes + 1 } : prev));
        showToast('已点赞', 'success');
      }
    } catch (error) {
      showToast(errorText(error, '操作失败'), 'error');
    } finally {
      setLikeBusyId(null);
    }
  };

  const handleCopyPrompt = async (prompt: Prompt) => {
    const ok = await copyToClipboard(normalizePromptContent(prompt.content));
    if (!ok) {
      showToast('复制失败，请进入详情页手动复制', 'error');
      return;
    }
    setCopiedId(prompt.id);
    showToast('已复制 Prompt 内容', 'success');
    setPrompts((prev) =>
      prev.map((p) => (p.id === prompt.id ? { ...p, use_count: (p.use_count || 0) + 1 } : p)),
    );
    setPublicStats((prev) => (prev ? { ...prev, total_uses: prev.total_uses + 1 } : prev));
    recordPromptUsage(prompt.id).catch(() => {});
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === prompt.id ? null : curr));
    }, 1800);
  };

  const handleAskPoro = (prompt: Prompt) => {
    window.dispatchEvent(
      new CustomEvent('poro-ask', {
        detail: { question: normalizePromptContent(prompt.content) },
      }),
    );
    showToast(`已将「${prompt.title}」带入小魄罗对话`, 'info');
  };

  const handleOpenSubmit = () => {
    if (!isAuthenticated) {
      showToast('投稿前请先登录账号', 'info');
      navigate('/login');
      return;
    }
    setShowSubmitModal(true);
  };

  const handleSubmitFromFork = (fork: PromptFork) => {
    const validCat = CATEGORIES.includes(fork.sourceCategory as PromptCategory) && fork.sourceCategory !== 'All'
      ? (fork.sourceCategory as PromptCategory)
      : 'Dev';
    setSubmitForm({
      title: fork.title,
      description:
        fork.description ||
        `基于「${fork.sourceTitle}」定制改写${fork.note ? `（${fork.note}）` : ''}`,
      content: fork.content,
      category: validCat,
    });
    if (!isAuthenticated) {
      showToast('投稿前请先登录账号，登录后可提交你的派生版本', 'info');
      navigate('/login');
      return;
    }
    setShowSubmitModal(true);
  };

  const handleCopyFork = async (fork: PromptFork) => {
    const ok = await copyToClipboard(fork.content);
    if (!ok) {
      showToast('复制失败，请进入竞技场手动复制', 'error');
      return;
    }
    setCopiedForkId(fork.id);
    showToast('已复制派生版 Prompt', 'success');
    window.setTimeout(() => {
      setCopiedForkId((curr) => (curr === fork.id ? null : curr));
    }, 1800);
  };

  const handleDeleteFork = (fork: PromptFork) => {
    const next = deletePromptFork(fork.id);
    setForks(next);
    if (diffFork?.id === fork.id) setDiffFork(null);
    showToast(`已移除派生版本「${fork.title}」`, 'info');
  };

  const handleExportForksJson = () => {
    if (forks.length === 0) {
      showToast('暂无可导出的本地派生版本', 'info');
      return;
    }
    const json = exportPromptForksJson(forks);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    a.href = url;
    a.download = `prompt-forks-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${forks.length} 条派生版本 JSON 备份`, 'success');
  };

  const handleSubmitPrompt = async () => {
    if (!isAuthenticated) {
      showToast('投稿需要先登录（登录后可在个人中心管理自己的提示词）', 'info');
      navigate('/login');
      return;
    }
    if (!submitForm.title.trim() || !submitForm.content.trim()) {
      showToast('请填写提示词标题和完整内容', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await submitPrompt({
        title: submitForm.title.trim(),
        description: submitForm.description.trim() || undefined,
        content: submitForm.content.trim(),
        category: submitForm.category,
      });
      showToast('提交成功，已进入审核队列，可在个人中心跟踪进度', 'success');
      setShowSubmitModal(false);
      setSubmitForm({ title: '', description: '', content: '', category: 'Dev' });
    } catch (error) {
      showToast(errorText(error, '提交失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const quickPromptVars = useMemo(
    () => (quickPrompt ? extractPromptVariables(quickPrompt.content) : []),
    [quickPrompt],
  );

  const exportablePlaybookItems = useMemo<PlaybookPromptItem[]>(() => {
    if (forksOnly) {
      return visibleForks.map((fork) => ({
        id: fork.id,
        title: fork.title,
        description: fork.description || `基于「${fork.sourceTitle}」定制派生`,
        category: fork.sourceCategory,
        content: fork.content,
        variables: fork.variables,
        source: 'my-forks',
        isFork: true,
        forkNote: fork.note,
      }));
    }
    return visiblePrompts.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
      category: item.category,
      content: item.content,
      source: item.source,
      useCount: item.use_count,
      likeCount: item.like_count,
    }));
  }, [forksOnly, visibleForks, visiblePrompts]);

  const playbookScopeLabel = useMemo(() => {
    if (forksOnly) return '我的派生仓';
    if (favoritesOnly) return '我的收藏';
    return filter === 'All' ? '全库筛选' : CATEGORY_LABELS[filter];
  }, [forksOnly, favoritesOnly, filter]);

  const handleExportAgentPlaybook = (format: 'md' | 'json' = 'md') => {
    if (exportablePlaybookItems.length === 0) {
      showToast('当前筛选结果为空，暂无可导出的 Agent 技能', 'info');
      return;
    }
    const bundle = compilePromptPlaybookBundle(exportablePlaybookItems, {
      scopeLabel: playbookScopeLabel,
      searchTerm,
    });
    if (format === 'json') {
      triggerTextFileDownload(bundle.json, bundle.filenameJson, 'application/json;charset=utf-8');
      showToast(`已导出 ${bundle.count} 条 Agent 技能 JSON 资产包`, 'success');
      return;
    }
    triggerTextFileDownload(bundle.markdown, bundle.filenameMd, 'text/markdown;charset=utf-8');
    showToast(`已导出《${bundle.title}》（${bundle.count} 条技能）`, 'success');
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      {/* ===== 顶部 Hero & 4 张真实全库 KPI ===== */}
      <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-mono font-semibold tracking-wider text-slate-600 dark:text-slate-300 uppercase">
              <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>PROMPT WORKBENCH</span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
              AI 提示词工作台
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              工程化精选 Prompt 工作台 4.0——内置 0ms 五维结构评分仪、多步 {'{{prev_output}}'} 链式流式管道、批量变量测试集矩阵、双路 A/B 竞技场、本地 Fork 派生仓与 4 语言 SDK 代码生成。
            </p>
          </div>

          <button
            type="button"
            onClick={handleOpenSubmit}
            className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>提交新提示词</span>
          </button>
        </div>

        {/* 4 张全库真实 KPI 卡片 */}
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>全库精选</span>
              <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {statsLoading && !publicStats ? '—' : <RollingNumber value={kpiTotal} />}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
              覆盖 {activeCategoryCount} 大工程与创作场景
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>累计使用</span>
              <Flame className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {statsLoading && !publicStats ? '—' : (kpiUses >= 1000 ? formatCompactNumber(kpiUses) : <RollingNumber value={kpiUses} />)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
              复制与实验室调用统计
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>累计点赞</span>
              <ThumbsUp className="w-3.5 h-3.5 text-rose-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {statsLoading && !publicStats ? '—' : (kpiLikes >= 1000 ? formatCompactNumber(kpiLikes) : <RollingNumber value={kpiLikes} />)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
              社区真实认可度
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>我的收藏</span>
              <Bookmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              <RollingNumber value={favoriteIds.length} />
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
              {isAuthenticated ? '云端书签同步' : '本地收藏'}
              {forks.length > 0 ? ` · ${forks.length} 个本地派生` : ''}
            </div>
          </div>
        </div>
      </header>

      {/* ===== 搜索、排序与 7 大分类筛选栏 ===== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
        <form onSubmit={handleApplySearch} className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索标题、描述或提示词模板内容…"
              className="w-full h-10 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-10 pr-9 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-sky-500 dark:focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-colors"
            />
            {searchInput && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="清除搜索"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 排序切换 */}
            <div className="inline-flex rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-0.5 shrink-0">
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setSortMode(opt.value);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    sortMode === opt.value
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* 只看收藏 */}
            <button
              type="button"
              onClick={() => {
                setFavoritesOnly((v) => !v);
                setForksOnly(false);
                setPage(1);
              }}
              className={`h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                favoritesOnly
                  ? 'border-sky-300 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-current' : ''}`} />
              <span>只看收藏</span>
              {favoriteIds.length > 0 && (
                <span className="tabular-nums text-[11px] opacity-80">({favoriteIds.length})</span>
              )}
            </button>

            {/* 🍴 我的派生仓（My Forks） */}
            <button
              type="button"
              onClick={() => {
                setForksOnly((v) => !v);
                setFavoritesOnly(false);
                setPage(1);
              }}
              className={`h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                forksOnly
                  ? 'border-violet-300 dark:border-violet-500/40 bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <GitFork className="w-3.5 h-3.5" />
              <span>我的派生仓</span>
              {forks.length > 0 && (
                <span className="tabular-nums text-[11px] opacity-80">({forks.length})</span>
              )}
            </button>

            <button
              type="submit"
              className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors shrink-0"
            >
              搜索
            </button>
          </div>
        </form>

        {/* 分类 Chips（带全库真实计数，计数为 0 且未选中时自动隐藏） */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide">
          {visibleCategories.map((cat) => {
            const count = cat === 'All' ? publicStats?.total : categoryCountMap.get(cat);
            const isActive = filter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setFilter(cat);
                  setPage(1);
                }}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {isActive && (
                  <m.span layoutId={allowSpringLayout ? 'prompt-lib-cat' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-[7px] bg-slate-900 dark:bg-slate-100" />
                )}
                <span className="relative z-10">{CATEGORY_LABELS[cat]}</span>
                {typeof count === 'number' && count > 0 && (
                  <span
                    className={`relative z-10 text-[11px] tabular-nums ${
                      isActive
                        ? 'text-slate-300 dark:text-slate-600'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
          {searchTerm && (
            <button
              type="button"
              onClick={handleClearSearch}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-xs font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0"
            >
              <span>关键词：{searchTerm}</span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </section>

      {/* ===== 主体：左侧提示词卡片流 + 右侧精选热榜 & 快捷试跑 ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左侧卡片网格 */}
        <div className="lg:col-span-8 min-w-0 space-y-4">
          {/* 当前结果栏 */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {forksOnly ? '我的派生仓 (My Forks)' : favoritesOnly ? '我的收藏' : CATEGORY_LABELS[filter]}
              {searchTerm ? ` · “${searchTerm}”` : ''}
              <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
              <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                {forksOnly
                  ? `${visibleForks.length} 个派生版本`
                  : `${favoritesOnly ? visiblePrompts.length : totalResultCount} 条模板`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="export-agent-playbook-md"
                onClick={() => handleExportAgentPlaybook('md')}
                disabled={exportablePlaybookItems.length === 0}
                title="将当前筛选或收藏的提示词一键打包导出为《2026 团队 AI Agent 提示词与技能手册 (.md)》"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-500/20 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                <Package className="w-3.5 h-3.5" />
                <span>导出当前筛选集 Agent 手册 (.md)</span>
                {exportablePlaybookItems.length > 0 && (
                  <span className="tabular-nums text-[11px] opacity-80">
                    ({exportablePlaybookItems.length})
                  </span>
                )}
              </button>
              <button
                type="button"
                data-testid="export-agent-playbook-json"
                onClick={() => handleExportAgentPlaybook('json')}
                disabled={exportablePlaybookItems.length === 0}
                title="导出包含 SKILL.md、Cursor .mdc 与 MCP Prompt JSON 的结构化资产包"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON 资产包</span>
              </button>
              {forksOnly && (
                <>
                  <button
                    type="button"
                    onClick={handleExportForksJson}
                    disabled={forks.length === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 disabled:opacity-40 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>导出 Fork 备份</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setForksOnly(false)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    返回模板库
                  </button>
                </>
              )}
            </div>
          </div>

          {forksOnly ? (
            visibleForks.length === 0 ? (
              <EmptyState
                icon={<GitFork className="w-5 h-5" />}
                title={forks.length === 0 ? '派生仓还是空的' : '没有匹配的派生版本'}
                description={
                  forks.length === 0
                    ? '进入任意提示词详情页切换「⚔️ A/B 竞技场」，改写或用 AI 润色后点击「采纳 B 版保存至我的 Fork」，即可沉淀你的个人定制版。'
                    : '尝试清空关键词或切换分类筛选。'
                }
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setForksOnly(false);
                      setFilter('All');
                      setSearchInput('');
                      setSearchTerm('');
                    }}
                  >
                    浏览全部模板
                  </Button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleForks.map((fork) => {
                  const isCopied = copiedForkId === fork.id;
                  const cleanForkPreview = stripMarkdownForPreview(fork.content);
                  const catLabel =
                    CATEGORY_LABELS[fork.sourceCategory as PromptCategory] || fork.sourceCategory;
                  return (
                    <SpotlightCard
                      as="article"
                      key={fork.id}
                      className="group flex flex-col rounded-2xl border border-violet-200/70 dark:border-violet-500/25 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-violet-300 dark:hover:border-violet-500/45 transition-colors min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-200/80 dark:border-violet-500/30">
                            <GitFork className="w-3 h-3" />
                            <span>Fork #{fork.sourcePromptId}</span>
                          </span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80">
                            {catLabel}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteFork(fork)}
                          title="删除此派生版本"
                          aria-label="删除此派生版本"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <h3 className="text-base font-semibold text-slate-900 dark:text-white line-clamp-1">
                        {fork.title}
                      </h3>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                        派生自：{fork.sourceTitle}
                        {fork.note ? ` · ${fork.note}` : ''}
                      </p>

                      <div className="mt-3 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line line-clamp-3 break-words">
                        {cleanForkPreview || fork.content}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        <span>更新于 {new Date(fork.updatedAt).toLocaleDateString('zh-CN')}</span>
                        <span>{fork.content.length} 字符</span>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setDiffFork(fork)}
                          className="flex-1 min-w-[88px] inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                        >
                          <GitCompare className="w-3.5 h-3.5 text-violet-500" />
                          <span>对比原版</span>
                        </button>
                        <Link
                          to={`/prompts/${fork.sourcePromptId}?mode=arena&fork=${encodeURIComponent(fork.id)}`}
                          className="flex-1 min-w-[92px] inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 transition-colors whitespace-nowrap"
                        >
                          <Swords className="w-3.5 h-3.5" />
                          <span>A/B 竞技场</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleSubmitFromFork(fork)}
                          title="将此派生版一键投稿至社区"
                          className="inline-flex items-center justify-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100/70 dark:hover:bg-sky-500/20 transition-colors whitespace-nowrap"
                        >
                          <Send className="w-3 h-3" />
                          <span>投稿</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyFork(fork)}
                          title="复制派生版内容"
                          className="inline-flex items-center justify-center h-8 px-2 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </SpotlightCard>
                  );
                })}
              </div>
            )
          ) : loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <CardSkeleton key={idx} />
              ))}
            </div>
          ) : visiblePrompts.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="w-5 h-5" />}
              title={favoritesOnly ? '当前页暂无已收藏的提示词' : '没有找到匹配的提示词'}
              description={
                favoritesOnly
                  ? '点击任意提示词卡片上的书签图标即可加入收藏。'
                  : '尝试切换其他分类或调整关键词，也可以提交一条你的精选 Prompt。'
              }
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {(searchTerm || filter !== 'All' || favoritesOnly) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setFilter('All');
                        setSearchInput('');
                        setSearchTerm('');
                        setFavoritesOnly(false);
                        setPage(1);
                      }}
                    >
                      重置筛选
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={handleOpenSubmit}>
                    提交新提示词
                  </Button>
                </div>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visiblePrompts.map((prompt) => {
                const varCount = variableCountMap.get(prompt.id) || 0;
                const quality = qualityReportMap.get(prompt.id);
                const isBookmarked = favoriteSet.has(prompt.id);
                const isLiked = likedIds.has(prompt.id);
                const isCopied = copiedId === prompt.id;

                return (
                  <SpotlightCard
                    as="article"
                    key={prompt.id}
                    className="cv-auto group flex flex-col rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors min-w-0"
                  >
                    {/* 顶部标签行 */}
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80">
                          {CATEGORY_LABELS[prompt.category] || prompt.category}
                        </span>
                        {varCount > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                            <Braces className="w-3 h-3" />
                            <span>含 {varCount} 个变量</span>
                          </span>
                        )}
                        {quality && (
                          <span
                            title={`0ms 五维工程结构分：${quality.totalScore}/100（${quality.gradeLabel}）`}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tabular-nums border ${
                              quality.totalScore >= 72
                                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-500/25'
                                : quality.totalScore >= 55
                                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-500/25'
                                  : 'bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-slate-200/70 dark:border-slate-800'
                            }`}
                          >
                            <ShieldCheck className="w-3 h-3" />
                            <span>
                              {quality.totalScore}·{quality.grade}
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleToggleBookmark(prompt.id)}
                          disabled={bookmarkBusyId === prompt.id}
                          title={isBookmarked ? '取消收藏' : '收藏'}
                          aria-label={isBookmarked ? '取消收藏' : '收藏'}
                          className={`p-1.5 rounded-lg border transition-colors ${
                            isBookmarked
                              ? 'border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400'
                              : 'border-transparent text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleLike(prompt)}
                          disabled={likeBusyId === prompt.id}
                          title={isLiked ? '取消点赞' : '点赞'}
                          aria-label={isLiked ? '取消点赞' : '点赞'}
                          className={`p-1.5 rounded-lg border transition-colors ${
                            isLiked
                              ? 'border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : 'border-transparent text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {/* 标题与描述 */}
                    <Link
                      to={`/prompts/${prompt.id}`}
                      className="text-base font-semibold text-slate-900 dark:text-white group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1"
                    >
                      {prompt.title}
                    </Link>
                    {prompt.description && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {stripMarkdownForPreview(prompt.description) || prompt.description}
                      </p>
                    )}

                    {/* 社论级纯文本摘要预览（剥离 ## / ### / ** 等 Markdown 裸符号） */}
                    <div className="mt-3 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line line-clamp-3 break-words">
                      {stripMarkdownForPreview(prompt.content)}
                    </div>

                    {/* 使用/点赞计数 */}
                    <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <Copy className="w-3 h-3" />
                          {formatCompactNumber(prompt.use_count || 0)} 次使用
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Heart className={`w-3 h-3 ${isLiked ? 'fill-rose-500 text-rose-500' : ''}`} />
                          {formatCompactNumber(prompt.like_count || 0)} 赞
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setQuickPrompt(prompt)}
                        className="hidden lg:inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                      >
                        选入右侧预览
                      </button>
                    </div>

                    {/* 底部操作区（390px 友好折行） */}
                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
                      <m.button
                        type="button"
                        whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                        onClick={() => void handleCopyPrompt(prompt)}
                        className={`flex-1 min-w-[84px] inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                          isCopied
                            ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 shadow-[0_0_0_2px_rgba(16,185,129,0.14)]'
                            : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <m.span key={isCopied ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                          {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        </m.span>
                        <span>{isCopied ? '已复制' : '复制'}</span>
                      </m.button>

                      <Link
                        to={`/prompts/${prompt.id}`}
                        className="flex-1 min-w-[106px] inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 transition-colors whitespace-nowrap"
                      >
                        <FlaskConical className="w-3.5 h-3.5" />
                        <span>详情 & 实验室</span>
                      </Link>

                      <button
                        type="button"
                        onClick={() => handleAskPoro(prompt)}
                        title="带入小魄罗直接对话"
                        className="inline-flex items-center justify-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100/70 dark:hover:bg-sky-500/20 transition-colors whitespace-nowrap"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>问小魄罗</span>
                      </button>
                    </div>
                  </SpotlightCard>
                );
              })}
            </div>
          )}

          {/* 分页 */}
          {totalPages > 1 && !favoritesOnly && !forksOnly && (
            <div className="flex items-center justify-center gap-2 pt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPage((p) => Math.max(1, p - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                disabled={page === 1}
              >
                上一页
              </Button>
              <span className="px-3 text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPage((p) => Math.min(totalPages, p + 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                disabled={page === totalPages}
              >
                下一页
              </Button>
            </div>
          )}
        </div>

        {/* 右侧边栏：精选热榜 Top 5 + 快捷试跑入口卡片 */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-4 min-w-0">
          {/* 精选热榜 Top 5 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <TrendingUp className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>精选热榜 Top 5</span>
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">按使用热度</span>
            </div>

            {topPrompts.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">
                暂无榜单数据
              </div>
            ) : (
              <div className="space-y-2">
                {topPrompts.map((item, idx) => {
                  const vCount = variableCountMap.get(item.id) || 0;
                  const isSelected = quickPrompt?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`group rounded-xl border p-3 transition-colors ${
                        isSelected
                          ? 'border-sky-300 dark:border-sky-500/40 bg-sky-50/50 dark:bg-sky-500/5'
                          : 'border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`shrink-0 mt-0.5 w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-mono font-bold tabular-nums ${
                            idx === 0
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <Link
                            to={`/prompts/${item.id}`}
                            className="text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 line-clamp-1 transition-colors"
                          >
                            {item.title}
                          </Link>
                          <div className="mt-1 flex items-center flex-wrap gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            <span>{formatCompactNumber(item.use_count || 0)} 使用</span>
                            <span>·</span>
                            <span>{formatCompactNumber(item.like_count || 0)} 赞</span>
                            {vCount > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-sky-600 dark:text-sky-400">{vCount} 变量</span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setQuickPrompt(item)}
                          title="快速预览"
                          className="shrink-0 p-1 rounded-md text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                        >
                          <FlaskConical className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 快捷流式实验室入口卡 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <FlaskConical className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>流式实验室直通车</span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                SSE 就绪
              </span>
            </div>

            {quickPrompt ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {quickPrompt.title}
                    </span>
                    {quickPromptVars.length > 0 && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                        {quickPromptVars.length} 变量
                      </span>
                    )}
                  </div>
                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-3 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line line-clamp-4 leading-relaxed break-words">
                    {stripMarkdownForPreview(quickPrompt.content)}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <Link
                    to={`/prompts/${quickPrompt.id}`}
                    className="w-full inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold transition-colors"
                  >
                    <span>进入详情页填槽 & 流式试跑</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                  <div className="grid grid-cols-2 gap-2">
                    <Link
                      to={`/prompts/${quickPrompt.id}?mode=chain`}
                      className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 hover:bg-emerald-100/70 dark:hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-medium transition-colors"
                    >
                      <Workflow className="w-3.5 h-3.5" />
                      <span>链式管道</span>
                    </Link>
                    <Link
                      to={`/prompts/${quickPrompt.id}?mode=batch`}
                      className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 hover:bg-amber-100/70 dark:hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-medium transition-colors"
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      <span>批量测试集</span>
                    </Link>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAskPoro(quickPrompt)}
                    className="w-full inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-sky-400 dark:hover:border-sky-500 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
                  >
                    <Bot className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>直接带入小魄罗对话</span>
                  </button>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                在左侧任意提示词卡片点击「详情 & 实验室」，即可自动识别变量槽位、流式试跑、AI 一键润色并与站内双 AI 联动。
              </p>
            )}
          </div>
        </aside>
      </div>

      {/* ===== 派生版本 vs 原版 词级 Diff Modal ===== */}
      <Modal
        open={Boolean(diffFork)}
        onClose={() => setDiffFork(null)}
        maxWidthClassName="max-w-3xl"
        title={diffFork ? `对比原版 · ${diffFork.title}` : '对比原版'}
        description={
          diffFork && activeForkDiff
            ? activeForkDiff.hasChanges
              ? `相对原版「${diffFork.sourceTitle}」：+${activeForkDiff.stats.addedChars} 字 / -${activeForkDiff.stats.removedChars} 字`
              : `与原版「${diffFork.sourceTitle}」内容完全一致`
            : undefined
        }
        footer={
          diffFork ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setDiffFork(null)}>
                关闭
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const target = diffFork;
                  setDiffFork(null);
                  handleSubmitFromFork(target);
                }}
              >
                <Send className="w-3.5 h-3.5" />
                <span>一键投稿</span>
              </Button>
              <Link to={`/prompts/${diffFork.sourcePromptId}?mode=arena&fork=${encodeURIComponent(diffFork.id)}`}>
                <Button variant="secondary" size="sm">
                  <Swords className="w-3.5 h-3.5" />
                  <span>在 A/B 竞技场打开</span>
                </Button>
              </Link>
            </>
          ) : undefined
        }
      >
        {activeForkDiff && (
          <div className="max-h-[62vh] overflow-y-auto rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/80 font-mono text-xs divide-y divide-slate-200/50 dark:divide-slate-800/60">
            {activeForkDiff.lines.map((line, idx) => {
              const rowStyle =
                line.type === 'add'
                  ? 'bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                  : line.type === 'remove'
                    ? 'bg-rose-50/80 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200'
                    : line.type === 'modify'
                      ? 'bg-amber-50/40 dark:bg-amber-500/5 text-slate-800 dark:text-slate-200'
                      : 'text-slate-600 dark:text-slate-400';
              const marker =
                line.type === 'add'
                  ? '+'
                  : line.type === 'remove'
                    ? '-'
                    : line.type === 'modify'
                      ? '~'
                      : ' ';
              return (
                <div key={idx} className={`flex items-start gap-2 px-3 py-1.5 leading-relaxed ${rowStyle}`}>
                  <span className="w-7 shrink-0 text-right select-none text-[10px] opacity-50 tabular-nums">
                    {line.newLineNumber ?? line.oldLineNumber ?? ''}
                  </span>
                  <span className="w-3 shrink-0 select-none font-bold opacity-70">{marker}</span>
                  <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                    {line.type === 'modify' && line.tokens ? (
                      line.tokens.map((tok, tIdx) => {
                        if (tok.type === 'remove') {
                          return (
                            <del
                              key={tIdx}
                              className="bg-rose-200/70 dark:bg-rose-500/30 text-rose-800 dark:text-rose-200 rounded px-0.5 line-through"
                            >
                              {tok.text}
                            </del>
                          );
                        }
                        if (tok.type === 'add') {
                          return (
                            <ins
                              key={tIdx}
                              className="bg-emerald-200/70 dark:bg-emerald-500/30 text-emerald-900 dark:text-emerald-200 rounded px-0.5 no-underline font-semibold"
                            >
                              {tok.text}
                            </ins>
                          );
                        }
                        return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>;
                      })
                    ) : (
                      <span>{line.type === 'remove' ? line.oldText : line.newText}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      {/* ===== 提交新提示词 Modal ===== */}
      <Modal
        open={showSubmitModal}
        onClose={() => setShowSubmitModal(false)}
        title="提交新提示词"
        description="支持使用 【变量名】、{{变量名}}、[变量名] 或 {变量名} 标注可复用槽位，审核通过后展示在全站工作台。"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setShowSubmitModal(false)}>
              取消
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleSubmitPrompt()}
              disabled={submitting}
            >
              {submitting ? '提交中…' : '提交审核'}
            </Button>
          </>
        }
      >
        <div className="space-y-4 max-h-[68vh] overflow-y-auto pr-0.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              标题 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={submitForm.title}
              onChange={(e) => setSubmitForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="例如：代码架构深度评审专家"
              className="w-full h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                场景分类
              </label>
              <select
                value={submitForm.category}
                onChange={(e) =>
                  setSubmitForm((prev) => ({ ...prev, category: e.target.value as PromptCategory }))
                }
                className="w-full h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
              >
                {CATEGORIES.filter((c): c is PromptCategory => c !== 'All').map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]} ({cat})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                简短描述（可附来源链接）
              </label>
              <input
                type="text"
                value={submitForm.description}
                onChange={(e) =>
                  setSubmitForm((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder="适用场景或参考出处…"
                className="w-full h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                提示词正文 <span className="text-rose-500">*</span>
              </label>
              {submitFormVars.length > 0 && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400">
                  <Braces className="w-3 h-3" />
                  已识别 {submitFormVars.length} 个变量位
                </span>
              )}
            </div>
            <textarea
              value={submitForm.content}
              onChange={(e) => setSubmitForm((prev) => ({ ...prev, content: e.target.value }))}
              rows={6}
              placeholder="输入 Prompt 模板，例如：你是一位资深架构师，请评审以下【代码模块】的性能瓶颈，并按 {{输出格式}} 给出重构建议…"
              className="w-full p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 resize-y"
            />
            {submitForm.content.trim().length > 0 && (
              <div className="mt-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    <span>
                      0ms 结构分：{submitFormQuality.totalScore}/100（{submitFormQuality.grade} ·{' '}
                      {submitFormQuality.gradeLabel}）
                    </span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    {submitFormQuality.dimensions.map((d) => (
                      <span key={d.key}>
                        {d.shortLabel} {d.score}/{d.maxScore}
                      </span>
                    ))}
                  </div>
                </div>
                {submitFormQuality.topSuggestions[0] && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    建议：{submitFormQuality.topSuggestions[0]}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default PromptLibrary;