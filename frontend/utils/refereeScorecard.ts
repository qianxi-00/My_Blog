/**
 * 客户端 0ms NeurIPS / ICLR 顶会审稿人五维量化评分与 Rebuttal 改稿行动单引擎
 *
 * 零外部依赖、零网络延迟，复用 slopLinter.ts 词法与结构统计，输出：
 * - 五维 1–10 量化评分与详细证据计数：
 *   1. Soundness（理论与推导严谨度）
 *   2. Empirical Grounding（实验与基线支撑度）
 *   3. Reproducibility（工程可复现度）
 *   4. Signal-to-Noise（信息熵与反 Slop 纯净度）
 *   5. Citation & Attribution（文献溯源与外链真实度）
 * - NeurIPS 1–10 标准总评与裁决等级 + Confidence (1–5)
 * - Top Strengths / Top Weaknesses / 按提分收益排序的 Prioritized Rebuttal Checklist
 * - 一键导出《NeurIPS/ICLR 风格同行评审体检报告 (.md)》与 Reviewer #2 小魄罗追问 Prompt
 */

import { SlopLintReport, lintTechDraft } from './slopLinter';

export type RefereeDimensionId =
  | 'soundness'
  | 'empirical'
  | 'reproducibility'
  | 'signal'
  | 'citation';

export type RefereeDecision =
  | 'Oral Top 2%'
  | 'Spotlight'
  | 'Weak Accept'
  | 'Borderline'
  | 'Reject — Needs Empirical Revision';

export type RefereeDimensionStatus = 'strong' | 'acceptable' | 'weak';
export type RebuttalPriority = 'P0' | 'P1' | 'P2';

export interface RefereeDimensionScore {
  id: RefereeDimensionId;
  key:
    | 'Soundness'
    | 'Empirical Grounding'
    | 'Reproducibility'
    | 'Signal-to-Noise'
    | 'Citation & Attribution';
  shortLabel: string;
  labelZh: string;
  score: number; // 1..10
  status: RefereeDimensionStatus;
  summary: string;
  evidence: Record<string, number>;
}

export interface RebuttalActionItem {
  id: string;
  dimensionId: RefereeDimensionId;
  dimensionName: string;
  priority: RebuttalPriority;
  estimatedGain: number; // +1..+3
  title: string;
  evidenceGap: string;
  action: string;
}

export interface RefereeEvidenceSummary {
  formulas: number;
  unclosedFormulas: number;
  theoremSignals: number;
  complexityTokens: number;
  tables: number;
  quantMetrics: number;
  baselineAblationSignals: number;
  codeBlocks: number;
  mermaidDiagrams: number;
  hyperparamSignals: number;
  unclosedCodeFence: boolean;
  slopHits: number;
  hollowAdjectives: number;
  fabricationCount: number;
  arxivRefs: number;
  githubRefs: number;
  doiRefs: number;
  verifiedHttpLinks: number;
  academicCitations: number;
  placeholderPenalties: number;
}

export interface RefereeScorecard {
  isEmpty: boolean;
  overallScore: number; // 1..10
  decision: RefereeDecision;
  confidence: number; // 1..5
  dimensions: RefereeDimensionScore[];
  evidence: RefereeEvidenceSummary;
  strengths: string[];
  weaknesses: string[];
  rebuttalChecklist: RebuttalActionItem[];
}

export interface RefereeReportExportInput {
  title: string;
  scorecard: RefereeScorecard;
  lintReport?: SlopLintReport;
  generatedAt?: Date;
}

export interface Reviewer2PoroPromptInput {
  title: string;
  draft: string;
  scorecard: RefereeScorecard;
}

const THEOREM_SIGNAL_RE =
  /(?:定理|引理|命题|推论|证明|目标函数|损失函数|收敛性?|上界|下界|前提假设|隐含假设|失效边界|理论分析|复杂度|不等式|最优性|theorem|lemma|proposition|corollary|proof|convergence|upper\s+bound|lower\s+bound|objective\s+function|loss\s+function|assumption|complexity|bound)/gi;

const COMPLEXITY_TOKEN_RE =
  /(?:\\mathcal\{O\}\([^)\n]{1,32}\)|(?:^|[^\w])(?:O|Ω|Θ|\\Omega|\\Theta)\([^)\n]{1,32}\))/g;

const EXTRA_EMPIRICAL_METRIC_RE =
  /(?:\b(?:PPL|perplexity|BLEU|ROUGE(?:-[12L])?|MMLU|GSM8K|HumanEval|RULER(?:-\d+K)?|Top-[15]|F1|Acc(?:uracy)?|FID|mAP|NDCG|AUC)\b\s*(?:[:=≈为达至]?\s*\d+(?:\.\d+)?)?|\b\d+(?:\.\d+)?\s*(?:%|×|FLOPs\/Byte|(?:PPL|BLEU|ROUGE|tok\/s|tokens\/s|it\/s|samples\/s|fps|ms|us|ns|GB|MB|KB|TB|x)\b))/gi;

const BASELINE_ABLATION_RE =
  /(?:消融|基线|对照组?|实测|基准测试|基准|对比实验|显著优于|相比|失效边界|长尾|ablation|baseline|benchmark|comparison|sota|outperform|table\s*\d+|表\s*\d+)/gi;

const HYPERPARAM_SIGNAL_RE =
  /(?:\b(?:lr|learning[_ ]?rate|batch[_ ]?size|epoch|epochs|seed|warmup|weight[_ ]?decay|dropout|bf16|fp16|fp8|int8|int4|top[_-]?k|top[_-]?p|temperature|hidden[_ ]?size|num[_ ]?heads|kv[_ ]?head|block[_ ]?size|llama[\w.-]*|qwen[\w.-]*|deepseek[\w.-]*|h100|a100|h200|b200|cuda|triton|pytorch|vllm|sglang)\b|(?:超参|学习率|批大小|块大小|随机种子|权重衰减|训练轮数|显存配置|推理框架|片上\s*SRAM)|[Bdkαβγλτ]\s*=\s*\d+(?:\.\d+)?)/gi;

const HOLLOW_ADJECTIVE_RE =
  /(?:颠覆性|划时代|革命性|史无前例|前所未有|无与伦比|遥遥领先|重塑格局|无限可能|跨越式突破|坚不可摧|爆发式增长|深层次|全方位|多维度|惊艳|震撼|revolutionary|groundbreaking|game-?changing|unprecedented|paradigm-?shifting|silver\s+bullet)/gi;

const PLACEHOLDER_URL_RE =
  /(?:https?:\/\/(?:www\.)?(?:example\.(?:com|org|net)|localhost|127\.0\.0\.1|placeholder\.\w+|your-?(?:domain|repo|site)\.\w+|xxx\.com)(?:[^\s)>\]]*)?|curriculum:\/\/[^\s)>\]]*)/gi;

const PLACEHOLDER_MARKER_RE =
  /(?:\b(?:TODO|TBD|FIXME)\b|\[(?:citation\s+needed|待补|待补充|TODO|TBD)\]|来源待补|链接待补|待补充引用|此处待填)/gi;

const ARXIV_URL_OR_ID_RE =
  /(?:https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf|html)\/\d{4}\.\d{4,5}(?:v\d+)?|\barXiv:\s*\d{4}\.\d{4,5}(?:v\d+)?)/gi;

const GITHUB_REPO_RE =
  /https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/gi;

const DOI_RE =
  /(?:https?:\/\/(?:dx\.)?doi\.org\/10\.\d{4,9}\/[^\s)>\]]+|\bdoi:\s*10\.\d{4,9}\/[^\s)>\]]+)/gi;

const HTTP_URL_RE = /https?:\/\/[^\s)>\]]+/gi;

const ACADEMIC_CITE_RE = /(?:\[\d{1,3}\]|\([A-Z][A-Za-z-]+(?:\s+et\s+al\.)?,?\s*(?:19|20)\d{2}[a-z]?\))/g;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function stripFencedCode(raw: string): string {
  return raw.replace(/```[\s\S]*?```/g, ' ');
}

function countRegexMatches(text: string, re: RegExp): number {
  const cloned = new RegExp(re.source, re.flags);
  const matches = text.match(cloned);
  return matches ? matches.length : 0;
}

function collectUniqueLower(text: string, re: RegExp): Set<string> {
  const out = new Set<string>();
  const cloned = new RegExp(re.source, re.flags);
  let m: RegExpExecArray | null;
  while ((m = cloned.exec(text)) !== null) {
    const clean = m[0].replace(/[.,;:!?'"`]+$/, '').toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

function countNonEmptyCodeBlocks(raw: string): number {
  const re = /```([A-Za-z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const lang = (m[1] || '').trim().toLowerCase();
    const body = (m[2] || '').trim();
    if (lang === 'mermaid') continue;
    const nonEmptyLines = body.split('\n').filter((l) => l.trim().length > 0);
    if (nonEmptyLines.length >= 2 || body.length >= 24) {
      count += 1;
    }
  }
  return count;
}

function isPlaceholderUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('example.com') ||
    lower.includes('example.org') ||
    lower.includes('example.net') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('placeholder.') ||
    lower.includes('your-repo') ||
    lower.includes('your-domain') ||
    lower.includes('xxx.com')
  );
}

function toDimensionStatus(score: number): RefereeDimensionStatus {
  if (score >= 7) return 'strong';
  if (score >= 5) return 'acceptable';
  return 'weak';
}

function mapDecision(overallScore: number): RefereeDecision {
  if (overallScore >= 9) return 'Oral Top 2%';
  if (overallScore === 8) return 'Spotlight';
  if (overallScore >= 6) return 'Weak Accept';
  if (overallScore === 5) return 'Borderline';
  return 'Reject — Needs Empirical Revision';
}

function priorityRank(p: RebuttalPriority): number {
  return p === 'P0' ? 0 : p === 'P1' ? 1 : 2;
}

/**
 * 纯前端 0ms 计算 NeurIPS / ICLR 五维审稿评分卡与 Rebuttal 改稿行动单
 */
export function evaluateRefereeScorecard(
  markdown: string,
  options?: { lintReport?: SlopLintReport; hasAiOutput?: boolean },
): RefereeScorecard {
  const raw = (markdown || '').replace(/\r\n/g, '\n');
  const trimmed = raw.trim();
  const lintReport = options?.lintReport ?? lintTechDraft(raw);

  if (!trimmed || lintReport.isEmpty) {
    const emptyDims: RefereeDimensionScore[] = [
      {
        id: 'soundness',
        key: 'Soundness',
        shortLabel: 'Soundness',
        labelZh: '理论与推导严谨度',
        score: 1,
        status: 'weak',
        summary: '待输入稿件正文后自动审计公式与理论推导闭合度',
        evidence: { formulas: 0, complexityTokens: 0, theoremSignals: 0, unclosedFormulas: 0 },
      },
      {
        id: 'empirical',
        key: 'Empirical Grounding',
        shortLabel: 'Empirical',
        labelZh: '实验与基线支撑度',
        score: 1,
        status: 'weak',
        summary: '待输入稿件正文后自动审计对比表、量化指标与消融实验',
        evidence: { tables: 0, quantMetrics: 0, baselineAblationSignals: 0 },
      },
      {
        id: 'reproducibility',
        key: 'Reproducibility',
        shortLabel: 'Repro',
        labelZh: '工程可复现度',
        score: 1,
        status: 'weak',
        summary: '待输入稿件正文后自动审计代码块、架构图与超参配置',
        evidence: { codeBlocks: 0, mermaidDiagrams: 0, hyperparamSignals: 0 },
      },
      {
        id: 'signal',
        key: 'Signal-to-Noise',
        shortLabel: 'Signal',
        labelZh: '信息熵与反 Slop 纯净度',
        score: 1,
        status: 'weak',
        summary: '待输入稿件正文后自动审计套话惩罚率与空洞修饰词',
        evidence: { slopHits: 0, hollowAdjectives: 0, fabricationCount: 0 },
      },
      {
        id: 'citation',
        key: 'Citation & Attribution',
        shortLabel: 'Citation',
        labelZh: '文献溯源与外链真实度',
        score: 1,
        status: 'weak',
        summary: '待输入稿件正文后自动核验 arXiv / GitHub / DOI 外链与占位符',
        evidence: { arxivRefs: 0, githubRefs: 0, doiRefs: 0, verifiedHttpLinks: 0, placeholderPenalties: 0 },
      },
    ];

    return {
      isEmpty: true,
      overallScore: 1,
      decision: 'Reject — Needs Empirical Revision',
      confidence: 1,
      dimensions: emptyDims,
      evidence: {
        formulas: 0,
        unclosedFormulas: 0,
        theoremSignals: 0,
        complexityTokens: 0,
        tables: 0,
        quantMetrics: 0,
        baselineAblationSignals: 0,
        codeBlocks: 0,
        mermaidDiagrams: 0,
        hyperparamSignals: 0,
        unclosedCodeFence: false,
        slopHits: 0,
        hollowAdjectives: 0,
        fabricationCount: 0,
        arxivRefs: 0,
        githubRefs: 0,
        doiRefs: 0,
        verifiedHttpLinks: 0,
        academicCitations: 0,
        placeholderPenalties: 0,
      },
      strengths: ['请粘贴论文初稿、技术博客或载入站内文章样本以生成顶会审稿人五维评估。'],
      weaknesses: ['当前输入正文为空，无法执行理论、实验、复现与引用核验。'],
      rebuttalChecklist: [],
    };
  }

  const rawNoCode = stripFencedCode(raw);

  // --- 1. Soundness evidence ---
  const formulas = lintReport.stats.formulaCount;
  const doubleDollarCount = (rawNoCode.match(/\$\$/g) || []).length;
  const beginEnvCount = (rawNoCode.match(/\\begin\{[a-zA-Z*]+\}/g) || []).length;
  const endEnvCount = (rawNoCode.match(/\\end\{[a-zA-Z*]+\}/g) || []).length;
  const unclosedFormulas = (doubleDollarCount % 2 !== 0 ? 1 : 0) + Math.abs(beginEnvCount - endEnvCount);
  const complexityTokens = countRegexMatches(rawNoCode, COMPLEXITY_TOKEN_RE);
  const theoremSignals = countRegexMatches(rawNoCode, THEOREM_SIGNAL_RE);

  let soundnessRaw = 1;
  soundnessRaw += formulas >= 4 ? 4 : formulas >= 2 ? 3 : formulas === 1 ? 2 : 0;
  soundnessRaw += complexityTokens >= 2 ? 2 : complexityTokens === 1 ? 1 : 0;
  soundnessRaw += theoremSignals >= 4 ? 3 : theoremSignals >= 2 ? 2 : theoremSignals === 1 ? 1 : 0;
  if (unclosedFormulas > 0) soundnessRaw -= Math.min(3, unclosedFormulas * 2);
  if (lintReport.stats.fabricationCount > 0) {
    soundnessRaw -= Math.min(4, lintReport.stats.fabricationCount * 2);
  }
  const soundnessScore = clamp(soundnessRaw, 1, 10);

  // --- 2. Empirical Grounding evidence ---
  const tables = lintReport.stats.tableCount;
  const extraMetrics = countRegexMatches(rawNoCode, EXTRA_EMPIRICAL_METRIC_RE);
  const quantMetrics = Math.max(lintReport.stats.metricTokenCount, extraMetrics);
  const baselineAblationSignals = countRegexMatches(rawNoCode, BASELINE_ABLATION_RE);

  let empiricalRaw = 1;
  empiricalRaw += tables >= 2 ? 3 : tables === 1 ? 2 : 0;
  empiricalRaw += quantMetrics >= 10 ? 3 : quantMetrics >= 5 ? 2 : quantMetrics >= 2 ? 1 : 0;
  empiricalRaw += baselineAblationSignals >= 4 ? 3 : baselineAblationSignals >= 2 ? 2 : baselineAblationSignals >= 1 ? 1 : 0;
  if (lintReport.stats.fabricationCount > 0) {
    empiricalRaw -= Math.min(5, lintReport.stats.fabricationCount * 2);
  }
  const empiricalScore = clamp(empiricalRaw, 1, 10);

  // --- 3. Reproducibility evidence ---
  const codeBlocks = Math.max(lintReport.stats.codeBlockCount, countNonEmptyCodeBlocks(raw));
  const mermaidDiagrams = lintReport.stats.mermaidCount;
  const hyperparamSignals = countRegexMatches(raw, HYPERPARAM_SIGNAL_RE);
  let fenceParity = false;
  for (const ln of raw.split('\n')) {
    if (ln.trim().startsWith('```')) fenceParity = !fenceParity;
  }

  let reproRaw = 1;
  reproRaw += codeBlocks >= 2 ? 4 : codeBlocks === 1 ? 3 : 0;
  reproRaw += mermaidDiagrams >= 2 ? 2 : mermaidDiagrams === 1 ? 2 : 0;
  reproRaw += hyperparamSignals >= 5 ? 3 : hyperparamSignals >= 3 ? 2 : hyperparamSignals >= 1 ? 1 : 0;
  if (fenceParity) reproRaw -= 2;
  const reproScore = clamp(reproRaw, 1, 10);

  // --- 4. Signal-to-Noise evidence ---
  const hollowAdjectives = countRegexMatches(rawNoCode, HOLLOW_ADJECTIVE_RE);
  const slopHits = lintReport.stats.slopHitTotal;
  const fabricationCount = lintReport.stats.fabricationCount;
  const dimById = (id: string): number =>
    lintReport.dimensions.find((d) => d.id === id)?.score ?? lintReport.score;

  let signal100 =
    dimById('buzzword_density') * 0.45 +
    dimById('signal_to_noise') * 0.35 +
    dimById('structure_rhythm') * 0.2;
  signal100 -= hollowAdjectives * 7;
  signal100 -= fabricationCount * 16;
  if (lintReport.stats.proseChars < 120) {
    signal100 = Math.min(signal100, 50);
  }
  const signalScore = clamp(Math.round(clamp(signal100, 0, 100) / 10), 1, 10);

  // --- 5. Citation & Attribution evidence ---
  const arxivSet = collectUniqueLower(raw, ARXIV_URL_OR_ID_RE);
  const githubSet = collectUniqueLower(raw, GITHUB_REPO_RE);
  const doiSet = collectUniqueLower(raw, DOI_RE);
  const allHttpSet = collectUniqueLower(rawNoCode, HTTP_URL_RE);
  const verifiedHttpSet = new Set<string>();
  let placeholderUrlHits = 0;

  for (const url of allHttpSet) {
    if (isPlaceholderUrl(url)) {
      placeholderUrlHits += 1;
    } else {
      verifiedHttpSet.add(url);
    }
  }

  const extraPlaceholderUrls = countRegexMatches(raw, PLACEHOLDER_URL_RE);
  const placeholderMarkers = countRegexMatches(rawNoCode, PLACEHOLDER_MARKER_RE);
  const placeholderPenalties = Math.max(placeholderUrlHits, extraPlaceholderUrls) + placeholderMarkers;
  const academicCitations = countRegexMatches(rawNoCode, ACADEMIC_CITE_RE);

  const primaryAcademicRefs = arxivSet.size + githubSet.size + doiSet.size;
  let citationRaw = 1;
  citationRaw +=
    primaryAcademicRefs >= 4
      ? 6
      : primaryAcademicRefs === 3
        ? 5
        : primaryAcademicRefs === 2
          ? 4
          : primaryAcademicRefs === 1
            ? 3
            : 0;
  citationRaw +=
    verifiedHttpSet.size >= 4
      ? 3
      : verifiedHttpSet.size >= 2
        ? 2
        : verifiedHttpSet.size >= 1
          ? 1
          : 0;
  if (academicCitations >= 2 && citationRaw < 10) {
    citationRaw += 1;
  }
  citationRaw -= placeholderPenalties * 2;
  const citationScore = clamp(citationRaw, 1, 10);

  // --- Assemble 5 Dimensions ---
  const dimensions: RefereeDimensionScore[] = [
    {
      id: 'soundness',
      key: 'Soundness',
      shortLabel: 'Soundness',
      labelZh: '理论与推导严谨度',
      score: soundnessScore,
      status: toDimensionStatus(soundnessScore),
      summary:
        unclosedFormulas > 0
          ? `检测到 ${unclosedFormulas} 处未闭合 LaTeX 公式/环境，影响推导可读性`
          : formulas > 0 || complexityTokens > 0
            ? `含 ${formulas} 处数学公式、${complexityTokens} 处复杂度推导与 ${theoremSignals} 处形式化理论信号`
            : '缺少形式化目标函数、LaTeX 推导或渐近复杂度界定',
      evidence: {
        formulas,
        complexityTokens,
        theoremSignals,
        unclosedFormulas,
      },
    },
    {
      id: 'empirical',
      key: 'Empirical Grounding',
      shortLabel: 'Empirical',
      labelZh: '实验与基线支撑度',
      score: empiricalScore,
      status: toDimensionStatus(empiricalScore),
      summary:
        fabricationCount > 0
          ? `存在 ${fabricationCount} 处虚构/非实测警示，实验可信度大幅扣分`
          : tables > 0
            ? `含 ${tables} 张对比表、${quantMetrics} 项量化指标与 ${baselineAblationSignals} 处基线/消融信号`
            : `仅检出 ${quantMetrics} 项零散指标，缺少结构化 Markdown 基线对比表`,
      evidence: {
        tables,
        quantMetrics,
        baselineAblationSignals,
        fabricationCount,
      },
    },
    {
      id: 'reproducibility',
      key: 'Reproducibility',
      shortLabel: 'Repro',
      labelZh: '工程可复现度',
      score: reproScore,
      status: toDimensionStatus(reproScore),
      summary:
        fenceParity
          ? '存在未闭合代码围栏，且需补齐完整可运行实现与超参表'
          : codeBlocks > 0 || mermaidDiagrams > 0
            ? `含 ${codeBlocks} 个非空代码块、${mermaidDiagrams} 张 Mermaid 架构图与 ${hyperparamSignals} 处超参/硬件配置`
            : '缺少可复现代码实现、Mermaid 系统架构图与关键超参配置',
      evidence: {
        codeBlocks,
        mermaidDiagrams,
        hyperparamSignals,
      },
    },
    {
      id: 'signal',
      key: 'Signal-to-Noise',
      shortLabel: 'Signal',
      labelZh: '信息熵与反 Slop 纯净度',
      score: signalScore,
      status: toDimensionStatus(signalScore),
      summary:
        slopHits === 0 && hollowAdjectives === 0 && fabricationCount === 0
          ? `零套话、零空洞修饰词（Anti-Slop ${lintReport.score}/100），信息熵克制清晰`
          : `命中 ${slopHits} 处 AI 套话（${lintReport.stats.slopPer1kChars}/千字）、${hollowAdjectives} 处空洞形容词`,
      evidence: {
        slopHits,
        hollowAdjectives,
        fabricationCount,
      },
    },
    {
      id: 'citation',
      key: 'Citation & Attribution',
      shortLabel: 'Citation',
      labelZh: '文献溯源与外链真实度',
      score: citationScore,
      status: toDimensionStatus(citationScore),
      summary:
        placeholderPenalties > 0
          ? `检出 ${placeholderPenalties} 处占位链接/待补标记（如 example.com/TODO），触发真实性惩罚`
          : primaryAcademicRefs > 0 || verifiedHttpSet.size > 0
            ? `含 ${arxivSet.size} 条 arXiv、${githubSet.size} 条 GitHub、${doiSet.size} 条 DOI 及 ${verifiedHttpSet.size} 条可核验 HTTPS 外链`
            : '未检出可核验的 arXiv / GitHub / DOI 或一手参考外链',
      evidence: {
        arxivRefs: arxivSet.size,
        githubRefs: githubSet.size,
        doiRefs: doiSet.size,
        verifiedHttpLinks: verifiedHttpSet.size,
        placeholderPenalties,
      },
    },
  ];

  // --- Overall NeurIPS Score (1..10) ---
  const weighted =
    soundnessScore * 0.24 +
    empiricalScore * 0.24 +
    reproScore * 0.18 +
    signalScore * 0.18 +
    citationScore * 0.16;

  let overallScore = clamp(Math.round(weighted), 1, 10);
  if (fabricationCount >= 2 || placeholderPenalties >= 3) {
    overallScore = Math.min(overallScore, 4);
  }
  const decision = mapDecision(overallScore);

  // --- Confidence (1..5) ---
  const evidenceCategoriesPresent = [
    formulas > 0,
    tables > 0,
    codeBlocks > 0 || mermaidDiagrams > 0,
    verifiedHttpSet.size > 0 || primaryAcademicRefs > 0,
  ].filter(Boolean).length;

  let confidence = 2;
  if (lintReport.stats.proseChars < 120) {
    confidence = 1;
  } else if (lintReport.stats.proseChars < 300) {
    confidence = 2;
  } else if (lintReport.stats.proseChars < 700) {
    confidence = evidenceCategoriesPresent >= 3 ? 4 : 3;
  } else {
    confidence = evidenceCategoriesPresent >= 3 || options?.hasAiOutput ? 4 : 3;
    if ((lintReport.stats.proseChars >= 1800 && evidenceCategoriesPresent >= 4) || (options?.hasAiOutput && evidenceCategoriesPresent >= 3)) {
      confidence = 5;
    }
  }

  // --- Strengths & Weaknesses ---
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  if (soundnessScore >= 7) {
    strengths.push(
      `[Soundness ${soundnessScore}/10] 形式化推导扎实：包含 ${formulas} 处 LaTeX 公式与 ${complexityTokens} 处复杂度界定，假设边界清晰。`,
    );
  } else {
    weaknesses.push(
      `[Soundness ${soundnessScore}/10] ${
        unclosedFormulas > 0
          ? `存在 ${unclosedFormulas} 处未闭合公式标记，破坏数学推导严谨性。`
          : `数学形式化密度偏低（公式 ${formulas}、复杂度 ${complexityTokens}），缺少明确目标函数或复杂度证明。`
      }`,
    );
  }

  if (empiricalScore >= 7) {
    strengths.push(
      `[Empirical ${empiricalScore}/10] 实验与基线支撑充分：含 ${tables} 张对照表、${quantMetrics} 项定量指标与 ${baselineAblationSignals} 处消融/基线论述。`,
    );
  } else {
    weaknesses.push(
      `[Empirical ${empiricalScore}/10] ${
        fabricationCount > 0
          ? `命中 ${fabricationCount} 处虚构/非实测标注，顶会审稿将直接质疑数据真实性。`
          : `实验证据不足（表格 ${tables}、量化指标 ${quantMetrics}、基线信号 ${baselineAblationSignals}），缺乏与强基线的定量对照或消融。`
      }`,
    );
  }

  if (reproScore >= 7) {
    strengths.push(
      `[Reproducibility ${reproScore}/10] 工程复现路径明确：提供 ${codeBlocks} 个核心代码块、${mermaidDiagrams} 张架构图及 ${hyperparamSignals} 处超参配置。`,
    );
  } else {
    weaknesses.push(
      `[Reproducibility ${reproScore}/10] 可复现信息缺失（代码块 ${codeBlocks}、Mermaid 图 ${mermaidDiagrams}、超参 ${hyperparamSignals}），审稿人难以独立复现实验。`,
    );
  }

  if (signalScore >= 7) {
    strengths.push(
      `[Signal-to-Noise ${signalScore}/10] 行文克制、信息熵高：套话 ${slopHits} 处、空洞形容词 ${hollowAdjectives} 处，无明显注水。`,
    );
  } else {
    weaknesses.push(
      `[Signal-to-Noise ${signalScore}/10] AI 腔与低熵修饰偏多（套话 ${slopHits} 处、空洞词 ${hollowAdjectives} 处），冲淡核心技术贡献。`,
    );
  }

  if (citationScore >= 7) {
    strengths.push(
      `[Citation ${citationScore}/10] 文献溯源可核验：提供 ${primaryAcademicRefs} 项 arXiv/GitHub/DOI 权威引用与 ${verifiedHttpSet.size} 条真实 HTTPS 外链。`,
    );
  } else {
    weaknesses.push(
      `[Citation ${citationScore}/10] ${
        placeholderPenalties > 0
          ? `检测到 ${placeholderPenalties} 处占位链接或 TODO/来源待补标记，违反学术引用规范。`
          : `缺少一手可验证文献外链（arXiv ${arxivSet.size} / GitHub ${githubSet.size} / DOI ${doiSet.size}），论断难以溯源。`
      }`,
    );
  }

  if (strengths.length === 0) {
    const best = [...dimensions].sort((a, b) => b.score - a.score)[0];
    strengths.push(
      `当前尚无达到 7/10 的优势维度；相对较好项为 ${best.key} (${best.score}/10)，建议优先按下方 Rebuttal 清单补齐短板。`,
    );
  }
  if (weaknesses.length === 0) {
    weaknesses.push('五维均已达到顶会录用线（≥7/10），可重点补充极端长尾失效案例与边界消融冲击 Oral。');
  }

  // --- Prioritized Rebuttal Checklist ---
  const rebuttalChecklist: RebuttalActionItem[] = [];

  if (fabricationCount > 0 || empiricalScore <= 7) {
    const gain = fabricationCount > 0 ? 3 : empiricalScore <= 4 ? 2 : 1;
    rebuttalChecklist.push({
      id: 'rebuttal-empirical',
      dimensionId: 'empirical',
      dimensionName: 'Empirical Grounding',
      priority: fabricationCount > 0 || empiricalScore <= 4 ? 'P0' : empiricalScore <= 6 ? 'P1' : 'P2',
      estimatedGain: gain,
      title:
        fabricationCount > 0
          ? '清除全部虚构/自拟算术，替换为真实基线对照表'
          : tables === 0
            ? '补充 Markdown 定量对比表与关键消融实验'
            : '补强消融实验与方差/失效边界定量数据',
      evidenceGap: `表格 ${tables} · 指标 ${quantMetrics} · 基线/消融 ${baselineAblationSignals} · 虚构警报 ${fabricationCount}`,
      action:
        '至少增加 1 张含 3+ 方法对照的 Markdown 表格（注明数据集、指标单位 %/×/ms/GB/PPL）与关键模块移除消融结果；原文未测项直接声明「未报告」。',
    });
  }

  if (placeholderPenalties > 0 || citationScore <= 7) {
    const gain = placeholderPenalties > 0 ? 2 : citationScore <= 4 ? 2 : 1;
    rebuttalChecklist.push({
      id: 'rebuttal-citation',
      dimensionId: 'citation',
      dimensionName: 'Citation & Attribution',
      priority: placeholderPenalties > 0 || citationScore <= 4 ? 'P0' : citationScore <= 6 ? 'P1' : 'P2',
      estimatedGain: gain,
      title:
        placeholderPenalties > 0
          ? '清零 example.com / TODO / 来源待补占位引用'
          : '补齐可核验的 arXiv / GitHub / DOI 一手参考文献',
      evidenceGap: `arXiv ${arxivSet.size} · GitHub ${githubSet.size} · DOI ${doiSet.size} · 占位扣分 ${placeholderPenalties}`,
      action:
        '文末新增「参考资料」章节，附 2–4 条真实可访问的 arXiv 论文链接、官方 GitHub 仓库或 DOI 标识符，并彻底删除一切假链接与 TODO 占位符。',
    });
  }

  if (unclosedFormulas > 0 || soundnessScore <= 7) {
    const gain = unclosedFormulas > 0 || soundnessScore <= 4 ? 2 : 1;
    rebuttalChecklist.push({
      id: 'rebuttal-soundness',
      dimensionId: 'soundness',
      dimensionName: 'Soundness',
      priority: unclosedFormulas > 0 || soundnessScore <= 4 ? 'P0' : soundnessScore <= 6 ? 'P1' : 'P2',
      estimatedGain: gain,
      title:
        unclosedFormulas > 0
          ? '修复未闭合 LaTeX 公式并校验推导完整性'
          : '补全形式化目标函数、渐近复杂度与隐含假设边界',
      evidenceGap: `公式 ${formulas} · 复杂度 ${complexityTokens} · 理论信号 ${theoremSignals} · 未闭合 ${unclosedFormulas}`,
      action:
        '使用标准 `$$...$$` 写出核心目标函数或评分方程，补充时间/显存复杂度 $O(\\cdot)$ 对比，并显式列出方法成立的前提假设与失效条件。',
    });
  }

  if (fenceParity || reproScore <= 7) {
    const gain = reproScore <= 4 ? 2 : 1;
    rebuttalChecklist.push({
      id: 'rebuttal-reproducibility',
      dimensionId: 'reproducibility',
      dimensionName: 'Reproducibility',
      priority: fenceParity || reproScore <= 4 ? 'P0' : reproScore <= 6 ? 'P1' : 'P2',
      estimatedGain: gain,
      title:
        codeBlocks === 0
          ? '增加最小可复现核心伪代码 + Mermaid 架构流程图'
          : mermaidDiagrams === 0
            ? '补充 Mermaid 系统架构/数据流图与完整超参表'
            : '补全硬件环境、随机种子与关键超参数配置',
      evidenceGap: `代码块 ${codeBlocks} · Mermaid ${mermaidDiagrams} · 超参配置 ${hyperparamSignals}`,
      action:
        '提供 15–40 行零重依赖核心算法实现代码块、1 张 `mermaid` 数据流/模块交互图，并注明模型精度（BF16/FP8）、Batch/Block 大小与硬件型号。',
    });
  }

  if (signalScore <= 7 || slopHits > 0 || hollowAdjectives > 0) {
    const gain = signalScore <= 4 ? 2 : 1;
    rebuttalChecklist.push({
      id: 'rebuttal-signal',
      dimensionId: 'signal',
      dimensionName: 'Signal-to-Noise',
      priority: signalScore <= 4 ? 'P0' : signalScore <= 6 ? 'P1' : 'P2',
      estimatedGain: gain,
      title: '清零 AI 八股套话与空洞形容词，提升单位字数信息密度',
      evidenceGap: `套话 ${slopHits}（${lintReport.stats.slopPer1kChars}/1k） · 空洞形容词 ${hollowAdjectives}`,
      action:
        '删除「赋能/闭环/护城河/颠覆性/划时代」等低熵修饰，将宏观排比改写为「改动变量 → 实测指标变化 → 工程代价」的因果短句。',
    });
  }

  rebuttalChecklist.sort(
    (a, b) =>
      b.estimatedGain - a.estimatedGain ||
      priorityRank(a.priority) - priorityRank(b.priority),
  );

  return {
    isEmpty: false,
    overallScore,
    decision,
    confidence,
    dimensions,
    evidence: {
      formulas,
      unclosedFormulas,
      theoremSignals,
      complexityTokens,
      tables,
      quantMetrics,
      baselineAblationSignals,
      codeBlocks,
      mermaidDiagrams,
      hyperparamSignals,
      unclosedCodeFence: fenceParity,
      slopHits,
      hollowAdjectives,
      fabricationCount,
      arxivRefs: arxivSet.size,
      githubRefs: githubSet.size,
      doiRefs: doiSet.size,
      verifiedHttpLinks: verifiedHttpSet.size,
      academicCitations,
      placeholderPenalties,
    },
    strengths,
    weaknesses,
    rebuttalChecklist,
  };
}

/**
 * 一键导出《NeurIPS / ICLR 风格同行评审体检报告 (.md)》
 */
export function buildRefereeReportMarkdown(input: RefereeReportExportInput): string {
  const { title, scorecard, lintReport, generatedAt } = input;
  const cleanTitle = (title || '').trim() || 'Untitled Technical Manuscript';
  const isoDate = (generatedAt || new Date()).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

  const lines: string[] = [
    `# NeurIPS / ICLR Peer Review Scorecard: ${cleanTitle}`,
    '',
    `- **Generated At**: ${isoDate}`,
    `- **Overall Rating**: **${scorecard.overallScore} / 10** — **${scorecard.decision}**`,
    `- **Reviewer Confidence**: **${scorecard.confidence} / 5**`,
  ];

  if (lintReport && !lintReport.isEmpty) {
    lines.push(`- **Anti-Slop Telemetry**: ${lintReport.score}/100 (Grade ${lintReport.grade}) · ${lintReport.stats.totalChars.toLocaleString()} chars`);
  }

  lines.push(
    '',
    '## 1. Five-Dimension Quantitative Audit (0ms)',
    '',
    '| Dimension | Score (1–10) | Status | Quantitative Evidence & Assessment |',
    '| --- | --- | --- | --- |',
  );

  for (const dim of scorecard.dimensions) {
    const statusLabel =
      dim.status === 'strong' ? 'STRONG' : dim.status === 'acceptable' ? 'BORDERLINE' : 'WEAK';
    lines.push(
      `| **${dim.key}** (${dim.labelZh}) | **${dim.score} / 10** | ${statusLabel} | ${dim.summary.replace(/\|/g, '\\|')} |`,
    );
  }

  const ev = scorecard.evidence;
  lines.push(
    '',
    `**Evidence Snapshot**: Formulas \`${ev.formulas}\` · Complexity \`${ev.complexityTokens}\` · Tables \`${ev.tables}\` · Quant Metrics \`${ev.quantMetrics}\` · Code \`${ev.codeBlocks}\` · Mermaid \`${ev.mermaidDiagrams}\` · arXiv \`${ev.arxivRefs}\` · GitHub \`${ev.githubRefs}\` · DOI \`${ev.doiRefs}\` · Placeholders \`${ev.placeholderPenalties}\``,
    '',
    '## 2. Top Strengths',
    '',
  );

  for (const s of scorecard.strengths) {
    lines.push(`- ${s}`);
  }

  lines.push('', '## 3. Top Weaknesses & Risk Flags', '');
  for (const w of scorecard.weaknesses) {
    lines.push(`- ${w}`);
  }

  lines.push('', '## 4. Prioritized Rebuttal Action Checklist', '');
  if (scorecard.rebuttalChecklist.length === 0) {
    lines.push('- [ ] 各项指标均已达标，可直接进入 Camera-Ready 排版与最终校对。');
  } else {
    for (const item of scorecard.rebuttalChecklist) {
      lines.push(
        `- [ ] **[${item.priority} · +${item.estimatedGain} pts · ${item.dimensionName}] ${item.title}**`,
      );
      lines.push(`  - *Evidence Gap*: ${item.evidenceGap}`);
      lines.push(`  - *Action*: ${item.action}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * 一键构建唤醒小魄罗（poro-ask）模拟 NeurIPS / ICLR 严苛 Reviewer #2 追问辩论的结构化 Prompt
 */
export function buildReviewer2PoroPrompt(input: Reviewer2PoroPromptInput): string {
  const { title, draft, scorecard } = input;
  const cleanTitle = (title || '').trim() || '当前技术稿件';
  const sortedWeak = [...scorecard.dimensions].sort((a, b) => a.score - b.score).slice(0, 3);
  const weakSummary = sortedWeak
    .map((d) => `${d.key}(${d.labelZh}) ${d.score}/10：${d.summary}`)
    .join('；');
  const topRebuttals = scorecard.rebuttalChecklist
    .slice(0, 3)
    .map((r, idx) => `${idx + 1}. [${r.priority} · ${r.dimensionName}] ${r.title}`)
    .join('\n');
  const excerpt = (draft || '').replace(/\s+/g, ' ').trim().slice(0, 600);

  return [
    `请你扮演一位极其严苛的 NeurIPS / ICLR 顶会 Reviewer #2，针对稿件《${cleanTitle}》发起模拟 Rebuttal 灵魂追问与辩论。`,
    `【当前 0ms 五维审稿卡】总评 ${scorecard.overallScore}/10（${scorecard.decision}），Confidence ${scorecard.confidence}/5。`,
    `【最薄弱维度】${weakSummary}`,
    topRebuttals ? `【优先改稿靶点】\n${topRebuttals}` : '',
    excerpt ? `【稿件核心节选】\n${excerpt}` : '',
    '请直接提出 3 个最致命、可证伪的审稿追问（分别直击理论假设/消融实验/复现与溯源漏洞），并为每个问题给出一套高分 Rebuttal 应答话术模板。',
  ]
    .filter(Boolean)
    .join('\n\n');
}
