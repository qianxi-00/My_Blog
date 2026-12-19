import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
import {
  GLOSSARY_CLUSTERS,
  GLOSSARY_TERMS,
  detectGlossaryTermsInText,
  findGlossaryTermForText,
  getGlossaryLetters,
  getGlossaryTermById,
  searchGlossaryTerms,
} from '../utils/glossaryCatalog';
import { isLabPresetId } from '../utils/labPresets';
import ConceptGlossaryPopover, {
  CONCEPT_LENS_STORAGE_KEY,
  readConceptLensEnabled,
  writeConceptLensEnabled,
} from '../components/ConceptGlossaryPopover';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 6 glossaryCatalog (60+ curated 2026 AI & systems terms)', () => {
  it('contains >= 60 unique terms covering all 6 clusters and all required core concepts', () => {
    expect(GLOSSARY_TERMS.length).toBeGreaterThanOrEqual(60);
    expect(GLOSSARY_CLUSTERS).toHaveLength(6);

    const ids = new Set<string>();
    for (const item of GLOSSARY_TERMS) {
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
      expect(item.term.trim().length).toBeGreaterThan(0);
      expect(item.zhName.trim().length).toBeGreaterThan(0);
      expect(item.intuition.trim().length).toBeGreaterThan(10);
      expect(item.formula.trim().length).toBeGreaterThan(4);
      expect(item.complexity.trim().length).toBeGreaterThan(3);
      expect(item.tradeoffs.trim().length).toBeGreaterThan(10);
      expect(item.pitfall.trim().length).toBeGreaterThan(10);
      expect(item.poroQuestion.trim().length).toBeGreaterThan(10);
      expect(item.letter).toMatch(/^[A-Z]$/);

      if (item.labLink) {
        const url = new URL(item.labLink.to, 'https://blog.qianxi7988.me');
        expect(url.pathname).toBe('/lab');
        const preset = url.searchParams.get('preset');
        expect(isLabPresetId(preset)).toBe(true);
      }
    }

    // All relatedIds must resolve to real entries
    for (const item of GLOSSARY_TERMS) {
      for (const rid of item.relatedIds) {
        expect(getGlossaryTermById(rid), `${item.id} -> missing relatedId ${rid}`).toBeDefined();
      }
    }

    // Every cluster has >= 8 entries
    for (const cluster of GLOSSARY_CLUSTERS) {
      const count = GLOSSARY_TERMS.filter((t) => t.cluster === cluster.id).length;
      expect(count, `cluster ${cluster.id} should be richly populated`).toBeGreaterThanOrEqual(8);
    }

    // Required canonical terms explicitly listed in Wave 6 brief
    const requiredQueries = [
      'Muon',
      'Newton-Schulz',
      'AdamW',
      'ZeRO',
      'FP8',
      'Bellman',
      'TD',
      'Policy Gradient',
      'PPO',
      'DPO',
      'GRPO',
      'RLOO',
      'Entropy Collapse',
      'FlashAttention',
      'Online-Softmax',
      'GQA',
      'DeepSeek MLA',
      'KV-Cache',
      'Chunked Prefill',
      'PD 分离',
      'Roofline',
      'Speculative Decoding',
      'BM25',
      'Agentic-SAG2',
      'FTS5',
      'MCP',
      'ReAct',
      'Tool Guard',
      'VLA',
      'ACT',
      'Diffusion Policy',
      'Sim-to-Real',
      'SQLite WAL',
      'View Transitions',
      'Service Worker',
    ];

    for (const q of requiredQueries) {
      expect(findGlossaryTermForText(q), `missing required glossary term: ${q}`).toBeDefined();
    }
  });

  it('filters by cluster, initial letter, and instant query with exact-match priority', () => {
    const letters = getGlossaryLetters();
    expect(letters.length).toBeGreaterThanOrEqual(15);

    const muonHits = searchGlossaryTerms({ query: 'muon' });
    expect(muonHits[0]?.id).toBe('muon');

    const rlOnly = searchGlossaryTerms({ cluster: 'rl-post-training', query: 'grpo' });
    expect(rlOnly.length).toBeGreaterThanOrEqual(1);
    expect(rlOnly.every((t) => t.cluster === 'rl-post-training')).toBe(true);

    const letterF = searchGlossaryTerms({ letter: 'F' });
    expect(letterF.length).toBeGreaterThanOrEqual(3);
    expect(letterF.every((t) => t.letter === 'F')).toBe(true);
  });

  it('detects core concepts in technical prose without false-positive substring hits on English words', () => {
    const detected = detectGlossaryTermsInText({
      title: 'DeepSeek-V3 MLA 与 FP8 混合精度训练实践',
      summary: '结合 FlashAttention 与 Chunked Prefill 突破 Roofline 带宽墙。',
      tags: ['KV-Cache', 'MoE'],
      body: '在后训练阶段，GRPO 通过组内相对优势替代 Critic 网络，避免 Entropy Collapse。',
    });

    const detectedIds = detected.map((d) => d.id);
    expect(detectedIds).toContain('deepseek-mla');
    expect(detectedIds).toContain('fp8');
    expect(detectedIds).toContain('flash-attention');
    expect(detectedIds).toContain('grpo');
    expect(detectedIds).toContain('kv-cache');

    // Boundary & case-sensitivity false-positive guards
    expect(findGlossaryTermForText('standard')).toBeUndefined();
    expect(findGlossaryTermForText('action')).toBeUndefined();
    expect(findGlossaryTermForText('reacting')).toBeUndefined();
    expect(findGlossaryTermForText('update')).toBeUndefined();
    expect(findGlossaryTermForText('act')).toBeUndefined();
    expect(findGlossaryTermForText('ACT')?.id).toBe('act');
    expect(findGlossaryTermForText('TD')?.id).toBe('td-learning');
    expect(findGlossaryTermForText('SQLite WAL')?.id).toBe('sqlite-wal');
  });
});

describe('Wave 6 ConceptGlossaryPopover non-invasive inline lens', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    localStorage.clear();
    host.remove();
  });

  it('persists lens toggle preference cleanly', () => {
    expect(readConceptLensEnabled()).toBe(true);
    writeConceptLensEnabled(false);
    expect(localStorage.getItem(CONCEPT_LENS_STORAGE_KEY)).toBe('0');
    expect(readConceptLensEnabled()).toBe(false);
    writeConceptLensEnabled(true);
    expect(readConceptLensEnabled()).toBe(true);
  });

  it('opens glass micro-card on capsule or inline prose term click, ignores <pre> code blocks, and respects toggle', async () => {
    const Harness: React.FC = () => {
      const proseRef = React.useRef<HTMLElement | null>(null);
      return React.createElement(
        MemoryRouter,
        null,
        React.createElement(ConceptGlossaryPopover, {
          proseContainerRef: proseRef,
          title: 'Muon 与 GRPO 在推理优化中的协同',
          summary: '结合 FlashAttention 降低 HBM IO',
          tags: ['GRPO', 'FlashAttention'],
          contentText: '使用 Muon 和 GRPO 提升样本效率。',
        }),
        React.createElement(
          'article',
          { ref: proseRef, 'data-testid': 'mock-prose' },
          React.createElement(
            'p',
            null,
            '核心组件包括 ',
            React.createElement('code', { 'data-testid': 'inline-grpo' }, 'GRPO'),
            ' 与 ',
            React.createElement('strong', { 'data-testid': 'inline-fa' }, 'FlashAttention'),
            '。',
          ),
          React.createElement(
            'pre',
            null,
            React.createElement('code', { 'data-testid': 'codeblock-grpo' }, 'GRPO'),
          ),
        ),
      );
    };

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const proseEl = host.querySelector('[data-testid="mock-prose"]') as HTMLElement;
    expect(proseEl.getAttribute('data-concept-lens')).toBe('on');

    // 1. Clicking inside <pre><code> must NEVER open the popover
    const codeBlockTerm = host.querySelector('[data-testid="codeblock-grpo"]') as HTMLElement;
    await act(async () => {
      codeBlockTerm.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="concept-lens-popover"]')).toBeNull();

    // 2. Clicking inline <code>GRPO</code> opens the popover without mutating prose DOM
    const inlineGrpo = host.querySelector('[data-testid="inline-grpo"]') as HTMLElement;
    await act(async () => {
      inlineGrpo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const pop = host.querySelector('[data-testid="concept-lens-popover"]') as HTMLElement;
    expect(pop).not.toBeNull();
    expect(pop.textContent).toContain('GRPO');
    expect(pop.textContent).toContain('词典详情');
    expect(pop.textContent).toContain('去实验室');

    // 3. Toggling Concept Lens OFF closes popover and disables delegated inline clicks
    const toggleBtn = host.querySelector('[data-testid="concept-lens-toggle"]') as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
    });
    expect(host.querySelector('[data-testid="concept-lens-popover"]')).toBeNull();
    expect(proseEl.getAttribute('data-concept-lens')).toBeNull();

    await act(async () => {
      inlineGrpo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="concept-lens-popover"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 6 Detail Pages Polish & React Error #310 Hooks-Order Guard', () => {
  it('ensures NO top-level React hook appears after early return statements in ArticleDetail, HotspotDetail, or TechGlossary', () => {
    const pagesToGuard = [
      'pages/ArticleDetail.tsx',
      'pages/HotspotDetail.tsx',
      'pages/TechGlossary.tsx',
      'components/ConceptGlossaryPopover.tsx',
    ];

    const HOOK_CALL_RE = /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context)\s*(?:<[^>]*>)?\s*\(/;

    for (const relPath of pagesToGuard) {
      const fullPath = path.join(FRONTEND_ROOT, relPath);
      const src = fs.readFileSync(fullPath, 'utf-8');
      const lines = src.split(/\r?\n/);

      // Locate the main exported React.FC component body (2-space indented top-level statements)
      const mainCompStart = lines.findIndex((line) =>
        /^const\s+(ArticleDetail|HotspotDetail|TechGlossary|ConceptGlossaryPopover)\s*:\s*React\.FC/.test(
          line,
        ),
      );
      expect(mainCompStart, `could not locate main component in ${relPath}`).toBeGreaterThanOrEqual(0);

      let firstEarlyReturnLine = -1;
      for (let i = mainCompStart + 1; i < lines.length; i++) {
        const line = lines[i];
        // End of top-level component declaration
        if (/^};/.test(line)) break;

        if (firstEarlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
          // Verify this `if` block actually returns JSX / null at top level (loading / !article / error guard)
          const snippet = lines.slice(i, i + 4).join('\n');
          if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
            firstEarlyReturnLine = i;
            continue;
          }
        }

        if (firstEarlyReturnLine !== -1 && HOOK_CALL_RE.test(line)) {
          throw new Error(
            `React Error #310 hazard in ${relPath}:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
          );
        }
      }
    }
  });

  it('verifies ArticleDetail and HotspotDetail wire Concept Lens, dynamic DevLog titles, Share Poster event, pb-24 spacing, and full hotspot tags', () => {
    const articleSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/ArticleDetail.tsx'), 'utf-8');
    const hotspotSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/HotspotDetail.tsx'), 'utf-8');

    // Dynamic DevLog SEO titles + cleanup
    expect(articleSrc).toContain('`${article.title} · DevLog`');
    expect(hotspotSrc).toContain('`${hotspot.title} · DevLog`');
    expect(articleSrc).toContain('document.title = prevTitle || DEFAULT_SITE_TITLE');
    expect(hotspotSrc).toContain('document.title = prevTitle || DEFAULT_SITE_TITLE');

    // Concept Glossary Popover wired in both detail pages
    expect(articleSrc).toContain('<ConceptGlossaryPopover');
    expect(hotspotSrc).toContain('<ConceptGlossaryPopover');

    // Share Poster event trigger in both detail pages
    expect(articleSrc).toContain('devlog:open-share-poster');
    expect(hotspotSrc).toContain('devlog:open-share-poster');
    expect(articleSrc).toContain('生成分享海报');
    expect(hotspotSrc).toContain('生成分享海报');

    // Generous pb-24 safe breathing padding (and xl:pb-0 removed)
    expect(articleSrc).toContain('pb-24');
    expect(hotspotSrc).toContain('pb-24');
    expect(articleSrc).not.toContain('xl:pb-0');
    expect(hotspotSrc).not.toContain('xl:pb-0');

    // HotspotDetail renders ALL merged tags (not truncated to 6)
    expect(hotspotSrc).toContain('displayTags.map((tag) =>');
    expect(hotspotSrc).not.toContain('displayTags.slice(0, 6)');
  });
});
