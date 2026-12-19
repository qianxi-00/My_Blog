import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import api from '../api/config';
import { AuthProvider } from '../contexts/AuthContext';
import { ToastProvider } from '../components/Toast';
import ResearchWorkspace from '../pages/ResearchWorkspace';
import {
  AIHOT_STARRED_STORAGE_KEY,
  PASSPORT_SCHEMA,
  exportGeekPassportJson,
} from '../components/archives/passportStorage';
import {
  pinCompareToWorkspaceMemo,
  pinPapersToWorkspaceMemo,
} from '../utils/academicExport';
import { getComparePreset } from '../utils/comparePresets';
import {
  CURRICULUM_CERTS_STORAGE_KEY,
  EXAM_DIMENSION_META,
  type CurriculumCertificateRecord,
  generateCertFingerprint,
  readCurriculumCerts,
  saveCurriculumCert,
} from '../utils/examEngine';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  readCompletedLessonKeys,
  setLessonCompleted,
} from '../utils/learningProgress';
import {
  PAPER_BASKET_STORAGE_KEY,
  loadPaperBasket,
  savePaperBasket,
  toPaperBasketItem,
} from '../utils/paperBasket';
import {
  LAB_SNIPPETS_STORAGE_KEY,
  STUDIO_BLUEPRINTS_STORAGE_KEY,
  decodeSharePayload,
  loadLabSnippets,
  loadStudioBlueprints,
  saveLabSnippet,
  saveStudioBlueprint,
  serializeVaultBundle,
} from '../utils/personalSnippets';
import {
  PROMPT_FORKS_STORAGE_KEY,
  savePromptFork,
} from '../utils/promptTemplates';
import {
  READER_NOTES_STORAGE_KEY,
  addDocNote,
} from '../utils/readerNotes';
import {
  MAX_PASSPORT_JSON_CHARS,
  RESEARCH_OS_PASSPORT_FILENAME,
  RESEARCH_OS_PASSPORT_SCHEMA,
  RESEARCH_OS_PASSPORT_VERSION,
  aggregateResearchOsAchievements,
  buildFullResearchOsPassportBundle,
  buildLabSnippetLaunchUrl,
  buildStudioBlueprintLaunchUrl,
  computePassportPayloadDigest,
  exportFullResearchOsPassport,
  importFullResearchOsPassport,
} from '../utils/researchPassportBundle';
import {
  DAY_MS,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  SRS_PROGRESS_STORAGE_KEY,
  SRS_STATS_STORAGE_KEY,
  addCustomCard,
  readCustomCards,
  readSrsProgress,
  readSrsStats,
  reviewCard,
} from '../utils/srsScheduler';
import { ROADMAP_EXTRA_PROGRESS_KEY } from '../utils/studyCalendar';
import {
  WORKSPACE_MEMOS_STORAGE_KEY,
  addWorkspaceMemo,
  readWorkspaceMemos,
} from '../utils/workspaceAggregator';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function makeCert(
  trackId: CurriculumCertificateRecord['trackId'],
  scorePct: number,
  correctCount: number,
  issuedDate = '2026-12-18',
  issuedAtMs = 1766016000000,
  holderName = 'Qian Xi',
): CurriculumCertificateRecord {
  const certId = generateCertFingerprint({
    trackId,
    holderName,
    scorePct,
    issuedDate,
    correctCount,
    totalCount: 12,
  });
  return {
    certId,
    trackId,
    trackTitle: trackId,
    englishTitle: trackId,
    holderName,
    scorePct,
    correctCount,
    totalCount: 12,
    gradeTier: scorePct >= 92 ? 'Distinction · 卓越宗师' : 'Honors Pass · 荣誉通关',
    issuedDate,
    issuedAtMs,
    elapsedSeconds: 420,
    dimensions: (['formula', 'architecture', 'antipattern'] as const).map((d) => ({
      dimension: d,
      label: EXAM_DIMENSION_META[d].label,
      total: 4,
      correct: Math.min(4, Math.round((correctCount / 12) * 4)),
      pct: scorePct,
      stars: scorePct >= 92 ? 5 : 4,
    })),
  };
}

describe('Wave 15 Research OS Passport Aggregator & Lossless Merge Engine', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('aggregates certs, lab snippets, studio blueprints, and Wave 14 pinned memos safely with 100% fault tolerance on corrupted JSON', () => {
    // 1. Corrupt every single localStorage key — must never throw
    const allKeys = [
      CURRICULUM_CERTS_STORAGE_KEY,
      LAB_SNIPPETS_STORAGE_KEY,
      STUDIO_BLUEPRINTS_STORAGE_KEY,
      LEARNING_PROGRESS_STORAGE_KEY,
      ROADMAP_EXTRA_PROGRESS_KEY,
      SRS_PROGRESS_STORAGE_KEY,
      SRS_CUSTOM_CARDS_STORAGE_KEY,
      SRS_STATS_STORAGE_KEY,
      READER_NOTES_STORAGE_KEY,
      WORKSPACE_MEMOS_STORAGE_KEY,
      PROMPT_FORKS_STORAGE_KEY,
      AIHOT_STARRED_STORAGE_KEY,
      PAPER_BASKET_STORAGE_KEY,
    ];
    for (const k of allKeys) {
      window.localStorage.setItem(k, '{broken-json:::[invalid');
    }

    const emptySnap = aggregateResearchOsAchievements();
    expect(emptySnap.certBadges).toHaveLength(6);
    expect(emptySnap.earnedTotalCount).toBe(0);
    expect(emptySnap.earnedCoreCount).toBe(0);
    expect(emptySnap.hasGrandMaster).toBe(false);
    expect(emptySnap.highestScorePct).toBe(0);
    expect(emptySnap.labSnippets).toEqual([]);
    expect(emptySnap.studioBlueprints).toEqual([]);
    expect(emptySnap.pinnedCompareMemosCount).toBe(0);
    expect(emptySnap.pinnedPapersMemosCount).toBe(0);

    // 2. Populate valid data across certs, lab, studio, and Wave 14 compare/papers memos
    window.localStorage.clear();
    const llmCert = makeCert('llm-arch-inference', 92, 11);
    const rlCert = makeCert('rl-post-training', 83, 10);
    saveCurriculumCert(llmCert);
    saveCurriculumCert(rlCert);

    const { saved: labSaved } = saveLabSnippet({
      id: 'lab_mla_bench',
      title: 'MLA KV Cache 压缩比实验',
      lang: 'python',
      code: 'print(93.4)',
      tags: ['MLA', 'KV'],
    });
    const { saved: studioSaved } = saveStudioBlueprint({
      id: 'studio_grpo_flow',
      title: 'GRPO 组内优势计算架构图',
      mode: 'mermaid',
      mermaidCode: 'flowchart LR\n  Prompt --> GroupSample --> Advantage',
      tags: ['GRPO'],
    });

    pinCompareToWorkspaceMemo({ mode: 'preset', preset: getComparePreset('attention-kv') });
    pinPapersToWorkspaceMemo([
      toPaperBasketItem({
        id: 501,
        title: 'FlashMLA Kernel',
        arxiv_id: '2502.12345',
        core_takeaway: 'High bandwidth decoding',
      }),
    ]);

    const snap = aggregateResearchOsAchievements();
    expect(snap.earnedCoreCount).toBe(2);
    expect(snap.totalCoreCount).toBe(5);
    expect(snap.earnedTotalCount).toBe(2);
    expect(snap.highestScorePct).toBe(92);
    expect(snap.averageScorePct).toBe(88);
    expect(snap.hasGrandMaster).toBe(false);
    expect(snap.labSnippets).toHaveLength(1);
    expect(snap.studioBlueprints).toHaveLength(1);
    expect(snap.pinnedCompareMemosCount).toBe(1);
    expect(snap.pinnedPapersMemosCount).toBe(1);

    const llmSlot = snap.certBadges.find((b) => b.track.id === 'llm-arch-inference')!;
    expect(llmSlot.earned).toBe(true);
    expect(llmSlot.cert?.certId).toBe(llmCert.certId);
    expect(llmSlot.examUrl).toBe('/deck?mode=exam&track=llm-arch-inference');

    // Direct launch URLs carry valid encoded ?share= payloads
    const labUrl = buildLabSnippetLaunchUrl(labSaved!);
    const studioUrl = buildStudioBlueprintLaunchUrl(studioSaved!);
    expect(labUrl).toContain('/lab?share=');
    expect(studioUrl).toContain('/studio?share=');
    const decodedLab = decodeSharePayload(new URLSearchParams(labUrl.split('?')[1]).get('share'));
    const decodedStudio = decodeSharePayload(
      new URLSearchParams(studioUrl.split('?')[1]).get('share'),
    );
    expect(decodedLab?.kind).toBe('lab');
    expect(decodedStudio?.kind).toBe('studio');
  });

  it('exports full Research OS passport with checksum and performs non-destructive Max-Score & Merge-by-ID recovery idempotently', () => {
    const baseTime = Date.UTC(2026, 11, 18, 10, 0, 0);

    // Device A: seed rich Research OS assets
    const certLlmLow = makeCert('llm-arch-inference', 83, 10, '2026-12-17', baseTime);
    const certAgentHigh = makeCert('agent-engineering', 100, 12, '2026-12-18', baseTime + DAY_MS);
    const certMaster = makeCert('grand-master', 92, 11, '2026-12-18', baseTime + DAY_MS);
    saveCurriculumCert(certLlmLow);
    saveCurriculumCert(certAgentHigh);
    saveCurriculumCert(certMaster);

    saveLabSnippet(
      {
        id: 'lab_shared',
        title: '共享实验 · 设备 A 旧版',
        lang: 'python',
        code: 'print("device A old")',
      },
      window.localStorage,
      1000,
    );
    saveLabSnippet(
      {
        id: 'lab_only_a',
        title: '设备 A 独有实验',
        lang: 'javascript',
        code: 'console.log("A")',
      },
      window.localStorage,
      2000,
    );
    saveStudioBlueprint(
      {
        id: 'studio_only_a',
        title: '设备 A 独有公式',
        mode: 'formula',
        formulaCode: 'L_{GRPO} = \\mathbb{E}[A_i]',
      },
      window.localStorage,
      2000,
    );

    setLessonCompleted('llm-arch-inference', 1, true);
    setLessonCompleted('agent-engineering', 2, true);
    addDocNote('article', 42, { kind: 'note', content: '设备 A 随文笔记' });
    addWorkspaceMemo({ content: '设备 A 闪念 #MLA' });
    pinCompareToWorkspaceMemo({ mode: 'preset', preset: getComparePreset('optimizers') });
    const { created: cardA } = addCustomCard(
      { question: '设备 A 自定义闪卡', answer: 'MLA 矩阵吸收' },
      baseTime,
    );
    reviewCard(cardA.id, 3, baseTime);
    savePromptFork({
      sourcePromptId: 1,
      sourceTitle: '评审助手',
      sourceCategory: 'Research',
      sourceContent: '{{x}}',
      title: '评审助手 A',
      content: '请评审 {{x}}',
    });
    savePaperBasket([
      toPaperBasketItem({ id: 701, title: 'Paper A', arxiv_id: '2501.00001' }),
    ]);

    const exportedJson = exportFullResearchOsPassport();
    const bundle = JSON.parse(exportedJson);
    expect(bundle.schema).toBe(RESEARCH_OS_PASSPORT_SCHEMA);
    expect(bundle.version).toBe(RESEARCH_OS_PASSPORT_VERSION);
    expect(bundle.checksum.algorithm).toBe('fnv1a-64');
    expect(bundle.checksum.digest).toBe(computePassportPayloadDigest(bundle.payload));
    expect(bundle.summary.certificates).toBe(3);
    expect(bundle.summary.grand_master).toBe(true);
    expect(bundle.summary.lab_snippets).toBe(2);
    expect(bundle.summary.studio_blueprints).toBe(1);

    // Device B: starts with higher score on llm-arch-inference (92% vs incoming 83%),
    // lower score on agent-engineering (83% vs incoming 100%), newer lab_shared, and its own notes/memos
    window.localStorage.clear();
    const certLlmHigherLocal = makeCert('llm-arch-inference', 92, 11, '2026-12-19', baseTime + 2 * DAY_MS);
    const certAgentLowerLocal = makeCert('agent-engineering', 83, 10, '2026-12-16', baseTime - DAY_MS);
    saveCurriculumCert(certLlmHigherLocal);
    saveCurriculumCert(certAgentLowerLocal);

    saveLabSnippet(
      {
        id: 'lab_shared',
        title: '共享实验 · 设备 B 新版',
        lang: 'python',
        code: 'print("device B newer")',
      },
      window.localStorage,
      99999,
    );
    saveLabSnippet(
      {
        id: 'lab_only_b',
        title: '设备 B 独有实验',
        lang: 'python',
        code: 'print("B")',
      },
      window.localStorage,
      50000,
    );
    setLessonCompleted('rl-post-training', 3, true);
    addDocNote('article', 42, { kind: 'note', content: '设备 B 同文档新笔记' });
    addWorkspaceMemo({ content: '设备 B 本地闪念 #GRPO' });
    // Same compare preset already pinned on device B — should NOT duplicate on merge
    pinCompareToWorkspaceMemo({ mode: 'preset', preset: getComparePreset('optimizers') });

    // Merge Device A passport into Device B
    const mergeRes = importFullResearchOsPassport(exportedJson, { requireValidChecksum: true });
    expect(mergeRes.ok).toBe(true);
    expect(mergeRes.checksumVerified).toBe(true);
    expect(mergeRes.stats?.certificates).toBe(3);
    expect(mergeRes.stats?.certificatesAdded).toBe(1); // grand-master added
    expect(mergeRes.stats?.certificatesUpgraded).toBe(1); // agent-engineering upgraded 83% -> 100%

    // Verify Max-Score rule: llm-arch-inference stayed at 92%, agent-engineering upgraded to 100%
    const finalCerts = readCurriculumCerts();
    expect(finalCerts['llm-arch-inference']?.scorePct).toBe(92);
    expect(finalCerts['llm-arch-inference']?.certId).toBe(certLlmHigherLocal.certId);
    expect(finalCerts['agent-engineering']?.scorePct).toBe(100);
    expect(finalCerts['agent-engineering']?.certId).toBe(certAgentHigh.certId);
    expect(finalCerts['grand-master']?.scorePct).toBe(92);

    // Verify Merge-by-ID for lab snippets & studio blueprints
    const finalLabs = loadLabSnippets();
    expect(finalLabs).toHaveLength(3);
    expect(finalLabs.find((s) => s.id === 'lab_shared')?.title).toBe('共享实验 · 设备 B 新版');
    expect(finalLabs.find((s) => s.id === 'lab_only_a')).toBeDefined();
    expect(finalLabs.find((s) => s.id === 'lab_only_b')).toBeDefined();
    expect(loadStudioBlueprints()).toHaveLength(1);

    // Verify lessons, notes, memos (deduped [ref:compare:...]), SRS & paper basket
    expect(readCompletedLessonKeys()).toEqual([
      'agent-engineering:2',
      'llm-arch-inference:1',
      'rl-post-training:3',
    ]);
    const finalMemos = readWorkspaceMemos();
    const optimizerCompareMemos = finalMemos.filter((m) =>
      m.content.includes('[ref:compare:preset:optimizers]'),
    );
    expect(optimizerCompareMemos).toHaveLength(1);
    expect(finalMemos).toHaveLength(3); // Device B memo + Device A memo + 1 deduped compare memo
    expect(readCustomCards()).toHaveLength(1);
    expect(Object.keys(readSrsProgress())).toHaveLength(1);
    expect(readSrsStats().totalReviews).toBeGreaterThanOrEqual(1);
    expect(loadPaperBasket()).toHaveLength(1);

    // Idempotency check: importing the exact same passport a second time produces zero duplicates
    const secondMerge = importFullResearchOsPassport(exportedJson);
    expect(secondMerge.ok).toBe(true);
    expect(secondMerge.stats?.certificatesAdded).toBe(0);
    expect(secondMerge.stats?.certificatesUpgraded).toBe(0);
    expect(secondMerge.stats?.labSnippetsAdded).toBe(0);
    expect(secondMerge.stats?.readerNotesAdded).toBe(0);
    expect(secondMerge.stats?.memosAdded).toBe(0);
    expect(loadLabSnippets()).toHaveLength(3);
    expect(readWorkspaceMemos()).toHaveLength(3);
  });

  it('defends against prototype pollution, oversized payloads, tampered checksums, and supports legacy v1/vault formats', () => {
    // 1. Prototype pollution attack payload via raw JSON text
    const maliciousJson = JSON.stringify({
      schema: RESEARCH_OS_PASSPORT_SCHEMA,
      version: 2,
      exported_at: '2026-12-19T00:00:00Z',
      payload: JSON.parse(
        '{"__proto__":{"polluted":true},"constructor":{"prototype":{"hacked":true}},"curriculum_certs":{"__proto__":{"scorePct":100},"llm-arch-inference":{"scorePct":95,"correctCount":11,"totalCount":12,"__proto__":{"evil":1},"unknownField":"drop-me"}},"reader_notes":{"__proto__":[{"id":"bad","kind":"note","content":"x"}],"article:10":[{"id":"n1","kind":"note","content":"合法笔记","extraEvil":"strip"}]},"srs_progress":{"__proto__":{"nextReviewAt":999},"card:1":{"nextReviewAt":1766100000000,"lastReviewedAt":1766000000000}},"aihot_starred":{"__proto__":{"title":"evil"},"k1":{"title":"Safe News","url":"javascript:alert(1)"}}}',
      ),
    });

    const attackRes = importFullResearchOsPassport(maliciousJson);
    expect(attackRes.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).hacked).toBeUndefined();
    expect(({} as Record<string, unknown>).evil).toBeUndefined();

    // Valid sanitized items survived; javascript: URL & unknown properties stripped
    const certs = readCurriculumCerts();
    expect(certs['llm-arch-inference']?.scorePct).toBe(95);
    expect((certs['llm-arch-inference'] as unknown as Record<string, unknown>).unknownField).toBeUndefined();
    const starredRaw = JSON.parse(window.localStorage.getItem(AIHOT_STARRED_STORAGE_KEY) || '{}');
    expect(starredRaw.k1?.title).toBe('Safe News');
    expect(starredRaw.k1?.url).toBeUndefined();

    // 2. Tampered checksum rejected when requireValidChecksum is true
    const cleanBundle = buildFullResearchOsPassportBundle();
    const tampered = {
      ...cleanBundle,
      checksum: { algorithm: 'fnv1a-64', digest: '0000000000000000' },
    };
    const tamperedRes = importFullResearchOsPassport(JSON.stringify(tampered), {
      requireValidChecksum: true,
    });
    expect(tamperedRes.ok).toBe(false);
    expect(tamperedRes.error).toContain('校验摘要');

    // 3. Oversized / empty / invalid JSON / unknown schema rejected cleanly
    expect(importFullResearchOsPassport('').ok).toBe(false);
    expect(importFullResearchOsPassport('{broken').ok).toBe(false);
    expect(importFullResearchOsPassport('[]').ok).toBe(false);
    expect(importFullResearchOsPassport(JSON.stringify({ schema: 'unknown.v9' })).ok).toBe(false);
    expect(importFullResearchOsPassport('x'.repeat(MAX_PASSPORT_JSON_CHARS + 10)).ok).toBe(false);

    // 4. Backward compatibility with legacy Geek Passport v1 & Lab/Studio Vault JSON
    window.localStorage.clear();
    setLessonCompleted('embodied-zero-to-vla', 4, true);
    const legacyV1Json = exportGeekPassportJson();
    expect(JSON.parse(legacyV1Json).schema).toBe(PASSPORT_SCHEMA);

    saveLabSnippet({ id: 'vault_lab_1', title: 'Vault Lab', lang: 'python', code: 'x = 1' });
    const vaultJson = serializeVaultBundle();

    window.localStorage.clear();
    const v1Import = importFullResearchOsPassport(legacyV1Json);
    expect(v1Import.ok).toBe(true);
    expect(v1Import.sourceSchema).toBe(PASSPORT_SCHEMA);
    expect(readCompletedLessonKeys()).toContain('embodied-zero-to-vla:4');

    const vaultImport = importFullResearchOsPassport(vaultJson);
    expect(vaultImport.ok).toBe(true);
    expect(vaultImport.sourceSchema).toBe('devlog-lab-studio-vault');
    expect(loadLabSnippets()).toHaveLength(1);
  });
});

describe('Wave 15 ResearchWorkspace Cert Wall, Assets Cabin & Passport I/O DOM Integration', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
  });

  it('renders 6 cert badges, lab/studio asset cards, exports devlog-research-os-passport.json, and live-merges uploaded passport', async () => {
    // Seed initial cert + lab snippet + studio blueprint
    const initialCert = makeCert('rl-post-training', 92, 11);
    saveCurriculumCert(initialCert);
    saveLabSnippet({
      id: 'dom_lab_1',
      title: 'FlashAttention 带宽测算脚本',
      lang: 'python',
      code: 'print("ok")',
      tags: ['Roofline'],
    });
    saveStudioBlueprint({
      id: 'dom_studio_1',
      title: 'MLA 矩阵吸收推导蓝图',
      mode: 'formula',
      formulaCode: 'q_t W_Q W_{UK}^T (c_j^{KV})^T',
      tags: ['MLA'],
    });

    // Build an external passport containing a new cert (embodied-zero-to-vla 100%) + another lab snippet
    const externalBundle = buildFullResearchOsPassportBundle();
    const newEmbodiedCert = makeCert('embodied-zero-to-vla', 100, 12);
    externalBundle.payload.curriculum_certs['embodied-zero-to-vla'] = newEmbodiedCert;
    externalBundle.payload.lab_snippets.push({
      id: 'dom_lab_imported',
      title: '导入的 VLA 坐标变换脚本',
      lang: 'python',
      code: 'print("vla")',
      tags: ['VLA'],
      note: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    externalBundle.checksum.digest = computePassportPayloadDigest(externalBundle.payload);
    const externalPassportJson = JSON.stringify(externalBundle);

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/hotspots/paths') return { data: { tracks: [] } } as never;
      if (url === '/roadmaps/tracks') return { data: { tracks: [] } } as never;
      if (url === '/deck/cards') return { data: { cards: [] } } as never;
      return { data: {} } as never;
    });

    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const createUrlMock = vi.fn(() => 'blob:passport-export');
    const revokeUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createUrlMock });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeUrlMock });
    let lastDownloadFilename = '';
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        lastDownloadFilename = this.download;
      });

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/workspace'] },
            React.createElement(
              AuthProvider,
              null,
              React.createElement(ToastProvider, null, React.createElement(ResearchWorkspace)),
            ),
          ),
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      // 1. Verify Cert Wall section & 6 badges
      const certSection = container.querySelector('[data-workspace-section="cert-hub"]');
      expect(certSection).not.toBeNull();
      const certCards = certSection!.querySelectorAll('[data-cert-track]');
      expect(certCards).toHaveLength(6);

      const rlCard = certSection!.querySelector('[data-cert-track="rl-post-training"]');
      expect(rlCard?.getAttribute('data-cert-earned')).toBe('true');
      expect(rlCard?.textContent).toContain('92%');
      expect(rlCard?.textContent).toContain(initialCert.certId);
      expect(rlCard?.querySelector('a')?.getAttribute('href')).toBe(
        '/deck?mode=exam&track=rl-post-training',
      );

      const vlaCardBefore = certSection!.querySelector('[data-cert-track="embodied-zero-to-vla"]');
      expect(vlaCardBefore?.getAttribute('data-cert-earned')).toBe('false');
      expect(vlaCardBefore?.querySelector('a')?.getAttribute('href')).toBe(
        '/deck?mode=exam&track=embodied-zero-to-vla',
      );

      // 2. Verify /lab & /studio asset cards
      const labCabin = container.querySelector('[data-assets-cabin="lab"]');
      const studioCabin = container.querySelector('[data-assets-cabin="studio"]');
      expect(labCabin?.textContent).toContain('FlashAttention 带宽测算脚本');
      expect(studioCabin?.textContent).toContain('MLA 矩阵吸收推导蓝图');
      expect(labCabin?.querySelector('a[href^="/lab?share="]')).not.toBeNull();
      expect(studioCabin?.querySelector('a[href^="/studio?share="]')).not.toBeNull();

      // 3. Click Export Passport button -> downloads devlog-research-os-passport.json
      const exportBtn = container.querySelector<HTMLButtonElement>('[data-passport-action="export"]');
      expect(exportBtn).not.toBeNull();
      await act(async () => {
        exportBtn!.click();
      });
      expect(createUrlMock).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(lastDownloadFilename).toBe(RESEARCH_OS_PASSPORT_FILENAME);

      // 4. Upload external passport via hidden file input -> merges & refreshes Cert Wall + Lab Cabin live
      const importInput = container.querySelector<HTMLInputElement>('[data-passport-input="import"]');
      expect(importInput).not.toBeNull();
      const fakeFile = {
        name: RESEARCH_OS_PASSPORT_FILENAME,
        text: async () => externalPassportJson,
      } as unknown as File;
      Object.defineProperty(importInput!, 'files', {
        configurable: true,
        value: [fakeFile],
      });

      await act(async () => {
        importInput!.dispatchEvent(new Event('change', { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });

      const statusBanner = container.querySelector('[data-passport-status="ok"]');
      expect(statusBanner).not.toBeNull();
      expect(statusBanner?.textContent).toContain('认证证书 2 张');

      const vlaCardAfter = certSection!.querySelector('[data-cert-track="embodied-zero-to-vla"]');
      expect(vlaCardAfter?.getAttribute('data-cert-earned')).toBe('true');
      expect(vlaCardAfter?.textContent).toContain('100%');
      expect(vlaCardAfter?.textContent).toContain(newEmbodiedCert.certId);
      expect(container.querySelector('[data-assets-cabin="lab"]')?.textContent).toContain(
        '导入的 VLA 坐标变换脚本',
      );

      // 5. Strict static discipline checks (no alert / confirm)
      const workspaceSource = readFileSync(
        resolve(__dirname, '../pages/ResearchWorkspace.tsx'),
        'utf-8',
      );
      expect(workspaceSource).not.toMatch(/\balert\s*\(/);
      expect(workspaceSource).not.toMatch(/\bwindow\.confirm\s*\(/);
      expect(workspaceSource).not.toMatch(/\bwindow\.prompt\s*\(/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: origCreateUrl });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: origRevokeUrl });
      anchorClickSpy.mockRestore();
    }
  });
});
