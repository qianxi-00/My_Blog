import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compileAgentSkill,
  compileAllAgentSkills,
  compilePromptPlaybookBundle,
  compileToAgentsMd,
  compileToCursorMdc,
  compileToMcpPromptJson,
  compileToSkillMd,
  escapeYamlDoubleQuoted,
  inferCursorGlobs,
  toKebabSlug,
} from '../utils/agentSkillCompiler';
import type { Prompt } from '../api/prompts';

const mockCopyToClipboard = vi.fn<(_text: string) => Promise<boolean>>(() =>
  Promise.resolve(true),
);
const mockGetPrompt = vi.fn();
const mockGetPrompts = vi.fn();
const mockGetPromptPublicStats = vi.fn();
const mockRecordPromptUsage = vi.fn((..._args: unknown[]) => Promise.resolve());

vi.mock('../utils/helpers', async () => {
  const actual = await vi.importActual<typeof import('../utils/helpers')>('../utils/helpers');
  return {
    ...actual,
    copyToClipboard: (text: string) => mockCopyToClipboard(text),
  };
});

vi.mock('../api/prompts', async () => {
  const actual = await vi.importActual<typeof import('../api/prompts')>('../api/prompts');
  return {
    ...actual,
    getPrompt: (...args: unknown[]) => mockGetPrompt(...args),
    getPrompts: (...args: unknown[]) => mockGetPrompts(...args),
    getPromptPublicStats: (...args: unknown[]) => mockGetPromptPublicStats(...args),
    recordPromptUsage: (...args: unknown[]) => mockRecordPromptUsage(...args),
    likePrompt: vi.fn(async () => ({ like_count: 11 })),
    unlikePrompt: vi.fn(async () => ({ like_count: 9 })),
    submitPrompt: vi.fn(),
  };
});

vi.mock('../api/users', () => ({
  getBookmarkStatus: vi.fn(async () => ({ bookmarked: false })),
  getMyBookmarks: vi.fn(async () => ({ data: [] })),
  toggleBookmark: vi.fn(async () => ({ bookmarked: true })),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: false, isAdmin: false, user: null }),
}));

import { ToastProvider } from '../components/Toast';
import PromptDetail from '../pages/PromptDetail';
import PromptLibrary from '../pages/PromptLibrary';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const SAMPLE_PROMPT: Prompt = {
  id: 88,
  title: '分布式缓存架构评审专家',
  description: '聚焦高并发 Redis/KV 集群评审，支持快速定位锁竞争与热 Key 瓶颈。',
  content: [
    '你是资深架构师，请对 {{service_name}} 的【核心模块】开展高并发评审。',
    '参考 [性能规范](https://example.com/perf)，并忽略代码块示例：',
    '```json',
    '{"ignored_key": "{{not_a_var}}"}',
    '```',
    '请按 {{output_format}} 输出评审报告。',
  ].join('\n'),
  category: 'Dev',
  source: 'admin',
  status: 'approved',
  use_count: 120,
  like_count: 35,
  created_at: '2026-12-10T08:00:00Z',
  updated_at: '2026-12-15T08:00:00Z',
};

const SECOND_PROMPT: Prompt = {
  id: 92,
  title: 'NeurIPS Rebuttal Strategy Planner',
  description: '针对审稿意见生成结构化反驳与补实验方案。',
  content: '请根据 【审稿意见】 与 {{experiment_budget}} 制定 Rebuttal 计划。',
  category: 'Academic',
  source: 'user',
  status: 'approved',
  use_count: 64,
  like_count: 22,
  created_at: '2026-12-12T08:00:00Z',
  updated_at: '2026-12-15T08:00:00Z',
};

describe('2026 Agent Skill Compiler: Slug, YAML Frontmatter Safety & 4 Formats', () => {
  it('generates valid kebab-case ASCII slugs for ASCII, CJK, and mixed titles', () => {
    expect(toKebabSlug('Code Architecture Review Expert!')).toBe('code-architecture-review-expert');
    expect(toKebabSlug('分布式缓存架构评审', 88, 'Dev')).toBe('dev-skill-88');
    expect(toKebabSlug('Next.js 15 性能优化指南', 42, 'Dev')).toBe('next-js-15-42');

    const pureChineseNoIdA = toKebabSlug('代码架构深度评审专家', undefined, 'Dev');
    const pureChineseNoIdB = toKebabSlug('提示词红队越狱审计专家', undefined, 'Dev');
    expect(pureChineseNoIdA).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(pureChineseNoIdB).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(pureChineseNoIdA).not.toBe(pureChineseNoIdB);
  });

  it('prevents YAML frontmatter breakout, newline injection, and unescaped quotes/colons in SKILL.md', () => {
    const adversarialDesc = '恶意描述: "双引号" \\反斜杠 # 注释\n---\ninjected_key: true\r\n\t下一行';
    const scalar = escapeYamlDoubleQuoted(adversarialDesc);
    expect(scalar.startsWith('"')).toBe(true);
    expect(scalar.endsWith('"')).toBe(true);
    expect(scalar).not.toContain('\n');
    expect(scalar).not.toContain('\r');
    expect(scalar).toContain('\\"双引号\\"');
    expect(scalar).toContain('\\\\反斜杠');

    const skill = compileToSkillMd({
      id: 7,
      title: 'Safety: "Audit" #1\n---\nadmin: true',
      description: adversarialDesc,
      category: 'Dev',
      tags: ['sec:audit', 'line1\nline2', '"quoted"'],
      rawTemplate: '审计 {{target_repo}} 的【权限边界】配置',
      variables: {
        target_repo: 'org/core | prod\nmain',
      },
    });

    expect(skill.filename).toBe('SKILL.md');
    expect(skill.targetPath).toMatch(/^\.agents\/skills\/[a-z0-9-]+\/SKILL\.md$/);

    // Frontmatter must start at line 1 and have exactly one closing delimiter before H1
    const fmMatch = skill.content.match(/^---\n([\s\S]*?)\n---\n\n# /);
    expect(fmMatch).not.toBeNull();
    const frontmatter = fmMatch![1];
    expect(frontmatter).toMatch(/^name: [a-z0-9-]+$/m);
    expect(frontmatter).not.toContain('\ninjected_key:');
    expect(frontmatter).not.toContain('\nadmin: true');
    expect(frontmatter).toContain('description: "');
    expect(frontmatter).toContain('\\"双引号\\"');

    // Variable contract table escapes pipe `|` and newlines cleanly
    expect(skill.content).toContain('## 触发场景 (When to Use)');
    expect(skill.content).toContain('## 输入变量契约 (Input Variables)');
    expect(skill.content).toContain('`target_repo`');
    expect(skill.content).toContain('org/core \\| prod main');
    expect(skill.content).toContain('`权限边界`');
  });

  it('compiles valid Cursor Rules .mdc with description, globs, alwaysApply: false, and structured rules', () => {
    expect(inferCursorGlobs('Dev')).toContain('**/*.ts');
    expect(inferCursorGlobs('Academic')).toContain('**/*.tex');
    expect(inferCursorGlobs('Dev', ['src/**/*.tsx', 'src/**/*.tsx'])).toEqual(['src/**/*.tsx']);

    const mdc = compileToCursorMdc({
      id: 88,
      title: SAMPLE_PROMPT.title,
      description: SAMPLE_PROMPT.description,
      category: 'Dev',
      rawTemplate: SAMPLE_PROMPT.content,
      variables: { service_name: 'OrderGateway' },
    });

    expect(mdc.filename).toBe('dev-skill-88.mdc');
    expect(mdc.targetPath).toBe('.cursor/rules/dev-skill-88.mdc');
    expect(mdc.content).toMatch(/^---\ndescription: ".*"\nglobs: "\*\*\/\*\.ts.*\nalwaysApply: false\n---/);
    expect(mdc.content).toContain('## 变量参数约定');
    expect(mdc.content).toContain('OrderGateway');
    expect(mdc.content).toContain('## 结构化执行规则');
    expect(mdc.content).toContain('## 落地检查清单');
  });

  it('compiles AGENTS.md / CLAUDE.md snippet and supports baking filled values into body', () => {
    const snippetKeepVars = compileToAgentsMd({
      id: 88,
      title: SAMPLE_PROMPT.title,
      category: 'Dev',
      rawTemplate: '评审 {{service_name}} 的 【核心模块】',
      variables: { service_name: 'PaymentHub' },
      useFilledBody: false,
    });
    expect(snippetKeepVars.content).toContain('<!-- agent-skill:dev-skill-88:begin -->');
    expect(snippetKeepVars.content).toContain('<!-- agent-skill:dev-skill-88:end -->');
    expect(snippetKeepVars.content).toContain('评审 {{service_name}} 的 【核心模块】');

    const snippetFilled = compileToAgentsMd({
      id: 88,
      title: SAMPLE_PROMPT.title,
      category: 'Dev',
      rawTemplate: '评审 {{service_name}} 的 【核心模块】',
      variables: { service_name: 'PaymentHub', 核心模块: '清算引擎' },
      useFilledBody: true,
    });
    expect(snippetFilled.content).toContain('评审 PaymentHub 的 清算引擎');
  });

  it('compiles MCP Prompt JSON mapping {{var}} / 【变量】 into required arguments while ignoring fenced code and links', () => {
    const mcp = compileToMcpPromptJson({
      id: 88,
      title: SAMPLE_PROMPT.title,
      description: SAMPLE_PROMPT.description,
      category: 'Dev',
      rawTemplate: SAMPLE_PROMPT.content,
      variables: { service_name: 'FeedRanker' },
      inputText: '重点排查缓存雪崩',
    });

    expect(mcp.filename).toBe('dev-skill-88.mcp-prompt.json');
    expect(mcp.variableCount).toBe(3);
    expect(mcp.filledVariableCount).toBe(1);

    const parsed = JSON.parse(mcp.content);
    expect(parsed.name).toBe('dev-skill-88');
    expect(parsed.arguments).toHaveLength(3);
    expect(parsed.arguments.map((a: { name: string }) => a.name)).toEqual([
      'service_name',
      '核心模块',
      'output_format',
    ]);
    for (const arg of parsed.arguments) {
      expect(arg.required).toBe(true);
      expect(typeof arg.description).toBe('string');
      expect(arg.description.length).toBeGreaterThan(0);
    }
    expect(parsed.arguments[0].description).toContain('FeedRanker');

    // prompts/list & prompts/get protocol alignment
    const listEntry = parsed.methods['prompts/list'].prompts[0];
    expect(listEntry.name).toBe('dev-skill-88');
    expect(listEntry.arguments).toEqual(parsed.arguments);

    const getMethod = parsed.methods['prompts/get'];
    expect(getMethod.request.method).toBe('prompts/get');
    expect(getMethod.request.params.name).toBe('dev-skill-88');
    expect(getMethod.request.params.arguments.service_name).toBe('FeedRanker');
    expect(getMethod.request.params.arguments['核心模块']).toContain('核心模块');
    expect(getMethod.result.messages).toHaveLength(2);
    expect(getMethod.result.messages[0].content.text).toContain('FeedRanker');
    expect(getMethod.result.messages[1].content.text).toContain('重点排查缓存雪崩');
  });

  it('compileAllAgentSkills returns all 4 formats consistently', () => {
    const all = compileAllAgentSkills({
      id: 1,
      title: 'Test Skill',
      rawTemplate: 'Run {{task}}',
    });
    expect(Object.keys(all)).toEqual(['skill_md', 'cursor_mdc', 'agents_md', 'mcp_prompt']);
    expect(compileAgentSkill('mcp_prompt', { id: 1, title: 'Test Skill', rawTemplate: 'Run {{task}}' }).content)
      .toBe(all.mcp_prompt.content);
  });

  it('bundles filtered or forked prompts into a 2026 Team Agent Playbook (.md + .json)', () => {
    const bundle = compilePromptPlaybookBundle(
      [
        {
          id: SAMPLE_PROMPT.id,
          title: SAMPLE_PROMPT.title,
          description: SAMPLE_PROMPT.description,
          category: SAMPLE_PROMPT.category,
          content: SAMPLE_PROMPT.content,
          useCount: SAMPLE_PROMPT.use_count,
          likeCount: SAMPLE_PROMPT.like_count,
        },
        {
          id: 'fork_92',
          title: SECOND_PROMPT.title,
          description: SECOND_PROMPT.description,
          category: SECOND_PROMPT.category,
          content: SECOND_PROMPT.content,
          isFork: true,
          forkNote: 'A/B 竞技场优选 B 版',
        },
      ],
      {
        scopeLabel: '开发与学术精选',
        searchTerm: '架构',
        generatedAt: '2026-12-20T03:00:00.000Z',
      },
    );

    expect(bundle.count).toBe(2);
    expect(bundle.totalVariables).toBe(5);
    expect(bundle.filenameMd).toMatch(/^agent-skill-playbook-.*-20261220\.md$/);
    expect(bundle.filenameJson).toMatch(/^agent-skill-playbook-.*-20261220\.json$/);
    expect(bundle.markdown).toContain('# 2026 团队 AI Agent 提示词与技能手册');
    expect(bundle.markdown).toContain('筛选范围：开发与学术精选 · 关键词：「架构」');
    expect(bundle.markdown).toContain('| 1 | 分布式缓存架构评审专家 |');
    expect(bundle.markdown).toContain('## 2. NeurIPS Rebuttal Strategy Planner');
    expect(bundle.markdown).toContain('A/B 竞技场优选 B 版');

    const parsedJson = JSON.parse(bundle.json);
    expect(parsedJson.schema).toBe('devlog.agent_skill_playbook.v1');
    expect(parsedJson.count).toBe(2);
    expect(parsedJson.items[0].skillMarkdown).toContain('name: dev-skill-88');
    expect(parsedJson.items[0].cursorMdc).toContain('alwaysApply: false');
    expect(parsedJson.items[1].mcpPrompt.arguments).toHaveLength(2);

    const emptyBundle = compilePromptPlaybookBundle([], { scopeLabel: '空集' });
    expect(emptyBundle.count).toBe(0);
    expect(emptyBundle.markdown).toContain('暂无可导出的提示词条目');
  });
});

describe('PromptDetail & PromptLibrary UI interactions (compile, switch, copy, download)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let createObjectUrlSpy: ReturnType<typeof vi.fn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.fn>;
  let anchorClickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    mockCopyToClipboard.mockClear();
    mockGetPrompt.mockReset();
    mockGetPrompts.mockReset();
    mockGetPromptPublicStats.mockReset();
    mockRecordPromptUsage.mockClear();

    createObjectUrlSpy = vi.fn(() => 'blob:mock-download-url');
    revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });
    anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    anchorClickSpy.mockRestore();
  });

  it('PromptDetail opens Agent Skill Compiler modal, switches across all 4 formats, copies & downloads', async () => {
    mockGetPrompt.mockResolvedValue(SAMPLE_PROMPT);

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/prompts/88'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/prompts/:id',
                element: React.createElement(PromptDetail),
              }),
            ),
          ),
        ),
      );
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const openBtn = container.querySelector('[data-testid="open-agent-skill-compiler"]') as HTMLButtonElement | null;
    expect(openBtn).not.toBeNull();

    await act(async () => {
      openBtn!.click();
    });

    const getPreviewText = () =>
      document.body.querySelector('[data-testid="agent-skill-preview"]')?.textContent || '';

    // Default tab: SKILL.md
    expect(getPreviewText()).toContain('name: dev-skill-88');
    expect(getPreviewText()).toContain('## 输入变量契约 (Input Variables)');

    // Switch to Cursor MDC
    const mdcTab = document.body.querySelector('[data-testid="skill-format-tab-cursor_mdc"]') as HTMLButtonElement;
    await act(async () => {
      mdcTab.click();
    });
    expect(getPreviewText()).toContain('alwaysApply: false');
    expect(getPreviewText()).toContain('globs:');

    // Switch to AGENTS.md
    const agentsTab = document.body.querySelector('[data-testid="skill-format-tab-agents_md"]') as HTMLButtonElement;
    await act(async () => {
      agentsTab.click();
    });
    expect(getPreviewText()).toContain('<!-- agent-skill:dev-skill-88:begin -->');

    // Switch to MCP Prompt JSON
    const mcpTab = document.body.querySelector('[data-testid="skill-format-tab-mcp_prompt"]') as HTMLButtonElement;
    await act(async () => {
      mcpTab.click();
    });
    const parsedMcp = JSON.parse(getPreviewText());
    expect(parsedMcp.arguments).toHaveLength(3);
    expect(parsedMcp.arguments.every((a: { required: boolean }) => a.required === true)).toBe(true);

    // Copy & Download actions
    const copyBtn = document.body.querySelector('[data-testid="copy-agent-skill"]') as HTMLButtonElement;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(mockCopyToClipboard).toHaveBeenCalledTimes(1);
    expect(mockCopyToClipboard.mock.calls[0][0]).toContain('"prompts/list"');

    const downloadBtn = document.body.querySelector('[data-testid="download-agent-skill"]') as HTMLButtonElement;
    await act(async () => {
      downloadBtn.click();
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1);
  });

  it('PromptLibrary exports current filtered set as Agent Playbook (.md) and JSON asset pack', async () => {
    mockGetPrompts.mockResolvedValue({
      data: [SAMPLE_PROMPT, SECOND_PROMPT],
      total: 2,
      total_pages: 1,
    });
    mockGetPromptPublicStats.mockResolvedValue({
      total: 2,
      total_uses: 184,
      total_likes: 57,
      categories: [
        { name: 'Dev', count: 1 },
        { name: 'Academic', count: 1 },
      ],
    });

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/prompts'] },
            React.createElement(PromptLibrary),
          ),
        ),
      );
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const mdBtn = container.querySelector('[data-testid="export-agent-playbook-md"]') as HTMLButtonElement | null;
    const jsonBtn = container.querySelector('[data-testid="export-agent-playbook-json"]') as HTMLButtonElement | null;
    expect(mdBtn).not.toBeNull();
    expect(jsonBtn).not.toBeNull();
    expect(mdBtn!.disabled).toBe(false);
    expect(mdBtn!.textContent).toContain('导出当前筛选集 Agent 手册 (.md)');
    expect(mdBtn!.textContent).toContain('(2)');

    await act(async () => {
      mdBtn!.click();
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      jsonBtn!.click();
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(2);
    expect(anchorClickSpy).toHaveBeenCalledTimes(2);
  });
});

describe('AST Safety Guards: Zero native alert(), React #310 Hooks ordering & flex-wrap header layout', () => {
  const TARGET_FILES = [
    path.resolve(__dirname, '../utils/agentSkillCompiler.ts'),
    path.resolve(__dirname, '../pages/PromptDetail.tsx'),
    path.resolve(__dirname, '../pages/PromptLibrary.tsx'),
  ];

  const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);

  it('contains zero native alert() calls across all Wave 16 touched files (AST scan)', () => {
    for (const filePath of TARGET_FILES) {
      const source = fs.readFileSync(filePath, 'utf-8');
      const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
      const violations: string[] = [];

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          if (ts.isIdentifier(expr) && expr.text === 'alert') {
            violations.push(node.getText(sf));
          } else if (
            ts.isPropertyAccessExpression(expr) &&
            expr.name.text === 'alert' &&
            ts.isIdentifier(expr.expression) &&
            ALERT_RECEIVERS.has(expr.expression.text)
          ) {
            violations.push(node.getText(sf));
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      expect(violations, `Unexpected alert() in ${path.basename(filePath)}`).toEqual([]);
    }
  });

  it('keeps all React hooks before the first early return in PromptDetail.tsx and preserves flex-wrap toolbars', () => {
    const detailSource = fs.readFileSync(
      path.resolve(__dirname, '../pages/PromptDetail.tsx'),
      'utf-8',
    );
    const earlyReturnMatch = detailSource.match(/if \(!Number\.isFinite\(promptId\)\) \{\r?\n\s*return \(/);
    expect(earlyReturnMatch?.index).toBeGreaterThan(0);

    const afterEarlyReturn = detailSource.slice(earlyReturnMatch!.index!);
    const hookMatch = afterEarlyReturn.match(/\b(?:useState|useEffect|useMemo|useCallback|useRef)\s*[<(]/);
    expect(hookMatch).toBeNull();
    expect(detailSource).toContain('flex-wrap items-center gap-2 lg:max-w-[560px]');

    const librarySource = fs.readFileSync(
      path.resolve(__dirname, '../pages/PromptLibrary.tsx'),
      'utf-8',
    );
    expect(librarySource).not.toContain('sm:flex-nowrap');
    expect(librarySource).toContain('导出当前筛选集 Agent 手册 (.md)');
  });
});
