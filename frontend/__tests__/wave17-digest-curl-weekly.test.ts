import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import CustomDigest, {
  buildFeedPollingSnippet,
  deriveRssUrlFromJsonFeed,
  pickTopSignalItems,
} from '../pages/CustomDigest';
import AiWeekly, {
  buildPeriodReportMarkdown,
  filterReportSections,
} from '../pages/AiWeekly';
import type { AiPeriodPayload, AiPeriodSection } from '../api/aiExtras';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function setNativeInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeSampleFeedItems(count = 7) {
  const scores = [86, 94, 88, 95, 91, 82, 92];
  return Array.from({ length: count }, (_, idx) => ({
    id: `item-${idx + 1}`,
    url: `https://blog.qianxi7988.me/hotspots/${idx + 1}`,
    title: `信号样本 #${idx + 1}：推理内核优化实录`,
    summary: `针对高吞吐场景的优化分析（样本 ${idx + 1}）。`,
    date_published: `2026-12-${String(10 + idx).padStart(2, '0')}T08:00:00Z`,
    _devlog: {
      kind: 'hotspot' as const,
      item_id: idx + 1,
      category: 'AI基础设施',
      review_score: scores[idx % scores.length],
    },
  }));
}

function makeSampleWeeklyPayload(): AiPeriodPayload {
  return {
    updatedAt: '2026-12-19T12:00:00Z',
    latest: {
      kind: 'weekly',
      key: '2026-W51',
      periodStart: '2026-12-14',
      periodEnd: '2026-12-20',
      generatedAt: '2026-12-19T11:30:00Z',
      headline: '本周聚焦：FP8 推理内核与 Agent 长记忆架构',
      overview: '本周模型推理与智能体基础设施迎来多项关键开源更新。',
      sections: [
        {
          label: '模型动态',
          summary: '前沿权重与架构进展',
          items: [
            {
              title: 'DeepSeek FP8 Sparse Attention 发布',
              summary: '长上下文 Decode 吞吐提升 1.8x，显存占用下降 35%。',
              sourceName: 'Official Lab',
              sourceUrl: 'https://example.com/deepseek-fp8',
              publishedAt: '2026-12-16T09:00:00Z',
            },
            {
              title: 'Qwen 多模态视觉编码器开源',
              summary: '原生支持动态高分辨率图文理解与 OCR。',
              sourceName: 'Qwen Team',
              sourceUrl: 'https://example.com/qwen-vl',
              publishedAt: '2026-12-17T10:00:00Z',
            },
          ],
        },
        {
          label: 'Agent 工程',
          summary: '工具调用与记忆系统',
          items: [
            {
              title: 'Agentic-SAG2 超图零向量检索实战',
              summary: '基于 BM25 与结构化超图替代重型向量数据库。',
              sourceName: 'DevLog Lab',
              sourceUrl: 'https://example.com/sag2',
              publishedAt: '2026-12-18T14:00:00Z',
            },
          ],
        },
      ],
    },
    issues: [
      {
        key: '2026-W51',
        periodStart: '2026-12-14',
        periodEnd: '2026-12-20',
        headline: '本周聚焦：FP8 推理内核与 Agent 长记忆架构',
      },
    ],
  };
}

function makeSampleMonthlyPayload(): AiPeriodPayload {
  return {
    updatedAt: '2026-12-19T12:00:00Z',
    latest: {
      kind: 'monthly',
      key: '2026-12',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      headline: '12 月全景复盘',
      overview: '本月推理优化与开源 Agent 框架全面提速。',
      sections: [
        {
          label: '基础设施',
          items: [
            {
              title: 'vLLM V1 调度器全面默认启用',
              summary: '显著降低尾延迟 P99。',
              sourceName: 'vLLM',
              sourceUrl: 'https://example.com/vllm-v1',
              publishedAt: '2026-12-10T08:00:00Z',
            },
          ],
        },
      ],
    },
    issues: [
      {
        key: '2026-12',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        headline: '12 月全景复盘',
      },
    ],
  };
}

describe('Wave 17 pure helpers: CustomDigest automation snippets & signal ranking', () => {
  it('derives RSS XML URL from JSON Feed URL while preserving query parameters', () => {
    const jsonUrl =
      'https://blog.qianxi7988.me/api/v1/feeds/custom.json?categories=AI%E5%9F%BA%E7%A1%80%E8%AE%BE%E6%96%BD&min_score=90&limit=15';
    expect(deriveRssUrlFromJsonFeed(jsonUrl)).toBe(
      'https://blog.qianxi7988.me/api/v1/feeds/custom.xml?categories=AI%E5%9F%BA%E7%A1%80%E8%AE%BE%E6%96%BD&min_score=90&limit=15',
    );
  });

  it('picks top 5 highest-score items stably for live feed signal preview', () => {
    const top5 = pickTopSignalItems(makeSampleFeedItems(7), 5);
    expect(top5).toHaveLength(5);
    expect(top5.map((x) => x._devlog?.review_score)).toEqual([95, 94, 92, 91, 88]);
  });

  it('builds all 4 automation snippets (curl, bot, python httpx, github-actions) synced with filter params', () => {
    const jsonUrl =
      'https://blog.qianxi7988.me/api/v1/feeds/custom.json?categories=AI%E5%9F%BA%E7%A1%80%E8%AE%BE%E6%96%BD&min_score=90&limit=15';
    const rssUrl =
      'https://blog.qianxi7988.me/api/v1/feeds/custom.xml?categories=AI%E5%9F%BA%E7%A1%80%E8%AE%BE%E6%96%BD&min_score=90&limit=15';
    const opts = { rssUrl, limit: 15, minScore: 90, categories: ['AI基础设施'] };

    const curlSnippet = buildFeedPollingSnippet(jsonUrl, 'curl', opts);
    expect(curlSnippet).toContain('curl -sSL');
    expect(curlSnippet).toContain(jsonUrl);
    expect(curlSnippet).toContain('jq');

    const botSnippet = buildFeedPollingSnippet(jsonUrl, 'bot', opts);
    expect(botSnippet).toContain(`/feed subscribe ${rssUrl}`);
    expect(botSnippet).toContain(`/rss add url:${rssUrl}`);
    expect(botSnippet).toContain('上限 15');
    expect(botSnippet).toContain('≥90分');

    const pySnippet = buildFeedPollingSnippet(jsonUrl, 'python', opts);
    expect(pySnippet).toContain('import httpx');
    expect(pySnippet).toContain('httpx.get(');
    expect(pySnippet).toContain('import urllib.request');
    expect(pySnippet).toContain('feed.get("items", [])');
    expect(pySnippet).toContain(jsonUrl);

    const ghaSnippet = buildFeedPollingSnippet(jsonUrl, 'github-actions', opts);
    expect(ghaSnippet).toContain("cron: '0 1 * * *'");
    expect(ghaSnippet).toContain('GITHUB_STEP_SUMMARY');
    expect(ghaSnippet).toContain(`curl -fsSL '${jsonUrl}'`);
    expect(ghaSnippet).toContain('≥90分');
  });

  it('escapes single quotes safely inside shell and GitHub Actions snippets', () => {
    const nastyUrl = "https://blog.qianxi7988.me/api/v1/feeds/custom.json?q=a'b";
    expect(buildFeedPollingSnippet(nastyUrl, 'curl')).toContain("a'\\''b");
    expect(buildFeedPollingSnippet(nastyUrl, 'github-actions')).toContain("a'\\''b");
  });
});

describe('Wave 17 pure helpers: AiWeekly keyword filtering & Markdown digest export', () => {
  it('filters sections with multi-term AND matching and category isolation', () => {
    const sections: AiPeriodSection[] = makeSampleWeeklyPayload().latest.sections;

    expect(filterReportSections(sections, '', 'all')).toHaveLength(2);
    const byCategory = filterReportSections(sections, '', 'Agent 工程');
    expect(byCategory).toHaveLength(1);
    expect(byCategory[0].label).toBe('Agent 工程');

    const byMultiTerm = filterReportSections(sections, 'fp8 吞吐', 'all');
    expect(byMultiTerm).toHaveLength(1);
    expect(byMultiTerm[0].items).toHaveLength(1);
    expect(byMultiTerm[0].items[0].title).toContain('DeepSeek FP8');

    expect(filterReportSections(sections, '不存在的词', 'all')).toHaveLength(0);
  });

  it('builds well-structured Markdown digest including metadata, links, and summaries', () => {
    const report = makeSampleWeeklyPayload().latest;
    const md = buildPeriodReportMarkdown(report, { kind: 'weekly' });

    expect(md).toContain('# DevLog AI 周报精粹 · 2026-W51');
    expect(md).toContain('> 周期：2026-12-14 ~ 2026-12-20');
    expect(md).toContain('## 本周聚焦：FP8 推理内核与 Agent 长记忆架构');
    expect(md).toContain('### 01. 模型动态');
    expect(md).toContain('[DeepSeek FP8 Sparse Attention 发布](https://example.com/deepseek-fp8)');
    expect(md).toContain('### 02. Agent 工程');
    expect(md).toContain('https://aihot.news/weekly');
  });
});

describe('Wave 17 UI integration: CustomDigest live signal preview & 4-tab snippets + AiWeekly search/export', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    localStorage.clear();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    vi.restoreAllMocks();
    host.remove();
  });

  async function flushAsync() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('renders live top-5 high-score signal preview and switches/copies all 4 automation snippet tabs in CustomDigest', async () => {
    vi.spyOn(api, 'get').mockImplementation((url: string) => {
      if (url === '/hotspots/meta') {
        return Promise.resolve({
          data: { category_counts: [], topic_tag_counts: [] },
        }) as never;
      }
      if (url === '/hotspots/learning-paths') {
        return Promise.resolve({ data: { tracks: [] } }) as never;
      }
      return Promise.resolve({
        data: {
          version: 'https://jsonfeed.org/version/1.1',
          title: 'DevLog Custom Digest',
          home_page_url: 'https://blog.qianxi7988.me',
          feed_url: 'https://blog.qianxi7988.me/api/v1/feeds/custom.json?min_score=90&limit=15',
          description: 'Custom digest',
          items: makeSampleFeedItems(7),
          _devlog_meta: { total_items: 7, filter_summary: '≥90分 · 上限 15 条' },
        },
      }) as never;
    });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    root = createRoot(host);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/digest?categories=AI基础设施&min_score=90&limit=15'] },
          React.createElement(ToastProvider, null, React.createElement(CustomDigest)),
        ),
      );
    });
    await flushAsync();

    // 1. Live feed signal preview button fetches and shows top 5 sorted by review_score
    const previewBtn = host.querySelector('[data-testid="preview-signal-btn"]') as HTMLButtonElement;
    expect(previewBtn).not.toBeNull();
    await act(async () => {
      previewBtn.click();
    });
    await flushAsync();

    const signalPanel = host.querySelector('[data-testid="live-signal-preview"]');
    expect(signalPanel).not.toBeNull();
    const signalItems = Array.from(host.querySelectorAll('[data-testid="live-signal-item"]'));
    expect(signalItems).toHaveLength(5);
    expect(signalItems[0].textContent).toContain('95分');
    expect(signalItems[1].textContent).toContain('94分');
    expect(signalItems[4].textContent).toContain('88分');

    // 2. All 4 automation snippet tabs sync query params and copy cleanly
    const codeBox = host.querySelector('[data-testid="developer-snippet-code"]');
    const copyBtn = host.querySelector('[data-testid="copy-snippet-btn"]') as HTMLButtonElement;

    const botTab = host.querySelector('[data-snippet-tab="bot"]') as HTMLButtonElement;
    await act(async () => {
      botTab.click();
    });
    expect(codeBox?.textContent).toContain('/feed subscribe');
    expect(codeBox?.textContent).toContain('/api/v1/feeds/custom.xml?');
    expect(codeBox?.textContent).toContain('min_score=90');
    expect(codeBox?.textContent).toContain('limit=15');

    const pyTab = host.querySelector('[data-snippet-tab="python"]') as HTMLButtonElement;
    await act(async () => {
      pyTab.click();
    });
    expect(codeBox?.textContent).toContain('import httpx');
    expect(codeBox?.textContent).toContain('import urllib.request');

    const ghaTab = host.querySelector('[data-snippet-tab="github-actions"]') as HTMLButtonElement;
    await act(async () => {
      ghaTab.click();
    });
    expect(codeBox?.textContent).toContain('GITHUB_STEP_SUMMARY');
    expect(codeBox?.textContent).toContain('min_score=90');

    await act(async () => {
      copyBtn.click();
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('DevLog Daily Digest');
  });

  it('gracefully degrades when network is offline during live signal preview', async () => {
    vi.spyOn(api, 'get').mockImplementation((url: string) => {
      if (url === '/hotspots/meta') {
        return Promise.resolve({ data: { category_counts: [], topic_tag_counts: [] } }) as never;
      }
      if (url === '/hotspots/learning-paths') {
        return Promise.resolve({ data: { tracks: [] } }) as never;
      }
      return Promise.reject(new Error('Network Error'));
    });

    root = createRoot(host);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/digest?min_score=88'] },
          React.createElement(ToastProvider, null, React.createElement(CustomDigest)),
        ),
      );
    });
    await flushAsync();

    const previewBtn = host.querySelector('[data-testid="preview-signal-btn"]') as HTMLButtonElement;
    await act(async () => {
      previewBtn.click();
    });
    await flushAsync();

    const offlineBox = host.querySelector('[data-testid="live-signal-offline"]');
    expect(offlineBox).not.toBeNull();
    expect(offlineBox?.textContent).toContain('当前网络离线或接口暂不可达，已优雅降级');
  });

  it('supports instant search highlighting, category filtering, markdown copy & download in AiWeekly', async () => {
    const weeklyData = makeSampleWeeklyPayload();
    const monthlyData = makeSampleMonthlyPayload();

    vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ai-weekly.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(weeklyData) } as Response);
      }
      if (url.includes('ai-monthly.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(monthlyData) } as Response);
      }
      return Promise.resolve({ ok: false } as Response);
    });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const createObjectURLMock = vi.fn(() => 'blob:mock-md-url');
    const revokeObjectURLMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURLMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURLMock,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    root = createRoot(host);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/ai-weekly'] },
          React.createElement(ToastProvider, null, React.createElement(AiWeekly)),
        ),
      );
    });
    await flushAsync();

    // 1. Instant keyword search with safe <mark> highlight
    const searchInput = host.querySelector('[data-testid="weekly-search-input"]') as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    await act(async () => {
      setNativeInputValue(searchInput, 'SAG2');
    });
    expect(host.querySelector('[data-testid="weekly-filter-stats"]')?.textContent).toContain('命中 1 条');
    expect(host.querySelector('mark')?.textContent).toBe('SAG2');

    // 2. Empty state + reset
    await act(async () => {
      setNativeInputValue(searchInput, 'completely-no-match');
    });
    expect(host.querySelector('[data-testid="weekly-empty-filter"]')).not.toBeNull();
    await act(async () => {
      (host.querySelector('[data-testid="weekly-reset-filter-btn"]') as HTMLButtonElement).click();
    });
    expect(host.querySelectorAll('[data-testid="weekly-report-item"]')).toHaveLength(2);

    // 3. Category highlight filter
    const agentCatBtn = host.querySelector('[data-category-filter="Agent 工程"]') as HTMLButtonElement;
    await act(async () => {
      agentCatBtn.click();
    });
    const filteredItems = host.querySelectorAll('[data-testid="weekly-report-item"]');
    expect(filteredItems).toHaveLength(1);
    expect(filteredItems[0].textContent).toContain('Agentic-SAG2');

    // 4. Copy Markdown digest button
    await act(async () => {
      (host.querySelector('[data-testid="weekly-copy-md-btn"]') as HTMLButtonElement).click();
    });
    await flushAsync();
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('# DevLog AI 周报精粹 · 2026-W51');
    expect(writeTextMock.mock.calls[0][0]).toContain('Agentic-SAG2');

    // 5. Download .md digest button
    await act(async () => {
      (host.querySelector('[data-testid="weekly-download-md-btn"]') as HTMLButtonElement).click();
    });
    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-md-url');
  });
});

describe('Wave 17 AST guard: React #310 top-level Hooks order & zero alert()', () => {
  const HOOK_NAMES = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useLayoutEffect',
    'useReducer',
    'useContext',
    'usePageMeta',
    'useToast',
    'useOptionalToast',
    'useSearchParams',
  ]);

  function findHookCalls(node: ts.Node, out: number[] = []): number[] {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HOOK_NAMES.has(node.expression.text)) {
      out.push(node.getStart());
    }
    ts.forEachChild(node, (child) => findHookCalls(child, out));
    return out;
  }

  for (const [relPath, compName] of [
    ['pages/CustomDigest.tsx', 'CustomDigest'],
    ['pages/AiWeekly.tsx', 'AiWeekly'],
  ] as const) {
    it(`enforces top-level hooks before any early return and bans alert()/dangerouslySetInnerHTML in ${relPath}`, () => {
      const fullPath = path.join(FRONTEND_ROOT, relPath);
      const src = fs.readFileSync(fullPath, 'utf-8');
      expect(src).not.toMatch(/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/);
      expect(src).not.toContain('dangerouslySetInnerHTML');

      const sf = ts.createSourceFile(relPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      let compBody: ts.Block | null = null;
      sf.forEachChild((node) => {
        if (!ts.isVariableStatement(node)) return;
        for (const decl of node.declarationList.declarations) {
          if (
            ts.isIdentifier(decl.name) &&
            decl.name.text === compName &&
            decl.initializer &&
            ts.isArrowFunction(decl.initializer) &&
            ts.isBlock(decl.initializer.body)
          ) {
            compBody = decl.initializer.body;
          }
        }
      });

      expect(compBody).not.toBeNull();
      let seenReturnOrBranchWithReturn = false;
      for (const stmt of compBody!.statements) {
        if (ts.isReturnStatement(stmt)) {
          seenReturnOrBranchWithReturn = true;
          continue;
        }
        if (ts.isIfStatement(stmt)) {
          const hasReturn = stmt.thenStatement.getText(sf).includes('return');
          if (hasReturn) {
            seenReturnOrBranchWithReturn = true;
            continue;
          }
        }
        if (seenReturnOrBranchWithReturn) {
          const lateHooks = findHookCalls(stmt);
          expect(lateHooks).toHaveLength(0);
        }
      }
    });
  }
});
