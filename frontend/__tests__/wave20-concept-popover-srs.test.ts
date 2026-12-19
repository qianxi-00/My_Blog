import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ConceptGlossaryPopover, {
  buildContextualPoroQuestion,
  buildFlashcardFromGlossaryTerm,
  buildGlossaryFlashcardId,
  forgeGlossaryTermToFlashcard,
} from '../components/ConceptGlossaryPopover';
import {
  GLOSSARY_CLUSTER_MAP,
  getGlossaryLineage,
  getGlossaryTermById,
} from '../utils/glossaryCatalog';
import {
  readCustomCards,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  writeCustomCards,
} from '../utils/srsScheduler';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

// ============================================================================
// AST Rules-of-Hooks (#310) & Zero native alert() walkers
// ============================================================================

function findHookOrderViolations(
  filename: string,
  sourceText: string,
  componentName: string,
): string[] {
  const sf = ts.createSourceFile(
    filename,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const violations: string[] = [];

  const getHookName = (node: ts.Node): string | null => {
    if (!ts.isCallExpression(node)) return null;
    const expr = node.expression;
    if (ts.isIdentifier(expr) && /^use[A-Z]/.test(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      /^use[A-Z]/.test(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const containsReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (cur: ts.Node) => {
      if (found) return;
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const checkBody = (block: ts.Block) => {
    let seenEarlyReturn = false;
    for (const stmt of block.statements) {
      const walk = (cur: ts.Node, inConditional: boolean) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        const hook = getHookName(cur);
        if (hook) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          if (seenEarlyReturn) {
            violations.push(`${componentName}:${line + 1} ${hook} after early return`);
          } else if (inConditional) {
            violations.push(`${componentName}:${line + 1} ${hook} inside conditional/loop`);
          }
        }
        const nextCond =
          inConditional ||
          ts.isIfStatement(cur) ||
          ts.isConditionalExpression(cur) ||
          ts.isSwitchStatement(cur) ||
          ts.isForStatement(cur) ||
          ts.isForOfStatement(cur) ||
          ts.isForInStatement(cur) ||
          ts.isWhileStatement(cur);
        ts.forEachChild(cur, (child) => walk(child, nextCond));
      };
      walk(stmt, false);
      if (ts.isIfStatement(stmt) && containsReturn(stmt)) {
        seenEarlyReturn = true;
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === componentName &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.isBlock(node.initializer.body)
    ) {
      checkBody(node.initializer.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function scanForNativeAlertCalls(filename: string, sourceText: string): string[] {
  const sf = ts.createSourceFile(
    filename,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && expr.text === 'alert') {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        hits.push(`${filename}:${line + 1} alert()`);
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        expr.name.text === 'alert' &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis')
      ) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        hits.push(`${filename}:${line + 1} ${expr.expression.text}.alert()`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

// ============================================================================
// 1. AST 安全守卫（React #310 & 零 alert()）
// ============================================================================

describe('Wave 20 AST Rules-of-Hooks (#310) & zero native alert() guards', () => {
  const popoverSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'ConceptGlossaryPopover.tsx'),
    'utf8',
  );

  it('keeps 100% of React hooks top-level and strictly above any early return in ConceptGlossaryPopover', () => {
    expect(
      findHookOrderViolations(
        'ConceptGlossaryPopover.tsx',
        popoverSource,
        'ConceptGlossaryPopover',
      ),
    ).toEqual([]);
  });

  it('contains zero native alert() calls in ConceptGlossaryPopover', () => {
    expect(scanForNativeAlertCalls('ConceptGlossaryPopover.tsx', popoverSource)).toEqual([]);
  });
});

// ============================================================================
// 2. 纯逻辑测试：闪卡构造、幂等去重、损坏 JSON 自愈与上下文追问构造
// ============================================================================

describe('Wave 20 Glossary-to-SM-2 flashcard forge & contextual Poro prompt', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('builds a /deck-compatible SM-2 FlashcardItem with deterministic custom:glossary:<id> and full intuition/formula/pitfall', () => {
    const grpo = getGlossaryTermById('grpo')!;
    const cluster = GLOSSARY_CLUSTER_MAP[grpo.cluster];
    const card = buildFlashcardFromGlossaryTerm(grpo, 'DeepSeek-R1 后训练精读', 1766000000000);

    expect(card.id).toBe('custom:glossary:grpo');
    expect(card.id).toBe(buildGlossaryFlashcardId('GRPO'));
    expect(card.deck_track).toBe('rl-post-training');
    expect(card.source_type).toBe('custom');
    expect(card.source_id).toBeNull();
    expect(card.source_url).toBe('/glossary?term=grpo');
    expect(card.question).toContain(grpo.term);
    expect(card.question).toContain(cluster.label);
    expect(card.answer).toContain(grpo.intuition);
    expect(card.answer).toContain(grpo.formula);
    expect(card.answer).toContain(grpo.pitfall);
    expect(card.answer).toContain('DeepSeek-R1 后训练精读');
    expect(card.key_insight).toBe(grpo.intuition);
    expect(card.createdAt).toBe(1766000000000);
  });

  it('idempotently writes to devlog:srs-custom-cards:v1 without duplicating existing cards and preserves user cards', () => {
    // 预置一条其他来源的自建闪卡
    writeCustomCards([
      {
        id: 'custom:note:article:1:n1',
        deck_track: 'custom',
        deck_track_label: '自建闪卡',
        question: '已有自定义笔记卡',
        answer: '已有答案',
        key_insight: '已有洞察',
        source_type: 'custom',
        source_id: null,
        source_title: '测试文章',
        tags: ['随文笔记'],
      },
    ]);

    const mla = getGlossaryTermById('deepseek-mla')!;
    const first = forgeGlossaryTermToFlashcard(mla, 'MLA 架构深潜', 1766000001000);
    expect(first.created).toBe(true);
    expect(first.recoveredCorrupted).toBe(false);
    expect(first.card.id).toBe('custom:glossary:deepseek-mla');
    expect(readCustomCards()).toHaveLength(2);

    // 重复锻造同一词条 -> 严格幂等，绝不重复写入
    const second = forgeGlossaryTermToFlashcard(mla, 'MLA 架构深潜', 1766000099000);
    expect(second.created).toBe(false);
    expect(second.cards).toHaveLength(2);
    expect(readCustomCards().filter((c) => c.id === 'custom:glossary:deepseek-mla')).toHaveLength(1);
    expect(readCustomCards().some((c) => c.id === 'custom:note:article:1:n1')).toBe(true);
  });

  it('self-heals corrupted JSON and non-array payloads in devlog:srs-custom-cards:v1 cleanly', () => {
    const paged = getGlossaryTermById('paged-attention')!;

    // 场景 A：语法彻底损坏的 JSON 字符串
    localStorage.setItem(SRS_CUSTOM_CARDS_STORAGE_KEY, '{corrupted_json:::[');
    const healedA = forgeGlossaryTermToFlashcard(paged, 'vLLM 内存管理');
    expect(healedA.created).toBe(true);
    expect(healedA.recoveredCorrupted).toBe(true);
    const storedA = JSON.parse(localStorage.getItem(SRS_CUSTOM_CARDS_STORAGE_KEY) || '[]');
    expect(Array.isArray(storedA)).toBe(true);
    expect(storedA).toHaveLength(1);
    expect(storedA[0].id).toBe('custom:glossary:paged-attention');

    // 场景 B：合法 JSON 但非数组结构
    localStorage.setItem(SRS_CUSTOM_CARDS_STORAGE_KEY, JSON.stringify({ oops: true }));
    const healedB = forgeGlossaryTermToFlashcard(paged, 'vLLM 内存管理');
    expect(healedB.created).toBe(true);
    expect(healedB.recoveredCorrupted).toBe(true);
    expect(readCustomCards()).toHaveLength(1);
    expect(readCustomCards()[0].id).toBe('custom:glossary:paged-attention');
  });

  it('builds contextual Poro ask prompt incorporating current article title, summary, and term details', () => {
    const grpo = getGlossaryTermById('grpo')!;
    const q = buildContextualPoroQuestion(
      grpo,
      '推理模型 RLVR 训练全解析',
      '对比 PPO 与 GRPO 在长思维链奖励建模上的显存开销。',
    );
    expect(q).toContain('推理模型 RLVR 训练全解析');
    expect(q).toContain('对比 PPO 与 GRPO');
    expect(q).toContain('GRPO');
    expect(q).toContain(grpo.poroQuestion);

    expect(buildContextualPoroQuestion(grpo, '')).toBe(grpo.poroQuestion);
  });
});

// ============================================================================
// 3. DOM 交互集成测试：浮层内血缘连跳 + 返回栈 + 一键闪卡状态 + poro-ask 派发
// ============================================================================

describe('Wave 20 ConceptGlossaryPopover 2.0 DOM integration', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    localStorage.clear();
  });

  const renderHarness = async (articleTitle = 'SGLang 与 vLLM 推理引擎演进实录') => {
    const Harness: React.FC = () => {
      const proseRef = React.useRef<HTMLElement | null>(null);
      return React.createElement(
        MemoryRouter,
        null,
        React.createElement(ConceptGlossaryPopover, {
          proseContainerRef: proseRef,
          title: articleTitle,
          summary: '系统拆解 Continuous Batching、PagedAttention 与 Chunked Prefill 吞吐瓶颈。',
          tags: ['Continuous Batching', 'PagedAttention', 'Chunked Prefill'],
          contentText:
            '现代推理引擎以 Continuous Batching 联合 PagedAttention 提升吞吐，再通过 Chunked Prefill 平衡 TTFT 与 TPOT。',
        }),
        React.createElement(
          'article',
          { ref: proseRef, 'data-testid': 'mock-prose' },
          React.createElement(
            'p',
            null,
            '调度层核心为 ',
            React.createElement(
              'code',
              { 'data-testid': 'inline-cb' },
              'Continuous Batching',
            ),
            '。',
          ),
        ),
      );
    };

    await act(async () => {
      root.render(React.createElement(Harness));
    });
  };

  it('hops across prerequisite and evolvesTo lineage terms in place and unwinds via ← 返回上一词条 stack', async () => {
    await renderHarness();

    // 1. 点击正文行内 `Continuous Batching` 打开浮层
    const inlineCb = host.querySelector('[data-testid="inline-cb"]') as HTMLElement;
    await act(async () => {
      inlineCb.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const getPop = () => host.querySelector('[data-testid="concept-lens-popover"]') as HTMLElement;
    expect(getPop()).not.toBeNull();
    expect(getPop().getAttribute('data-active-term-id')).toBe('continuous-batching');
    expect(host.querySelector('[data-testid="concept-lens-back"]')).toBeNull();

    // 验证前置基石（PagedAttention）与进阶变体（Chunked Prefill）血缘胶囊均展示
    const lineageBox = getPop().querySelector('[data-testid="concept-lens-lineage"]') as HTMLElement;
    expect(lineageBox).not.toBeNull();
    const prePagedBtn = lineageBox.querySelector(
      'button[data-lineage-hop="prerequisite"][data-lineage-target="paged-attention"]',
    ) as HTMLButtonElement;
    const nextChunkedBtn = lineageBox.querySelector(
      'button[data-lineage-hop="evolvesTo"][data-lineage-target="chunked-prefill"]',
    ) as HTMLButtonElement;
    expect(prePagedBtn).not.toBeNull();
    expect(nextChunkedBtn).not.toBeNull();

    // 2. 第 1 跳：点击前置基石 PagedAttention -> 浮层原地切换，不关闭，出现「← 返回上一词条」
    const pagedTerm = getGlossaryTermById('paged-attention')!;
    await act(async () => {
      prePagedBtn.click();
    });
    expect(getPop()).not.toBeNull();
    expect(getPop().getAttribute('data-active-term-id')).toBe('paged-attention');
    expect(getPop().textContent).toContain(pagedTerm.intuition);
    expect(getPop().textContent).toContain(pagedTerm.formula);
    expect(getPop().textContent).toContain(pagedTerm.pitfall);

    const backBtn1 = getPop().querySelector('[data-testid="concept-lens-back"]') as HTMLButtonElement;
    expect(backBtn1).not.toBeNull();
    expect(backBtn1.textContent).toContain('返回上一词条');
    expect(backBtn1.textContent).toContain('Continuous Batching');

    // 3. 第 2 跳：从 PagedAttention 跳向进阶变体 RadixAttention（若在 evolvesTo 中）
    const pagedLineage = getGlossaryLineage('paged-attention');
    const targetNext = pagedLineage.evolvesTo[0];
    expect(targetNext).toBeDefined();
    const hop2Btn = getPop().querySelector(
      `button[data-lineage-hop="evolvesTo"][data-lineage-target="${targetNext.id}"]`,
    ) as HTMLButtonElement;
    expect(hop2Btn).not.toBeNull();

    await act(async () => {
      hop2Btn.click();
    });
    expect(getPop().getAttribute('data-active-term-id')).toBe(targetNext.id);
    expect(getPop().textContent).toContain(targetNext.intuition);
    expect(getPop().querySelector('[data-testid="concept-lens-back"]')?.textContent).toContain(
      'PagedAttention',
    );

    // 4. 连续两次点击「← 返回上一词条」按栈回退到初始词条并隐藏返回栏
    await act(async () => {
      (getPop().querySelector('[data-testid="concept-lens-back"]') as HTMLButtonElement).click();
    });
    expect(getPop().getAttribute('data-active-term-id')).toBe('paged-attention');

    await act(async () => {
      (getPop().querySelector('[data-testid="concept-lens-back"]') as HTMLButtonElement).click();
    });
    expect(getPop().getAttribute('data-active-term-id')).toBe('continuous-batching');
    expect(getPop().querySelector('[data-testid="concept-lens-back"]')).toBeNull();
  });

  it('forges SM-2 flashcard from popover (healing corrupted storage), reflects ✓ 已在闪卡库 across hops, and dispatches contextual poro-ask', async () => {
    // 故意写入损坏的 localStorage 验证打开浮层不崩且点击一键加入自愈
    localStorage.setItem(SRS_CUSTOM_CARDS_STORAGE_KEY, 'NOT_VALID_JSON{{{');
    await renderHarness();

    const poroEvents: Array<{ question?: string }> = [];
    const onPoroAsk = (ev: Event) => {
      poroEvents.push((ev as CustomEvent<{ question?: string }>).detail || {});
    };
    window.addEventListener('poro-ask', onPoroAsk);

    try {
      const inlineCb = host.querySelector('[data-testid="inline-cb"]') as HTMLElement;
      await act(async () => {
        inlineCb.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      const getPop = () =>
        host.querySelector('[data-testid="concept-lens-popover"]') as HTMLElement;
      const getSrsBtn = () =>
        getPop().querySelector('[data-testid="concept-lens-srs-btn"]') as HTMLButtonElement;

      expect(getSrsBtn().textContent).toContain('加入 SM-2 闪卡');

      // 1. 点击一键加入 SM-2 闪卡 -> 自愈写入 + 切换为「✓ 已在闪卡库」
      await act(async () => {
        getSrsBtn().click();
      });
      expect(getSrsBtn().textContent).toContain('✓ 已在闪卡库');
      expect(getPop().querySelector('[data-testid="concept-lens-deck-link"]')).not.toBeNull();
      expect(readCustomCards()).toHaveLength(1);
      expect(readCustomCards()[0].id).toBe('custom:glossary:continuous-batching');

      // 2. 再次点击保持严格幂等
      await act(async () => {
        getSrsBtn().click();
      });
      expect(readCustomCards()).toHaveLength(1);

      // 3. 原地连跳到未加入的前置词条 PagedAttention -> 按钮回到「加入 SM-2 闪卡」；返回后仍显示「✓ 已在闪卡库」
      const preBtn = getPop().querySelector(
        'button[data-lineage-hop="prerequisite"][data-lineage-target="paged-attention"]',
      ) as HTMLButtonElement;
      await act(async () => {
        preBtn.click();
      });
      expect(getSrsBtn().textContent).toContain('加入 SM-2 闪卡');

      // 在跳到的 PagedAttention 上点击「🤖 结合上文追问小魄罗」
      const poroBtn = getPop().querySelector(
        '[data-testid="concept-lens-poro-ask"]',
      ) as HTMLButtonElement;
      expect(poroBtn).not.toBeNull();
      expect(poroBtn.textContent).toContain('结合上文追问小魄罗');

      await act(async () => {
        poroBtn.click();
      });
      expect(poroEvents).toHaveLength(1);
      expect(poroEvents[0].question).toContain('SGLang 与 vLLM 推理引擎演进实录');
      expect(poroEvents[0].question).toContain('PagedAttention');
      // 派发后自动关闭浮层，避免遮挡小魄罗对话框
      expect(host.querySelector('[data-testid="concept-lens-popover"]')).toBeNull();
    } finally {
      window.removeEventListener('poro-ask', onPoroAsk);
    }
  });
});
