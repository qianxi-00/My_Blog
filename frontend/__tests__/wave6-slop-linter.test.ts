import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

import { ToastProvider } from '../components/Toast';
import PaperDeconstructor from '../pages/PaperDeconstructor';
import {
  extractRunnableCodeBlocks,
  lintTechDraft,
} from '../utils/slopLinter';

const HARDCORE_DRAFT = `## 128K 长上下文下的 HBM 带宽瓶颈

在 128K 序列长度与 Llama-3.1-8B（BF16）配置下，单请求 KV Cache 占用达到 16.8 GB，Decode 阶段受限于 HBM 访存带宽。

## 块级动态路由与在线 Softmax 融合

给定查询向量 $Q \\in \\mathbb{R}^{N \\times d}$ 与块大小 $B=64$，核心评分函数如下：

$$s_{i,j} = \\frac{q_i \\cdot \\bar{K}_j^\\top}{\\sqrt{d}} + \\alpha \\|K_j - \\bar{K}_j\\|_\\infty$$

复杂度从 $O(N^2 d)$ 降至 $O(N k B d)$，实测 HBM 访存流量下降 68%，加速 2.7x。

\`\`\`python
import math

def route(q, keys, top_k=1):
    scale = 1.0 / math.sqrt(len(q))
    scored = [(sum(a * b for a, b in zip(q, k)) * scale, i) for i, k in enumerate(keys)]
    scored.sort(reverse=True)
    return [i for _, i in scored[:top_k]]

print(route([1.0, 0.5], [[0.9, 0.4], [-0.3, 0.1]]))
\`\`\`

## RULER-128K 实测对照与失效边界

| 方法 | RULER-128K (%) | KV 显存 (GB) | 加速比 |
| --- | --- | --- | --- |
| Full Attention | 90.2 | 16.8 | 1.0x |
| FlashSparse | 89.4 | 4.0 | 2.7x |

失效边界：当序列长度低于 4K tokens 时，路由元数据开销超过稀疏收益。`;

const HEAVY_SLOP_DRAFT = `## 背景介绍

在当今 AI 时代，大模型不仅是技术演进的产物，更是推动行业范式转移的核心引擎。值得一提的是，Agent 生态正在全面赋能千行百业，构建起护城河与技术闭环。首先，我们要看账本；其次，我们要算清生态闭环账本；最后，我们要用全链路闭环思维看长期账本。本质上，这不只是一次升级，换句话说，它本质上是降维打击，换句话说，谁掌握了生态闭环谁就掌握了未来账本。

## 核心原理解析

值得注意的是，假设某模型耗时 100ms（笔者构造，示例设定，非论文实测），能够极大提升响应速度、显著增强推理精度、全面促进业务增长。不难发现，该架构既是感知抓手也是闭环中枢，而且在复杂任务编排场景中这套系统通过将抽象任务拆解为多层执行节点并与外部工具协同交互从而打通端到端数据链路，同时引入多维度监控指标以持续回流反馈信号并反哺上游策略更新，使得整个智能体系统在面对动态变化的业务需求时能够维持高度一致的交付体验，不断放大组织协同效率并沉淀可复用的知识资产，进而帮助研发与运营团队在激烈竞争环境中快速建立差异化壁垒并实现跨越式突破，相关数据详见参考资料（来源待补）。

## 总结与展望

综上所述，总而言之，毫无疑问，展望未来。`;

describe('slopLinter 0ms anti-AI Slop engine', () => {
  it('handles empty input cleanly without throwing', () => {
    const report = lintTechDraft('   ');
    expect(report.isEmpty).toBe(true);
    expect(report.score).toBe(0);
    expect(report.dimensions).toHaveLength(6);
    expect(report.termHits).toHaveLength(0);
  });

  it('scores hardcore engineering drafts high with full evidence counts', () => {
    const report = lintTechDraft(HARDCORE_DRAFT);
    expect(report.isEmpty).toBe(false);
    expect(report.score).toBeGreaterThanOrEqual(82);
    expect(['S', 'A']).toContain(report.grade);
    expect(report.dimensions).toHaveLength(6);
    expect(report.stats.formulaCount).toBeGreaterThanOrEqual(2);
    expect(report.stats.codeBlockCount).toBe(1);
    expect(report.stats.tableCount).toBe(1);
    expect(report.stats.metricTokenCount).toBeGreaterThanOrEqual(5);
    expect(report.stats.slopHitTotal).toBe(0);
    expect(report.stats.fabricationCount).toBe(0);
  });

  it('flags heavy AI slop buzzwords, fabrication markers, wall paragraphs, and cliche H2 headings', () => {
    const report = lintTechDraft(HEAVY_SLOP_DRAFT);
    expect(report.score).toBeLessThan(48);
    expect(['C', 'D']).toContain(report.grade);

    const hitTerms = new Set(report.termHits.map((h) => h.term));
    for (const term of ['账本', '闭环', '生态', '赋能', '范式转移', '不只是', '本质上', '换句话说', '值得一提的是', '护城河']) {
      expect(hitTerms.has(term)).toBe(true);
    }
    expect(hitTerms.has('笔者构造')).toBe(true);
    expect(hitTerms.has('来源待补')).toBe(true);

    // Fabrication & hollow parallelism alerts
    expect(report.fabricationAlerts.length).toBeGreaterThanOrEqual(3);
    expect(report.stats.parallelismCount).toBeGreaterThanOrEqual(1);

    // Wall-of-text paragraph & cliche H2 headings
    expect(report.stats.longParagraphCount).toBeGreaterThanOrEqual(1);
    expect(report.stats.clicheH2Count).toBeGreaterThanOrEqual(3);
    expect(report.structureAlerts.some((a) => a.kind === 'wall_paragraph')).toBe(true);
    expect(report.structureAlerts.some((a) => a.kind === 'cliche_h2')).toBe(true);

    // Concrete actionable suggestions generated
    expect(report.suggestions.length).toBeGreaterThanOrEqual(3);
    expect(report.suggestions.some((s) => s.priority === 'high')).toBe(true);
  });

  it('ignores slop terms inside fenced code blocks and preserves exact raw character offsets', () => {
    const md = [
      '## 正常标题',
      '```python',
      '# 账本 闭环 赋能 范式转移 笔者构造 来源待补',
      'x = "护城河"',
      '```',
      '这里只有一处真实套话：赋能。',
    ].join('\n');

    const report = lintTechDraft(md);
    expect(report.termHits.map((h) => h.term)).toEqual(['赋能']);
    expect(report.matchSpans).toHaveLength(1);
    const span = report.matchSpans[0];
    expect(md.slice(span.start, span.end)).toBe('赋能');
    expect(span.line).toBe(6);
  });

  it('detects unclosed code fence and unclosed $$ block formulas', () => {
    const broken = '## 截断测试\n\n$$\nE = mc^2\n\n```python\nprint("unfinished")';
    const report = lintTechDraft(broken);
    const integrityDim = report.dimensions.find((d) => d.id === 'truncation_integrity');
    expect(integrityDim).toBeDefined();
    expect(integrityDim!.status).toBe('fail');
    expect(integrityDim!.score).toBeLessThan(50);
  });

  it('extracts runnable python and js/ts blocks while skipping mermaid and json', () => {
    const md = [
      '```mermaid',
      'flowchart TD',
      '  A["Input"] --> B["Output"]',
      '```',
      '```json',
      '{"ok": true}',
      '```',
      '```python',
      'def fib(n):',
      '    return n if n < 2 else fib(n-1) + fib(n-2)',
      'print(fib(6))',
      '```',
      '```ts',
      'const xs = [1, 2, 3].map((x) => x * 2);',
      'console.log(xs);',
      '```',
    ].join('\n');

    const blocks = extractRunnableCodeBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].lang).toBe('python');
    expect(blocks[0].code).toContain('def fib(n):');
    expect(blocks[1].lang).toBe('javascript');
    expect(blocks[1].code).toContain('console.log(xs)');
  });
});

describe('PaperDeconstructor /deconstruct workbench component', () => {
  it('renders cleanly via SSR with 6-dimension dashboard and 4 engineering lenses', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/deconstruct'] },
        React.createElement(ToastProvider, null, React.createElement(PaperDeconstructor)),
      ),
    );
    expect(html).toContain('论文拆解台');
    expect(html).toContain('反 AI Slop 实时体检报告');
    expect(html).toContain('机制拆解');
    expect(html).toContain('审稿人压测');
    expect(html).toContain('脱水改写');
    expect(html).toContain('蓝图与代码');
    expect(html).toContain('深度思考');
  });

  it('sets document.title, streams SSE output, and reveals /lab handoff button for python code', async () => {
    const ssePayload = [
      'event: meta\ndata: {"lens":"blueprint","readonly":true}\n\n',
      'event: reasoning\ndata: {"content":"先构造标准库原型"}\n\n',
      'event: text\ndata: {"content":"### 蓝图原型\\n```python\\nimport math\\nprint(round(math.sqrt(16), 2))\\n```\\n"}\n\n',
      'event: usage\ndata: {"prompt_tokens":80,"completion_tokens":32,"total_tokens":112,"model":"group/blog-main"}\n\n',
      'event: done\ndata: {"ok":true}\n\n',
    ].join('');

    const encoder = new TextEncoder();
    const fakeStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload));
        controller.close();
      },
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(fakeStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/deconstruct?lens=blueprint'] },
            React.createElement(ToastProvider, null, React.createElement(PaperDeconstructor)),
          ),
        );
      });

      expect(document.title).toBe('论文拆解与反Slop体检台 · DevLog');

      const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('流式拆解'),
      );
      expect(runBtn).toBeTruthy();

      await act(async () => {
        runBtn!.click();
      });

      const labBtn = container.querySelector('[data-testid="send-to-lab-btn"]');
      expect(labBtn).toBeTruthy();
      expect(labBtn!.textContent).toContain('/lab');
      expect(container.textContent).toContain('112 total');
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      fetchSpy.mockRestore();
    }
  });
});
