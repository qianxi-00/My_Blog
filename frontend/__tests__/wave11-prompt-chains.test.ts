import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHAIN_STEP_PRESETS,
  MAX_BATCH_CASES,
  MAX_CHAIN_STEPS,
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
import { extractPromptVariables } from '../utils/promptTemplates';

describe('0ms 5-Dimension Prompt Engineering Quality Evaluator', () => {
  it('returns zero score and D grade with actionable suggestions for empty input', () => {
    const empty = evaluatePromptQuality('');
    expect(empty.totalScore).toBe(0);
    expect(empty.grade).toBe('D');
    expect(empty.dimensions).toHaveLength(5);
    expect(empty.topSuggestions.length).toBeGreaterThan(0);

    const nullReport = evaluatePromptQuality(null);
    expect(nullReport.totalScore).toBe(0);
    expect(nullReport.charCount).toBe(0);
  });

  it('scores a casual single-line prompt low and highlights missing engineering pillars', () => {
    const report = evaluatePromptQuality('帮我写一段关于缓存优化的介绍');
    expect(report.totalScore).toBeLessThan(35);
    expect(report.grade).toBe('D');
    expect(report.dimensions.every((d) => d.maxScore === 20)).toBe(true);
    expect(report.topSuggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('awards S-grade (>= 88) to a well-structured 5-dimension engineering prompt', () => {
    const strongPrompt = `你是资深分布式系统架构师，你的核心任务是对给定服务进行高并发瓶颈诊断。

## 输入上下文
---
服务名称：{{service_name}}
峰值流量：【qps_peak】
---

## 执行步骤
1. 先拆解请求链路并逐步定位 I/O 与锁竞争热点。
2. 对比 2 种重构方案并给出示例配置。
3. 最后执行自检复核关键指标。

## 输出格式
请以 Markdown 表格 + JSON Schema 形式输出，篇幅控制在 800 字以内。

## 约束与边界
- 严禁编造未经验证的基准数据；若上下文信息不足或不确定，请明确说明“待核实”。`;

    const report = evaluatePromptQuality(strongPrompt);
    expect(report.totalScore).toBeGreaterThanOrEqual(88);
    expect(report.grade).toBe('S');
    expect(report.variableCount).toBe(2);
    for (const dim of report.dimensions) {
      expect(dim.score).toBeGreaterThanOrEqual(15);
      expect(dim.status).toBe('strong');
    }
  });

  it('evaluates English engineering prompts accurately', () => {
    const enPrompt = `You are a Principal Security Engineer. Your goal is to audit {{repo_module}}.
<context>{{architecture_notes}}</context>
Step 1: Analyze threat surfaces step-by-step.
Step 2: Provide a verified example fix.
Output Format: Return concise JSON under 400 words.
Constraints: Must not fabricate CVEs; if uncertain, state unknown clearly.`;

    const report = evaluatePromptQuality(enPrompt);
    expect(report.totalScore).toBeGreaterThanOrEqual(80);
    expect(['S', 'A']).toContain(report.grade);
  });
});

describe('Prompt Chain Pipeline Engine ({{prev_output}} / {{step1_output}} & Export)', () => {
  it('provides all 4 preset templates and embeds {{prev_output}} references', () => {
    expect(MAX_CHAIN_STEPS).toBe(3);
    expect(CHAIN_STEP_PRESETS.map((p) => p.key)).toEqual([
      'adversarial_review',
      'concise_polish',
      'code_and_tests',
      'custom',
    ]);
    for (const preset of CHAIN_STEP_PRESETS) {
      expect(hasChainOutputReference(preset.template)).toBe(true);
      const step = createPresetChainStep(preset.key, 2);
      expect(step.name).toContain('Step 2');
      expect(step.preset).toBe(preset.key);
    }
  });

  it('resolves Step 1 user variables and Step 2/3 {{prev_output}} & {{step1_output}} cleanly', () => {
    const step1 = resolveChainStepPayload(
      0,
      '请为 {{topic}} 编写架构方案',
      {
        variables: { topic: '向量检索网关' },
        initialInput: '目标 P99 < 40ms',
      },
    );
    expect(step1.prompt).toBe('请为 向量检索网关 编写架构方案');
    expect(step1.inputText).toBe('目标 P99 < 40ms');

    const step2 = resolveChainStepPayload(
      1,
      '审查初稿：\n{{prev_output}}\n结合需求：{{initial_input}}',
      {
        prevOutput: '【初稿】采用 HNSW + 本地 LRU 缓存',
        stepOutputs: { 1: '【初稿】采用 HNSW + 本地 LRU 缓存' },
        initialInput: '目标 P99 < 40ms',
      },
    );
    expect(step2.usedExplicitPrevRef).toBe(true);
    expect(step2.prompt).toContain('【初稿】采用 HNSW + 本地 LRU 缓存');
    expect(step2.prompt).toContain('目标 P99 < 40ms');
    expect(step2.inputText).toBeUndefined();

    const step3 = resolveChainStepPayload(
      2,
      '对比 Step 1：{{step1_output}}\n与审查结果：{{prev_output}}',
      {
        prevOutput: '【审查】需补充熔断限流',
        stepOutputs: {
          1: '【初稿】采用 HNSW',
          2: '【审查】需补充熔断限流',
        },
      },
    );
    expect(step3.prompt).toContain('【初稿】采用 HNSW');
    expect(step3.prompt).toContain('【审查】需补充熔断限流');
  });

  it('falls back to inputText when a downstream step omits {{prev_output}}', () => {
    const resolved = resolveChainStepPayload(
      1,
      '请把输入内容翻译成简洁的英文摘要。',
      {
        prevOutput: '这是一段上游输出内容。',
      },
    );
    expect(resolved.usedExplicitPrevRef).toBe(false);
    expect(resolved.inputText).toBe('这是一段上游输出内容。');
  });

  it('exports valid JSON schema and runnable Python AsyncOpenAI pipeline without leaking secrets', () => {
    const steps = [
      {
        id: 'step_primary_1',
        name: 'Step 1 · 架构初稿',
        preset: 'primary' as const,
        template: '设计 {{system}} 的 """高可用""" 方案',
        temperature: 0.7,
        enableThinking: false,
      },
      createPresetChainStep('adversarial_review', 2),
    ];

    const jsonStr = exportPromptChainAsJson({
      title: '高可用方案管道',
      steps,
      variables: { system: '支付中心' },
      initialInput: '双活容灾',
    });
    const parsed = JSON.parse(jsonStr);
    expect(parsed.schema).toBe('devlog.prompt_chain.v1');
    expect(parsed.steps).toHaveLength(2);
    expect(parsed.steps[0].step).toBe(1);
    expect(parsed.steps[1].preset).toBe('adversarial_review');

    const pyCode = exportPromptChainAsPython({
      title: '高可用方案管道',
      steps,
      variables: { system: '支付中心' },
      initialInput: '双活容灾',
    });
    expect(pyCode).toContain('from openai import AsyncOpenAI');
    expect(pyCode).toContain('os.environ.get("OPENAI_API_KEY", "")');
    expect(pyCode).toContain('PIPELINE_STEPS = [');
    expect(pyCode).toContain('支付中心');
    expect(pyCode).toContain('\\"\\"\\"高可用\\"\\"\\"');
    expect(pyCode).toContain('render_step_prompt');
    expect(pyCode).toContain('extra_body');
  });
});

describe('Batch Eval Matrix (Cases, Stability Metrics & Markdown Report)', () => {
  it('initializes and builds contrasting sample batch cases for variable and non-variable prompts', () => {
    const vars = extractPromptVariables('请评审 {{语言}} 的 【模块】 代码');
    const initCases = createInitialBatchCases(vars, { 语言: 'Rust' }, '检查内存安全');
    expect(initCases).toHaveLength(2);
    expect(initCases[0].variables['语言']).toBe('Rust');
    expect(initCases[0].inputText).toBe('检查内存安全');

    const samples = buildSampleBatchCases(vars, { 语言: 'Rust' }, 3);
    expect(samples).toHaveLength(3);
    expect(samples[0].variables['语言']).toBe('Rust');
    expect(samples[1].variables['语言']).toContain('Rust');

    const capped = buildSampleBatchCases([], {}, 99);
    expect(capped).toHaveLength(MAX_BATCH_CASES);
    expect(capped[0].inputText.length).toBeGreaterThan(0);
  });

  it('computes high stability for structurally consistent outputs and lower stability for erratic outputs', () => {
    const consistent = computeBatchEvalSummary([
      {
        ...createEmptyBatchResult('c1'),
        status: 'done',
        output: '## 核心结论\n- 方案 A\n- 方案 B\n```ts\nconst ok = true;\n```',
        startedAtMs: 1000,
        endedAtMs: 2500,
      },
      {
        ...createEmptyBatchResult('c2'),
        status: 'done',
        output: '## 核心结论\n- 方案 C\n- 方案 D\n```ts\nconst ok = true;\n```',
        startedAtMs: 3000,
        endedAtMs: 4700,
      },
    ]);
    expect(consistent.completedCases).toBe(2);
    expect(consistent.avgElapsedSeconds).toBe(1.6);
    expect(consistent.stabilityScore).not.toBeNull();
    expect(consistent.stabilityScore!).toBeGreaterThanOrEqual(85);
    expect(consistent.stabilityLabel).toBe('高度稳定');

    const erratic = computeBatchEvalSummary([
      {
        ...createEmptyBatchResult('c1'),
        status: 'done',
        output: '短答。',
        startedAtMs: 0,
        endedAtMs: 1000,
      },
      {
        ...createEmptyBatchResult('c2'),
        status: 'done',
        output:
          '## 深度剖析\n| 指标 | 数值 |\n| --- | --- |\n| QPS | 50k |\n' +
          '详细说明内容。'.repeat(60),
        startedAtMs: 1000,
        endedAtMs: 4000,
      },
    ]);
    expect(erratic.stabilityScore).not.toBeNull();
    expect(erratic.stabilityScore!).toBeLessThan(consistent.stabilityScore!);
  });

  it('exports Batch Eval report Markdown cleanly', () => {
    const vars = extractPromptVariables('分析 {{target}}');
    const cases = buildSampleBatchCases(vars, { target: 'Redis' }, 2);
    const results = {
      [cases[0].id]: {
        ...createEmptyBatchResult(cases[0].id),
        status: 'done' as const,
        output: '## 结论\n- 正常',
        startedAtMs: 0,
        endedAtMs: 1200,
      },
      [cases[1].id]: {
        ...createEmptyBatchResult(cases[1].id),
        status: 'done' as const,
        output: '## 结论\n- 边界',
        startedAtMs: 1200,
        endedAtMs: 2600,
      },
    };
    const md = exportBatchEvalReportMarkdown('Redis 巡检助手', cases, results);
    expect(md).toContain('# Batch Eval 报告 · Redis 巡检助手');
    expect(md).toContain('完成用例：2 / 2');
    expect(md).toContain('稳定性评估：');
    expect(md).toContain('## 1.');
    expect(md).toContain('## 2.');
  });
});

describe('PromptDetail React Hooks safety guard', () => {
  it('declares all React hooks strictly before the first component early return in PromptDetail.tsx', () => {
    const detailPath = path.resolve(__dirname, '../pages/PromptDetail.tsx');
    const source = fs.readFileSync(detailPath, 'utf-8');
    const earlyReturnMatch = source.match(/if \(!Number\.isFinite\(promptId\)\) \{\r?\n\s*return \(/);
    expect(earlyReturnMatch?.index).toBeGreaterThan(0);

    const afterEarlyReturn = source.slice(earlyReturnMatch!.index!);
    const hookCallMatch = afterEarlyReturn.match(
      /\b(?:useState|useEffect|useMemo|useCallback|useRef)\s*[<(]/,
    );
    expect(hookCallMatch).toBeNull();
  });
});
