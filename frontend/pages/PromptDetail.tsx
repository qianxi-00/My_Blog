import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Bookmark,
  Bot,
  Braces,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FlaskConical,
  Gauge,
  GitCompare,
  GitFork,
  Heart,
  Link2,
  Loader2,
  Network,
  Package,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  Table2,
  Terminal,
  Trash2,
  Wand2,
  Workflow,
  Zap,
} from 'lucide-react';
import { Button, Modal } from '../components/Shared';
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
  PromptTemplateVariable,
  calculateStreamTelemetry,
  computePromptDiff,
  decodePromptVarsParam,
  encodePromptVarsParam,
  extractOptimizedPromptFromMarkdown,
  extractPromptVariables,
  fillPromptTemplate,
  formatPromptAsMarkdownQuote,
  formatPromptAsOpenAiMessages,
  formatPromptAsPlainText,
  normalizePromptContent,
  readPromptForks,
  savePromptFork,
  splitPromptHighlightTokens,
  splitTextWithUrls,
} from '../utils/promptTemplates';
import {
  PromptCodeGenLanguage,
  generatePromptSdkCode,
} from '../utils/promptCodeGen';
import {
  AGENT_SKILL_FORMATS,
  AgentSkillFormat,
  compileAgentSkill,
  triggerTextFileDownload,
} from '../utils/agentSkillCompiler';
import {
  BatchEvalCaseInput,
  BatchEvalCaseResult,
  CHAIN_STEP_PRESETS,
  ChainStepPresetKey,
  MAX_BATCH_CASES,
  MAX_CHAIN_STEPS,
  PromptChainStepConfig,
  buildSampleBatchCases,
  computeBatchEvalSummary,
  createEmptyBatchResult,
  createInitialBatchCases,
  createPresetChainStep,
  evaluatePromptQuality,
  exportBatchEvalReportMarkdown,
  exportPromptChainAsJson,
  exportPromptChainAsPython,
  hasChainOutputReference,
  resolveChainStepPayload,
} from '../utils/promptChainEngine';
import { recordRecentVisit } from '../utils/commandHistory';
import {
  EASE_EDITORIAL,
  SPRING_BOUNCE,
  SPRING_TABS,
  useMotion,
} from '../components/motion';
import { DragHandleButton, SortableList } from '../components/motion/SortablePrimitives';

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
type WorkspaceMode = 'standard' | 'arena' | 'chain' | 'batch';
type CopiedMode =
  | 'raw'
  | 'filled'
  | 'md'
  | 'openai'
  | 'share'
  | 'lab'
  | 'opt'
  | 'sdk'
  | 'agentSkill'
  | 'arenaA'
  | 'arenaB'
  | 'chainJson'
  | 'chainPy'
  | 'batchReport'
  | `chainStep:${string}`
  | `batchCase:${string}`;

interface ChainStepRuntimeState {
  status: 'idle' | 'running' | 'done' | 'error';
  thinking: string;
  thinkingOpen: boolean;
  output: string;
  usage: PromptStreamUsage | null;
  error: string | null;
  startedAtMs: number | null;
  firstTokenAtMs: number | null;
  endedAtMs: number | null;
}

const createEmptyChainRuntime = (): ChainStepRuntimeState => ({
  status: 'idle',
  thinking: '',
  thinkingOpen: false,
  output: '',
  usage: null,
  error: null,
  startedAtMs: null,
  firstTokenAtMs: null,
  endedAtMs: null,
});

const resolveInitialWorkspaceMode = (params: URLSearchParams): WorkspaceMode => {
  const mode = params.get('mode');
  if (mode === 'chain') return 'chain';
  if (mode === 'batch') return 'batch';
  if (mode === 'arena' || params.get('fork')) return 'arena';
  return 'standard';
};

interface ArenaLaneState {
  streaming: boolean;
  thinking: string;
  thinkingOpen: boolean;
  output: string;
  usage: PromptStreamUsage | null;
  error: string | null;
  startedAtMs: number | null;
  firstTokenAtMs: number | null;
  endedAtMs: number | null;
}

const createEmptyArenaLane = (): ArenaLaneState => ({
  streaming: false,
  thinking: '',
  thinkingOpen: false,
  output: '',
  usage: null,
  error: null,
  startedAtMs: null,
  firstTokenAtMs: null,
  endedAtMs: null,
});

const CODEGEN_LANGUAGES: Array<{ key: PromptCodeGenLanguage; label: string }> = [
  { key: 'python', label: 'Python (AsyncOpenAI)' },
  { key: 'typescript', label: 'TypeScript (fetch SSE)' },
  { key: 'langchain', label: 'LangChain' },
  { key: 'curl', label: 'cURL' },
];

const PromptDetail: React.FC = () => {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const promptId = id ? Number(id) : NaN;
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { isAuthenticated, isAdmin } = useAuth();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>('template');
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() =>
    resolveInitialWorkspaceMode(searchParams),
  );

  // 收藏、点赞、复制状态
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [isLiked, setIsLiked] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [copiedMode, setCopiedMode] = useState<CopiedMode | null>(null);

  // 0ms 五维工程结构诊断仪展开状态
  const [qualityPanelOpen, setQualityPanelOpen] = useState(true);

  // 🔗 多步链式管道（Prompt Chain Mode，最多 3 步串联）状态
  const [chainSteps, setChainSteps] = useState<PromptChainStepConfig[]>([]);
  const [chainRuns, setChainRuns] = useState<Record<string, ChainStepRuntimeState>>({});
  const [chainRunning, setChainRunning] = useState(false);
  const [chainActiveStepId, setChainActiveStepId] = useState<string | null>(null);
  const [chainNowMs, setChainNowMs] = useState<number>(() => Date.now());
  const [chainExportPreview, setChainExportPreview] = useState<'none' | 'json' | 'python'>('none');
  const chainAbortRef = useRef<AbortController | null>(null);

  // 📊 批量变量测试集矩阵（Batch Eval Matrix）状态
  const [batchCases, setBatchCases] = useState<BatchEvalCaseInput[]>([]);
  const [batchResults, setBatchResults] = useState<Record<string, BatchEvalCaseResult>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchActiveCaseId, setBatchActiveCaseId] = useState<string | null>(null);
  const [batchTemperature, setBatchTemperature] = useState<number>(0.7);
  const [batchEnableThinking, setBatchEnableThinking] = useState<boolean>(false);
  const [batchNowMs, setBatchNowMs] = useState<number>(() => Date.now());
  const batchAbortRef = useRef<AbortController | null>(null);

  // 多语言 SDK 代码生成器 Modal 状态
  const [showCodeGenModal, setShowCodeGenModal] = useState(false);
  const [codeGenLang, setCodeGenLang] = useState<PromptCodeGenLanguage>('python');
  const [codeGenTarget, setCodeGenTarget] = useState<'base' | 'variantB'>('base');

  // 🤖 2026 Agent 技能包一键编译器（SKILL.md / Cursor .mdc / AGENTS.md / MCP JSON）Modal 状态
  const [showSkillCompilerModal, setShowSkillCompilerModal] = useState(false);
  const [skillFormat, setSkillFormat] = useState<AgentSkillFormat>('skill_md');
  const [skillSourceTarget, setSkillSourceTarget] = useState<'base' | 'variantB'>('base');
  const [skillUseFilledBody, setSkillUseFilledBody] = useState(false);

  // ⚔️ 双路流式 A/B 竞技场状态
  const [variantA, setVariantA] = useState('');
  const [variantB, setVariantB] = useState('');
  const [activeForkId, setActiveForkId] = useState<string | null>(null);
  const [savedForkCount, setSavedForkCount] = useState(0);
  const [arenaSyncParams, setArenaSyncParams] = useState(true);
  const [arenaTempA, setArenaTempA] = useState(0.7);
  const [arenaTempB, setArenaTempB] = useState(0.7);
  const [arenaThinkingA, setArenaThinkingA] = useState(false);
  const [arenaThinkingB, setArenaThinkingB] = useState(false);
  const [arenaShowDiff, setArenaShowDiff] = useState(true);
  const [arenaOptStreaming, setArenaOptStreaming] = useState(false);
  const [laneA, setLaneA] = useState<ArenaLaneState>(() => createEmptyArenaLane());
  const [laneB, setLaneB] = useState<ArenaLaneState>(() => createEmptyArenaLane());
  const [arenaNowMs, setArenaNowMs] = useState<number>(() => Date.now());
  const arenaAbortARef = useRef<AbortController | null>(null);
  const arenaAbortBRef = useRef<AbortController | null>(null);
  const arenaOptAbortRef = useRef<AbortController | null>(null);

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

  useEffect(() => {
    const prev = document.title;
    document.title = prompt?.title
      ? `${prompt.title} · Prompt 竞技场 · DevLog`
      : 'Prompt 竞技场 · DevLog';
    return () => {
      document.title = prev;
    };
  }, [prompt?.title]);

  // 卸载或切换 ID 时中止未完成的流
  useEffect(() => {
    return () => {
      labAbortRef.current?.abort();
      optAbortRef.current?.abort();
      arenaAbortARef.current?.abort();
      arenaAbortBRef.current?.abort();
      arenaOptAbortRef.current?.abort();
      chainAbortRef.current?.abort();
      batchAbortRef.current?.abort();
    };
  }, [promptId]);

  // 链式管道实时耗时刷新
  useEffect(() => {
    if (!chainRunning) return;
    const timer = window.setInterval(() => {
      setChainNowMs(performance.now());
    }, 120);
    return () => window.clearInterval(timer);
  }, [chainRunning]);

  // 批量测试集实时耗时刷新
  useEffect(() => {
    if (!batchRunning) return;
    const timer = window.setInterval(() => {
      setBatchNowMs(performance.now());
    }, 120);
    return () => window.clearInterval(timer);
  }, [batchRunning]);

  // A/B 竞技场实时遥测计时器（仅在有流运行时启动 120ms 刷新）
  useEffect(() => {
    if (!laneA.streaming && !laneB.streaming) return;
    const timer = window.setInterval(() => {
      setArenaNowMs(performance.now());
    }, 120);
    return () => window.clearInterval(timer);
  }, [laneA.streaming, laneB.streaming]);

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
        const norm = normalizePromptContent(data.content);
        const allForks = readPromptForks();
        const promptForks = allForks.filter((f) => f.sourcePromptId === data.id);
        setSavedForkCount(promptForks.length);
        const requestedForkId = searchParams.get('fork');
        const matchedFork = requestedForkId
          ? allForks.find((f) => f.id === requestedForkId)
          : undefined;

        setVariantA(norm);
        setVariantB(matchedFork ? matchedFork.content : norm);
        setActiveForkId(matchedFork ? matchedFork.id : null);
        const initialVars = decodePromptVarsParam(searchParams.get('vars'));
        const resolvedVars =
          matchedFork?.variables && Object.keys(initialVars).length === 0
            ? matchedFork.variables
            : initialVars;
        if (matchedFork?.variables && Object.keys(initialVars).length === 0) {
          setVarValues(matchedFork.variables);
        }
        const requestedMode = searchParams.get('mode');
        if (requestedMode === 'chain') {
          setWorkspaceMode('chain');
        } else if (requestedMode === 'batch') {
          setWorkspaceMode('batch');
        } else if (requestedMode === 'arena' || matchedFork) {
          setWorkspaceMode('arena');
        }
        setLaneA(createEmptyArenaLane());
        setLaneB(createEmptyArenaLane());

        // 初始化链式管道（默认 Step 1 主模板 + Step 2 对抗性漏洞与边界审查）
        const step1: PromptChainStepConfig = {
          id: 'step_primary_1',
          name: `Step 1 · ${data.title}（主 Prompt）`,
          preset: 'primary',
          template: norm,
          temperature: 0.7,
          enableThinking: false,
        };
        const step2 = createPresetChainStep('adversarial_review', 2);
        setChainSteps([step1, step2]);
        setChainRuns({});
        setChainExportPreview('none');

        // 初始化批量变量测试集（默认 2 组可编辑用例）
        const detectedVars = extractPromptVariables(norm);
        const initBatchCases = createInitialBatchCases(detectedVars, resolvedVars, '');
        setBatchCases(initBatchCases);
        setBatchResults({});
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

  // 0ms 五维提示词工程结构诊断仪
  const qualityReport = useMemo(
    () => evaluatePromptQuality(normalizedContent),
    [normalizedContent],
  );

  // 链式管道导出 JSON / Python 编排代码
  const chainExportJson = useMemo(
    () =>
      exportPromptChainAsJson({
        title: prompt?.title,
        steps: chainSteps,
        variables: varValues,
        initialInput: labInput,
      }),
    [prompt?.title, chainSteps, varValues, labInput],
  );

  const chainExportPython = useMemo(
    () =>
      exportPromptChainAsPython({
        title: prompt?.title,
        steps: chainSteps,
        variables: varValues,
        initialInput: labInput,
      }),
    [prompt?.title, chainSteps, varValues, labInput],
  );

  // 批量测试集汇总与稳定性评分
  const batchSummary = useMemo(
    () =>
      computeBatchEvalSummary(
        batchCases.map((c) => batchResults[c.id] ?? createEmptyBatchResult(c.id)),
      ),
    [batchCases, batchResults],
  );

  // A/B 竞技场派生状态：合并 A/B 两版模板变量、填充结果、词级 Diff 与双路遥测
  const arenaVariables = useMemo<PromptTemplateVariable[]>(() => {
    const merged = new Map<string, PromptTemplateVariable>();
    for (const v of extractPromptVariables(variantA)) {
      merged.set(v.key, { ...v });
    }
    for (const v of extractPromptVariables(variantB)) {
      const existing = merged.get(v.key);
      if (existing) {
        existing.occurrences += v.occurrences;
      } else {
        merged.set(v.key, { ...v });
      }
    }
    return Array.from(merged.values());
  }, [variantA, variantB]);

  const filledVariantA = useMemo(
    () => fillPromptTemplate(variantA, varValues),
    [variantA, varValues],
  );

  const filledVariantB = useMemo(
    () => fillPromptTemplate(variantB, varValues),
    [variantB, varValues],
  );

  const arenaDiff = useMemo(
    () => computePromptDiff(variantA, variantB),
    [variantA, variantB],
  );

  const telemetryA = useMemo(
    () =>
      calculateStreamTelemetry({
        startedAtMs: laneA.startedAtMs,
        firstTokenAtMs: laneA.firstTokenAtMs,
        endedAtMs: laneA.endedAtMs,
        nowMs: arenaNowMs,
        outputChars: laneA.output.length,
      }),
    [laneA.startedAtMs, laneA.firstTokenAtMs, laneA.endedAtMs, laneA.output.length, arenaNowMs],
  );

  const telemetryB = useMemo(
    () =>
      calculateStreamTelemetry({
        startedAtMs: laneB.startedAtMs,
        firstTokenAtMs: laneB.firstTokenAtMs,
        endedAtMs: laneB.endedAtMs,
        nowMs: arenaNowMs,
        outputChars: laneB.output.length,
      }),
    [laneB.startedAtMs, laneB.firstTokenAtMs, laneB.endedAtMs, laneB.output.length, arenaNowMs],
  );

  const effectiveTempB = arenaSyncParams ? arenaTempA : arenaTempB;
  const effectiveThinkingB = arenaSyncParams ? arenaThinkingA : arenaThinkingB;
  const arenaAnyStreaming = laneA.streaming || laneB.streaming;

  const activeSdkCodeResult = useMemo(() => {
    const useVariantB = codeGenTarget === 'variantB' && Boolean(variantB.trim());
    const rawTemplate = useVariantB ? variantB : normalizedContent;
    const filled = useVariantB ? filledVariantB : activeLabPrompt;
    const temp =
      workspaceMode === 'arena'
        ? useVariantB
          ? effectiveTempB
          : arenaTempA
        : temperature;
    const thinking =
      workspaceMode === 'arena'
        ? useVariantB
          ? effectiveThinkingB
          : arenaThinkingA
        : enableThinking;

    return generatePromptSdkCode(codeGenLang, {
      title: prompt?.title ? (useVariantB ? `${prompt.title} (Variant B)` : prompt.title) : undefined,
      rawTemplate,
      filledPrompt: filled,
      variables: varValues,
      inputText: labInput,
      temperature: temp,
      enableThinking: thinking,
      maxTokens: 1800,
    });
  }, [
    codeGenLang,
    codeGenTarget,
    variantB,
    normalizedContent,
    filledVariantB,
    activeLabPrompt,
    workspaceMode,
    effectiveTempB,
    arenaTempA,
    temperature,
    effectiveThinkingB,
    arenaThinkingA,
    enableThinking,
    prompt?.title,
    varValues,
    labInput,
  ]);

  const activeCompiledSkill = useMemo(() => {
    const useVariantB = skillSourceTarget === 'variantB' && Boolean(variantB.trim());
    const rawTemplate = useVariantB ? variantB : normalizedContent;
    const filled = useVariantB ? filledVariantB : activeLabPrompt;
    return compileAgentSkill(skillFormat, {
      id: prompt?.id,
      title: prompt?.title
        ? useVariantB
          ? `${prompt.title} (Variant B)`
          : prompt.title
        : 'Agent Prompt Skill',
      description: prompt?.description,
      category: prompt?.category,
      rawTemplate,
      filledPrompt: filled,
      variables: varValues,
      inputText: labInput,
      source: prompt?.source,
      useFilledBody: skillUseFilledBody,
    });
  }, [
    skillFormat,
    skillSourceTarget,
    skillUseFilledBody,
    variantB,
    normalizedContent,
    filledVariantB,
    activeLabPrompt,
    prompt?.id,
    prompt?.title,
    prompt?.description,
    prompt?.category,
    prompt?.source,
    varValues,
    labInput,
  ]);

  const composedForAI = useMemo(() => {
    const base = activeLabPrompt.trim();
    const extra = labInput.trim();
    if (!extra) return base;
    return `${base}\n\n---\n补充输入：\n${extra}`;
  }, [activeLabPrompt, labInput]);

  const triggerCopyFeedback = useCallback((mode: CopiedMode) => {
    setCopiedMode(mode);
    window.setTimeout(() => {
      setCopiedMode((curr) => (curr === mode ? null : curr));
    }, 1800);
  }, []);

  const handleCopyText = async (
    text: string,
    mode: CopiedMode,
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

  const handleDownloadCompiledSkill = () => {
    if (!activeCompiledSkill.content.trim()) return;
    triggerTextFileDownload(
      activeCompiledSkill.content,
      activeCompiledSkill.filename,
      activeCompiledSkill.mimeType,
    );
    showToast(`已下载 ${activeCompiledSkill.filename}（${activeCompiledSkill.shortLabel}）`, 'success');
    if (prompt) {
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

  const handleLoadOptimizedIntoArena = () => {
    const extracted = extractOptimizedPromptFromMarkdown(optOutput);
    if (!extracted) return;
    setVariantB(extracted);
    setWorkspaceMode('arena');
    showToast('已将 AI 润色版本载入 A/B 竞技场 Variant B', 'success');
  };

  // A/B 竞技场：在 Variant B 内一键 AI 润色生成改写版
  const handleGenerateVariantBWithAI = async () => {
    if (!prompt || arenaOptStreaming) return;
    const baseSource = variantA.trim() || normalizedContent;
    if (!baseSource) return;

    arenaOptAbortRef.current?.abort();
    const controller = new AbortController();
    arenaOptAbortRef.current = controller;
    setArenaOptStreaming(true);

    let rawBuffer = '';
    try {
      await streamPromptOptimize(
        {
          prompt: baseSource,
          goal: optGoal,
          context: optContext.trim() || '请保留原有变量占位符并产出更清晰、高信噪比的改写版本',
        },
        (event: PromptStreamEvent) => {
          if (event.type === 'text') {
            rawBuffer += event.content;
            const extracted = extractOptimizedPromptFromMarkdown(rawBuffer);
            if (extracted) {
              setVariantB(extracted);
            }
          } else if (event.type === 'error') {
            showToast(event.message, 'error');
          }
        },
        controller.signal,
      );
      if (rawBuffer.trim()) {
        const finalPrompt = extractOptimizedPromptFromMarkdown(rawBuffer);
        if (finalPrompt) setVariantB(finalPrompt);
        showToast('AI 润色改写版已填入 Variant B，可查看 Diff 并发起双路盲测', 'success');
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        showToast(errorText(err, 'AI 生成改写版失败'), 'error');
      }
    } finally {
      setArenaOptStreaming(false);
      if (arenaOptAbortRef.current === controller) {
        arenaOptAbortRef.current = null;
      }
    }
  };

  // A/B 竞技场：单路流式执行器（供双路并发盲测调用）
  const runArenaLane = async (
    lane: 'A' | 'B',
    promptText: string,
    laneTemp: number,
    laneThinking: boolean,
  ) => {
    const abortRef = lane === 'A' ? arenaAbortARef : arenaAbortBRef;
    const setLane = lane === 'A' ? setLaneA : setLaneB;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const startMs = performance.now();
    setArenaNowMs(startMs);
    setLane({
      streaming: true,
      thinking: '',
      thinkingOpen: laneThinking,
      output: '',
      usage: null,
      error: null,
      startedAtMs: startMs,
      firstTokenAtMs: null,
      endedAtMs: null,
    });

    let firstTokenRecorded = false;
    let textStarted = false;

    try {
      await streamPromptLab(
        {
          prompt: promptText,
          input_text: labInput.trim() || undefined,
          variables: {},
          enable_thinking: laneThinking,
          temperature: laneTemp,
          max_tokens: 1800,
        },
        (event: PromptStreamEvent) => {
          switch (event.type) {
            case 'reasoning': {
              const now = performance.now();
              if (!firstTokenRecorded && event.content) {
                firstTokenRecorded = true;
                setLane((prev) => ({
                  ...prev,
                  firstTokenAtMs: prev.firstTokenAtMs ?? now,
                  thinking: prev.thinking + event.content,
                }));
              } else {
                setLane((prev) => ({ ...prev, thinking: prev.thinking + event.content }));
              }
              break;
            }
            case 'text': {
              const now = performance.now();
              const shouldCloseThinking = !textStarted;
              if (!textStarted) textStarted = true;
              if (!firstTokenRecorded && event.content) {
                firstTokenRecorded = true;
              }
              setLane((prev) => ({
                ...prev,
                firstTokenAtMs: prev.firstTokenAtMs ?? (event.content ? now : null),
                thinkingOpen: shouldCloseThinking ? false : prev.thinkingOpen,
                output: prev.output + event.content,
              }));
              break;
            }
            case 'usage':
              setLane((prev) => ({ ...prev, usage: event.usage }));
              break;
            case 'done':
              setLane((prev) => ({
                ...prev,
                usage: event.usage ?? prev.usage,
                endedAtMs: performance.now(),
              }));
              break;
            case 'error':
              setLane((prev) => ({
                ...prev,
                error: event.message,
                endedAtMs: performance.now(),
              }));
              break;
          }
        },
        controller.signal,
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        const msg = errorText(err, `Variant ${lane} 流式运行失败`);
        setLane((prev) => ({ ...prev, error: msg, endedAtMs: performance.now() }));
      }
    } finally {
      const endMs = performance.now();
      setArenaNowMs(endMs);
      setLane((prev) => ({
        ...prev,
        streaming: false,
        endedAtMs: prev.endedAtMs ?? endMs,
      }));
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  // ⚡ 双路并发盲测：同时发起 A / B 两条 SSE 流
  const handleRunArenaBoth = async () => {
    if (!prompt || arenaAnyStreaming) return;
    if (!filledVariantA.trim() || !filledVariantB.trim()) {
      showToast('请确保 Variant A 与 Variant B 内容均不为空', 'error');
      return;
    }

    recordPromptUsage(prompt.id).catch(() => {});
    setPrompt((prev) => (prev ? { ...prev, use_count: (prev.use_count || 0) + 1 } : prev));

    await Promise.allSettled([
      runArenaLane('A', filledVariantA, arenaTempA, arenaThinkingA),
      runArenaLane('B', filledVariantB, effectiveTempB, effectiveThinkingB),
    ]);
  };

  const handleStopArenaBoth = () => {
    arenaAbortARef.current?.abort();
    arenaAbortBRef.current?.abort();
    const now = performance.now();
    setArenaNowMs(now);
    setLaneA((prev) => ({ ...prev, streaming: false, endedAtMs: prev.endedAtMs ?? now }));
    setLaneB((prev) => ({ ...prev, streaming: false, endedAtMs: prev.endedAtMs ?? now }));
    showToast('已停止双路流式生成', 'info');
  };

  // 一键采纳 B 版保存至本地 Fork 派生仓
  const handleAdoptVariantBAsFork = () => {
    if (!prompt) return;
    const cleanB = variantB.trim();
    if (!cleanB) {
      showToast('Variant B 内容为空，无法保存', 'error');
      return;
    }
    const saved = savePromptFork({
      id: activeForkId || undefined,
      sourcePromptId: prompt.id,
      sourceTitle: prompt.title,
      sourceCategory: prompt.category,
      sourceContent: normalizedContent,
      title: `${prompt.title} (Fork)`,
      description: prompt.description,
      content: cleanB,
      note: arenaDiff.hasChanges
        ? `A/B 竞技场采纳 B 版 (+${arenaDiff.stats.addedChars}/-${arenaDiff.stats.removedChars} 字)`
        : 'A/B 竞技场保存版本',
      variables: Object.keys(varValues).length > 0 ? varValues : undefined,
      temperature: effectiveTempB,
      enableThinking: effectiveThinkingB,
    });
    setActiveForkId(saved.id);
    const updatedCount = readPromptForks().filter((f) => f.sourcePromptId === prompt.id).length;
    setSavedForkCount(updatedCount);
    showToast('已采纳 B 版并保存至「我的派生仓」（可在提示词库对比原版、导出 JSON 或一键投稿）', 'success');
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

  // 按 0ms 结构诊断仪的改进建议一键载入 AI 润色
  const handleApplyQualitySuggestionsToOptimize = () => {
    const hints = qualityReport.topSuggestions.join('；').slice(0, 380);
    setOptGoal('structured');
    setOptContext(hints);
    setWorkspaceMode('standard');
    setMobileTab('optimize');
    showToast('已将五维诊断改进建议填入 AI 润色场景，点击「开始 AI 润色」即可升级模板', 'info');
  };

  // 🔗 链式管道操作：添加 / 删除 / 切换预设 / 更新步骤
  const handleAddChainStep = (presetKey: ChainStepPresetKey) => {
    if (chainSteps.length >= MAX_CHAIN_STEPS) {
      showToast(`链式管道最多支持 ${MAX_CHAIN_STEPS} 步串联`, 'info');
      return;
    }
    const nextStep = createPresetChainStep(presetKey, chainSteps.length + 1);
    setChainSteps((prev) => [...prev, nextStep]);
  };

  const handleRemoveChainStep = (stepId: string) => {
    setChainSteps((prev) => {
      if (prev.length <= 1) return prev;
      return prev
        .filter((s) => s.id !== stepId)
        .map((s, idx) =>
          idx === 0
            ? s
            : {
                ...s,
                name: s.name.replace(/^Step\s+\d+/, `Step ${idx + 1}`),
              },
        );
    });
    setChainRuns((prev) => {
      const next = { ...prev };
      delete next[stepId];
      return next;
    });
  };

  const handleSwitchChainStepPreset = (stepId: string, presetKey: ChainStepPresetKey) => {
    const preset =
      CHAIN_STEP_PRESETS.find((p) => p.key === presetKey) ?? CHAIN_STEP_PRESETS[0];
    setChainSteps((prev) =>
      prev.map((step, idx) =>
        step.id === stepId
          ? {
              ...step,
              preset: preset.key,
              name: `Step ${idx + 1} · ${preset.label}`,
              template: preset.template,
              temperature: preset.defaultTemperature,
              enableThinking: preset.defaultThinking,
            }
          : step,
      ),
    );
  };

  const handleUpdateChainStep = (
    stepId: string,
    patch: Partial<Pick<PromptChainStepConfig, 'name' | 'template' | 'temperature' | 'enableThinking'>>,
  ) => {
    setChainSteps((prev) =>
      prev.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
    );
  };

  const renumberChainSteps = useCallback((steps: PromptChainStepConfig[]): PromptChainStepConfig[] => {
    return steps.map((step, idx) => ({
      ...step,
      name: /^Step\s+\d+/.test(step.name)
        ? step.name.replace(/^Step\s+\d+/, `Step ${idx + 1}`)
        : step.name,
    }));
  }, []);

  const handleReorderChainSteps = useCallback(
    (nextSteps: PromptChainStepConfig[]) => {
      if (chainRunning) return;
      setChainSteps(renumberChainSteps(nextSteps));
    },
    [chainRunning, renumberChainSteps],
  );

  const handleMoveChainStep = useCallback(
    (fromIdx: number, delta: -1 | 1) => {
      if (chainRunning) return;
      setChainSteps((prev) => {
        const toIdx = fromIdx + delta;
        if (toIdx < 0 || toIdx >= prev.length) return prev;
        const copy = [...prev];
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, moved);
        return renumberChainSteps(copy);
      });
    },
    [chainRunning, renumberChainSteps],
  );

  // 🔗 依次流式执行多步链式管道（Step 1 → Step 2 → Step 3）
  const handleRunChainPipeline = async () => {
    if (!prompt || chainRunning || chainSteps.length === 0) return;
    if (!chainSteps[0].template.trim()) {
      showToast('Step 1 模板内容为空，无法启动管道', 'error');
      return;
    }

    chainAbortRef.current?.abort();
    const controller = new AbortController();
    chainAbortRef.current = controller;

    setChainRunning(true);
    setChainActiveStepId(null);

    // 重置所有步骤运行状态
    const initialRuns: Record<string, ChainStepRuntimeState> = {};
    for (const step of chainSteps) {
      initialRuns[step.id] = createEmptyChainRuntime();
    }
    setChainRuns(initialRuns);

    recordPromptUsage(prompt.id).catch(() => {});
    setPrompt((prev) => (prev ? { ...prev, use_count: (prev.use_count || 0) + 1 } : prev));

    const stepOutputs: Record<number, string> = {};
    let prevOutput = '';
    let halted = false;

    try {
      for (let i = 0; i < chainSteps.length; i += 1) {
        if (controller.signal.aborted) break;
        const step = chainSteps[i];
        const stepNum = i + 1;
        setChainActiveStepId(step.id);

        const resolved = resolveChainStepPayload(i, step.template, {
          prevOutput,
          stepOutputs,
          initialInput: labInput,
          variables: varValues,
        });

        const startMs = performance.now();
        setChainNowMs(startMs);
        setChainRuns((prev) => ({
          ...prev,
          [step.id]: {
            status: 'running',
            thinking: '',
            thinkingOpen: step.enableThinking,
            output: '',
            usage: null,
            error: null,
            startedAtMs: startMs,
            firstTokenAtMs: null,
            endedAtMs: null,
          },
        }));

        let stepBuffer = '';
        let stepFailed = false;
        let firstTokenRecorded = false;
        let textStarted = false;

        try {
          await streamPromptLab(
            {
              prompt: resolved.prompt,
              input_text: resolved.inputText,
              variables: {},
              enable_thinking: step.enableThinking,
              temperature: step.temperature,
              max_tokens: 1800,
            },
            (event: PromptStreamEvent) => {
              switch (event.type) {
                case 'reasoning': {
                  const now = performance.now();
                  if (!firstTokenRecorded && event.content) firstTokenRecorded = true;
                  setChainRuns((prev) => {
                    const cur = prev[step.id] ?? createEmptyChainRuntime();
                    return {
                      ...prev,
                      [step.id]: {
                        ...cur,
                        firstTokenAtMs: cur.firstTokenAtMs ?? (event.content ? now : null),
                        thinking: cur.thinking + event.content,
                      },
                    };
                  });
                  break;
                }
                case 'text': {
                  const now = performance.now();
                  stepBuffer += event.content;
                  const shouldCloseThinking = !textStarted;
                  if (!textStarted) textStarted = true;
                  if (!firstTokenRecorded && event.content) firstTokenRecorded = true;
                  setChainRuns((prev) => {
                    const cur = prev[step.id] ?? createEmptyChainRuntime();
                    return {
                      ...prev,
                      [step.id]: {
                        ...cur,
                        firstTokenAtMs: cur.firstTokenAtMs ?? (event.content ? now : null),
                        thinkingOpen: shouldCloseThinking ? false : cur.thinkingOpen,
                        output: cur.output + event.content,
                      },
                    };
                  });
                  break;
                }
                case 'usage':
                  setChainRuns((prev) => {
                    const cur = prev[step.id] ?? createEmptyChainRuntime();
                    return { ...prev, [step.id]: { ...cur, usage: event.usage } };
                  });
                  break;
                case 'done':
                  setChainRuns((prev) => {
                    const cur = prev[step.id] ?? createEmptyChainRuntime();
                    return {
                      ...prev,
                      [step.id]: {
                        ...cur,
                        usage: event.usage ?? cur.usage,
                        endedAtMs: performance.now(),
                      },
                    };
                  });
                  break;
                case 'error':
                  stepFailed = true;
                  setChainRuns((prev) => {
                    const cur = prev[step.id] ?? createEmptyChainRuntime();
                    return {
                      ...prev,
                      [step.id]: {
                        ...cur,
                        status: 'error',
                        error: event.message,
                        endedAtMs: performance.now(),
                      },
                    };
                  });
                  break;
              }
            },
            controller.signal,
          );
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            halted = true;
            setChainRuns((prev) => {
              const cur = prev[step.id] ?? createEmptyChainRuntime();
              return {
                ...prev,
                [step.id]: {
                  ...cur,
                  status: cur.output ? 'done' : 'idle',
                  endedAtMs: cur.endedAtMs ?? performance.now(),
                },
              };
            });
            break;
          }
          stepFailed = true;
          const msg = errorText(err, `Step ${stepNum} 流式执行失败`);
          setChainRuns((prev) => {
            const cur = prev[step.id] ?? createEmptyChainRuntime();
            return {
              ...prev,
              [step.id]: {
                ...cur,
                status: 'error',
                error: msg,
                endedAtMs: performance.now(),
              },
            };
          });
        }

        const endMs = performance.now();
        setChainNowMs(endMs);
        if (stepFailed) {
          halted = true;
          showToast(`Step ${stepNum} 执行失败，已中断后续管道步骤`, 'error');
          break;
        }

        setChainRuns((prev) => {
          const cur = prev[step.id] ?? createEmptyChainRuntime();
          return {
            ...prev,
            [step.id]: {
              ...cur,
              status: 'done',
              endedAtMs: cur.endedAtMs ?? endMs,
            },
          };
        });

        stepOutputs[stepNum] = stepBuffer;
        prevOutput = stepBuffer;
      }

      if (!halted && !controller.signal.aborted) {
        showToast(`链式管道 ${chainSteps.length} 步全部执行完成`, 'success');
      }
    } finally {
      setChainRunning(false);
      setChainActiveStepId(null);
      if (chainAbortRef.current === controller) {
        chainAbortRef.current = null;
      }
    }
  };

  const handleStopChainPipeline = () => {
    chainAbortRef.current?.abort();
    setChainRunning(false);
    setChainActiveStepId(null);
    showToast('已停止链式管道执行', 'info');
  };

  // 📊 批量变量测试集矩阵操作
  const handleAddBatchCase = () => {
    if (batchCases.length >= MAX_BATCH_CASES) {
      showToast(`最多支持 ${MAX_BATCH_CASES} 组测试输入用例对比`, 'info');
      return;
    }
    const nextIdx = batchCases.length + 1;
    const emptyVars: Record<string, string> = {};
    for (const v of variables) {
      emptyVars[v.key] = '';
    }
    const newCase: BatchEvalCaseInput = {
      id: `batch_case_${Date.now()}_${nextIdx}`,
      label: `用例 ${nextIdx} · 对比场景`,
      variables: emptyVars,
      inputText: '',
    };
    setBatchCases((prev) => [...prev, newCase]);
  };

  const handleRemoveBatchCase = (caseId: string) => {
    if (batchCases.length <= 2) {
      showToast('批量测试矩阵至少保留 2 组用例用于对比', 'info');
      return;
    }
    setBatchCases((prev) => prev.filter((c) => c.id !== caseId));
    setBatchResults((prev) => {
      const next = { ...prev };
      delete next[caseId];
      return next;
    });
  };

  const handleUpdateBatchCaseLabel = (caseId: string, label: string) => {
    setBatchCases((prev) => prev.map((c) => (c.id === caseId ? { ...c, label } : c)));
  };

  const handleUpdateBatchCaseVar = (caseId: string, varKey: string, val: string) => {
    setBatchCases((prev) =>
      prev.map((c) =>
        c.id === caseId ? { ...c, variables: { ...c.variables, [varKey]: val } } : c,
      ),
    );
  };

  const handleUpdateBatchCaseInput = (caseId: string, inputText: string) => {
    setBatchCases((prev) =>
      prev.map((c) => (c.id === caseId ? { ...c, inputText: inputText.slice(0, 2000) } : c)),
    );
  };

  const handleFillSampleBatchCases = () => {
    const samples = buildSampleBatchCases(variables, varValues, 3);
    setBatchCases(samples);
    setBatchResults({});
    showToast('已一键生成 3 组对比测试样例（常规 / 极端边界 / 容错）', 'success');
  };

  // 📊 顺序执行一组或多组 Batch Eval 用例
  const runBatchCasesSequential = async (targetCases: BatchEvalCaseInput[]) => {
    if (!prompt || batchRunning || targetCases.length === 0) return;
    if (!normalizedContent.trim()) {
      showToast('Prompt 模板为空，无法跑批', 'error');
      return;
    }

    batchAbortRef.current?.abort();
    const controller = new AbortController();
    batchAbortRef.current = controller;

    setBatchRunning(true);
    setBatchActiveCaseId(null);

    recordPromptUsage(prompt.id).catch(() => {});
    setPrompt((prev) => (prev ? { ...prev, use_count: (prev.use_count || 0) + 1 } : prev));

    let completedCount = 0;

    try {
      for (const testCase of targetCases) {
        if (controller.signal.aborted) break;
        setBatchActiveCaseId(testCase.id);

        const filledForCase = fillPromptTemplate(normalizedContent, testCase.variables);
        const startMs = performance.now();
        setBatchNowMs(startMs);
        setBatchResults((prev) => ({
          ...prev,
          [testCase.id]: {
            caseId: testCase.id,
            status: 'running',
            output: '',
            thinking: '',
            error: null,
            startedAtMs: startMs,
            firstTokenAtMs: null,
            endedAtMs: null,
            totalTokens: 0,
          },
        }));

        let firstTokenRecorded = false;
        let caseErrored = false;

        try {
          await streamPromptLab(
            {
              prompt: filledForCase,
              input_text: testCase.inputText.trim() || undefined,
              variables: {},
              enable_thinking: batchEnableThinking,
              temperature: batchTemperature,
              max_tokens: 1500,
            },
            (event: PromptStreamEvent) => {
              switch (event.type) {
                case 'reasoning': {
                  const now = performance.now();
                  if (!firstTokenRecorded && event.content) firstTokenRecorded = true;
                  setBatchResults((prev) => {
                    const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
                    return {
                      ...prev,
                      [testCase.id]: {
                        ...cur,
                        firstTokenAtMs: cur.firstTokenAtMs ?? (event.content ? now : null),
                        thinking: cur.thinking + event.content,
                      },
                    };
                  });
                  break;
                }
                case 'text': {
                  const now = performance.now();
                  if (!firstTokenRecorded && event.content) firstTokenRecorded = true;
                  setBatchResults((prev) => {
                    const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
                    return {
                      ...prev,
                      [testCase.id]: {
                        ...cur,
                        firstTokenAtMs: cur.firstTokenAtMs ?? (event.content ? now : null),
                        output: cur.output + event.content,
                      },
                    };
                  });
                  break;
                }
                case 'usage':
                  setBatchResults((prev) => {
                    const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
                    return {
                      ...prev,
                      [testCase.id]: { ...cur, totalTokens: event.usage.total_tokens || cur.totalTokens },
                    };
                  });
                  break;
                case 'done':
                  setBatchResults((prev) => {
                    const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
                    return {
                      ...prev,
                      [testCase.id]: {
                        ...cur,
                        totalTokens: event.usage?.total_tokens ?? cur.totalTokens,
                        endedAtMs: performance.now(),
                      },
                    };
                  });
                  break;
                case 'error':
                  caseErrored = true;
                  setBatchResults((prev) => {
                    const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
                    return {
                      ...prev,
                      [testCase.id]: {
                        ...cur,
                        status: 'error',
                        error: event.message,
                        endedAtMs: performance.now(),
                      },
                    };
                  });
                  break;
              }
            },
            controller.signal,
          );
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            setBatchResults((prev) => {
              const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
              return {
                ...prev,
                [testCase.id]: {
                  ...cur,
                  status: cur.output ? 'done' : 'idle',
                  endedAtMs: cur.endedAtMs ?? performance.now(),
                },
              };
            });
            break;
          }
          caseErrored = true;
          const msg = errorText(err, `${testCase.label} 运行失败`);
          setBatchResults((prev) => {
            const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
            return {
              ...prev,
              [testCase.id]: {
                ...cur,
                status: 'error',
                error: msg,
                endedAtMs: performance.now(),
              },
            };
          });
        }

        const endMs = performance.now();
        setBatchNowMs(endMs);
        if (!caseErrored) {
          completedCount += 1;
          setBatchResults((prev) => {
            const cur = prev[testCase.id] ?? createEmptyBatchResult(testCase.id);
            return {
              ...prev,
              [testCase.id]: {
                ...cur,
                status: 'done',
                endedAtMs: cur.endedAtMs ?? endMs,
              },
            };
          });
        }
      }

      if (!controller.signal.aborted && completedCount > 0) {
        showToast(`批量测试完成（成功 ${completedCount}/${targetCases.length} 组用例）`, 'success');
      }
    } finally {
      setBatchRunning(false);
      setBatchActiveCaseId(null);
      if (batchAbortRef.current === controller) {
        batchAbortRef.current = null;
      }
    }
  };

  const handleStopBatchEval = () => {
    batchAbortRef.current?.abort();
    setBatchRunning(false);
    setBatchActiveCaseId(null);
    showToast('已停止批量跑批', 'info');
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
              <button
                type="button"
                onClick={() => setQualityPanelOpen((v) => !v)}
                title="点击展开/收起 0ms 五维提示词工程结构诊断仪"
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold tabular-nums border transition-colors ${
                  qualityReport.totalScore >= 72
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-500/25'
                    : qualityReport.totalScore >= 55
                      ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-500/25'
                      : 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200/70 dark:border-rose-500/25'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>
                  工程分 {qualityReport.totalScore} · {qualityReport.grade}
                </span>
              </button>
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

          {/* 快捷操作按钮组（flex-wrap + 宽度上限防止挤压标题） */}
          <div className="flex flex-wrap items-center gap-2 lg:max-w-[560px] lg:justify-end">
            <m.button
              type="button"
              whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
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
              <AnimatePresence mode="wait" initial={false}>
                {copiedMode === 'raw' || copiedMode === 'filled' ? (
                  <m.span
                    key="check"
                    initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                    transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                    className="inline-flex items-center"
                  >
                    <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
                  </m.span>
                ) : (
                  <m.span
                    key="copy"
                    initial={isMotionOff ? false : { scale: 0.75, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={isMotionOff ? undefined : { scale: 0.75, opacity: 0 }}
                    transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                    className="inline-flex items-center"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </m.span>
                )}
              </AnimatePresence>
              <span>
                {copiedMode === 'raw' || copiedMode === 'filled'
                  ? '已复制'
                  : filledVarCount > 0
                    ? '复制已填充模板'
                    : '复制模板'}
              </span>
            </m.button>

            <button
              type="button"
              onClick={() => {
                setCodeGenTarget(workspaceMode === 'arena' && arenaDiff.hasChanges ? 'variantB' : 'base');
                setShowCodeGenModal(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-sky-200/90 dark:border-sky-500/35 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 text-xs font-semibold transition-colors"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>SDK 代码生成</span>
            </button>

            <button
              type="button"
              data-testid="open-agent-skill-compiler"
              onClick={() => {
                setSkillSourceTarget(workspaceMode === 'arena' && arenaDiff.hasChanges ? 'variantB' : 'base');
                setShowSkillCompilerModal(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20 text-xs font-semibold transition-colors"
            >
              <Package className="w-3.5 h-3.5" />
              <span>编译 Agent 技能包</span>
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

      {/* ===== 0ms 五维提示词工程结构诊断仪 ===== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-950/40">
          <button
            type="button"
            onClick={() => setQualityPanelOpen((v) => !v)}
            className="flex items-center gap-2 text-left min-w-0"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
              0ms 提示词工程结构诊断仪
            </span>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-bold tabular-nums ${
                qualityReport.totalScore >= 72
                  ? 'bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                  : qualityReport.totalScore >= 55
                    ? 'bg-amber-100/80 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300'
                    : 'bg-rose-100/80 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'
              }`}
            >
              {qualityReport.totalScore} / 100 · {qualityReport.grade}（{qualityReport.gradeLabel}）
            </span>
            {qualityPanelOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {qualityReport.totalScore < 90 && (
              <button
                type="button"
                onClick={handleApplyQualitySuggestionsToOptimize}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-semibold transition-colors"
              >
                <Wand2 className="w-3 h-3" />
                <span>按诊断建议 AI 润色</span>
              </button>
            )}
          </div>
        </div>

        {qualityPanelOpen && (
          <div className="p-4 sm:p-5 border-t border-slate-200/70 dark:border-slate-800 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {qualityReport.dimensions.map((dim) => {
                const pct = Math.round((dim.score / dim.maxScore) * 100);
                const barCls =
                  dim.status === 'strong'
                    ? 'bg-emerald-500'
                    : dim.status === 'ok'
                      ? 'bg-amber-500'
                      : 'bg-rose-500';
                const scoreCls =
                  dim.status === 'strong'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : dim.status === 'ok'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-rose-600 dark:text-rose-400';

                return (
                  <div
                    key={dim.key}
                    className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1.5 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {dim.shortLabel}
                      </span>
                      <span className={`text-xs font-mono font-bold tabular-nums ${scoreCls}`}>
                        {dim.score}/{dim.maxScore}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barCls}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">
                      {dim.matchedSignals.length > 0
                        ? `命中：${dim.matchedSignals.join(' · ')}`
                        : dim.tip}
                    </p>
                  </div>
                );
              })}
            </div>

            {qualityReport.topSuggestions.length > 0 && (
              <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 px-3.5 py-2.5 flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  精炼改进提示
                </span>
                <ul className="space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {qualityReport.topSuggestions.map((tip, idx) => (
                    <li key={idx} className="leading-relaxed">
                      • {tip}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===== 工作台 4.0 模式切换栏：标准实验室 / ⚔️ A/B 竞技场 / 🔗 链式管道 / 📊 批量测试集 ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5">
        <div
          role="tablist"
          aria-label="Prompt 工作台模式切换"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 max-w-full"
        >
          {(
            [
              {
                key: 'standard' as const,
                label: '标准实验室',
                icon: <FlaskConical className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />,
                badge: null,
                badgeCls: '',
              },
              {
                key: 'arena' as const,
                label: 'A/B 竞技场',
                icon: <Swords className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />,
                badge: 'PRO',
                badgeCls:
                  'bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300',
              },
              {
                key: 'chain' as const,
                label: '多步链式管道',
                icon: <Workflow className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />,
                badge: `${chainSteps.length}步`,
                badgeCls:
                  'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
              },
              {
                key: 'batch' as const,
                label: '批量测试集',
                icon: <Table2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />,
                badge: 'EVAL',
                badgeCls:
                  'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300',
              },
            ] as const
          ).map((modeTab) => {
            const isActive = workspaceMode === modeTab.key;
            return (
              <button
                key={modeTab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setWorkspaceMode(modeTab.key)}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <m.span
                    layoutId={allowSpringLayout ? 'prompt-workspace-mode' : undefined}
                    transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-white dark:bg-slate-800 shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  {modeTab.icon}
                  <span>{modeTab.label}</span>
                  {modeTab.badge && (
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${modeTab.badgeCls}`}>
                      {modeTab.badge}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {savedForkCount > 0 && (
            <Link
              to="/prompts"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-violet-200/80 dark:border-violet-500/30 bg-violet-50/70 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 font-medium hover:bg-violet-100/70 dark:hover:bg-violet-500/20 transition-colors"
            >
              <GitFork className="w-3.5 h-3.5" />
              <span>已派生 {savedForkCount} 版</span>
            </Link>
          )}
          <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden xl:inline">
            {workspaceMode === 'arena'
              ? '双路 SSE 并发盲测 · 实时 TTFT/吐字速率遥测 · 零依赖词级 Diff'
              : workspaceMode === 'chain'
                ? '多步 {{prev_output}} 串联流式执行 · 实时传递链路 · 一键导出 JSON / Python 编排代码'
                : workspaceMode === 'batch'
                  ? '多组变量测试用例顺序跑批 · 横向输出稳定性对比 · 一键导出 Markdown 评测报告'
                  : '支持自动变量填槽、SSE 流式试跑、AI 一键润色与 4 语言 SDK 导出'}
          </span>
        </div>
      </div>

      {workspaceMode === 'chain' ? (
        /* ===== 🔗 多步链式 Agentic Pipeline（最多 3 步串联流式执行） ===== */
        <div className="space-y-5">
          {/* 1. 管道控制栏 + 变量注入 + 编排导出 */}
          <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Workflow className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  多步链式管道（Prompt Chain Pipeline）
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                  {chainSteps.length} / {MAX_CHAIN_STEPS} 步串联
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(chainExportJson, 'chainJson', '完整管道编排 JSON')
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                >
                  {copiedMode === 'chainJson' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Code2 className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedMode === 'chainJson' ? 'JSON 已复制' : '复制编排 JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(chainExportPython, 'chainPy', 'Python 链式管道代码')
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-sky-200/80 dark:border-sky-500/35 bg-sky-50/70 dark:bg-sky-500/10 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 transition-colors"
                >
                  {copiedMode === 'chainPy' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Terminal className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedMode === 'chainPy' ? 'Python 已复制' : '复制 Python 代码'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setChainExportPreview((prev) =>
                      prev === 'none' ? 'python' : prev === 'python' ? 'json' : 'none',
                    )
                  }
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  <span>
                    {chainExportPreview === 'none'
                      ? '预览代码'
                      : chainExportPreview === 'python'
                        ? '切换 JSON 预览'
                        : '收起预览'}
                  </span>
                </button>
              </div>
            </div>

            {chainExportPreview !== 'none' && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>
                    {chainExportPreview === 'python'
                      ? 'prompt_chain_pipeline.py (AsyncOpenAI)'
                      : 'prompt_chain_pipeline.json (devlog.prompt_chain.v1)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setChainExportPreview('none')}
                    className="text-slate-400 hover:text-white"
                  >
                    收起
                  </button>
                </div>
                <pre className="p-3.5 text-xs font-mono leading-relaxed overflow-x-auto max-h-64 overflow-y-auto">
                  <code>{chainExportPreview === 'python' ? chainExportPython : chainExportJson}</code>
                </pre>
              </div>
            )}

            {/* 共享变量填槽（透传至 Step 1 及引用变量的步骤） */}
            {variables.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {variables.map((v) => (
                  <div key={v.key} className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                        {v.key}
                      </label>
                      <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                        {v.rawToken}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={varValues[v.key] || ''}
                      onChange={(e) =>
                        setVarValues((prev) => ({ ...prev, [v.key]: e.target.value }))
                      }
                      disabled={chainRunning}
                      placeholder={v.placeholder}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Step 1 初始输入 + 启动/停止按钮 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-8 space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Step 1 初始业务输入 / 待处理材料（可选，下游步骤可用 {'{{initial_input}}'} 再次引用）
                </label>
                <textarea
                  value={labInput}
                  onChange={(e) => setLabInput(e.target.value.slice(0, 4000))}
                  rows={2}
                  disabled={chainRunning}
                  placeholder="粘贴初始需求、文章草稿或代码片段，Step 1 完成后自动通过 {{prev_output}} 串联到后续审查/精炼/代码步骤…"
                  className="w-full p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 resize-y"
                />
              </div>

              <div className="lg:col-span-4 flex flex-col gap-2">
                {chainRunning ? (
                  <button
                    type="button"
                    onClick={handleStopChainPipeline}
                    className="w-full h-10 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>停止链式管道</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunChainPipeline()}
                    className="w-full h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-sm"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>▶ 运行链式管道（{chainSteps.length} 步）</span>
                  </button>
                )}

                {chainSteps.length < MAX_CHAIN_STEPS && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CHAIN_STEP_PRESETS.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        disabled={chainRunning}
                        onClick={() => handleAddChainStep(preset.key)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 hover:border-emerald-400 dark:hover:border-emerald-500/50 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        <span>
                          {preset.badge} {preset.label.slice(0, 6)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 2. 多步串联节点流水线卡片（支持拖拽重排执行顺序 + 上/下移按钮无障碍兜底） */}
          <SortableList
            items={chainSteps}
            getId={(step) => step.id}
            disabled={chainRunning}
            onReorder={handleReorderChainSteps}
            className="space-y-3"
            renderOverlay={(step) => (
              <div className="rounded-2xl border border-emerald-400 bg-white/95 dark:bg-slate-900/95 px-4 py-3 flex items-center gap-2.5 text-xs font-semibold text-slate-900 dark:text-white">
                <Workflow className="w-4 h-4 text-emerald-500 shrink-0" />
                <span className="truncate">{step.name}</span>
              </div>
            )}
            renderItem={(step, idx) => {
              const stepNum = idx + 1;
              const run = chainRuns[step.id] ?? createEmptyChainRuntime();
              const prevStep = idx > 0 ? chainSteps[idx - 1] : null;
              const prevRun = prevStep ? chainRuns[prevStep.id] : undefined;
              const isActive = chainActiveStepId === step.id;
              const telemetry = calculateStreamTelemetry({
                startedAtMs: run.startedAtMs,
                firstTokenAtMs: run.firstTokenAtMs,
                endedAtMs: run.endedAtMs,
                nowMs: chainNowMs,
                outputChars: run.output.length,
              });
              const explicitRef = idx > 0 && hasChainOutputReference(step.template);

              return (
                <div className="space-y-3">
                  {/* 节点间产物传递链路可视化连接器 */}
                  {idx > 0 && (
                    <div className="flex items-center justify-center py-0.5">
                      <div className="inline-flex flex-wrap items-center justify-center gap-1.5 px-3 py-1 rounded-full border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                        <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Step {stepNum - 1} 产物
                          {prevRun?.output ? `（${prevRun.output.length} 字）` : ''}
                        </span>
                        <span className="opacity-60">──▶</span>
                        <span className="px-1.5 py-0.2 rounded bg-white/80 dark:bg-slate-900/70">
                          {explicitRef ? '{{prev_output}}' : '自动注入 input_text'}
                        </span>
                        <span className="opacity-60">──▶</span>
                        <span>Step {stepNum}</span>
                      </div>
                    </div>
                  )}

                  <section
                    data-chain-step-id={step.id}
                    className={`rounded-2xl border bg-white dark:bg-slate-900 overflow-hidden transition-colors ${
                      isActive
                        ? 'border-emerald-400 dark:border-emerald-500 ring-2 ring-emerald-500/15'
                        : run.status === 'error'
                          ? 'border-rose-300 dark:border-rose-500/40'
                          : 'border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    {/* 步骤头 */}
                    <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <DragHandleButton
                          ariaLabel={`拖拽调整 Step ${stepNum} 执行顺序`}
                          disabled={chainRunning}
                          data-testid={`chain-step-drag-${step.id}`}
                        />
                        <span
                          className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-xs font-mono font-bold shrink-0 ${
                            run.status === 'done'
                              ? 'bg-emerald-600 text-white'
                              : isActive
                                ? 'bg-sky-600 text-white'
                                : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                          }`}
                        >
                          {stepNum}
                        </span>
                        <input
                          type="text"
                          value={step.name}
                          disabled={chainRunning}
                          onChange={(e) =>
                            handleUpdateChainStep(step.id, { name: e.target.value.slice(0, 60) })
                          }
                          aria-label={`Step ${stepNum} 名称`}
                          className="min-w-0 w-48 sm:w-64 bg-transparent text-xs sm:text-sm font-semibold text-slate-900 dark:text-white outline-none border-b border-transparent focus:border-emerald-500"
                        />
                        {run.status === 'running' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>执行中</span>
                          </span>
                        )}
                        {run.status === 'done' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono tabular-nums bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                            <Check className="w-3 h-3" />
                            <span>
                              {telemetry.elapsedSeconds.toFixed(2)}s · {run.output.length} 字
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* 无障碍上移/下移按钮（与拖拽手柄互为备份） */}
                        {chainSteps.length > 1 && (
                          <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5">
                            <button
                              type="button"
                              disabled={chainRunning || idx === 0}
                              onClick={() => handleMoveChainStep(idx, -1)}
                              aria-label={`上移 Step ${stepNum}`}
                              title="上移一步"
                              className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-35"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={chainRunning || idx === chainSteps.length - 1}
                              onClick={() => handleMoveChainStep(idx, 1)}
                              aria-label={`下移 Step ${stepNum}`}
                              title="下移一步"
                              className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-35"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                        {/* 思考开关 + 温度选择 */}
                        <button
                          type="button"
                          disabled={chainRunning}
                          onClick={() =>
                            handleUpdateChainStep(step.id, {
                              enableThinking: !step.enableThinking,
                            })
                          }
                          className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                            step.enableThinking
                              ? 'border-sky-400 dark:border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                              : 'border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Brain className="w-3 h-3" />
                          <span>思考 {step.enableThinking ? '开' : '关'}</span>
                        </button>
                        <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5">
                          {TEMPERATURE_PRESETS.map((p) => (
                            <button
                              key={p.value}
                              type="button"
                              disabled={chainRunning}
                              onClick={() =>
                                handleUpdateChainStep(step.id, { temperature: p.value })
                              }
                              className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono transition-colors ${
                                step.temperature === p.value
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {p.value}
                            </button>
                          ))}
                        </div>
                        {idx === 0 ? (
                          <button
                            type="button"
                            disabled={chainRunning}
                            onClick={() =>
                              handleUpdateChainStep(step.id, { template: normalizedContent })
                            }
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>同步主模板</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={chainRunning}
                            onClick={() => handleRemoveChainStep(step.id)}
                            title="移除该步骤"
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>移除</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 下游步骤预设快捷切换条 */}
                    {idx > 0 && (
                      <div className="px-4 sm:px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-slate-50/30 dark:bg-slate-950/20">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 mr-1">
                            步骤预设：
                          </span>
                          {CHAIN_STEP_PRESETS.map((preset) => {
                            const selected = step.preset === preset.key;
                            return (
                              <button
                                key={preset.key}
                                type="button"
                                disabled={chainRunning}
                                onClick={() => handleSwitchChainStepPreset(step.id, preset.key)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                  selected
                                    ? 'border-emerald-400 dark:border-emerald-500 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                                }`}
                              >
                                <span>{preset.badge}</span>
                                <span>{preset.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1 text-[10.5px] font-mono">
                          <button
                            type="button"
                            disabled={chainRunning}
                            onClick={() =>
                              handleUpdateChainStep(step.id, {
                                template: `${step.template}\n{{prev_output}}`,
                              })
                            }
                            className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25 hover:bg-sky-100 dark:hover:bg-sky-500/20"
                          >
                            + {'{{prev_output}}'}
                          </button>
                          <button
                            type="button"
                            disabled={chainRunning}
                            onClick={() =>
                              handleUpdateChainStep(step.id, {
                                template: `${step.template}\n{{step1_output}}`,
                              })
                            }
                            className="px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-200/70 dark:border-violet-500/25 hover:bg-violet-100 dark:hover:bg-violet-500/20"
                          >
                            + {'{{step1_output}}'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 步骤编辑器 + 流式产物双栏 */}
                    <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-5 space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span>Step {stepNum} 指令模板</span>
                          <span className="font-mono tabular-nums">{step.template.length} 字符</span>
                        </div>
                        <textarea
                          value={step.template}
                          disabled={chainRunning}
                          onChange={(e) =>
                            handleUpdateChainStep(step.id, { template: e.target.value })
                          }
                          rows={7}
                          className="w-full p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs font-mono leading-relaxed text-slate-800 dark:text-slate-200 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 resize-y"
                        />
                      </div>

                      <div className="lg:col-span-7 flex flex-col rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 overflow-hidden min-w-0">
                        <div className="px-3.5 py-2 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                            {run.status === 'running' && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                            )}
                            <span>Step {stepNum} 流式产物</span>
                          </span>
                          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                            {telemetry.ttftMs !== null && <span>TTFT {telemetry.ttftMs}ms</span>}
                            {run.startedAtMs !== null && (
                              <span>{telemetry.elapsedSeconds.toFixed(2)}s</span>
                            )}
                            {run.output && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyText(
                                    run.output,
                                    `chainStep:${step.id}`,
                                    `Step ${stepNum} 输出`,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                              >
                                {copiedMode === `chainStep:${step.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedMode === `chainStep:${step.id}` ? '已复制' : '复制'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {run.error && (
                          <div className="mx-3.5 mt-3 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                            {run.error}
                          </div>
                        )}

                        {run.thinking && (
                          <div className="mx-3.5 mt-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setChainRuns((prev) => {
                                  const cur = prev[step.id] ?? createEmptyChainRuntime();
                                  return {
                                    ...prev,
                                    [step.id]: { ...cur, thinkingOpen: !cur.thinkingOpen },
                                  };
                                })
                              }
                              className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300"
                            >
                              <span className="inline-flex items-center gap-1">
                                <Brain className="w-3 h-3 text-sky-500" />
                                <span>思考过程（{run.thinking.length} 字）</span>
                              </span>
                              {run.thinkingOpen ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronRight className="w-3 h-3" />
                              )}
                            </button>
                            {run.thinkingOpen && (
                              <div className="px-3 pb-2.5 pt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-words max-h-32 overflow-y-auto border-t border-slate-200/60 dark:border-slate-800/70">
                                {run.thinking}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="p-3.5 min-h-[160px] max-h-[360px] overflow-y-auto text-sm flex-1">
                          {run.output || run.status === 'running' ? (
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
                                {run.output || '等待上一步产物与首字流式返回…'}
                              </MarkdownContent>
                            </Suspense>
                          ) : (
                            <div className="h-full min-h-[130px] flex flex-col items-center justify-center text-center text-xs text-slate-400 dark:text-slate-500 gap-1">
                              <Workflow className="w-4 h-4 opacity-50" />
                              <span>
                                {idx === 0
                                  ? '点击上方「▶ 运行链式管道」开始 Step 1 初稿生成'
                                  : `Step ${stepNum - 1} 完成后将自动注入 {{prev_output}} 并流式执行本步`}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              );
            }}
          />
        </div>
      ) : workspaceMode === 'batch' ? (
        /* ===== 📊 批量变量测试集矩阵（Batch Eval Matrix） ===== */
        <div className="space-y-5">
          {/* 1. 控制台 + 稳定性统计 KPI 条 */}
          <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Table2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  批量变量测试集矩阵（Batch Eval Matrix）
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/25">
                  {batchCases.length} 组测试输入 ·{' '}
                  {variables.length > 0 ? `${variables.length} 个模板变量` : '对比测试输入模式'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={handleFillSampleBatchCases}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-amber-400 dark:hover:border-amber-500/50 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>一键填 3 组对比样例</span>
                </button>
                {batchCases.length < MAX_BATCH_CASES && (
                  <button
                    type="button"
                    disabled={batchRunning}
                    onClick={handleAddBatchCase}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 transition-colors disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加用例</span>
                  </button>
                )}
                {batchSummary.completedCases > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        exportBatchEvalReportMarkdown(prompt.title, batchCases, batchResults),
                        'batchReport',
                        'Batch Eval Markdown 报告',
                      )
                    }
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    {copiedMode === 'batchReport' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedMode === 'batchReport' ? '报告已复制' : '复制评测报告'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* 跑批参数 + 启动按钮 */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={() => setBatchEnableThinking((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                    batchEnableThinking
                      ? 'border-sky-400 dark:border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Brain className="w-3.5 h-3.5" />
                  <span>深度思考 {batchEnableThinking ? '开' : '关'}</span>
                </button>

                <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-0.5">
                  {TEMPERATURE_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      disabled={batchRunning}
                      onClick={() => setBatchTemperature(p.value)}
                      className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        batchTemperature === p.value
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                {batchRunning ? (
                  <button
                    type="button"
                    onClick={handleStopBatchEval}
                    className="h-9 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>停止顺序跑批</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void runBatchCasesSequential(batchCases)}
                    className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-sm"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>▶ 一键顺序跑批（{batchCases.length} 组用例）</span>
                  </button>
                )}
              </div>
            </div>

            {/* 稳定性评测 KPI 摘要条 */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
              <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5">
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">完成进度</div>
                <div className="mt-0.5 text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                  {batchSummary.completedCases} / {batchSummary.totalCases}
                  {batchSummary.failedCases > 0 ? `（${batchSummary.failedCases} 失败）` : ''}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5">
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">平均耗时</div>
                <div className="mt-0.5 text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                  {batchSummary.completedCases > 0
                    ? `${batchSummary.avgElapsedSeconds.toFixed(2)} s`
                    : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5">
                <div className="text-[10.5px] text-slate-400 dark:text-slate-500">
                  输出长度分布
                </div>
                <div className="mt-0.5 text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                  {batchSummary.completedCases > 0
                    ? `${batchSummary.minChars} ~ ${batchSummary.maxChars} 字`
                    : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5">
                <div className="flex items-center gap-1 text-[10.5px] text-slate-400 dark:text-slate-500">
                  <BarChart3 className="w-3 h-3 text-amber-500" />
                  <span>输出稳定性评分</span>
                </div>
                <div
                  className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                    batchSummary.stabilityScore !== null && batchSummary.stabilityScore >= 70
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : batchSummary.stabilityScore !== null
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {batchSummary.stabilityScore !== null
                    ? `${batchSummary.stabilityScore}/100 · ${batchSummary.stabilityLabel}`
                    : batchSummary.stabilityLabel}
                </div>
              </div>
            </div>
          </section>

          {/* 2. 多组用例横向对比矩阵（2~4 列自适应） */}
          <section
            className={`grid grid-cols-1 gap-4 ${
              batchCases.length >= 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
            }`}
          >
            {batchCases.map((testCase, idx) => {
              const res = batchResults[testCase.id] ?? createEmptyBatchResult(testCase.id);
              const isCaseActive = batchActiveCaseId === testCase.id;
              const telemetry = calculateStreamTelemetry({
                startedAtMs: res.startedAtMs,
                firstTokenAtMs: res.firstTokenAtMs,
                endedAtMs: res.endedAtMs,
                nowMs: batchNowMs,
                outputChars: res.output.length,
              });

              return (
                <div
                  key={testCase.id}
                  className={`rounded-2xl border bg-white dark:bg-slate-900 overflow-hidden flex flex-col min-w-0 ${
                    isCaseActive
                      ? 'border-amber-400 dark:border-amber-500 ring-2 ring-amber-500/15'
                      : res.status === 'error'
                        ? 'border-rose-300 dark:border-rose-500/40'
                        : 'border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  {/* 用例卡片头 */}
                  <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-mono font-bold shrink-0">
                        {idx + 1}
                      </span>
                      <input
                        type="text"
                        value={testCase.label}
                        disabled={batchRunning}
                        onChange={(e) =>
                          handleUpdateBatchCaseLabel(testCase.id, e.target.value.slice(0, 48))
                        }
                        aria-label={`测试用例 ${idx + 1} 名称`}
                        className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none border-b border-transparent focus:border-amber-500"
                      />
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={batchRunning}
                        onClick={() => void runBatchCasesSequential([testCase])}
                        title="单独重跑此用例"
                        className="p-1 rounded-md text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                      {batchCases.length > 2 && (
                        <button
                          type="button"
                          disabled={batchRunning}
                          onClick={() => handleRemoveBatchCase(testCase.id)}
                          title="删除用例"
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 变量输入表单区 */}
                  <div className="p-3.5 border-b border-slate-100 dark:border-slate-800/80 space-y-2.5 bg-slate-50/30 dark:bg-slate-950/20">
                    {variables.length > 0 && (
                      <div className="space-y-2">
                        {variables.map((v) => (
                          <div key={v.key} className="space-y-0.5">
                            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center justify-between gap-1">
                              <span className="truncate">{v.key}</span>
                              <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                {v.rawToken}
                              </span>
                            </label>
                            <input
                              type="text"
                              value={testCase.variables[v.key] || ''}
                              disabled={batchRunning}
                              onChange={(e) =>
                                handleUpdateBatchCaseVar(testCase.id, v.key, e.target.value)
                              }
                              placeholder={`为用例 ${idx + 1} 填写「${v.key}」…`}
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-0.5">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {variables.length > 0 ? '补充输入（可选）' : `测试输入样例 #${idx + 1}`}
                      </label>
                      <textarea
                        value={testCase.inputText}
                        disabled={batchRunning}
                        onChange={(e) => handleUpdateBatchCaseInput(testCase.id, e.target.value)}
                        rows={variables.length > 0 ? 1 : 2}
                        placeholder={
                          variables.length > 0
                            ? '可选补充上下文…'
                            : '填写不同输入样例横向对比输出稳定性…'
                        }
                        className="w-full p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 resize-y"
                      />
                    </div>
                  </div>

                  {/* 输出对比区 */}
                  <div className="p-3.5 min-h-[210px] max-h-[420px] overflow-y-auto text-sm flex-1">
                    {res.error && (
                      <div className="mb-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                        {res.error}
                      </div>
                    )}
                    {res.output || res.status === 'running' ? (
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
                          {res.output || '流式生成中…'}
                        </MarkdownContent>
                      </Suspense>
                    ) : (
                      <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center text-xs text-slate-400 dark:text-slate-500 gap-1">
                        <Table2 className="w-4 h-4 opacity-50" />
                        <span>等待顺序跑批输出</span>
                      </div>
                    )}
                  </div>

                  {/* 卡片底栏遥测 */}
                  <div className="px-3.5 py-2 border-t border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-2.5">
                      <span>
                        {res.status === 'running'
                          ? '运行中…'
                          : res.startedAtMs !== null
                            ? `${telemetry.elapsedSeconds.toFixed(2)}s`
                            : '待运行'}
                      </span>
                      <span>{res.output.length} 字</span>
                      {res.totalTokens > 0 && <span>{res.totalTokens} tok</span>}
                    </div>
                    {res.output && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            res.output,
                            `batchCase:${testCase.id}`,
                            `${testCase.label} 输出`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                      >
                        {copiedMode === `batchCase:${testCase.id}` ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedMode === `batchCase:${testCase.id}` ? '已复制' : '复制'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      ) : workspaceMode === 'arena' ? (
        /* ===== ⚔️ 双路流式 A/B 对比竞技场 ===== */
        <div className="space-y-5">
          {/* 1. 共享变量填槽 + 补充输入 + 参数同步控制栏 */}
          <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Swords className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  双路并发盲测控制台
                </h2>
                {arenaVariables.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                    共享 {arenaVariables.length} 个变量槽位
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* 参数同步 / 独立模式开关 */}
                <button
                  type="button"
                  disabled={arenaAnyStreaming}
                  onClick={() => setArenaSyncParams((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                    arenaSyncParams
                      ? 'border-sky-300 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : 'border-violet-300 dark:border-violet-500/40 bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300'
                  }`}
                >
                  <Gauge className="w-3.5 h-3.5" />
                  <span>{arenaSyncParams ? 'A/B 同步参数' : 'A/B 独立参数'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setArenaShowDiff((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                    arenaShowDiff
                      ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <GitCompare className="w-3.5 h-3.5" />
                  <span>{arenaShowDiff ? '隐藏词级 Diff' : '查看词级 Diff'}</span>
                </button>
              </div>
            </div>

            {/* 共享变量填槽网格 */}
            {arenaVariables.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                {arenaVariables.map((v) => (
                  <div key={v.key} className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                        {v.key}
                      </label>
                      <span className="text-[10.5px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                        {v.rawToken}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={varValues[v.key] || ''}
                      onChange={(e) =>
                        setVarValues((prev) => ({ ...prev, [v.key]: e.target.value }))
                      }
                      disabled={arenaAnyStreaming}
                      placeholder={v.placeholder}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* 共享测试样例输入 + 发起/停止按钮 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-8 space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  共享测试输入 / 待处理样例（可选，将同时注入 A/B 两路）
                </label>
                <textarea
                  value={labInput}
                  onChange={(e) => setLabInput(e.target.value.slice(0, 4000))}
                  rows={2}
                  disabled={arenaAnyStreaming}
                  placeholder="输入一段相同的测试问题、代码或文本，横向盲测 Variant A 与 Variant B 的生成质量与速度…"
                  className="w-full p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 resize-y"
                />
              </div>

              <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-2">
                {arenaAnyStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopArenaBoth}
                    className="w-full h-10 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>停止双路流式生成</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunArenaBoth()}
                    className="w-full h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-sm"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>双路并发盲测</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAdoptVariantBAsFork}
                  disabled={!variantB.trim()}
                  className="w-full h-9 px-3 rounded-xl border border-violet-300/90 dark:border-violet-500/40 bg-violet-50/70 dark:bg-violet-500/10 hover:bg-violet-100/80 dark:hover:bg-violet-500/20 text-violet-700 dark:text-violet-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <GitFork className="w-3.5 h-3.5" />
                  <span>采纳 B 版保存至我的 Fork</span>
                </button>
              </div>
            </div>
          </section>

          {/* 2. 并排编辑器：Variant A（基线版）vs Variant B（改写版 / AI 润色版） */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Variant A 卡片 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-mono font-bold">
                    A
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    Variant A · 基线版
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={arenaAnyStreaming}
                    onClick={() => setVariantA(normalizedContent)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>重置原版</span>
                  </button>
                </div>
              </div>

              <div className="p-3.5 space-y-3 flex-1 flex flex-col">
                <textarea
                  value={variantA}
                  onChange={(e) => setVariantA(e.target.value)}
                  disabled={arenaAnyStreaming}
                  rows={8}
                  className="w-full flex-1 p-3 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 text-xs font-mono leading-relaxed text-slate-800 dark:text-slate-200 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 resize-y"
                />
                {/* A 路参数控制（同步模式下自动联动 B 路） */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={arenaAnyStreaming}
                    onClick={() => setArenaThinkingA((v) => !v)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                      arenaThinkingA
                        ? 'border-sky-400 dark:border-sky-500 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Brain className="w-3 h-3" />
                    <span>思考 {arenaThinkingA ? '开' : '关'}</span>
                  </button>
                  <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-0.5">
                    {TEMPERATURE_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        disabled={arenaAnyStreaming}
                        onClick={() => setArenaTempA(p.value)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors ${
                          arenaTempA === p.value
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {p.value}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Variant B 卡片 */}
            <div className="rounded-2xl border border-violet-200/80 dark:border-violet-500/30 bg-white dark:bg-slate-900 overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-violet-200/60 dark:border-violet-500/20 flex flex-wrap items-center justify-between gap-2 bg-violet-50/40 dark:bg-violet-500/5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-violet-600 text-white text-[11px] font-mono font-bold">
                    B
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    Variant B · 改写 / 润色版
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={arenaAnyStreaming || arenaOptStreaming}
                    onClick={() => setVariantB(variantA)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
                  >
                    <span>同步 A 版</span>
                  </button>
                  <button
                    type="button"
                    disabled={arenaAnyStreaming || arenaOptStreaming}
                    onClick={() => void handleGenerateVariantBWithAI()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold transition-colors disabled:opacity-50"
                  >
                    {arenaOptStreaming ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Wand2 className="w-3 h-3" />
                    )}
                    <span>{arenaOptStreaming ? '润色中…' : 'AI 润色生成 B 版'}</span>
                  </button>
                </div>
              </div>

              <div className="p-3.5 space-y-3 flex-1 flex flex-col">
                <textarea
                  value={variantB}
                  onChange={(e) => setVariantB(e.target.value)}
                  disabled={arenaAnyStreaming}
                  rows={8}
                  placeholder="在此改写 Prompt 措辞、调整结构或点击右上角「AI 润色生成 B 版」…"
                  className="w-full flex-1 p-3 rounded-xl border border-violet-200/70 dark:border-violet-500/25 bg-slate-50/70 dark:bg-slate-950/70 text-xs font-mono leading-relaxed text-slate-800 dark:text-slate-200 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/15 resize-y"
                />
                {/* B 路参数控制 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={arenaAnyStreaming || arenaSyncParams}
                    onClick={() => setArenaThinkingB((v) => !v)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-60 ${
                      effectiveThinkingB
                        ? 'border-violet-400 dark:border-violet-500 bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300'
                        : 'border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Brain className="w-3 h-3" />
                    <span>
                      思考 {effectiveThinkingB ? '开' : '关'}
                      {arenaSyncParams ? '（跟随 A）' : ''}
                    </span>
                  </button>
                  <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 p-0.5">
                    {TEMPERATURE_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        disabled={arenaAnyStreaming || arenaSyncParams}
                        onClick={() => setArenaTempB(p.value)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors disabled:opacity-60 ${
                          effectiveTempB === p.value
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {p.value}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 3. 内置轻量零依赖 词/行级 Diff 视图 */}
          {arenaShowDiff && (
            <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    实时词/行级 Diff（Variant A → Variant B）
                  </h3>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                  {arenaDiff.hasChanges ? (
                    <>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        +{arenaDiff.stats.addedChars} 字
                      </span>
                      <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300">
                        -{arenaDiff.stats.removedChars} 字
                      </span>
                      <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                        ({arenaDiff.stats.modifiedLines} 改 / {arenaDiff.stats.addedLines} 增 /{' '}
                        {arenaDiff.stats.removedLines} 删)
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-400 dark:text-slate-500">
                      两版内容一致 · 修改 Variant B 或点击「AI 润色生成 B 版」即时查看差异
                    </span>
                  )}
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto bg-slate-50/70 dark:bg-slate-950/70 font-mono text-xs divide-y divide-slate-200/50 dark:divide-slate-800/60">
                {arenaDiff.lines.map((line, idx) => {
                  const rowCls =
                    line.type === 'add'
                      ? 'bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                      : line.type === 'remove'
                        ? 'bg-rose-50/80 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200'
                        : line.type === 'modify'
                          ? 'bg-amber-50/40 dark:bg-amber-500/5 text-slate-800 dark:text-slate-200'
                          : 'text-slate-500 dark:text-slate-400';
                  const sign =
                    line.type === 'add'
                      ? '+'
                      : line.type === 'remove'
                        ? '-'
                        : line.type === 'modify'
                          ? '~'
                          : ' ';
                  return (
                    <div key={idx} className={`flex items-start gap-2 px-3 py-1 leading-relaxed ${rowCls}`}>
                      <span className="w-7 shrink-0 text-right select-none text-[10px] opacity-50 tabular-nums">
                        {line.newLineNumber ?? line.oldLineNumber ?? ''}
                      </span>
                      <span className="w-3 shrink-0 select-none font-bold opacity-70">{sign}</span>
                      <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                        {line.type === 'modify' && line.tokens ? (
                          line.tokens.map((tok, tIdx) => {
                            if (tok.type === 'remove') {
                              return (
                                <del
                                  key={tIdx}
                                  className="bg-rose-200/80 dark:bg-rose-500/30 text-rose-800 dark:text-rose-200 rounded px-0.5 line-through"
                                >
                                  {tok.text}
                                </del>
                              );
                            }
                            if (tok.type === 'add') {
                              return (
                                <ins
                                  key={tIdx}
                                  className="bg-emerald-200/80 dark:bg-emerald-500/30 text-emerald-900 dark:text-emerald-200 rounded px-0.5 no-underline font-semibold"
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
            </section>
          )}

          {/* 4. 双路 SSE 实时吐字对比输出区 + 底部实时遥测指标 */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(
              [
                {
                  key: 'A' as const,
                  title: 'Variant A 输出（基线版）',
                  lane: laneA,
                  setLane: setLaneA,
                  telemetry: telemetryA,
                  otherTelemetry: telemetryB,
                  copyKey: 'arenaA' as const,
                  accentBorder: 'border-slate-200/80 dark:border-slate-800',
                  badgeCls: 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900',
                },
                {
                  key: 'B' as const,
                  title: 'Variant B 输出（改写版）',
                  lane: laneB,
                  setLane: setLaneB,
                  telemetry: telemetryB,
                  otherTelemetry: telemetryA,
                  copyKey: 'arenaB' as const,
                  accentBorder: 'border-violet-200/80 dark:border-violet-500/30',
                  badgeCls: 'bg-violet-600 text-white',
                },
              ] as const
            ).map((item) => {
              const fasterTtft =
                item.telemetry.ttftMs !== null &&
                item.otherTelemetry.ttftMs !== null &&
                item.telemetry.ttftMs < item.otherTelemetry.ttftMs;
              const fasterSpeed =
                item.telemetry.charsPerSecond > 0 &&
                item.otherTelemetry.charsPerSecond > 0 &&
                item.telemetry.charsPerSecond > item.otherTelemetry.charsPerSecond;

              return (
                <div
                  key={item.key}
                  className={`rounded-2xl border ${item.accentBorder} bg-white dark:bg-slate-900 overflow-hidden flex flex-col`}
                >
                  <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[11px] font-mono font-bold shrink-0 ${item.badgeCls}`}
                      >
                        {item.key}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </span>
                      {item.lane.streaming && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500 shrink-0" />
                      )}
                    </div>

                    {item.lane.output && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            item.lane.output,
                            item.copyKey,
                            `Variant ${item.key} 输出`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200/80 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600"
                      >
                        {copiedMode === item.copyKey ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedMode === item.copyKey ? '已复制' : '复制'}</span>
                      </button>
                    )}
                  </div>

                  {/* 错误与思考块 */}
                  {item.lane.error && (
                    <div className="mx-4 mt-3 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                      {item.lane.error}
                    </div>
                  )}

                  {item.lane.thinking && (
                    <div className="mx-4 mt-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          item.setLane((prev) => ({ ...prev, thinkingOpen: !prev.thinkingOpen }))
                        }
                        className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300"
                      >
                        <span className="inline-flex items-center gap-1">
                          <Brain className="w-3 h-3 text-sky-500" />
                          <span>思考过程（{item.lane.thinking.length} 字）</span>
                        </span>
                        {item.lane.thinkingOpen ? (
                          <ChevronDown className="w-3 h-3" />
                        ) : (
                          <ChevronRight className="w-3 h-3" />
                        )}
                      </button>
                      {item.lane.thinkingOpen && (
                        <div className="px-3 pb-2.5 pt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-words max-h-36 overflow-y-auto border-t border-slate-200/60 dark:border-slate-800/70">
                          {item.lane.thinking}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 主输出区 */}
                  <div className="p-4 min-h-[220px] max-h-[460px] overflow-y-auto text-sm flex-1">
                    {item.lane.output || item.lane.streaming ? (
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
                          {item.lane.output ||
                            (item.lane.thinking ? '思考完成，准备吐字…' : '等待首字响应…')}
                        </MarkdownContent>
                      </Suspense>
                    ) : (
                      <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center text-xs text-slate-400 dark:text-slate-500 gap-1.5">
                        <Zap className="w-5 h-5 opacity-50" />
                        <span>点击上方「双路并发盲测」开始并排流式对比</span>
                      </div>
                    )}
                  </div>

                  {/* 底部实时遥测指标条 */}
                  <div className="px-4 py-2.5 border-t border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500">TTFT 首字</div>
                      <div
                        className={`font-semibold ${
                          fasterTtft
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {item.telemetry.ttftMs !== null ? `${item.telemetry.ttftMs} ms` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500">总耗时</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {item.lane.startedAtMs !== null
                          ? `${item.telemetry.elapsedSeconds.toFixed(2)} s`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500">输出字符</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {item.telemetry.outputChars}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500">吐字速率</div>
                      <div
                        className={`font-semibold ${
                          fasterSpeed
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {item.telemetry.charsPerSecond > 0
                          ? `${item.telemetry.charsPerSecond} c/s`
                          : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      ) : (
        <>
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
                        <button
                          type="button"
                          onClick={handleLoadOptimizedIntoArena}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold transition-colors"
                        >
                          <Swords className="w-3 h-3" />
                          <span>送入 A/B 竞技场</span>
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
        </>
      )}

      {/* ===== 生产级多语言 SDK 代码一键生成器 Modal ===== */}
      <Modal
        open={showCodeGenModal}
        onClose={() => setShowCodeGenModal(false)}
        maxWidthClassName="max-w-3xl"
        title="生产级多语言 SDK 代码生成器"
        description="基于当前变量填槽、Temperature 与 Thinking 开关即时生成，所有凭据均使用环境变量占位。"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setShowCodeGenModal(false)}>
              关闭
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void handleCopyText(
                  activeSdkCodeResult.code,
                  'sdk',
                  `${activeSdkCodeResult.label} 代码`,
                  true,
                )
              }
            >
              {copiedMode === 'sdk' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedMode === 'sdk' ? '已复制代码' : '复制生产代码'}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          {/* 语言标签切换 + 模板源切换 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950">
              {CODEGEN_LANGUAGES.map((lang) => (
                <button
                  key={lang.key}
                  type="button"
                  onClick={() => setCodeGenLang(lang.key)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    codeGenLang === lang.key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>

            {arenaDiff.hasChanges && (
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px]">
                <button
                  type="button"
                  onClick={() => setCodeGenTarget('base')}
                  className={`px-2 py-1 rounded-md font-medium transition-colors ${
                    codeGenTarget === 'base'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  基线版 A
                </button>
                <button
                  type="button"
                  onClick={() => setCodeGenTarget('variantB')}
                  className={`px-2 py-1 rounded-md font-medium transition-colors ${
                    codeGenTarget === 'variantB'
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  改写版 B
                </button>
              </div>
            )}
          </div>

          {/* 依赖提示 & 参数快照 */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2 min-w-0">
              <Terminal className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <code className="font-mono text-slate-700 dark:text-slate-200 truncate">
                {activeSdkCodeResult.installHint}
              </code>
            </div>
            <span className="font-mono text-[10.5px] text-slate-400 shrink-0">
              {activeSdkCodeResult.filename}
            </span>
          </div>

          {/* 代码预览区 */}
          <pre className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 text-xs leading-relaxed font-mono overflow-x-auto max-h-[52vh] overflow-y-auto">
            <code>{activeSdkCodeResult.code}</code>
          </pre>
        </div>
      </Modal>

      {/* ===== 🤖 编译为 2026 Agent 技能包（SKILL.md / Cursor MDC / AGENTS.md / MCP JSON）Modal ===== */}
      <Modal
        open={showSkillCompilerModal}
        onClose={() => setShowSkillCompilerModal(false)}
        maxWidthClassName="max-w-3xl"
        title="编译为 Agent 技能包"
        description="0ms 将当前 Prompt 与已填变量默认值编译为 SKILL.md、Cursor .mdc、AGENTS.md 片段及 MCP Prompt JSON。"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setShowSkillCompilerModal(false)}>
              关闭
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-testid="download-agent-skill"
              onClick={handleDownloadCompiledSkill}
            >
              <Download className="w-3.5 h-3.5" />
              <span>下载 {activeCompiledSkill.filename}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="copy-agent-skill"
              onClick={() =>
                void handleCopyText(
                  activeCompiledSkill.content,
                  'agentSkill',
                  activeCompiledSkill.shortLabel,
                  true,
                )
              }
            >
              {copiedMode === 'agentSkill' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedMode === 'agentSkill'
                  ? `已复制 ${activeCompiledSkill.shortLabel}`
                  : `复制 ${activeCompiledSkill.shortLabel}`}
              </span>
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          {/* 4 大现代 Agent 规范切换 + 模板源/变量模式切换 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950">
              {AGENT_SKILL_FORMATS.map((fmt) => (
                <button
                  key={fmt.key}
                  type="button"
                  data-testid={`skill-format-tab-${fmt.key}`}
                  onClick={() => setSkillFormat(fmt.key)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    skillFormat === fmt.key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {fmt.shortLabel}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {filledVarCount > 0 && skillFormat !== 'mcp_prompt' && (
                <button
                  type="button"
                  onClick={() => setSkillUseFilledBody((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                    skillUseFilledBody
                      ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {skillUseFilledBody
                    ? `正文已嵌入 ${filledVarCount} 个默认值`
                    : '正文保留变量占位符'}
                </button>
              )}

              {arenaDiff.hasChanges && (
                <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSkillSourceTarget('base')}
                    className={`px-2 py-1 rounded-md font-medium transition-colors ${
                      skillSourceTarget === 'base'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    基线版 A
                  </button>
                  <button
                    type="button"
                    onClick={() => setSkillSourceTarget('variantB')}
                    className={`px-2 py-1 rounded-md font-medium transition-colors ${
                      skillSourceTarget === 'variantB'
                        ? 'bg-violet-600 text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    改写版 B
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 落盘路径提示与契约摘要 */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2 min-w-0">
              <Package className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="truncate">{activeCompiledSkill.installHint}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 font-mono text-[10.5px]">
              <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                {activeCompiledSkill.variableCount} 变量
              </span>
              <span className="text-slate-400">{activeCompiledSkill.targetPath}</span>
            </div>
          </div>

          {/* 编译结果预览 */}
          <pre
            data-testid="agent-skill-preview"
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 text-xs leading-relaxed font-mono overflow-x-auto max-h-[52vh] overflow-y-auto"
          >
            <code>{activeCompiledSkill.content}</code>
          </pre>
        </div>
      </Modal>
    </div>
  );
};

export default PromptDetail;
