#!/usr/bin/env node
/**
 * Unit & integration tests for backend/scripts/render_markdown.mjs.
 *
 * Run:
 *   node backend/tests/test_render_markdown.mjs
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  renderMarkdown,
  stripLeadingFrontmatter,
  preprocessLatexDocument,
} from '../scripts/render_markdown.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RENDER_SCRIPT = path.resolve(__dirname, '../scripts/render_markdown.mjs');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err?.stack || err);
  }
}

function assertCleanKatex(html, label) {
  assert.ok(!html.includes('katex-error'), `[${label}] unexpected katex-error in HTML:\n${html}`);
  assert.ok(!html.includes('#cc0000'), `[${label}] unexpected #cc0000 red error in HTML:\n${html}`);
}

test('1. Strips leading YAML frontmatter (LF, CRLF, BOM) without leaking metadata or leading <hr>', () => {
  const mdLf = [
    '---',
    'title: 深度解析 Attention',
    'slug: deep-attention',
    'primary_category: AI模型',
    'tags:',
    '  - Transformer',
    '  - LLM',
    '---',
    '# 正文标题',
    '',
    '这是正文内容。',
    '',
    '---',
    '',
    '分隔线之后的段落。',
  ].join('\n');

  const res = renderMarkdown({ md: mdLf });
  assert.equal(res.ok, true);
  assertCleanKatex(res.html, 'frontmatter-lf');
  assert.ok(!res.html.includes('slug:'), 'slug: leaked into HTML');
  assert.ok(!res.html.includes('primary_category:'), 'primary_category: leaked into HTML');
  assert.ok(!res.html.includes('deep-attention'), 'frontmatter value leaked into HTML');
  assert.ok(!res.html.trimStart().startsWith('<hr'), 'leading <hr> leaked into HTML');
  assert.ok(res.html.includes('<hr '), 'mid-document horizontal rule should be preserved');
  assert.equal(res.toc.length, 1);
  assert.equal(res.toc[0].text, '正文标题');

  const mdBomCrlf = '\uFEFF---\r\ntitle: CRLF Test\r\nslug: crlf-test\r\n---\r\n## Section A\r\n';
  const stripped = stripLeadingFrontmatter(mdBomCrlf);
  assert.equal(stripped, '## Section A\r\n');
  const resCrlf = renderMarkdown({ md: mdBomCrlf });
  assert.ok(!resCrlf.html.includes('crlf-test'));
  assert.equal(resCrlf.toc.length, 1);
  assert.equal(resCrlf.toc[0].text, 'Section A');
});

test('2. Document-level \\label / \\eqref / \\ref with spaces in label key (bare & wrapped equation)', () => {
  const md = [
    '前向引用：参见公式 \\eqref{eq:eigenvalue equation} 和第 \\ref{eq:eigenvalue equation} 式。',
    '',
    '\\begin{equation} Av=\\lambda v \\label{eq:eigenvalue equation}\\end{equation}',
    '',
    '行内数学引用：由 $\\eqref{eq:eigenvalue equation}$ 可得 $\\det(A - \\lambda I) = 0$，以及公式 $\\ref{eq:eigenvalue equation}$。',
    '',
    '未知引用安全兜底：$\\eqref{eq:unknown_key}$ 与 \\eqref{eq:missing_prose} 和 \\ref{eq:missing_prose}。',
  ].join('\n');

  const res = renderMarkdown({ md });
  assert.equal(res.ok, true);
  assertCleanKatex(res.html, 'eigenvalue-label-eqref');
  assert.ok(!res.html.includes('\\label'), '\\label must be stripped before KaTeX');
  assert.ok(
    res.html.includes('<div id="eq-eigenvalue-equation" class="katex-display-wrapper my-5">'),
    'display math wrapper should have safe id="eq-eigenvalue-equation" and class="katex-display-wrapper my-5"'
  );
  assert.ok(
    !res.html.includes('katex-display-wrapper my-4 overflow-x-auto'),
    'old overflow-x-auto class should be removed from katex-display-wrapper'
  );
  assert.ok(res.html.includes('(1)'), 'numbered equation and resolved \\eqref should contain (1)');
  assert.ok(res.html.includes('第 1 式'), 'prose \\ref should resolve to 1');
  assert.ok(res.html.includes('(eq:missing_prose)'), 'unknown prose \\eqref should render safely');
});

test('3. Multi-row align with nested cases, \\nonumber, multiple labels, and plain $$...$$ label', () => {
  const md = [
    '$$',
    '\\begin{align}',
    'f(x) &= \\begin{cases} 1, & x > 0 \\\\ 0, & x \\le 0 \\end{cases} \\label{eq:piecewise} \\\\',
    'g(x) &= x^2 \\nonumber \\\\',
    'h(x) &= x^3 \\label{eq:cubic}',
    '\\end{align}',
    '$$',
    '',
    '$$E = mc^2 \\label{eq:energy}$$',
    '',
    '$$a^2 + b^2 = c^2 \\tag{A1} \\label{eq:pythagoras}$$',
    '',
    '引用：\\eqref{eq:piecewise}, \\eqref{eq:cubic}, \\eqref{eq:energy}, \\eqref{eq:pythagoras}。',
  ].join('\n');

  const res = renderMarkdown({ md });
  assertCleanKatex(res.html, 'align-nested-cases');
  assert.ok(res.html.includes('id="eq-piecewise"'));
  assert.ok(res.html.includes('id="eq-cubic"'));
  assert.ok(res.html.includes('id="eq-energy"'));
  assert.ok(res.html.includes('id="eq-pythagoras"'));
  assert.ok(
    res.html.includes('(1), (2), (3), (A1)'),
    `Expected sequential numbering (1), (2), (3), (A1), got:\n${res.html}`
  );
});

test('4. Auto-escape unescaped underscores inside \\text{...} and \\mathrm{...}', () => {
  const md = [
    '行内：$\\text{attn_score} + \\text{|fim_begin|} + \\mathrm{attn_score} + \\mathrm{a_b_c}$。',
    '',
    '已转义：$\\text{already\\_escaped}$ 与嵌套数学 $\\text{for $x_i > 0$, attn_score}$。',
  ].join('\n');

  const res = renderMarkdown({ md });
  assertCleanKatex(res.html, 'text-mathrm-underscore');
  assert.ok(res.html.includes('attn_score'));
  assert.ok(res.html.includes('|fim_begin|'));
});

test('5. Repairs corrupted double/triple-backslash LLM LaTeX WITHOUT breaking valid \\\\ line breaks', () => {
  const md = [
    '贝尔曼方程：',
    '',
    '$$Q_\\\\pi(s,a)=\\\\mathbb{E}_\\\\pi\\\\left[\\\\sum_{t=0}^\\\\infty \\\\gamma^t R_{t+1} \\\\mid S_0=s, A_0=a\\\\right]$$',
    '',
    '分段回报（双反斜杠损坏的 cases）：',
    '',
    '$$\\\\begin{cases} r,& \\\\text{a} \\\\\\\\ r+\\\\gamma & \\\\text{b} \\\\end{cases}$$',
    '',
    '损坏的三反斜杠与 \\rho 破坏：',
    '',
    '$$\\\\\\nabla_\\theta J(\\theta) = \\mathbb{E}\\left[\\\\\\nho \\cdot \\\\\\nabla_\\theta \\log \\pi_\\theta(a|s)\\right]$$',
    '',
    '换行破坏版 rho：',
    '',
    '$$\\\\\nho_t = \\frac{\\pi(a_t|s_t)}{\\mu(a_t|s_t)}$$',
    '',
    '正常合法的 cases / align / pmatrix 必须完整保留换行：',
    '',
    '$$\\begin{cases} r, & \\text{a} \\\\ r+\\gamma, & \\text{b} \\end{cases}$$',
    '',
    '$$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$',
    '',
    '组合测试（双反斜杠 + 下划线）：$\\\\text{attn_score}$',
  ].join('\n');

  const preprocessed = preprocessLatexDocument(md);
  assert.ok(
    preprocessed.includes('\\begin{cases} r,& \\text{a} \\\\ r+\\gamma & \\text{b} \\end{cases}'),
    `Double-escaped cases should normalize to valid single-backslash commands + \\\\ row break, got:\n${preprocessed}`
  );
  assert.ok(
    preprocessed.includes('\\begin{cases} r, & \\text{a} \\\\ r+\\gamma, & \\text{b} \\end{cases}'),
    'Valid cases row break must remain intact'
  );
  assert.ok(
    preprocessed.includes('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}'),
    'Valid pmatrix row break must remain intact'
  );

  const res = renderMarkdown({ md });
  assertCleanKatex(res.html, 'corrupted-double-backslash');
  // Verify valid 2-row cases & corrupted 2-row cases both rendered 2 rows in KaTeX mtable
  const mtableCount = (res.html.match(/class="mtable"/g) || []).length;
  assert.ok(mtableCount >= 3, `Expected at least 3 mtable blocks (2 cases + 1 pmatrix), got ${mtableCount}`);
});

test('6. Skips fenced code blocks and inline backtick code spans during LaTeX preprocessing', () => {
  const md = [
    '```latex',
    '\\begin{equation} Av=\\lambda v \\label{eq:code_only}\\end{equation}',
    '$Q_\\\\pi(s,a)$ \\text{attn_score}',
    '```',
    '',
    '行内代码：`\\label{eq:inline_only} $Q_\\\\pi$ \\text{attn_score}`。',
    '',
    '真实公式：',
    '\\begin{equation} x = 1 \\label{eq:real}\\end{equation}',
    '引用：\\eqref{eq:real}，不应解析代码块中的标签：\\eqref{eq:code_only}。',
  ].join('\n');

  const res = renderMarkdown({ md });
  assertCleanKatex(res.html, 'skip-code-blocks');
  assert.ok(res.html.includes('eq:code_only'), 'code block content should remain intact');
  assert.ok(res.html.includes('attn_score'), 'code block content should remain intact');
  assert.ok(!res.html.includes('attn\\_score'), 'code block must NOT have underscores escaped');
  assert.ok(res.html.includes('(1)'), 'real equation should be numbered (1), not (2)');
  assert.ok(
    res.html.includes('(eq:code_only)'),
    'label inside code block must not be registered in labelMap'
  );
  // Linear editorial fenced code header checks
  assert.ok(!res.html.includes('hover:shadow-2xl'), 'fenced code block must not use hover:shadow-2xl');
  assert.ok(!res.html.includes('📋'), 'fenced code block copy button must not use 📋 emoji');
  assert.ok(!res.html.includes('💻'), 'fenced code block must not use noisy emoji badge');
  assert.ok(res.html.includes('data-code-copy="1"'), 'fenced code block must keep data-code-copy="1"');
});

test('7. Per-document unique heading IDs (base, base-2, base-3) for duplicate headings', () => {
  const md = [
    '## 第一章',
    '### （一）基本思想',
    '内容 1',
    '## 第二章',
    '### （一）基本思想',
    '内容 2',
    '## 第三章',
    '### （一）基本思想',
    '内容 3',
    '## foo-2',
    '## foo',
    '## foo',
  ].join('\n');

  const res = renderMarkdown({ md });
  assertCleanKatex(res.html, 'duplicate-headings');

  const ids = res.toc.map((item) => item.id);
  const uniqueIds = new Set(ids);
  assert.equal(uniqueIds.size, ids.length, `Duplicate heading IDs found in TOC: ${JSON.stringify(ids)}`);

  const thoughtIds = res.toc
    .filter((item) => item.text === '（一）基本思想')
    .map((item) => item.id);
  assert.deepEqual(thoughtIds, ['一基本思想', '一基本思想-2', '一基本思想-3']);

  for (const id of thoughtIds) {
    assert.ok(res.html.includes(`id="${id}"`), `Missing heading id="${id}" in rendered HTML`);
  }

  const fooIds = res.toc
    .filter((item) => item.text === 'foo-2' || item.text === 'foo')
    .map((item) => item.id);
  assert.deepEqual(fooIds, ['foo-2', 'foo', 'foo-3']);
});

test('8. CLI one-shot execution via stdin/stdout still works cleanly', () => {
  const input = JSON.stringify({
    md: '---\ntitle: CLI Test\n---\n# Title\n\n\\begin{equation} E=mc^2 \\label{eq:cli}\\end{equation}\n\n$\\eqref{eq:cli}$',
    allow_html: false,
  });
  const out = execFileSync(process.execPath, [RENDER_SCRIPT], {
    input,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
  assertCleanKatex(parsed.html, 'cli-oneshot');
  assert.ok(!parsed.html.includes('CLI Test'));
  assert.ok(parsed.html.includes('id="eq-cli"'));
  assert.deepEqual(parsed.toc, [{ id: 'title', text: 'Title', level: 1 }]);
});

test('9. Regression (prod hotspots): control-char / newline-mangled LaTeX & double-escaped spacing', () => {
  const md = [
    // hotspot_202 / 221 / 222 / 232 / 241 / 263 / 394 / 395 / 413 / 415 / 530 / 621:
    // literal `\` + `\n` + `ight` and bare `\n` + `ight`
    '$$Q_\\pi(s,a) = \\mathbb{E}\\left[G_t \\mid S_t=s, A_t=a\\\night]$$',
    '',
    '$$\\mathbb{E}\\left[\\min\\left(r_t(\\theta)\\hat A_t, \\text{clip}(r_t(\\theta))\\hat A_t\night)\night]$$',
    '',
    // literal `\` + `\n` + `abla`, bare `\n` + `abla`, literal `\` + `\n` + `eq`, bare `\n` + `ho`
    '$$\\\nabla_\\theta J(\\theta) = \nabla_\\theta \\mathbb{E}[\nho_t], \\quad i \\\neq j, \\quad x \neq y$$',
    '',
    // hotspot_397: form-feed \x0c (\f) + rac / orall, backspace \x08 (\b) + egin / eta / ar / oldsymbol
    '$$\x0crac{\\pi_\\theta(a_t|s_t)}{\\pi_{\\theta_{\\text{old}}}(a_t|s_t)}, \\quad \x0corall s \\in S$$',
    '',
    '$$\x08egin{cases} \x08eta + \x08ar{x}, & x > 0 \\\\ \x08oldsymbol{w}, & x \\le 0 \\end{cases}$$',
    '',
    // hotspot_232 / 241 / 263: double-escaped spacing \\; \\, \\: \\!
    '$$L^{\\\\;\\text{clip}}(\\theta) = \\mathbb{E}\\\\,\\left[r_t\\\\:A_t\\\\!\\right]$$',
  ].join('\n');

  const res = renderMarkdown({ md });
  assert.equal(res.ok, true);
  assertCleanKatex(res.html, 'prod-control-char-mangled-latex');
});

test('10. Regression (article_115): \\| inside \\text{...} converts to | with zero #cc0000 red spans', () => {
  const md = [
    'DeepSeek-V3 FIM 特殊 token：$<\\text{\\|fim\\_begin\\|}>$、$<\\text{\\|fim_hole\\|}>$、$<\\text{\\|fim\\_end\\|}>$、$<\\text{\\|eos_token\\|}>$。',
    '',
    '数学范数仍保留双竖线：$\\|x\\|_2$，嵌套数学也保留：$\\text{norm $\\|x\\|$ and \\|tag_name\\|}$。',
  ].join('\n');

  const res = renderMarkdown({ md });
  assert.equal(res.ok, true);
  assertCleanKatex(res.html, 'article-115-text-pipe');
  assert.ok(res.html.includes('|fim_begin|'));
  assert.ok(res.html.includes('|fim_hole|'));
  assert.ok(res.html.includes('|eos_token|'));
});

test('11. Regression (article_125): blockquote-wrapped display math with blank/unquoted lines does not leave unclosed $$', () => {
  const md1 = [
    '> $$',
    '\\begin{equation*}',
    'v_{\\pi_k} \\geq v_k',
    '\\end{equation*}',
    '',
    '> $$',
    '> 因为 $v_{\\pi_k} - v_k \\geq 0$ 所以单调递增。',
  ].join('\n');

  const md2 = [
    '> $$',
    '>',
    '\\begin{equation*}',
    'v_{\\pi_k} \\geq v_k',
    '\\end{equation*}',
    '> $$',
    '> 因为 $v_{\\pi_k} - v_k \\geq 0$ 所以单调递增。',
  ].join('\n');

  const md3 = [
    '> $$',
    '\\begin{equation}',
    'v_{\\pi_k} \\geq v_k \\label{eq:bq_mono}',
    '\\end{equation}',
    '',
    '> $$',
    '> 由 $\\eqref{eq:bq_mono}$ 与 $v_{\\pi_k} - v_k \\geq 0$ 可得结论。',
  ].join('\n');

  for (const [label, md] of [
    ['bq-blank-before-close', md1],
    ['bq-empty-quote-after-open', md2],
    ['bq-labeled-equation', md3],
  ]) {
    const res = renderMarkdown({ md });
    assert.equal(res.ok, true);
    assertCleanKatex(res.html, label);
    assert.ok(res.html.includes('<blockquote'), `[${label}] expected blockquote wrapper`);
    assert.ok(res.html.includes('因为') || res.html.includes('可得结论'), `[${label}] prose preserved`);
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
