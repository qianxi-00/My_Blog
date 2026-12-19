import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
import { ToastProvider } from '../components/Toast';
import PreRenderedArticle from '../components/PreRenderedArticle';
import MarkdownContent from '../components/MarkdownContent';
import CodeLab from '../pages/CodeLab';
import {
  PyodideSandboxController,
  buildCodeLabUrl,
  decodeCodeFromUrl,
  encodeCodeForUrl,
  isLabRunnableLanguage,
  normalizeLabLanguage,
  readStoredLabSnippet,
} from '../utils/codeSandboxWorker';
import {
  LAB_PRESETS,
  computeLlmInferenceMetrics,
  newtonSchulz2x2,
  simulateChunkedPrefill,
  simulateFlashAttention,
  simulateGridWorldRL,
  simulateGrpoVsPpo,
  simulateMuonVsAdamW,
  simulateSag2Bm25,
} from '../utils/labPresets';

describe('codeSandboxWorker URL codec & language routing', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('normalizes runnable python/js/ts languages and rejects mermaid/bash/text', () => {
    expect(normalizeLabLanguage('python')).toBe('python');
    expect(normalizeLabLanguage('py')).toBe('python');
    expect(normalizeLabLanguage('javascript')).toBe('javascript');
    expect(normalizeLabLanguage('TypeScript')).toBe('javascript');
    expect(normalizeLabLanguage('language-tsx')).toBe('javascript');

    expect(isLabRunnableLanguage('mermaid')).toBe(false);
    expect(isLabRunnableLanguage('bash')).toBe(false);
    expect(isLabRunnableLanguage('json')).toBe(false);
    expect(isLabRunnableLanguage('')).toBe(false);
  });

  it('round-trips UTF-8 multiline code via URL-safe base64 and handles long snippets via sessionStorage', () => {
    const sample = '# 中文注释\ndef greet(name):\n    return f"你好, {name}!"\nprint(greet("DevLog"))';
    const encoded = encodeCodeForUrl(sample);
    expect(encoded.startsWith('b64u:')).toBe(true);
    expect(decodeCodeFromUrl(encoded)).toBe(sample);
    expect(decodeCodeFromUrl('print(1+1)')).toBe('print(1+1)');

    const shortUrl = buildCodeLabUrl(sample, 'py', 'article-142');
    expect(shortUrl).toContain('/lab?');
    expect(shortUrl).toContain('preset=playground');
    expect(shortUrl).toContain('lang=python');
    expect(shortUrl).toContain('code=b64u');

    const hugeCode = `print("${'x'.repeat(3200)}")`;
    const longUrl = buildCodeLabUrl(hugeCode, 'python');
    const params = new URLSearchParams(longUrl.split('?')[1]);
    const sid = params.get('sid');
    expect(sid).toBeTruthy();
    const restored = readStoredLabSnippet(sid!);
    expect(restored?.code).toBe(hugeCode);
    expect(restored?.lang).toBe('python');
  });

  it('keeps PyodideSandboxController strictly lazy (idle until run is invoked)', () => {
    const ctrl = new PyodideSandboxController();
    expect(ctrl.getState()).toBe('idle');
    ctrl.terminate();
    expect(ctrl.getState()).toBe('idle');
  });
});

describe('labPresets 8 interactive scientific engines', () => {
  it('registers all 8 distinct lab presets with related article links', () => {
    expect(LAB_PRESETS).toHaveLength(8);
    const ids = new Set(LAB_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(8);
    for (const preset of LAB_PRESETS) {
      expect(preset.relatedArticles.length).toBeGreaterThan(0);
    }
  });

  it('1) Muon Newton-Schulz orthogonalizes singular values and reduces ill-conditioned loss', () => {
    const ortho = newtonSchulz2x2([1, 0, 0, 0.15], 5);
    expect(Math.abs(ortho[0] - ortho[3])).toBeLessThan(0.25);

    const res = simulateMuonVsAdamW({
      lr: 0.14,
      momentum: 0.9,
      nsSteps: 5,
      conditionNumber: 35,
      steps: 45,
    });
    expect(res.muonPath).toHaveLength(46);
    expect(res.adamwPath).toHaveLength(46);
    expect(res.finalMuonLoss).toBeLessThan(res.muonPath[0].loss * 0.1);
    expect(res.nsSpectrum[res.nsSpectrum.length - 1].ratio).toBeLessThan(res.nsSpectrum[0].ratio);
  });

  it('2) GRPO vs PPO shows variance reduction with larger G and KL control with higher beta', () => {
    const smallG = simulateGrpoVsPpo({ groupSize: 2, rewardNoise: 0.6, betaKl: 0.02, lengthBias: 0.3, steps: 35 });
    const largeG = simulateGrpoVsPpo({ groupSize: 16, rewardNoise: 0.6, betaKl: 0.02, lengthBias: 0.3, steps: 35 });
    const highKl = simulateGrpoVsPpo({ groupSize: 8, rewardNoise: 0.6, betaKl: 0.25, lengthBias: 0.3, steps: 35 });

    expect(largeG.avgGrpoVariance).toBeLessThan(smallG.avgGrpoVariance);
    expect(highKl.finalGrpoKl).toBeLessThan(largeG.finalGrpoKl);
    expect(largeG.criticVramSavedPct).toBe(50);
  });

  it('3) LLM inference calculator ranks KV Cache MLA < GQA < MHA and computes finite Roofline metrics', () => {
    const fp16 = computeLlmInferenceMetrics({
      paramsB: 70.6,
      activeParamsB: 70.6,
      layers: 80,
      hiddenDim: 8192,
      numHeads: 64,
      kvHeads: 8,
      mlaLatentDim: 576,
      contextLen: 16384,
      batchSize: 16,
      precision: 'FP16',
      gpuVramGB: 80,
      gpuBandwidthGBs: 3350,
      gpuTflops: 989,
    });
    const fp8 = computeLlmInferenceMetrics({
      paramsB: 70.6,
      activeParamsB: 70.6,
      layers: 80,
      hiddenDim: 8192,
      numHeads: 64,
      kvHeads: 8,
      mlaLatentDim: 576,
      contextLen: 16384,
      batchSize: 16,
      precision: 'FP8',
      gpuVramGB: 80,
      gpuBandwidthGBs: 3350,
      gpuTflops: 1979,
    });

    expect(fp16.mla.kvCacheGB).toBeLessThan(fp16.gqa.kvCacheGB);
    expect(fp16.gqa.kvCacheGB).toBeLessThan(fp16.mha.kvCacheGB);
    expect(fp16.mla.compressionVsMhaPct).toBeGreaterThan(90);
    expect(fp8.weightsVramGB).toBeLessThan(fp16.weightsVramGB);
    expect(fp8.prefillTtftMs).toBeGreaterThan(0);
    expect(fp8.mla.decodeTpotMs).toBeGreaterThan(0);
    expect(fp8.ridgePointFlopsPerByte).toBeGreaterThan(100);
  });

  it('4) FlashAttention Online-Softmax maintains <1e-12 error under extreme logits and saves HBM traffic', () => {
    const res = simulateFlashAttention({
      seqLen: 4096,
      headDim: 128,
      sramKB: 192,
      logitScale: 92,
      tileStep: 6,
    });
    expect(res.naiveFp16Overflowed).toBe(true);
    expect(res.naiveFp32Overflowed).toBe(true);
    expect(res.maxAbsError).toBeLessThan(1e-12);
    expect(res.hbmReductionFactor).toBeGreaterThan(2);
    expect(res.tiles).toHaveLength(8);
  });

  it('5) Chunked Prefill significantly lowers Decode P99 ITL spikes compared to Prefill-First', () => {
    const res = simulateChunkedPrefill({
      chunkSize: 512,
      promptLen: 6144,
      activeDecodes: 16,
      arrivalRate: 1.2,
      tokenBudgetPerStep: 1024,
    });
    expect(res.chunkedP99ItlMs).toBeLessThan(res.baselineP99ItlMs);
    expect(res.p99JitterReductionPct).toBeGreaterThan(40);
    expect(res.chunkedStallCount).toBeLessThanOrEqual(res.baselineStallCount);
  });

  it('6) GridWorld RL Value Iteration converges and traces a path to Goal, and Q-Learning works', () => {
    const vi = simulateGridWorldRL({
      algorithm: 'value-iteration',
      gamma: 0.92,
      slipProb: 0.1,
      stepPenalty: -0.04,
      iterations: 35,
    });
    expect(vi.convergedDelta).toBeLessThan(vi.residuals[0]);
    expect(vi.startValue).toBeGreaterThan(0);
    const endCell = vi.greedyPath[vi.greedyPath.length - 1];
    expect(endCell).toEqual([0, 4]);

    const ql = simulateGridWorldRL({
      algorithm: 'q-learning',
      gamma: 0.9,
      slipProb: 0.1,
      stepPenalty: -0.04,
      iterations: 25,
    });
    expect(ql.residuals).toHaveLength(25);
    expect(ql.values[0][4]).toBe(1);
  });

  it('7) SAG2 BM25 ranks exact MLA doc first and expands bridge terms in Hop-2', () => {
    const res = simulateSag2Bm25({
      query: 'DeepSeek MLA KV Cache 压缩',
      k1: 1.5,
      b: 0.75,
      enableMultiHop: true,
      bridgeWeight: 0.4,
    });
    expect(res.rankedDocs[0].id).toBe('doc-mla');
    expect(res.bridgeTerms.length).toBeGreaterThan(0);
    expect(res.rankedDocs.some((d) => d.deltaScore > 0)).toBe(true);
  });
});

describe('Article code blocks 🧪 实验 enhancement & CodeLab page rendering', () => {
  it('PreRenderedArticle injects 🧪 实验 button for python/js/ts blocks and skips mermaid/bash', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const html = `
      <div class="code-block-wrapper">
        <div class="flex items-center justify-between">
          <span>python</span>
          <button type="button" class="code-copy-btn" data-code-copy="1">复制</button>
        </div>
        <pre><code class="hljs language-python">print("hello lab")</code></pre>
      </div>
      <pre><code class="language-typescript">const x = 42; console.log(x);</code></pre>
      <div class="code-block-wrapper">
        <div class="flex items-center justify-between">
          <span>bash</span>
          <button type="button" class="code-copy-btn" data-code-copy="1">复制</button>
        </div>
        <pre><code class="hljs language-bash">echo hi</code></pre>
      </div>
    `;

    act(() => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(PreRenderedArticle, { html }),
        ),
      );
    });

    const labBtns = host.querySelectorAll('[data-code-lab="1"]');
    expect(labBtns).toHaveLength(2);
    expect(labBtns[0].getAttribute('data-lab-lang')).toBe('python');
    expect(labBtns[1].getAttribute('data-lab-lang')).toBe('javascript');

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it('MarkdownContent renders 🧪 实验 link for python fenced blocks and omits it for bash', () => {
    const md = '```python\nprint(1 + 2)\n```\n\n```bash\nls -la\n```';
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(MarkdownContent, null, md),
      ),
    );
    expect(html).toContain('data-code-lab="1"');
    expect(html).toContain('href="/lab?preset=playground&amp;lang=python');
    // bash block must not get a lab button
    expect((html.match(/data-code-lab="1"/g) || []).length).toBe(1);
  });

  it('CodeLab mounts cleanly with URL params for preset and incoming playground code', () => {
    const encoded = encodeCodeForUrl('console.log(40 + 2);');
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: [`/lab?preset=playground&lang=javascript&code=${encoded}`] },
        React.createElement(
          ToastProvider,
          null,
          React.createElement(CodeLab),
        ),
      ),
    );
    expect(html).toContain('DevLog Interactive Lab');
    expect(html).toContain('sandbox.js');
    expect(html).toContain('运行 JS');
  });
});
