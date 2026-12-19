import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import { ToastProvider } from '../components/Toast';
import PaperDeconstructor from '../pages/PaperDeconstructor';
import {
  buildRefereeReportMarkdown,
  buildReviewer2PoroPrompt,
  evaluateRefereeScorecard,
} from '../utils/refereeScorecard';
import { lintTechDraft } from '../utils/slopLinter';

const ORAL_HARDCORE_PAPER = `## 128K 长上下文下的块稀疏注意力与 HBM 带宽下界

在 Llama-3.1-8B（BF16、32 层、8 KV Head、H100 GPU、block_size=64、seed=42）配置下，单请求 128K KV Cache 占用 16.8 GB，Decode 阶段算术强度不足 4 FLOPs/Byte。

## 理论分析：极值包络路由与误差上界定理

定理 1（注意力质量保留上界）：设查询向量 $Q \\in \\mathbb{R}^{N \\times d}$，按块大小 $B=64$ 聚合键值均值 $\\bar{K}_j$，目标函数与块评分满足：

$$s_{i,j} = \\frac{q_i \\cdot \\bar{K}_j^\\top}{\\sqrt{d}} + \\alpha \\|K_j - \\bar{K}_j\\|_\\infty$$

$$\\| \\text{Attn}(q_i, K, V) - \\text{SparseAttn}_k(q_i, K, V) \\|_2 \\le \\epsilon(\\tau_l, k)$$

在假设注意力熵有界前提下，复杂度从 $O(N^2 d)$ 降至 $O(N k B d)$，理论收敛性保持一致。

\`\`\`mermaid
flowchart LR
  Q["Query Tile"] --> R["Block Envelope Router"]
  R --> S["Top-k SRAM Softmax"]
  S --> O["Output Accumulator"]
\`\`\`

\`\`\`python
import math

def block_sparse_route(q, key_blocks, top_k=2, alpha=0.15):
    scale = 1.0 / math.sqrt(len(q))
    scored = []
    for idx, blk in enumerate(key_blocks):
        mean_k = [sum(col) / len(blk) for col in zip(*blk)]
        dot = sum(qi * ki for qi, ki in zip(q, mean_k)) * scale
        spread = max(abs(v - mean_k[c]) for row in blk for c, v in enumerate(row))
        scored.append((dot + alpha * spread, idx))
    scored.sort(reverse=True)
    return [idx for _, idx in scored[:top_k]]
\`\`\`

\`\`\`python
def estimate_kv_gb(seq_len=131072, layers=32, kv_heads=8, head_dim=128):
    return (2 * seq_len * layers * kv_heads * head_dim * 2) / (1024 ** 3)
\`\`\`

## RULER-128K 基线对照与消融实验

| 方法 | RULER-128K (%) | WikiText PPL | KV 显存 (GB) | Prefill 加速 |
| --- | --- | --- | --- | --- |
| Full Attention Baseline | 90.2 | 5.41 | 16.8 | 1.0× |
| H2O Eviction | 81.5 | 6.18 | 4.2 | 1.8× |
| FlashSparse (Ours) | 89.4 | 5.46 | 4.0 | 2.7× |

| 消融配置 | RULER-128K (%) | HBM 读写下降 (%) | 延迟 (ms) |
| --- | --- | --- | --- |
| w/o 极值包络项 | 85.1 | 69% | 18.4 ms |
| 完整 FlashSparse | 89.4 | 68% | 19.1 ms |

失效边界：当序列长度低于 4K tokens 时，块路由元数据开销导致吞吐反降 6%。

## 参考资料

- [1] Dao et al., FlashAttention-2, https://arxiv.org/abs/2307.08691 (arXiv:2307.08691)
- [2] Official Triton Kernel Reference, https://github.com/Dao-AILab/flash-attention
- [3] Zhang et al., H2O Heavy-Hitter Oracle, https://arxiv.org/abs/2306.14048
- [4] DOI Record: https://doi.org/10.48550/arXiv.2307.08691`;

const HOLLOW_SLOP_DRAFT = `## 背景介绍

在当今 AI 时代，大模型不仅是技术演进的产物，更是推动行业范式转移的革命性、颠覆性核心引擎。值得一提的是，Agent 生态正在全面赋能千行百业，构建起坚不可摧的商业护城河与技术闭环。首先，我们需要理解底层逻辑；其次，我们要算清生态闭环账本；最后，我们要用全链路闭环思维看长期账本。本质上，这是一场划时代的降维打击，换句话说，谁掌握了生态闭环谁就掌握了无限可能。

## 核心原理解析

值得注意的是，假设某模型耗时 100ms（笔者构造，示例设定，非论文实测），能够极大提升响应速度、显著增强推理精度、全面促进业务增长。不难发现，更多细节请参见 https://example.com/fake-paper 以及 TODO（来源待补）。

## 总结与展望

综上所述，总而言之，毫无疑问，展望未来。`;

describe('Wave 16: 0ms NeurIPS / ICLR 5-dimension Referee Scorecard engine', () => {
  it('handles empty input safely with Reject decision and confidence 1', () => {
    const card = evaluateRefereeScorecard('   ');
    expect(card.isEmpty).toBe(true);
    expect(card.overallScore).toBe(1);
    expect(card.decision).toBe('Reject — Needs Empirical Revision');
    expect(card.confidence).toBe(1);
    expect(card.dimensions).toHaveLength(5);
    expect(card.rebuttalChecklist).toHaveLength(0);
  });

  it('enforces strict monotonicity: hardcore evidence-rich paper scores Spotlight/Oral vs hollow slop scores Reject', () => {
    const good = evaluateRefereeScorecard(ORAL_HARDCORE_PAPER);
    const bad = evaluateRefereeScorecard(HOLLOW_SLOP_DRAFT);

    expect(good.isEmpty).toBe(false);
    expect(good.dimensions).toHaveLength(5);
    expect(good.overallScore).toBeGreaterThanOrEqual(8);
    expect(['Oral Top 2%', 'Spotlight', 'Weak Accept']).toContain(good.decision);
    expect(good.confidence).toBeGreaterThanOrEqual(4);

    // Detailed evidence counts populated across all 5 dimensions
    expect(good.evidence.formulas).toBeGreaterThanOrEqual(4);
    expect(good.evidence.complexityTokens).toBeGreaterThanOrEqual(2);
    expect(good.evidence.tables).toBe(2);
    expect(good.evidence.quantMetrics).toBeGreaterThanOrEqual(8);
    expect(good.evidence.codeBlocks).toBeGreaterThanOrEqual(2);
    expect(good.evidence.mermaidDiagrams).toBe(1);
    expect(good.evidence.arxivRefs).toBeGreaterThanOrEqual(2);
    expect(good.evidence.githubRefs).toBe(1);
    expect(good.evidence.doiRefs).toBe(1);
    expect(good.evidence.placeholderPenalties).toBe(0);

    // Every individual dimension strictly beats the hollow slop draft
    expect(bad.overallScore).toBeLessThanOrEqual(4);
    expect(bad.decision).toBe('Reject — Needs Empirical Revision');
    expect(bad.evidence.placeholderPenalties).toBeGreaterThanOrEqual(3);
    expect(good.overallScore).toBeGreaterThan(bad.overallScore + 4);

    for (const goodDim of good.dimensions) {
      const badDim = bad.dimensions.find((d) => d.id === goodDim.id)!;
      expect(goodDim.score).toBeGreaterThan(badDim.score);
    }
  });

  it('penalizes fake placeholder links / TODO and unclosed math, and rewards adding verifiable citations', () => {
    const baseNoRefs = `## 方法与实测

设评分函数 $s_{i,j} = q_i \\cdot k_j / \\sqrt{d}$，复杂度为 $O(N k d)$。

| 方法 | RULER (%) | 延迟 (ms) |
| --- | --- | --- |
| Baseline | 82.0 | 25.0 ms |
| Ours | 88.5 | 14.2 ms |

\`\`\`python
def score(q, k):
    return sum(a * b for a, b in zip(q, k))
\`\`\``;

    const withFakeRefs = `${baseNoRefs}\n\n参考：https://example.com/paper [TODO] 来源待补\n\n$$\nE = mc^2`;
    const withRealRefs = `${baseNoRefs}\n\n## 参考资料\n- https://arxiv.org/abs/2307.08691\n- https://github.com/Dao-AILab/flash-attention\n- https://doi.org/10.48550/arXiv.2307.08691`;

    const cBase = evaluateRefereeScorecard(baseNoRefs);
    const cFake = evaluateRefereeScorecard(withFakeRefs);
    const cReal = evaluateRefereeScorecard(withRealRefs);

    const getDim = (card: ReturnType<typeof evaluateRefereeScorecard>, id: string) =>
      card.dimensions.find((d) => d.id === id)!;

    // Real refs strictly boost Citation & overall score
    expect(getDim(cReal, 'citation').score).toBeGreaterThan(getDim(cBase, 'citation').score + 4);
    expect(cReal.overallScore).toBeGreaterThanOrEqual(cBase.overallScore);

    // Fake placeholders + unclosed $$ penalize Soundness & Citation
    expect(cFake.evidence.unclosedFormulas).toBeGreaterThanOrEqual(1);
    expect(getDim(cFake, 'soundness').score).toBeLessThan(getDim(cBase, 'soundness').score);
    expect(cFake.evidence.placeholderPenalties).toBeGreaterThanOrEqual(3);
    expect(getDim(cFake, 'citation').score).toBeLessThanOrEqual(getDim(cBase, 'citation').score);
  });

  it('generates targeted, gain-sorted Rebuttal Checklist items for missing dimensions', () => {
    const noCitationOrMermaid = `## 理论推导与对比表

目标函数为 $$L(\\theta) = \\mathbb{E}[\\|y - f_\\theta(x)\\|^2]$$，复杂度 $O(N d)$。

| 方法 | Acc (%) | PPL |
| --- | --- | --- |
| Baseline | 78.2 | 6.4 |
| Ours | 84.1 | 5.2 |

该消融实验表明基线对比增益显著。`;

    const card = evaluateRefereeScorecard(noCitationOrMermaid);
    const dimIds = card.rebuttalChecklist.map((r) => r.dimensionId);

    // Missing citations and missing code/mermaid must both appear in Rebuttal Checklist
    expect(dimIds).toContain('citation');
    expect(dimIds).toContain('reproducibility');

    // Checklist must be sorted non-increasing by estimatedGain
    for (let i = 1; i < card.rebuttalChecklist.length; i += 1) {
      expect(card.rebuttalChecklist[i - 1].estimatedGain).toBeGreaterThanOrEqual(
        card.rebuttalChecklist[i].estimatedGain,
      );
    }

    // Hollow slop draft must generate P0 items for Empirical & Citation
    const slopCard = evaluateRefereeScorecard(HOLLOW_SLOP_DRAFT);
    const empItem = slopCard.rebuttalChecklist.find((r) => r.dimensionId === 'empirical');
    const citItem = slopCard.rebuttalChecklist.find((r) => r.dimensionId === 'citation');
    expect(empItem?.priority).toBe('P0');
    expect(citItem?.priority).toBe('P0');
  });

  it('builds NeurIPS/ICLR Markdown report and Reviewer #2 poro-ask prompt cleanly', () => {
    const lintReport = lintTechDraft(HOLLOW_SLOP_DRAFT);
    const scorecard = evaluateRefereeScorecard(HOLLOW_SLOP_DRAFT, { lintReport });

    const md = buildRefereeReportMarkdown({
      title: 'Agent 生态八股样例',
      scorecard,
      lintReport,
      generatedAt: new Date('2026-12-19T18:00:00Z'),
    });

    expect(md).toContain('# NeurIPS / ICLR Peer Review Scorecard: Agent 生态八股样例');
    expect(md).toContain('Reject — Needs Empirical Revision');
    expect(md).toContain('## 1. Five-Dimension Quantitative Audit (0ms)');
    expect(md).toContain('| **Soundness**');
    expect(md).toContain('| **Empirical Grounding**');
    expect(md).toContain('| **Reproducibility**');
    expect(md).toContain('| **Signal-to-Noise**');
    expect(md).toContain('| **Citation & Attribution**');
    expect(md).toContain('## 2. Top Strengths');
    expect(md).toContain('## 3. Top Weaknesses & Risk Flags');
    expect(md).toContain('## 4. Prioritized Rebuttal Action Checklist');
    expect(md).toContain('- [ ] **[P0');

    const prompt = buildReviewer2PoroPrompt({
      title: 'Agent 生态八股样例',
      draft: HOLLOW_SLOP_DRAFT,
      scorecard,
    });
    expect(prompt).toContain('Reviewer #2');
    expect(prompt).toContain('Agent 生态八股样例');
    expect(prompt).toContain('Rebuttal');
    expect(prompt).toContain(`${scorecard.overallScore}/10`);
  });
});

describe('Wave 16: PaperDeconstructor UI integration & AST zero-violation audit', () => {
  it('renders 5-dimension Referee Scorecard panel, SVG radar, and Rebuttal actions via SSR without breaking Wave 6/12 UI', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/deconstruct'] },
        React.createElement(ToastProvider, null, React.createElement(PaperDeconstructor)),
      ),
    );

    // Wave 16 panel
    expect(html).toContain('referee-scorecard-panel');
    expect(html).toContain('顶会审稿人五维评分卡');
    expect(html).toContain('referee-radar-svg');
    expect(html).toContain('Soundness');
    expect(html).toContain('Empirical Grounding');
    expect(html).toContain('Reproducibility');
    expect(html).toContain('Signal-to-Noise');
    expect(html).toContain('Citation &amp; Attribution');
    expect(html).toContain('导出评审报告 (.md)');
    expect(html).toContain('模拟 Reviewer #2 灵魂拷问');

    // Wave 6 & Wave 12 zero-regression check
    expect(html).toContain('反 AI Slop 实时体检报告');
    expect(html).toContain('paragraph-density-heatmap');
    expect(html).toContain('导出 OpenReview (.md)');
  });

  it('reacts to preset switch, checks off Rebuttal items, exports .md report, and dispatches poro-ask for Reviewer #2', async () => {
    const origCreateObjectURL = (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
    const origRevokeObjectURL = (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
    const createObjectURLMock = vi.fn().mockReturnValue('blob:referee-scorecard-test');
    const revokeObjectURLMock = vi.fn();
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = createObjectURLMock;
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = revokeObjectURLMock;

    let downloadedFilename = '';
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadedFilename = this.download;
    });

    let capturedMarkdown = '';
    const OrigBlob = globalThis.Blob;
    const blobSpy = vi.spyOn(globalThis, 'Blob').mockImplementation((parts?: BlobPart[], opts?: BlobPropertyBag) => {
      if (parts && typeof parts[0] === 'string') {
        capturedMarkdown = parts[0];
      }
      return new OrigBlob(parts, opts);
    });

    const poroEvents: string[] = [];
    const onPoroAsk = (evt: Event) => {
      const detail = (evt as CustomEvent<{ question?: string }>).detail;
      if (detail?.question) poroEvents.push(detail.question);
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/deconstruct'] },
            React.createElement(ToastProvider, null, React.createElement(PaperDeconstructor)),
          ),
        );
      });

      // Default FlashSparse preset -> high score (Weak Accept / Spotlight / Oral)
      const initialDecision = container.querySelector('[data-testid="referee-decision-badge"]')?.textContent || '';
      expect(['Oral Top 2%', 'Spotlight', 'Weak Accept']).toContain(initialDecision.trim());

      const radarPolygon = container.querySelector('[data-testid="referee-radar-polygon"]');
      expect(radarPolygon?.getAttribute('points')).toBeTruthy();

      // Switch to heavy AI slop sample -> drops to Reject
      const slopSampleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('重度 AI Slop 反面样本'),
      );
      expect(slopSampleBtn).toBeTruthy();

      await act(async () => {
        slopSampleBtn!.click();
      });

      const slopDecision = container.querySelector('[data-testid="referee-decision-badge"]')?.textContent || '';
      expect(slopDecision.trim()).toBe('Reject — Needs Empirical Revision');

      const p0Items = container.querySelectorAll('[data-testid^="rebuttal-item-"][data-priority="P0"]');
      expect(p0Items.length).toBeGreaterThanOrEqual(2);

      // Toggle first rebuttal checklist checkbox
      const firstToggleBtn = p0Items[0].querySelector('button') as HTMLButtonElement | null;
      expect(firstToggleBtn).toBeTruthy();
      await act(async () => {
        firstToggleBtn!.click();
      });
      expect(container.querySelector('[data-testid="referee-rebuttal-list"]')?.textContent).toContain('已完成 1 /');

      // Trigger Reviewer #2 poro-ask dispatch
      const reviewer2Btn = container.querySelector('[data-testid="ask-reviewer2-poro-btn"]') as HTMLButtonElement | null;
      expect(reviewer2Btn).toBeTruthy();
      await act(async () => {
        reviewer2Btn!.click();
      });
      expect(poroEvents).toHaveLength(1);
      expect(poroEvents[0]).toContain('Reviewer #2');
      expect(poroEvents[0]).toContain('Reject — Needs Empirical Revision');

      // Export NeurIPS/ICLR Referee Scorecard .md
      const exportBtn = container.querySelector('[data-testid="export-referee-report-btn"]') as HTMLButtonElement | null;
      expect(exportBtn).toBeTruthy();
      await act(async () => {
        exportBtn!.click();
      });
      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:referee-scorecard-test');
      expect(downloadedFilename).toMatch(/^referee-scorecard-.*\.md$/);
      expect(capturedMarkdown).toContain('# NeurIPS / ICLR Peer Review Scorecard:');
      expect(capturedMarkdown).toContain('## 4. Prioritized Rebuttal Action Checklist');
    } finally {
      window.removeEventListener('poro-ask', onPoroAsk);
      await act(async () => {
        root.unmount();
      });
      container.remove();
      anchorClickSpy.mockRestore();
      blobSpy.mockRestore();
      (URL as unknown as { createObjectURL?: unknown }).createObjectURL = origCreateObjectURL;
      (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('passes TypeScript AST audit: zero native alert() calls and zero React Hook (#310) ordering violations', () => {
    const frontendRoot = path.resolve(__dirname, '..');
    const filesToCheck = [
      path.join(frontendRoot, 'pages', 'PaperDeconstructor.tsx'),
      path.join(frontendRoot, 'utils', 'refereeScorecard.ts'),
    ];

    const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);
    const GUARDED_HOOKS = new Set([
      'useState',
      'useEffect',
      'useMemo',
      'useCallback',
      'useRef',
      'useContext',
      'usePageMeta',
    ]);

    const alertViolations: string[] = [];
    const hookViolations: string[] = [];

    for (const filePath of filesToCheck) {
      const source = fs.readFileSync(filePath, 'utf8');
      const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);

      const isAlertExpr = (expr: ts.Expression): boolean => {
        if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
          return isAlertExpr(expr.expression);
        }
        if (ts.isIdentifier(expr) && expr.text === 'alert') return true;
        if (
          ts.isPropertyAccessExpression(expr) &&
          expr.name.text === 'alert' &&
          ts.isIdentifier(expr.expression) &&
          ALERT_RECEIVERS.has(expr.expression.text)
        ) {
          return true;
        }
        return false;
      };

      const visitAlert = (node: ts.Node) => {
        if (ts.isCallExpression(node) && isAlertExpr(node.expression)) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          alertViolations.push(`${path.basename(filePath)}:${line}`);
        }
        ts.forEachChild(node, visitAlert);
      };
      visitAlert(sf);

      if (filePath.endsWith('.tsx')) {
        const getHookName = (expr: ts.Expression): string | null => {
          if (ts.isIdentifier(expr) && GUARDED_HOOKS.has(expr.text)) return expr.text;
          if (
            ts.isPropertyAccessExpression(expr) &&
            ts.isIdentifier(expr.expression) &&
            expr.expression.text === 'React' &&
            GUARDED_HOOKS.has(expr.name.text)
          ) {
            return `React.${expr.name.text}`;
          }
          return null;
        };

        const containsDirectReturn = (node: ts.Node): boolean => {
          let found = false;
          const walk = (cur: ts.Node) => {
            if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
            if (ts.isReturnStatement(cur)) {
              found = true;
              return;
            }
            ts.forEachChild(cur, walk);
          };
          walk(node);
          return found;
        };

        const findHooksInSubtree = (node: ts.Node): string[] => {
          const hits: string[] = [];
          const walk = (cur: ts.Node) => {
            if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
            if (ts.isCallExpression(cur)) {
              const name = getHookName(cur.expression);
              if (name) {
                const line = sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1;
                hits.push(`${name}@L${line}`);
              }
            }
            ts.forEachChild(cur, walk);
          };
          walk(node);
          return hits;
        };

        const checkComponentBody = (body: ts.Block) => {
          let sawReturn = false;
          for (const stmt of body.statements) {
            if (sawReturn) {
              for (const h of findHooksInSubtree(stmt)) {
                hookViolations.push(`after-early-return:${h}`);
              }
            }
            if (ts.isIfStatement(stmt)) {
              for (const h of findHooksInSubtree(stmt.thenStatement)) {
                hookViolations.push(`inside-if:${h}`);
              }
              if (stmt.elseStatement) {
                for (const h of findHooksInSubtree(stmt.elseStatement)) {
                  hookViolations.push(`inside-else:${h}`);
                }
              }
            }
            if (ts.isReturnStatement(stmt) || containsDirectReturn(stmt)) {
              sawReturn = true;
            }
          }
        };

        const visitComponents = (node: ts.Node) => {
          if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            /^[A-Z]/.test(node.name.text) &&
            node.initializer &&
            ts.isArrowFunction(node.initializer) &&
            ts.isBlock(node.initializer.body)
          ) {
            checkComponentBody(node.initializer.body);
          }
          ts.forEachChild(node, visitComponents);
        };
        visitComponents(sf);
      }
    }

    expect(alertViolations).toEqual([]);
    expect(hookViolations).toEqual([]);
  });
});
