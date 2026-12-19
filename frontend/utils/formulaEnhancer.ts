/**
 * 零侵入 KaTeX 数学公式交互检查器（Wave 10）
 *
 * - 容器级单点事件委托：0 初始 DOM 节点膨胀，绝不遍历或包裹数百个公式，零首屏帧率损耗；
 * - 点击任意 `.katex-display` / `.katex` 即弹出「📐 公式显微镜卡片」：
 *   1. 2× 无损矢量放大预览（支持超宽矩阵横向平滑滚动）；
 *   2. 自动提取 `<annotation encoding="application/x-tex">`（或 `data-latex` 回退）原始 LaTeX 源码；
 *   3. 一键复制 LaTeX 源码 / 送入 `/studio?mode=formula&src=...` 公式画板推演 / 唤起小魄罗逐项拆解物理与工程含义；
 * - 按 `Esc` 或点击卡片外部即关，组件卸载自动清理无内存泄漏。
 */
import { copyToClipboard } from './helpers';

/**
 * 与 Wave 7 `/studio` 的 `decodeStudioSource` 100% 兼容的 UTF-8 URL-Safe Base64 编码（`u:` 前缀）。
 * 不直接静态导入含全部 Mermaid/KaTeX 大模板的 `studioTemplates.ts`，避免文章/热点详情首屏包体膨胀。
 */
function encodeFormulaForStudio(src: string): string {
  const bytes = new TextEncoder().encode(src);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  const urlSafe = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `u:${urlSafe}`;
}

export const FORMULA_INSPECTOR_STYLE_ID = 'devlog-formula-inspector-style';
export const FORMULA_INSPECTOR_CARD_ATTR = 'data-formula-inspector-card';

export interface FormulaInspectorOptions {
  /** SPA 路由跳转函数；未提供时回退到 window.location.assign */
  onNavigate?: (url: string) => void;
  /** 获取当前文章/热点标题，用于小魄罗上下文拆解 */
  getArticleTitle?: () => string;
}

const IGNORE_CLICK_SELECTOR =
  'button, a, input, textarea, select, [data-formula-inspector-card="1"], [data-media-zoom], [data-code-lab], [data-code-copy]';

/**
 * 从 KaTeX 渲染节点中提取原始 LaTeX 源码：
 * 1. 优先读取 KaTeX 内嵌的 `<annotation encoding="application/x-tex">`；
 * 2. 其次回退到元素或其容器/子节点上的 `data-latex` 属性；
 * 3. 再回退到任意 `<annotation>` 文本；
 * 4. 最后若节点为无 MathML 的纯文本降级占位，回退到其文本内容。
 */
export function extractLatexFromKatex(el: Element | null | undefined): string {
  if (!el) return '';

  // 1) 标准 KaTeX MathML annotation
  const exactAnnotation = el.querySelector('annotation[encoding="application/x-tex"]');
  if (exactAnnotation?.textContent?.trim()) {
    return exactAnnotation.textContent.trim();
  }

  // 兼容大小写或自定义 encoding 的 annotation
  const annotations = Array.from(el.querySelectorAll('annotation'));
  for (const ann of annotations) {
    const enc = (ann.getAttribute('encoding') || '').toLowerCase();
    if (enc.includes('tex') && ann.textContent?.trim()) {
      return ann.textContent.trim();
    }
  }

  // 2) data-latex 属性回退（自身 → 后代 → 最近祖先）
  const selfLatex = el.getAttribute('data-latex')?.trim();
  if (selfLatex) return selfLatex;

  const childLatex = el.querySelector('[data-latex]')?.getAttribute('data-latex')?.trim();
  if (childLatex) return childLatex;

  const ancestorLatex = el.closest('[data-latex]')?.getAttribute('data-latex')?.trim();
  if (ancestorLatex) return ancestorLatex;

  // 3) 兜底取任意 annotation 文本
  for (const ann of annotations) {
    if (ann.textContent?.trim()) {
      return ann.textContent.trim();
    }
  }

  // 4) 若未含 `.katex-html` / `.katex-mathml`（如轻量纯文本节点），回退 textContent
  if (!el.querySelector('.katex-html') && !el.querySelector('.katex-mathml')) {
    return (el.textContent || '').trim();
  }

  return '';
}

/**
 * 查找指定公式元素在文档顺序上最近的上文标题（h1–h4），用于给小魄罗补充章节上下文。
 */
export function findNearestSectionHeading(
  formulaEl: Element,
  rootEl?: Element | null,
): string {
  const scope =
    rootEl ||
    formulaEl.closest('article, main, .prerendered-article, .prose') ||
    formulaEl.ownerDocument?.body;
  if (!scope) return '';

  const headings = Array.from(scope.querySelectorAll('h1, h2, h3, h4'));
  let nearest = '';
  for (const heading of headings) {
    if (heading === formulaEl || heading.contains(formulaEl)) {
      const txt = cleanHeadingText(heading.textContent || '');
      if (txt) nearest = txt;
      break;
    }
    const pos = heading.compareDocumentPosition(formulaEl);
    // heading 在 formulaEl 之前（formulaEl FOLLOWING heading）
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
      const txt = cleanHeadingText(heading.textContent || '');
      if (txt) nearest = txt;
    } else {
      break;
    }
  }
  return nearest;
}

function cleanHeadingText(raw: string): string {
  return raw
    .replace(/[#¶§]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 构造跳转到 Wave 7 科研架构图与公式工坊（`/studio`）的 URL。
 * 使用 `encodeStudioSource`（`u:<urlSafeBase64>`），与 `DiagramFormulaStudio` 原生解码 100% 兼容。
 */
export function buildFormulaStudioUrl(latex: string): string {
  const trimmed = (latex || '').trim();
  const params = new URLSearchParams();
  params.set('mode', 'formula');
  params.set('src', encodeFormulaForStudio(trimmed));
  return `/studio?${params.toString()}`;
}

/**
 * 构造发送给小魄罗（`poro-ask`）的逐项公式拆解提问，携带公式 LaTeX、所在章节标题与文章标题。
 */
export function buildFormulaPoroPrompt(
  latex: string,
  context?: { sectionHeading?: string; articleTitle?: string },
): string {
  const cleanLatex = (latex || '').trim();
  const cleanTitle = (context?.articleTitle || '')
    .replace(/\s*[·|—-]\s*DevLog.*$/i, '')
    .trim();
  const cleanSection = (context?.sectionHeading || '').trim();

  const scopes: string[] = [];
  if (cleanTitle) scopes.push(`《${cleanTitle}》`);
  if (cleanSection) scopes.push(`「${cleanSection}」章节`);

  const intro =
    scopes.length > 0
      ? `在${scopes.join('的')}中，请逐项拆解以下数学公式各项的符号定义、物理/工程含义与直觉边界：`
      : '请逐项拆解以下数学公式各项的符号定义、物理/工程含义与直觉边界：';

  return `${intro}\n\n$$\n${cleanLatex}\n$$`;
}

/**
 * 解析点击事件是否命中正文容器内的 KaTeX 公式（优先 `.katex-display`，再回退 `.katex`）。
 */
export function findClickedKatexTarget(
  target: EventTarget | null,
  rootEl: HTMLElement,
): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  if (!rootEl.contains(target)) return null;
  if (target.closest(IGNORE_CLICK_SELECTOR)) return null;

  const displayEl = target.closest<HTMLElement>('.katex-display');
  if (displayEl && rootEl.contains(displayEl)) {
    return displayEl;
  }

  const inlineEl = target.closest<HTMLElement>('.katex');
  if (inlineEl && rootEl.contains(inlineEl)) {
    return inlineEl;
  }

  return null;
}

function ensureFormulaInspectorStyle(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(FORMULA_INSPECTOR_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = FORMULA_INSPECTOR_STYLE_ID;
  style.textContent = `
[data-formula-inspector="on"] .katex,
[data-formula-inspector="on"] .katex-display {
  cursor: zoom-in;
  border-radius: 6px;
  transition: background-color 150ms ease, box-shadow 150ms ease;
}
[data-formula-inspector="on"] .katex:hover {
  background-color: rgba(99, 102, 241, 0.08);
  box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.14);
}
.dark [data-formula-inspector="on"] .katex:hover {
  background-color: rgba(129, 140, 248, 0.14);
  box-shadow: 0 0 0 2px rgba(129, 140, 248, 0.22);
}
[data-formula-inspector-card="1"] [data-formula-stage="1"] .katex-display {
  margin: 0 !important;
}
[data-formula-inspector-card="1"] [data-formula-stage="1"] .katex {
  cursor: default !important;
  font-size: 2em !important;
  line-height: 1.35;
}
`;
  document.head.appendChild(style);
}

function positionInspectorCard(card: HTMLElement, anchorEl: HTMLElement): void {
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const margin = 12;

  const rect = anchorEl.getBoundingClientRect();
  const cardWidth = card.offsetWidth || Math.min(620, vw - margin * 2);
  const cardHeight = card.offsetHeight || 260;

  let left = rect.left + rect.width / 2 - cardWidth / 2;
  left = Math.max(margin, Math.min(vw - cardWidth - margin, left));

  const spaceBelow = vh - rect.bottom - margin;
  const spaceAbove = rect.top - margin;

  let top: number;
  if (spaceBelow >= cardHeight || spaceBelow >= spaceAbove) {
    top = rect.bottom + 10;
  } else {
    top = rect.top - cardHeight - 10;
  }
  top = Math.max(margin, Math.min(vh - cardHeight - margin, top));

  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

/**
 * 为文章/热点正文容器挂载零侵入 KaTeX 公式显微镜（容器级单点事件委托，0 初始 DOM 节点膨胀）。
 * 返回清理函数供 React `useEffect` 卸载时调用。
 */
export function mountFormulaInspector(
  rootEl: HTMLElement,
  options?: FormulaInspectorOptions,
): () => void {
  ensureFormulaInspectorStyle();
  rootEl.setAttribute('data-formula-inspector', 'on');

  let activeCard: HTMLDivElement | null = null;
  let activeAnchor: HTMLElement | null = null;
  let copyTimer: number | null = null;

  const detachGlobalListeners = () => {
    document.removeEventListener('keydown', handleKeyDown);
    document.removeEventListener('mousedown', handleOutsideMouseDown);
    window.removeEventListener('resize', handleResize);
  };

  const closeCard = () => {
    if (copyTimer !== null) {
      window.clearTimeout(copyTimer);
      copyTimer = null;
    }
    if (activeCard) {
      activeCard.remove();
      activeCard = null;
    }
    activeAnchor = null;
    detachGlobalListeners();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      closeCard();
    }
  };

  const handleOutsideMouseDown = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (!target) return;
    if (activeCard && activeCard.contains(target)) return;
    if (activeAnchor && activeAnchor.contains(target)) return;
    closeCard();
  };

  const handleResize = () => {
    if (activeCard && activeAnchor) {
      positionInspectorCard(activeCard, activeAnchor);
    }
  };

  const openCardForFormula = (anchorEl: HTMLElement, latex: string) => {
    // 清理可能残留在 body 上的其他实例，保持全页仅一个公式显微镜卡片
    document.querySelectorAll<HTMLElement>(`[${FORMULA_INSPECTOR_CARD_ATTR}="1"]`).forEach((node) => {
      node.remove();
    });
    closeCard();

    const sectionHeading = findNearestSectionHeading(anchorEl, rootEl);
    const articleTitle =
      options?.getArticleTitle?.() ||
      (typeof document !== 'undefined' ? document.title : '');

    const card = document.createElement('div');
    card.setAttribute(FORMULA_INSPECTOR_CARD_ATTR, '1');
    card.setAttribute('data-quote-ignore', 'true');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '公式显微镜');
    card.className =
      'fixed z-50 w-[min(620px,calc(100vw-24px))] rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl shadow-slate-900/20 dark:shadow-black/50 text-slate-800 dark:text-slate-100 overflow-hidden print:hidden';

    // Header
    const header = document.createElement('div');
    header.className =
      'flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/85 dark:bg-slate-950/60';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'flex items-center gap-2 min-w-0';

    const titleBadge = document.createElement('span');
    titleBadge.className = 'text-xs font-semibold tracking-tight text-slate-900 dark:text-white shrink-0';
    titleBadge.textContent = '📐 公式显微镜';

    const zoomTag = document.createElement('span');
    zoomTag.className =
      'rounded-md bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/80 dark:border-indigo-500/30 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-indigo-700 dark:text-indigo-300 shrink-0';
    zoomTag.textContent = '2×';

    titleWrap.append(titleBadge, zoomTag);

    if (sectionHeading) {
      const sectionChip = document.createElement('span');
      sectionChip.setAttribute('data-formula-section', '1');
      sectionChip.className =
        'truncate text-[11px] text-slate-500 dark:text-slate-400 border-l border-slate-200 dark:border-slate-700 pl-2';
      sectionChip.title = sectionHeading;
      sectionChip.textContent = sectionHeading;
      titleWrap.appendChild(sectionChip);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-formula-close', '1');
    closeBtn.setAttribute('aria-label', '关闭公式显微镜');
    closeBtn.title = '关闭 (Esc)';
    closeBtn.className =
      'inline-flex items-center justify-center rounded-lg px-2 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0 cursor-pointer';
    closeBtn.textContent = '✕ Esc';
    closeBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeCard();
    });

    header.append(titleWrap, closeBtn);

    // 2x 放大预览舞台
    const stage = document.createElement('div');
    stage.setAttribute('data-formula-stage', '1');
    stage.setAttribute('data-formula-scale', '2x');
    stage.className =
      'px-5 py-6 overflow-x-auto text-center bg-gradient-to-b from-white to-slate-50/60 dark:from-slate-900 dark:to-slate-950/60 max-h-[38vh] overflow-y-auto';

    const innerCloneSource =
      anchorEl.classList.contains('katex-display')
        ? anchorEl.querySelector<HTMLElement>('.katex') || anchorEl
        : anchorEl;
    const clonedFormula = innerCloneSource.cloneNode(true) as HTMLElement;
    clonedFormula.classList.remove('cursor-zoom-in');
    stage.appendChild(clonedFormula);

    // 原始 LaTeX 源码条
    const latexBox = document.createElement('div');
    latexBox.className =
      'px-4 py-2 border-t border-slate-200/75 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 flex items-center gap-2';

    const latexLabel = document.createElement('span');
    latexLabel.className = 'text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0';
    latexLabel.textContent = 'LaTeX';

    const latexCode = document.createElement('code');
    latexCode.setAttribute('data-formula-latex', '1');
    latexCode.className =
      'text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate select-all flex-1 min-w-0';
    latexCode.title = latex;
    latexCode.textContent = latex;

    latexBox.append(latexLabel, latexCode);

    // 底部操作条
    const footer = document.createElement('div');
    footer.className =
      'flex flex-wrap items-center gap-2 px-4 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900';

    // 1) 复制 LaTeX 源码
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-formula-action', 'copy');
    copyBtn.className =
      'inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer';
    copyBtn.textContent = '📋 复制 LaTeX 源码';
    copyBtn.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const ok = await copyToClipboard(latex);
      if (ok) {
        copyBtn.textContent = '✓ 已复制 LaTeX';
        copyBtn.classList.add(
          '!border-emerald-300',
          'dark:!border-emerald-500/40',
          '!bg-emerald-50',
          'dark:!bg-emerald-500/15',
          '!text-emerald-700',
          'dark:!text-emerald-300',
        );
        if (copyTimer !== null) window.clearTimeout(copyTimer);
        copyTimer = window.setTimeout(() => {
          copyBtn.textContent = '📋 复制 LaTeX 源码';
          copyBtn.classList.remove(
            '!border-emerald-300',
            'dark:!border-emerald-500/40',
            '!bg-emerald-50',
            'dark:!bg-emerald-500/15',
            '!text-emerald-700',
            'dark:!text-emerald-300',
          );
          copyTimer = null;
        }, 1800);
      }
    });

    // 2) 送入 /studio 公式画板推演
    const studioBtn = document.createElement('button');
    studioBtn.type = 'button';
    studioBtn.setAttribute('data-formula-action', 'studio');
    studioBtn.className =
      'inline-flex items-center gap-1.5 rounded-lg border border-sky-200/90 dark:border-sky-500/40 bg-sky-50/80 dark:bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/25 transition-colors cursor-pointer';
    studioBtn.textContent = '🧪 送入 /studio 推演';
    studioBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const studioUrl = buildFormulaStudioUrl(latex);
      closeCard();
      if (options?.onNavigate) {
        options.onNavigate(studioUrl);
      } else {
        window.location.assign(studioUrl);
      }
    });

    // 3) 让小魄罗逐项拆解此公式各项物理含义
    const poroBtn = document.createElement('button');
    poroBtn.type = 'button';
    poroBtn.setAttribute('data-formula-action', 'poro');
    poroBtn.className =
      'inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 px-3 py-1.5 text-xs font-medium text-white transition-colors cursor-pointer';
    poroBtn.textContent = '🤖 小魄罗逐项拆解';
    poroBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const question = buildFormulaPoroPrompt(latex, {
        sectionHeading,
        articleTitle,
      });
      window.dispatchEvent(
        new CustomEvent('poro-ask', {
          detail: { question },
        }),
      );
      closeCard();
    });

    footer.append(copyBtn, studioBtn, poroBtn);
    card.append(header, stage, latexBox, footer);
    document.body.appendChild(card);

    activeCard = card;
    activeAnchor = anchorEl;
    positionInspectorCard(card, anchorEl);

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideMouseDown);
    window.addEventListener('resize', handleResize, { passive: true });
  };

  const handleContainerClick = (event: MouseEvent) => {
    // 若用户正在划词选中文本，不弹出公式显微镜，避免干扰划词伴读工具条
    const selectionText = window.getSelection?.()?.toString().trim() || '';
    if (selectionText.length > 0) return;

    const katexEl = findClickedKatexTarget(event.target, rootEl);
    if (!katexEl) return;

    const latex = extractLatexFromKatex(katexEl);
    if (!latex) return;

    event.stopPropagation();

    if (activeAnchor === katexEl && activeCard) {
      closeCard();
      return;
    }

    openCardForFormula(katexEl, latex);
  };

  rootEl.addEventListener('click', handleContainerClick);

  return () => {
    closeCard();
    rootEl.removeEventListener('click', handleContainerClick);
    rootEl.removeAttribute('data-formula-inspector');
  };
}
