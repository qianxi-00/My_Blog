import { beforeEach, describe, expect, it } from 'vitest';
import {
  decodePromptVarsParam,
  encodePromptVarsParam,
  extractPromptVariables,
  fillPromptTemplate,
  formatPromptAsMarkdownQuote,
  formatPromptAsOpenAiMessages,
  formatPromptAsPlainText,
  normalizePromptContent,
} from '../utils/promptTemplates';
import { getResetFreshness } from '../components/QuotaResetCards';
import { isReadingDetailRoute } from '../components/DesktopPet';
import {
  clearRecentSearches,
  clearRecentVisits,
  readRecentSearches,
  readRecentVisits,
  recordRecentSearch,
  recordRecentVisit,
} from '../utils/commandHistory';

describe('promptTemplates normalization, multi-format copy, and ?vars= sharing', () => {
  it('normalizes double-escaped literal \\n\\n## into clean line breaks without mangling fenced code blocks', () => {
    const doubleEscaped =
      '你是一位数据可视化专家。\\n\\n## 图表选择指南\\n| 数据类型 | 推荐图表 |\\n|---|---|\\n| 趋势 | 折线图 |';
    const normalized = normalizePromptContent(doubleEscaped);
    expect(normalized).not.toContain('\\n');
    expect(normalized).toContain('\n\n## 图表选择指南\n| 数据类型 | 推荐图表 |');

    const mixedWithCode =
      '说明\\n\\n## 示例\\n```python\nprint("keep\\nliteral")\n```\n结语';
    const normalizedMixed = normalizePromptContent(mixedWithCode);
    expect(normalizedMixed).toContain('说明\n\n## 示例\n');
    expect(normalizedMixed).toContain('print("keep\\nliteral")');
  });

  it('extracts and fills variables after automatic newline normalization', () => {
    const raw = '分析【主题】的核心架构\\n\\n请按 {{输出格式}} 给出结论。';
    const vars = extractPromptVariables(raw);
    expect(vars.map((v) => v.key)).toEqual(['主题', '输出格式']);
    const filled = fillPromptTemplate(raw, { 主题: 'FlashAttention-3', 输出格式: 'Markdown 表格' });
    expect(filled).toBe('分析FlashAttention-3的核心架构\n\n请按 Markdown 表格 给出结论。');
  });

  it('formats prompt into Plain Text, Markdown quote block, and OpenAI Messages JSON', () => {
    const plain = formatPromptAsPlainText('你是架构师。\n请评审代码。', 'def foo(): pass');
    expect(plain).toBe('你是架构师。\n请评审代码。\n\n---\ndef foo(): pass');

    const md = formatPromptAsMarkdownQuote('架构评审', '第一行\n\n第二行');
    expect(md).toBe('### 架构评审\n\n> 第一行\n>\n> 第二行');

    const jsonSingle = JSON.parse(formatPromptAsOpenAiMessages('只含主提示词'));
    expect(jsonSingle).toEqual({
      messages: [{ role: 'user', content: '只含主提示词' }],
    });

    const jsonPair = JSON.parse(formatPromptAsOpenAiMessages('系统指令', '用户输入'));
    expect(jsonPair).toEqual({
      messages: [
        { role: 'system', content: '系统指令' },
        { role: 'user', content: '用户输入' },
      ],
    });
  });

  it('round-trips UTF-8/Chinese variables through URL-safe ?vars= param and ignores malformed input', () => {
    const encoded = encodePromptVarsParam({
      主题: '具身智能 VLA',
      empty: '',
      model: 'DeepSeek-V4.1',
    });
    expect(encoded).toBeTruthy();
    expect(encoded).not.toMatch(/[+/=]/);

    const decoded = decodePromptVarsParam(encoded);
    expect(decoded).toEqual({
      主题: '具身智能 VLA',
      model: 'DeepSeek-V4.1',
    });

    expect(encodePromptVarsParam({ a: '' })).toBe('');
    expect(decodePromptVarsParam('!!!invalid-base64!!!')).toEqual({});
    expect(decodePromptVarsParam(null)).toEqual({});
  });
});

describe('QuotaResetCards getResetFreshness', () => {
  const now = new Date('2026-12-19T12:00:00Z').getTime();

  it('marks <24h as live sync (🟢 实时同步)', () => {
    const info = getResetFreshness('2026-12-19T06:00:00Z', now);
    expect(info.level).toBe('live');
    expect(info.emoji).toBe('🟢');
    expect(info.label).toBe('实时同步');
  });

  it('marks 24h..7d as stale (🟡 N天前更新)', () => {
    const info = getResetFreshness('2026-12-16T08:00:00Z', now);
    expect(info.level).toBe('stale');
    expect(info.emoji).toBe('🟡');
    expect(info.label).toBe('3天前更新');
  });

  it('marks >7d or invalid timestamps as archive snapshot (⚪ 历史快照)', () => {
    const old38Days = getResetFreshness('2026-11-11T05:59:00Z', now);
    expect(old38Days.level).toBe('archive');
    expect(old38Days.emoji).toBe('⚪');
    expect(old38Days.label).toBe('历史快照');

    const missing = getResetFreshness(null, now);
    expect(missing.level).toBe('archive');
    expect(missing.label).toBe('历史快照');
  });
});

describe('DesktopPet isReadingDetailRoute', () => {
  it('switches to non-blocking bottom-right capsule on article and hotspot detail routes', () => {
    expect(isReadingDetailRoute('/hotspots/1370')).toBe(true);
    expect(isReadingDetailRoute('/articles/142')).toBe(true);
    expect(isReadingDetailRoute('/article/flash-attention-notes')).toBe(true);
    expect(isReadingDetailRoute('/')).toBe(false);
    expect(isReadingDetailRoute('/hotspots')).toBe(false);
    expect(isReadingDetailRoute('/articles')).toBe(false);
    expect(isReadingDetailRoute('/prompts/12')).toBe(false);
  });
});

describe('commandHistory localStorage helpers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('records, deduplicates, caps, and clears recent visits and searches', () => {
    for (let i = 1; i <= 8; i += 1) {
      recordRecentVisit({ path: `/articles/${i}`, title: `文章 ${i}`, type: 'article' });
    }
    const visits = readRecentVisits();
    expect(visits).toHaveLength(6);
    expect(visits[0].path).toBe('/articles/8');

    recordRecentVisit({ path: '/articles/3', title: '文章 3', type: 'article' });
    expect(readRecentVisits()[0].path).toBe('/articles/3');

    clearRecentVisits();
    expect(readRecentVisits()).toEqual([]);

    recordRecentSearch('RAG');
    recordRecentSearch('DeepSeek');
    recordRecentSearch('rag');
    expect(readRecentSearches()).toEqual(['rag', 'DeepSeek']);

    clearRecentSearches();
    expect(readRecentSearches()).toEqual([]);
  });
});
