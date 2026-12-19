import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import katex from 'katex';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GLOSSARY_CLUSTERS,
  GLOSSARY_TERMS,
  buildGlossaryCheatsheetMarkdown,
  buildGlossarySharePosterPayload,
  detectGlossaryTermsInText,
  findGlossaryTermForText,
  getGlossaryCheatsheetFilename,
  getGlossaryLineage,
  getGlossaryTermById,
  searchGlossaryTerms,
} from '../utils/glossaryCatalog';
import { isLabPresetId } from '../utils/labPresets';
import { ToastProvider } from '../components/Toast';
import TechGlossary from '../pages/TechGlossary';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Wave 13 glossaryCatalog 2.0 (exactly 80 curated 2026 terms + strict KaTeX)', () => {
  it('contains exactly 80 unique terms covering all 6 clusters and all 14 Wave 13 frontier terms', () => {
    expect(GLOSSARY_TERMS).toHaveLength(80);
    expect(GLOSSARY_CLUSTERS).toHaveLength(6);

    const ids = new Set<string>();
    for (const item of GLOSSARY_TERMS) {
      expect(ids.has(item.id), `duplicate term id: ${item.id}`).toBe(false);
      ids.add(item.id);
      expect(item.term.trim().length).toBeGreaterThan(0);
      expect(item.zhName.trim().length).toBeGreaterThan(0);
      expect(item.intuition.trim().length).toBeGreaterThan(10);
      expect(item.formula.trim().length).toBeGreaterThan(4);
      expect(item.formulaLatex && item.formulaLatex.trim().length > 4, `${item.id} missing formulaLatex`).toBe(true);
      expect(item.complexity.trim().length).toBeGreaterThan(3);
      expect(item.tradeoffs.trim().length).toBeGreaterThan(10);
      expect(item.pitfall.trim().length).toBeGreaterThan(10);
      expect(item.poroQuestion.trim().length).toBeGreaterThan(10);
      expect(item.letter).toMatch(/^[A-Z]$/);

      if (item.labLink) {
        const url = new URL(item.labLink.to, 'https://blog.qianxi7988.me');
        expect(url.pathname).toBe('/lab');
        expect(isLabPresetId(url.searchParams.get('preset'))).toBe(true);
      }

      for (const rid of item.relatedIds) {
        expect(getGlossaryTermById(rid), `${item.id} -> missing relatedId ${rid}`).toBeDefined();
      }
    }

    // All 14 named Wave 13 frontier terms resolve uniquely and unambiguously
    const expectedLookup: Array<[string, string]> = [
      ['PagedAttention', 'paged-attention'],
      ['Continuous Batching', 'continuous-batching'],
      ['Prefix Caching (RadixAttention)', 'radix-attention'],
      ['RadixAttention', 'radix-attention'],
      ['EAGLE / Medusa 投机头', 'eagle-medusa'],
      ['EAGLE', 'eagle-medusa'],
      ['Medusa', 'eagle-medusa'],
      ['Ring Attention', 'ring-attention'],
      ['Context Parallelism (CP)', 'context-parallelism'],
      ['SimPO', 'simpo'],
      ['IPO', 'ipo'],
      ['RLOO', 'rloo'],
      ['DoRA', 'dora'],
      ['GaLore', 'galore'],
      ['FP8 (E4M3 / E5M2)', 'fp8'],
      ['FP8', 'fp8'],
      ['NF4 (NormalFloat4)', 'nf4'],
      ['NF4', 'nf4'],
      ['BitNet b1.58', 'bitnet-b158'],
    ];

    for (const [query, expectedId] of expectedLookup) {
      expect(findGlossaryTermForText(query)?.id, `query "${query}" should resolve to ${expectedId}`).toBe(
        expectedId,
      );
    }
  });

  it('compiles every single formulaLatex across all 80 terms with strict KaTeX (throwOnError: true)', () => {
    for (const item of GLOSSARY_TERMS) {
      expect(item.formulaLatex).toBeTruthy();
      const html = katex.renderToString(item.formulaLatex!, {
        throwOnError: true,
        displayMode: false,
        strict: 'ignore',
      });
      expect(html, `KaTeX render failed for ${item.id}`).toContain('katex');
    }
  });

  it('prevents false-positive substring matches on new short aliases while detecting new 2026 terms in prose', () => {
    // False-positive guards for CP / TP / SP / IPO / DoRA / LoRA
    expect(findGlossaryTermForText('export')).toBeUndefined();
    expect(findGlossaryTermForText('input')).toBeUndefined();
    expect(findGlossaryTermForText('adored')).toBeUndefined();
    expect(findGlossaryTermForText('floral')).toBeUndefined();
    expect(findGlossaryTermForText('ipo')).toBeUndefined();
    expect(findGlossaryTermForText('cp')).toBeUndefined();

    // Case-compliant exact hits succeed
    expect(findGlossaryTermForText('IPO')?.id).toBe('ipo');
    expect(findGlossaryTermForText('CP')?.id).toBe('context-parallelism');
    expect(findGlossaryTermForText('DoRA')?.id).toBe('dora');
    expect(findGlossaryTermForText('SimPO')?.id).toBe('simpo');

    // Prose detection picks up new Wave 13 frontier terms
    const detected = detectGlossaryTermsInText({
      title: 'SGLang RadixAttention 与 Continuous Batching 联合调度实践',
      summary: '结合 Ring Attention、Context Parallelism 与 EAGLE 投机头突破超长上下文瓶颈。',
      tags: ['SimPO', 'BitNet b1.58', 'NF4'],
      body: '微调侧可对比 LoRA、DoRA 与 GaLore 的显存曲线，对齐侧对比 DPO、IPO 与 DAPO。',
    }, 20);
    const ids = detected.map((t) => t.id);
    expect(ids).toContain('radix-attention');
    expect(ids).toContain('continuous-batching');
    expect(ids).toContain('ring-attention');
    expect(ids).toContain('eagle-medusa');
    expect(ids).toContain('simpo');
    expect(ids).toContain('bitnet-b158');
    expect(ids).toContain('dora');
    expect(ids).toContain('galore');
  });
});

describe('Wave 13 Concept Lineage Chain (前置基石 ➔ 当前概念 ➔ 进阶变体)', () => {
  it('provides clean, non-overlapping, bidirectional evolutionary lineage for every one of the 80 terms', () => {
    for (const item of GLOSSARY_TERMS) {
      const lineage = getGlossaryLineage(item);
      const preIds = new Set(lineage.prerequisites.map((t) => t.id));
      const nextIds = new Set(lineage.evolvesTo.map((t) => t.id));
      const sibIds = new Set(lineage.siblings.map((t) => t.id));

      // No self-loops and no overlaps across buckets
      expect(preIds.has(item.id)).toBe(false);
      expect(nextIds.has(item.id)).toBe(false);
      expect(sibIds.has(item.id)).toBe(false);
      for (const id of preIds) {
        expect(nextIds.has(id), `${item.id}: ${id} in both pre & next`).toBe(false);
        expect(sibIds.has(id), `${item.id}: ${id} in both pre & sib`).toBe(false);
      }
      for (const id of nextIds) {
        expect(sibIds.has(id), `${item.id}: ${id} in both next & sib`).toBe(false);
      }

      // Every term must sit on a connected evolutionary chain
      expect(
        lineage.prerequisites.length + lineage.evolvesTo.length,
        `${item.id} has empty lineage`,
      ).toBeGreaterThan(0);
    }

    // Verify canonical evolutionary paths
    const doraLineage = getGlossaryLineage('dora');
    expect(doraLineage.prerequisites.map((t) => t.id)).toContain('lora');

    const simpoLineage = getGlossaryLineage('simpo');
    expect(simpoLineage.prerequisites.map((t) => t.id)).toContain('dpo');
    expect(simpoLineage.prerequisites.map((t) => t.id)).toContain('ipo');

    const cpLineage = getGlossaryLineage('context-parallelism');
    expect(cpLineage.prerequisites.map((t) => t.id)).toContain('ring-attention');
    expect(cpLineage.prerequisites.map((t) => t.id)).toContain('tensor-parallelism');

    const cbLineage = getGlossaryLineage('continuous-batching');
    expect(cbLineage.prerequisites.map((t) => t.id)).toContain('paged-attention');
    expect(cbLineage.evolvesTo.map((t) => t.id)).toContain('chunked-prefill');

    const bitnetLineage = getGlossaryLineage('bitnet-b158');
    expect(bitnetLineage.prerequisites.map((t) => t.id)).toContain('fp8');
    expect(bitnetLineage.prerequisites.map((t) => t.id)).toContain('nf4');

    const eagleLineage = getGlossaryLineage('eagle-medusa');
    expect(eagleLineage.prerequisites.map((t) => t.id)).toContain('speculative-decoding');
  });
});

describe('Wave 13 Cheatsheet Markdown Export & Share Poster Payload', () => {
  it('generates Obsidian/print-ready Markdown cheatsheet for full 80 terms and single clusters', () => {
    const fullMd = buildGlossaryCheatsheetMarkdown({ cluster: 'all', generatedAt: '2026-12-19' });
    expect(fullMd).toContain('count: 80');
    expect(fullMd).toContain('2026 核心概念与公式速查手册（全站 6 大领域集群）');
    expect(fullMd).toContain('> [!warning] 踩坑红线');
    expect(fullMd).toContain('$$');
    expect(fullMd).toContain('### BitNet b1.58');
    expect(fullMd).toContain('### Prefix Caching (RadixAttention)');
    expect(fullMd).toContain('➔');
    expect(getGlossaryCheatsheetFilename('all')).toBe('devlog-2026-glossary-cheatsheet-all-80-terms.md');

    const rlTerms = searchGlossaryTerms({ cluster: 'rl-post-training' });
    const rlMd = buildGlossaryCheatsheetMarkdown({ cluster: 'rl-post-training', generatedAt: '2026-12-19' });
    expect(rlMd).toContain(`count: ${rlTerms.length}`);
    expect(rlMd).toContain('### SimPO');
    expect(rlMd).toContain('### IPO');
    expect(rlMd).toContain('### RLOO');
    expect(rlMd).not.toContain('### BitNet b1.58');
    expect(getGlossaryCheatsheetFilename('rl-post-training')).toBe(
      'devlog-2026-glossary-cheatsheet-rl-post-training.md',
    );
  });

  it('builds structured SharePosterPayload with lineage metrics and deep permalink', () => {
    const term = getGlossaryTermById('continuous-batching')!;
    const payload = buildGlossarySharePosterPayload(term, 'https://blog.qianxi7988.me');
    expect(payload.title).toContain('Continuous Batching');
    expect(payload.url).toBe('https://blog.qianxi7988.me/glossary?term=continuous-batching');
    expect(payload.metrics.some((m) => m.label === '前置基石' && m.value.includes('PagedAttention'))).toBe(
      true,
    );
    expect(payload.metrics.some((m) => m.label === '词典规模' && m.value === '80 词条')).toBe(true);
    expect(['midnight', 'academic', 'amber']).toContain(payload.theme);
  });
});

describe('Wave 13 TechGlossary UI integration (80 terms + lineage navigation + .md export + poster)', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
  });

  it('renders 80 cards with clickable lineage chains, exports cluster .md cheatsheet, and dispatches share poster event', async () => {
    const root = createRoot(host);
    const posterEvents: CustomEvent[] = [];
    const onPoster = (ev: Event) => {
      posterEvents.push(ev as CustomEvent);
    };
    window.addEventListener('devlog:open-share-poster', onPoster);

    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const createObjectUrlSpy = vi.fn().mockReturnValue('blob:mock-cheatsheet');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/glossary'] },
            React.createElement(ToastProvider, null, React.createElement(TechGlossary)),
          ),
        );
      });

      // 1. Shows 80 terms total
      expect(host.textContent).toContain('80 词条');
      const cards = host.querySelectorAll('article[data-term-id]');
      expect(cards.length).toBe(80);

      // 2. Lineage chain exists on Continuous Batching card and clicking prerequisite jumps focus to PagedAttention
      const cbCard = host.querySelector('article[data-term-id="continuous-batching"]') as HTMLElement;
      expect(cbCard).toBeTruthy();
      const lineageBox = cbCard.querySelector('[data-testid="glossary-lineage-chain"]') as HTMLElement;
      expect(lineageBox).toBeTruthy();
      const preBtn = lineageBox.querySelector(
        'button[data-lineage-role="prerequisite"][data-lineage-target="paged-attention"]',
      ) as HTMLButtonElement;
      expect(preBtn).toBeTruthy();

      await act(async () => {
        preBtn.click();
      });
      const pagedCard = host.querySelector('article[data-term-id="paged-attention"]') as HTMLElement;
      expect(pagedCard.className).toContain('border-primary-500');

      // 3. Clicking per-card share poster button dispatches devlog:open-share-poster with term payload
      const posterBtn = pagedCard.querySelector('[data-testid="glossary-poster-btn"]') as HTMLButtonElement;
      expect(posterBtn).toBeTruthy();
      expect(posterBtn.textContent).toContain('词条分享海报');

      await act(async () => {
        posterBtn.click();
      });
      expect(posterEvents.length).toBe(1);
      expect(posterEvents[0].detail.title).toContain('PagedAttention');
      expect(posterEvents[0].detail.url).toContain('/glossary?term=paged-attention');

      // 4. Filter to RL cluster and click Markdown cheatsheet export button
      const rlTab = Array.from(host.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('RL 与后训练'),
      ) as HTMLButtonElement;
      await act(async () => {
        rlTab.click();
      });
      const exportBtn = host.querySelector('[data-testid="glossary-export-md-btn"]') as HTMLButtonElement;
      expect(exportBtn).toBeTruthy();
      expect(exportBtn.textContent).toContain('导出当前集群《2026 核心概念与公式速查手册 (.md)》');

      await act(async () => {
        exportBtn.click();
      });
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      const blobArg = createObjectUrlSpy.mock.calls[0][0] as Blob;
      expect(blobArg.type).toContain('text/markdown');
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toBeDefined();
    } finally {
      window.removeEventListener('devlog:open-share-poster', onPoster);
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectUrl,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevokeObjectUrl,
      });
      await act(async () => {
        root.unmount();
      });
    }
  });
});
