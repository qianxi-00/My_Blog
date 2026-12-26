// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import KnowledgeDeck from '../pages/KnowledgeDeck';
import { FlashcardItem } from '../utils/srsScheduler';
import {
  ALL_BUILTIN_EXAM_BANK,
  CORE_TRACK_IDS,
  EXAM_BANK_BY_TRACK,
  EXAM_MODE_PRESETS,
  EXAM_MODE_PRESET_LIST,
  EXAM_SEEN_STORAGE_KEY,
  assembleCurriculumExam,
  clearSeenExamIds,
  getSeenIdsForTrack,
  getTotalBuiltinBankCount,
  getTrackBankBreakdown,
  getTrackBankCount,
  gradeExamAttempt,
  readSeenExamIds,
  recordSeenExamIds,
} from '../utils/examEngine';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function extractMathExpressions(markdown: string): { expr: string; displayMode: boolean }[] {
  // Strip fenced & inline code so backtick snippets are not treated as LaTeX math
  const stripped = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
  const results: { expr: string; displayMode: boolean }[] = [];

  // Display math $$...$$
  const afterDisplay = stripped.replace(/\$\$([\s\S]+?)\$\$/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    if (trimmed) results.push({ expr: trimmed, displayMode: true });
    return ' ';
  });

  // Inline math $...$ (must not start/end with whitespace, not escaped \$)
  const inlineRe = /(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)(?<!\\)\$/g;
  let match: RegExpExecArray | null;
  while ((match = inlineRe.exec(afterDisplay)) !== null) {
    const expr = match[1].trim();
    // Skip pure currency amounts like $100 or $5/M
    if (/^\d[\d,.]*(?:[kKmMbB%]|\/[A-Za-z]+)?$/.test(expr)) continue;
    results.push({ expr, displayMode: false });
  }
  return results;
}

function makeDeckCards(count: number, extraTracks: { key: string; label: string }[] = []): FlashcardItem[] {
  const tracks = [
    { key: 'llm-arch-inference', label: '大模型架构与推理加速' },
    { key: 'rl-post-training', label: '强化学习与后训练对齐' },
    { key: 'agent-engineering', label: 'Agent 系统工程' },
    ...extraTracks,
  ];
  return Array.from({ length: count }, (_, idx) => {
    const t = tracks[idx % tracks.length];
    return {
      id: `w24-card-${idx + 1}`,
      deck_track: t.key,
      deck_track_label: t.label,
      question: `第 ${idx + 1} 题：关于 ${t.label} 核心机制 #${idx + 1} 的本质是什么？`,
      answer: `详细解析：机制 #${idx + 1} 的核心原理是第 ${idx + 1} 号差异化系统设计结论。`,
      key_insight: `核心结论 #${idx + 1}：${t.label} 在第 ${idx + 1} 场景下通过特定结构优化实现高吞吐与低延迟。`,
      source_type: 'curriculum',
      source_id: idx + 1,
      source_title: `${t.label} 第 ${idx + 1} 讲`,
      source_url: `/hotspots/${1000 + idx}`,
      tags: [t.label, `Topic${idx + 1}`],
      difficulty: idx % 2 === 0 ? 'intermediate' : 'advanced',
    };
  });
}

describe('Wave 24 300-question exam bank integrity, zero duplicates & strict KaTeX validation', () => {
  it('exposes exact 300 questions (5 tracks x 60, each 20 formula + 20 architecture + 20 antipattern)', () => {
    expect(ALL_BUILTIN_EXAM_BANK).toHaveLength(300);
    expect(getTotalBuiltinBankCount()).toBe(300);
    expect(getTrackBankCount('grand-master')).toBe(300);

    const gmBreakdown = getTrackBankBreakdown('grand-master');
    expect(gmBreakdown).toEqual({
      total: 300,
      formula: 100,
      architecture: 100,
      antipattern: 100,
    });

    for (const trackId of CORE_TRACK_IDS) {
      expect(EXAM_BANK_BY_TRACK[trackId]).toHaveLength(60);
      expect(getTrackBankCount(trackId)).toBe(60);
      expect(getTrackBankBreakdown(trackId)).toEqual({
        total: 60,
        formula: 20,
        architecture: 20,
        antipattern: 20,
      });
    }
  });

  it('has 0 duplicate IDs, 0 duplicate prompts, valid structure, and preserves all 60 Wave 14 baseline IDs', () => {
    const idSet = new Set<string>();
    const promptSet = new Set<string>();

    for (const q of ALL_BUILTIN_EXAM_BANK) {
      expect(q.id.trim().length).toBeGreaterThan(2);
      expect(idSet.has(q.id)).toBe(false);
      idSet.add(q.id);

      const normPrompt = q.prompt.toLowerCase().replace(/\s+/g, ' ').trim();
      expect(normPrompt.length).toBeGreaterThan(15);
      expect(promptSet.has(normPrompt)).toBe(false);
      promptSet.add(normPrompt);

      expect(CORE_TRACK_IDS).toContain(q.trackId);
      expect(['formula', 'architecture', 'antipattern']).toContain(q.dimension);
      expect(['intermediate', 'advanced']).toContain(q.difficulty);

      expect(q.correct.trim().length).toBeGreaterThan(4);
      expect(q.distractors).toHaveLength(3);
      const allOpts = [q.correct, ...q.distractors].map((s) => s.trim());
      for (const opt of allOpts) {
        expect(opt.length).toBeGreaterThan(4);
      }
      expect(new Set(allOpts).size).toBe(4);

      expect(q.explanation.trim().length).toBeGreaterThan(15);
      expect(q.keyTakeaway.trim().length).toBeGreaterThan(6);
      expect(q.tags.length).toBeGreaterThan(0);
    }

    // Verify every baseline Wave 14 ID is preserved
    const prefixes = ['vla', 'agt', 'llm', 'rlp', 'mmw'];
    for (const prefix of prefixes) {
      for (const dimChar of ['f', 'a', 'p']) {
        for (let i = 1; i <= 4; i += 1) {
          expect(idSet.has(`${prefix}-${dimChar}${i}`)).toBe(true);
        }
      }
    }
  });

  it('parses every LaTeX math expression across all 300 questions cleanly with KaTeX', () => {
    let checkedMathCount = 0;
    const errors: string[] = [];

    for (const q of ALL_BUILTIN_EXAM_BANK) {
      const fields: [string, string][] = [
        ['prompt', q.prompt],
        ['correct', q.correct],
        ['distractor[0]', q.distractors[0]],
        ['distractor[1]', q.distractors[1]],
        ['distractor[2]', q.distractors[2]],
        ['explanation', q.explanation],
        ['keyTakeaway', q.keyTakeaway],
      ];

      for (const [fieldName, text] of fields) {
        const exprs = extractMathExpressions(text);
        for (const { expr, displayMode } of exprs) {
          checkedMathCount += 1;
          try {
            katex.renderToString(expr, {
              displayMode,
              throwOnError: true,
              strict: false,
            });
          } catch (err) {
            errors.push(`${q.id}.${fieldName}: "${expr}" -> ${(err as Error).message}`);
          }
        }
      }
    }

    expect(checkedMathCount).toBeGreaterThan(200);
    expect(errors).toEqual([]);
  });
});

describe('Wave 24 examEngine assembly (12/24/60), unseen prioritization & seen storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('assembles balanced 12, 24, and 60 question exams for every core track and grand-master', () => {
    expect(EXAM_MODE_PRESET_LIST.map((p) => p.id)).toEqual([
      'standard-12',
      'deep-24',
      'practice-all',
    ]);
    expect(EXAM_MODE_PRESETS['standard-12'].questionCount).toBe(12);
    expect(EXAM_MODE_PRESETS['deep-24'].questionCount).toBe(24);
    expect(EXAM_MODE_PRESETS['practice-all'].questionCount).toBe(60);

    // Core tracks: 12 (4/4/4), 24 (8/8/8), 60 (20/20/20 all unique)
    for (const trackId of CORE_TRACK_IDS) {
      const e12 = assembleCurriculumExam(trackId, [], 'seed-12', { questionCount: 12 });
      expect(e12).toHaveLength(12);
      expect(e12.filter((q) => q.dimension === 'formula')).toHaveLength(4);
      expect(e12.filter((q) => q.dimension === 'architecture')).toHaveLength(4);
      expect(e12.filter((q) => q.dimension === 'antipattern')).toHaveLength(4);

      const e24 = assembleCurriculumExam(trackId, [], 'seed-24', { questionCount: 24 });
      expect(e24).toHaveLength(24);
      expect(new Set(e24.map((q) => q.id)).size).toBe(24);
      expect(e24.filter((q) => q.dimension === 'formula')).toHaveLength(8);
      expect(e24.filter((q) => q.dimension === 'architecture')).toHaveLength(8);
      expect(e24.filter((q) => q.dimension === 'antipattern')).toHaveLength(8);

      const e60 = assembleCurriculumExam(trackId, [], 'seed-60', { questionCount: 60 });
      expect(e60).toHaveLength(60);
      expect(new Set(e60.map((q) => q.id)).size).toBe(60);
      expect(e60.filter((q) => q.dimension === 'formula')).toHaveLength(20);
      expect(e60.filter((q) => q.dimension === 'architecture')).toHaveLength(20);
      expect(e60.filter((q) => q.dimension === 'antipattern')).toHaveLength(20);
    }

    // Grand Master 24: spans all 5 tracks evenly (4..5 each) + 8/8/8 dimensions
    const gm24 = assembleCurriculumExam('grand-master', [], 'gm-24', { questionCount: 24 });
    expect(gm24).toHaveLength(24);
    expect(new Set(gm24.map((q) => q.id)).size).toBe(24);
    expect(gm24.filter((q) => q.dimension === 'formula')).toHaveLength(8);
    expect(gm24.filter((q) => q.dimension === 'architecture')).toHaveLength(8);
    expect(gm24.filter((q) => q.dimension === 'antipattern')).toHaveLength(8);
    for (const coreId of CORE_TRACK_IDS) {
      const cnt = gm24.filter((q) => q.trackId === coreId).length;
      expect(cnt).toBeGreaterThanOrEqual(4);
      expect(cnt).toBeLessThanOrEqual(5);
    }

    // Grand Master 60: exact 12 per track + exact 20/20/20 across dimensions
    const gm60 = assembleCurriculumExam('grand-master', [], 'gm-60', { questionCount: 60 });
    expect(gm60).toHaveLength(60);
    expect(new Set(gm60.map((q) => q.id)).size).toBe(60);
    expect(gm60.filter((q) => q.dimension === 'formula')).toHaveLength(20);
    expect(gm60.filter((q) => q.dimension === 'architecture')).toHaveLength(20);
    expect(gm60.filter((q) => q.dimension === 'antipattern')).toHaveLength(20);
    for (const coreId of CORE_TRACK_IDS) {
      const trackQs = gm60.filter((q) => q.trackId === coreId);
      expect(trackQs).toHaveLength(12);
      expect(trackQs.filter((q) => q.dimension === 'formula')).toHaveLength(4);
      expect(trackQs.filter((q) => q.dimension === 'architecture')).toHaveLength(4);
      expect(trackQs.filter((q) => q.dimension === 'antipattern')).toHaveLength(4);
    }
  });

  it('prioritizes unseen questions across 5 consecutive 12-question retakes with 0 repeats and tops up gracefully after exhaustion', () => {
    const seen = new Set<string>();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const qs = assembleCurriculumExam('llm-arch-inference', [], `retake-${attempt}`, {
        questionCount: 12,
        excludeIds: seen,
      });
      expect(qs).toHaveLength(12);
      for (const q of qs) {
        expect(seen.has(q.id)).toBe(false);
        seen.add(q.id);
      }
    }
    // 5 x 12 = all 60 questions covered without a single repeat!
    expect(seen.size).toBe(60);

    // 6th attempt when all 60 are already seen still cleanly assembles 12 unique questions
    const q6 = assembleCurriculumExam('llm-arch-inference', [], 'retake-6', {
      questionCount: 12,
      excludeIds: seen,
    });
    expect(q6).toHaveLength(12);
    expect(new Set(q6.map((q) => q.id)).size).toBe(12);
  });

  it('grades 24-question (20/24 pass, 19/24 fail) and 60-question (48/60 pass, 47/60 fail) exams cleanly', () => {
    const q24 = assembleCurriculumExam('agent-engineering', [], 'g24', { questionCount: 24 });
    const ans19: Record<string, number> = {};
    const ans20: Record<string, number> = {};
    q24.forEach((q, idx) => {
      ans19[q.id] = idx < 19 ? q.correctIndex : (q.correctIndex + 1) % 4;
      ans20[q.id] = idx < 20 ? q.correctIndex : (q.correctIndex + 1) % 4;
    });
    const fail24 = gradeExamAttempt({ trackId: 'agent-engineering', questions: q24, answers: ans19, elapsedSeconds: 600 });
    const pass24 = gradeExamAttempt({ trackId: 'agent-engineering', questions: q24, answers: ans20, elapsedSeconds: 600 });
    expect(fail24.passed).toBe(false);
    expect(fail24.certificate).toBeNull();
    expect(pass24.passed).toBe(true);
    expect(pass24.certificate?.totalCount).toBe(24);
    expect(pass24.certificate?.correctCount).toBe(20);

    const q60 = assembleCurriculumExam('rl-post-training', [], 'g60', { questionCount: 60 });
    const ans47: Record<string, number> = {};
    const ans48: Record<string, number> = {};
    q60.forEach((q, idx) => {
      ans47[q.id] = idx < 47 ? q.correctIndex : (q.correctIndex + 1) % 4;
      ans48[q.id] = idx < 48 ? q.correctIndex : (q.correctIndex + 1) % 4;
    });
    const fail60 = gradeExamAttempt({ trackId: 'rl-post-training', questions: q60, answers: ans47, elapsedSeconds: 1200 });
    const pass60 = gradeExamAttempt({ trackId: 'rl-post-training', questions: q60, answers: ans48, elapsedSeconds: 1200 });
    expect(fail60.passed).toBe(false);
    expect(fail60.certificate).toBeNull();
    expect(pass60.passed).toBe(true);
    expect(pass60.scorePct).toBe(80);
    expect(pass60.certificate?.totalCount).toBe(60);
  });

  it('persists seen IDs in localStorage["devlog:exam-seen:v1"] and recovers from corrupted JSON', () => {
    localStorage.setItem(EXAM_SEEN_STORAGE_KEY, '{not-valid-json');
    expect(readSeenExamIds()).toEqual({});

    localStorage.setItem(EXAM_SEEN_STORAGE_KEY, '["array-not-object"]');
    expect(readSeenExamIds()).toEqual({});

    // Unknown track or invalid question IDs are filtered out
    localStorage.setItem(
      EXAM_SEEN_STORAGE_KEY,
      JSON.stringify({
        'bogus-track': ['llm-f1'],
        'llm-arch-inference': ['llm-f1', 'vla-f1', 'nonexistent', 123],
      }),
    );
    const cleaned = readSeenExamIds();
    expect(cleaned['llm-arch-inference']).toEqual(['llm-f1']);
    expect(getSeenIdsForTrack(cleaned, 'grand-master').has('llm-f1')).toBe(true);

    const updated = recordSeenExamIds('llm-arch-inference', ['llm-f1', 'llm-f2', 'llm-a1']);
    expect(getSeenIdsForTrack(updated, 'llm-arch-inference').size).toBe(3);

    clearSeenExamIds();
    expect(readSeenExamIds()).toEqual({});
  });
});

describe('Wave 24 UI integration: 300-bank Exam Lobby, practice-all instant feedback, Quiz 10/20/30 & dynamic Phase 2–4 tracks', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('displays 300-question scale in Exam Lobby, runs deep-24 (30:00) & practice-all (60 Qs, instant explanation + seen tracking)', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: { cards: [], tracks: [] },
    } as never);

    const poroEvents: string[] = [];
    const onPoro = (e: Event) => {
      poroEvents.push((e as CustomEvent).detail?.question || '');
    };
    window.addEventListener('poro-ask', onPoro);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/deck?mode=exam'] },
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const lobby = host.querySelector('[data-testid="exam-lobby"]') as HTMLElement;
    expect(lobby).toBeTruthy();
    expect(host.querySelector('[data-testid="exam-total-bank-badge"]')?.textContent).toContain('全库 300 题权威题库');
    expect(host.querySelector('[data-testid="exam-track-card-llm-arch-inference"]')?.textContent).toContain(
      '题库 60 题 · 20公式/20架构/20反模式',
    );
    expect(host.querySelector('[data-testid="exam-track-card-grand-master"]')?.textContent).toContain('300 题全栈题池');
    expect(host.querySelector('[data-testid="exam-seen-progress-llm-arch-inference"]')?.textContent).toContain(
      '已刷 0 / 60 题',
    );

    // 1) Switch to deep-24 -> launches 24 questions with 30:00 timer
    const deep24Btn = host.querySelector('[data-testid="exam-mode-deep-24"]') as HTMLButtonElement;
    await act(async () => {
      deep24Btn.click();
    });
    await act(async () => {
      (host.querySelector('[data-testid="start-exam-llm-arch-inference"]') as HTMLButtonElement).click();
    });
    expect(host.querySelectorAll('[data-testid^="exam-nav-q-"]')).toHaveLength(24);
    expect(host.querySelector('[data-testid="exam-countdown-timer"]')?.textContent).toContain('30:00');

    // Return to lobby
    const backLobbyBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('统考大厅'),
    ) as HTMLButtonElement;
    await act(async () => {
      backLobbyBtn.click();
    });

    // 2) Switch to practice-all -> launches 60 questions, NO countdown timer, instant reveal on option click
    const practiceBtn = host.querySelector('[data-testid="exam-mode-practice-all"]') as HTMLButtonElement;
    await act(async () => {
      practiceBtn.click();
    });
    await act(async () => {
      (host.querySelector('[data-testid="start-exam-llm-arch-inference"]') as HTMLButtonElement).click();
    });

    expect(host.querySelectorAll('[data-testid^="exam-nav-q-"]')).toHaveLength(60);
    expect(host.querySelector('[data-testid="exam-countdown-timer"]')).toBeNull();
    expect(host.querySelector('[data-testid="exam-practice-badge"]')?.textContent).toContain('自由刷题 · 无倒计时');

    // Click an option -> immediate feedback with explanation, keyTakeaway & poro-ask button
    const opt0 = host.querySelector('[data-testid="exam-option-0"]') as HTMLButtonElement;
    await act(async () => {
      opt0.click();
    });
    const feedback = host.querySelector('[data-testid="exam-practice-feedback"]') as HTMLElement;
    expect(feedback).toBeTruthy();
    expect(feedback.textContent).toContain('一句话口诀');

    // Trigger inline poro-ask
    const poroBtn = host.querySelector('[data-testid="exam-practice-poro-btn"]') as HTMLButtonElement;
    await act(async () => {
      poroBtn.click();
    });
    expect(poroEvents).toHaveLength(1);

    // Return to lobby -> seen progress pill updated to 1 / 60
    const backLobby2 = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('统考大厅'),
    ) as HTMLButtonElement;
    await act(async () => {
      backLobby2.click();
    });
    expect(host.querySelector('[data-testid="exam-seen-progress-llm-arch-inference"]')?.textContent).toContain(
      '已刷 1 / 60 题',
    );

    window.removeEventListener('poro-ask', onPoro);
  });

  it('supports KnowledgeDeck Quiz 10/20/30 round size selector & collapsible Phase 2–4 dynamic tracks', async () => {
    const extraTracks = [
      { key: 'ai-infra-distributed', label: 'AI 基础设施与分布式训练' },
      { key: 'cuda-triton-kernels', label: 'CUDA 与 Triton 算子编程' },
    ];
    const cards = makeDeckCards(30, extraTracks);
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        cards,
        tracks: extraTracks.map((t) => ({ key: t.key, label: t.label, count: 6 })),
        stats: { total: cards.length, foundations: 0, articles: 0, curriculum: cards.length },
      },
    } as never);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/deck'] },
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Pool count pill shows expanded 30 cards
    expect(host.querySelector('[data-testid="deck-pool-count-badge"]')?.textContent).toContain('卡池共 30 张闪卡');

    // Collapsible Phase 2-4 "更多前沿专栏" chip row
    const extraToggle = host.querySelector('[data-testid="deck-extra-tracks-toggle"]') as HTMLButtonElement;
    expect(extraToggle).toBeTruthy();
    expect(extraToggle.textContent).toContain('更多前沿专栏');
    expect(host.querySelector('[data-testid="deck-extra-tracks-panel"]')).toBeNull();

    await act(async () => {
      extraToggle.click();
    });
    const extraPanel = host.querySelector('[data-testid="deck-extra-tracks-panel"]') as HTMLElement;
    expect(extraPanel).toBeTruthy();
    expect(extraPanel.textContent).toContain('AI 基础设施与分布式训练');
    expect(extraPanel.textContent).toContain('CUDA 与 Triton 算子编程');

    // Clicking a Phase 2-4 track filters cards cleanly
    const cudaChip = host.querySelector('[data-testid="deck-extra-track-cuda-triton-kernels"]') as HTMLButtonElement;
    await act(async () => {
      cudaChip.click();
    });
    expect(host.textContent).toContain('CUDA 与 Triton 算子编程');

    // Reset filter to all and enter Quiz Mode
    const allTab = Array.from(host.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent?.includes('全部卡组'),
    ) as HTMLButtonElement;
    await act(async () => {
      allTab.click();
    });

    const quizToggle = host.querySelector('[data-testid="quiz-mode-toggle"]') as HTMLButtonElement;
    await act(async () => {
      quizToggle.click();
    });
    expect(host.querySelector('[data-testid="quiz-arena-stage"]')?.textContent).toContain('第 1 / 10 题');

    // Switch to 20 题 and 30 题
    const size20 = host.querySelector('[data-testid="quiz-size-20"]') as HTMLButtonElement;
    await act(async () => {
      size20.click();
    });
    expect(host.querySelector('[data-testid="quiz-arena-stage"]')?.textContent).toContain('第 1 / 20 题');

    const size30 = host.querySelector('[data-testid="quiz-size-30"]') as HTMLButtonElement;
    await act(async () => {
      size30.click();
    });
    expect(host.querySelector('[data-testid="quiz-arena-stage"]')?.textContent).toContain('第 1 / 30 题');
  });
});

describe('Wave 24 AST guards: React #310 & zero native alert() in modified components', () => {
  const GUARDED_HOOKS = new Set([
    'useToast',
    'useState',
    'useEffect',
    'useCallback',
    'useMemo',
    'useRef',
    'useLayoutEffect',
    'useReducer',
    'useContext',
    'useSearchParams',
    'usePageMeta',
  ]);

  function checkFileSafety(relPath: string, componentName: string) {
    const absPath = path.join(FRONTEND_ROOT, relPath);
    const source = fs.readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const alertViolations: string[] = [];
    const hookViolations: string[] = [];

    const walkAlerts = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression) && node.expression.text === 'alert') {
          alertViolations.push(node.getText(sf));
        } else if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'alert'
        ) {
          alertViolations.push(node.getText(sf));
        }
      }
      ts.forEachChild(node, walkAlerts);
    };
    walkAlerts(sf);

    const containsReturn = (node: ts.Node): boolean => {
      let found = false;
      const w = (cur: ts.Node) => {
        if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        if (ts.isReturnStatement(cur)) {
          found = true;
          return;
        }
        ts.forEachChild(cur, w);
      };
      w(node);
      return found;
    };

    const visitComp = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === componentName &&
        node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
        ts.isBlock(node.initializer.body)
      ) {
        let seenEarlyReturn = false;
        for (const stmt of node.initializer.body.statements) {
          const w = (cur: ts.Node) => {
            if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
            if (
              ts.isCallExpression(cur) &&
              ts.isIdentifier(cur.expression) &&
              GUARDED_HOOKS.has(cur.expression.text) &&
              seenEarlyReturn
            ) {
              hookViolations.push(`${componentName}:${cur.expression.text}`);
            }
            ts.forEachChild(cur, w);
          };
          w(stmt);
          if (ts.isIfStatement(stmt) && containsReturn(stmt)) {
            seenEarlyReturn = true;
          }
        }
      }
      ts.forEachChild(node, visitComp);
    };
    visitComp(sf);

    return { alertViolations, hookViolations };
  }

  it('confirms 0 alert() and 0 hooks-after-early-return in CurriculumExamArena.tsx & KnowledgeDeck.tsx', () => {
    expect(checkFileSafety('components/deck/CurriculumExamArena.tsx', 'CurriculumExamArena')).toEqual({
      alertViolations: [],
      hookViolations: [],
    });
    expect(checkFileSafety('pages/KnowledgeDeck.tsx', 'KnowledgeDeck')).toEqual({
      alertViolations: [],
      hookViolations: [],
    });
  });
});
