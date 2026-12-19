import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import ReaderStudioBar, {
  computeTargetChapterJump,
  createInitialPomodoroState,
  extractChapterizedSpeechFromElement,
  extractChapterizedSpeechFromMarkdown,
  findChapterIndexForSegment,
  formatPomodoroClock,
  pausePomodoro,
  READER_FOCUS_LOG_STORAGE_KEY,
  readFocusSessionRecords,
  resetPomodoro,
  startPomodoro,
  tickPomodoro,
} from '../components/ReaderStudioBar';
import ArticleNotebookDrawer, {
  buildAnkiExportFilename,
  buildArticleNotesAnkiTsv,
  buildFeynmanQuizPrompt,
  buildFlashcardFromReaderNote,
  buildReaderNoteFlashcardId,
  extractNoteFrontQuestion,
  forgeReaderNoteToFlashcard,
} from '../components/ArticleNotebookDrawer';
import { ToastProvider } from '../components/Toast';
import { DEFAULT_READER_PREFS, ReaderNoteItem } from '../utils/readerNotes';
import {
  readCustomCards,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
} from '../utils/srsScheduler';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

// ============================================================================
// AST Rules-of-Hooks (#310) & Zero native alert() walkers
// ============================================================================

function findHooksAfterEarlyReturn(
  filename: string,
  sourceText: string,
  componentName: string,
): string[] {
  const sf = ts.createSourceFile(filename, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isHookCall = (node: ts.Node): string | null => {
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
      const walk = (cur: ts.Node) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        const hook = isHookCall(cur);
        if (hook && seenEarlyReturn) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          violations.push(`${componentName}:${line + 1} ${hook} after early return`);
        }
        ts.forEachChild(cur, walk);
      };
      walk(stmt);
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
  const sf = ts.createSourceFile(filename, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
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

describe('Wave 19 AST Rules-of-Hooks (#310) & zero native alert() guards', () => {
  const studioSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'ReaderStudioBar.tsx'),
    'utf8',
  );
  const drawerSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'ArticleNotebookDrawer.tsx'),
    'utf8',
  );

  it('keeps 100% of React hooks strictly above early returns in ReaderStudioBar and ArticleNotebookDrawer', () => {
    expect(findHooksAfterEarlyReturn('ReaderStudioBar.tsx', studioSource, 'ReaderStudioBar')).toEqual([]);
    expect(
      findHooksAfterEarlyReturn('ArticleNotebookDrawer.tsx', drawerSource, 'ArticleNotebookDrawer'),
    ).toEqual([]);
  });

  it('contains zero native alert() calls across both components', () => {
    expect(scanForNativeAlertCalls('ReaderStudioBar.tsx', studioSource)).toEqual([]);
    expect(scanForNativeAlertCalls('ArticleNotebookDrawer.tsx', drawerSource)).toEqual([]);
  });
});

// ============================================================================
// 2. 分章节 TTS 播客队列切分与上下节边界跳转
// ============================================================================

describe('Wave 19 chapter-aware TTS extraction & chapter jump boundaries', () => {
  it('splits Markdown into heading-based chapters while ignoring # comments inside fenced code blocks', () => {
    const md = [
      '---',
      'title: DeepSeek MLA 架构精读',
      '---',
      '',
      '## 一、问题背景',
      '',
      '多头注意力在超长上下文下面临 KV Cache 显存瓶颈。',
      '',
      '```python',
      '# 这不是章节标题，必须在代码块内被跳过',
      'def mla_project(x): return x',
      '```',
      '',
      '## 二、低秩联合压缩',
      '',
      '通过低秩投影矩阵压缩键值状态，推理显存占用显著下降。',
      '',
      '### 三、RoPE 解耦技巧',
      '',
      '将位置编码拆分到独立的小维度向量上，避免矩阵吸收冲突。',
    ].join('\n');

    const queue = extractChapterizedSpeechFromMarkdown(md, 'DeepSeek MLA 架构精读');
    expect(queue.chapters.length).toBe(4); // 标题导读 + 3 个正文标题章节
    expect(queue.chapters.map((c) => c.title)).toEqual([
      'DeepSeek MLA 架构精读',
      '一、问题背景',
      '二、低秩联合压缩',
      '三、RoPE 解耦技巧',
    ]);
    expect(queue.segments.join(' ')).not.toContain('这不是章节标题');
    expect(queue.segments.join(' ')).not.toContain('def mla_project');

    // 验证章节边界查找与上下节跳转
    const ch1 = queue.chapters[1];
    expect(findChapterIndexForSegment(queue.chapters, ch1.startSegment)).toBe(1);
    expect(findChapterIndexForSegment(queue.chapters, ch1.endSegment)).toBe(1);

    // 首节 prev -> null，首节 next -> 第 1 章开头
    expect(computeTargetChapterJump(queue.chapters, 0, 'prev')).toBeNull();
    expect(computeTargetChapterJump(queue.chapters, 0, 'next')).toEqual({
      chapterIndex: 1,
      segmentIndex: queue.chapters[1].startSegment,
    });

    // 末节 next -> null，末节 prev -> 倒数第 2 章开头
    const lastCh = queue.chapters[queue.chapters.length - 1];
    expect(computeTargetChapterJump(queue.chapters, lastCh.endSegment, 'next')).toBeNull();
    expect(computeTargetChapterJump(queue.chapters, lastCh.endSegment, 'prev')).toEqual({
      chapterIndex: 2,
      segmentIndex: queue.chapters[2].startSegment,
    });
  });

  it('falls back to paragraph-grouped chapters when Markdown has no headings', () => {
    const plainMd = [
      '第一段讲述强化学习策略梯度的基础推导。',
      '第二段讨论方差缩减与基线函数选择。',
      '第三段对比 PPO 裁剪与 GRPO 组内归一化。',
      '第四段分析多机训练中的吞吐瓶颈。',
      '第五段总结工程落地时的超参数经验。',
    ].join('\n\n');

    const queue = extractChapterizedSpeechFromMarkdown(plainMd, '纯段落文章');
    expect(queue.segments.length).toBeGreaterThanOrEqual(6);
    expect(queue.chapters.length).toBeGreaterThanOrEqual(2);
    expect(queue.chapters[0].startSegment).toBe(0);
    expect(queue.chapters[queue.chapters.length - 1].endSegment).toBe(queue.segments.length - 1);
  });

  it('extracts chapterized segments from rendered DOM while skipping code, KaTeX, Mermaid, and tables', () => {
    const el = document.createElement('article');
    el.innerHTML = `
      <h2>核心动机</h2>
      <p>传统注意力在长文本推理阶段受限于显存带宽。<span class="katex">O(N^2)</span></p>
      <pre><code>for i in range(10): pass</code></pre>
      <div data-mermaid="true"><svg><text>DiagramText</text></svg></div>
      <table><tr><td>CellA</td><td>CellB</td></tr></table>
      <h2>实验结论</h2>
      <blockquote><p>吞吐量提升 3.2 倍且精度无损。</p></blockquote>
    `;

    const queue = extractChapterizedSpeechFromElement(el, '长文本推理优化');
    expect(queue.chapters.map((c) => c.title)).toEqual(['长文本推理优化', '核心动机', '实验结论']);
    const joined = queue.segments.join(' ');
    expect(joined).toContain('显存带宽');
    expect(joined).toContain('吞吐量提升 3.2 倍');
    expect(joined).not.toContain('for i in range');
    expect(joined).not.toContain('DiagramText');
    expect(joined).not.toContain('CellA');
  });
});

// ============================================================================
// 3. 番茄深读专注钟纯状态机
// ============================================================================

describe('Wave 19 Pomodoro focus timer state machine', () => {
  it('handles 25m / 15m start, pause, resume, reset, ticking, and completion stats cleanly', () => {
    const initial = createInitialPomodoroState(25);
    expect(initial).toEqual({
      presetMinutes: 25,
      remainingSeconds: 1500,
      status: 'idle',
      completedSessions: 0,
      totalFocusedMinutes: 0,
    });
    expect(formatPomodoroClock(initial.remainingSeconds)).toBe('25:00');

    // 启动 15m 速读
    const started15 = startPomodoro(initial, 15);
    expect(started15.status).toBe('running');
    expect(started15.presetMinutes).toBe(15);
    expect(started15.remainingSeconds).toBe(900);
    expect(formatPomodoroClock(started15.remainingSeconds)).toBe('15:00');

    // 运行 61 秒
    const ticked = tickPomodoro(started15, 61);
    expect(ticked.justCompleted).toBe(false);
    expect(ticked.next.remainingSeconds).toBe(839);
    expect(formatPomodoroClock(ticked.next.remainingSeconds)).toBe('13:59');

    // 暂停后 tick 不再扣减
    const paused = pausePomodoro(ticked.next);
    expect(paused.status).toBe('paused');
    expect(tickPomodoro(paused, 10)).toEqual({ next: paused, justCompleted: false });

    // 继续后保留剩余秒数并跑完剩余时间
    const resumed = startPomodoro(paused);
    expect(resumed.status).toBe('running');
    expect(resumed.remainingSeconds).toBe(839);

    const finished = tickPomodoro(resumed, 839);
    expect(finished.justCompleted).toBe(true);
    expect(finished.next.status).toBe('completed');
    expect(finished.next.remainingSeconds).toBe(0);
    expect(finished.next.completedSessions).toBe(1);
    expect(finished.next.totalFocusedMinutes).toBe(15);

    // 重置回 25m 精读并保留累计统计
    const reset = resetPomodoro(finished.next, 25);
    expect(reset.status).toBe('idle');
    expect(reset.presetMinutes).toBe(25);
    expect(reset.remainingSeconds).toBe(1500);
    expect(reset.completedSessions).toBe(1);
    expect(reset.totalFocusedMinutes).toBe(15);
  });
});

// ============================================================================
// 4. 笔记转 SM-2 闪卡幂等写入、Anki .tsv 安全导出与费曼自测 Prompt
// ============================================================================

describe('Wave 19 note-to-SM-2 flashcard, tab-safe Anki .tsv export, and Feynman prompt', () => {
  const sampleMeta = {
    docType: 'hotspot' as const,
    docId: 1588,
    title: 'GRPO 与 PPO 组内优势归一化精读',
    url: 'https://blog.qianxi7988.me/hotspots/1588',
    category: 'AI模型',
    tags: ['GRPO', '强化学习'],
    summary: '对比组内相对奖励与 Critic 网络的显存和方差特性。',
  };

  const sampleNotes: ReaderNoteItem[] = [
    {
      id: 'note-q1',
      kind: 'note',
      heading: '核心公式',
      content: '为什么 GRPO 不需要单独的 Critic 价值网络？\n因为它对同一 Prompt 采样的 G 条回答做组内均值与标准差归一化\t即可估计相对优势。',
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
    },
    {
      id: 'quote-q2',
      kind: 'quote',
      heading: '工程实验',
      quote: '在 7B 模型上采用 G=16 组采样相比 PPO 降低约 40% 显存峰值。',
      content: '显存节省主要来自省去与策略同规模的 Value Model 与其优化器状态。',
      createdAt: '2026-12-19T10:05:00.000Z',
      updatedAt: '2026-12-19T10:05:00.000Z',
    },
  ];

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('extracts first sentence/question as front and full annotation + source provenance as back, idempotently synced with devlog:srs-custom-cards:v1', () => {
    const front1 = extractNoteFrontQuestion(sampleNotes[0], sampleMeta);
    expect(front1).toBe('为什么 GRPO 不需要单独的 Critic 价值网络？');

    const built = buildFlashcardFromReaderNote(sampleMeta, sampleNotes[0], 1700000000000);
    expect(built.id).toBe(buildReaderNoteFlashcardId('hotspot', 1588, 'note-q1'));
    expect(built.source_type).toBe('custom');
    expect(built.deck_track).toBe('rl-post-training');
    expect(built.question).toBe('为什么 GRPO 不需要单独的 Critic 价值网络？');
    expect(built.answer).toContain('组内均值与标准差归一化');
    expect(built.answer).toContain('出处：《GRPO 与 PPO 组内优势归一化精读》');
    expect(built.source_url).toBe('/hotspots/1588');

    // 首次锻造 -> created=true，写入 devlog:srs-custom-cards:v1
    const first = forgeReaderNoteToFlashcard(sampleMeta, sampleNotes[0], 1700000000000);
    expect(first.created).toBe(true);
    expect(first.updated).toBe(false);
    expect(readCustomCards()).toHaveLength(1);
    expect(localStorage.getItem(SRS_CUSTOM_CARDS_STORAGE_KEY)).toContain(built.id);

    // 重复锻造同一笔记 -> 严格幂等，不产生重复卡片
    const second = forgeReaderNoteToFlashcard(sampleMeta, sampleNotes[0], 1700000050000);
    expect(second.created).toBe(false);
    expect(second.updated).toBe(false);
    expect(readCustomCards()).toHaveLength(1);

    // 修改笔记正文后再次锻造 -> 原地更新而非重复新增
    const editedNote: ReaderNoteItem = {
      ...sampleNotes[0],
      content: '为什么 GRPO 不需要单独的 Critic 价值网络？\n补充：当组内奖励方差为 0 时需加 eps 稳定除法。',
    };
    const third = forgeReaderNoteToFlashcard(sampleMeta, editedNote, 1700000090000);
    expect(third.created).toBe(false);
    expect(third.updated).toBe(true);
    expect(readCustomCards()).toHaveLength(1);
    expect(readCustomCards()[0].answer).toContain('需加 eps 稳定除法');
  });

  it('exports tab-safe Anki 2.1+ .tsv with exact 3 columns per card even when notes contain tabs and newlines', () => {
    const tsv = buildArticleNotesAnkiTsv(sampleMeta, sampleNotes);
    const lines = tsv.trimEnd().split('\n');
    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:true');
    expect(lines[2]).toBe('#tags column:3');

    const dataLines = lines.slice(3);
    expect(dataLines).toHaveLength(2);
    for (const row of dataLines) {
      const cols = row.split('\t');
      expect(cols).toHaveLength(3);
      expect(cols[0].length).toBeGreaterThan(0);
      expect(cols[1].length).toBeGreaterThan(0);
      expect(cols[2]).toContain('devlog::rl-post-training');
    }
    // 原始制表符与换行已被安全转义，不破坏 TSV 列对齐
    expect(dataLines[0]).toContain('<br>');
    expect(buildAnkiExportFilename(sampleMeta.title, 'hotspot', 1588)).toMatch(/^anki-hotspot-1588-.*\.tsv$/);
  });

  it('builds structured Feynman reverse-questioning prompts for both populated and empty notes', () => {
    const withNotes = buildFeynmanQuizPrompt(sampleMeta, sampleNotes);
    expect(withNotes).toContain('费曼学习法导师');
    expect(withNotes).toContain(sampleMeta.title);
    expect(withNotes).toContain('为什么 GRPO 不需要单独的 Critic 价值网络');
    expect(withNotes).toContain('降低约 40% 显存峰值');
    expect(withNotes).toContain('反向追问');

    const withoutNotes = buildFeynmanQuizPrompt(sampleMeta, []);
    expect(withoutNotes).toContain('费曼学习法导师');
    expect(withoutNotes).toContain(sampleMeta.title);
    expect(withoutNotes).toContain(sampleMeta.summary);
  });
});

// ============================================================================
// 5. DOM 交互集成测试：ReaderStudioBar（分章跳段 + 番茄钟）& ArticleNotebookDrawer（闪卡锻造 + Anki + 费曼）
// ============================================================================

describe('Wave 19 DOM integration: ReaderStudioBar chapter TTS & Pomodoro + ArticleNotebookDrawer', () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalSynth: SpeechSynthesis | undefined;
  let originalUtterance: typeof SpeechSynthesisUtterance | undefined;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    originalSynth = window.speechSynthesis;
    originalUtterance = window.SpeechSynthesisUtterance;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: originalSynth,
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: originalUtterance,
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('navigates TTS chapters (prev/next boundaries + rate switch) and completes a Pomodoro session with Toast + localStorage record', async () => {
    vi.useFakeTimers();

    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    class MockUtterance {
      text: string;
      rate = 1;
      lang = 'zh-CN';
      voice: SpeechSynthesisVoice | null = null;
      onend: (() => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: speakMock,
        cancel: cancelMock,
        getVoices: () => [{ name: 'Microsoft Xiaoxiao Natural', lang: 'zh-CN' }],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: MockUtterance,
    });

    const proseEl = document.createElement('article');
    proseEl.innerHTML = `
      <h2>第一节 背景与动机</h2>
      <p>介绍大语言模型推理延迟与显存瓶颈。</p>
      <h2>第二节 架构实现</h2>
      <p>拆解分页注意力与投机采样的工程细节。</p>
    `;
    const proseRef = { current: proseEl } as React.RefObject<HTMLElement | null>;

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(ReaderStudioBar, {
            docKey: 'article:999',
            title: '推理加速引擎解析',
            proseContainerRef: proseRef,
            fallbackMarkdown: '',
            prefs: DEFAULT_READER_PREFS,
            onChangePrefs: vi.fn(),
            zenMode: false,
            onToggleZen: vi.fn(),
            noteCount: 2,
            onOpenNotebook: vi.fn(),
          }),
        ),
      );
    });

    // 1. 启动分章播客伴读
    const playBtn = host.querySelector('[data-tts-action="toggle-play"]') as HTMLButtonElement;
    expect(playBtn).not.toBeNull();
    await act(async () => {
      playBtn.click();
    });

    const chapterProgress = host.querySelector('[data-tts-chapter-progress="true"]');
    expect(chapterProgress?.textContent?.trim()).toBe('第 1 / 3 节');

    const prevChapterBtn = host.querySelector('[data-tts-action="prev-chapter"]') as HTMLButtonElement;
    const nextChapterBtn = host.querySelector('[data-tts-action="next-chapter"]') as HTMLButtonElement;
    expect(prevChapterBtn.disabled).toBe(true);
    expect(nextChapterBtn.disabled).toBe(false);

    // 2. 跳到第 2 节与第 3 节并检查末节禁用态
    await act(async () => {
      nextChapterBtn.click();
    });
    expect(chapterProgress?.textContent?.trim()).toBe('第 2 / 3 节');
    expect(prevChapterBtn.disabled).toBe(false);

    await act(async () => {
      nextChapterBtn.click();
    });
    expect(chapterProgress?.textContent?.trim()).toBe('第 3 / 3 节');
    expect(nextChapterBtn.disabled).toBe(true);

    // 3. 回跳到第 2 节并切换语速
    await act(async () => {
      prevChapterBtn.click();
    });
    expect(chapterProgress?.textContent?.trim()).toBe('第 2 / 3 节');

    const rateBtn = host.querySelector('[data-tts-action="cycle-rate"]') as HTMLButtonElement;
    expect(rateBtn.textContent?.trim()).toBe('1x');
    await act(async () => {
      rateBtn.click();
    });
    expect(rateBtn.textContent?.trim()).toBe('1.25x');

    // 4. 启动 15m 速读番茄钟 -> 暂停 -> 继续 -> 走完 15 分钟触发 Toast 并持久化记录
    const start15Btn = host.querySelector('[data-pomodoro-start="15"]') as HTMLButtonElement;
    expect(start15Btn).not.toBeNull();
    await act(async () => {
      start15Btn.click();
    });

    const clockEl = host.querySelector('[data-pomodoro-clock="true"]');
    expect(clockEl?.textContent?.trim()).toBe('15:00');

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(clockEl?.textContent?.trim()).toBe('14:55');

    // 暂停 3 秒时间不动
    const toggleBtn = host.querySelector('[data-pomodoro-toggle="true"]') as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
      vi.advanceTimersByTime(3000);
    });
    expect(clockEl?.textContent?.trim()).toBe('14:55');

    // 恢复并走完剩余 895 秒
    await act(async () => {
      toggleBtn.click();
    });
    await act(async () => {
      vi.advanceTimersByTime(895 * 1000);
    });

    const records = readFocusSessionRecords();
    expect(records).toHaveLength(1);
    expect(records[0].docKey).toBe('article:999');
    expect(records[0].minutes).toBe(15);
    expect(localStorage.getItem(READER_FOCUS_LOG_STORAGE_KEY)).toContain('article:999');
    expect(host.textContent).toContain('已完成 15 分钟速读聚焦');
    expect(host.querySelector('[data-pomodoro-total-minutes="15"]')).not.toBeNull();
  });

  it('forges SM-2 flashcards idempotently, exports Anki .tsv, and dispatches poro-ask Feynman quiz in ArticleNotebookDrawer', async () => {
    const onClose = vi.fn();
    const poroPayloads: Array<{ question?: string }> = [];
    const onPoroAsk = (ev: Event) => {
      poroPayloads.push((ev as CustomEvent<{ question?: string }>).detail || {});
    };
    window.addEventListener('poro-ask', onPoroAsk);

    // 拦截 Blob/ObjectURL 下载验证 Anki .tsv 导出（兼容 jsdom 未默认实现 createObjectURL）
    const originalCreateObjectURL = (URL as unknown as { createObjectURL?: typeof URL.createObjectURL }).createObjectURL;
    const originalRevokeObjectURL = (URL as unknown as { revokeObjectURL?: typeof URL.revokeObjectURL }).revokeObjectURL;
    const createObjectURLMock = vi.fn(() => 'blob:mock-anki');
    const revokeObjectURLMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURLMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURLMock,
    });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const drawerNotes: ReaderNoteItem[] = [
      {
        id: 'n-feynman-1',
        kind: 'note',
        heading: '梯度裁剪',
        content: '为什么 Muon 优化器要做正交化更新？它通过 Newton-Schulz 迭代近似矩阵极分解。',
        createdAt: '2026-12-19T11:00:00.000Z',
        updatedAt: '2026-12-19T11:00:00.000Z',
      },
    ];

    try {
      await act(async () => {
        root.render(
          React.createElement(
            ToastProvider,
            null,
            React.createElement(ArticleNotebookDrawer, {
              open: true,
              onClose,
              docType: 'article',
              docId: 42,
              title: 'Muon 优化器深度解析',
              url: 'https://blog.qianxi7988.me/articles/42',
              category: 'AI模型',
              tags: ['Muon', '优化器'],
              summary: '解析 Muon 正交化更新机制。',
              proseContainerRef: { current: null },
              notes: drawerNotes,
              onNotesChange: vi.fn(),
            }),
          ),
        );
      });

      // 1. 点击「转为复习闪卡」并验证幂等性
      const forgeBtn = host.querySelector(
        '[data-note-forge-flashcard="n-feynman-1"]',
      ) as HTMLButtonElement;
      expect(forgeBtn).not.toBeNull();
      expect(forgeBtn.textContent).toContain('转为复习闪卡');

      await act(async () => {
        forgeBtn.click();
      });
      expect(readCustomCards()).toHaveLength(1);
      expect(forgeBtn.textContent).toContain('已转为复习闪卡');

      // 再次点击保持幂等
      await act(async () => {
        forgeBtn.click();
      });
      expect(readCustomCards()).toHaveLength(1);

      // 2. 点击抽屉顶部「导出 Anki 闪卡 (.tsv)」
      const exportAnkiBtn = host.querySelector(
        '[data-notebook-action="export-anki-tsv"]',
      ) as HTMLButtonElement;
      expect(exportAnkiBtn).not.toBeNull();
      await act(async () => {
        exportAnkiBtn.click();
      });
      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      const blobArg = (createObjectURLMock.mock.calls as unknown as Array<[Blob]>)[0][0];
      expect(blobArg.type).toContain('text/tab-separated-values');

      // 3. 点击「唤醒小魄罗做费曼提问自测」派发 poro-ask 事件
      const feynmanBtn = host.querySelector(
        '[data-notebook-action="feynman-poro-ask"]',
      ) as HTMLButtonElement;
      expect(feynmanBtn).not.toBeNull();
      await act(async () => {
        feynmanBtn.click();
      });
      expect(poroPayloads).toHaveLength(1);
      expect(poroPayloads[0].question).toContain('费曼学习法导师');
      expect(poroPayloads[0].question).toContain('Muon 优化器深度解析');
      expect(poroPayloads[0].question).toContain('Newton-Schulz');
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('poro-ask', onPoroAsk);
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      });
      anchorClickSpy.mockRestore();
    }
  });
});
