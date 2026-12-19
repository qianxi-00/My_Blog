import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import KnowledgeDeck from '../pages/KnowledgeDeck';
import { FlashcardItem } from '../utils/srsScheduler';
import {
  CORE_TRACK_IDS,
  CURRICULUM_CERTS_STORAGE_KEY,
  CURRICULUM_EXAM_TRACKS,
  EXAM_DURATION_SECONDS,
  EXAM_QUESTION_COUNT,
  ExamTrackId,
  assembleCurriculumExam,
  buildCertMarkdownBadge,
  buildCertificateSvg,
  clearCurriculumCerts,
  escapeXml,
  generateCertFingerprint,
  gradeExamAttempt,
  readCurriculumCerts,
  saveCurriculumCert,
  updateCertHolderName,
} from '../utils/examEngine';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function makeDeckCard(
  id: string,
  track: string,
  question: string,
  insight: string,
  tags: string[],
): FlashcardItem {
  return {
    id,
    deck_track: track,
    deck_track_label: track,
    question,
    answer: `深度解析：${insight}`,
    key_insight: insight,
    source_type: 'curriculum',
    source_id: null,
    source_title: `专栏讲义-${id}`,
    source_url: `/hotspots/${id}`,
    tags,
    difficulty: 'intermediate',
  };
}

const SAMPLE_DECK_CARDS: FlashcardItem[] = [
  makeDeckCard(
    'c-llm-1',
    'llm-arch-inference',
    '为什么 FlashAttention-2 把外层循环改为遍历 Q 块？',
    '减少非矩阵乘法开销并降低共享内存 HBM 写回次数，大幅提高 Warp 占用率。',
    ['CUDA', 'FlashAttention', '公式'],
  ),
  makeDeckCard(
    'c-llm-2',
    'llm-arch-inference',
    'KV Cache 分页块大小选型有何权衡？',
    '块过小增加页表寻址与内核启动开销，块过大导致尾部内部显存碎片上升。',
    ['PagedAttention', 'KV Cache'],
  ),
  makeDeckCard(
    'c-llm-3',
    'llm-arch-inference',
    'GQA 相比 MQA 在长上下文推理中的核心折中？',
    '保留多组键值头缓解 MQA 质量衰减，同时相比 MHA 压缩 4-8 倍 KV 显存。',
    ['GQA', 'Attention'],
  ),
  makeDeckCard(
    'c-llm-4',
    'llm-arch-inference',
    'Continuous Batching 相比静态批处理为何显著提升吞吐？',
    '迭代级动态插入新请求并即时释放已完成序列，消除长尾等待气泡。',
    ['推理', '调度'],
  ),
  makeDeckCard(
    'c-rl-1',
    'rl-post-training',
    'RLOO 留一基线相比普通 REINFORCE 的数学优势？',
    '用同组其余样本均值作无偏基线显著压缩策略梯度方差且无需 Critic 网络。',
    ['RL', 'RLOO'],
  ),
  makeDeckCard(
    'c-vla-1',
    'embodied-zero-to-vla',
    '时间集成（Temporal Ensembling）如何平滑动作块衔接？',
    '对历史重叠预测的同一时间步动作施加指数衰减加权平均，消除块边界跳变。',
    ['ACT', 'VLA'],
  ),
];

describe('Wave 14 examEngine — 6 exam tracks assembly, grading & threshold', () => {
  it('stably assembles 12 structured 4-option questions for all 6 tracks (offline, tiny deck, and blended deck)', () => {
    const allTrackIds: ExamTrackId[] = CURRICULUM_EXAM_TRACKS.map((t) => t.id);
    expect(allTrackIds).toHaveLength(6);

    for (const trackId of allTrackIds) {
      // 1) Offline / empty deck
      const offlineExam = assembleCurriculumExam(trackId, [], `seed-${trackId}`);
      const offlineExamRepeat = assembleCurriculumExam(trackId, [], `seed-${trackId}`);

      expect(offlineExam).toHaveLength(EXAM_QUESTION_COUNT);
      expect(offlineExam.map((q) => q.id)).toEqual(offlineExamRepeat.map((q) => q.id));

      // Unique IDs and prompts
      expect(new Set(offlineExam.map((q) => q.id)).size).toBe(EXAM_QUESTION_COUNT);
      expect(new Set(offlineExam.map((q) => q.prompt)).size).toBe(EXAM_QUESTION_COUNT);

      // Must cover all 3 capability dimensions
      const dims = new Set(offlineExam.map((q) => q.dimension));
      expect(dims.has('formula')).toBe(true);
      expect(dims.has('architecture')).toBe(true);
      expect(dims.has('antipattern')).toBe(true);

      // Grand Master must span all 5 core tracks
      if (trackId === 'grand-master') {
        const coveredCoreTracks = new Set(offlineExam.map((q) => q.trackId));
        for (const coreId of CORE_TRACK_IDS) {
          expect(coveredCoreTracks.has(coreId)).toBe(true);
        }
      }

      for (const q of offlineExam) {
        expect(q.options).toHaveLength(4);
        expect(q.options.map((o) => o.label)).toEqual(['A', 'B', 'C', 'D']);
        expect(q.options.filter((o) => o.isCorrect)).toHaveLength(1);
        expect(q.options[q.correctIndex]?.isCorrect).toBe(true);
        expect(new Set(q.options.map((o) => o.text)).size).toBe(4);
        expect(q.explanation.length).toBeGreaterThan(10);
        expect(q.keyTakeaway.length).toBeGreaterThan(4);
      }

      // 2) Tiny deck (1 card) should never fail
      const tinyExam = assembleCurriculumExam(trackId, SAMPLE_DECK_CARDS.slice(0, 1), `tiny-${trackId}`);
      expect(tinyExam).toHaveLength(EXAM_QUESTION_COUNT);

      // 3) Blended deck with 6 cards
      const blendedExam = assembleCurriculumExam(trackId, SAMPLE_DECK_CARDS, `blend-${trackId}`);
      expect(blendedExam).toHaveLength(EXAM_QUESTION_COUNT);
      expect(new Set(blendedExam.map((q) => q.id)).size).toBe(EXAM_QUESTION_COUNT);
    }
  });

  it('enforces exact >= 80% (>= 10/12) pass threshold and deterministic certificate fingerprint', () => {
    const questions = assembleCurriculumExam('llm-arch-inference', [], 'grade-test');
    const fixedTs = Date.UTC(2026, 11, 19, 10, 0, 0);

    // 9/12 = 75% -> FAIL (no certificate)
    const answers9: Record<string, number> = {};
    questions.forEach((q, idx) => {
      answers9[q.id] = idx < 9 ? q.correctIndex : (q.correctIndex + 1) % 4;
    });
    const failEval = gradeExamAttempt({
      trackId: 'llm-arch-inference',
      questions,
      answers: answers9,
      elapsedSeconds: 320,
      holderName: 'Qian Xi',
      issuedAtMs: fixedTs,
    });
    expect(failEval.correctCount).toBe(9);
    expect(failEval.wrongCount).toBe(3);
    expect(failEval.scorePct).toBe(75);
    expect(failEval.passed).toBe(false);
    expect(failEval.certificate).toBeNull();
    expect(failEval.dimensions).toHaveLength(3);

    // 10/12 = 83% -> PASS (issues certificate)
    const answers10: Record<string, number> = {};
    questions.forEach((q, idx) => {
      answers10[q.id] = idx < 10 ? q.correctIndex : (q.correctIndex + 1) % 4;
    });
    const passEvalA = gradeExamAttempt({
      trackId: 'llm-arch-inference',
      questions,
      answers: answers10,
      elapsedSeconds: 410,
      holderName: 'Qian Xi',
      issuedAtMs: fixedTs,
    });
    const passEvalB = gradeExamAttempt({
      trackId: 'llm-arch-inference',
      questions,
      answers: answers10,
      elapsedSeconds: 410,
      holderName: 'Qian Xi',
      issuedAtMs: fixedTs,
    });

    expect(passEvalA.correctCount).toBe(10);
    expect(passEvalA.scorePct).toBe(83);
    expect(passEvalA.passed).toBe(true);
    expect(passEvalA.certificate).not.toBeNull();
    expect(passEvalA.certificate!.certId).toMatch(/^DL-2026-[0-9A-F]{4}$/);
    expect(passEvalA.certificate!.certId).toBe(passEvalB.certificate!.certId);

    // 12/12 = 100% -> Distinction
    const answers12: Record<string, number> = {};
    questions.forEach((q) => {
      answers12[q.id] = q.correctIndex;
    });
    const perfectEval = gradeExamAttempt({
      trackId: 'grand-master',
      questions,
      answers: answers12,
      elapsedSeconds: 200,
      holderName: 'Qian Xi',
      issuedAtMs: fixedTs,
    });
    expect(perfectEval.scorePct).toBe(100);
    expect(perfectEval.passed).toBe(true);
    expect(perfectEval.gradeTier).toContain('Distinction');
    expect(perfectEval.dimensions.every((d) => d.stars === 5)).toBe(true);
  });
});

describe('Wave 14 localStorage certificate persistence & SVG XML escaping security', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('recovers gracefully from corrupted/invalid localStorage JSON and persists valid certs', () => {
    localStorage.setItem(CURRICULUM_CERTS_STORAGE_KEY, '{corrupted-json!!!');
    expect(readCurriculumCerts()).toEqual({});

    localStorage.setItem(CURRICULUM_CERTS_STORAGE_KEY, '["not-an-object"]');
    expect(readCurriculumCerts()).toEqual({});

    // Entry with below-threshold scorePct (<80) or unknown track must be filtered out
    localStorage.setItem(
      CURRICULUM_CERTS_STORAGE_KEY,
      JSON.stringify({
        'unknown-track': { scorePct: 95 },
        'rl-post-training': { scorePct: 60, holderName: 'Invalid' },
      }),
    );
    expect(readCurriculumCerts()).toEqual({});

    const questions = assembleCurriculumExam('rl-post-training', [], 'persist-seed');
    const answers: Record<string, number> = {};
    questions.forEach((q) => {
      answers[q.id] = q.correctIndex;
    });
    const evalRes = gradeExamAttempt({
      trackId: 'rl-post-training',
      questions,
      answers,
      elapsedSeconds: 180,
      holderName: 'Alice Researcher',
      issuedAtMs: Date.UTC(2026, 11, 19, 12, 0, 0),
    });
    expect(evalRes.certificate).not.toBeNull();

    saveCurriculumCert(evalRes.certificate!);
    const stored = readCurriculumCerts();
    expect(stored['rl-post-training']?.certId).toBe(evalRes.certificate!.certId);
    expect(stored['rl-post-training']?.holderName).toBe('Alice Researcher');

    // Renaming holder recomputes deterministic fingerprint
    const renamed = updateCertHolderName(evalRes.certificate!, 'Bob Architect');
    expect(renamed.holderName).toBe('Bob Architect');
    expect(renamed.certId).not.toBe(evalRes.certificate!.certId);
    expect(renamed.certId).toBe(
      generateCertFingerprint({
        trackId: renamed.trackId,
        holderName: 'Bob Architect',
        scorePct: renamed.scorePct,
        issuedDate: renamed.issuedDate,
        correctCount: renamed.correctCount,
        totalCount: renamed.totalCount,
      }),
    );

    clearCurriculumCerts();
    expect(readCurriculumCerts()).toEqual({});
  });

  it('strictly XML-escapes untrusted holder names in SVG certificate & prevents injection', () => {
    const evilName = `<script>alert("xss")</script> & 'O'Brien'`;
    expect(escapeXml(evilName)).not.toContain('<script');
    expect(escapeXml(evilName)).toContain('&lt;script&gt;');
    expect(escapeXml(evilName)).toContain('&amp;');
    expect(escapeXml(evilName)).toContain('&quot;');
    expect(escapeXml(evilName)).toContain('&#39;');

    const questions = assembleCurriculumExam('agent-engineering', [], 'xss-seed');
    const answers: Record<string, number> = {};
    questions.forEach((q) => {
      answers[q.id] = q.correctIndex;
    });
    const evalRes = gradeExamAttempt({
      trackId: 'agent-engineering',
      questions,
      answers,
      elapsedSeconds: 240,
      holderName: evilName,
      issuedAtMs: Date.UTC(2026, 11, 19, 8, 0, 0),
    });
    const cert = evalRes.certificate!;
    const svg = buildCertificateSvg(cert);

    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="840" viewBox="0 0 1200 840"');
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/<foreignObject/i);
    expect(svg).not.toMatch(/\sonerror\s*=/i);
    expect(svg).not.toMatch(/\sonload\s*=/i);
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain(cert.certId);
    expect(svg).toContain('Agent 系统工程');
    expect(svg).toContain('100%');

    const mdBadge = buildCertMarkdownBadge(cert);
    expect(mdBadge).toContain('https://img.shields.io/badge/');
    expect(mdBadge).toContain('https://blog.qianxi7988.me/deck?mode=exam&track=agent-engineering');
    expect(mdBadge).toContain(cert.certId);
  });
});

describe('Wave 14 KnowledgeDeck ?mode=exam UI & end-to-end certification flow', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders /deck?mode=exam cleanly in SSR static markup with exam tab & 6 tracks lobby', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/deck?mode=exam'] },
        React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
      ),
    );
    expect(html).toContain('专栏认证统考');
    expect(html).toContain('具身智能与 VLA');
    expect(html).toContain('Agent 系统工程');
    expect(html).toContain('大模型架构与推理加速');
    expect(html).toContain('强化学习与后训练对齐');
    expect(html).toContain('多模态与世界模型');
    expect(html).toContain('全栈综合宗师统考');
  });

  it('deep-links /deck?mode=exam&track=llm-arch-inference offline, completes 12-question exam, issues cert, supports signature edit, SVG download & poro-ask review', async () => {
    // Simulate offline / API failure: Exam Arena must still launch cleanly using authoritative bank
    vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('network offline'));

    // Mock anchor click & URL.createObjectURL / revokeObjectURL for spotless SVG download assertion
    const downloadedFiles: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      if (this.download) downloadedFiles.push(this.download);
    });
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-cert-svg');
    URL.revokeObjectURL = vi.fn();

    // Mock clipboard API for Markdown badge copy
    const copiedTexts: string[] = [];
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async (text: string) => {
          copiedTexts.push(text);
        }),
      },
    });

    const poroQuestions: string[] = [];
    const onPoroAsk = (e: Event) => {
      poroQuestions.push((e as CustomEvent).detail?.question || '');
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/deck?mode=exam&track=llm-arch-inference'] },
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Deep-linked directly into the taking stage with 15:00 timer & 12 nav buttons
    const stage = host.querySelector('[data-testid="exam-taking-stage"]') as HTMLElement;
    expect(stage).toBeTruthy();
    expect(stage.textContent).toContain('大模型架构与推理加速');
    expect(host.querySelector('[data-testid="exam-countdown-timer"]')?.textContent).toContain(
      `${String(EXAM_DURATION_SECONDS / 60).padStart(2, '0')}:00`,
    );

    // Answer 11 questions correctly + 1 question intentionally wrong (Q12) to verify both pass cert & wrong-answer poro-ask
    for (let i = 0; i < EXAM_QUESTION_COUNT; i += 1) {
      const navBtn = host.querySelector(`[data-testid="exam-nav-q-${i}"]`) as HTMLButtonElement;
      expect(navBtn).toBeTruthy();
      await act(async () => {
        navBtn.click();
      });

      const optionButtons = Array.from(
        host.querySelectorAll('[data-testid^="exam-option-"]'),
      ) as HTMLButtonElement[];
      expect(optionButtons).toHaveLength(4);

      const targetBtn =
        i < 11
          ? optionButtons.find((b) => b.getAttribute('data-correct') === 'true')
          : optionButtons.find((b) => b.getAttribute('data-correct') === 'false');
      expect(targetBtn).toBeTruthy();
      await act(async () => {
        targetBtn!.click();
      });
    }

    // Submit exam
    const submitBtn = host.querySelector('[data-testid="exam-submit-btn"]') as HTMLButtonElement;
    expect(submitBtn).toBeTruthy();
    expect(submitBtn.textContent).toContain('交卷并评定认证');
    await act(async () => {
      submitBtn.click();
    });

    // Verify result view, 92% score, certificate preview & localStorage persistence
    const resultView = host.querySelector('[data-testid="exam-result-view"]') as HTMLElement;
    expect(resultView).toBeTruthy();
    expect(resultView.textContent).toContain('92%');
    expect(resultView.textContent).toContain('11/12');

    const certPreview = host.querySelector('[data-testid="exam-cert-preview"]') as HTMLImageElement;
    expect(certPreview).toBeTruthy();
    expect(certPreview.getAttribute('src')).toContain('data:image/svg+xml;charset=utf-8,');

    const storedBeforeRename = readCurriculumCerts();
    expect(storedBeforeRename['llm-arch-inference']?.scorePct).toBe(92);
    const oldCertId = storedBeforeRename['llm-arch-inference']!.certId;

    // Customize certificate signature -> updates localStorage & fingerprint
    const holderInput = host.querySelector('[data-testid="cert-holder-input"]') as HTMLInputElement;
    expect(holderInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(holderInput, 'Qian Xi');
      holderInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const storedAfterRename = readCurriculumCerts();
    expect(storedAfterRename['llm-arch-inference']?.holderName).toBe('Qian Xi');
    expect(storedAfterRename['llm-arch-inference']?.certId).not.toBe(oldCertId);

    // Download SVG certificate
    const svgBtn = host.querySelector('[data-testid="cert-download-svg-btn"]') as HTMLButtonElement;
    await act(async () => {
      svgBtn.click();
    });
    expect(downloadedFiles).toHaveLength(1);
    expect(downloadedFiles[0]).toMatch(/^devlog-cert-llm-arch-inference-DL-\d{4}-[0-9A-F]{4}\.svg$/);

    // Copy Markdown certification badge
    const copyMdBtn = host.querySelector('[data-testid="cert-copy-md-btn"]') as HTMLButtonElement;
    expect(copyMdBtn).toBeTruthy();
    await act(async () => {
      copyMdBtn.click();
      await Promise.resolve();
    });
    expect(copiedTexts).toHaveLength(1);
    expect(copiedTexts[0]).toContain('img.shields.io/badge/');
    expect(copiedTexts[0]).toContain(storedAfterRename['llm-arch-inference']!.certId);

    // Trigger poro-ask wrong-answer review
    const poroAllBtn = host.querySelector(
      '[data-testid="exam-poro-review-all-btn"]',
    ) as HTMLButtonElement;
    expect(poroAllBtn).toBeTruthy();
    await act(async () => {
      poroAllBtn.click();
    });
    expect(poroQuestions).toHaveLength(1);
    expect(poroQuestions[0]).toContain('大模型架构与推理加速');

    // Switch back to SM-2 study mode via top tab switcher (zero regression)
    const studyTab = host.querySelector('[data-testid="study-mode-toggle"]') as HTMLButtonElement;
    await act(async () => {
      studyTab.click();
    });
    expect(host.querySelector('[data-testid="exam-result-view"]')).toBeNull();

    // Cleanup
    window.removeEventListener('poro-ask', onPoroAsk);
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: origClipboard,
    });
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('opens 6-track exam lobby from top tab, starts Grand Master exam, and handles <80% fail without issuing cert', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: { cards: SAMPLE_DECK_CARDS, tracks: [] },
    } as never);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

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

    // Click top exam mode tab
    const examTab = host.querySelector('[data-testid="exam-mode-toggle"]') as HTMLButtonElement;
    expect(examTab).toBeTruthy();
    expect(examTab.textContent).toContain('专栏认证统考');
    await act(async () => {
      examTab.click();
    });

    const lobby = host.querySelector('[data-testid="exam-lobby"]') as HTMLElement;
    expect(lobby).toBeTruthy();
    expect(host.querySelector('[data-testid="exam-track-card-grand-master"]')).toBeTruthy();

    // Start Grand Master exam
    const startGmBtn = host.querySelector(
      '[data-testid="start-exam-grand-master"]',
    ) as HTMLButtonElement;
    await act(async () => {
      startGmBtn.click();
    });
    expect(host.querySelector('[data-testid="exam-taking-stage"]')).toBeTruthy();

    // Submit early with 0 answers -> 0% fail, no certificate issued
    const submitBtn = host.querySelector('[data-testid="exam-submit-btn"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });

    const resultView = host.querySelector('[data-testid="exam-result-view"]') as HTMLElement;
    expect(resultView).toBeTruthy();
    expect(resultView.textContent).toContain('0%');
    expect(resultView.textContent).toContain('未达 80% 授证线');
    expect(host.querySelector('[data-testid="exam-cert-preview"]')).toBeNull();
    expect(readCurriculumCerts()['grand-master']).toBeUndefined();

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
