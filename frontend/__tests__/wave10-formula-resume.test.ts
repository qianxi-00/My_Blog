import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import PreRenderedArticle from '../components/PreRenderedArticle';
import MarkdownContent from '../components/MarkdownContent';
import {
  buildFormulaPoroPrompt,
  buildFormulaStudioUrl,
  extractLatexFromKatex,
  findNearestSectionHeading,
  FORMULA_INSPECTOR_CARD_ATTR,
} from '../utils/formulaEnhancer';
import {
  clearReadingPosition,
  computeDocumentScrollPercent,
  computeScrollYForPercent,
  getReadingPosition,
  isEligibleLongRead,
  makeReadingDocKey,
  READING_POS_MAX_ITEMS,
  READING_POS_STORAGE_KEY,
  readAllReadingPositions,
  RESUME_BANNER_AUTO_DISMISS_MS,
  saveReadingPosition,
} from '../utils/readingPosition';
import { decodeStudioSource } from '../utils/studioTemplates';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeMockKatexHtml(latex: string, display = true): string {
  const escaped = latex.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inner = `<span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow></mrow><annotation encoding="application/x-tex">${escaped}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base">${escaped}</span></span></span>`;
  return display ? `<span class="katex-display">${inner}</span>` : inner;
}

describe('Wave 10 formulaEnhancer pure helpers', () => {
  it('extracts LaTeX from <annotation encoding="application/x-tex">, data-latex fallback, and plain fallback', () => {
    const wrap = document.createElement('div');
    wrap.innerHTML = makeMockKatexHtml('O_t = \\mathrm{NewtonSchulz}_5(G_t)', true);
    expect(extractLatexFromKatex(wrap.querySelector('.katex-display'))).toBe(
      'O_t = \\mathrm{NewtonSchulz}_5(G_t)',
    );

    const fallbackEl = document.createElement('span');
    fallbackEl.className = 'katex';
    fallbackEl.setAttribute('data-latex', '\\nabla_\\theta J(\\theta)');
    fallbackEl.innerHTML = '<span class="katex-html">rendered</span>';
    expect(extractLatexFromKatex(fallbackEl)).toBe('\\nabla_\\theta J(\\theta)');

    const plainEl = document.createElement('span');
    plainEl.className = 'katex';
    plainEl.textContent = '\\sum_{i=1}^n x_i';
    expect(extractLatexFromKatex(plainEl)).toBe('\\sum_{i=1}^n x_i');

    expect(extractLatexFromKatex(null)).toBe('');
  });

  it('locates nearest preceding section heading and strips trailing anchor glyphs', () => {
    const article = document.createElement('article');
    article.innerHTML = `
      <h2>1. 背景与动机 #</h2>
      <p>前置说明</p>
      <h3>2.1 Newton-Schulz 正交化推导 ¶</h3>
      <div id="target-wrap">${makeMockKatexHtml('X_{k+1} = a X_k + b X_k^3 + c X_k^5')}</div>
      <h2>3. 消融实验</h2>
    `;
    const formula = article.querySelector('#target-wrap .katex-display')!;
    expect(findNearestSectionHeading(formula, article)).toBe('2.1 Newton-Schulz 正交化推导');
  });

  it('builds lossless /studio?mode=formula&src=... URLs and structured poro-ask prompts', () => {
    const latex = '\\mathcal{L}_{\\text{GRPO}}(\\theta) = \\mathbb{E}[r_t(\\theta) \\hat{A}_t]';
    const studioUrl = buildFormulaStudioUrl(latex);
    const parsed = new URL(studioUrl, 'https://blog.qianxi7988.me');
    expect(parsed.pathname).toBe('/studio');
    expect(parsed.searchParams.get('mode')).toBe('formula');
    const encodedSrc = parsed.searchParams.get('src') || '';
    expect(encodedSrc.startsWith('u:')).toBe(true);
    expect(decodeStudioSource(encodedSrc)).toBe(latex);

    const prompt = buildFormulaPoroPrompt(latex, {
      articleTitle: 'Muon 优化器深度解析 · DevLog',
      sectionHeading: '二、策略梯度与优势估计',
    });
    expect(prompt).toContain('《Muon 优化器深度解析》');
    expect(prompt).not.toContain('DevLog');
    expect(prompt).toContain('「二、策略梯度与优势估计」章节');
    expect(prompt).toContain(latex);
  });
});

describe('Wave 10 KaTeX Formula Inspector (zero DOM bloat, copy, /studio, poro-ask, Esc/outside close)', () => {
  let host: HTMLDivElement;
  let root: Root;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    document.title = 'Muon 257 公式论文精读 · DevLog';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.querySelectorAll(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`).forEach((n) => n.remove());
  });

  it('delegates clicks across 50+ KaTeX nodes with 0 initial DOM bloat and wires copy / studio / poro / Esc', async () => {
    const formulasHtml = Array.from({ length: 50 }, (_, idx) =>
      makeMockKatexHtml(`x_{${idx}} = \\alpha_{${idx}} + \\beta_{${idx}}`, idx % 2 === 0),
    ).join('\n');
    const html = `
      <h2>核心矩阵更新方程</h2>
      <p>正文公式示例：</p>
      ${formulasHtml}
    `;

    let navigatedTo = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      navigatedTo = `${loc.pathname}${loc.search}`;
      return null;
    };

    const poroSpy = vi.fn();
    window.addEventListener('poro-ask', poroSpy);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/hotspots/99'] },
          React.createElement(LocationObserver),
          React.createElement(PreRenderedArticle, { html }),
        ),
      );
    });

    // Zero initial DOM bloat: no inspector card exists before click, and no wrapper buttons injected into formulas
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).toBeNull();
    expect(host.querySelectorAll('.katex button')).toHaveLength(0);

    // Click the first display formula
    const firstFormula = host.querySelector('.katex-display .katex-html') as HTMLElement;
    await act(async () => {
      firstFormula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const card = document.querySelector<HTMLElement>(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`);
    expect(card).not.toBeNull();
    expect(card!.getAttribute('role')).toBe('dialog');
    expect(card!.textContent).toContain('公式显微镜');
    expect(card!.querySelector('[data-formula-stage="1"]')?.getAttribute('data-formula-scale')).toBe('2x');
    expect(card!.querySelector('[data-formula-section="1"]')?.textContent).toBe('核心矩阵更新方程');
    expect(card!.querySelector('[data-formula-latex="1"]')?.textContent).toBe('x_{0} = \\alpha_{0} + \\beta_{0}');

    // 1. Copy LaTeX source
    const copyBtn = card!.querySelector<HTMLButtonElement>('[data-formula-action="copy"]')!;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('x_{0} = \\alpha_{0} + \\beta_{0}');
    expect(copyBtn.textContent).toContain('已复制 LaTeX');

    // 2. Ask Poro AI with formula & section context
    const poroBtn = card!.querySelector<HTMLButtonElement>('[data-formula-action="poro"]')!;
    await act(async () => {
      poroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(1);
    const poroDetail = (poroSpy.mock.calls[0][0] as CustomEvent<{ question: string }>).detail;
    expect(poroDetail.question).toContain('x_{0} = \\alpha_{0} + \\beta_{0}');
    expect(poroDetail.question).toContain('核心矩阵更新方程');
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).toBeNull();

    // 3. Re-open on an inline formula -> send to /studio
    const inlineFormula = host.querySelectorAll<HTMLElement>('.katex')[1];
    await act(async () => {
      inlineFormula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const studioBtn = document.querySelector<HTMLButtonElement>('[data-formula-action="studio"]')!;
    await act(async () => {
      studioBtn.click();
    });
    expect(navigatedTo.startsWith('/studio?mode=formula&src=')).toBe(true);
    const parsedNav = new URL(navigatedTo, 'https://blog.qianxi7988.me');
    expect(decodeStudioSource(parsedNav.searchParams.get('src') || '')).toBe(
      'x_{1} = \\alpha_{1} + \\beta_{1}',
    );
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).toBeNull();

    // 4. Re-open and close with Esc, then re-open and close by clicking outside
    await act(async () => {
      firstFormula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).toBeNull();

    await act(async () => {
      firstFormula.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).toBeNull();

    window.removeEventListener('poro-ask', poroSpy);
  });

  it('enables formula inspector in MarkdownContent article mode and skips chat/compact variants', async () => {
    const md = '## 公式推导\n\n$$\nE = mc^2\n$$\n';

    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, null, React.createElement(MarkdownContent, null, md)),
      );
    });

    expect(host.querySelector('[data-formula-inspector="on"]')).not.toBeNull();
    const katexNode = host.querySelector<HTMLElement>('.katex-display, .katex');
    expect(katexNode).not.toBeNull();

    await act(async () => {
      katexNode!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const card = document.querySelector<HTMLElement>(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`);
    expect(card).not.toBeNull();
    expect(card!.querySelector('[data-formula-latex="1"]')?.textContent).toContain('E = mc^2');

    // Switch to chat variant -> inspector cleanly unmounts and disables
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(MarkdownContent, { variant: 'chat', children: md }),
        ),
      );
    });
    expect(document.querySelector(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`)).toBeNull();
    expect(host.querySelector('[data-formula-inspector="on"]')).toBeNull();
  });
});

describe('Wave 10 readingPosition LRU store (10%~92% save, >93% auto-clear, max 60)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('records 10%~92%, ignores <10% and 92.5%, and auto-clears >93%', () => {
    const key = makeReadingDocKey('hotspot', 42);
    expect(key).toBe('hotspot:42');

    expect(saveReadingPosition(key, 5, { scrollY: 200 })).toBe('ignored');
    expect(getReadingPosition(key)).toBeNull();

    expect(saveReadingPosition(key, 58.2, { scrollY: 1850, headingId: 'sec-2', title: 'Muon 精读' })).toBe('saved');
    const saved = getReadingPosition(key);
    expect(saved).not.toBeNull();
    expect(saved!.percent).toBe(58);
    expect(saved!.scrollY).toBe(1850);
    expect(saved!.headingId).toBe('sec-2');

    // Boundary 92.5% stays ignored without wiping
    expect(saveReadingPosition(key, 92.5)).toBe('ignored');
    expect(getReadingPosition(key)?.percent).toBe(58);

    // >93% automatically clears the entry
    expect(saveReadingPosition(key, 94)).toBe('cleared');
    expect(getReadingPosition(key)).toBeNull();
    expect(localStorage.getItem(READING_POS_STORAGE_KEY)).toBeNull();
  });

  it('maintains ring LRU capped at 60 items and promotes recently revisited articles', () => {
    for (let i = 1; i <= 65; i += 1) {
      saveReadingPosition(makeReadingDocKey('article', i), 20 + (i % 70), {
        scrollY: i * 100,
        now: 1000 + i,
      });
    }
    const entries = readAllReadingPositions();
    expect(entries).toHaveLength(READING_POS_MAX_ITEMS);
    expect(entries[0].key).toBe('article:65');
    expect(entries[entries.length - 1].key).toBe('article:6');
    expect(getReadingPosition('article:1')).toBeNull();

    // Revisiting article:6 promotes it to front and survives next insertion
    saveReadingPosition('article:6', 77, { scrollY: 3200, now: 9000 });
    saveReadingPosition('article:66', 44, { scrollY: 1500, now: 9001 });
    const after = readAllReadingPositions();
    expect(after).toHaveLength(READING_POS_MAX_ITEMS);
    expect(after[0].key).toBe('article:66');
    expect(after[1].key).toBe('article:6');
    expect(after[1].percent).toBe(77);
    expect(getReadingPosition('article:7')).toBeNull();

    clearReadingPosition('article:66');
    expect(getReadingPosition('article:66')).toBeNull();
  });

  it('handles corrupted localStorage safely and computes scroll math accurately', () => {
    localStorage.setItem(READING_POS_STORAGE_KEY, '{invalid-json');
    expect(readAllReadingPositions()).toEqual([]);

    expect(computeDocumentScrollPercent(1000, 3000, 1000)).toBeCloseTo(50, 2);
    expect(computeScrollYForPercent(58, 3000, 1000)).toBe(1160);
    expect(computeScrollYForPercent(58, 800, 1000, 420)).toBe(420);
    expect(isEligibleLongRead(2400, 900)).toBe(true);
    expect(isEligibleLongRead(1100, 900)).toBe(false);
    expect(RESUME_BANNER_AUTO_DISMISS_MS).toBe(6000);
  });
});

describe('Wave 10 ArticleDetail & HotspotDetail Resume Reading & Chapter Nav Wiring + Hooks Order Guard', () => {
  it('ensures ALL React hooks stay before early return in ArticleDetail and HotspotDetail, and preserves existing UX', () => {
    const files = ['pages/ArticleDetail.tsx', 'pages/HotspotDetail.tsx'];
    const HOOK_CALL_RE = /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context)\s*(?:<[^>]*>)?\s*\(/;

    for (const relPath of files) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf-8');
      const lines = src.split(/\r?\n/);
      const mainCompStart = lines.findIndex((line) =>
        /^const\s+(ArticleDetail|HotspotDetail)\s*:\s*React\.FC/.test(line),
      );
      expect(mainCompStart, `missing component declaration in ${relPath}`).toBeGreaterThanOrEqual(0);

      let firstEarlyReturnLine = -1;
      for (let i = mainCompStart + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^};/.test(line)) break;
        if (firstEarlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
          const snippet = lines.slice(i, i + 4).join('\n');
          if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
            firstEarlyReturnLine = i;
            continue;
          }
        }
        if (firstEarlyReturnLine !== -1 && HOOK_CALL_RE.test(line)) {
          throw new Error(
            `React Error #310 hazard in ${relPath}:${i + 1}: Hook "${line.trim()}" after early return at line ${firstEarlyReturnLine + 1}`,
          );
        }
      }

      // Resume Reading banner & storage integration present
      expect(src).toContain('resume-reading-banner');
      expect(src).toContain('上次读到');
      expect(src).toContain('点击一键续读');
      expect(src).toContain('RESUME_BANNER_AUTO_DISMISS_MS');
      expect(src).toContain('saveReadingPosition');

      // Existing Wave 4-9 reader capabilities remain intact
      expect(src).toContain('<ReaderStudioBar');
      expect(src).toContain('<ConceptGlossaryPopover');
      expect(src).toContain('<SelectionQuoteToolbar');
      expect(src).toContain('devlog:open-share-poster');
      expect(src).toContain('devlog:open-offline-vault');
      expect(src).toContain('devlog:open-citation');
    }

    const hotspotSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/HotspotDetail.tsx'), 'utf-8');
    expect(hotspotSrc).toContain('hotspot-chapter-nav');
    expect(hotspotSrc).toContain('下一讲继续连读');
  });
});

describe('Wave 10 HotspotDetail live Resume Reading banner lifecycle & Series Chapter Nav rendering', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
  });

  it('shows Resume Reading capsule for saved 58% progress, scrolls smoothly on click, auto-dismisses after 6s, and renders series prev/next nav', async () => {
    const hotspotsApi = await import('../api/hotspots');
    const mockDetail: import('../api/hotspots').HotTopicDetail = {
      id: 777,
      title: 'Muon 优化器：Newton-Schulz 正交化深度剖析',
      slug: 'muon-ns-deep-dive',
      status: 'published',
      summary: '深入推导 5 步 Newton-Schulz 迭代与显存带宽收益。',
      primary_category: '模型架构与训练',
      heat_score: 98,
      created_at: '2026-12-19T00:00:00Z',
      updated_at: '2026-12-19T00:00:00Z',
      topic_date: '2026-12-19',
      source_count: 0,
      tags: ['Muon', 'Newton-Schulz'],
      rendered_html: `<h2>核心更新规则</h2><p>矩阵正交化：</p>${makeMockKatexHtml('O_t = \\mathrm{NS}_5(G_t)')}`,
      sources: [],
      series_key: 'llm-arch-inference',
      series_title: '大模型架构与推理工程实战',
      lesson_order: 3,
      series_info: {
        series_key: 'llm-arch-inference',
        series_title: '大模型架构与推理工程实战',
        total_lessons: 11,
        published_count: 6,
        current_order: 3,
        lessons: [
          { id: 776, slug: 'flash-attn-online-softmax', title: '第 2 讲：FlashAttention 与分块 Softmax', lesson_order: 2 },
          { id: 777, slug: 'muon-ns-deep-dive', title: 'Muon 优化器：Newton-Schulz 正交化深度剖析', lesson_order: 3 },
          { id: 778, slug: 'deepseek-mla-kv', title: '第 4 讲：DeepSeek MLA 低秩 KV 压缩', lesson_order: 4 },
        ],
        prev_lesson: { id: 776, slug: 'flash-attn-online-softmax', title: '第 2 讲：FlashAttention 与分块 Softmax', lesson_order: 2 },
        next_lesson: { id: 778, slug: 'deepseek-mla-kv', title: '第 4 讲：DeepSeek MLA 低秩 KV 压缩', lesson_order: 4 },
      },
    };

    vi.spyOn(hotspotsApi, 'getCachedHotspotDetail').mockReturnValue(mockDetail);
    vi.spyOn(hotspotsApi, 'getLearningPaths').mockResolvedValue({ tracks: [] } as never);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    // Simulate returning reader with saved 58% reading position
    saveReadingPosition(makeReadingDocKey('hotspot', 777), 58, { scrollY: 1620 });

    const { default: HotspotDetail } = await import('../pages/HotspotDetail');
    const { ToastProvider } = await import('../components/Toast');

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/hotspots/777'] },
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/hotspots/:id',
                element: React.createElement(HotspotDetail),
              }),
            ),
          ),
        ),
      );
    });

    // 1. Resume banner appears with saved 58% progress
    const banner = host.querySelector('[data-testid="resume-reading-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain('上次读到 58%');
    expect(banner!.textContent).toContain('点击一键续读');

    // 2. Series chapter seamless prev/next nav renders inside main column
    const chapterNav = host.querySelector('[data-testid="hotspot-chapter-nav"]');
    expect(chapterNav).not.toBeNull();
    expect(chapterNav!.textContent).toContain('第 2 讲：FlashAttention 与分块 Softmax');
    expect(chapterNav!.textContent).toContain('第 4 讲：DeepSeek MLA 低秩 KV 压缩');
    expect(chapterNav!.textContent).toContain('下一讲继续连读');

    // 3. Clicking Resume Reading smoothly scrolls to saved position and hides capsule
    const resumeBtn = host.querySelector<HTMLButtonElement>('[data-testid="resume-reading-action"]')!;
    await act(async () => {
      resumeBtn.click();
    });
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1620, behavior: 'smooth' });
    expect(host.querySelector('[data-testid="resume-reading-banner"]')).toBeNull();

    // 4. Re-mount to verify 6-second auto-dismiss timer
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/hotspots/777'] },
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/hotspots/:id',
                element: React.createElement(HotspotDetail),
              }),
            ),
          ),
        ),
      );
    });
    expect(host.querySelector('[data-testid="resume-reading-banner"]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(RESUME_BANNER_AUTO_DISMISS_MS);
    });
    expect(host.querySelector('[data-testid="resume-reading-banner"]')).toBeNull();
  });
});
