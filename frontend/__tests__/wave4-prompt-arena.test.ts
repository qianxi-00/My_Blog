import { beforeEach, describe, expect, it } from 'vitest';
import {
  PROMPT_FORKS_STORAGE_KEY,
  calculateStreamTelemetry,
  computeInlineWordDiff,
  computePromptDiff,
  deletePromptFork,
  exportPromptForksJson,
  readPromptForks,
  savePromptFork,
  stripMarkdownForPreview,
} from '../utils/promptTemplates';
import {
  generateAllPromptSdkCodes,
  generatePromptSdkCode,
} from '../utils/promptCodeGen';

describe('PromptLibrary editorial summary markdown stripping', () => {
  it('strips ## / ### / ** / > / list / link markdown syntax while keeping template variables readable', () => {
    const raw =
      '## 角色定位\\n\\n你是一位**资深架构师**，请根据 `{{技术栈}}` 评审【模块名】。\\n### 输出要求\\n- 列出核心瓶颈与[参考文档](https://example.com/doc)\\n> 严禁空泛建议';
    const preview = stripMarkdownForPreview(raw);

    expect(preview).not.toContain('##');
    expect(preview).not.toContain('###');
    expect(preview).not.toContain('**');
    expect(preview).not.toContain('\\n');
    expect(preview).toContain('角色定位');
    expect(preview).toContain('资深架构师');
    expect(preview).toContain('{{技术栈}}');
    expect(preview).toContain('【模块名】');
    expect(preview).toContain('参考文档');
    expect(preview).not.toContain('https://example.com/doc');
  });

  it('preserves snake_case identifiers and handles empty input gracefully', () => {
    expect(stripMarkdownForPreview('')).toBe('');
    expect(stripMarkdownForPreview(null)).toBe('');
    expect(stripMarkdownForPreview('使用 `user_profile_id` 与 **max_retry_count**')).toBe(
      '使用 user_profile_id 与 max_retry_count',
    );
  });
});

describe('Zero-dependency word & line Prompt Diff engine', () => {
  it('reports no changes for identical prompts even with CRLF differences', () => {
    const res = computePromptDiff('第一行\r\n第二行', '第一行\n第二行');
    expect(res.hasChanges).toBe(false);
    expect(res.stats.unchangedLines).toBe(2);
    expect(res.stats.addedChars).toBe(0);
    expect(res.stats.removedChars).toBe(0);
  });

  it('computes Chinese + English word-level inline diffs cleanly', () => {
    const tokens = computeInlineWordDiff(
      '请用简洁语言分析 Python 性能瓶颈',
      '请用结构化表格分析 Rust 性能瓶颈',
    );
    const removed = tokens.filter((t) => t.type === 'remove').map((t) => t.text).join('');
    const added = tokens.filter((t) => t.type === 'add').map((t) => t.text).join('');
    expect(removed).toContain('简洁语言');
    expect(removed).toContain('Python');
    expect(added).toContain('结构化表格');
    expect(added).toContain('Rust');
  });

  it('pairs modified lines and tracks added/removed lines and char stats', () => {
    const base = ['你是资深工程师。', '请给出 3 条建议。', '禁止使用空话。'].join('\n');
    const mod = [
      '你是首席系统架构师。',
      '请给出 5 条可执行建议。',
      '禁止使用空话。',
      '最后附上复杂度表格。',
    ].join('\n');

    const diff = computePromptDiff(base, mod);
    expect(diff.hasChanges).toBe(true);
    expect(diff.stats.modifiedLines).toBe(2);
    expect(diff.stats.addedLines).toBe(1);
    expect(diff.stats.unchangedLines).toBe(1);
    expect(diff.stats.addedChars).toBeGreaterThan(0);
    expect(diff.stats.removedChars).toBeGreaterThan(0);

    const modifyLine = diff.lines.find((l) => l.type === 'modify');
    expect(modifyLine?.tokens?.some((t) => t.type === 'add')).toBe(true);
    expect(modifyLine?.tokens?.some((t) => t.type === 'remove')).toBe(true);
  });
});

describe('Local Fork Repository (My Forks) persistence & JSON export', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves, updates, deletes forks and exports structured JSON backup', () => {
    const fork1 = savePromptFork({
      sourcePromptId: 12,
      sourceTitle: '代码审查专家',
      sourceCategory: 'Dev',
      sourceContent: '审查 {{代码}}',
      title: '代码审查专家 (安全增强版)',
      content: '从安全与并发角度审查 {{代码}}',
      note: 'A/B 竞技场采纳 B 版',
      temperature: 0.2,
      enableThinking: true,
    });

    expect(fork1.id).toMatch(/^fork_/);
    expect(readPromptForks()).toHaveLength(1);

    // Upsert by id
    const updated = savePromptFork({
      id: fork1.id,
      sourcePromptId: 12,
      sourceTitle: '代码审查专家',
      sourceCategory: 'Dev',
      sourceContent: '审查 {{代码}}',
      title: '代码审查专家 v2',
      content: '深度审查 {{代码}} 并给出修复补丁',
    });
    expect(updated.id).toBe(fork1.id);
    expect(readPromptForks()).toHaveLength(1);
    expect(readPromptForks()[0].title).toBe('代码审查专家 v2');

    // Export JSON
    const exported = JSON.parse(exportPromptForksJson(readPromptForks()));
    expect(exported.schema).toBe('devlog.prompt_forks.v1');
    expect(exported.count).toBe(1);
    expect(exported.forks[0].title).toBe('代码审查专家 v2');

    // Delete
    const afterDelete = deletePromptFork(fork1.id);
    expect(afterDelete).toHaveLength(0);
    expect(readPromptForks()).toHaveLength(0);
  });

  it('recovers cleanly from corrupted localStorage data', () => {
    localStorage.setItem(PROMPT_FORKS_STORAGE_KEY, '{bad-json');
    expect(readPromptForks()).toEqual([]);
  });
});

describe('A/B Arena stream telemetry calculator', () => {
  it('computes TTFT, elapsed seconds, output chars, and chars/sec accurately', () => {
    const idle = calculateStreamTelemetry({
      startedAtMs: null,
      firstTokenAtMs: null,
      endedAtMs: null,
      nowMs: 1000,
      outputChars: 0,
    });
    expect(idle).toEqual({
      ttftMs: null,
      elapsedSeconds: 0,
      outputChars: 0,
      charsPerSecond: 0,
    });

    const completed = calculateStreamTelemetry({
      startedAtMs: 1000,
      firstTokenAtMs: 1420,
      endedAtMs: 3420,
      nowMs: 4000,
      outputChars: 240,
    });
    expect(completed.ttftMs).toBe(420);
    expect(completed.elapsedSeconds).toBe(2.42);
    expect(completed.outputChars).toBe(240);
    expect(completed.charsPerSecond).toBe(120);
  });
});

describe('Multi-language SDK Code Generator (Python / TS / LangChain / cURL)', () => {
  const baseOptions = {
    title: '架构评审助手',
    rawTemplate:
      '你是架构师，请评审【系统名称】在 {{并发量}} 场景下的瓶颈，返回 JSON：{"risk": "high"}',
    filledPrompt:
      '你是架构师，请评审支付网关在 50k QPS 场景下的瓶颈，返回 JSON：{"risk": "high"}',
    variables: {
      系统名称: '支付网关',
      并发量: '50k QPS',
    },
    inputText: "检查 'Redis' 连接池与 \"\"\"超时\"\"\" 配置",
    temperature: 0.2,
    enableThinking: true,
    maxTokens: 1800,
  };

  it('generates all 4 languages with temperature, thinking flag, and env-only credentials', () => {
    const all = generateAllPromptSdkCodes(baseOptions);
    expect(Object.keys(all)).toEqual(['python', 'typescript', 'langchain', 'curl']);

    // Python AsyncOpenAI
    expect(all.python.code).toContain('from openai import AsyncOpenAI');
    expect(all.python.code).toContain('temperature=0.2');
    expect(all.python.code).toContain('stream=True');
    expect(all.python.code).toContain('extra_body={"thinking": {"type": "enabled"}}');
    expect(all.python.code).toContain('OPENAI_API_KEY');
    expect(all.python.code).toContain('支付网关');
    expect(all.python.code).toContain('\\"\\"\\"超时\\"\\"\\"');

    // TypeScript fetch SSE
    expect(all.typescript.code).toContain('fetch(');
    expect(all.typescript.code).toContain('getReader()');
    expect(all.typescript.code).toContain('"temperature": 0.2');
    expect(all.typescript.code).toContain('"thinking"');
    expect(all.typescript.code).toContain('reasoning_content');

    // LangChain ChatPromptTemplate: converts variables to safe slots & escapes literal JSON braces
    expect(all.langchain.code).toContain('ChatPromptTemplate.from_messages');
    expect(all.langchain.code).toContain('StrOutputParser()');
    expect(all.langchain.code).toContain('{var_1}');
    expect(all.langchain.code).toContain('{var_2}');
    expect(all.langchain.code).toContain('{{"risk": "high"}}');
    expect(all.langchain.code).toContain('"var_1": "支付网关"');
    expect(all.langchain.code).toContain('"var_2": "50k QPS"');
    expect(all.langchain.code).toContain('"user_input"');

    // cURL: POSIX single-quote safe escaping
    expect(all.curl.code).toContain('curl -N -sS');
    expect(all.curl.code).toContain('OPENAI_API_KEY');
    expect(all.curl.code).toContain(`'\\''Redis'\\''`);
  });

  it('omits thinking payload and emits single user message when thinking=false and inputText is empty', () => {
    const py = generatePromptSdkCode('python', {
      rawTemplate: 'Hello {{name}}',
      filledPrompt: 'Hello World',
      variables: { name: 'World' },
      temperature: 0.7,
      enableThinking: false,
    });
    expect(py.code).not.toContain('extra_body');
    expect(py.code).toContain('"role": "user"');
    expect(py.code).not.toContain('"role": "system"');

    const lc = generatePromptSdkCode('langchain', {
      rawTemplate: 'Hello {{name}}',
      filledPrompt: 'Hello World',
      variables: { name: 'World' },
      temperature: 0.7,
      enableThinking: false,
    });
    expect(lc.code).toContain('("human", """Hello {name}""")');
    expect(lc.code).toContain('"name": "World"');
    expect(lc.code).not.toContain('extra_body');
  });
});
