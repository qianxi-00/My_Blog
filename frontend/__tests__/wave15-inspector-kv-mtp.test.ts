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
import ModelInspector from '../pages/ModelInspector';
import {
  KV_BLOCK_SIZES,
  MTP_PRESETS,
  PAGED_KV_PRESETS,
  buildKvMtpPoroPrompt,
  buildKvMtpReportAppendix,
  computeChainExpectedTokens,
  computeTreeEffectiveAlpha,
  computeTreeVerifyOverhead,
  normalizeInspectorLens,
  simulateMtpSpeculative,
  simulatePagedKvCache,
} from '../utils/kvAndMtpSim';

// ============================================================================
// 1. 透镜 #7：PagedAttention & RadixAttention Prefix Caching 数值不变量
// ============================================================================

describe('Lens 7: PagedAttention & RadixAttention Prefix Caching 物理块仿真', () => {
  it('enforces strict memory savings hierarchy (Radix <= Paged <= Contiguous) across all presets and block sizes', () => {
    for (const preset of PAGED_KV_PRESETS) {
      for (const blockSize of KV_BLOCK_SIZES) {
        const res = simulatePagedKvCache({
          ...preset.config,
          blockSize,
        });
        const { contiguous, paged, radix } = res.strategies;

        // 物理块占用严格单调不增：Radix <= Paged <= Contiguous
        expect(radix.allocatedBlocks).toBeLessThanOrEqual(paged.allocatedBlocks);
        expect(paged.allocatedBlocks).toBeLessThanOrEqual(contiguous.allocatedBlocks);

        // 连续预分配守恒：active + externalWaste === allocatedSlots，内部碎片为 0
        expect(contiguous.internalFragTokens).toBe(0);
        expect(contiguous.physicalActiveTokens + contiguous.externalReserveWasteTokens).toBe(
          contiguous.allocatedTokenSlots,
        );

        // PagedAttention 彻底消除外部预留浪费，且页尾内部碎片受限于 N * (B - 1)
        expect(paged.externalReserveWasteTokens).toBe(0);
        expect(paged.externalWasteRatePct).toBe(0);
        expect(paged.internalFragTokens).toBeLessThanOrEqual(
          preset.config.requests.length * (blockSize - 1),
        );
        expect(paged.physicalActiveTokens + paged.internalFragTokens).toBe(
          paged.allocatedTokenSlots,
        );

        // RadixAttention 物理槽位守恒：physicalActive + internalFrag === allocatedSlots
        expect(radix.externalReserveWasteTokens).toBe(0);
        expect(radix.physicalActiveTokens + radix.internalFragTokens).toBe(
          radix.allocatedTokenSlots,
        );

        // 当 ≥2 路请求共享 ≥1 满块前缀时，Radix 严格省块且 RefCount > 1
        if (res.sharedUserCount >= 2 && res.sharedFullPrefixBlocks >= 1) {
          expect(radix.allocatedBlocks).toBeLessThan(paged.allocatedBlocks);
          expect(res.savedBlocksByRadixVsPaged).toBe(
            res.sharedFullPrefixBlocks * (res.sharedUserCount - 1),
          );
          const sharedBlocks = res.radixPhysicalBlocks.filter((b) => b.kind === 'shared-prefix');
          expect(sharedBlocks.length).toBe(res.sharedFullPrefixBlocks);
          for (const blk of sharedBlocks) {
            expect(blk.refCount).toBe(res.sharedUserCount);
            expect(blk.refCount).toBeGreaterThan(1);
            expect(blk.filledTokens).toBe(blockSize);
            expect(blk.fragTokens).toBe(0);
          }
        }
      }
    }
  });

  it('tracks unaligned prefix remainder under Copy-on-Write and reflects block size fragmentation tradeoff', () => {
    const base = {
      maxSeqLen: 2048,
      sharedPrefixTokens: 40,
      requests: [
        { id: 'R1', label: 'A', color: '#0284c7', usesSharedPrefix: true, uniquePromptTokens: 17, generatedTokens: 8 },
        { id: 'R2', label: 'B', color: '#7c3aed', usesSharedPrefix: true, uniquePromptTokens: 21, generatedTokens: 12 },
        { id: 'R3', label: 'C', color: '#059669', usesSharedPrefix: true, uniquePromptTokens: 14, generatedTokens: 5 },
      ],
    };

    const atBlock32 = simulatePagedKvCache({ ...base, blockSize: 32 });
    const atBlock8 = simulatePagedKvCache({ ...base, blockSize: 8 });

    // 40 tok 在 Block=32 下只有 1 满块共享 + 8 tok 未对齐 CoW 尾余；在 Block=8 下有 5 满块共享 + 0 尾余
    expect(atBlock32.sharedFullPrefixBlocks).toBe(1);
    expect(atBlock32.unalignedPrefixRemainder).toBe(8);
    expect(atBlock8.sharedFullPrefixBlocks).toBe(5);
    expect(atBlock8.unalignedPrefixRemainder).toBe(0);

    // Block=8 的内部碎片严格低于 Block=32
    expect(atBlock8.strategies.paged.internalFragRatePct).toBeLessThan(
      atBlock32.strategies.paged.internalFragRatePct,
    );
    expect(atBlock8.strategies.radix.savingsVsPagedPct).toBeGreaterThan(
      atBlock32.strategies.radix.savingsVsPagedPct,
    );
  });
});

// ============================================================================
// 2. 透镜 #8：DeepSeek MTP & EAGLE 树状投机解码公式精度与负优化边界
// ============================================================================

describe('Lens 8: DeepSeek MTP & EAGLE 树状投机解码数值引擎', () => {
  it('matches exact closed-form geometric expectation and chain speedup formula for B=1', () => {
    const alpha = 0.8;
    const K = 4;
    const c = 0.05;

    const expectedExact = (1 - Math.pow(alpha, K + 1)) / (1 - alpha); // 3.3616
    const speedupExact = expectedExact / (1 + K * c); // 3.3616 / 1.20 = 2.801333...

    expect(computeChainExpectedTokens(alpha, K)).toBeCloseTo(expectedExact, 10);
    expect(computeTreeEffectiveAlpha(alpha, 1)).toBeCloseTo(alpha, 10);
    expect(computeTreeVerifyOverhead(K, 1)).toBe(0);

    const res = simulateMtpSpeculative({
      alpha,
      specDepthK: K,
      branchFactorB: 1,
      draftCostRatioC: c,
    });
    expect(res.effectiveAlpha).toBeCloseTo(alpha, 10);
    expect(res.expectedTokens).toBeCloseTo(expectedExact, 10);
    expect(res.chainExpectedTokens).toBeCloseTo(expectedExact, 10);
    expect(res.treeOverhead).toBe(0);
    expect(res.roundCost).toBeCloseTo(1 + K * c, 10);
    expect(res.speedup).toBeCloseTo(speedupExact, 10);
    expect(res.chainSpeedup).toBeCloseTo(speedupExact, 10);
    expect(res.isNegativeOptimization).toBe(false);
  });

  it('shows monotonic acceptance lift with tree branching B>1 and detects negative optimization boundary', () => {
    const chain = simulateMtpSpeculative({
      alpha: 0.72,
      specDepthK: 4,
      branchFactorB: 1,
      draftCostRatioC: 0.05,
    });
    const treeB2 = simulateMtpSpeculative({
      alpha: 0.72,
      specDepthK: 4,
      branchFactorB: 2,
      draftCostRatioC: 0.05,
    });
    const treeB3 = simulateMtpSpeculative({
      alpha: 0.72,
      specDepthK: 4,
      branchFactorB: 3,
      draftCostRatioC: 0.05,
    });

    expect(treeB2.effectiveAlpha).toBeGreaterThan(chain.effectiveAlpha);
    expect(treeB3.effectiveAlpha).toBeGreaterThan(treeB2.effectiveAlpha);
    expect(treeB2.expectedTokens).toBeGreaterThan(chain.expectedTokens);
    expect(treeB2.treeOverhead).toBeGreaterThan(0);

    // 负优化物理边界：低接受率 α=0.38 + 高深度 K=7 + 重草稿开销 c=0.18 -> Speedup < 1.0x
    const trap = simulateMtpSpeculative(
      MTP_PRESETS.find((p) => p.id === 'negative-opt-trap')!.config,
    );
    expect(trap.speedup).toBeLessThan(1.0);
    expect(trap.isNegativeOptimization).toBe(true);
    expect(trap.diagnosticNote).toContain('负优化');

    // 验证最优深度 K* 是 depthSweep[0..8] 的全局极大值
    const maxSweepSpeedup = Math.max(...chain.depthSweep.map((p) => p.treeSpeedup));
    expect(chain.optimalSpeedup).toBeCloseTo(maxSweepSpeedup, 8);
    expect(chain.depthSweep[chain.optimalK].treeSpeedup).toBeCloseTo(chain.optimalSpeedup, 8);

    // 验证盈亏平衡阈值 breakEvenAlpha 的物理精确性
    const targetConfig = { alpha: 0.6, specDepthK: 5, branchFactorB: 1, draftCostRatioC: 0.14 };
    const midRes = simulateMtpSpeculative(targetConfig);
    expect(midRes.breakEvenAlpha).toBeGreaterThan(0.3);
    expect(midRes.breakEvenAlpha).toBeLessThan(0.95);
    const above = simulateMtpSpeculative({
      ...targetConfig,
      alpha: Math.min(0.95, midRes.breakEvenAlpha + 0.02),
    });
    const below = simulateMtpSpeculative({
      ...targetConfig,
      alpha: Math.max(0.3, midRes.breakEvenAlpha - 0.02),
    });
    expect(above.speedup).toBeGreaterThan(1.0);
    expect(below.speedup).toBeLessThan(1.0);

    // 验证候选 Token 树包含 root 与 target-bonus 节点，树分支模式包含额外兄弟节点
    expect(treeB3.treeNodes.some((n) => n.status === 'root')).toBe(true);
    expect(treeB3.treeNodes.some((n) => n.status === 'bonus')).toBe(true);
    expect(treeB3.treeNodes.length).toBeGreaterThan(chain.treeNodes.length);
  });
});

// ============================================================================
// 3. ModelInspector 3.0：4×2=8 大透镜切换、?lens= 深链与 poro-ask 集成验证
// ============================================================================

describe('ModelInspector 3.0 UI: 4×2 八大透镜、?lens= 深链与交互验证', () => {
  it('normalizes all 8 lens IDs and renders symmetric 4x2 tablist in static markup', () => {
    const all8 = ['bpe', 'rope', 'moe', 'sampling', 'attention', 'precision', 'paged-kv', 'mtp-tree'] as const;
    for (const id of all8) {
      expect(normalizeInspectorLens(id)).toBe(id);
    }
    expect(normalizeInspectorLens('nonexistent')).toBe('bpe');
    expect(normalizeInspectorLens(null)).toBe('bpe');

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/inspector'] },
        React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
      ),
    );
    expect(html).toContain('lg:grid-cols-4');
    expect(html).toContain('lg:grid-cols-3');
    for (const id of all8) {
      expect(html).toContain(`data-inspector-tab="${id}"`);
    }
    expect(html).toContain('🧱 PagedAttention 与前缀共享物理块');
    expect(html).toContain('🌲 MTP / EAGLE 树状投机解码');
  });

  it('deep-links ?lens=paged-kv & ?lens=mtp-tree, exercises interactive controls, and dispatches poro-ask', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const poroPayloads: string[] = [];
    const onPoro = (ev: Event) => {
      const ce = ev as CustomEvent<{ question?: string }>;
      poroPayloads.push(ce.detail?.question ?? '');
    };
    window.addEventListener('poro-ask', onPoro);

    // 1) 直接深链进入 ?lens=paged-kv
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/inspector?lens=paged-kv'] },
          React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
        ),
      );
    });

    expect(container.querySelectorAll('[role="tab"]').length).toBe(8);
    expect(container.querySelectorAll('[data-inspector-panel="paged-kv"]').length).toBe(1);
    expect(container.querySelector('[data-kv-shared="1"]')).not.toBeNull();

    // 切换物理块粒度 16 -> 32，点击共享前缀物理块触发探针
    const bs32Btn = container.querySelector('[data-kv-blocksize="32"]') as HTMLButtonElement;
    await act(async () => {
      bs32Btn.click();
    });
    expect(container.textContent).toContain('B = 32 tokens');

    const sharedBlk = container.querySelector('[data-kv-shared="1"]') as SVGGElement;
    await act(async () => {
      sharedBlk.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-kv-block-probe="1"]')?.textContent).toContain('RefCount=');

    // 切换 HBM 视图至 vLLM Paged
    const pagedPoolBtn = container.querySelector('[data-kv-pool-mode="paged"]') as HTMLButtonElement;
    await act(async () => {
      pagedPoolBtn.click();
    });
    expect(container.querySelector('[data-kv-block="paged-0"]')).not.toBeNull();

    // 在透镜 7 触发小魄罗追问
    const poroBtn = container.querySelector('[data-inspector-poro="1"]') as HTMLButtonElement;
    await act(async () => {
      poroBtn.click();
    });
    expect(poroPayloads.length).toBe(1);
    expect(poroPayloads[0]).toContain('PagedAttention');
    expect(poroPayloads[0]).toContain('RadixAttention');

    // 2) 切换至透镜 8（mtp-tree）并测试负优化边界与树节点探针
    const mtpTab = container.querySelector('[data-inspector-tab="mtp-tree"]') as HTMLButtonElement;
    await act(async () => {
      mtpTab.click();
    });
    expect(container.querySelectorAll('[data-inspector-panel="mtp-tree"]').length).toBe(1);
    expect(container.querySelector('[data-mtp-node="target-bonus"]')).not.toBeNull();

    // 点击负优化预设
    const negPresetBtn = container.querySelector('[data-mtp-preset="negative-opt-trap"]') as HTMLButtonElement;
    await act(async () => {
      negPresetBtn.click();
    });
    expect(container.querySelector('[data-mtp-diagnostic="1"]')?.textContent).toContain('负优化');

    // 点击树宽 B=3 与点击验证树节点
    const branch3Btn = container.querySelector('[data-mtp-branch="3"]') as HTMLButtonElement;
    await act(async () => {
      branch3Btn.click();
    });
    const bonusNode = container.querySelector('[data-mtp-node="target-bonus"]') as SVGGElement;
    await act(async () => {
      bonusNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-mtp-node-probe="1"]')?.textContent).toContain('bonus');

    // 在透镜 8 触发小魄罗追问
    await act(async () => {
      poroBtn.click();
    });
    expect(poroPayloads.length).toBe(2);
    expect(poroPayloads[1]).toContain('MTP');
    expect(poroPayloads[1]).toContain('EAGLE');

    // 3) 遍历切换回其余 6 透镜，确保 8 大透镜均单实例挂载、零回归
    for (const tabId of ['bpe', 'rope', 'moe', 'sampling', 'attention', 'precision'] as const) {
      const btn = container.querySelector(`[data-inspector-tab="${tabId}"]`) as HTMLButtonElement;
      await act(async () => {
        btn.click();
      });
      expect(container.querySelectorAll(`[data-inspector-panel="${tabId}"]`).length).toBe(1);
    }

    // 4) 单独验证直接通过 ?lens=mtp-tree 深链冷启动
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { key: 'cold-mtp-router', initialEntries: ['/inspector?lens=mtp-tree'] },
          React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
        ),
      );
    });
    expect(container.querySelectorAll('[data-inspector-panel="mtp-tree"]').length).toBe(1);

    // 5) 报告附录与 Poro 提示词构建检查
    const kvRes = simulatePagedKvCache(PAGED_KV_PRESETS[0].config);
    const mtpRes = simulateMtpSpeculative(MTP_PRESETS[1].config);
    const appendix = buildKvMtpReportAppendix(kvRes, mtpRes);
    expect(appendix).toContain('## 7. PagedAttention 与 RadixAttention 前缀共享物理块仿真');
    expect(appendix).toContain('## 8. DeepSeek MTP 与 EAGLE 树状投机解码加速比');
    expect(buildKvMtpPoroPrompt('paged-kv', kvRes, mtpRes)).toContain('/articles/136');
    expect(buildKvMtpPoroPrompt('mtp-tree', kvRes, mtpRes)).toContain('/articles/139');

    window.removeEventListener('poro-ask', onPoro);
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

// ============================================================================
// 4. AST 静态安全防线：React #310 顶层 Hook 顺序 & 零原生 alert() 校验
// ============================================================================

describe('Wave 15 AST Guard: 零 alert() 与 React #310 Hook 顶层调用红线', () => {
  const FRONTEND_ROOT = path.resolve(__dirname, '..');
  const TARGET_FILES = [
    path.join(FRONTEND_ROOT, 'pages', 'ModelInspector.tsx'),
    path.join(FRONTEND_ROOT, 'utils', 'kvAndMtpSim.ts'),
  ];

  const HOOK_NAMES = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'usePageMeta',
    'useSearchParams',
    'useToast',
  ]);

  it('contains zero native alert() calls in ModelInspector.tsx and kvAndMtpSim.ts', () => {
    const violations: string[] = [];
    for (const filePath of TARGET_FILES) {
      const source = fs.readFileSync(filePath, 'utf-8');
      const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          if (
            (ts.isIdentifier(expr) && expr.text === 'alert') ||
            (ts.isPropertyAccessExpression(expr) &&
              expr.name.text === 'alert' &&
              ts.isIdentifier(expr.expression) &&
              ['window', 'globalThis', 'self'].includes(expr.expression.text))
          ) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            violations.push(`${path.basename(filePath)}:${line}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(violations).toEqual([]);
  });

  it('keeps all React hooks unconditionally at top-level before any return in ModelInspector.tsx', () => {
    const filePath = TARGET_FILES[0];
    const source = fs.readFileSync(filePath, 'utf-8');
    const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const isHookCall = (node: ts.CallExpression): string | null => {
      if (ts.isIdentifier(node.expression) && HOOK_NAMES.has(node.expression.text)) {
        return node.expression.text;
      }
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'React' &&
        HOOK_NAMES.has(node.expression.name.text)
      ) {
        return `React.${node.expression.name.text}`;
      }
      return null;
    };

    const checkBlock = (componentName: string, block: ts.Block) => {
      let seenReturn = false;

      const scanNestedForHooks = (node: ts.Node, reason: string) => {
        if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
        if (ts.isCallExpression(node)) {
          const hook = isHookCall(node);
          if (hook) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            violations.push(`${componentName}:${line} ${hook} (${reason})`);
          }
        }
        ts.forEachChild(node, (child) => scanNestedForHooks(child, reason));
      };

      for (const stmt of block.statements) {
        if (seenReturn) {
          scanNestedForHooks(stmt, 'after-return');
          continue;
        }
        if (ts.isReturnStatement(stmt)) {
          seenReturn = true;
          continue;
        }
        if (
          ts.isIfStatement(stmt) ||
          ts.isSwitchStatement(stmt) ||
          ts.isForStatement(stmt) ||
          ts.isForOfStatement(stmt) ||
          ts.isForInStatement(stmt) ||
          ts.isWhileStatement(stmt)
        ) {
          scanNestedForHooks(stmt, 'inside-control-branch');
        }
      }
    };

    const visitTop = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /^[A-Z]/.test(node.name.text)) {
        const init = node.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && ts.isBlock(init.body)) {
          checkBlock(node.name.text, init.body);
        }
      }
      ts.forEachChild(node, visitTop);
    };
    visitTop(sf);

    expect(violations).toEqual([]);
  });
});
