import React, { act } from 'react';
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
  analyzeParagraphDensity,
  buildOpenReviewMarkdown,
  compareDeslopMetrics,
  computeLineDiff,
  computeOpenReviewRatings,
  lintTechDraft,
} from '../utils/slopLinter';

const MIXED_DRAFT = `## 128K 长上下文 HBM 带宽瓶颈

在 128K 序列长度与 Llama-3.1-8B 配置下，单请求 KV Cache 占用 16.8 GB，Decode 阶段受限于 HBM 带宽，实测吞吐提升 2.7x，延迟下降 42%。

$$s_{i,j} = \\frac{q_i \\cdot \\bar{K}_j^\\top}{\\sqrt{d}} + \\alpha \\|K_j - \\bar{K}_j\\|_\\infty$$

这一设计思路起源于早期分块存储架构，工程团队在多轮迭代中逐步调整了缓存回收策略，使其更容易集成到现有推理服务框架中。

## 核心原理解析

在当今 AI 时代，大模型不仅是技术演进的产物，更是推动行业范式转移的核心引擎。值得一提的是，Agent 生态正在全面赋能千行百业，构建起商业护城河与技术闭环，假设某模型耗时 100ms（笔者构造，示例设定，非论文实测），详情见参考资料（来源待补）。`;

const SLOP_BEFORE = `## 背景介绍

在当今 AI 时代，大模型不仅是技术演进的产物，更是推动行业范式转移的核心引擎。值得一提的是，Agent 生态正在全面赋能千行百业，构建起坚不可摧的商业护城河与技术闭环。首先，我们需要理解其底层逻辑；其次，我们要算清投入产出的账本；最后，我们要用全链路闭环思维审视整个生态的长期账本。本质上，这不只是一次工具升级，换句话说，它本质上是一场降维打击，换句话说，谁掌握了生态闭环谁就掌握了未来账本。

## 核心原理解析

值得注意的是，假设某模型耗时 100ms（笔者构造，示例设定，非论文实测），经过多步优化后能够极大提升响应速度、显著增强推理精度、全面促进业务增长。不难发现，该架构既是感知抓手也是闭环中枢，相关数据详见参考资料（来源待补）。

## 总结与展望

综上所述，总而言之，毫无疑问，展望未来，AI Agent 生态闭环将持续赋能千行百业。`;

const DESLOP_AFTER = `## 128K 推理 KV Cache 显存瓶颈与块稀疏路由

在 Llama-3.1-8B（BF16）配置下，128K 上下文 KV Cache 占用 16.8 GB，Decode 阶段受 HBM 带宽限制。

$$s_{i,j} = \\frac{q_i \\cdot \\bar{K}_j^\\top}{\\sqrt{d}}$$

| 方法 | KV 显存 (GB) | 加速比 |
| --- | --- | --- |
| Full Attention | 16.8 | 1.0x |
| FlashSparse | 4.0 | 2.7x |

实测 HBM 流量下降 68%，复杂度由 $O(N^2 d)$ 降至 $O(N k B d)$。`;

describe('Wave 12: paragraph density heatmap, LCS line diff & OpenReview report', () => {
  it('classifies high / medium / low density segments with exact raw character offsets', () => {
    expect(analyzeParagraphDensity('   ')).toEqual([]);

    const segments = analyzeParagraphDensity(MIXED_DRAFT);
    expect(segments.length).toBe(4);

    // 0: Quantified metrics + engineering terms -> high (green)
    expect(segments[0].level).toBe('high');
    expect(segments[0].metricCount).toBeGreaterThanOrEqual(3);
    expect(segments[0].heading).toBe('128K 长上下文 HBM 带宽瓶颈');

    // 1: Display math block -> high (green)
    expect(segments[1].level).toBe('high');
    expect(segments[1].hasFormula).toBe(true);

    // 2: Plain descriptive prose without formulas/metrics/slop -> medium (yellow)
    expect(segments[2].level).toBe('medium');

    // 3: Heavy slop + fabrication markers -> low (red)
    expect(segments[3].level).toBe('low');
    expect(segments[3].slopCount).toBeGreaterThanOrEqual(4);
    expect(segments[3].fabricationCount).toBeGreaterThanOrEqual(2);
    expect(segments[3].heading).toBe('核心原理解析');

    // Exact charStart / charEnd alignment
    const normalized = MIXED_DRAFT.replace(/\r\n/g, '\n');
    for (const seg of segments) {
      const sliced = normalized.slice(seg.charStart, seg.charEnd);
      expect(sliced.length).toBeGreaterThan(0);
      expect(seg.lineEnd).toBeGreaterThanOrEqual(seg.lineStart);
    }
  });

  it('does not misclassify code blocks containing slop comments as red segments', () => {
    const md = [
      '## 核函数样例',
      '```python',
      '# 账本 闭环 赋能 范式转移 笔者构造',
      'def tile_matmul(a, b):',
      '    return sum(x * y for x, y in zip(a, b))',
      '```',
    ].join('\n');

    const segments = analyzeParagraphDensity(md);
    expect(segments).toHaveLength(1);
    expect(segments[0].level).toBe('high');
    expect(segments[0].hasCode).toBe(true);
    expect(segments[0].slopCount).toBe(0);
    expect(segments[0].fabricationCount).toBe(0);
  });

  it('computes accurate LCS line-level diff with line numbers and counts', () => {
    expect(computeLineDiff('', '')).toEqual({
      lines: [],
      addedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
    });

    const a = ['line 1', 'remove me', 'keep mid', 'old tail'].join('\n');
    const b = ['line 1', 'keep mid', 'inserted line', 'new tail'].join('\r\n');
    const diff = computeLineDiff(a, b);

    expect(diff.unchangedCount).toBe(2);
    expect(diff.removedCount).toBe(2);
    expect(diff.addedCount).toBe(2);

    const removedTexts = diff.lines.filter((l) => l.type === 'remove').map((l) => l.text);
    const addedTexts = diff.lines.filter((l) => l.type === 'add').map((l) => l.text);
    expect(removedTexts).toEqual(['remove me', 'old tail']);
    expect(addedTexts).toEqual(['inserted line', 'new tail']);

    // Reconstructing original and revised from diff lines must match exactly
    const rebuiltOld = diff.lines.filter((l) => l.type !== 'add').map((l) => l.text).join('\n');
    const rebuiltNew = diff.lines.filter((l) => l.type !== 'remove').map((l) => l.text).join('\n');
    expect(rebuiltOld).toBe(a);
    expect(rebuiltNew).toBe(b.replace(/\r\n/g, '\n'));
  });

  it('computes deslop compression rate, score jump, and eliminated slop count', () => {
    const cmp = compareDeslopMetrics(SLOP_BEFORE, DESLOP_AFTER);
    expect(cmp.originalChars).toBeGreaterThan(cmp.revisedChars);
    expect(cmp.compressionPercent).toBeGreaterThan(0);
    expect(cmp.revisedScore).toBeGreaterThan(cmp.originalScore + 25);
    expect(cmp.scoreDelta).toBe(cmp.revisedScore - cmp.originalScore);
    expect(cmp.slopEliminated).toBeGreaterThanOrEqual(8);
    expect(cmp.fabricationEliminated).toBeGreaterThanOrEqual(2);
    expect(cmp.diff.addedCount).toBeGreaterThan(0);
    expect(cmp.diff.removedCount).toBeGreaterThan(0);
  });

  it('generates structured OpenReview Markdown with standard ratings, heatmap summary, diff, and AI review', () => {
    const report = lintTechDraft(SLOP_BEFORE);
    const segments = analyzeParagraphDensity(SLOP_BEFORE);
    const cmp = compareDeslopMetrics(SLOP_BEFORE, DESLOP_AFTER);
    const ratings = computeOpenReviewRatings(report, true);

    expect(ratings.overall).toBeGreaterThanOrEqual(1);
    expect(ratings.overall).toBeLessThanOrEqual(10);
    expect(ratings.soundness).toBeGreaterThanOrEqual(1);
    expect(ratings.soundness).toBeLessThanOrEqual(4);
    expect(ratings.confidence).toBe(4);

    const md = buildOpenReviewMarkdown({
      title: 'Agent 生态注水测试稿',
      draft: SLOP_BEFORE,
      lintReport: report,
      densitySegments: segments,
      lens: 'deslop',
      aiOutput: DESLOP_AFTER,
      deslopComparison: cmp,
      generatedAt: new Date('2026-12-19T12:00:00Z'),
    });

    expect(md).toContain('# Official Review (OpenReview Style): Agent 生态注水测试稿');
    expect(md).toContain('## 1. Overall Rating & Recommendation');
    expect(md).toContain('| **Soundness** |');
    expect(md).toContain('| **Presentation** |');
    expect(md).toContain('| **Contribution / Signal** |');
    expect(md).toContain('| **Confidence** | 4 / 5 |');
    expect(md).toContain('## 2. Quantitative 6-Dimension Anti-Slop Audit (0ms)');
    expect(md).toContain('## 3. Paragraph Information Density Heatmap');
    expect(md).toContain('重点减脂段落清单');
    expect(md).toContain('## 5. De-Slop Compression & Diff Telemetry');
    expect(md).toContain('## 6. AI Deep Critic Findings');
    expect(md).toContain('FlashSparse');
  });
});

describe('Wave 12: PaperDeconstructor UI integration (heatmap jump, deslop diff, OpenReview export)', () => {
  it('renders paragraph density heatmap and OpenReview export buttons via SSR', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/deconstruct'] },
        React.createElement(ToastProvider, null, React.createElement(PaperDeconstructor)),
      ),
    );
    expect(html).toContain('段落级信息密度热力谱');
    expect(html).toContain('paragraph-density-heatmap');
    expect(html).toContain('导出 OpenReview (.md)');
    expect(html).toContain('复制评审单');
  });

  it('clicks a red heatmap segment to scroll-focus the paragraph, toggles deslop Diff view, and exports OpenReview .md', async () => {
    const ssePayload = [
      'event: meta\ndata: {"lens":"deslop","readonly":true}\n\n',
      `event: text\ndata: ${JSON.stringify({ content: DESLOP_AFTER })}\n\n`,
      'event: usage\ndata: {"prompt_tokens":120,"completion_tokens":88,"total_tokens":208,"model":"group/blog-main"}\n\n',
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

    const origCreateObjectURL = (URL as any).createObjectURL;
    const origRevokeObjectURL = (URL as any).revokeObjectURL;
    const createObjectURLMock = vi.fn().mockReturnValue('blob:openreview-test');
    const revokeObjectURLMock = vi.fn();
    (URL as any).createObjectURL = createObjectURLMock;
    (URL as any).revokeObjectURL = revokeObjectURLMock;
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    let downloadedFilename = '';
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadedFilename = this.download;
    });

    let capturedBlobText = '';
    const origBlob = globalThis.Blob;
    const blobSpy = vi.spyOn(globalThis, 'Blob').mockImplementation((parts?: BlobPart[], opts?: BlobPropertyBag) => {
      if (parts && typeof parts[0] === 'string') {
        capturedBlobText = parts[0];
      }
      return new origBlob(parts, opts);
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/deconstruct?lens=deslop'] },
            React.createElement(ToastProvider, null, React.createElement(PaperDeconstructor)),
          ),
        );
      });

      // 1) Load heavy AI slop preset (switches to highlight view with red density blocks)
      const slopSampleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('重度 AI Slop 反面样本'),
      );
      expect(slopSampleBtn).toBeTruthy();

      await act(async () => {
        slopSampleBtn!.click();
      });

      const redBlocks = container.querySelectorAll('[data-density-level="low"]');
      expect(redBlocks.length).toBeGreaterThanOrEqual(2);

      // Click first red heatmap button and verify scroll focus + banner
      const firstRedHeatmapBtn = container.querySelector(
        '[data-testid^="heatmap-block-"][data-density-level="low"]',
      ) as HTMLButtonElement | null;
      expect(firstRedHeatmapBtn).toBeTruthy();

      await act(async () => {
        firstRedHeatmapBtn!.click();
      });

      expect(scrollIntoViewMock).toHaveBeenCalled();
      const focusBanner = container.querySelector('[data-testid="focused-segment-banner"]');
      expect(focusBanner).toBeTruthy();
      expect(focusBanner!.textContent).toContain('已定位段落 #1');

      // 2) Run deslop streaming lens and toggle Diff & Telemetry view
      const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('流式拆解'),
      );
      expect(runBtn).toBeTruthy();

      await act(async () => {
        runBtn!.click();
      });

      const toggleDiffBtn = container.querySelector('[data-testid="toggle-deslop-diff-btn"]') as HTMLButtonElement | null;
      expect(toggleDiffBtn).toBeTruthy();
      expect(toggleDiffBtn!.textContent).toContain('原稿 vs 精修 Diff');

      await act(async () => {
        toggleDiffBtn!.click();
      });

      const diffPanel = container.querySelector('[data-testid="deslop-diff-panel"]');
      expect(diffPanel).toBeTruthy();
      expect(diffPanel!.textContent).toContain('字数压缩减脂率');
      expect(diffPanel!.textContent).toContain('反 Slop 体检分跃升');
      expect(diffPanel!.textContent).toContain('消除');

      const removedRows = container.querySelectorAll('[data-diff-type="remove"]');
      const addedRows = container.querySelectorAll('[data-diff-type="add"]');
      expect(removedRows.length).toBeGreaterThan(0);
      expect(addedRows.length).toBeGreaterThan(0);

      // 3) Export OpenReview .md report
      const exportBtn = container.querySelector(
        '[data-testid="export-openreview-download-btn"]',
      ) as HTMLButtonElement | null;
      expect(exportBtn).toBeTruthy();

      await act(async () => {
        exportBtn!.click();
      });

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:openreview-test');
      expect(downloadedFilename).toMatch(/^openreview-.*\.md$/);
      expect(capturedBlobText).toContain('# Official Review (OpenReview Style):');
      expect(capturedBlobText).toContain('## 1. Overall Rating & Recommendation');
      expect(capturedBlobText).toContain('## 5. De-Slop Compression & Diff Telemetry');
      expect(capturedBlobText).toContain('FlashSparse');
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      fetchSpy.mockRestore();
      anchorClickSpy.mockRestore();
      (URL as any).createObjectURL = origCreateObjectURL;
      (URL as any).revokeObjectURL = origRevokeObjectURL;
      blobSpy.mockRestore();
    }
  });
});
