/**
 * Prompt 生产级多语言 SDK 代码一键生成器
 *
 * 基于当前变量填槽结果、补充输入、Temperature 与 Thinking 开关，
 * 零依赖生成可直接复制到生产项目的 4 种代码模板：
 * - Python (`AsyncOpenAI` 异步流式)
 * - TypeScript (`fetch` SSE 流式)
 * - LangChain (`ChatPromptTemplate` 带变量槽位)
 * - cURL (POSIX-safe SSE 命令行)
 */
import {
  extractPromptVariables,
  normalizePromptContent,
  splitPromptHighlightTokens,
} from './promptTemplates';

export type PromptCodeGenLanguage = 'python' | 'typescript' | 'langchain' | 'curl';

export interface PromptCodeGenOptions {
  title?: string;
  /** 原始 Prompt 模板（保留变量占位符，LangChain 使用） */
  rawTemplate: string;
  /** 变量填槽后的最终 Prompt（Python / TypeScript / cURL 使用） */
  filledPrompt: string;
  /** 当前变量键值映射 */
  variables?: Record<string, string>;
  /** 补充测试输入（非空时将主模板作为 system 消息、补充输入作为 user 消息） */
  inputText?: string;
  /** 采样温度（0.0 - 2.0） */
  temperature: number;
  /** 是否开启深度思考 */
  enableThinking: boolean;
  /** 最大输出 Token */
  maxTokens?: number;
  /** 模型标识占位 */
  model?: string;
  /** 兼容 OpenAI 协议的 Base URL 占位 */
  baseUrl?: string;
}

export interface PromptCodeGenResult {
  language: PromptCodeGenLanguage;
  label: string;
  shortLabel: string;
  filename: string;
  installHint: string;
  code: string;
}

const DEFAULT_MODEL = 'deepseek-chat';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

const clampTemp = (val: number): number => {
  if (!Number.isFinite(val)) return 0.7;
  return Math.round(Math.min(2, Math.max(0, val)) * 100) / 100;
};

const buildMessages = (
  filledPrompt: string,
  inputText?: string,
): Array<{ role: 'system' | 'user'; content: string }> => {
  const base = normalizePromptContent(filledPrompt).trim();
  const extra = (inputText || '').trim();
  if (extra) {
    return [
      { role: 'system', content: base },
      { role: 'user', content: extra },
    ];
  }
  return [{ role: 'user', content: base }];
};

/** 将任意文本编码为合法且可读的 Python 三引号字符串字面量 */
const toPythonTripleQuoted = (text: string): string => {
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/"""/g, '\\"\\"\\"');
  // 防止末尾双引号紧贴结束三引号导致语法歧义
  const safeTail = escaped.endsWith('"') ? `${escaped.slice(0, -1)}\\"` : escaped;
  return `"""${safeTail}"""`;
};

/** 将任意字符串安全转义为单引号 POSIX shell 字面量内容 */
const toShellSingleQuoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** 将中文/任意变量键转换为合法的 Python/LangChain 标识符，避免冲突 */
const buildLangChainVarMap = (rawTemplate: string): {
  convertedTemplate: string;
  varEntries: Array<{ originalKey: string; safeName: string }>;
} => {
  const normalized = normalizePromptContent(rawTemplate);
  const vars = extractPromptVariables(normalized);
  const used = new Set<string>();
  const keyToSafe = new Map<string, string>();
  const varEntries: Array<{ originalKey: string; safeName: string }> = [];

  vars.forEach((v, idx) => {
    const asciiCandidate = v.key
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, '_$1');
    let safeName = asciiCandidate || `var_${idx + 1}`;
    let counter = 2;
    while (used.has(safeName)) {
      safeName = `${asciiCandidate || 'var'}_${counter}`;
      counter += 1;
    }
    used.add(safeName);
    keyToSafe.set(v.key, safeName);
    varEntries.push({ originalKey: v.key, safeName });
  });

  // 将所有已识别变量替换为 LangChain `{safeName}`，同时将非变量普通花括号转义为 `{{` / `}}`
  const segments = splitPromptHighlightTokens(normalized);
  const convertedTemplate = segments
    .map((seg) => {
      if (seg.type === 'variable' && seg.key) {
        const safe = keyToSafe.get(seg.key);
        if (safe) return `{${safe}}`;
      }
      return seg.text.replace(/\{/g, '{{').replace(/\}/g, '}}');
    })
    .join('');

  return { convertedTemplate, varEntries };
};

export const generatePythonAsyncOpenAICode = (options: PromptCodeGenOptions): string => {
  const temperature = clampTemp(options.temperature);
  const maxTokens = options.maxTokens ?? 1800;
  const model = options.model || DEFAULT_MODEL;
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const messages = buildMessages(options.filledPrompt, options.inputText);
  const titleComment = options.title ? `# Prompt: ${options.title.replace(/\r?\n/g, ' ')}\n` : '';

  const messagesPy = messages
    .map(
      (m) =>
        `    {\n        "role": "${m.role}",\n        "content": ${toPythonTripleQuoted(m.content)},\n    },`,
    )
    .join('\n');

  const extraBodyLine = options.enableThinking
    ? '        extra_body={"thinking": {"type": "enabled"}},\n'
    : '';

  const reasoningBlock = options.enableThinking
    ? `        reasoning = getattr(delta, "reasoning_content", None)
        if reasoning:
            print(reasoning, end="", flush=True)
`
    : '';

  return `${titleComment}import asyncio
import os
from openai import AsyncOpenAI

client = AsyncOpenAI(
    api_key=os.environ.get("OPENAI_API_KEY", ""),
    base_url=os.environ.get("OPENAI_BASE_URL", "${baseUrl}"),
)

MESSAGES = [
${messagesPy}
]


async def main() -> None:
    stream = await client.chat.completions.create(
        model=os.environ.get("OPENAI_MODEL", "${model}"),
        messages=MESSAGES,
        temperature=${temperature},
        max_tokens=${maxTokens},
        stream=True,
${extraBodyLine}    )

    async for chunk in stream:
        if not chunk.choices:
            continue
        delta = chunk.choices[0].delta
${reasoningBlock}        if delta.content:
            print(delta.content, end="", flush=True)
    print()


if __name__ == "__main__":
    asyncio.run(main())
`;
};

export const generateTypeScriptFetchSseCode = (options: PromptCodeGenOptions): string => {
  const temperature = clampTemp(options.temperature);
  const maxTokens = options.maxTokens ?? 1800;
  const model = options.model || DEFAULT_MODEL;
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const messages = buildMessages(options.filledPrompt, options.inputText);
  const titleComment = options.title ? `// Prompt: ${options.title.replace(/\r?\n/g, ' ')}\n` : '';

  const payloadObj: Record<string, unknown> = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true,
  };
  if (options.enableThinking) {
    payloadObj.thinking = { type: 'enabled' };
  }

  const payloadJson = JSON.stringify(payloadObj, null, 2);

  return `${titleComment}const BASE_URL = process.env.OPENAI_BASE_URL ?? ${JSON.stringify(baseUrl)};
const API_KEY = process.env.OPENAI_API_KEY ?? '';

const payload = ${payloadJson};

export async function runPromptStream(
  onDelta: (chunk: string, kind: 'reasoning' | 'text') => void,
): Promise<void> {
  const response = await fetch(\`\${BASE_URL}/chat/completions\`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: \`Bearer \${API_KEY}\`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok || !response.body) {
    throw new Error(\`Request failed: \${response.status} \${await response.text()}\`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split(/\\r?\\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') return;

      const parsed = JSON.parse(data);
      const delta = parsed?.choices?.[0]?.delta;
      if (delta?.reasoning_content) onDelta(delta.reasoning_content, 'reasoning');
      if (delta?.content) onDelta(delta.content, 'text');
    }
  }
}

runPromptStream((chunk) => process.stdout.write(chunk)).catch(console.error);
`;
};

export const generateLangChainCode = (options: PromptCodeGenOptions): string => {
  const temperature = clampTemp(options.temperature);
  const maxTokens = options.maxTokens ?? 1800;
  const model = options.model || DEFAULT_MODEL;
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const titleComment = options.title ? `# Prompt: ${options.title.replace(/\r?\n/g, ' ')}\n` : '';
  const { convertedTemplate, varEntries } = buildLangChainVarMap(
    options.rawTemplate || options.filledPrompt,
  );
  const extraInput = (options.inputText || '').trim();
  const vars = options.variables || {};

  const messageTuples = extraInput
    ? `    ("system", ${toPythonTripleQuoted(convertedTemplate)}),\n    ("human", "{user_input}"),`
    : `    ("human", ${toPythonTripleQuoted(convertedTemplate)}),`;

  const invokePairs: string[] = varEntries.map(({ originalKey, safeName }) => {
    const val = (vars[originalKey] || '').trim() || `<填写 ${originalKey}>`;
    const comment = originalKey !== safeName ? `  # 原变量: ${originalKey}` : '';
    return `    ${JSON.stringify(safeName)}: ${JSON.stringify(val)},${comment}`;
  });
  if (extraInput) {
    invokePairs.push(`    "user_input": ${JSON.stringify(extraInput)},`);
  }

  const invokeDictBody = invokePairs.length > 0 ? `\n${invokePairs.join('\n')}\n` : '';
  const extraBodyArg = options.enableThinking
    ? '    extra_body={"thinking": {"type": "enabled"}},\n'
    : '';

  return `${titleComment}import asyncio
import os
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

prompt = ChatPromptTemplate.from_messages([
${messageTuples}
])

llm = ChatOpenAI(
    model=os.environ.get("OPENAI_MODEL", "${model}"),
    api_key=os.environ.get("OPENAI_API_KEY", ""),
    base_url=os.environ.get("OPENAI_BASE_URL", "${baseUrl}"),
    temperature=${temperature},
    max_tokens=${maxTokens},
${extraBodyArg})

chain = prompt | llm | StrOutputParser()


async def main() -> None:
    inputs = {${invokeDictBody}}
    async for chunk in chain.astream(inputs):
        print(chunk, end="", flush=True)
    print()


if __name__ == "__main__":
    asyncio.run(main())
`;
};

export const generateCurlCode = (options: PromptCodeGenOptions): string => {
  const temperature = clampTemp(options.temperature);
  const maxTokens = options.maxTokens ?? 1800;
  const model = options.model || DEFAULT_MODEL;
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const messages = buildMessages(options.filledPrompt, options.inputText);

  const payloadObj: Record<string, unknown> = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true,
  };
  if (options.enableThinking) {
    payloadObj.thinking = { type: 'enabled' };
  }

  const payloadJson = JSON.stringify(payloadObj, null, 2);
  return `curl -N -sS "\${OPENAI_BASE_URL:-${baseUrl}}/chat/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer \${OPENAI_API_KEY}" \\
  -d ${toShellSingleQuoted(payloadJson)}
`;
};

export const PROMPT_CODEGEN_META: Record<
  PromptCodeGenLanguage,
  { label: string; shortLabel: string; filename: string; installHint: string }
> = {
  python: {
    label: 'Python (AsyncOpenAI)',
    shortLabel: 'Python',
    filename: 'run_prompt.py',
    installHint: 'pip install openai>=1.0.0',
  },
  typescript: {
    label: 'TypeScript (fetch SSE)',
    shortLabel: 'TypeScript',
    filename: 'runPrompt.ts',
    installHint: 'Node.js 18+ / 现代浏览器零依赖原生 fetch',
  },
  langchain: {
    label: 'LangChain (ChatPromptTemplate)',
    shortLabel: 'LangChain',
    filename: 'prompt_chain.py',
    installHint: 'pip install langchain-core langchain-openai',
  },
  curl: {
    label: 'cURL (SSE Stream)',
    shortLabel: 'cURL',
    filename: 'run_prompt.sh',
    installHint: 'export OPENAI_API_KEY="sk-..." 后直接终端运行',
  },
};

export const generatePromptSdkCode = (
  language: PromptCodeGenLanguage,
  options: PromptCodeGenOptions,
): PromptCodeGenResult => {
  const meta = PROMPT_CODEGEN_META[language];
  let code = '';
  switch (language) {
    case 'python':
      code = generatePythonAsyncOpenAICode(options);
      break;
    case 'typescript':
      code = generateTypeScriptFetchSseCode(options);
      break;
    case 'langchain':
      code = generateLangChainCode(options);
      break;
    case 'curl':
      code = generateCurlCode(options);
      break;
  }
  return {
    language,
    ...meta,
    code,
  };
};

export const generateAllPromptSdkCodes = (
  options: PromptCodeGenOptions,
): Record<PromptCodeGenLanguage, PromptCodeGenResult> => ({
  python: generatePromptSdkCode('python', options),
  typescript: generatePromptSdkCode('typescript', options),
  langchain: generatePromptSdkCode('langchain', options),
  curl: generatePromptSdkCode('curl', options),
});
