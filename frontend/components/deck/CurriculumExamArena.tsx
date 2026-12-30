import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCode2,
  Flame,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
  XCircle,
} from 'lucide-react';
import MarkdownContent from '../MarkdownContent';
import { useToast } from '../Toast';
import { RollingNumber, SpotlightCard } from '../motion';
import { copyToClipboard } from '../../utils/helpers';
import { FlashcardItem } from '../../utils/srsScheduler';
import {
  CURRICULUM_EXAM_TRACKS,
  CurriculumCertStore,
  CurriculumCertificateRecord,
  DEFAULT_CERT_HOLDER_NAME,
  EXAM_DIMENSION_META,
  EXAM_DURATION_SECONDS,
  EXAM_MODE_PRESET_LIST,
  EXAM_PASS_MIN_CORRECT,
  EXAM_PASS_THRESHOLD_PCT,
  EXAM_QUESTION_COUNT,
  ExamEvaluationResult,
  ExamModePreset,
  ExamQuestion,
  ExamQuestionDimension,
  ExamQuestionResult,
  ExamSeenStore,
  ExamTrackId,
  assembleCurriculumExam,
  buildCertMarkdownBadge,
  buildCertificateSvg,
  clearSeenExamIds,
  downloadCertificateSvg,
  exportCertificateToRetinaPng,
  formatExamDuration,
  getExamModePresetSpec,
  getExamTrackSpec,
  getSeenIdsForTrack,
  getTotalBuiltinBankCount,
  getTrackBankBreakdown,
  gradeExamAttempt,
  readCurriculumCerts,
  readSeenExamIds,
  recordSeenExamIds,
  sanitizeHolderName,
  saveCurriculumCert,
  updateCertHolderName,
} from '../../utils/examEngine';

export interface CurriculumExamArenaProps {
  cards: FlashcardItem[];
  initialTrackId?: ExamTrackId | null;
  onTrackChange?: (trackId: ExamTrackId | null) => void;
  onBackToStudy?: () => void;
  onCertsChange?: (count: number) => void;
}

type ArenaPhase = 'lobby' | 'taking' | 'result' | 'cert-view';

const DIMENSION_BADGE_CLS: Record<ExamQuestionDimension, string> = {
  formula:
    'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
  architecture:
    'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
  antipattern:
    'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
};

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

const CurriculumExamArena: React.FC<CurriculumExamArenaProps> = ({
  cards,
  initialTrackId = null,
  onTrackChange,
  onBackToStudy,
  onCertsChange,
}) => {
  const { showToast } = useToast();

  // ---- 所有 Hook 严格置于顶层，遵守 React #310 铁律 ----
  const [certStore, setCertStore] = useState<CurriculumCertStore>(() => readCurriculumCerts());
  const [seenStore, setSeenStore] = useState<ExamSeenStore>(() => readSeenExamIds());
  const [selectedMode, setSelectedMode] = useState<ExamModePreset>('standard-12');
  const [activeMode, setActiveMode] = useState<ExamModePreset>('standard-12');
  const [phase, setPhase] = useState<ArenaPhase>(() => (initialTrackId ? 'taking' : 'lobby'));
  const [activeTrackId, setActiveTrackId] = useState<ExamTrackId>(
    () => initialTrackId ?? 'llm-arch-inference',
  );
  const [examSeq, setExamSeq] = useState<number>(1);
  const [questions, setQuestions] = useState<ExamQuestion[]>(() => {
    if (!initialTrackId) return [];
    const seenIds = getSeenIdsForTrack(readSeenExamIds(), initialTrackId);
    return assembleCurriculumExam(initialTrackId, cards, `exam-${initialTrackId}-1`, {
      questionCount: EXAM_QUESTION_COUNT,
      excludeIds: seenIds.size > 0 ? seenIds : undefined,
    });
  });
  const [currentIdx, setCurrentIdx] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [remainingSec, setRemainingSec] = useState<number>(EXAM_DURATION_SECONDS);
  const [practiceElapsedSec, setPracticeElapsedSec] = useState<number>(0);
  const [startedAtMs, setStartedAtMs] = useState<number>(() => Date.now());
  const [evaluation, setEvaluation] = useState<ExamEvaluationResult | null>(null);
  const [activeCert, setActiveCert] = useState<CurriculumCertificateRecord | null>(null);
  const [holderInput, setHolderInput] = useState<string>(() => {
    const existing = Object.values(readCurriculumCerts()).find((c) => c?.holderName);
    return existing?.holderName || DEFAULT_CERT_HOLDER_NAME;
  });
  const [reviewFilter, setReviewFilter] = useState<'all' | 'wrong'>('all');
  const [exportingPng, setExportingPng] = useState<boolean>(false);
  const [copiedBadge, setCopiedBadge] = useState<boolean>(false);

  const lastInitialTrackRef = useRef<ExamTrackId | null>(initialTrackId);
  const submittedRef = useRef<boolean>(false);

  const totalBankCount = useMemo(() => getTotalBuiltinBankCount(), []);
  const selectedModeSpec = useMemo(() => getExamModePresetSpec(selectedMode), [selectedMode]);
  const activeModeSpec = useMemo(() => getExamModePresetSpec(activeMode), [activeMode]);
  const isPracticeMode = activeMode === 'practice-all';

  // 同步外部证书计数
  const certifiedCount = useMemo(() => Object.keys(certStore).length, [certStore]);
  const totalSeenAcrossAll = useMemo(
    () => getSeenIdsForTrack(seenStore, 'grand-master').size,
    [seenStore],
  );

  useEffect(() => {
    onCertsChange?.(certifiedCount);
  }, [certifiedCount, onCertsChange]);

  const startTrackExam = useCallback(
    (trackId: ExamTrackId, modeOverride?: ExamModePreset, nextSeq?: number) => {
      const mode = modeOverride ?? selectedMode;
      const preset = getExamModePresetSpec(mode);
      const seq = nextSeq ?? examSeq + 1;
      const seenIds = getSeenIdsForTrack(seenStore, trackId);
      const assembled = assembleCurriculumExam(trackId, cards, `exam-${trackId}-${mode}-${seq}`, {
        questionCount: preset.questionCount,
        excludeIds: seenIds.size > 0 ? seenIds : undefined,
        includeDeckBlend: mode !== 'practice-all',
      });
      submittedRef.current = false;
      setActiveTrackId(trackId);
      setActiveMode(mode);
      setExamSeq(seq);
      setQuestions(assembled);
      setCurrentIdx(0);
      setAnswers({});
      setRemainingSec(preset.timed ? preset.durationSeconds : 0);
      setPracticeElapsedSec(0);
      setStartedAtMs(Date.now());
      setEvaluation(null);
      setActiveCert(null);
      setReviewFilter('all');
      setPhase('taking');
      onTrackChange?.(trackId);
    },
    [cards, examSeq, onTrackChange, seenStore, selectedMode],
  );

  // 响应 URL ?track=... 变化
  useEffect(() => {
    if (initialTrackId === lastInitialTrackRef.current) return;
    lastInitialTrackRef.current = initialTrackId;
    if (initialTrackId) {
      startTrackExam(initialTrackId);
    } else {
      setPhase('lobby');
    }
  }, [initialTrackId, startTrackExam]);

  const handleSelectOption = useCallback(
    (question: ExamQuestion, optIdx: number) => {
      if (isPracticeMode && answers[question.id] !== undefined) {
        return;
      }
      setAnswers((prev) => ({
        ...prev,
        [question.id]: optIdx,
      }));
      if (isPracticeMode) {
        const nextSeen = recordSeenExamIds(activeTrackId, [question.id]);
        setSeenStore(nextSeen);
      }
    },
    [activeTrackId, answers, isPracticeMode],
  );

  const handleSubmitExam = useCallback(
    (autoTimeout: boolean = false) => {
      if (submittedRef.current || questions.length === 0) return;
      submittedRef.current = true;
      const rawElapsed = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
      const elapsed = activeModeSpec.timed
        ? Math.min(activeModeSpec.durationSeconds, rawElapsed)
        : rawElapsed;
      const result = gradeExamAttempt({
        trackId: activeTrackId,
        questions,
        answers,
        elapsedSeconds: elapsed,
        holderName: holderInput,
      });
      setEvaluation(result);
      setReviewFilter(result.wrongItems.length > 0 ? 'wrong' : 'all');

      // 记录已刷题目以便下次重考优先调度未做新题
      const idsToRecord = isPracticeMode ? Object.keys(answers) : questions.map((q) => q.id);
      if (idsToRecord.length > 0) {
        const nextSeen = recordSeenExamIds(activeTrackId, idsToRecord);
        setSeenStore(nextSeen);
      }

      if (result.certificate) {
        const updatedStore = saveCurriculumCert(result.certificate);
        setCertStore(updatedStore);
        setActiveCert(result.certificate);
        setHolderInput(result.certificate.holderName);
        showToast(
          `🎓 恭喜通关！得分 ${result.scorePct}%（${result.correctCount}/${result.totalCount}），已签发证书 ${result.certificate.certId}`,
          'success',
        );
      } else {
        setActiveCert(null);
        showToast(
          autoTimeout
            ? `时间到已自动交卷：得分 ${result.scorePct}%，距 ${EXAM_PASS_THRESHOLD_PCT}% 通关线差临门一脚`
            : isPracticeMode
              ? `刷题结算：命中 ${result.correctCount}/${result.totalCount}（${result.scorePct}%），已记录本次刷题进度`
              : `交卷完成：得分 ${result.scorePct}%（${result.correctCount}/${result.totalCount}），未达 ${EXAM_PASS_THRESHOLD_PCT}% 通关线，建议复盘错题再战`,
          'info',
        );
      }
      setPhase('result');
    },
    [
      activeModeSpec.durationSeconds,
      activeModeSpec.timed,
      activeTrackId,
      answers,
      holderInput,
      isPracticeMode,
      questions,
      showToast,
      startedAtMs,
    ],
  );

  // 限时统考倒计时 / 全库刷题正计时（全库刷题无超时自动交卷压力）
  useEffect(() => {
    if (phase !== 'taking' || questions.length === 0) return;
    if (activeModeSpec.timed) {
      const timer = window.setInterval(() => {
        setRemainingSec((prev) => {
          if (prev <= 1) {
            window.clearInterval(timer);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => window.clearInterval(timer);
    }
    const timer = window.setInterval(() => {
      setPracticeElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, questions.length, activeModeSpec.timed, startedAtMs]);

  useEffect(() => {
    if (
      phase === 'taking' &&
      activeModeSpec.timed &&
      remainingSec === 0 &&
      !submittedRef.current &&
      questions.length > 0
    ) {
      handleSubmitExam(true);
    }
  }, [phase, activeModeSpec.timed, remainingSec, questions.length, handleSubmitExam]);

  const currentQuestion = questions[currentIdx] ?? null;
  const activeTrackSpec = useMemo(() => getExamTrackSpec(activeTrackId), [activeTrackId]);
  const answeredCount = useMemo(() => Object.keys(answers).length, [answers]);
  const practiceCorrectCount = useMemo(
    () =>
      questions.reduce((acc, q) => {
        const picked = answers[q.id];
        return acc + (picked !== undefined && picked === q.correctIndex ? 1 : 0);
      }, 0),
    [answers, questions],
  );

  // 答题页快捷键：1-4 选答案、←/→ 切题、刷题模式下 Enter 进入下一题
  useEffect(() => {
    if (phase !== 'taking' || !currentQuestion) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingElement(e.target)) return;

      if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
        const optIdx = Number(e.key) - 1;
        if (optIdx >= 0 && optIdx < currentQuestion.options.length) {
          if (isPracticeMode && answers[currentQuestion.id] !== undefined) return;
          e.preventDefault();
          handleSelectOption(currentQuestion, optIdx);
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCurrentIdx((idx) => Math.max(0, idx - 1));
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCurrentIdx((idx) => Math.min(questions.length - 1, idx + 1));
        return;
      }
      if (
        e.key === 'Enter' &&
        isPracticeMode &&
        answers[currentQuestion.id] !== undefined &&
        currentIdx < questions.length - 1
      ) {
        e.preventDefault();
        setCurrentIdx((idx) => Math.min(questions.length - 1, idx + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, currentQuestion, questions.length, isPracticeMode, answers, currentIdx, handleSelectOption]);

  const certSvgString = useMemo(
    () => (activeCert ? buildCertificateSvg(activeCert) : ''),
    [activeCert],
  );

  const certSvgDataUri = useMemo(
    () =>
      certSvgString
        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(certSvgString)}`
        : '',
    [certSvgString],
  );

  const certMarkdownBadge = useMemo(
    () => (activeCert ? buildCertMarkdownBadge(activeCert) : ''),
    [activeCert],
  );

  const handleHolderNameChange = useCallback(
    (rawValue: string) => {
      setHolderInput(rawValue);
      if (!activeCert) return;
      const updated = updateCertHolderName(activeCert, rawValue);
      setActiveCert(updated);
      const nextStore = saveCurriculumCert(updated);
      setCertStore(nextStore);
    },
    [activeCert],
  );

  const handleDownloadSvg = useCallback(() => {
    if (!activeCert) return;
    downloadCertificateSvg(activeCert);
    showToast(`已下载矢量荣誉证书 ${activeCert.certId}.svg`, 'success');
  }, [activeCert, showToast]);

  const handleDownloadPng = useCallback(async () => {
    if (!activeCert || exportingPng) return;
    setExportingPng(true);
    try {
      await exportCertificateToRetinaPng(activeCert);
      showToast(`已导出 2× Retina 高清证书 PNG (2400×1680)`, 'success');
    } catch {
      showToast('PNG 导出失败，已建议改用 .svg 矢量证书下载', 'error');
    } finally {
      setExportingPng(false);
    }
  }, [activeCert, exportingPng, showToast]);

  const handleCopyMarkdownBadge = useCallback(async () => {
    if (!certMarkdownBadge) return;
    const ok = await copyToClipboard(certMarkdownBadge);
    if (ok) {
      setCopiedBadge(true);
      showToast('已复制 GitHub Profile / Obsidian 认证徽章 Markdown', 'success');
      window.setTimeout(() => setCopiedBadge(false), 2000);
    } else {
      showToast('复制失败，请手动选中下方 Markdown 代码复制', 'info');
    }
  }, [certMarkdownBadge, showToast]);

  const handleAskPoroForItem = useCallback(
    (item: ExamQuestionResult) => {
      const userChoiceText =
        item.selectedIndex !== null
          ? `${item.question.options[item.selectedIndex]?.label}. ${item.question.options[item.selectedIndex]?.text}`
          : '未作答';
      const rightOption = item.question.options[item.question.correctIndex];
      const prompt = [
        `我在 DevLog「${activeTrackSpec.title}」专栏通关认证统考中遇到一道【${item.question.dimensionLabel}】考题，请帮我做针对性深度复盘：`,
        `题目：${item.question.prompt}`,
        `我的选择：${userChoiceText}`,
        `正确答案：${rightOption?.label}. ${rightOption?.text}`,
        `请先点破我错选背后的思维盲区，再用一个具体的工程数字/系统案例把正确原理讲透，最后出 1 道变式追问检验我是否真正掌握。`,
      ].join('\n');
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question: prompt } }));
      showToast('已唤起小魄罗开启错题深度复盘', 'info');
    },
    [activeTrackSpec.title, showToast],
  );

  const handleAskPoroForAllWrong = useCallback(() => {
    if (!evaluation || evaluation.wrongItems.length === 0) return;
    const summaryLines = evaluation.wrongItems
      .slice(0, 6)
      .map(
        (item, i) =>
          `${i + 1}. [${item.question.dimensionLabel}] ${item.question.prompt}（核心结论：${item.question.keyTakeaway}）`,
      );
    const prompt = [
      `我刚完成 DevLog「${activeTrackSpec.title}」${evaluation.totalCount} 题专栏认证统考（得分 ${evaluation.scorePct}%，${evaluation.correctCount}/${evaluation.totalCount}），以下 ${evaluation.wrongItems.length} 道错题暴露了我的知识盲区：`,
      ...summaryLines,
      '请帮我总结共性薄弱点，给出一条 15 分钟高效补漏学习路径，并针对最核心的一个反模式举例剖析。',
    ].join('\n');
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question: prompt } }));
    showToast(`已将 ${evaluation.wrongItems.length} 道错题打包发给小魄罗复盘`, 'info');
  }, [activeTrackSpec.title, evaluation, showToast]);

  const handleOpenSavedCert = useCallback(
    (cert: CurriculumCertificateRecord) => {
      setActiveTrackId(cert.trackId);
      setActiveCert(cert);
      setHolderInput(cert.holderName);
      setEvaluation(null);
      setPhase('cert-view');
      onTrackChange?.(cert.trackId);
    },
    [onTrackChange],
  );

  const handleReturnLobby = useCallback(() => {
    setPhase('lobby');
    onTrackChange?.(null);
  }, [onTrackChange]);

  const handleResetSeenHistory = useCallback(() => {
    clearSeenExamIds();
    setSeenStore({});
    showToast('已重置全库已刷题记录，下次开考将重新均衡抽题', 'info');
  }, [showToast]);

  const visibleReviewItems = useMemo(() => {
    if (!evaluation) return [];
    return reviewFilter === 'wrong' ? evaluation.wrongItems : evaluation.perQuestionResults;
  }, [evaluation, reviewFilter]);

  // ---- 证书预览与导出面板（复用于交卷通关 & 大厅查看已获证书） ----
  const renderCertificateShowcase = (cert: CurriculumCertificateRecord) => (
    <section
      data-testid="exam-cert-showcase"
      className="rounded-2xl border border-emerald-200/90 dark:border-emerald-900/70 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-100 p-5 sm:p-6 shadow-lg space-y-5"
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>VERIFIED ACADEMIC CREDENTIAL · {cert.certId}</span>
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-white">
            🎓 赛博学术荣誉证书 · {cert.trackTitle}
          </h3>
          <p className="text-xs text-slate-400">
            确定性防伪校验指纹实时绑定署名与成绩；支持纯矢量 `.svg`、高清 `2× Retina PNG` 与 GitHub/Obsidian 认证徽章导出。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="cert-download-svg-btn"
            onClick={handleDownloadSvg}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            下载 .svg 矢量证书
          </button>
          <button
            type="button"
            data-testid="cert-download-png-btn"
            disabled={exportingPng}
            onClick={() => void handleDownloadPng()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 transition-colors"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            {exportingPng ? '渲染 2× PNG...' : '导出 2× Retina PNG'}
          </button>
          <button
            type="button"
            data-testid="cert-copy-md-btn"
            onClick={() => void handleCopyMarkdownBadge()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-700 bg-slate-800/90 hover:bg-slate-700 text-slate-100 transition-colors"
          >
            {copiedBadge ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                已复制徽章
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                复制 Markdown 徽章
              </>
            )}
          </button>
        </div>
      </div>

      {/* 自定义研究者署名 */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
        <label
          htmlFor="cert-holder-signature"
          className="text-xs font-semibold text-slate-300 shrink-0"
        >
          证书署名 / Researcher Name
        </label>
        <input
          id="cert-holder-signature"
          data-testid="cert-holder-input"
          type="text"
          maxLength={48}
          value={holderInput}
          onChange={(e) => handleHolderNameChange(e.target.value)}
          placeholder="输入你的 GitHub ID 或研究者署名（如 Qian Xi）"
          className="flex-1 min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500/50 focus:border-sky-400"
        />
        <span className="text-[11px] font-mono text-slate-400 shrink-0">
          指纹：<strong className="text-sky-300">{cert.certId}</strong>
        </span>
      </div>

      {/* 高清矢量证书预览（通过 data:image/svg+xml 安全渲染，零 dangerouslySetInnerHTML） */}
      <div className="rounded-xl overflow-hidden border border-slate-800 bg-slate-950 shadow-inner">
        <img
          data-testid="exam-cert-preview"
          src={certSvgDataUri}
          alt={`DevLog ${cert.trackTitle} 通关认证证书 (${cert.certId})`}
          className="w-full h-auto block select-none"
        />
      </div>

      {/* Markdown 认证徽章预览 */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" />
            GitHub Profile / Obsidian 嵌入徽章 Markdown
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            署名：{sanitizeHolderName(cert.holderName)}
          </span>
        </div>
        <pre
          data-testid="cert-markdown-preview"
          className="text-[11px] font-mono text-sky-200/90 bg-slate-950/90 rounded-lg p-3 overflow-x-auto whitespace-pre-wrap break-all border border-slate-800/80"
        >
          {certMarkdownBadge}
        </pre>
      </div>
    </section>
  );

  // ============================================================================
  // Render 1: 统考大厅（6 大认证赛道总览 + 模式/题量选择器）
  // ============================================================================
  if (phase === 'lobby') {
    return (
      <section data-testid="exam-lobby" className="space-y-5">
        <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60">
                  <GraduationCap className="w-3.5 h-3.5" />
                  五大 AI 系统专栏通关认证统考
                </span>
                <span
                  data-testid="exam-total-bank-badge"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60"
                >
                  <Sparkles className="w-3 h-3" />
                  全库 {totalBankCount} 题权威题库
                </span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {selectedModeSpec.description}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                检验硬核 AI 系统内功，签发防伪赛博学术证书
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                每专栏扩充至 60 道高区分度原题（20 公式 + 20 架构 + 20 反模式，全库共 {totalBankCount}{' '}
                题）；系统自动记录已刷题目并优先调度未做新题，支持 12 题标准统考、24 题深度统考与 60 题即时解析刷题，通关即可导出确定性防伪 SVG / 2× PNG 证书。
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <SpotlightCard className="flex items-center gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-4 py-3">
                <Trophy className="w-7 h-7 text-amber-500 shrink-0" />
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">已获专栏认证</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    <RollingNumber value={certifiedCount} /> / {CURRICULUM_EXAM_TRACKS.length}
                  </div>
                </div>
              </SpotlightCard>
            </div>
          </div>

          {/* 精致分段模式 / 题量选择器 */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                考试 / 刷题模式：
              </span>
              <div
                data-testid="exam-mode-selector"
                role="radiogroup"
                aria-label="统考模式与题量选择"
                className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-100/85 dark:bg-slate-950/75"
              >
                {EXAM_MODE_PRESET_LIST.map((preset) => {
                  const active = selectedMode === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`exam-mode-${preset.id}`}
                      onClick={() => setSelectedMode(preset.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        active
                          ? preset.id === 'practice-all'
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : preset.id === 'deep-24'
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {preset.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>
                全库累计已刷{' '}
                <strong className="text-slate-900 dark:text-slate-200">{totalSeenAcrossAll}</strong> /{' '}
                {totalBankCount} 题
              </span>
              {totalSeenAcrossAll > 0 && (
                <button
                  type="button"
                  data-testid="exam-reset-seen-btn"
                  onClick={handleResetSeenHistory}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors font-sans"
                >
                  <RotateCcw className="w-3 h-3" />
                  重置已刷
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CURRICULUM_EXAM_TRACKS.map((track) => {
            const savedCert = certStore[track.id];
            const isGrand = Boolean(track.isGrandMaster);
            const breakdown = getTrackBankBreakdown(track.id);
            const seenCount = getSeenIdsForTrack(seenStore, track.id).size;
            const seenPct =
              breakdown.total > 0 ? Math.min(100, Math.round((seenCount / breakdown.total) * 100)) : 0;

            const startBtnLabel =
              selectedMode === 'practice-all'
                ? '开启 60 题全库刷题'
                : selectedMode === 'deep-24'
                  ? '开启 24 题深度统考'
                  : savedCert
                    ? '重新挑战统考'
                    : '开启 12 题统考';

            return (
              <article
                key={track.id}
                data-testid={`exam-track-card-${track.id}`}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-all shadow-sm ${
                  isGrand
                    ? 'border-amber-300/90 dark:border-amber-700/80 bg-gradient-to-br from-amber-50/70 via-white to-sky-50/50 dark:from-amber-950/30 dark:via-slate-900 dark:to-sky-950/25'
                    : 'border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 hover:border-primary-400/80 dark:hover:border-primary-500/80'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold border"
                      style={{
                        color: track.accentHex,
                        borderColor: `${track.accentHex}55`,
                        backgroundColor: `${track.accentHex}14`,
                      }}
                    >
                      {isGrand ? '★ GRAND MASTER' : `${track.certCodePrefix} · ${track.lessonCount} 讲`}
                    </span>

                    {savedCert ? (
                      <span
                        data-testid={`exam-track-certified-${track.id}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        已认证 {savedCert.scorePct}%
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                        {selectedModeSpec.timed
                          ? `${selectedModeSpec.questionCount} 题 · ${Math.round(selectedModeSpec.durationSeconds / 60)}m`
                          : '60 题 · 即时解析'}
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                      {track.title}
                    </h3>
                    <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 truncate">
                      {track.englishTitle}
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {track.tagline}
                  </p>

                  {/* 权威题库规模 + 已刷进度条 */}
                  <div className="rounded-xl border border-slate-200/75 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-950/50 px-3 py-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {isGrand
                          ? `${breakdown.total} 题全栈题池`
                          : `题库 ${breakdown.total} 题 · ${breakdown.formula}公式/${breakdown.architecture}架构/${breakdown.antipattern}反模式`}
                      </span>
                      <span
                        data-testid={`exam-seen-progress-${track.id}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 tabular-nums"
                      >
                        已刷 {seenCount} / {breakdown.total} 题
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${seenPct}%`,
                          backgroundColor: track.accentHex,
                        }}
                      />
                    </div>
                  </div>

                  {savedCert && (
                    <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-emerald-800 dark:text-emerald-300">
                        指纹 {savedCert.certId}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {savedCert.issuedDate}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  <button
                    type="button"
                    data-testid={`start-exam-${track.id}`}
                    onClick={() => startTrackExam(track.id)}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                      selectedMode === 'practice-all'
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : isGrand
                          ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                          : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-primary-500 dark:hover:bg-primary-400 dark:text-slate-950'
                    }`}
                  >
                    <GraduationCap className="w-3.5 h-3.5" />
                    {startBtnLabel}
                  </button>
                  {savedCert && (
                    <button
                      type="button"
                      data-testid={`view-cert-${track.id}`}
                      onClick={() => handleOpenSavedCert(savedCert)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition-colors"
                    >
                      <Award className="w-3.5 h-3.5" />
                      证书
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  }

  // ============================================================================
  // Render 2: 单独查看已获证书
  // ============================================================================
  if (phase === 'cert-view' && activeCert) {
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleReturnLobby}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回统考大厅
          </button>
          <button
            type="button"
            onClick={() => startTrackExam(activeCert.trackId)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950 hover:opacity-90 transition-opacity"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            再考一次刷新高分
          </button>
        </div>
        {renderCertificateShowcase(activeCert)}
      </section>
    );
  }

  // ============================================================================
  // Render 3: 交卷成绩单 + 荣誉证书 + 逐题深度解析
  // ============================================================================
  if (phase === 'result' && evaluation) {
    const minRequiredCorrect =
      evaluation.totalCount === EXAM_QUESTION_COUNT
        ? EXAM_PASS_MIN_CORRECT
        : Math.ceil((evaluation.totalCount * EXAM_PASS_THRESHOLD_PCT) / 100);

    return (
      <section data-testid="exam-result-view" className="space-y-5">
        {/* 成绩单顶栏 */}
        <div
          className={`rounded-2xl border p-5 sm:p-7 shadow-sm space-y-5 ${
            evaluation.passed
              ? 'border-emerald-200/90 dark:border-emerald-900/70 bg-white/95 dark:bg-slate-900/95'
              : 'border-amber-200/90 dark:border-amber-900/70 bg-white/95 dark:bg-slate-900/95'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                    evaluation.passed
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60'
                      : 'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60'
                  }`}
                >
                  {evaluation.passed ? (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      通关认证已签发
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      未达 {EXAM_PASS_THRESHOLD_PCT}% 授证线
                    </>
                  )}
                </span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {activeTrackSpec.title} · {activeModeSpec.label}（{evaluation.totalCount} 题）
                </span>
              </div>

              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {evaluation.passed ? (
                  <>
                    🏆 恭喜通过认证统考：
                    <RollingNumber value={evaluation.scorePct} suffix="%" />（
                    <RollingNumber value={evaluation.correctCount} />/{evaluation.totalCount}）
                  </>
                ) : (
                  <>
                    📊 {isPracticeMode ? '全库刷题得分' : '统考得分'}：
                    <RollingNumber value={evaluation.scorePct} suffix="%" />（
                    <RollingNumber value={evaluation.correctCount} />/{evaluation.totalCount}）
                  </>
                )}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                评定等级：<strong>{evaluation.gradeTier}</strong> · 耗时{' '}
                <span className="font-mono">{formatExamDuration(evaluation.elapsedSeconds)}</span>
                {!evaluation.passed &&
                  ` · 需命中至少 ${minRequiredCorrect}/${evaluation.totalCount} 题（≥${EXAM_PASS_THRESHOLD_PCT}%）即可解锁赛博学术荣誉证书`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {evaluation.wrongItems.length > 0 && (
                <button
                  type="button"
                  data-testid="exam-poro-review-all-btn"
                  onClick={handleAskPoroForAllWrong}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-violet-200 dark:border-violet-800/70 bg-violet-50/90 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 hover:bg-violet-100 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  让小魄罗集中复盘错题 ({evaluation.wrongItems.length})
                </button>
              )}
              <button
                type="button"
                data-testid="exam-retake-btn"
                onClick={() => startTrackExam(activeTrackId, activeMode)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-primary-500 dark:hover:bg-primary-400 dark:text-slate-950 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                换卷再战
              </button>
              <button
                type="button"
                onClick={handleReturnLobby}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                切换其他专栏
              </button>
              {onBackToStudy && (
                <button
                  type="button"
                  onClick={onBackToStudy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-400 transition-colors"
                >
                  <Layers className="w-3.5 h-3.5" />
                  回闪卡复习
                </button>
              )}
            </div>
          </div>

          {/* 三维度能力星级矩阵 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {evaluation.dimensions.map((dim) => (
              <SpotlightCard
                key={dim.dimension}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${DIMENSION_BADGE_CLS[dim.dimension]}`}
                  >
                    {EXAM_DIMENSION_META[dim.dimension].shortLabel}
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                    <RollingNumber value={dim.correct} />/{dim.total} ·{' '}
                    <RollingNumber value={dim.pct} suffix="%" />
                  </span>
                </div>
                <div
                  className="flex items-center gap-0.5 text-amber-500"
                  aria-label={`${dim.stars} 星`}
                >
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      className={`w-3.5 h-3.5 ${
                        i < dim.stars
                          ? 'fill-amber-400 text-amber-500'
                          : 'text-slate-300 dark:text-slate-700'
                      }`}
                    />
                  ))}
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-primary-500 transition-all duration-300"
                    style={{ width: `${dim.pct}%` }}
                  />
                </div>
              </SpotlightCard>
            ))}
          </div>
        </div>

        {/* 通关即同屏渲染赛博学术荣誉证书 */}
        {evaluation.passed && activeCert && renderCertificateShowcase(activeCert)}

        {/* 逐题深度解析区 */}
        <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-primary-500" />
              逐题深度解析与错题复盘
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReviewFilter('all')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  reviewFilter === 'all'
                    ? 'bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                全部 ({evaluation.totalCount})
              </button>
              <button
                type="button"
                onClick={() => setReviewFilter('wrong')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  reviewFilter === 'wrong'
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                仅看错题 ({evaluation.wrongCount})
              </button>
            </div>
          </div>

          {visibleReviewItems.length === 0 ? (
            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-5 text-center text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              全卷零错题！每一道硬核考点都已精准击破 🎉
            </div>
          ) : (
            <div className="space-y-3">
              {visibleReviewItems.map((item) => {
                const qIndex = evaluation.perQuestionResults.findIndex(
                  (r) => r.question.id === item.question.id,
                );
                const rightOpt = item.question.options[item.question.correctIndex];
                const pickedOpt =
                  item.selectedIndex !== null ? item.question.options[item.selectedIndex] : null;
                return (
                  <article
                    key={item.question.id}
                    className={`rounded-xl border p-4 space-y-3 ${
                      item.isCorrect
                        ? 'border-emerald-200/75 dark:border-emerald-900/50 bg-emerald-50/25 dark:bg-emerald-950/15'
                        : 'border-rose-200/85 dark:border-rose-900/60 bg-rose-50/35 dark:bg-rose-950/20'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                          Q{qIndex + 1}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${DIMENSION_BADGE_CLS[item.question.dimension]}`}
                        >
                          {item.question.dimensionLabel}
                        </span>
                        {item.isCorrect ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            命中
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400">
                            <XCircle className="w-3.5 h-3.5" />
                            {pickedOpt ? `误选 ${pickedOpt.label}` : '未作答'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {item.question.sourceUrl && (
                          <Link
                            to={item.question.sourceUrl}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
                          >
                            <BookOpen className="w-3 h-3" />
                            专栏深读
                          </Link>
                        )}
                        <button
                          type="button"
                          data-testid={`exam-poro-review-${item.question.id}`}
                          onClick={() => handleAskPoroForItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-violet-200 dark:border-violet-800/60 bg-violet-50/90 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 hover:bg-violet-100 transition-colors"
                        >
                          <Bot className="w-3 h-3" />
                          小魄罗复盘
                        </button>
                      </div>
                    </div>

                    <div className="text-sm font-semibold text-slate-900 dark:text-white leading-relaxed">
                      <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                        {item.question.prompt}
                      </MarkdownContent>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200/70 dark:border-emerald-900/60 px-3 py-2 text-emerald-900 dark:text-emerald-200">
                        <span className="font-bold">正解 ({rightOpt?.label})：</span>
                        <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                          {rightOpt?.text || ''}
                        </MarkdownContent>
                      </div>
                      {!item.isCorrect && (
                        <div className="rounded-lg bg-rose-50/80 dark:bg-rose-950/35 border border-rose-200/70 dark:border-rose-900/60 px-3 py-2 text-rose-900 dark:text-rose-200">
                          <span className="font-bold">你的选择：</span>
                          {pickedOpt ? (
                            <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                              {`${pickedOpt.label}. ${pickedOpt.text}`}
                            </MarkdownContent>
                          ) : (
                            <span>未作答</span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg bg-white/90 dark:bg-slate-900/80 border border-slate-200/75 dark:border-slate-800 p-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed space-y-1.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">深度解析：</div>
                      <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                        {item.question.explanation}
                      </MarkdownContent>
                      <div className="pt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        💡 一句话口诀：{item.question.keyTakeaway}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </section>
    );
  }

  // ============================================================================
  // Render 4: 统考 / 全库刷题答题舞台（phase === 'taking'）
  // ============================================================================
  const timerUrgent = activeModeSpec.timed && remainingSec <= 60;
  const timerWarn = activeModeSpec.timed && !timerUrgent && remainingSec <= 180;
  const selectedOptIdx = currentQuestion ? answers[currentQuestion.id] : undefined;
  const practiceRevealed = isPracticeMode && selectedOptIdx !== undefined && currentQuestion !== null;
  const practiceIsCorrect =
    practiceRevealed && currentQuestion !== null && selectedOptIdx === currentQuestion.correctIndex;

  return (
    <section data-testid="exam-taking-stage" className="space-y-4">
      {/* 顶部考场 HUD */}
      <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-4 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold border"
              style={{
                color: activeTrackSpec.accentHex,
                borderColor: `${activeTrackSpec.accentHex}55`,
                backgroundColor: `${activeTrackSpec.accentHex}14`,
              }}
            >
              <GraduationCap className="w-3.5 h-3.5" />
              {activeTrackSpec.title} · {activeModeSpec.label}
            </span>
            <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
              第 {currentIdx + 1} / {questions.length || activeModeSpec.questionCount} 题
            </span>
            <span className="text-slate-500 dark:text-slate-400 font-mono">
              已答 {answeredCount}/{questions.length}
            </span>
            {isPracticeMode && answeredCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60">
                <Flame className="w-3 h-3" />
                命中 {practiceCorrectCount}/{answeredCount} (
                {Math.round((practiceCorrectCount / answeredCount) * 100)}%)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeModeSpec.timed ? (
              <span
                data-testid="exam-countdown-timer"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono font-bold tabular-nums border ${
                  timerUrgent
                    ? 'bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                    : timerWarn
                      ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                      : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {formatExamDuration(remainingSec)}
              </span>
            ) : (
              <span
                data-testid="exam-practice-badge"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono font-semibold tabular-nums border bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70"
              >
                <Sparkles className="w-3.5 h-3.5" />
                自由刷题 · 无倒计时 · {formatExamDuration(practiceElapsedSec)}
              </span>
            )}
            <button
              type="button"
              onClick={handleReturnLobby}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-400 transition-colors"
            >
              <ArrowLeft className="w-3 h-3" />
              统考大厅
            </button>
          </div>
        </div>

        {/* 1..N 题号跳转条（60 题刷题模式自动折叠限高可滚动） */}
        <div
          className={`flex flex-wrap gap-1.5 ${questions.length > 24 ? 'max-h-24 overflow-y-auto pr-1' : ''}`}
          role="navigation"
          aria-label="统考题号导航"
        >
          {questions.map((q, idx) => {
            const isCurrent = idx === currentIdx;
            const picked = answers[q.id];
            const isAnswered = picked !== undefined;
            const isRightInPractice = isPracticeMode && isAnswered && picked === q.correctIndex;
            const isWrongInPractice = isPracticeMode && isAnswered && picked !== q.correctIndex;
            return (
              <button
                key={q.id}
                type="button"
                data-testid={`exam-nav-q-${idx}`}
                onClick={() => setCurrentIdx(idx)}
                className={`w-8 h-7 rounded-lg font-mono text-xs font-bold border transition-colors ${
                  isCurrent
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-primary-500 dark:text-slate-950 dark:border-primary-500'
                    : isWrongInPractice
                      ? 'bg-rose-50 text-rose-700 border-rose-300/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70'
                      : isRightInPractice || isAnswered
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70'
                        : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800 hover:border-primary-400'
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
      </div>

      {/* 当前考题与四选一选项 */}
      {currentQuestion && (
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${DIMENSION_BADGE_CLS[currentQuestion.dimension]}`}
              >
                {currentQuestion.dimensionLabel}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {currentQuestion.difficulty === 'advanced' ? '硬核拔高' : '核心进阶'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-slate-50 text-slate-500 border border-slate-200/80 dark:bg-slate-950 dark:text-slate-400 dark:border-slate-800">
                {currentQuestion.source === 'deck' ? '站内卡组融合' : '权威认证题库'}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              {isPracticeMode
                ? '快捷键 1-4 选择 · Enter 下一题 · ←/→ 切题'
                : '快捷键 1-4 选择 · ←/→ 切题'}
            </span>
          </div>

          <div
            data-testid="exam-question-prompt"
            className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-relaxed break-words"
          >
            <MarkdownContent compact enableMermaid={false} allowHtml={false}>
              {currentQuestion.prompt}
            </MarkdownContent>
          </div>

          <div className="grid grid-cols-1 gap-2.5" role="radiogroup" aria-label="统考选项">
            {currentQuestion.options.map((opt, idx) => {
              const isSelected = selectedOptIdx === idx;
              const isRightOpt = opt.isCorrect;

              let btnCls =
                'border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-primary-400 dark:hover:border-primary-500 text-slate-800 dark:text-slate-200';
              let labelCls =
                'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200';

              if (practiceRevealed) {
                if (isRightOpt) {
                  btnCls =
                    'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/40 ring-1 ring-emerald-500/35 text-emerald-950 dark:text-emerald-100';
                  labelCls = 'bg-emerald-600 text-white border border-emerald-600';
                } else if (isSelected && !isRightOpt) {
                  btnCls =
                    'border-rose-500 bg-rose-50/90 dark:bg-rose-950/40 ring-1 ring-rose-500/35 text-rose-950 dark:text-rose-100';
                  labelCls = 'bg-rose-600 text-white border border-rose-600';
                } else {
                  btnCls =
                    'border-slate-200/70 dark:border-slate-800/70 bg-slate-50/35 dark:bg-slate-950/20 text-slate-400 dark:text-slate-500 opacity-70';
                }
              } else if (isSelected) {
                btnCls =
                  'border-primary-500 bg-primary-50/75 dark:bg-primary-950/40 ring-1 ring-primary-500/40 text-slate-900 dark:text-white';
                labelCls = 'bg-primary-600 text-white border border-primary-600';
              }

              return (
                <button
                  key={`${currentQuestion.id}-${opt.label}`}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={practiceRevealed}
                  data-testid={`exam-option-${idx}`}
                  data-correct={opt.isCorrect ? 'true' : 'false'}
                  onClick={() => handleSelectOption(currentQuestion, idx)}
                  className={`flex items-start gap-3 p-3.5 sm:p-4 rounded-xl border text-left transition-all ${btnCls} ${
                    practiceRevealed ? 'cursor-default' : 'cursor-pointer'
                  }`}
                >
                  <span
                    className={`shrink-0 w-7 h-7 rounded-lg font-mono text-xs font-bold inline-flex items-center justify-center transition-colors ${labelCls}`}
                  >
                    {opt.label}
                  </span>
                  <div className="min-w-0 flex-1 text-xs sm:text-sm leading-relaxed break-words">
                    <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                      {opt.text}
                    </MarkdownContent>
                  </div>
                  <div className="shrink-0 flex items-center gap-1 pt-0.5">
                    {practiceRevealed && isRightOpt && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    )}
                    {practiceRevealed && isSelected && !isRightOpt && (
                      <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                    )}
                    {!practiceRevealed && (
                      <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-400">
                        {idx + 1}
                      </kbd>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 全库刷题模式：即时解析与小魄罗复盘卡片 */}
          {practiceRevealed && currentQuestion && (
            <div
              data-testid="exam-practice-feedback"
              className={`rounded-xl border p-4 sm:p-5 space-y-3 ${
                practiceIsCorrect
                  ? 'border-emerald-200/90 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-rose-200/90 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold">
                  {practiceIsCorrect ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-800 dark:text-emerald-300">
                        回答正确！考点精准命中
                      </span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span className="text-rose-800 dark:text-rose-300">
                        回答有误 · 正确答案{' '}
                        {currentQuestion.options[currentQuestion.correctIndex]?.label}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="exam-practice-poro-btn"
                    onClick={() =>
                      handleAskPoroForItem({
                        question: currentQuestion,
                        selectedIndex: selectedOptIdx ?? null,
                        isCorrect: practiceIsCorrect,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-violet-200 dark:border-violet-800/70 bg-violet-50/90 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 hover:bg-violet-100 transition-colors"
                  >
                    <Bot className="w-3.5 h-3.5" />
                    问小魄罗复盘
                  </button>
                  {currentIdx < questions.length - 1 && (
                    <button
                      type="button"
                      data-testid="exam-practice-next-btn"
                      onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950 hover:opacity-90 transition-opacity"
                    >
                      下一题
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg bg-white/90 dark:bg-slate-900/80 border border-slate-200/75 dark:border-slate-800 p-3.5 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed space-y-2">
                <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                  {currentQuestion.explanation}
                </MarkdownContent>
                <div className="pt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  💡 一句话口诀：{currentQuestion.keyTakeaway}
                </div>
              </div>
            </div>
          )}

          {/* 底部翻题与交卷栏 */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentIdx <= 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-primary-400 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                上一题
              </button>
              <button
                type="button"
                disabled={currentIdx >= questions.length - 1}
                onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-primary-400 transition-colors"
              >
                下一题
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              data-testid="exam-submit-btn"
              onClick={() => handleSubmitExam(false)}
              className={`inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-sm transition-colors ${
                answeredCount === questions.length
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-primary-500 dark:hover:bg-primary-400 dark:text-slate-950'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              {answeredCount === questions.length
                ? '交卷并评定认证'
                : isPracticeMode
                  ? `结束刷题并生成总结 (${answeredCount}/${questions.length})`
                  : `提前交卷评定 (${answeredCount}/${questions.length})`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

export default CurriculumExamArena;
