import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  FileCode2,
  FlaskConical,
  FolderOpen,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Link2,
  Maximize2,
  Moon,
  RotateCcw,
  Save,
  Sigma,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Upload,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/helpers';
import * as m from 'motion/react-m';
import { SpotlightCard, SPRING_BOUNCE, SPRING_TABS, useMotion } from '../components/motion';
import { usePageMeta } from '../utils/pageMeta';
import {
  CanvasBackdrop,
  FORMULA_CATEGORY_META,
  FORMULA_PRESETS,
  FORMULA_SNIPPETS,
  FORMULA_SNIPPET_GROUPS,
  FormulaPreset,
  FormulaSnippet,
  FormulaSnippetGroup,
  MERMAID_CATEGORY_META,
  MERMAID_TEMPLATES,
  MermaidTemplate,
  StudioMode,
  buildFormulaLabUrl,
  buildPoroDiagramPrompt,
  buildPoroFormulaPrompt,
  decodeStudioSource,
  getFormulaPresetById,
  getMermaidTemplateById,
  normalizeStudioMode,
  parseMermaidError,
  prepareStandaloneSvg,
  wrapLatexMarkdown,
  wrapMermaidMarkdown,
} from '../utils/studioTemplates';
import {
  StudioBlueprint,
  VAULT_MAX_ITEMS,
  buildStudioShareLink,
  decodeSharePayload,
  deleteStudioBlueprint,
  downloadVaultJsonFile,
  formatVaultTimestamp,
  importVaultBundle,
  loadStudioBlueprints,
  saveStudioBlueprint,
  serializeVaultBundle,
  touchStudioBlueprint,
} from '../utils/personalSnippets';

type KatexModule = {
  renderToString: (
    tex: string,
    options?: {
      throwOnError?: boolean;
      displayMode?: boolean;
      strict?: 'ignore' | 'warn' | 'error' | boolean;
      trust?: boolean;
      output?: 'html' | 'mathml' | 'htmlAndMathml';
    },
  ) => string;
};

type MermaidModule = {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
};

let cachedMermaidPromise: Promise<MermaidModule> | null = null;
function loadMermaidEngine(): Promise<MermaidModule> {
  if (!cachedMermaidPromise) {
    cachedMermaidPromise = import('mermaid').then((mod) => {
      const api = (mod.default ?? mod) as unknown as MermaidModule;
      return api;
    });
  }
  return cachedMermaidPromise;
}

let cachedKatexPromise: Promise<KatexModule> | null = null;
function loadKatexEngine(): Promise<KatexModule> {
  if (!cachedKatexPromise) {
    // 样式表并行异步注入，不阻塞 KaTeX 核心 JS 引擎首帧渲染
    void import('katex/dist/katex.min.css').catch(() => {});
    cachedKatexPromise = import('katex').then((mod) => {
      const api = (mod.default ?? mod) as unknown as KatexModule;
      return api;
    });
  }
  return cachedKatexPromise;
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const BACKDROP_OPTIONS: Array<{
  id: CanvasBackdrop;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'grid', label: '学术网格', icon: Grid3X3 },
  { id: 'light', label: '纯白出版', icon: Sun },
  { id: 'dark', label: '深色学术', icon: Moon },
];

const FORMULA_SCALE_OPTIONS = [
  { label: '1×', value: 1 },
  { label: '1.25×', value: 1.25 },
  { label: '1.5×', value: 1.5 },
] as const;

const DiagramFormulaStudio: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  // 动态 SEO 标题与描述（所有 Hook 严格位于组件顶层，零早返回）
  usePageMeta({
    title: '架构图与公式工坊 · DevLog',
    description:
      '科研架构图与数学公式实时工坊：12 套 AI 系统工程 Mermaid 架构模板（3×4 对称矩阵）支持无损 SVG 与 2x Retina PNG 导出，内置 12 套 KaTeX 核心公式与 PyTorch 张量实现双栏对照，一键送入 /lab 沙箱实跑。',
  });

  // 从 URL 初始化工坊模式、预设或分享源码（兼容 ?share=... 免后端蓝图直链与旧版 ?mode=...&src=...）
  const initialState = useMemo(() => {
    const rawShare = searchParams.get('share');
    const rawMode = searchParams.get('mode');
    const rawTemplate = searchParams.get('template');
    const rawSrc = searchParams.get('src');

    let mode: StudioMode = normalizeStudioMode(rawMode);
    let mermaidId = MERMAID_TEMPLATES[0].id;
    let mermaidCode = MERMAID_TEMPLATES[0].code;
    let formulaId = FORMULA_PRESETS[0].id;
    let formulaCode = FORMULA_PRESETS[0].latex;
    let customPytorchCode = '';
    let blueprintTitle = '';

    if (rawShare) {
      const decodedShare = decodeSharePayload(rawShare);
      if (decodedShare && decodedShare.kind === 'studio') {
        mode = decodedShare.mode;
        if (decodedShare.mermaidCode) {
          mermaidCode = decodedShare.mermaidCode;
          mermaidId = '';
        }
        if (decodedShare.formulaCode) {
          formulaCode = decodedShare.formulaCode;
          formulaId = '';
        }
        if (decodedShare.pytorchCode) {
          customPytorchCode = decodedShare.pytorchCode;
        }
        if (decodedShare.title) {
          blueprintTitle = decodedShare.title;
        }
      }
      return { mode, mermaidId, mermaidCode, formulaId, formulaCode, customPytorchCode, blueprintTitle };
    }

    if (rawTemplate) {
      const matchedMermaid = getMermaidTemplateById(rawTemplate);
      const matchedFormula = getFormulaPresetById(rawTemplate);
      if (matchedMermaid) {
        mode = 'mermaid';
        mermaidId = matchedMermaid.id;
        mermaidCode = matchedMermaid.code;
      } else if (matchedFormula) {
        mode = 'formula';
        formulaId = matchedFormula.id;
        formulaCode = matchedFormula.latex;
      }
    }

    if (rawSrc) {
      const decoded = decodeStudioSource(rawSrc);
      if (decoded.trim()) {
        if (mode === 'formula') {
          formulaCode = decoded;
          formulaId = '';
        } else {
          mermaidCode = decoded;
          mermaidId = '';
        }
      }
    }

    return { mode, mermaidId, mermaidCode, formulaId, formulaCode, customPytorchCode, blueprintTitle };
    // 仅在首次挂载读取 URL 初始参数，后续用户编辑状态由本地 state 驱动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [mode, setMode] = useState<StudioMode>(initialState.mode);
  const [backdrop, setBackdrop] = useState<CanvasBackdrop>('grid');

  // ==================== Wave 14：本地架构/公式草稿夹（devlog:studio-blueprints:v1） ====================
  const [blueprints, setBlueprints] = useState<StudioBlueprint[]>(() => loadStudioBlueprints());
  const [vaultOpen, setVaultOpen] = useState<boolean>(false);
  const [blueprintTitleInput, setBlueprintTitleInput] = useState<string>(initialState.blueprintTitle);
  const [customPytorchCode, setCustomPytorchCode] = useState<string>(initialState.customPytorchCode);

  // ==================== 工坊 A：Mermaid 状态 ====================
  const [activeMermaidId, setActiveMermaidId] = useState<string>(initialState.mermaidId);
  const [mermaidCode, setMermaidCode] = useState<string>(initialState.mermaidCode);
  const [lastValidSvg, setLastValidSvg] = useState<string>('');
  const [mermaidError, setMermaidError] = useState<{ message: string; line: number | null } | null>(
    null,
  );
  const [mermaidLoading, setMermaidLoading] = useState<boolean>(false);
  const [exportingPng, setExportingPng] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [ideaInput, setIdeaInput] = useState<string>('');

  // ==================== 工坊 B：KaTeX 状态 ====================
  const [activeFormulaId, setActiveFormulaId] = useState<string>(initialState.formulaId);
  const [lastMatchedFormulaId, setLastMatchedFormulaId] = useState<string>(
    initialState.formulaId || FORMULA_PRESETS[0].id,
  );
  const [formulaCode, setFormulaCode] = useState<string>(initialState.formulaCode);
  const [activeSnippetGroup, setActiveSnippetGroup] = useState<FormulaSnippetGroup>('rl');
  const [formulaDisplayMode, setFormulaDisplayMode] = useState<boolean>(true);
  const [formulaScale, setFormulaScale] = useState<number>(1.25);
  const [katexEngine, setKatexEngine] = useState<KatexModule | null>(null);
  const [katexLoading, setKatexLoading] = useState<boolean>(false);
  const [lastValidFormulaHtml, setLastValidFormulaHtml] = useState<string>('');
  const [lastValidMathMl, setLastValidMathMl] = useState<string>('');
  const [formulaError, setFormulaError] = useState<string | null>(null);
  const [showPytorchCompare, setShowPytorchCompare] = useState<boolean>(false);
  const [codeCompareTab, setCodeCompareTab] = useState<'pytorch' | 'python'>('pytorch');

  // 通用复制反馈状态
  const [copiedAction, setCopiedAction] = useState<string | null>(null);

  // Refs
  const mermaidRenderSeqRef = useRef<number>(0);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const formulaTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mermaidTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const blueprintImportInputRef = useRef<HTMLInputElement | null>(null);
  const lastAppliedShareRef = useRef<string | null>(null);

  const activeMermaidTemplate = useMemo(
    () => getMermaidTemplateById(activeMermaidId),
    [activeMermaidId],
  );
  const activeFormulaPreset = useMemo(
    () => getFormulaPresetById(activeFormulaId),
    [activeFormulaId],
  );
  const compareTargetPreset = useMemo(
    () => activeFormulaPreset ?? getFormulaPresetById(lastMatchedFormulaId) ?? FORMULA_PRESETS[0],
    [activeFormulaPreset, lastMatchedFormulaId],
  );
  const activePytorchCode = useMemo(
    () => customPytorchCode || compareTargetPreset.pytorchCode,
    [customPytorchCode, compareTargetPreset.pytorchCode],
  );
  const formulaLabUrl = useMemo(
    () => buildFormulaLabUrl(compareTargetPreset),
    [compareTargetPreset],
  );

  // 响应 /studio?share=... 免后端蓝图直链并给出 Toast 回填提示
  useEffect(() => {
    const rawShare = searchParams.get('share');
    if (!rawShare) {
      lastAppliedShareRef.current = null;
      return;
    }
    if (lastAppliedShareRef.current === rawShare) return;
    lastAppliedShareRef.current = rawShare;

    const decoded = decodeSharePayload(rawShare);
    if (decoded && decoded.kind === 'studio') {
      setMode(decoded.mode);
      if (decoded.mermaidCode) {
        setMermaidCode(decoded.mermaidCode);
        setActiveMermaidId('');
        setMermaidError(null);
      }
      if (decoded.formulaCode) {
        setFormulaCode(decoded.formulaCode);
        setActiveFormulaId('');
        setFormulaError(null);
      }
      setCustomPytorchCode(decoded.pytorchCode ?? '');
      setBlueprintTitleInput(decoded.title ?? '');
      setZoom(1);
      setPan({ x: 0, y: 0 });
      showToast(
        `已从蓝图直链自动回填${decoded.title ? `「${decoded.title}」` : '工坊草稿'}`,
        'success',
      );
    } else {
      showToast('蓝图直链无效或超出安全长度上限，已保留当前模板', 'error');
    }
  }, [searchParams, showToast]);

  const markCopied = useCallback((actionKey: string, toastMessage: string) => {
    setCopiedAction(actionKey);
    showToast(toastMessage, 'success');
    window.setTimeout(() => {
      setCopiedAction((prev) => (prev === actionKey ? null : prev));
    }, 1800);
  }, [showToast]);

  // ==================== Mermaid 实时渲染（保留上一帧有效 SVG，绝不白屏） ====================
  useEffect(() => {
    if (mode !== 'mermaid') return;
    const source = mermaidCode.trim();
    if (!source) {
      setMermaidError({ message: '请输入 Mermaid 图表代码，或点击上方模板一键载入。', line: null });
      return;
    }

    let cancelled = false;
    const seq = ++mermaidRenderSeqRef.current;

    const timer = window.setTimeout(async () => {
      setMermaidLoading(true);
      const renderId = `studio-mermaid-${seq}-${Math.random().toString(36).slice(2, 7)}`;
      try {
        const mermaid = await loadMermaidEngine();
        if (cancelled || seq !== mermaidRenderSeqRef.current) return;

        mermaid.initialize({
          startOnLoad: false,
          theme: backdrop === 'dark' ? 'dark' : 'neutral',
          securityLevel: 'strict',
          flowchart: { htmlLabels: false, curve: 'basis' },
          sequence: { useMaxWidth: false },
          fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif',
        });

        const { svg } = await mermaid.render(renderId, source);
        if (cancelled || seq !== mermaidRenderSeqRef.current) return;

        setLastValidSvg(svg);
        setMermaidError(null);
      } catch (err) {
        // 清理 Mermaid v10 语法失败时可能残留在 body 的临时错误容器
        const orphan = document.getElementById(`d${renderId}`) || document.getElementById(renderId);
        if (orphan && orphan.parentElement === document.body) {
          orphan.remove();
        }
        if (cancelled || seq !== mermaidRenderSeqRef.current) return;
        setMermaidError(parseMermaidError(err));
      } finally {
        if (!cancelled && seq === mermaidRenderSeqRef.current) {
          setMermaidLoading(false);
        }
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, mermaidCode, backdrop]);

  // ==================== 按需加载 KaTeX 引擎 ====================
  useEffect(() => {
    if (mode !== 'formula' || katexEngine) return;
    let alive = true;
    setKatexLoading(true);
    loadKatexEngine()
      .then((api) => {
        if (alive) {
          setKatexEngine(api);
        }
      })
      .catch(() => {
        if (alive) {
          setFormulaError('KaTeX 公式引擎加载失败，请刷新页面重试。');
        }
      })
      .finally(() => {
        if (alive) {
          setKatexLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [mode, katexEngine]);

  // ==================== KaTeX 实时精排（语法错误时保留上一帧合法公式） ====================
  useEffect(() => {
    if (mode !== 'formula' || !katexEngine) return;
    const source = formulaCode.trim();
    if (!source) {
      setFormulaError('请输入 LaTeX 公式源码，或点击上方经典模板 / 符号面板插入。');
      return;
    }

    try {
      const renderedHtml = katexEngine.renderToString(source, {
        displayMode: formulaDisplayMode,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
        output: 'htmlAndMathml',
      });
      const mathMl = katexEngine.renderToString(source, {
        displayMode: formulaDisplayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        output: 'mathml',
      });
      setLastValidFormulaHtml(renderedHtml);
      setLastValidMathMl(mathMl);
      setFormulaError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'LaTeX 公式语法解析失败';
      setFormulaError(msg.replace(/^KaTeX parse error:\s*/i, ''));
    }
  }, [mode, katexEngine, formulaCode, formulaDisplayMode]);

  // ==================== 画布交互（缩放 & 平移） ====================
  const handleZoomDelta = useCallback((delta: number) => {
    setZoom((prev) => {
      const next = Math.round((prev + delta) * 100) / 100;
      return Math.min(3, Math.max(0.25, next));
    });
  }, []);

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleCanvasWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.12 : -0.12;
    setZoom((prev) => Math.min(3, Math.max(0.25, Math.round((prev + delta) * 100) / 100)));
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setIsDragging(true);
      dragOriginRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    },
    [pan.x, pan.y],
  );

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.x;
    const dy = e.clientY - dragOriginRef.current.y;
    setPan({
      x: dragOriginRef.current.panX + dx,
      y: dragOriginRef.current.panY + dy,
    });
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    dragOriginRef.current = null;
    setIsDragging(false);
  }, []);

  // ==================== 模板切换 ====================
  const handleSelectMermaidTemplate = useCallback(
    (tpl: MermaidTemplate) => {
      setActiveMermaidId(tpl.id);
      setMermaidCode(tpl.code);
      setMermaidError(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      showToast(`已载入模板「${tpl.title}」`, 'info');
    },
    [showToast],
  );

  const handleSelectFormulaPreset = useCallback(
    (preset: FormulaPreset) => {
      setActiveFormulaId(preset.id);
      setLastMatchedFormulaId(preset.id);
      setFormulaCode(preset.latex);
      setCustomPytorchCode('');
      setFormulaError(null);
      showToast(`已载入公式「${preset.title}」`, 'info');
    },
    [showToast],
  );

  const handleCopyFormulaCode = useCallback(async () => {
    const code =
      codeCompareTab === 'pytorch'
        ? activePytorchCode
        : compareTargetPreset.labPythonCode;
    const ok = await copyToClipboard(code);
    if (ok) {
      markCopied(
        `formula-code-${codeCompareTab}`,
        codeCompareTab === 'pytorch'
          ? '已复制 PyTorch 张量注释参考实现'
          : '已复制纯 Python 沙箱可执行脚本',
      );
    }
  }, [codeCompareTab, activePytorchCode, compareTargetPreset, markCopied]);

  // ==================== 插入 LaTeX 快捷符号到光标处 ====================
  const handleInsertSnippet = useCallback((snippet: FormulaSnippet) => {
    const el = formulaTextareaRef.current;
    setActiveFormulaId('');
    if (!el) {
      setFormulaCode((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : ' '}${snippet.latex}`);
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    setFormulaCode((prev) => `${prev.slice(0, start)}${snippet.latex}${prev.slice(end)}`);
    window.requestAnimationFrame(() => {
      el.focus();
      const nextPos = start + snippet.latex.length;
      el.setSelectionRange(nextPos, nextPos);
    });
  }, []);

  // ==================== Tab 缩进支持 ====================
  const handleEditorTabKey = useCallback(
    (
      e: React.KeyboardEvent<HTMLTextAreaElement>,
      setter: React.Dispatch<React.SetStateAction<string>>,
    ) => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      setter((prev) => `${prev.slice(0, start)}  ${prev.slice(end)}`);
      window.requestAnimationFrame(() => {
        el.setSelectionRange(start + 2, start + 2);
      });
    },
    [],
  );

  // ==================== 导出操作：SVG / 2× Retina PNG / Markdown / MathML / URL 分享 ====================
  const handleDownloadSvg = useCallback(() => {
    if (!lastValidSvg) {
      showToast('当前暂无可导出的有效架构图', 'error');
      return;
    }
    const { svgText } = prepareStandaloneSvg(lastValidSvg, backdrop);
    const slug = activeMermaidId || 'custom';
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    triggerFileDownload(blob, `devlog-diagram-${slug}.svg`);
    showToast('已下载无损矢量 .svg 文件', 'success');
  }, [lastValidSvg, backdrop, activeMermaidId, showToast]);

  const handleDownloadPng2x = useCallback(async () => {
    if (!lastValidSvg) {
      showToast('当前暂无可导出的有效架构图', 'error');
      return;
    }
    setExportingPng(true);
    try {
      const { svgText, width, height } = prepareStandaloneSvg(lastValidSvg, backdrop);
      const scale = 2;
      const padding = 24;
      const canvasWidth = Math.min(8192, Math.round((width + padding * 2) * scale));
      const canvasHeight = Math.min(8192, Math.round((height + padding * 2) * scale));

      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.decoding = 'async';
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('SVG 光栅化失败'));
        image.src = dataUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('当前浏览器不支持 Canvas 2D 导出');
      }

      ctx.fillStyle = backdrop === 'dark' ? '#0f172a' : '#ffffff';
      ctx.fillRect(0, 0, canvasWidth, canvasHeight);
      ctx.scale(scale, scale);
      ctx.drawImage(img, padding, padding, width, height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png', 1),
      );
      if (!blob) {
        throw new Error('生成 PNG Blob 失败');
      }
      const slug = activeMermaidId || 'custom';
      triggerFileDownload(blob, `devlog-diagram-${slug}@2x.png`);
      showToast('已导出 2× Retina 高清 .png 图片', 'success');
    } catch {
      showToast('2× PNG 导出受浏览器安全限制，建议先下载无损 .svg', 'error');
    } finally {
      setExportingPng(false);
    }
  }, [lastValidSvg, backdrop, activeMermaidId, showToast]);

  const handleCopyMermaidMarkdown = useCallback(async () => {
    const ok = await copyToClipboard(wrapMermaidMarkdown(mermaidCode));
    if (ok) markCopied('mermaid-md', '已复制 Markdown Mermaid 代码块');
  }, [mermaidCode, markCopied]);

  const handleCopyLatexMarkdown = useCallback(async () => {
    const ok = await copyToClipboard(wrapLatexMarkdown(formulaCode));
    if (ok) markCopied('formula-md', '已复制 $$...$$ Markdown 公式块');
  }, [formulaCode, markCopied]);

  const handleCopyRawLatex = useCallback(async () => {
    const ok = await copyToClipboard(formulaCode.trim());
    if (ok) markCopied('formula-raw', '已复制纯 LaTeX 源码');
  }, [formulaCode, markCopied]);

  const handleCopyMathMl = useCallback(async () => {
    if (!lastValidMathMl) {
      showToast('当前公式尚未生成有效 MathML', 'error');
      return;
    }
    const ok = await copyToClipboard(lastValidMathMl);
    if (ok) markCopied('formula-mathml', '已复制标准 HTML MathML 代码');
  }, [lastValidMathMl, markCopied, showToast]);

  const handleShareUrl = useCallback(async () => {
    const defaultTitle =
      blueprintTitleInput.trim() ||
      (mode === 'mermaid' ? activeMermaidTemplate?.title : activeFormulaPreset?.title) ||
      undefined;
    const shareRes = buildStudioShareLink(window.location.origin, {
      mode,
      title: defaultTitle,
      mermaidCode,
      formulaCode,
      pytorchCode: customPytorchCode || undefined,
    });
    if (!shareRes) {
      showToast('当前蓝图为空或超出直链安全长度上限，建议使用「导出 .json」备份分享', 'error');
      return;
    }
    const parsed = new URL(shareRes.url);
    lastAppliedShareRef.current = shareRes.encoded;
    setSearchParams(parsed.searchParams, { replace: true });
    const ok = await copyToClipboard(shareRes.url);
    if (ok) {
      markCopied(
        'share-url',
        shareRes.tooLong
          ? '蓝图直链已复制（内容较长，部分旧浏览器可能截断 URL）'
          : '已复制当前工坊免后端蓝图直链（含 Mermaid 与 KaTeX）',
      );
    }
  }, [
    blueprintTitleInput,
    mode,
    activeMermaidTemplate,
    activeFormulaPreset,
    mermaidCode,
    formulaCode,
    customPytorchCode,
    setSearchParams,
    markCopied,
    showToast,
  ]);

  // ==================== Wave 14：草稿夹本地持久化与 JSON 迁移 ====================
  const handleSaveBlueprint = useCallback(() => {
    const fallbackTitle =
      mode === 'mermaid'
        ? activeMermaidTemplate?.title || '自定义架构图蓝图'
        : activeFormulaPreset?.title || '自定义公式推导草稿';
    const { saved, items } = saveStudioBlueprint({
      title: blueprintTitleInput.trim() || fallbackTitle,
      mode,
      mermaidCode,
      formulaCode,
      pytorchCode: activePytorchCode,
    });
    if (!saved) {
      showToast('当前 Mermaid 与 LaTeX 均为空，无法存入草稿夹', 'error');
      return;
    }
    setBlueprints(items);
    setBlueprintTitleInput('');
    setVaultOpen(true);
    showToast(`已保存草稿「${saved.title}」（${items.length}/${VAULT_MAX_ITEMS}）`, 'success');
  }, [
    mode,
    activeMermaidTemplate,
    activeFormulaPreset,
    blueprintTitleInput,
    mermaidCode,
    formulaCode,
    activePytorchCode,
    showToast,
  ]);

  const handleLoadBlueprint = useCallback(
    (bp: StudioBlueprint) => {
      const next = touchStudioBlueprint(bp.id);
      setBlueprints(next);
      setMode(bp.mode);
      if (bp.mermaidCode) {
        setMermaidCode(bp.mermaidCode);
        setActiveMermaidId('');
        setMermaidError(null);
      }
      if (bp.formulaCode) {
        setFormulaCode(bp.formulaCode);
        setActiveFormulaId('');
        setFormulaError(null);
      }
      setCustomPytorchCode(bp.pytorchCode || '');
      setBlueprintTitleInput(bp.title);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      showToast(`已加载草稿「${bp.title}」`, 'info');
    },
    [showToast],
  );

  const handleDeleteBlueprint = useCallback(
    (bp: StudioBlueprint) => {
      const next = deleteStudioBlueprint(bp.id);
      setBlueprints(next);
      showToast(`已从草稿夹移除「${bp.title}」`, 'info');
    },
    [showToast],
  );

  const handleCopyBlueprintShareLink = useCallback(
    async (bp: StudioBlueprint) => {
      const shareRes = buildStudioShareLink(window.location.origin, {
        mode: bp.mode,
        title: bp.title,
        mermaidCode: bp.mermaidCode,
        formulaCode: bp.formulaCode,
        pytorchCode: bp.pytorchCode || undefined,
      });
      if (!shareRes) {
        showToast('该草稿超出直链安全长度上限，请使用导出 JSON 分享', 'error');
        return;
      }
      const ok = await copyToClipboard(shareRes.url);
      if (ok) {
        showToast(`已复制「${bp.title}」的蓝图直链`, 'success');
      }
    },
    [showToast],
  );

  const handleExportBlueprintsJson = useCallback(() => {
    const jsonText = serializeVaultBundle();
    const ok = downloadVaultJsonFile(jsonText, 'devlog-lab-studio-vault');
    if (ok) {
      showToast('已导出草稿夹与实验夹合并备份包（.json）', 'success');
    } else {
      showToast('当前环境不支持文件下载', 'error');
    }
  }, [showToast]);

  const handleImportBlueprintsFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const res = importVaultBundle(text);
        if (!res.ok) {
          showToast(res.error || '备份文件导入失败', 'error');
          return;
        }
        setBlueprints(res.studioBlueprints);
        showToast(
          `导入成功：合并 ${res.importedStudio} 条工坊蓝图、${res.importedLab} 条实验脚本`,
          'success',
        );
      } catch {
        showToast('读取备份文件失败，请确认文件为有效 UTF-8 JSON', 'error');
      }
    },
    [showToast],
  );

  // ==================== 小魄罗 AI 联动（poro-ask） ====================
  const handleAskPoroDiagram = useCallback(() => {
    const question = buildPoroDiagramPrompt(ideaInput, mermaidCode);
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast(
      ideaInput.trim()
        ? '已召唤小魄罗把你的文字构想生成 Mermaid 架构图'
        : '已唤醒小魄罗审阅并优化当前架构图',
      'success',
    );
  }, [ideaInput, mermaidCode, showToast]);

  const handleAskPoroFormula = useCallback(() => {
    const question = activeFormulaPreset
      ? activeFormulaPreset.poroPrompt
      : buildPoroFormulaPrompt(formulaCode);
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast('已召唤小魄罗逐步推导并拆解当前公式', 'success');
  }, [activeFormulaPreset, formulaCode, showToast]);

  // 派生视图样式与分组数据
  const visibleSnippets = useMemo(
    () => FORMULA_SNIPPETS.filter((s) => s.group === activeSnippetGroup),
    [activeSnippetGroup],
  );

  const mermaidLineCount = useMemo(
    () => (mermaidCode ? mermaidCode.split(/\r?\n/).length : 0),
    [mermaidCode],
  );

  const formulaLineCount = useMemo(
    () => (formulaCode ? formulaCode.split(/\r?\n/).length : 0),
    [formulaCode],
  );

  const canvasSurfaceClass = useMemo(() => {
    if (backdrop === 'dark') {
      return 'bg-slate-950 text-slate-100 border-slate-800';
    }
    if (backdrop === 'light') {
      return 'bg-white text-slate-900 border-slate-200 dark:border-slate-700';
    }
    return 'bg-white text-slate-900 border-slate-200 dark:border-slate-700';
  }, [backdrop]);

  const canvasSurfaceStyle = useMemo<React.CSSProperties>(() => {
    if (backdrop !== 'grid') return {};
    return {
      backgroundImage:
        'radial-gradient(rgba(148, 163, 184, 0.38) 1px, transparent 1px)',
      backgroundSize: '18px 18px',
    };
  }, [backdrop]);

  const renderedMermaidMarkup = useMemo(
    () => ({ __html: lastValidSvg }),
    [lastValidSvg],
  );

  const renderedFormulaMarkup = useMemo(
    () => ({ __html: lastValidFormulaHtml }),
    [lastValidFormulaHtml],
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 pb-24 space-y-6">
      {/* 顶部 Hero + 双工坊切换 + URL 分享 */}
      <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-7 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary-200/80 dark:border-primary-500/30 bg-primary-50/70 dark:bg-primary-500/10 px-3 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>双引擎纯本地科研可视化 · 0 后端负载 · 即写即出图</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              科研架构图与数学公式实时工坊
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
              内置 <strong className="text-slate-900 dark:text-slate-200">{MERMAID_TEMPLATES.length} 套 AI 系统工程 Mermaid 架构模板</strong>
              （支持无损 <code className="font-mono text-xs">.svg</code> / <code className="font-mono text-xs">2× PNG</code> 导出）与{' '}
              <strong className="text-slate-900 dark:text-slate-200">{FORMULA_PRESETS.length} 套 KaTeX 核心数学公式</strong>
              （支持 LaTeX ⇄ PyTorch 张量实现双栏对照与一键送入 <code className="font-mono text-xs">/lab</code> 沙箱实跑），编辑报错保留上一帧不闪烁。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              role="tablist"
              aria-label="工坊模式切换"
              className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'mermaid'}
                data-testid="studio-tab-mermaid"
                onClick={() => setMode('mermaid')}
                className={`relative inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all ${
                  mode === 'mermaid'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mode === 'mermaid' && <m.span layoutId={allowSpringLayout ? 'studio-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm" />}
                <Workflow className="relative z-10 w-4 h-4 shrink-0" />
                <span className="relative z-10">架构图工坊</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'formula'}
                data-testid="studio-tab-formula"
                onClick={() => setMode('formula')}
                className={`relative inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all ${
                  mode === 'formula'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mode === 'formula' && <m.span layoutId={allowSpringLayout ? 'studio-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm" />}
                <Sigma className="relative z-10 w-4 h-4 shrink-0" />
                <span className="relative z-10">公式推导板</span>
              </button>
            </div>

            <button
              type="button"
              data-testid="studio-vault-toggle-btn"
              aria-expanded={vaultOpen}
              onClick={() => setVaultOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm font-medium transition-colors ${
                vaultOpen
                  ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 text-slate-700 dark:text-slate-200'
              }`}
            >
              <FolderOpen className="w-4 h-4" />
              <span>🗂️ 我的草稿夹 ({blueprints.length})</span>
            </button>

            <button
              type="button"
              data-testid="studio-share-btn"
              onClick={handleShareUrl}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors"
            >
              {copiedAction === 'share-url' ? (
                <Check className="w-4 h-4 text-emerald-500" />
              ) : (
                <Link2 className="w-4 h-4" />
              )}
              <span>{copiedAction === 'share-url' ? '已复制蓝图直链' : '🔗 复制蓝图直链'}</span>
            </button>
          </div>
        </div>

        {/* 个人架构/公式草稿夹折叠面板（零后端 localStorage LRU + JSON 迁移） */}
        {vaultOpen && (
          <div
            data-testid="studio-vault-panel"
            className="mt-5 pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  🗂️ 我的架构与公式草稿夹（LRU {blueprints.length} / {VAULT_MAX_ITEMS}）
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  同时封存当前 Mermaid 架构 + KaTeX 公式 + PyTorch 对照代码
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="studio-vault-export-btn"
                  onClick={handleExportBlueprintsJson}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出 .json
                </button>
                <button
                  type="button"
                  data-testid="studio-vault-import-btn"
                  onClick={() => blueprintImportInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  导入 .json
                </button>
                <input
                  ref={blueprintImportInputRef}
                  type="file"
                  accept="application/json,.json"
                  data-testid="studio-vault-import-input"
                  onChange={handleImportBlueprintsFile}
                  className="hidden"
                />
                <button
                  type="button"
                  aria-label="收起我的草稿夹"
                  onClick={() => setVaultOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                data-testid="studio-vault-title-input"
                value={blueprintTitleInput}
                onChange={(e) => setBlueprintTitleInput(e.target.value)}
                placeholder="草稿标题（留空默认取当前模板名，如：我的 MLA + GRPO 架构草稿）"
                className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
              />
              <button
                type="button"
                data-testid="studio-vault-save-btn"
                onClick={handleSaveBlueprint}
                className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white px-4 py-2 text-xs font-semibold shadow-sm transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>保存当前草稿</span>
              </button>
            </div>

            {blueprints.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                草稿夹暂无蓝图。点击「保存当前草稿」即可把当前 Mermaid 架构图与 KaTeX 数学公式打包存入本机保险箱，支持一键回填与免后端直链分享。
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-0.5">
                {blueprints.map((bp) => (
                  <div
                    key={bp.id}
                    data-testid="studio-vault-item"
                    data-blueprint-id={bp.id}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 flex flex-col gap-2 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              bp.mode === 'mermaid'
                                ? 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300'
                                : 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300'
                            }`}
                          >
                            {bp.mode === 'mermaid' ? '架构图' : '公式板'}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {bp.title}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400">
                          <span>{formatVaultTimestamp(bp.updatedAt)}</span>
                          {bp.mermaidCode.trim() && <span>Mermaid {bp.mermaidCode.split('\n').length}L</span>}
                          {bp.formulaCode.trim() && <span>LaTeX {bp.formulaCode.split('\n').length}L</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-testid="studio-vault-load-btn"
                          onClick={() => handleLoadBlueprint(bp)}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 dark:bg-primary-600 hover:opacity-90 text-white transition-opacity"
                        >
                          载入
                        </button>
                        <button
                          type="button"
                          data-testid="studio-vault-share-btn"
                          title="复制此草稿蓝图直链"
                          onClick={() => handleCopyBlueprintShareLink(bp)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600"
                        >
                          <Link2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          data-testid="studio-vault-delete-btn"
                          title="删除此草稿"
                          onClick={() => handleDeleteBlueprint(bp)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:border-rose-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-400 bg-white/80 dark:bg-slate-900/70 rounded-lg px-2.5 py-1.5 truncate">
                      {(bp.mode === 'mermaid' ? bp.mermaidCode : bp.formulaCode).split('\n')[0] ||
                        bp.mermaidCode.split('\n')[0] ||
                        bp.formulaCode.split('\n')[0]}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ==================== 工坊 A：Mermaid 系统架构图工坊 ==================== */}
      {mode === 'mermaid' && (
        <div className="space-y-5" data-testid="mermaid-studio-panel">
          {/* 12 套 2026 AI 系统工程精品模板栏（3×4 满格对称矩阵） */}
          <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary-500" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  2026 AI 系统工程精品模板（{MERMAID_TEMPLATES.length} 套 · 3×4 满格）
                </h2>
              </div>
              {activeMermaidTemplate && (
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-full sm:max-w-md">
                  {activeMermaidTemplate.description}
                </span>
              )}
            </div>

            <div
              data-testid="mermaid-template-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
            >
              {MERMAID_TEMPLATES.map((tpl) => {
                const isActive = activeMermaidId === tpl.id;
                const cat = MERMAID_CATEGORY_META[tpl.category];
                return (
                  <SpotlightCard
                    key={tpl.id}
                    className={`rounded-xl border transition-all min-w-0 ${
                      isActive
                        ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-500/10 ring-1 ring-primary-500/30'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      data-template-id={tpl.id}
                      onClick={() => handleSelectMermaidTemplate(tpl)}
                      className="w-full text-left p-3 rounded-xl"
                    >
                    <div className="flex items-center justify-between gap-1.5 mb-1.5">
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${cat.badgeClass}`}
                      >
                        {cat.label}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                        {tpl.diagramType}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {tpl.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {tpl.subtitle}
                    </div>
                    </button>
                  </SpotlightCard>
                );
              })}
            </div>
          </section>

          {/* 小魄罗 AI 文字构想生成架构图联动条 */}
          <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-gradient-to-r from-slate-50 via-white to-primary-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-primary-950/25 p-4 flex flex-col md:flex-row items-stretch md:items-center gap-3">
            <div className="flex-1 min-w-0">
              <label htmlFor="studio-poro-idea" className="sr-only">
                输入你的系统架构构想，让小魄罗生成 Mermaid 架构图
              </label>
              <input
                id="studio-poro-idea"
                type="text"
                value={ideaInput}
                onChange={(e) => setIdeaInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAskPoroDiagram();
                }}
                placeholder="输入一句架构构想（例如：画一个带语义缓存、重排和限流降级的 RAG 检索网关），或留空让小魄罗优化当前图表…"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
              />
            </div>
            <button
              type="button"
              data-testid="studio-poro-diagram-btn"
              onClick={handleAskPoroDiagram}
              className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold shadow-sm transition-colors"
            >
              <Bot className="w-4 h-4 shrink-0" />
              <span>🤖 让小魄罗把我的文字构想生成架构图</span>
            </button>
          </section>

          {/* 主分屏工作区：左代码编辑器 + 右矢量画布 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* 左侧 Mermaid 源码编辑器 */}
            <section className="lg:col-span-5 flex flex-col rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm">
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex items-center gap-2 min-w-0">
                  <Code2 className="w-4 h-4 text-primary-500 shrink-0" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    Mermaid 源码
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                    {mermaidLineCount} 行
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <m.button
                    type="button"
                    whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                    onClick={handleCopyMermaidMarkdown}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    <m.span key={copiedAction === 'mermaid-md' ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                      {copiedAction === 'mermaid-md' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </m.span>
                    <span>复制 Markdown</span>
                  </m.button>
                  {activeMermaidTemplate && (
                    <button
                      type="button"
                      title="重置为当前模板初始代码"
                      onClick={() => setMermaidCode(activeMermaidTemplate.code)}
                      className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="relative flex-1 flex flex-col">
                <textarea
                  ref={mermaidTextareaRef}
                  data-testid="mermaid-code-editor"
                  aria-label="Mermaid 架构图代码编辑器"
                  value={mermaidCode}
                  onChange={(e) => {
                    setMermaidCode(e.target.value);
                  }}
                  onKeyDown={(e) => handleEditorTabKey(e, setMermaidCode)}
                  spellCheck={false}
                  rows={18}
                  className="w-full flex-1 min-h-[380px] lg:min-h-[520px] resize-y bg-slate-950/[0.02] dark:bg-slate-950/70 p-4 font-mono text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-100 focus:outline-none"
                  placeholder="flowchart LR&#10;  A[输入] --> B[处理] --> C[输出]"
                />
              </div>

              {/* 语法错误友好定位条（不阻断上一帧 SVG 展示） */}
              {mermaidError ? (
                <div
                  role="alert"
                  data-testid="mermaid-error-banner"
                  className="border-t border-amber-200 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold">
                      语法待补全
                      {mermaidError.line !== null ? `（定位：第 ${mermaidError.line} 行附近）` : ''}
                      · 右侧已保留上一帧有效架构图
                    </div>
                    <p className="font-mono text-[11px] opacity-90 break-all">
                      {mermaidError.message}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="border-t border-slate-200/80 dark:border-slate-800 px-4 py-2 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span>提示：含括号的节点请用双引号包裹，如 A[&quot;模块 (v2)&quot;]</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                    {mermaidLoading ? '渲染中…' : '语法正常'}
                  </span>
                </div>
              )}
            </section>

            {/* 右侧矢量画布与导出控制条 */}
            <section className="lg:col-span-7 flex flex-col rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm">
              {/* 画布顶部工具栏 */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                {/* 缩放与背景切换 */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    <button
                      type="button"
                      aria-label="缩小画布"
                      onClick={() => handleZoomDelta(-0.15)}
                      className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="重置缩放与居中"
                      onClick={handleResetView}
                      className="px-2 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 hover:text-primary-600"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      aria-label="放大画布"
                      onClick={() => handleZoomDelta(0.15)}
                      className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="归位视图"
                      title="归位视图"
                      onClick={handleResetView}
                      className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white border-l border-slate-200 dark:border-slate-700"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    {BACKDROP_OPTIONS.map((opt) => {
                      const IconComp = opt.icon;
                      const active = backdrop === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.label}
                          onClick={() => setBackdrop(opt.id)}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-slate-900 text-white dark:bg-primary-600'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <IconComp className="w-3 h-3" />
                          <span className="hidden sm:inline">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 导出按钮组 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="export-svg-btn"
                    onClick={handleDownloadSvg}
                    disabled={!lastValidSvg}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>下载 .svg</span>
                  </button>
                  <button
                    type="button"
                    data-testid="export-png-btn"
                    onClick={handleDownloadPng2x}
                    disabled={!lastValidSvg || exportingPng}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary-600 hover:bg-primary-500 disabled:opacity-40 text-white px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{exportingPng ? '渲染中…' : '2× Retina PNG'}</span>
                  </button>
                </div>
              </div>

              {/* 可缩放平移矢量画布 */}
              <div
                data-testid="mermaid-preview-canvas"
                onWheel={handleCanvasWheel}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={canvasSurfaceStyle}
                className={`relative flex-1 min-h-[420px] lg:min-h-[520px] overflow-hidden select-none flex items-center justify-center p-6 transition-colors ${canvasSurfaceClass} ${
                  isDragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                {lastValidSvg ? (
                  <div
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: 'center center',
                    }}
                    className="transition-transform duration-75 will-change-transform max-w-full"
                    dangerouslySetInnerHTML={renderedMermaidMarkup}
                  />
                ) : (
                  <div className="text-center space-y-2 text-slate-400 dark:text-slate-500">
                    <Workflow className="w-8 h-8 mx-auto opacity-60 animate-pulse" />
                    <p className="text-xs">
                      {mermaidLoading ? '正在加载 Mermaid 矢量引擎并绘制架构图…' : '等待输入合法的 Mermaid 代码'}
                    </p>
                  </div>
                )}

                {/* 画布左下角操作提示 */}
                <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-slate-900/75 text-white/90 px-2.5 py-1 text-[10px] font-mono backdrop-blur-sm">
                  左键拖拽平移 · Ctrl/Cmd + 滚轮缩放
                </div>
              </div>
            </section>
          </div>

          {/* 数学公式 ⇄ PyTorch/Python 张量注释参考代码双栏对照与一键送入 /lab 实跑 */}
          <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-slate-50 via-white to-primary-50/40 dark:from-slate-950/70 dark:via-slate-900 dark:to-primary-950/25">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Terminal className="w-4 h-4 text-primary-500 shrink-0" />
                  <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                    数学公式 ⇄ PyTorch / Python 张量维度双生对照
                  </h3>
                  <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    {compareTargetPreset.title}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {compareTargetPreset.tensorShapes.map((shape) => (
                    <span
                      key={shape}
                      className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-600 dark:text-slate-300"
                    >
                      {shape}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="toggle-pytorch-compare-btn"
                  aria-expanded={showPytorchCompare}
                  onClick={() => setShowPytorchCompare((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <span>💻 对照 PyTorch/Python 张量实现</span>
                  {showPytorchCompare ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>

                <Link
                  to={formulaLabUrl}
                  data-testid="studio-send-to-lab-btn"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2 text-xs font-semibold shadow-sm transition-colors"
                >
                  <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                  <span>🧪 一键将此算法送入 /lab 沙箱运行</span>
                </Link>
              </div>
            </div>

            {showPytorchCompare && (
              <div
                data-testid="formula-pytorch-compare-panel"
                className="border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800"
              >
                {/* 左栏：数学公式精排 + 维度锚点 */}
                <div className="p-4 sm:p-5 flex flex-col justify-between gap-4 bg-slate-50/40 dark:bg-slate-950/40 min-w-0">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        LaTeX 数学定义 · {compareTargetPreset.subtitle}
                      </span>
                      {!activeFormulaPreset && (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400">
                          自定义公式编辑中 · 右侧参考关联模板
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {compareTargetPreset.intuition}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto flex items-center justify-center min-h-[160px]">
                    {lastValidFormulaHtml ? (
                      <div
                        className="max-w-full overflow-x-auto text-slate-900 dark:text-slate-100"
                        dangerouslySetInnerHTML={renderedFormulaMarkup}
                      />
                    ) : (
                      <pre className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-pre-wrap">
                        {compareTargetPreset.latex}
                      </pre>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      张量维度映射表（Shape Contract）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {compareTargetPreset.tensorShapes.map((shape) => (
                        <span
                          key={shape}
                          className="inline-flex items-center rounded-md border border-primary-200/70 dark:border-primary-500/25 bg-primary-50/70 dark:bg-primary-500/10 px-2 py-1 text-[11px] font-mono font-medium text-primary-700 dark:text-primary-300"
                        >
                          {shape}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 右栏：PyTorch 张量实现 / 纯 Python 沙箱脚本 */}
                <div className="p-4 sm:p-5 flex flex-col gap-3 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="tablist"
                      aria-label="代码实现语言切换"
                      className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={codeCompareTab === 'pytorch'}
                        data-testid="code-tab-pytorch"
                        onClick={() => setCodeCompareTab('pytorch')}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          codeCompareTab === 'pytorch'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        PyTorch 张量参考
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={codeCompareTab === 'python'}
                        data-testid="code-tab-python"
                        onClick={() => setCodeCompareTab('python')}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          codeCompareTab === 'python'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        纯 Python（/lab 实跑脚本）
                      </button>
                    </div>

                    <m.button
                      type="button"
                      whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                      data-testid="copy-formula-code-btn"
                      onClick={handleCopyFormulaCode}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      <m.span key={copiedAction === `formula-code-${codeCompareTab}` ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                        {copiedAction === `formula-code-${codeCompareTab}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </m.span>
                      <span>复制代码</span>
                    </m.button>
                  </div>

                  <pre
                    data-testid="formula-code-preview"
                    className="flex-1 rounded-xl border border-slate-800/90 bg-slate-950 text-slate-100 p-4 font-mono text-xs leading-relaxed overflow-x-auto max-h-[360px]"
                  >
                    <code>
                      {codeCompareTab === 'pytorch'
                        ? activePytorchCode
                        : compareTargetPreset.labPythonCode}
                    </code>
                  </pre>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {codeCompareTab === 'pytorch'
                        ? '逐行标注 Tensor Shape（如 # [B, H, L, D]），便于直接核对广播与维度变换'
                        : '零第三方依赖纯 Python 3 脚本，点击按钮即刻在浏览器 Pyodide WASM 沙箱运行'}
                    </span>
                    <Link
                      to={formulaLabUrl}
                      className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline shrink-0"
                    >
                      在 /lab 沙箱中运行 →
                    </Link>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== 工坊 B：KaTeX 数学公式推导画板 ==================== */}
      {mode === 'formula' && (
        <div className="space-y-5" data-testid="formula-studio-panel">
          {/* 12 套经典机器学习 / RL 公式模板（3×4 满格对称矩阵） */}
          <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sigma className="w-4 h-4 text-primary-500" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  经典科研公式推导模板（{FORMULA_PRESETS.length} 套 · 3×4 满格）
                </h2>
              </div>
              {activeFormulaPreset && (
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-full sm:max-w-lg">
                  直觉：{activeFormulaPreset.intuition}
                </span>
              )}
            </div>

            <div
              data-testid="formula-preset-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
            >
              {FORMULA_PRESETS.map((preset) => {
                const isActive = activeFormulaId === preset.id;
                const cat = FORMULA_CATEGORY_META[preset.category];
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-formula-id={preset.id}
                    onClick={() => handleSelectFormulaPreset(preset)}
                    className={`text-left rounded-xl border p-3 transition-all min-w-0 ${
                      isActive
                        ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-500/10 ring-1 ring-primary-500/30'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${cat.badgeClass}`}
                      >
                        {cat.label}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                        {preset.tags[0]}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {preset.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {preset.subtitle}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1 text-[10px] font-mono text-slate-400 dark:text-slate-500">
                      <span className="truncate">{preset.tensorShapes[0]}</span>
                      <span className="shrink-0 text-primary-600 dark:text-primary-400 font-semibold">
                        PyTorch ⇄ /lab
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 高频 ML/RL 符号快捷面板 */}
          <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {FORMULA_SNIPPET_GROUPS.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => setActiveSnippetGroup(grp.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                      activeSnippetGroup === grp.id
                        ? 'bg-slate-900 text-white dark:bg-primary-600'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {grp.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                点击任意符号自动插入光标位置
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {visibleSnippets.map((snippet) => (
                <button
                  key={snippet.id}
                  type="button"
                  data-snippet-id={snippet.id}
                  title={`${snippet.hint}：${snippet.latex}`}
                  onClick={() => handleInsertSnippet(snippet)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 hover:border-primary-400 hover:bg-primary-50/60 dark:hover:bg-primary-500/10 px-2.5 py-1.5 text-xs transition-colors"
                >
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {snippet.label}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {snippet.hint}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* 主分屏工作区：左 LaTeX 编辑 + 右大字号 KaTeX 精排预览 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* 左 LaTeX 源码区 */}
            <section className="lg:col-span-5 flex flex-col rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm">
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex items-center gap-2">
                  <FileCode2 className="w-4 h-4 text-primary-500" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    LaTeX 推导源码
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                    {formulaLineCount} 行
                  </span>
                </div>

                <button
                  type="button"
                  data-testid="studio-poro-formula-btn"
                  onClick={handleAskPoroFormula}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-2.5 py-1 text-[11px] font-semibold transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  <span>小魄罗推导讲解</span>
                </button>
              </div>

              <textarea
                ref={formulaTextareaRef}
                data-testid="formula-code-editor"
                aria-label="LaTeX 数学公式代码编辑器"
                value={formulaCode}
                onChange={(e) => {
                  setFormulaCode(e.target.value);
                }}
                onKeyDown={(e) => handleEditorTabKey(e, setFormulaCode)}
                spellCheck={false}
                rows={15}
                className="w-full flex-1 min-h-[320px] lg:min-h-[420px] resize-y bg-slate-950/[0.02] dark:bg-slate-950/70 p-4 font-mono text-xs sm:text-[13px] leading-relaxed text-slate-800 dark:text-slate-100 focus:outline-none"
                placeholder="\\begin{aligned}\n\\mathcal{L}(\\theta) &= ...\n\\end{aligned}"
              />

              {formulaError ? (
                <div
                  role="alert"
                  data-testid="formula-error-banner"
                  className="border-t border-amber-200 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold">LaTeX 语法提示 · 右侧已保留上一帧合法公式</div>
                    <p className="font-mono text-[11px] opacity-90 break-all">{formulaError}</p>
                  </div>
                </div>
              ) : (
                <div className="border-t border-slate-200/80 dark:border-slate-800 px-4 py-2 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span>支持 aligned / cases / bmatrix / AMS 宏</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                    {katexLoading ? '加载 KaTeX 中…' : '精排就绪'}
                  </span>
                </div>
              )}
            </section>

            {/* 右侧大字号 KaTeX 预览与多格式复制 */}
            <section className="lg:col-span-7 flex flex-col rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Display vs Inline 模式 */}
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    <button
                      type="button"
                      onClick={() => setFormulaDisplayMode(true)}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                        formulaDisplayMode
                          ? 'bg-slate-900 text-white dark:bg-primary-600'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      块级 $$
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormulaDisplayMode(false)}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                        !formulaDisplayMode
                          ? 'bg-slate-900 text-white dark:bg-primary-600'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      行内 $
                    </button>
                  </div>

                  {/* 字号缩放 */}
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    {FORMULA_SCALE_OPTIONS.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setFormulaScale(opt.value)}
                        className={`rounded-md px-2 py-1 text-[11px] font-mono font-medium ${
                          formulaScale === opt.value
                            ? 'bg-slate-900 text-white dark:bg-primary-600'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* 画布底色 */}
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                    {BACKDROP_OPTIONS.map((opt) => {
                      const IconComp = opt.icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.label}
                          onClick={() => setBackdrop(opt.id)}
                          className={`p-1.5 rounded-md ${
                            backdrop === opt.id
                              ? 'bg-slate-900 text-white dark:bg-primary-600'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <IconComp className="w-3.5 h-3.5" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 多格式一键复制 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="copy-formula-md-btn"
                    onClick={handleCopyLatexMarkdown}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary-600 hover:bg-primary-500 text-white px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors"
                  >
                    {copiedAction === 'formula-md' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>复制 $$ 块</span>
                  </button>
                  <button
                    type="button"
                    data-testid="copy-formula-raw-btn"
                    onClick={handleCopyRawLatex}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    {copiedAction === 'formula-raw' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Code2 className="w-3.5 h-3.5" />
                    )}
                    <span>纯 LaTeX</span>
                  </button>
                  <button
                    type="button"
                    data-testid="copy-formula-mathml-btn"
                    onClick={handleCopyMathMl}
                    disabled={!lastValidMathMl}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    {copiedAction === 'formula-mathml' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5" />
                    )}
                    <span>MathML</span>
                  </button>
                </div>
              </div>

              <div
                data-testid="formula-preview-canvas"
                style={canvasSurfaceStyle}
                className={`flex-1 min-h-[320px] lg:min-h-[420px] flex items-center justify-center p-6 sm:p-10 overflow-x-auto transition-colors ${canvasSurfaceClass}`}
              >
                {lastValidFormulaHtml ? (
                  <div
                    style={{ fontSize: `${formulaScale}rem` }}
                    className="max-w-full overflow-x-auto py-2 leading-relaxed"
                    dangerouslySetInnerHTML={renderedFormulaMarkup}
                  />
                ) : (
                  <div className="text-center space-y-2 text-slate-400 dark:text-slate-500">
                    <Sigma className="w-8 h-8 mx-auto opacity-60 animate-pulse" />
                    <p className="text-xs">
                      {katexLoading ? '正在按需载入 KaTeX 排版引擎…' : '等待输入合法的 LaTeX 公式'}
                    </p>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* 数学公式 ⇄ PyTorch/Python 张量注释参考代码双栏对照与一键送入 /lab 实跑 */}
          <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 px-4 sm:px-5 py-3.5 bg-gradient-to-r from-slate-50 via-white to-primary-50/40 dark:from-slate-950/70 dark:via-slate-900 dark:to-primary-950/25">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Terminal className="w-4 h-4 text-primary-500 shrink-0" />
                  <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                    数学公式 ⇄ PyTorch / Python 张量维度双生对照
                  </h3>
                  <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    {compareTargetPreset.title}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {compareTargetPreset.tensorShapes.map((shape) => (
                    <span
                      key={shape}
                      className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-600 dark:text-slate-300"
                    >
                      {shape}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="toggle-pytorch-compare-btn"
                  aria-expanded={showPytorchCompare}
                  onClick={() => setShowPytorchCompare((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <span>💻 对照 PyTorch/Python 张量实现</span>
                  {showPytorchCompare ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>

                <Link
                  to={formulaLabUrl}
                  data-testid="studio-send-to-lab-btn"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2 text-xs font-semibold shadow-sm transition-colors"
                >
                  <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                  <span>🧪 一键将此算法送入 /lab 沙箱运行</span>
                </Link>
              </div>
            </div>

            {showPytorchCompare && (
              <div
                data-testid="formula-pytorch-compare-panel"
                className="border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800"
              >
                {/* 左栏：数学公式精排 + 维度锚点 */}
                <div className="p-4 sm:p-5 flex flex-col justify-between gap-4 bg-slate-50/40 dark:bg-slate-950/40 min-w-0">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        LaTeX 数学定义 · {compareTargetPreset.subtitle}
                      </span>
                      {!activeFormulaPreset && (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400">
                          自定义公式编辑中 · 右侧参考关联模板
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {compareTargetPreset.intuition}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto flex items-center justify-center min-h-[160px]">
                    {lastValidFormulaHtml ? (
                      <div
                        className="max-w-full overflow-x-auto text-slate-900 dark:text-slate-100"
                        dangerouslySetInnerHTML={renderedFormulaMarkup}
                      />
                    ) : (
                      <pre className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-pre-wrap">
                        {compareTargetPreset.latex}
                      </pre>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      张量维度映射表（Shape Contract）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {compareTargetPreset.tensorShapes.map((shape) => (
                        <span
                          key={shape}
                          className="inline-flex items-center rounded-md border border-primary-200/70 dark:border-primary-500/25 bg-primary-50/70 dark:bg-primary-500/10 px-2 py-1 text-[11px] font-mono font-medium text-primary-700 dark:text-primary-300"
                        >
                          {shape}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 右栏：PyTorch 张量实现 / 纯 Python 沙箱脚本 */}
                <div className="p-4 sm:p-5 flex flex-col gap-3 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="tablist"
                      aria-label="代码实现语言切换"
                      className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-0.5"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={codeCompareTab === 'pytorch'}
                        data-testid="code-tab-pytorch"
                        onClick={() => setCodeCompareTab('pytorch')}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          codeCompareTab === 'pytorch'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        PyTorch 张量参考
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={codeCompareTab === 'python'}
                        data-testid="code-tab-python"
                        onClick={() => setCodeCompareTab('python')}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          codeCompareTab === 'python'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        纯 Python（/lab 实跑脚本）
                      </button>
                    </div>

                    <m.button
                      type="button"
                      whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                      data-testid="copy-formula-code-btn"
                      onClick={handleCopyFormulaCode}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      <m.span key={copiedAction === `formula-code-${codeCompareTab}` ? 'ok' : 'cp'} initial={isMotionOff ? false : { scale: 0.7, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE} className="inline-flex">
                        {copiedAction === `formula-code-${codeCompareTab}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </m.span>
                      <span>复制代码</span>
                    </m.button>
                  </div>

                  <pre
                    data-testid="formula-code-preview"
                    className="flex-1 rounded-xl border border-slate-800/90 bg-slate-950 text-slate-100 p-4 font-mono text-xs leading-relaxed overflow-x-auto max-h-[360px]"
                  >
                    <code>
                      {codeCompareTab === 'pytorch'
                        ? activePytorchCode
                        : compareTargetPreset.labPythonCode}
                    </code>
                  </pre>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {codeCompareTab === 'pytorch'
                        ? '逐行标注 Tensor Shape（如 # [B, H, L, D]），便于直接核对广播与维度变换'
                        : '零第三方依赖纯 Python 3 脚本，点击按钮即刻在浏览器 Pyodide WASM 沙箱运行'}
                    </span>
                    <Link
                      to={formulaLabUrl}
                      className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline shrink-0"
                    >
                      在 /lab 沙箱中运行 →
                    </Link>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default DiagramFormulaStudio;
