import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  Bot,
  Braces,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  FlaskConical,
  Heart,
  Link2,
  Loader2,
  Network,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { Button } from '../components/Shared';
import { DetailSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  Prompt,
  getPrompt,
  likePrompt,
  recordPromptUsage,
  unlikePrompt,
} from '../api/prompts';
import {
  PromptOptimizeGoal,
  PromptStreamEvent,
  PromptStreamUsage,
  streamPromptLab,
  streamPromptOptimize,
} from '../api/chat';
import { getBookmarkStatus, toggleBookmark } from '../api/users';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import {
  decodePromptVarsParam,
  encodePromptVarsParam,
  extractOptimizedPromptFromMarkdown,
  extractPromptVariables,
  fillPromptTemplate,
  formatPromptAsMarkdownQuote,
  formatPromptAsOpenAiMessages,
  formatPromptAsPlainText,
  normalizePromptContent,
  splitPromptHighlightTokens,
  splitTextWithUrls,
} from '../utils/promptTemplates';
import { recordRecentVisit } from '../utils/commandHistory';

const MarkdownContent = lazy(() => import('../components/MarkdownContent'));

const CATEGORY_LABELS: Record<string, string> = {
  Dev: '开发工程',
  Writing: '写作表达',
  Business: '商业产品',
  Academic: '学术科研',
  Thinking: '思维框架',
  Growth: '个人成长',
  Other: '其他场景',
};

const OPTIMIZE_GOALS: Array<{
  key: PromptOptimizeGoal;
  label: string;
  desc: string;
}> = [
  { key: 'structured', label: '结构化工程', desc: '补齐角色、约束、步骤与输出格式' },
  { key: 'clarity', label: '更清晰具体', desc: '消除歧义并强化任务边界与示例' },
  { key: 'concise', label: '精简高密度', desc: '去除冗余表达、提升 Token 信噪比' },
  { key: 'agent', label: 'Agent 系统指令', desc: '面向工具调用与多步规划的系统 Prompt' },
];

const TEMPERATURE_PRESETS: Array<{ value: number; label: string }> = [
  { value: 0.2, label: '0.2 严谨' },
  { value: 0.7, label: '0.7 均衡' },
  { value: 1.0, label: '1.0 创意' },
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

const formatDate = (v?: string) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
};

type MobileTab = 'template' | 'lab' | 'optimize';

const PromptDetail: React.FC = () => {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const promptId = id ? Number(id) : NaN;
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { isAuthenticated, isAdmin } = useAuth();

  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>('template');

  // 收藏、点赞、复制状态
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [isLiked, setIsLiked] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [copiedMode, setCopiedMode] = useState<
    'raw' | 'filled' | 'md' | 'openai' | 'share' | 'lab' | 'opt' | null
  >(null);

  // 自动变量填槽
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const varInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // SSE 流式实验室状态
  const [labPromptOverride, setLabPromptOverride] = useState<string | null>(null);
  const [labInput, setLabInput] = useState('');
  const [enableThinking, setEnableThinking] = useState(false);
  const [temperature, setTemperature] = useState<number>(0.7);
  const [labStreaming, setLabStreaming] = useState(false);
  const [labThinking, setLabThinking] = useState('');
  const [labThinkingOpen, setLabThinkingOpen] = useState(true);
  const [labOutput, setLabOutput] = useState('');
  const [labUsage, setLabUsage] = useState<PromptStreamUsage | null>(null);
  const [labError, setLabError] = useState<string | null>(null);
  const labAbortRef = useRef<AbortController | null>(null);

  // AI 一键润色优化状态
  const [optGoal, setOptGoal] = useState<PromptOptimizeGoal>('structured');
  const [optContext, setOptContext] = useState('');
  const [optStreaming, setOptStreaming] = useState(false);
  const [optThinking, setOptThinking] = useState('');
  const [optThinkingOpen, setOptThinkingOpen] = useState(false);
  const [optOutput, setOptOutput] = useState('');
  const [optUsage, setOptUsage] = useState<PromptStreamUsage | null>(null);
  const [optError, setOptError] = useState<string | null>(null);
  const optAbortRef = useRef<AbortController | null>(null);

  // 卸载或切换 ID 时中止未完成的流
  useEffect(() => {
    return () => {
      labAbortRef.current?.abort();
      optAbortRef.current?.abort();
    };
  }, [promptId]);

  // 加载 Prompt 详情
  useEffect(() => {
    let active = true;
    const fetchDetail = async () => {
      if (!Number.isFinite(promptId)) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setVarValues(decodePromptVarsParam(searchParams.get('vars')));
      setLabPromptOverride(null);
      setLabOutput('');
      setLabThinking('');
      setLabUsage(null);
      setLabError(null);
      setOptOutput('');
      setOptThinking('');
      setOptUsage(null);
      setOptError(null);
      try {
        const data = await getPrompt(promptId);
        if (!active) return;
        setPrompt(data);
        recordRecentVisit({
          path: `/prompts/${data.id}`,
          title: data.title,
          type: 'prompt',
          category: CATEGORY_LABELS[data.category] || data.category,
        });
        try {
          setIsLiked(localStorage.getItem(`liked_prompt_${data.id}`) === 'true');
        } catch {
          setIsLiked(false);
        }
      } catch (e) {
        if (active) {
          showToast(errorText(e, 'Prompt 加载失败'), 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchDetail();
    return () => {
      active = false;
    };
  }, [promptId, showToast]);

  // 同步云端/本地书签状态
  useEffect(() => {
    let active = true;
    if (!Number.isFinite(promptId)) return;

    const loadBookmark = async () => {
      if (!isAuthenticated) {
        setIsBookmarked(readLocalFavorites().includes(promptId));
        return;
      }
      try {
        const res = await getBookmarkStatus('prompt', promptId);
        if (active) setIsBookmarked(Boolean(res?.bookmarked));
      } catch {
        if (active) setIsBookmarked(readLocalFavorites().includes(promptId));
      }
    };
    void loadBookmark();
    return () => {
      active = false;
    };
  }, [promptId, isAuthenticated]);

  const normalizedContent = useMemo(
    () => (prompt ? normalizePromptContent(prompt.content) : ''),
    [prompt],
  );

  const variables = useMemo(
    () => (normalizedContent ? extractPromptVariables(normalizedContent) : []),
    [normalizedContent],
  );

  const highlightSegments = useMemo(
    () => (normalizedContent ? splitPromptHighlightTokens(normalizedContent) : []),
    [normalizedContent],
  );

  const filledPrompt = useMemo(
    () => (normalizedContent ? fillPromptTemplate(normalizedContent, varValues) : ''),
    [normalizedContent, varValues],
  );

  const filledVarCount = useMemo(
    () => variables.filter((v) => (varValues[v.key] || '').trim().length > 0).length,
    [variables, varValues],
  );

  const descriptionParts = useMemo(
    () => splitTextWithUrls(prompt?.description),
    [prompt?.description],
  );

  const activeLabPrompt = labPromptOverride ?? filledPrompt;

  const composedForAI = useMemo(() => {
    const base = activeLabPrompt.trim();
    const extra = labInput.trim();
    if (!extra) return base;
    return `${base}\n\n---\n补充输入：\n${extra}`;
  }, [activeLabPrompt, labInput]);

  const triggerCopyFeedback = useCallback(
    (mode: 'raw' | 'filled' | 'md' | 'openai' | 'share' | 'lab' | 'opt') => {
      setCopiedMode(mode);
      window.setTimeout(() => {
        setCopiedMode((curr) => (curr === mode ? null : curr));
      }, 1800);
    },
    [],
  );

  const handleCopyText = async (
    text: string,
    mode: 'raw' | 'filled' | 'md' | 'openai' | 'share' | 'lab' | 'opt',
    label: string,
    shouldTrackUsage = false,
  ) => {
    if (!text.trim()) return;
    const ok = await copyToClipboard(text);
    if (!ok) {
      showToast('复制失败，请手动选中复制', 'error');
      return;
    }
    triggerCopyFeedback(mode);
    showToast(`${label}已复制`, 'success');
    if (shouldTrackUsage && prompt) {
      setPrompt((prev) => (prev ? { ...prev, use_count: (prev.use_count || 0) + 1 } : prev));
      recordPromptUsage(prompt.id).catch(() => {});
    }
  };

  const handleCopyShareLink = async () => {
    if (!prompt) return;
    const encoded = encodePromptVarsParam(varValues);
    const nextParams = new URLSearchParams(searchParams);
    if (encoded) {
      nextParams.set('vars', encoded);
    } else {
      nextParams.delete('vars');
    }
    setSearchParams(nextParams, { replace: true });
    const qs = encoded ? `?vars=${encoded}` : '';
    const shareUrl = `${window.location.origin}/prompts/${prompt.id}${qs}`;
    const ok = await copyToClipboard(shareUrl);
    if (!ok) {
      showToast('复制链接失败，请从地址栏复制', 'error');
      return;
    }
    triggerCopyFeedback('share');
    showToast(
      filledVarCount > 0
        ? `已复制带 ${filledVarCount} 个变量值的分享链接`
        : '已复制提示词分享链接',
      'success',
    );
  };

  const handleToggleBookmark = async () => {
    if (!prompt || bookmarkBusy) return;
    const prev = isBookmarked;

    if (!isAuthenticated) {
      const next = !prev;
      setIsBookmarked(next);
      try {
        const list = readLocalFavorites();
        const updated = next
          ? Array.from(new Set([...list, prompt.id]))
          : list.filter((item) => item !== prompt.id);
        localStorage.setItem(LOCAL_FAV_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      showToast(next ? '已加入本地收藏（登录后云端同步）' : '已移出本地收藏', 'info');
      return;
    }

    setBookmarkBusy(true);
    setIsBookmarked(!prev);
    try {
      const res = await toggleBookmark('prompt', prompt.id);
      setIsBookmarked(Boolean(res?.bookmarked));
      showToast(res.bookmarked ? '已收藏到云端书签' : '已取消云端收藏', 'success');
    } catch (e) {
      setIsBookmarked(prev);
      showToast(errorText(e, '收藏同步失败'), 'error');
    } finally {
      setBookmarkBusy(false);
    }
  };

  const handleToggleLike = async () => {
    if (!prompt || likeBusy) return;
    setLikeBusy(true);
    try {
      if (isLiked) {
        const res = await unlikePrompt(prompt.id);
        try {
          localStorage.removeItem(`liked_prompt_${prompt.id}`);
        } catch {
          // ignore
        }
        setIsLiked(false);
        setPrompt((prev) =>
          prev
            ? {
                ...prev,
                like_count:
                  typeof res?.like_count === 'number'
                    ? res.like_count
                    : Math.max(0, (prev.like_count || 0) - 1),
              }
            : prev,
        );
        showToast('已取消点赞', 'info');
      } else {
        const res = await likePrompt(prompt.id);
        try {
          localStorage.setItem(`liked_prompt_${prompt.id}`, 'true');
        } catch {
          // ignore
        }
        setIsLiked(true);
        setPrompt((prev) =>
          prev
            ? {
                ...prev,
                like_count:
                  typeof res?.like_count === 'number' ? res.like_count : (prev.like_count || 0) + 1,
              }
            : prev,
        );
        showToast('已点赞', 'success');
      }
    } catch (e) {
      showToast(errorText(e, '操作失败'), 'error');
    } finally {
      setLikeBusy(false);
    }
  };

  // 运行 SSE 流式实验室
  const handleRunLab = async () => {
    if (!prompt || labStreaming) return;
    if (!activeLabPrompt.trim()) {
      showToast('Prompt 内容为空，无法运行', 'error');
      return;
    }

    labAbortRef.current?.abort();
    const controller = new AbortController();
    labAbortRef.current = controller;

    setLabStreaming(true);
    setLabThinking('');
    setLabOutput('');
    setLabUsage(null);
    setLabError(null);
    setLabThinkingOpen(true);

    // 记录一次使用次数（不阻塞流式调用）
    recordPromptUsage(prompt.id).catch(() => {});
    setPrompt((prev) => (prev ? { ...prev, use_count: (prev.use_count || 0) + 1 } : prev));

    let receivedText = false;

    try {
      await streamPromptLab(
        {
          prompt: activeLabPrompt,
          input_text: labInput.trim() || undefined,
          variables: labPromptOverride ? {} : varValues,
          enable_thinking: enableThinking,
          temperature,
          max_tokens: 1800,
        },
        (event: PromptStreamEvent) => {
          switch (event.type) {
            case 'reasoning':
              setLabThinking((prev) => prev + event.content);
              break;
            case 'text':
              if (!receivedText) {
                receivedText = true;
                setLabThinkingOpen(false);
              }
              setLabOutput((prev) => prev + event.content);
              break;
            case 'usage':
              setLabUsage(event.usage);
              break;
            case 'done':
              if (event.usage) setLabUsage(event.usage);
              break;
            case 'error':
              setLabError(event.message);
              showToast(event.message, 'error');
              break;
          }
        },
        controller.signal,
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        const msg = errorText(err, '流式运行失败');
        setLabError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setLabStreaming(false);
      if (labAbortRef.current === controller) {
        labAbortRef.current = null;
      }
    }
  };

  const handleStopLab = () => {
    labAbortRef.current?.abort();
    setLabStreaming(false);
    showToast('已停止生成', 'info');
  };

  // 运行 AI 一键润色优化（SSE 流式）
  const handleRunOptimize = async () => {
    if (!prompt || optStreaming) return;
    optAbortRef.current?.abort();
    const controller = new AbortController();
    optAbortRef.current = controller;

    setOptStreaming(true);
    setOptThinking('');
    setOptOutput('');
    setOptUsage(null);
    setOptError(null);
    setOptThinkingOpen(false);

    try {
      await streamPromptOptimize(
        {
          prompt: filledPrompt || normalizedContent,
          goal: optGoal,
          context: optContext.trim() || undefined,
        },
        (event: PromptStreamEvent) => {
          switch (event.type) {
            case 'reasoning':
              setOptThinking((prev) => prev + event.content);
              break;
            case 'text':
              setOptOutput((prev) => prev + event.content);
              break;
            case 'usage':
              setOptUsage(event.usage);
              break;
            case 'done':
              if (event.usage) setOptUsage(event.usage);
              break;
            case 'error':
              setOptError(event.message);
              showToast(event.message, 'error');
              break;
          }
        },
        controller.signal,
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        const msg = errorText(err, 'AI 润色失败');
        setOptError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setOptStreaming(false);
      if (optAbortRef.current === controller) {
        optAbortRef.current = null;
      }
    }
  };

  const handleStopOptimize = () => {
    optAbortRef.current?.abort();
    setOptStreaming(false);
    showToast('已停止润色', 'info');
  };

  const handleLoadOptimizedIntoLab = () => {
    const extracted = extractOptimizedPromptFromMarkdown(optOutput);
    if (!extracted) return;
    setLabPromptOverride(extracted);
    setMobileTab('lab');
    showToast('已将 AI 润色版本载入实验室，可直接试跑', 'success');
  };

  // 双 AI 联动 1：带入小魄罗继续追问
  const handleSendToPoro = () => {
    if (!composedForAI) return;
    window.dispatchEvent(
      new CustomEvent('poro-ask', {
        detail: { question: composedForAI },
      }),
    );
    showToast('已带入小魄罗并开启对话', 'info');
  };

  // 双 AI 联动 2（管理员专属）：送入后台只读工作台
  const handleSendToAdminAgent = () => {
    if (!composedForAI) return;
    navigate(`/admin/ai-agent?prefill=${encodeURIComponent(composedForAI)}`);
  };

  if (!Number.isFinite(promptId)) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center space-y-4">
        <div className="text-sm text-slate-500 dark:text-slate-400">无效的 Prompt ID</div>
        <Link to="/prompts">
          <Button variant="secondary" size="sm">
            返回提示词工作台
          </Button>
        </Link>
      </div>
    );
  }

  if (loading) {
    return <DetailSkeleton />;
  }

  if (!prompt) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center space-y-4">
        <div className="text-sm text-slate-500 dark:text-slate-400">
          Prompt 不存在或尚未审核通过
        </div>
        <Link to="/prompts">
          <Button variant="secondary" size="sm">
            返回提示词工作台
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-5">
      {/* 返回导航 */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/prompts'))}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>返回提示词工作台</span>
        </button>

        <Link
          to="/prompts"
          className="text-xs text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
        >
          全部提示词
        </Link>
      </div>

      {/* ===== 顶部信息头卡片 ===== */}
      <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80">
                {CATEGORY_LABELS[prompt.category] || prompt.category}
              </span>
              {variables.length > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                  <Braces className="w-3 h-3" />
                  <span>含 {variables.length} 个模板变量</span>
                </span>
              ) : (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-800">
                  即用型指令
                </span>
              )}
              {prompt.source && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-800">
                  {prompt.source}
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white break-words">
              {prompt.title}
            </h1>

            {prompt.description && (
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                {descriptionParts.map((part, idx) =>
                  part.type === 'url' ? (
                    <a
                      key={idx}
                      href={part.value}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline break-all"
                    >
                      <span>{part.value}</span>
                      <ExternalLink className="w-3 h-3 inline shrink-0" />
                    </a>
                  ) : (
                    <React.Fragment key={idx}>{part.value}</React.Fragment>
                  ),
                )}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>使用 {formatCompactNumber(prompt.use_count || 0)} 次</span>
              <span>点赞 {formatCompactNumber(prompt.like_count || 0)}</span>
              {prompt.created_at && <span>收录于 {formatDate(prompt.created_at)}</span>}
              <span>
                贡献者 {prompt.author?.display_name || prompt.author?.username || prompt.submitted_by || '精选收录'}
              </span>
            </div>
          </div>

          {/* 快捷操作按钮组 */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                void handleCopyText(
                  filledVarCount > 0 ? filledPrompt : normalizedContent,
                  filledVarCount > 0 ? 'filled' : 'raw',
                  filledVarCount > 0 ? '填充后 Prompt' : 'Prompt 原文',
                  true,
                )
              }
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold transition-colors"
            >
              {copiedMode === 'raw' || copiedMode === 'filled' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedMode === 'raw' || copiedMode === 'filled'
                  ? '已复制'
                  : filledVarCount > 0
                    ? '复制已填充模板'
                    : '复制模板'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              title={
                filledVarCount > 0
                  ? '生成并复制带当前变量填槽状态的分享链接'
                  : '复制当前提示词分享链接'
              }
              className={`inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-medium transition-colors ${
                copiedMode === 'share'
                  ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {copiedMode === 'share' ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedMode === 'share'
                  ? '链接已复制'
                  : filledVarCount > 0
                    ? '分享填槽链接'
                    : '分享链接'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggleBookmark()}
              disabled={bookmarkBusy}
              className={`inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-medium transition-colors ${
                isBookmarked
                  ? 'border-sky-300 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
              <span>{isBookmarked ? '已收藏' : '收藏'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggleLike()}
              disabled={likeBusy}
              className={`inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-medium transition-colors ${
                isLiked
                  ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-300'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
              <span>{isLiked ? '已赞' : '点赞'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* ===== 移动端分段 Tab 切换（< lg 显示，避免 390px 无尽长滚） ===== */}
      <div className="lg:hidden grid grid-cols-3 gap-1 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900">
        {(
          [
            { key: 'template', label: '模板与变量', icon: Braces },
            { key: 'lab', label: '流式实验室', icon: FlaskConical },
            { key: 'optimize', label: 'AI 润色', icon: Wand2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = mobileTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setMobileTab(tab.key)}
              className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-lg text-xs font-medium transition-colors ${
                active
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ===== 主工作台双栏布局 ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左栏：模板高亮 + 自动变量填槽 + AI 润色优化 */}
        <div className="lg:col-span-7 space-y-6 min-w-0">
          {/* 1. 模板高亮展示 + 自动变量填槽表单 */}
          <section
            className={`${
              mobileTab === 'template' ? 'block' : 'hidden lg:block'
            } space-y-5`}
          >
            {/* 高亮模板正文卡 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    Prompt 模板原文
                  </h2>
                  {variables.length > 0 && (
                    <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500">
                      点击天蓝变量胶囊可快速定位填槽
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        formatPromptAsPlainText(filledPrompt || normalizedContent, labInput),
                        'raw',
                        '纯文本',
                        true,
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    {copiedMode === 'raw' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedMode === 'raw' ? '已复制' : '纯文本'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        formatPromptAsMarkdownQuote(
                          prompt.title,
                          filledPrompt || normalizedContent,
                          labInput,
                        ),
                        'md',
                        'Markdown 引用块',
                        true,
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    {copiedMode === 'md' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedMode === 'md' ? '已复制' : 'Markdown'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        formatPromptAsOpenAiMessages(filledPrompt || normalizedContent, labInput),
                        'openai',
                        'OpenAI Messages JSON',
                        true,
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    {copiedMode === 'openai' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Code2 className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedMode === 'openai' ? '已复制' : 'OpenAI JSON'}</span>
                  </button>
                </div>
              </div>

              <div className="p-4 sm:p-5">
                <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-4 text-[13px] leading-7 text-slate-800 dark:text-slate-200 font-mono whitespace-pre-wrap break-words">
                  {highlightSegments.map((seg, idx) => {
                    if (seg.type === 'variable' && seg.key) {
                      const isFilled = Boolean((varValues[seg.key] || '').trim());
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            const inputEl = varInputRefs.current[seg.key!];
                            inputEl?.focus();
                            inputEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }}
                          title={`变量：${seg.key}（点击填写）`}
                          className={`inline-flex items-center align-baseline mx-0.5 px-1.5 py-0 rounded border text-[12px] font-medium transition-colors ${
                            isFilled
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/30'
                              : 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30 hover:bg-sky-100 dark:hover:bg-sky-500/25'
                          }`}
                        >
                          {seg.text}
                        </button>
                      );
                    }
                    return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
                  })}
                </div>
              </div>
            </div>

            {/* 自动变量填槽表单 & 实时合成预览 */}
            {variables.length > 0 && (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Braces className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      智能变量填槽
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      已填 {filledVarCount} / {variables.length}
                    </span>
                  </div>

                  {filledVarCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setVarValues({})}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>清空变量</span>
                    </button>
                  )}
                </div>

                <div className="p-4 sm:p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {variables.map((v) => (
                      <div key={v.key} className="space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                            {v.key}
                          </label>
                          <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                            {v.rawToken}
                            {v.occurrences > 1 ? ` ×${v.occurrences}` : ''}
                          </span>
                        </div>
                        <input
                          ref={(el) => {
                            varInputRefs.current[v.key] = el;
                          }}
                          type="text"
                          value={varValues[v.key] || ''}
                          onChange={(e) =>
                            setVarValues((prev) => ({
                              ...prev,
                              [v.key]: e.target.value,
                            }))
                          }
                          placeholder={v.placeholder}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 transition-colors"
                        />
                      </div>
                    ))}
                  </div>

                  {/* 实时合成预览 */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        实时合成预览（实验室与双 AI 联动将自动使用此文本）
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              formatPromptAsPlainText(filledPrompt, labInput),
                              'filled',
                              '填充后 Prompt',
                              true,
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/30 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/20 transition-colors"
                        >
                          {copiedMode === 'filled' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedMode === 'filled' ? '已复制' : '纯文本'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              formatPromptAsMarkdownQuote(prompt.title, filledPrompt, labInput),
                              'md',
                              'Markdown 引用块',
                              true,
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
                        >
                          {copiedMode === 'md' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <FileCode2 className="w-3.5 h-3.5" />
                          )}
                          <span>Markdown</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              formatPromptAsOpenAiMessages(filledPrompt, labInput),
                              'openai',
                              'OpenAI Messages JSON',
                              true,
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
                        >
                          {copiedMode === 'openai' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Code2 className="w-3.5 h-3.5" />
                          )}
                          <span>OpenAI JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyShareLink()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-500/40 transition-colors"
                        >
                          {copiedMode === 'share' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedMode === 'share' ? '已复制链接' : '分享填槽'}</span>
                        </button>
                      </div>
                    </div>
                    <pre className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap break-words max-h-56 overflow-y-auto">
                      {filledPrompt}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 2. AI 一键润色优化面板 */}
          <section
            className={`${
              mobileTab === 'optimize' ? 'block' : 'hidden lg:block'
            } rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden`}
          >
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  AI 一键润色优化
                </h2>
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                SSE 流式诊断 + 改写 + 推荐变量位
              </span>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              {/* 4 种优化目标 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {OPTIMIZE_GOALS.map((g) => {
                  const active = optGoal === g.key;
                  return (
                    <button
                      key={g.key}
                      type="button"
                      disabled={optStreaming}
                      onClick={() => setOptGoal(g.key)}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        active
                          ? 'border-sky-400 dark:border-sky-500 bg-sky-50/70 dark:bg-sky-500/10'
                          : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div
                        className={`text-xs font-semibold ${
                          active
                            ? 'text-sky-700 dark:text-sky-300'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {g.label}
                      </div>
                      <div className="mt-0.5 text-[10.5px] leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">
                        {g.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* 可选补充场景 */}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={optContext}
                  onChange={(e) => setOptContext(e.target.value.slice(0, 400))}
                  disabled={optStreaming}
                  placeholder="补充你的具体使用场景、目标模型或约束要求（可选）…"
                  className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
                />
                {optStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopOptimize}
                    className="h-9 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>停止润色</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunOptimize()}
                    className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>开始 AI 润色</span>
                  </button>
                )}
              </div>

              {/* 润色错误 */}
              {optError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {optError}
                </div>
              )}

              {/* 润色思考折叠区 */}
              {optThinking && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOptThinkingOpen((v) => !v)}
                    className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Brain className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>润色思考过程（{optThinking.length} 字）</span>
                    </span>
                    {optThinkingOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {optThinkingOpen && (
                    <div className="px-3.5 pb-3 pt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-words max-h-48 overflow-y-auto border-t border-slate-200/60 dark:border-slate-800/70">
                      {optThinking}
                    </div>
                  )}
                </div>
              )}

              {/* 润色结果（懒加载 MarkdownContent） */}
              {(optOutput || optStreaming) && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {optStreaming && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />}
                      <span>{optStreaming ? '正在生成润色方案…' : '润色结果'}</span>
                    </span>

                    {optOutput && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyText(optOutput, 'opt', '润色结果')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600"
                        >
                          {copiedMode === 'opt' ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedMode === 'opt' ? '已复制' : '复制全文'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleLoadOptimizedIntoLab}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold transition-colors"
                        >
                          <FlaskConical className="w-3 h-3" />
                          <span>载入实验室试跑</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="p-4 max-h-[420px] overflow-y-auto text-sm">
                    <Suspense
                      fallback={
                        <div className="text-xs text-slate-400 py-4">正在渲染 Markdown…</div>
                      }
                    >
                      <MarkdownContent
                        allowHtml={false}
                        enableMermaid={false}
                        compact
                        variant="chat"
                      >
                        {optOutput || '正在连接 AI 提示词优化师…'}
                      </MarkdownContent>
                    </Suspense>
                  </div>

                  {optUsage && optUsage.total_tokens > 0 && (
                    <div className="px-3.5 py-2 border-t border-slate-200/70 dark:border-slate-800 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums flex flex-wrap gap-3">
                      <span>Tokens: {optUsage.total_tokens}</span>
                      <span>输入 {optUsage.prompt_tokens}</span>
                      <span>输出 {optUsage.completion_tokens}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* 右栏（桌面端 Sticky）：SSE 流式实验室 + 双 AI 联动区 */}
        <aside
          className={`${
            mobileTab === 'lab' ? 'block' : 'hidden lg:block'
          } lg:col-span-5 lg:sticky lg:top-20 space-y-5 min-w-0`}
        >
          {/* 1. SSE 流式实验室 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FlaskConical className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  SSE 流式实验室
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                实时流式
              </span>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              {/* 当前试跑 Prompt 来源提示 */}
              {labPromptOverride ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
                  <span className="font-medium truncate">当前试跑：AI 润色优化版本</span>
                  <button
                    type="button"
                    onClick={() => setLabPromptOverride(null)}
                    className="shrink-0 underline hover:no-underline text-[11px]"
                  >
                    恢复原模板
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {filledVarCount > 0
                      ? `已自动注入 ${filledVarCount} 个变量值`
                      : '使用当前 Prompt 模板试跑'}
                  </span>
                  <span className="font-mono tabular-nums">{activeLabPrompt.length} 字符</span>
                </div>
              )}

              {/* 补充输入区 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-slate-700 dark:text-slate-300">
                    补充上下文 / 测试样例（可选）
                  </label>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                    {labInput.length} / 4000
                  </span>
                </div>
                <textarea
                  value={labInput}
                  onChange={(e) => setLabInput(e.target.value.slice(0, 4000))}
                  rows={4}
                  disabled={labStreaming}
                  placeholder="粘贴要处理的文本、代码片段或具体测试问题…"
                  className="w-full p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 resize-y"
                />
              </div>

              {/* 参数控制栏：深度思考开关 + 温度预设 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={labStreaming}
                  onClick={() => setEnableThinking((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                    enableThinking
                      ? 'border-sky-400 dark:border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <Brain className="w-3.5 h-3.5" />
                  <span>深度思考</span>
                  <span className="text-[10px] opacity-75">{enableThinking ? '开' : '关'}</span>
                </button>

                <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-0.5">
                  {TEMPERATURE_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      disabled={labStreaming}
                      onClick={() => setTemperature(preset.value)}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                        temperature === preset.value
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 运行 / 停止按钮 */}
              <div className="flex items-center gap-2">
                {labStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopLab}
                    className="w-full h-10 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>停止生成</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunLab()}
                    className="w-full h-10 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>流式试跑 Prompt</span>
                  </button>
                )}
              </div>

              {/* 实验室错误提示 */}
              {labError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {labError}
                </div>
              )}

              {/* 深度思考折叠块 */}
              {labThinking && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setLabThinkingOpen((v) => !v)}
                    className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Brain className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>
                        {labStreaming && !labOutput
                          ? '正在深度思考…'
                          : `深度思考过程（${labThinking.length} 字）`}
                      </span>
                    </span>
                    {labThinkingOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {labThinkingOpen && (
                    <div className="px-3.5 pb-3 pt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-words max-h-48 overflow-y-auto border-t border-slate-200/60 dark:border-slate-800/70">
                      {labThinking}
                    </div>
                  )}
                </div>
              )}

              {/* 流式 Markdown 输出区 */}
              {(labOutput || labStreaming) && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {labStreaming && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />}
                      <span>{labStreaming ? '实时输出中…' : '运行结果'}</span>
                    </span>
                    {labOutput && (
                      <button
                        type="button"
                        onClick={() => void handleCopyText(labOutput, 'lab', '实验室输出')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600"
                      >
                        {copiedMode === 'lab' ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedMode === 'lab' ? '已复制' : '复制'}</span>
                      </button>
                    )}
                  </div>

                  <div className="p-3.5 max-h-[380px] overflow-y-auto text-sm">
                    <Suspense
                      fallback={
                        <div className="text-xs text-slate-400 py-4">正在渲染 Markdown…</div>
                      }
                    >
                      <MarkdownContent
                        allowHtml={false}
                        enableMermaid={false}
                        compact
                        variant="chat"
                      >
                        {labOutput || (labThinking ? '思考完成，准备输出正文…' : '正在连接模型…')}
                      </MarkdownContent>
                    </Suspense>
                  </div>

                  {labUsage && labUsage.total_tokens > 0 && (
                    <div className="px-3.5 py-2 border-t border-slate-200/70 dark:border-slate-800 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums flex flex-wrap gap-3">
                      <span>Tokens: {labUsage.total_tokens}</span>
                      <span>输入 {labUsage.prompt_tokens}</span>
                      <span>输出 {labUsage.completion_tokens}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 2. 双 AI 深度联动区 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Bot className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>站内双 AI 深度联动</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                将已填槽的 Prompt{labInput.trim() ? ' 与补充输入' : ''}一键带入站内多跳检索 AI 继续追问与深度研读。
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={handleSendToPoro}
                className="w-full h-10 px-3.5 rounded-xl border border-sky-200/90 dark:border-sky-500/35 bg-sky-50/70 dark:bg-sky-500/10 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 text-sky-800 dark:text-sky-200 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Bot className="w-4 h-4 shrink-0" />
                <span>带入小魄罗继续追问</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={handleSendToAdminAgent}
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 hover:border-slate-300 dark:hover:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Network className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>送入后台只读工作台</span>
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

export default PromptDetail;
