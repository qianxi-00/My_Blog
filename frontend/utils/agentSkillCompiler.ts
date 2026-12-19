/**
 * 2026 Agent 工程规则一键编译器
 *
 * 将任意 Prompt（连同已填变量默认值、分类、标签与标题）零延迟编译为 4 大现代 Coding/Research Agent 标准规范：
 * 1. `SKILL.md`（Claude Code / Codex / Antigravity 标准 Agent Skill 包）
 * 2. `.cursor/rules/<slug>.mdc`（Cursor Rules MDC 规范）
 * 3. `CLAUDE.md` / `AGENTS.md` 模块化约定片段
 * 4. `mcp-prompt.json`（Model Context Protocol `prompts/list` & `prompts/get` JSON 定义）
 *
 * 并提供 `compilePromptPlaybookBundle(prompts)` 将当前筛选/收藏/派生提示词批量导出为
 * 《2026 团队 AI Agent 提示词与技能手册 (.md)》与结构化 `.json` 资产包。
 */
import {
  PromptTemplateVariable,
  extractPromptVariables,
  fillPromptTemplate,
  normalizePromptContent,
  stripMarkdownForPreview,
} from './promptTemplates';

export type AgentSkillFormat = 'skill_md' | 'cursor_mdc' | 'agents_md' | 'mcp_prompt';

export interface AgentSkillCompileInput {
  id?: number | string;
  title: string;
  description?: string;
  category?: string;
  tags?: string[];
  /** 原始 Prompt 模板（保留 `{{var}}` / `【变量】` 等占位符） */
  rawTemplate: string;
  /** 可选的预填充 Prompt 正文 */
  filledPrompt?: string;
  /** 用户当前已填写的变量默认值映射 */
  variables?: Record<string, string>;
  /** 可选补充上下文/测试输入 */
  inputText?: string;
  /** 可选来源标注 */
  source?: string;
  /** 可选自定义 Cursor `.mdc` globs */
  globs?: string[];
  /** 是否在正文指令中直接嵌入已填写的变量值（默认 false，保留占位符并在契约表中列出默认值） */
  useFilledBody?: boolean;
}

export interface CompiledAgentSkillArtifact {
  format: AgentSkillFormat;
  label: string;
  shortLabel: string;
  slug: string;
  filename: string;
  targetPath: string;
  mimeType: string;
  installHint: string;
  variableCount: number;
  filledVariableCount: number;
  content: string;
}

export interface McpPromptArgument {
  name: string;
  description: string;
  required: boolean;
}

export interface PlaybookPromptItem {
  id?: number | string;
  title: string;
  description?: string;
  category?: string;
  content: string;
  tags?: string[];
  variables?: Record<string, string>;
  source?: string;
  useCount?: number;
  likeCount?: number;
  isFork?: boolean;
  forkNote?: string;
}

export interface PlaybookBundleOptions {
  scopeLabel?: string;
  searchTerm?: string;
  generatedAt?: string;
}

export interface CompiledPlaybookBundle {
  title: string;
  scopeLabel: string;
  generatedAt: string;
  count: number;
  totalVariables: number;
  categories: string[];
  filenameMd: string;
  filenameJson: string;
  markdown: string;
  json: string;
}

export const AGENT_SKILL_FORMATS: Array<{
  key: AgentSkillFormat;
  label: string;
  shortLabel: string;
  badge: string;
}> = [
  { key: 'skill_md', label: 'SKILL.md (Agent Skill)', shortLabel: 'SKILL.md', badge: 'Claude / Codex / AGY' },
  { key: 'cursor_mdc', label: '.cursor/rules/*.mdc', shortLabel: 'Cursor MDC', badge: 'Cursor Rules' },
  { key: 'agents_md', label: 'AGENTS.md / CLAUDE.md', shortLabel: 'AGENTS.md', badge: 'Repo 规则片段' },
  { key: 'mcp_prompt', label: 'mcp-prompt.json', shortLabel: 'MCP JSON', badge: 'MCP prompts/*' },
];

const CATEGORY_LABELS: Record<string, string> = {
  Dev: '开发工程',
  Writing: '写作表达',
  Business: '商业产品',
  Academic: '学术科研',
  Thinking: '思维框架',
  Growth: '个人成长',
  Other: '其他场景',
};

const CATEGORY_DEFAULT_GLOBS: Record<string, string[]> = {
  Dev: ['**/*.ts', '**/*.tsx', '**/*.py', '**/*.go', '**/*.rs'],
  Academic: ['**/*.md', '**/*.tex', '**/*.bib', '**/*.ipynb'],
  Writing: ['**/*.md', '**/*.mdx', '**/*.txt'],
  Business: ['**/*.md', '**/*.mdx', '**/*.json', '**/*.yaml'],
  Thinking: ['**/*.md'],
  Growth: ['**/*.md'],
  Other: ['**/*'],
};

const CATEGORY_TRIGGER_HINTS: Record<string, string> = {
  Dev: '当用户进行架构设计、代码审查、性能优化、调试或工程重构任务时触发。',
  Academic: '当用户进行论文研读、实验设计、公式推导或学术写作评审时触发。',
  Writing: '当用户撰写技术文档、长文结构化改写或编辑润色时触发。',
  Business: '当用户进行产品需求拆解、商业分析、方案对比或 PRD 评审时触发。',
  Thinking: '当用户需要第一性原理拆解、系统性决策推演或复杂问题建模时触发。',
  Growth: '当用户制定学习路径、复盘总结或个人能力提升计划时触发。',
  Other: '当用户的任务与本技能的核心主题或输入变量契约高度匹配时触发。',
};

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;

/** 轻量级确定性 FNV-1a 短哈希，避免纯中文标题退化为相同 slug */
const shortStableHash = (input: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).slice(0, 6).padStart(4, '0');
};

/** 清理单行文本（移除控制字符并折叠空白与换行） */
const sanitizeSingleLine = (raw?: string | null, maxLen = 280): string => {
  if (!raw) return '';
  return String(raw)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
};

/**
 * 将任意字符串转义为绝对安全的 YAML 1.2 双引号标量。
 * 防止冒号、井号、引号、反斜杠、换行或 `\n---\n` 注入破坏 YAML Frontmatter 结构。
 */
export const escapeYamlDoubleQuoted = (raw?: string | null, maxLen = 280): string => {
  const singleLine = sanitizeSingleLine(raw, maxLen);
  const escaped = singleLine.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
};

/** 清理 Markdown 表格单元格内容，避免 `|` 或换行破坏表格结构 */
const escapeMdTableCell = (raw?: string | null, maxLen = 140): string => {
  const clean = sanitizeSingleLine(raw, maxLen);
  if (!clean) return '—';
  return clean.replace(/\|/g, '\\|');
};

/**
 * 将任意中英文标题稳定编译为符合 Agent Skill / Cursor MDC / MCP 规范的 kebab-case ASCII slug。
 * 输出恒满足 `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`。
 */
export const toKebabSlug = (
  title?: string | null,
  fallbackId?: number | string,
  category?: string,
): string => {
  const rawTitle = sanitizeSingleLine(title, 160);
  const normalized = rawTitle
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const asciiSlug = normalized
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

  const hasNonAscii = /[^\x00-\x7f]/.test(rawTitle);
  const idPart =
    fallbackId !== undefined && fallbackId !== null
      ? String(fallbackId)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '')
          .slice(0, 12)
      : '';
  const catPrefix = (category || 'prompt')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'prompt';

  let candidate = '';
  if (asciiSlug && !hasNonAscii) {
    candidate = asciiSlug.slice(0, 48).replace(/-+$/g, '');
  } else if (asciiSlug && hasNonAscii) {
    const suffix = idPart || shortStableHash(rawTitle);
    const head = asciiSlug.slice(0, 34).replace(/-+$/g, '');
    candidate = `${head}-${suffix}`;
  } else {
    const suffix = idPart || shortStableHash(rawTitle || catPrefix);
    candidate = `${catPrefix}-skill-${suffix}`;
  }

  const finalSlug = candidate
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');

  return finalSlug || 'agent-prompt-skill';
};

export const inferCursorGlobs = (category?: string, customGlobs?: string[]): string[] => {
  const source =
    Array.isArray(customGlobs) && customGlobs.length > 0
      ? customGlobs
      : CATEGORY_DEFAULT_GLOBS[category || ''] || CATEGORY_DEFAULT_GLOBS.Other;

  const cleaned = source
    .map((item) => sanitizeSingleLine(item, 80).replace(/["']/g, ''))
    .filter(Boolean);

  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : ['**/*'];
};

interface PreparedSkillContext {
  slug: string;
  title: string;
  category: string;
  categoryLabel: string;
  description: string;
  tags: string[];
  rawTemplate: string;
  filledBody: string;
  effectiveBody: string;
  variables: PromptTemplateVariable[];
  varDefaults: Record<string, string>;
  filledVariableCount: number;
  inputText: string;
  source: string;
  globs: string[];
}

const prepareSkillContext = (input: AgentSkillCompileInput): PreparedSkillContext => {
  const title = sanitizeSingleLine(input.title, 120) || '未命名 Agent 提示词技能';
  const category = sanitizeSingleLine(input.category, 32) || 'Other';
  const categoryLabel = CATEGORY_LABELS[category] || category;
  const rawTemplate = normalizePromptContent(input.rawTemplate).trim();
  const varDefaults: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.variables || {})) {
    const key = k.trim();
    if (key && typeof v === 'string' && v.trim().length > 0) {
      varDefaults[key] = v.trim();
    }
  }

  const variables = extractPromptVariables(rawTemplate);
  const filledVariableCount = variables.filter((v) => Boolean(varDefaults[v.key])).length;
  const filledBody = (
    input.filledPrompt !== undefined
      ? normalizePromptContent(input.filledPrompt)
      : fillPromptTemplate(rawTemplate, varDefaults)
  ).trim();
  const effectiveBody =
    input.useFilledBody && filledVariableCount > 0 ? filledBody : rawTemplate || filledBody;

  const cleanDesc = sanitizeSingleLine(stripMarkdownForPreview(input.description || ''), 240);
  const fallbackDesc =
    sanitizeSingleLine(stripMarkdownForPreview(rawTemplate), 160) ||
    `${categoryLabel}领域的结构化 Agent 提示词技能：${title}`;
  const description = cleanDesc || fallbackDesc;

  const rawTags = Array.isArray(input.tags) ? input.tags : [];
  const normalizedTags = Array.from(
    new Set(
      [categoryLabel, category !== 'Other' ? category.toLowerCase() : '', ...rawTags]
        .map((t) => sanitizeSingleLine(t, 40))
        .filter(Boolean),
    ),
  );

  return {
    slug: toKebabSlug(title, input.id, category),
    title,
    category,
    categoryLabel,
    description,
    tags: normalizedTags,
    rawTemplate,
    filledBody,
    effectiveBody,
    variables,
    varDefaults,
    filledVariableCount,
    inputText: (input.inputText || '').trim(),
    source: sanitizeSingleLine(input.source, 60) || 'DevLog Prompt Workbench',
    globs: inferCursorGlobs(category, input.globs),
  };
};

const renderVariableContractMarkdown = (ctx: PreparedSkillContext): string => {
  if (ctx.variables.length === 0) {
    return '本技能无需额外模板变量，可直接加载执行。';
  }
  const rows = ctx.variables.map((v) => {
    const defVal = ctx.varDefaults[v.key] || '';
    return `| \`${escapeMdTableCell(v.key, 60)}\` | \`${escapeMdTableCell(v.rawToken, 60)}\` | 是 | ${escapeMdTableCell(defVal, 100)} | ${v.occurrences} |`;
  });
  return [
    '| 变量名 | 原始占位符 | 必填 | 当前默认值 / 示例 | 出现次数 |',
    '| --- | --- | :---: | --- | :---: |',
    ...rows,
  ].join('\n');
};

/**
 * 1. 编译为 Claude Code / Codex / Antigravity 标准 `SKILL.md`
 */
export const compileToSkillMd = (input: AgentSkillCompileInput): CompiledAgentSkillArtifact => {
  const ctx = prepareSkillContext(input);
  const triggerHint =
    CATEGORY_TRIGGER_HINTS[ctx.category] || CATEGORY_TRIGGER_HINTS.Other;

  const tagYamlBlock =
    ctx.tags.length > 0
      ? `tags:\n${ctx.tags.map((t) => `  - ${escapeYamlDoubleQuoted(t, 48)}`).join('\n')}`
      : 'tags: []';

  const sections: string[] = [
    '---',
    `name: ${ctx.slug}`,
    `description: ${escapeYamlDoubleQuoted(ctx.description, 260)}`,
    `category: ${escapeYamlDoubleQuoted(ctx.category, 40)}`,
    tagYamlBlock,
    '---',
    '',
    `# ${ctx.title}`,
    '',
    '## 触发场景 (When to Use)',
    '',
    `- **核心用途**：${ctx.description}`,
    `- **适用领域**：${ctx.categoryLabel}（\`${ctx.category}\`）`,
    `- **推荐触发时机**：${triggerHint}`,
    '',
    '## 输入变量契约 (Input Variables)',
    '',
    renderVariableContractMarkdown(ctx),
    '',
    '## 正文指令与输出约束 (Instructions)',
    '',
    ctx.effectiveBody || '（待补充正文指令）',
  ];

  if (ctx.inputText) {
    sections.push('', '## 默认补充上下文 (Default Context)', '', ctx.inputText);
  }

  sections.push(
    '',
    '## 执行与输出护栏 (Guardrails)',
    '',
    '- 执行前确认所有必填输入变量已清晰界定；若有缺失或歧义，先向用户澄清再输出。',
    '- 严禁编造未经验证的事实、API 签名、性能指标或凭据信息；不确定的结论须显式标注待核实。',
    '- 输出应保持结构化、可直接落地，并遵守当前工作区的编码规范与安全红线。',
    '',
  );

  return {
    format: 'skill_md',
    label: 'SKILL.md (Claude Code / Codex / Antigravity)',
    shortLabel: 'SKILL.md',
    slug: ctx.slug,
    filename: 'SKILL.md',
    targetPath: `.agents/skills/${ctx.slug}/SKILL.md`,
    mimeType: 'text/markdown;charset=utf-8',
    installHint: `放置于 .claude/skills/${ctx.slug}/SKILL.md 或 .agents/skills/${ctx.slug}/SKILL.md`,
    variableCount: ctx.variables.length,
    filledVariableCount: ctx.filledVariableCount,
    content: sections.join('\n'),
  };
};

/**
 * 2. 编译为 Cursor Rules `.cursor/rules/<slug>.mdc`
 */
export const compileToCursorMdc = (input: AgentSkillCompileInput): CompiledAgentSkillArtifact => {
  const ctx = prepareSkillContext(input);
  const globsText = ctx.globs.join(', ');

  const lines: string[] = [
    '---',
    `description: ${escapeYamlDoubleQuoted(`${ctx.title} — ${ctx.description}`, 260)}`,
    `globs: ${escapeYamlDoubleQuoted(globsText, 240)}`,
    'alwaysApply: false',
    '---',
    '',
    `# ${ctx.title}`,
    '',
    `> 分类：${ctx.categoryLabel} · 规则标识：\`${ctx.slug}\` · 来源：${ctx.source}`,
    '',
  ];

  if (ctx.variables.length > 0) {
    lines.push('## 变量参数约定', '');
    for (const v of ctx.variables) {
      const defVal = ctx.varDefaults[v.key];
      lines.push(
        defVal
          ? `- \`${v.key}\`（占位符 \`${v.rawToken}\`）：当前默认值为「${sanitizeSingleLine(defVal, 120)}」`
          : `- \`${v.key}\`（占位符 \`${v.rawToken}\`）：执行前由调用方提供具体上下文`,
      );
    }
    lines.push('');
  }

  lines.push('## 结构化执行规则', '', ctx.effectiveBody || '（待补充规则正文）');

  if (ctx.inputText) {
    lines.push('', '## 参考上下文', '', ctx.inputText);
  }

  lines.push(
    '',
    '## 落地检查清单',
    '',
    '- [ ] 已对齐当前仓库既有代码风格与目录约定',
    '- [ ] 未引入硬编码密钥、IP 或未验证的外部假设',
    '- [ ] 变更后提供可复现的验证步骤或测试命令',
    '',
  );

  return {
    format: 'cursor_mdc',
    label: 'Cursor Rules (.cursor/rules/*.mdc)',
    shortLabel: 'Cursor MDC',
    slug: ctx.slug,
    filename: `${ctx.slug}.mdc`,
    targetPath: `.cursor/rules/${ctx.slug}.mdc`,
    mimeType: 'text/markdown;charset=utf-8',
    installHint: `保存至项目根目录 .cursor/rules/${ctx.slug}.mdc，Cursor 按 globs 自动加载`,
    variableCount: ctx.variables.length,
    filledVariableCount: ctx.filledVariableCount,
    content: lines.join('\n'),
  };
};

/**
 * 3. 编译为 `CLAUDE.md` / `AGENTS.md` 模块化约定片段
 */
export const compileToAgentsMd = (input: AgentSkillCompileInput): CompiledAgentSkillArtifact => {
  const ctx = prepareSkillContext(input);
  const varSummary =
    ctx.variables.length > 0
      ? ctx.variables
          .map((v) => {
            const defVal = ctx.varDefaults[v.key];
            return defVal ? `\`${v.key}\`（默认：${sanitizeSingleLine(defVal, 60)}）` : `\`${v.key}\``;
          })
          .join('、')
      : '无必填变量（即用型）';

  const lines: string[] = [
    `<!-- agent-skill:${ctx.slug}:begin -->`,
    `## Agent 专项约定：${ctx.title} (\`${ctx.slug}\`)`,
    '',
    `- **适用场景**：${ctx.description}`,
    `- **领域分类**：${ctx.categoryLabel}（标签：${ctx.tags.join(' / ') || '通用'}）`,
    `- **输入槽位**：${varSummary}`,
    '',
    '### 执行规范',
    '',
    ctx.effectiveBody || '（待补充执行规范）',
  ];

  if (ctx.inputText) {
    lines.push('', '### 附加约束 / 示例输入', '', ctx.inputText);
  }

  lines.push(
    '',
    '### 交付底线',
    '',
    '- 严格依据仓库实测证据与真实代码调用链作答，禁止凭记忆臆造 API 签名或路径。',
    '- 修改任何文件后执行最小闭环校验并贴出真实输出。',
    `<!-- agent-skill:${ctx.slug}:end -->`,
    '',
  );

  return {
    format: 'agents_md',
    label: 'CLAUDE.md / AGENTS.md 约定片段',
    shortLabel: 'AGENTS.md',
    slug: ctx.slug,
    filename: `AGENTS.${ctx.slug}.md`,
    targetPath: `AGENTS.md / CLAUDE.md (#${ctx.slug})`,
    mimeType: 'text/markdown;charset=utf-8',
    installHint: '直接粘贴追加至项目根目录 AGENTS.md 或 CLAUDE.md 中（含起止标记便于后续增量更新）',
    variableCount: ctx.variables.length,
    filledVariableCount: ctx.filledVariableCount,
    content: lines.join('\n'),
  };
};

/**
 * 4. 编译为 Model Context Protocol 标准 `mcp-prompt.json`（`prompts/list` & `prompts/get`）
 */
export const compileToMcpPromptJson = (
  input: AgentSkillCompileInput,
): CompiledAgentSkillArtifact => {
  const ctx = prepareSkillContext(input);

  const argumentsList: McpPromptArgument[] = ctx.variables.map((v) => {
    const defVal = ctx.varDefaults[v.key];
    const baseDesc = `模板占位符 ${v.rawToken}（出现 ${v.occurrences} 次）`;
    return {
      name: v.key,
      description: defVal
        ? `${baseDesc}；默认示例：${sanitizeSingleLine(defVal, 80)}`
        : baseDesc,
      required: true,
    };
  });

  const sampleArguments: Record<string, string> = {};
  for (const v of ctx.variables) {
    sampleArguments[v.key] = ctx.varDefaults[v.key] || `<请填写 ${v.key}>`;
  }

  const promptMessages: Array<{
    role: 'user' | 'assistant';
    content: { type: 'text'; text: string };
  }> = [
    {
      role: 'user',
      content: {
        type: 'text',
        text: ctx.filledBody || ctx.rawTemplate,
      },
    },
  ];
  if (ctx.inputText) {
    promptMessages.push({
      role: 'user',
      content: {
        type: 'text',
        text: `补充上下文：\n${ctx.inputText}`,
      },
    });
  }

  const listEntry = {
    name: ctx.slug,
    title: ctx.title,
    description: ctx.description,
    arguments: argumentsList,
  };

  const payload = {
    $schema: 'https://modelcontextprotocol.io/schemas/prompt/2025-03-26',
    protocolVersion: '2025-03-26',
    name: ctx.slug,
    title: ctx.title,
    description: ctx.description,
    arguments: argumentsList,
    methods: {
      'prompts/list': {
        prompts: [listEntry],
      },
      'prompts/get': {
        request: {
          jsonrpc: '2.0',
          id: 1,
          method: 'prompts/get',
          params: {
            name: ctx.slug,
            arguments: sampleArguments,
          },
        },
        result: {
          description: ctx.description,
          messages: promptMessages,
        },
      },
    },
    template: ctx.rawTemplate,
    metadata: {
      category: ctx.category,
      categoryLabel: ctx.categoryLabel,
      tags: ctx.tags,
      source: ctx.source,
    },
  };

  return {
    format: 'mcp_prompt',
    label: 'MCP Prompt JSON (prompts/list & prompts/get)',
    shortLabel: 'MCP JSON',
    slug: ctx.slug,
    filename: `${ctx.slug}.mcp-prompt.json`,
    targetPath: `mcp/prompts/${ctx.slug}.mcp-prompt.json`,
    mimeType: 'application/json;charset=utf-8',
    installHint: '可直接注册至 MCP Server 的 prompts/list 与 prompts/get 处理器，自动映射模板变量为 arguments',
    variableCount: ctx.variables.length,
    filledVariableCount: ctx.filledVariableCount,
    content: `${JSON.stringify(payload, null, 2)}\n`,
  };
};

export const compileAgentSkill = (
  format: AgentSkillFormat,
  input: AgentSkillCompileInput,
): CompiledAgentSkillArtifact => {
  switch (format) {
    case 'skill_md':
      return compileToSkillMd(input);
    case 'cursor_mdc':
      return compileToCursorMdc(input);
    case 'agents_md':
      return compileToAgentsMd(input);
    case 'mcp_prompt':
      return compileToMcpPromptJson(input);
  }
};

export const compileAllAgentSkills = (
  input: AgentSkillCompileInput,
): Record<AgentSkillFormat, CompiledAgentSkillArtifact> => ({
  skill_md: compileToSkillMd(input),
  cursor_mdc: compileToCursorMdc(input),
  agents_md: compileToAgentsMd(input),
  mcp_prompt: compileToMcpPromptJson(input),
});

/**
 * 将 `/prompts` 列表当前筛选结果、收藏集或本地 Fork 派生仓打包编译为：
 * - 《2026 团队 AI Agent 提示词与技能手册 (.md)》
 * - 结构化 `.json` 资产包（含每条目的 SKILL.md / Cursor MDC / MCP 定义）
 */
export const compilePromptPlaybookBundle = (
  prompts: PlaybookPromptItem[],
  options: PlaybookBundleOptions = {},
): CompiledPlaybookBundle => {
  const safeList = Array.isArray(prompts) ? prompts : [];
  const generatedAt = options.generatedAt || new Date().toISOString();
  const dateStamp = generatedAt.slice(0, 10).replace(/-/g, '') || '20260101';
  const scopeLabel = sanitizeSingleLine(options.scopeLabel || '当前筛选集', 60) || '当前筛选集';
  const searchTerm = sanitizeSingleLine(options.searchTerm || '', 80);
  const bundleTitle = '2026 团队 AI Agent 提示词与技能手册';

  const compiledItems = safeList.map((item, idx) => {
    const compileInput: AgentSkillCompileInput = {
      id: item.id ?? idx + 1,
      title: item.title,
      description: item.description,
      category: item.category,
      tags: item.tags,
      rawTemplate: item.content,
      variables: item.variables,
      source: item.source,
    };
    const skill = compileToSkillMd(compileInput);
    const mdc = compileToCursorMdc(compileInput);
    const mcp = compileToMcpPromptJson(compileInput);
    const vars = extractPromptVariables(normalizePromptContent(item.content));
    const cat = sanitizeSingleLine(item.category, 32) || 'Other';
    const catLabel = CATEGORY_LABELS[cat] || cat;

    return {
      index: idx + 1,
      id: item.id ?? idx + 1,
      slug: skill.slug,
      title: sanitizeSingleLine(item.title, 120) || `技能 #${idx + 1}`,
      description: sanitizeSingleLine(stripMarkdownForPreview(item.description || ''), 200),
      category: cat,
      categoryLabel: catLabel,
      tags: item.tags || [],
      isFork: Boolean(item.isFork),
      forkNote: sanitizeSingleLine(item.forkNote || '', 120),
      useCount: item.useCount ?? 0,
      likeCount: item.likeCount ?? 0,
      variables: vars,
      variableCount: vars.length,
      skillTargetPath: skill.targetPath,
      mdcTargetPath: mdc.targetPath,
      skillMarkdown: skill.content,
      cursorMdc: mdc.content,
      mcpPrompt: JSON.parse(mcp.content) as Record<string, unknown>,
      normalizedContent: normalizePromptContent(item.content).trim(),
    };
  });

  const totalVariables = compiledItems.reduce((sum, item) => sum + item.variableCount, 0);
  const categories = Array.from(new Set(compiledItems.map((item) => item.categoryLabel)));

  const mdLines: string[] = [
    `# ${bundleTitle}`,
    '',
    `> 筛选范围：${scopeLabel}${searchTerm ? ` · 关键词：「${searchTerm}」` : ''} · 收录技能：${compiledItems.length} 条 · 模板变量总计：${totalVariables} 个 · 生成时间：${generatedAt}`,
    '',
    '## 快速集成指南',
    '',
    '- **Claude Code / Codex / Antigravity**：将对应章节的 `SKILL.md` 规范落盘至 `.agents/skills/<slug>/SKILL.md` 或 `.claude/skills/<slug>/SKILL.md`。',
    '- **Cursor IDE**：将对应规则导出为 `.cursor/rules/<slug>.mdc` 实现按目录自动触发。',
    '- **MCP Server**：使用配套 JSON 资产包中的 `mcpPrompt.methods["prompts/list"]` 与 `prompts/get` 定义直接注册工具提示词。',
    '',
    '## 技能目录索引',
    '',
  ];

  if (compiledItems.length === 0) {
    mdLines.push('当前筛选范围内暂无可导出的提示词条目。', '');
  } else {
    mdLines.push(
      '| # | 技能标题 | Slug | 分类 | 变量数 | 推荐 Skill 路径 |',
      '| :---: | --- | --- | --- | :---: | --- |',
    );
    for (const item of compiledItems) {
      mdLines.push(
        `| ${item.index} | ${escapeMdTableCell(item.title, 80)} | \`${item.slug}\` | ${escapeMdTableCell(item.categoryLabel, 30)} | ${item.variableCount} | \`${item.skillTargetPath}\` |`,
      );
    }
    mdLines.push('');

    for (const item of compiledItems) {
      mdLines.push(
        '---',
        '',
        `## ${item.index}. ${item.title}`,
        '',
        `- **Skill Slug**：\`${item.slug}\``,
        `- **所属分类**：${item.categoryLabel}（\`${item.category}\`）${item.isFork ? ' · 本地派生 Fork' : ''}`,
      );
      if (item.description) {
        mdLines.push(`- **场景说明**：${item.description}`);
      }
      if (item.forkNote) {
        mdLines.push(`- **派生备注**：${item.forkNote}`);
      }
      if (item.variables.length > 0) {
        mdLines.push(
          `- **输入变量（MCP arguments）**：${item.variables.map((v) => `\`${v.key}\` (${v.rawToken})`).join('、')}`,
        );
      } else {
        mdLines.push('- **输入变量（MCP arguments）**：无（即用型）');
      }
      mdLines.push(
        `- **推荐落盘路径**：\`${item.skillTargetPath}\` / \`${item.mdcTargetPath}\``,
        '',
        '### 指令正文',
        '',
        item.normalizedContent || '（空模板）',
        '',
      );
    }
  }

  const jsonPayload = {
    schema: 'devlog.agent_skill_playbook.v1',
    title: bundleTitle,
    scopeLabel,
    searchTerm: searchTerm || undefined,
    generatedAt,
    count: compiledItems.length,
    totalVariables,
    categories,
    items: compiledItems.map((item) => ({
      id: item.id,
      slug: item.slug,
      title: item.title,
      category: item.category,
      categoryLabel: item.categoryLabel,
      description: item.description,
      tags: item.tags,
      isFork: item.isFork,
      forkNote: item.forkNote || undefined,
      variableCount: item.variableCount,
      variables: item.variables.map((v) => ({
        name: v.key,
        rawToken: v.rawToken,
        occurrences: v.occurrences,
        required: true,
      })),
      skillTargetPath: item.skillTargetPath,
      mdcTargetPath: item.mdcTargetPath,
      skillMarkdown: item.skillMarkdown,
      cursorMdc: item.cursorMdc,
      mcpPrompt: item.mcpPrompt,
    })),
  };

  const scopeSlug = toKebabSlug(scopeLabel, undefined, 'playbook');

  return {
    title: bundleTitle,
    scopeLabel,
    generatedAt,
    count: compiledItems.length,
    totalVariables,
    categories,
    filenameMd: `agent-skill-playbook-${scopeSlug}-${dateStamp}.md`,
    filenameJson: `agent-skill-playbook-${scopeSlug}-${dateStamp}.json`,
    markdown: mdLines.join('\n'),
    json: `${JSON.stringify(jsonPayload, null, 2)}\n`,
  };
};

/** 浏览器端触发文本文件下载（纯客户端零依赖，非浏览器环境静默返回） */
export const triggerTextFileDownload = (
  content: string,
  filename: string,
  mimeType = 'text/plain;charset=utf-8',
): void => {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};
