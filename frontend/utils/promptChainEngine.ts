/**
 * Prompt 工作台 4.0 核心引擎（零外部依赖、0ms 同步计算）
 *
 * 包含三大模块：
 * 1. 0ms 五维提示词工程结构诊断仪（Role / Variables / Schema / Guardrails / Step-by-Step）
 * 2. 多步链式 Agentic Pipeline 编排、{{prev_output}} / {{stepN_output}} 解析与 JSON / Python 导出
 * 3. 批量变量测试集矩阵（Batch Eval）用例生成、Payload 构建与输出稳定性统计
 */
import {
  PromptTemplateVariable,
  extractPromptVariables,
  fillPromptTemplate,
  normalizePromptContent,
} from './promptTemplates';

/* ============================================================================
 * 1. 0ms 提示词工程结构诊断仪（5 维 0~100 评分）
 * ============================================================================ */

export type PromptQualityDimensionKey =
  | 'role'
  | 'variables'
  | 'format'
  | 'guardrails'
  | 'reasoning';

export type PromptQualityGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface PromptQualityDimension {
  key: PromptQualityDimensionKey;
  label: string;
  shortLabel: string;
  /** 单维得分（0 ~ 20） */
  score: number;
  maxScore: 20;
  status: 'strong' | 'ok' | 'weak';
  matchedSignals: string[];
  tip: string;
}

export interface PromptQualityReport {
  /** 总分（0 ~ 100） */
  totalScore: number;
  grade: PromptQualityGrade;
  gradeLabel: string;
  dimensions: PromptQualityDimension[];
  /** 按薄弱程度排序的精炼改进建议（最多 3 条） */
  topSuggestions: string[];
  variableCount: number;
  charCount: number;
}

interface SignalRule {
  label: string;
  pattern: RegExp;
  points: number;
}

const ROLE_RULES: SignalRule[] = [
  {
    label: '显式角色定位',
    pattern:
      /(?:你是|作为一名?|扮演|担任|身份(?:定位)?|角色(?:设定|定位)?|you\s+are|act\s+as|role\s*[:：]|persona)/i,
    points: 9,
  },
  {
    label: '专业领域/资历限定',
    pattern:
      /(?:资深|高级|首席|专家|架构师|工程师|分析师|教授|顾问|编辑|审稿人|产品经理|设计师|senior|principal|staff|expert|architect|specialist|engineer)/i,
    points: 6,
  },
  {
    label: '任务边界/目标声明',
    pattern:
      /(?:你的(?:核心)?(?:任务|目标|职责)|目标(?:是|为)|专注于|负责|适用场景|your\s+(?:task|goal|job|objective)|mission|scope)/i,
    points: 5,
  },
];

const FORMAT_RULES: SignalRule[] = [
  {
    label: '显式输出格式指令',
    pattern:
      /(?:输出格式|返回格式|格式要求|输出结构|按以下格式|output\s+format|response\s+format|format\s*[:：]|##\s*输出)/i,
    points: 8,
  },
  {
    label: '结构化载体约定',
    pattern:
      /(?:\bjson\b|\byaml\b|\bxml\b|\bmarkdown\b|\bcsv\b|\bschema\b|表格|table|代码块|清单|列表|分点|标题层级|字段|字段说明)/i,
    points: 7,
  },
  {
    label: '篇幅/语气/语言约束',
    pattern:
      /(?:字以内|字左右|不超过\s*\d+|至少\s*\d+|精简|简洁|专业语气|中文输出|英文输出|concise|brief|under\s+\d+\s+words|tone|language\s*[:：])/i,
    points: 5,
  },
];

const GUARDRAIL_RULES: SignalRule[] = [
  {
    label: '负向约束/禁止事项',
    pattern:
      /(?:严禁|禁止|不要|不得|切勿|避免|不允许|绝不|杜绝|do\s+not|don't|must\s+not|never|avoid|forbid|prohibit)/i,
    points: 8,
  },
  {
    label: '防幻觉/事实依据守卫',
    pattern:
      /(?:编造|臆造|杜撰|幻觉|如不确定|不确定时|未知|缺乏信息|基于(?:给定|提供|上下文|原文)|仅依据|诚实说明|hallucinat|fabricat|if\s+(?:unsure|uncertain|unknown)|do\s+not\s+guess|grounded|only\s+based\s+on)/i,
    points: 8,
  },
  {
    label: '边界/约束章节',
    pattern:
      /(?:约束|限制|注意事项|边界条件|规则|原则|guardrail|constraint|boundary|edge\s+case|rules?\s*[:：])/i,
    points: 4,
  },
];

const REASONING_RULES: SignalRule[] = [
  {
    label: '分步推理/思维链引导',
    pattern:
      /(?:逐步|分步|一步步|按步骤|思维链|先[\u4e00-\u9fffA-Za-z0-9]{1,12}再|step[\s-]by[\s-]step|chain[\s-]of[\s-]thought|think\s+through|first\b[\s\S]{0,40}\bthen\b)/i,
    points: 8,
  },
  {
    label: '显式编号工作流',
    pattern:
      /(?:(?:第[一二三四五六1-6]步|步骤\s*[1-6]|step\s*[1-6])|(?:^|\n)\s*1[.)、]\s+.+(?:\n[\s\S]{0,200}?\n\s*2[.)、]\s+.+))/im,
    points: 7,
  },
  {
    label: '示例/评估/自检机制',
    pattern:
      /(?:示例|样例|例子|few[\s-]shot|example\s*[:：]|自检|复核|校验|反思|验证|verify|self[\s-]check|critique|拆解|权衡|对比分析)/i,
    points: 5,
  },
];

const evaluateRules = (
  text: string,
  rules: SignalRule[],
): { score: number; matched: string[] } => {
  let score = 0;
  const matched: string[] = [];
  for (const rule of rules) {
    if (rule.pattern.test(text)) {
      score += rule.points;
      matched.push(rule.label);
    }
  }
  return { score: Math.min(20, score), matched };
};

const evaluateVariablesDimension = (
  text: string,
  variables: PromptTemplateVariable[],
): { score: number; matched: string[]; tip: string } => {
  const matched: string[] = [];
  let score = 0;

  if (variables.length > 0) {
    matched.push(`识别 ${variables.length} 个变量槽位`);
    if (variables.length >= 2 && variables.length <= 8) {
      score += 14;
      matched.push('槽位粒度均衡');
    } else if (variables.length === 1) {
      score += 11;
    } else {
      // 过多变量会导致填槽成本高
      score += 10;
    }
  }

  // 检查是否具备输入分隔符或输入区说明（XML 标签 / 三引号 / 输入区块标题）
  if (/(?:<[a-z_][a-z0-9_-]*>[\s\S]*?<\/[a-z_][a-z0-9_-]*>|"""|---|##\s*(?:输入|背景|上下文)|输入内容|上下文|input\s*[:：]|context\s*[:：])/i.test(text)) {
    score += 6;
    matched.push('结构化输入边界');
  }

  const clamped = Math.min(20, score);
  const tip =
    variables.length === 0
      ? '建议用 {{变量名}} 或【变量名】抽离可变输入，提升模板复用度与批测能力'
      : clamped < 16
        ? '建议为输入区添加 XML 标签或 --- 分隔线，避免用户输入与系统指令混淆'
        : '输入槽位清晰，可直接配合批测矩阵验证不同输入稳定性';

  return { score: clamped, matched, tip };
};

const toDimensionStatus = (score: number): 'strong' | 'ok' | 'weak' => {
  if (score >= 15) return 'strong';
  if (score >= 8) return 'ok';
  return 'weak';
};

/**
 * 0ms 同步评估 Prompt 的 5 维工程结构质量（总分 0~100）。
 */
export const evaluatePromptQuality = (rawContent?: string | null): PromptQualityReport => {
  const text = normalizePromptContent(rawContent).trim();
  const charCount = text.length;

  if (!text) {
    const emptyDims: PromptQualityDimension[] = [
      {
        key: 'role',
        label: '角色与边界清晰度',
        shortLabel: '角色边界',
        score: 0,
        maxScore: 20,
        status: 'weak',
        matchedSignals: [],
        tip: '明确指定 AI 角色身份与专业领域（如“你是资深后端架构师”）',
      },
      {
        key: 'variables',
        label: '输入槽位结构化',
        shortLabel: '输入槽位',
        score: 0,
        maxScore: 20,
        status: 'weak',
        matchedSignals: [],
        tip: '使用 {{变量名}} 标注可变输入，便于复用与批量回归测试',
      },
      {
        key: 'format',
        label: '输出格式约束',
        shortLabel: '输出格式',
        score: 0,
        maxScore: 20,
        status: 'weak',
        matchedSignals: [],
        tip: '约束输出载体（如 JSON / Markdown 表格 / 分点清单）与篇幅上限',
      },
      {
        key: 'guardrails',
        label: '防幻觉与边界守卫',
        shortLabel: '边界守卫',
        score: 0,
        maxScore: 20,
        status: 'weak',
        matchedSignals: [],
        tip: '补充禁止事项与不确定性兜底（如“信息不足时明确说明，严禁编造”）',
      },
      {
        key: 'reasoning',
        label: '推理步骤引导',
        shortLabel: '步骤引导',
        score: 0,
        maxScore: 20,
        status: 'weak',
        matchedSignals: [],
        tip: '加入 1-2-3 执行步骤或示例，引导模型先拆解分析再给结论',
      },
    ];
    return {
      totalScore: 0,
      grade: 'D',
      gradeLabel: '内容为空',
      dimensions: emptyDims,
      topSuggestions: emptyDims.slice(0, 3).map((d) => d.tip),
      variableCount: 0,
      charCount: 0,
    };
  }

  const variables = extractPromptVariables(text);

  const roleEval = evaluateRules(text, ROLE_RULES);
  const varEval = evaluateVariablesDimension(text, variables);
  const formatEval = evaluateRules(text, FORMAT_RULES);
  const guardrailEval = evaluateRules(text, GUARDRAIL_RULES);
  const reasoningEval = evaluateRules(text, REASONING_RULES);

  const dimensions: PromptQualityDimension[] = [
    {
      key: 'role',
      label: '角色与边界清晰度',
      shortLabel: '角色边界',
      score: roleEval.score,
      maxScore: 20,
      status: toDimensionStatus(roleEval.score),
      matchedSignals: roleEval.matched,
      tip:
        roleEval.score >= 15
          ? '角色身份与职责边界清晰，可稳定锚定专业视角'
          : roleEval.score >= 8
            ? '已设定基本角色，可补充具体任务边界与目标受众'
            : '缺少明确角色定位，建议开头声明“你是资深 XXX，负责…”',
    },
    {
      key: 'variables',
      label: '输入槽位结构化',
      shortLabel: '输入槽位',
      score: varEval.score,
      maxScore: 20,
      status: toDimensionStatus(varEval.score),
      matchedSignals: varEval.matched,
      tip: varEval.tip,
    },
    {
      key: 'format',
      label: '输出格式约束',
      shortLabel: '输出格式',
      score: formatEval.score,
      maxScore: 20,
      status: toDimensionStatus(formatEval.score),
      matchedSignals: formatEval.matched,
      tip:
        formatEval.score >= 15
          ? '输出载体与结构约束完备，利于下游解析与稳定消费'
          : formatEval.score >= 8
            ? '可进一步指定字段 Schema、表格列或篇幅上限以减少漂移'
            : '缺少输出格式约束，建议明确要求 Markdown 表格 / JSON / 分点结构',
    },
    {
      key: 'guardrails',
      label: '防幻觉与边界守卫',
      shortLabel: '边界守卫',
      score: guardrailEval.score,
      maxScore: 20,
      status: toDimensionStatus(guardrailEval.score),
      matchedSignals: guardrailEval.matched,
      tip:
        guardrailEval.score >= 15
          ? '具备负向约束与防幻觉守卫，输出可控性高'
          : guardrailEval.score >= 8
            ? '建议补充“信息不足时明确告知、禁止臆测”的防幻觉条款'
            : '缺少约束护栏，建议增加“禁止/不要/如不确定请如实说明”规则',
    },
    {
      key: 'reasoning',
      label: '推理步骤引导',
      shortLabel: '步骤引导',
      score: reasoningEval.score,
      maxScore: 20,
      status: toDimensionStatus(reasoningEval.score),
      matchedSignals: reasoningEval.matched,
      tip:
        reasoningEval.score >= 15
          ? '步骤拆解或示例引导充分，复杂任务推理质量更稳'
          : reasoningEval.score >= 8
            ? '可补充一个简短输入/输出示例或自检清单提升一致性'
            : '建议拆分为 1→2→3 步骤（先诊断/拆解，再产出方案与复核）',
    },
  ];

  const totalScore = Math.min(
    100,
    dimensions.reduce((sum, d) => sum + d.score, 0),
  );

  let grade: PromptQualityGrade = 'D';
  let gradeLabel = '亟待结构化';
  if (totalScore >= 88) {
    grade = 'S';
    gradeLabel = '工程级精良';
  } else if (totalScore >= 72) {
    grade = 'A';
    gradeLabel = '结构扎实';
  } else if (totalScore >= 55) {
    grade = 'B';
    gradeLabel = '可继续强化';
  } else if (totalScore >= 35) {
    grade = 'C';
    gradeLabel = '偏口语化';
  }

  const weakOrOk = [...dimensions]
    .filter((d) => d.score < 16)
    .sort((a, b) => a.score - b.score);

  const topSuggestions =
    weakOrOk.length > 0
      ? weakOrOk.slice(0, 3).map((d) => `${d.shortLabel}：${d.tip}`)
      : ['五维结构均衡，可直接进入「链式管道」或「批量测试集」验证生产稳定性'];

  return {
    totalScore,
    grade,
    gradeLabel,
    dimensions,
    topSuggestions,
    variableCount: variables.length,
    charCount,
  };
};

/* ============================================================================
 * 2. 多步链式管道引擎（Prompt Chain Pipeline，最多 3 步串联）
 * ============================================================================ */

export const MAX_CHAIN_STEPS = 3;

export type ChainStepPresetKey =
  | 'adversarial_review'
  | 'concise_polish'
  | 'code_and_tests'
  | 'custom';

export interface ChainStepPreset {
  key: ChainStepPresetKey;
  badge: string;
  label: string;
  shortDesc: string;
  defaultTemperature: number;
  defaultThinking: boolean;
  template: string;
}

export const CHAIN_STEP_PRESETS: ChainStepPreset[] = [
  {
    key: 'adversarial_review',
    badge: '⚖️',
    label: '对抗性漏洞与边界审查',
    shortDesc: '扮演红队专家逐条挑刺、定位隐蔽缺陷与边界风险，并给出修订版',
    defaultTemperature: 0.2,
    defaultThinking: true,
    template: `你是一位严苛的红队架构审查专家，专门对上游初稿做对抗性质量把关。

请基于以下上一步产出内容，执行严格审查：
---
{{prev_output}}
---

## 审查步骤
1. 列出 3~5 个最致命的逻辑漏洞、隐含假设、边界场景遗漏或事实风险（按严重度 P0/P1/P2 排序）。
2. 指出其中空泛、不可落地的表述。
3. 给出修复上述问题后的最终升级版本。

## 约束
- 严禁客套夸奖，必须直指要害；若上一步内容缺乏依据，明确标出“待核实”而非编造。`,
  },
  {
    key: 'concise_polish',
    badge: '🧹',
    label: '去套话精炼压缩',
    shortDesc: '剔除 AI 废话与重复铺垫，压缩为高信噪比可执行清单',
    defaultTemperature: 0.3,
    defaultThinking: false,
    template: `你是高信噪比技术编辑。请对以下上游草稿执行极限去水精炼：

---
{{prev_output}}
---

## 精炼要求
1. 删除所有寒暄、过渡套话、同义反复和空洞形容词，保留全部关键事实、数字与结论。
2. 将篇幅压缩至原文的 40%~60%，采用「核心结论 + Markdown 表格/要点清单」呈现。
3. 严禁引入原文不存在的新事实或削弱原有技术约束。`,
  },
  {
    key: 'code_and_tests',
    badge: '🧪',
    label: '提取可执行代码与单测',
    shortDesc: '把上游设计/方案转化为可直接落地的类型安全代码与边界单测',
    defaultTemperature: 0.2,
    defaultThinking: false,
    template: `你是注重工程落地的高级研发工程师。请将以下方案转化为可直接运行的代码与单元测试：

---
{{prev_output}}
---

## 输出结构
1. **核心实现代码**：给出完整、无占位省略（禁止写 \`// TODO\`）的实现，附关键边界错误处理。
2. **单元测试用例**：覆盖正常路径、空值/异常输入与极端边界（至少 3 个用例）。
3. **运行与验证命令**：给出一条可直接执行的本地验证命令。`,
  },
  {
    key: 'custom',
    badge: '✏️',
    label: '自定义模板',
    shortDesc: '自由编写本步指令，支持 {{prev_output}} 与 {{step1_output}} 引用',
    defaultTemperature: 0.7,
    defaultThinking: false,
    template: `请基于上一步的输出继续深化处理：

---
{{prev_output}}
---

请按照清晰的结构化 Markdown 给出最终交付结果：`,
  },
];

export interface PromptChainStepConfig {
  id: string;
  name: string;
  preset: 'primary' | ChainStepPresetKey;
  template: string;
  temperature: number;
  enableThinking: boolean;
}

export interface ChainResolveContext {
  prevOutput?: string;
  stepOutputs?: Record<number, string>;
  initialInput?: string;
  variables?: Record<string, string>;
}

const CHAIN_REF_TOKEN_RE = /(?:\{\{|【|\{)\s*(prev_output|step[1-9]\d*_output|initial_input)\s*(?:\}\}|】|\})/gi;

export const hasChainOutputReference = (template: string): boolean => {
  if (!template) return false;
  return /(?:\{\{|【|\{)\s*(prev_output|step[1-9]\d*_output)\s*(?:\}\}|】|\})/i.test(template);
};

/**
 * 解析单步链式管道模板：
 * - 替换 `{{prev_output}}`、`{{step1_output}}`、`{{step2_output}}`、`{{initial_input}}`（兼容 `【...】`/`{...}`）
 * - 替换用户填写的主模板变量 `variables`
 * - 若为下游步骤（stepIndex > 0）且模板中未显式写 `{{prev_output}}` / `{{stepN_output}}`，
 *   自动通过 `inputText` 注入 `prevOutput`，确保上下游上下文不断链。
 */
export const resolveChainStepPayload = (
  stepIndex: number,
  template: string,
  context: ChainResolveContext,
): {
  prompt: string;
  inputText?: string;
  usedExplicitPrevRef: boolean;
} => {
  const normalized = normalizePromptContent(template);
  const prevOutput = context.prevOutput ?? '';
  const stepOutputs = context.stepOutputs ?? {};
  const initialInput = (context.initialInput ?? '').trim();
  const usedExplicitPrevRef = hasChainOutputReference(normalized);

  // 1. 先填充用户自定义变量（排除链式内置保留键）
  const userVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(context.variables ?? {})) {
    if (!/^(?:prev_output|step\d+_output|initial_input)$/i.test(k.trim())) {
      userVars[k] = v;
    }
  }
  const afterUserVars = fillPromptTemplate(normalized, userVars);

  // 2. 替换链式上下文引用占位符
  const resolvedPrompt = afterUserVars.replace(CHAIN_REF_TOKEN_RE, (_full, rawKey: string) => {
    const key = rawKey.toLowerCase();
    if (key === 'prev_output') return prevOutput;
    if (key === 'initial_input') return initialInput;
    const stepMatch = key.match(/^step(\d+)_output$/);
    if (stepMatch) {
      const idx = Number(stepMatch[1]);
      return stepOutputs[idx] ?? '';
    }
    return _full;
  });

  // 3. 决定 inputText：Step 1 携带用户补充输入；下游步骤未显式引用时自动兜底传入 prevOutput
  let inputText: string | undefined;
  if (stepIndex === 0) {
    inputText = initialInput || undefined;
  } else if (!usedExplicitPrevRef && prevOutput.trim()) {
    inputText = prevOutput;
  }

  return {
    prompt: resolvedPrompt.trim(),
    inputText,
    usedExplicitPrevRef,
  };
};

export const createPresetChainStep = (
  presetKey: ChainStepPresetKey,
  stepNumber: number,
): PromptChainStepConfig => {
  const preset =
    CHAIN_STEP_PRESETS.find((p) => p.key === presetKey) ?? CHAIN_STEP_PRESETS[0];
  return {
    id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: `Step ${stepNumber} · ${preset.label}`,
    preset: preset.key,
    template: preset.template,
    temperature: preset.defaultTemperature,
    enableThinking: preset.defaultThinking,
  };
};

export interface ExportPromptChainOptions {
  title?: string;
  steps: PromptChainStepConfig[];
  variables?: Record<string, string>;
  initialInput?: string;
  model?: string;
  baseUrl?: string;
}

/**
 * 导出完整多步链式管道编排 JSON（不含任何密钥或服务器地址）
 */
export const exportPromptChainAsJson = (options: ExportPromptChainOptions): string => {
  const payload = {
    schema: 'devlog.prompt_chain.v1',
    title: options.title || 'Prompt Agentic Pipeline',
    variables: options.variables || {},
    initial_input: (options.initialInput || '').trim(),
    steps: options.steps.map((s, idx) => ({
      step: idx + 1,
      name: s.name,
      preset: s.preset,
      temperature: s.temperature,
      enable_thinking: s.enableThinking,
      template: normalizePromptContent(s.template),
    })),
  };
  return JSON.stringify(payload, null, 2);
};

const toPythonTripleQuoted = (text: string): string => {
  const escaped = text.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"');
  const safeTail = escaped.endsWith('"') ? `${escaped.slice(0, -1)}\\"` : escaped;
  return `"""${safeTail}"""`;
};

/**
 * 导出可直接运行的多步链式 Python AsyncOpenAI 管道代码（凭据仅通过环境变量读取）
 */
export const exportPromptChainAsPython = (options: ExportPromptChainOptions): string => {
  const model = options.model || 'deepseek-chat';
  const baseUrl = options.baseUrl || 'https://api.openai.com/v1';
  const titleComment = options.title
    ? `# Prompt Chain Pipeline: ${options.title.replace(/\r?\n/g, ' ')}\n`
    : '';

  const stepsPy = options.steps
    .map((step, idx) => {
      const filledBase =
        idx === 0
          ? fillPromptTemplate(normalizePromptContent(step.template), options.variables || {})
          : normalizePromptContent(step.template);
      return `    {
        "step": ${idx + 1},
        "name": ${JSON.stringify(step.name)},
        "temperature": ${step.temperature},
        "enable_thinking": ${step.enableThinking ? 'True' : 'False'},
        "template": ${toPythonTripleQuoted(filledBase)},
    },`;
    })
    .join('\n');

  const initialInputPy = toPythonTripleQuoted((options.initialInput || '').trim());

  return `${titleComment}import asyncio
import os
import re
import time
from openai import AsyncOpenAI

client = AsyncOpenAI(
    api_key=os.environ.get("OPENAI_API_KEY", ""),
    base_url=os.environ.get("OPENAI_BASE_URL", "${baseUrl}"),
)

INITIAL_INPUT = ${initialInputPy}

PIPELINE_STEPS = [
${stepsPy}
]


def render_step_prompt(template: str, prev_output: str, outputs: dict[int, str]) -> str:
    def _replace(match: re.Match[str]) -> str:
        key = match.group(1).lower()
        if key == "prev_output":
            return prev_output
        if key == "initial_input":
            return INITIAL_INPUT
        m = re.match(r"^step(\\d+)_output$", key)
        if m:
            return outputs.get(int(m.group(1)), "")
        return match.group(0)

    return re.sub(
        r"(?:\\{\\{|【|\\{)\\s*(prev_output|step\\d+_output|initial_input)\\s*(?:\\}\\}|】|\\})",
        _replace,
        template,
        flags=re.IGNORECASE,
    )


async def run_pipeline() -> dict[int, str]:
    outputs: dict[int, str] = {}
    prev_output = ""

    for idx, step in enumerate(PIPELINE_STEPS):
        step_num = step["step"]
        has_ref = bool(
            re.search(
                r"(?:\\{\\{|【|\\{)\\s*(prev_output|step\\d+_output)\\s*(?:\\}\\}|】|\\})",
                step["template"],
                flags=re.IGNORECASE,
            )
        )
        prompt_text = render_step_prompt(step["template"], prev_output, outputs)

        messages = []
        if idx == 0 and INITIAL_INPUT.strip():
            messages = [
                {"role": "system", "content": prompt_text},
                {"role": "user", "content": INITIAL_INPUT},
            ]
        elif idx > 0 and not has_ref and prev_output.strip():
            messages = [
                {"role": "system", "content": prompt_text},
                {"role": "user", "content": prev_output},
            ]
        else:
            messages = [{"role": "user", "content": prompt_text}]

        kwargs = {
            "model": os.environ.get("OPENAI_MODEL", "${model}"),
            "messages": messages,
            "temperature": step["temperature"],
            "max_tokens": 1800,
            "stream": True,
        }
        if step["enable_thinking"]:
            kwargs["extra_body"] = {"thinking": {"type": "enabled"}}

        t0 = time.perf_counter()
        print(f"\\n=== [{step_num}/{len(PIPELINE_STEPS)}] {step['name']} ===")
        chunks: list[str] = []
        stream = await client.chat.completions.create(**kwargs)
        async for chunk in stream:
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            if delta.content:
                chunks.append(delta.content)
                print(delta.content, end="", flush=True)

        elapsed = time.perf_counter() - t0
        step_out = "".join(chunks)
        outputs[step_num] = step_out
        prev_output = step_out
        print(f"\\n--- Step {step_num} done in {elapsed:.2f}s ({len(step_out)} chars) ---")

    return outputs


if __name__ == "__main__":
    asyncio.run(run_pipeline())
`;
};

/* ============================================================================
 * 3. 批量变量测试集矩阵（Batch Eval Matrix）
 * ============================================================================ */

export const MAX_BATCH_CASES = 4;

export interface BatchEvalCaseInput {
  id: string;
  label: string;
  variables: Record<string, string>;
  inputText: string;
}

export interface BatchEvalCaseResult {
  caseId: string;
  status: 'idle' | 'running' | 'done' | 'error';
  output: string;
  thinking: string;
  error: string | null;
  startedAtMs: number | null;
  firstTokenAtMs: number | null;
  endedAtMs: number | null;
  totalTokens: number;
}

export interface BatchEvalSummary {
  totalCases: number;
  completedCases: number;
  failedCases: number;
  avgElapsedSeconds: number;
  minChars: number;
  maxChars: number;
  avgChars: number;
  /** 基于输出长度离散度与结构词汇重合度的稳定性评分（0 ~ 100） */
  stabilityScore: number | null;
  stabilityLabel: string;
}

const SAMPLE_PRESETS = [
  { label: '用例 1 · 常规标准输入', suffix: '（标准业务场景）', fallbackInput: '请按常规生产场景给出完整方案。' },
  { label: '用例 2 · 极端高并发/边界输入', suffix: '（高并发极端边界）', fallbackInput: '假设 QPS 暴涨 10 倍且依赖服务超时，请给出降级与容错方案。' },
  { label: '用例 3 · 残缺/模糊输入容错', suffix: '（信息缺失容错测试）', fallbackInput: '当前需求描述不完整，存在未确认的外部依赖，请展示边界守卫能力。' },
];

export const createInitialBatchCases = (
  variables: PromptTemplateVariable[],
  currentVarValues: Record<string, string>,
  currentInputText: string,
): BatchEvalCaseInput[] => {
  const case1Vars: Record<string, string> = {};
  const case2Vars: Record<string, string> = {};

  for (const v of variables) {
    const existing = (currentVarValues[v.key] || '').trim();
    case1Vars[v.key] = existing || '';
    case2Vars[v.key] = '';
  }

  return [
    {
      id: 'batch_case_1',
      label: SAMPLE_PRESETS[0].label,
      variables: case1Vars,
      inputText: currentInputText.trim(),
    },
    {
      id: 'batch_case_2',
      label: SAMPLE_PRESETS[1].label,
      variables: case2Vars,
      inputText: '',
    },
  ];
};

/**
 * 为尚未填写的批量测试用例一键填入对比样例，降低体验门槛
 */
export const buildSampleBatchCases = (
  variables: PromptTemplateVariable[],
  currentVarValues: Record<string, string>,
  count = 3,
): BatchEvalCaseInput[] => {
  const safeCount = Math.max(2, Math.min(MAX_BATCH_CASES, count));
  return Array.from({ length: safeCount }, (_, idx) => {
    const preset = SAMPLE_PRESETS[idx] ?? {
      label: `用例 ${idx + 1} · 补充场景`,
      suffix: `（场景 ${idx + 1}）`,
      fallbackInput: `补充对比测试输入 #${idx + 1}`,
    };
    const vars: Record<string, string> = {};
    for (const v of variables) {
      const base = (currentVarValues[v.key] || '').trim();
      if (idx === 0 && base) {
        vars[v.key] = base;
      } else {
        vars[v.key] = `${base || v.key}${preset.suffix}`;
      }
    }
    return {
      id: `batch_case_${idx + 1}`,
      label: preset.label,
      variables: vars,
      inputText: variables.length === 0 ? preset.fallbackInput : '',
    };
  });
};

export const createEmptyBatchResult = (caseId: string): BatchEvalCaseResult => ({
  caseId,
  status: 'idle',
  output: '',
  thinking: '',
  error: null,
  startedAtMs: null,
  firstTokenAtMs: null,
  endedAtMs: null,
  totalTokens: 0,
});

/**
 * 提取文本结构特征集合（Markdown 标题 + 列表项前缀 + 高频词片段），用于计算批测输出结构一致性
 */
const extractStructuralFingerprint = (text: string): Set<string> => {
  const set = new Set<string>();
  const norm = text.trim();
  if (!norm) return set;

  // 结构标记
  if (/^#{1,4}\s+/m.test(norm)) set.add('__HAS_HEADINGS__');
  if (/^\s*[-*+]\s+/m.test(norm)) set.add('__HAS_BULLETS__');
  if (/^\s*\d+[.)]\s+/m.test(norm)) set.add('__HAS_NUMBERED__');
  if (/```/.test(norm)) set.add('__HAS_CODEBLOCK__');
  if (/\|.+\|/.test(norm)) set.add('__HAS_TABLE__');
  if (/^\s*\{[\s\S]*\}\s*$/.test(norm)) set.add('__HAS_JSON__');

  // 标题文本特征
  const headingMatches = norm.match(/^#{1,4}\s+(.+)$/gm) || [];
  for (const h of headingMatches.slice(0, 12)) {
    const cleaned = h.replace(/^#{1,4}\s+/, '').replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '').toLowerCase();
    if (cleaned.length >= 2) set.add(`h:${cleaned.slice(0, 12)}`);
  }

  return set;
};

const jaccardSimilarity = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let intersect = 0;
  for (const item of a) {
    if (b.has(item)) intersect += 1;
  }
  const union = a.size + b.size - intersect;
  return union > 0 ? intersect / union : 0;
};

/**
 * 汇总批量变量测试矩阵的耗时、字数波动与输出结构稳定性评分（0~100）
 */
export const computeBatchEvalSummary = (
  results: BatchEvalCaseResult[],
): BatchEvalSummary => {
  const totalCases = results.length;
  const completed = results.filter((r) => r.status === 'done' && r.output.trim().length > 0);
  const failedCases = results.filter((r) => r.status === 'error').length;

  if (completed.length === 0) {
    return {
      totalCases,
      completedCases: 0,
      failedCases,
      avgElapsedSeconds: 0,
      minChars: 0,
      maxChars: 0,
      avgChars: 0,
      stabilityScore: null,
      stabilityLabel: '待运行',
    };
  }

  const lengths = completed.map((r) => r.output.length);
  const minChars = Math.min(...lengths);
  const maxChars = Math.max(...lengths);
  const avgChars = Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length);

  const elapsedList = completed.map((r) => {
    if (r.startedAtMs !== null && r.endedAtMs !== null && r.endedAtMs >= r.startedAtMs) {
      return (r.endedAtMs - r.startedAtMs) / 1000;
    }
    return 0;
  });
  const avgElapsedSeconds =
    Math.round((elapsedList.reduce((a, b) => a + b, 0) / elapsedList.length) * 100) / 100;

  if (completed.length < 2) {
    return {
      totalCases,
      completedCases: completed.length,
      failedCases,
      avgElapsedSeconds,
      minChars,
      maxChars,
      avgChars,
      stabilityScore: null,
      stabilityLabel: '至少完成 2 组用例可评估稳定性',
    };
  }

  // 1. 长度稳定性（基于变异系数 CV：stddev / mean，CV=0 -> 1.0，CV>=0.8 -> 0）
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const variance =
    lengths.reduce((sum, len) => sum + (len - mean) ** 2, 0) / lengths.length;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
  const lengthStability = Math.max(0, Math.min(1, 1 - cv / 0.8));

  // 2. 格式/结构一致性（成对结构指纹 Jaccard 均值）
  const fingerprints = completed.map((r) => extractStructuralFingerprint(r.output));
  let simSum = 0;
  let pairCount = 0;
  for (let i = 0; i < fingerprints.length; i += 1) {
    for (let j = i + 1; j < fingerprints.length; j += 1) {
      simSum += jaccardSimilarity(fingerprints[i], fingerprints[j]);
      pairCount += 1;
    }
  }
  const structureStability = pairCount > 0 ? simSum / pairCount : 1;

  // 3. 综合稳定性分（0~100）：结构一致性占 55%，篇幅稳定性占 45%，若有失败用例按比例折减
  const successRatio = completed.length / Math.max(1, totalCases);
  const rawScore = (structureStability * 0.55 + lengthStability * 0.45) * 100 * successRatio;
  const stabilityScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let stabilityLabel = '波动较大';
  if (stabilityScore >= 85) stabilityLabel = '高度稳定';
  else if (stabilityScore >= 68) stabilityLabel = '较为稳定';
  else if (stabilityScore >= 48) stabilityLabel = '中等波动';

  return {
    totalCases,
    completedCases: completed.length,
    failedCases,
    avgElapsedSeconds,
    minChars,
    maxChars,
    avgChars,
    stabilityScore,
    stabilityLabel,
  };
};

/**
 * 导出批量评估报告为 Markdown，便于直接存档或发 PR/文档评审
 */
export const exportBatchEvalReportMarkdown = (
  promptTitle: string,
  cases: BatchEvalCaseInput[],
  results: Record<string, BatchEvalCaseResult>,
): string => {
  const resultList = cases.map((c) => results[c.id] ?? createEmptyBatchResult(c.id));
  const summary = computeBatchEvalSummary(resultList);

  const lines: string[] = [
    `# Batch Eval 报告 · ${promptTitle || 'Prompt 模板'}`,
    '',
    `- 完成用例：${summary.completedCases} / ${summary.totalCases}${summary.failedCases > 0 ? `（失败 ${summary.failedCases}）` : ''}`,
    `- 平均耗时：${summary.avgElapsedSeconds.toFixed(2)}s`,
    `- 输出篇幅：最小 ${summary.minChars} 字 / 平均 ${summary.avgChars} 字 / 最大 ${summary.maxChars} 字`,
    `- 稳定性评估：${summary.stabilityScore !== null ? `${summary.stabilityScore}/100（${summary.stabilityLabel}）` : summary.stabilityLabel}`,
    '',
  ];

  cases.forEach((c, idx) => {
    const res = results[c.id] ?? createEmptyBatchResult(c.id);
    const varPairs = Object.entries(c.variables)
      .filter(([, v]) => v.trim().length > 0)
      .map(([k, v]) => `\`${k}\`=${v}`)
      .join(' · ');
    lines.push(`## ${idx + 1}. ${c.label}`);
    if (varPairs) lines.push(`- 变量输入：${varPairs}`);
    if (c.inputText.trim()) lines.push(`- 补充输入：${c.inputText.trim()}`);
    lines.push(`- 状态：${res.status}（${res.output.length} 字）`);
    lines.push('');
    lines.push(res.error ? `> Error: ${res.error}` : res.output || '_（尚未运行）_');
    lines.push('');
  });

  return lines.join('\n');
};
