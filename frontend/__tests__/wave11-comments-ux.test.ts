import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const getHotspotCommentsMock = vi.fn();
const submitHotspotCommentMock = vi.fn();
const likeCommentMock = vi.fn();
const reportCommentMock = vi.fn();
const copyToClipboardMock = vi.fn();

vi.mock('../api/comments', () => ({
  getHotspotComments: (...args: unknown[]) => getHotspotCommentsMock(...args),
  submitHotspotComment: (...args: unknown[]) => submitHotspotCommentMock(...args),
  likeComment: (...args: unknown[]) => likeCommentMock(...args),
  reportComment: (...args: unknown[]) => reportCommentMock(...args),
}));

vi.mock('../utils/helpers', () => ({
  copyToClipboard: (...args: unknown[]) => copyToClipboardMock(...args),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({
    children,
    allowHtml,
    enableMermaid,
    compact,
  }: {
    children: string;
    allowHtml?: boolean;
    enableMermaid?: boolean;
    compact?: boolean;
  }) =>
    React.createElement(
      'div',
      {
        'data-testid': 'mock-markdown',
        'data-allow-html': String(allowHtml),
        'data-enable-mermaid': String(enableMermaid),
        'data-compact': String(compact),
      },
      children,
    ),
}));

import HotspotComments, {
  buildCommentAnchorUrl,
  COMMENT_INTENT_TAGS,
  composeCommentWithIntent,
  insertMarkdownSnippet,
  isCommentSiteAuthor,
  parseCommentIntent,
  sortComments,
} from '../components/HotspotComments';
import type { Comment } from '../api/comments';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeComment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: 10,
    target_type: 'hotspot',
    target_id: 99,
    nickname: 'Alice',
    content: '默认评论内容',
    is_admin_reply: false,
    status: 'approved',
    like_count: 0,
    is_reported: false,
    created_at: '2026-12-19T10:00:00Z',
    replies: [],
    ...overrides,
  };
}

describe('Wave 11 Comment UX 2.0 security hygiene, XSS redline & Hook ordering', () => {
  const TARGET_FILE = 'components/HotspotComments.tsx';

  it('contains ZERO real IPs, internal ports, private paths, secret env names, or native alert()', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, TARGET_FILE), 'utf-8');
    expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    expect(src).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
    expect(src).not.toMatch(/\balert\s*\(/);
  });

  it('strictly enforces allowHtml={false} on every MarkdownContent render (XSS redline)', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, TARGET_FILE), 'utf-8');
    const matches = src.match(/<MarkdownContent[\s\S]*?>/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(3);
    for (const tag of matches) {
      expect(tag).toContain('allowHtml={false}');
      expect(tag).not.toContain('allowHtml={true}');
    }
  });

  it('ensures NO React hook appears after any early return (React Error #310 guard)', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, TARGET_FILE), 'utf-8');
    const lines = src.split(/\r?\n/);
    const compStart = lines.findIndex((line) =>
      /^const\s+HotspotComments\s*:\s*React\.FC/.test(line),
    );
    expect(compStart).toBeGreaterThanOrEqual(0);

    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|Navigate|Params|SearchParams|Toast|Auth|Confirm)\s*(?:<[^>]*>)?\s*\(/;

    let firstEarlyReturnLine = -1;
    for (let i = compStart + 1; i < lines.length; i += 1) {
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
          `React Error #310 hazard at line ${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});

describe('Wave 11 Comment UX 2.0 pure helpers', () => {
  it('defines all 4 geek discussion intent capsules', () => {
    expect(COMMENT_INTENT_TAGS.map((t) => `${t.emoji} ${t.label}`)).toEqual([
      '💡 补充视角',
      '🧪 复现反馈',
      '🔍 边界/勘误探讨',
      '❓ 公式/细节追问',
    ]);
  });

  it('composes and parses intent markers cleanly without double-prefixing', () => {
    const composed = composeCommentWithIntent('实测 A100 上吞吐提升了 18%', 'repro');
    expect(composed).toBe('[🧪 复现反馈]\n实测 A100 上吞吐提升了 18%');

    const parsed = parseCommentIntent(composed);
    expect(parsed.intent?.id).toBe('repro');
    expect(parsed.intent?.label).toBe('复现反馈');
    expect(parsed.body).toBe('实测 A100 上吞吐提升了 18%');

    // Switching intent replaces existing prefix instead of duplicating
    const switched = composeCommentWithIntent(composed, 'boundary');
    expect(switched).toBe('[🔍 边界/勘误探讨]\n实测 A100 上吞吐提升了 18%');
    expect(switched.match(/\[/g)?.length).toBe(1);

    // Space-separated and emoji-less variants are also recognized
    const spaceParsed = parseCommentIntent('[公式/细节追问] 请问式 (4) 中 $\\beta$ 的取值？');
    expect(spaceParsed.intent?.id).toBe('formula');
    expect(spaceParsed.body).toBe('请问式 (4) 中 $\\beta$ 的取值？');

    // Plain comment leaves intent null and body untouched
    const plain = parseCommentIntent('普通评论 [非规范标签] 内容');
    expect(plain.intent).toBeNull();
    expect(plain.body).toBe('普通评论 [非规范标签] 内容');
  });

  it('sorts comments by hot (likes desc) and latest (created_at desc) without mutating input', () => {
    const c1 = makeComment({ id: 1, like_count: 3, created_at: '2026-12-18T08:00:00Z' });
    const c2 = makeComment({ id: 2, like_count: 15, created_at: '2026-12-18T10:00:00Z' });
    const c3 = makeComment({ id: 3, like_count: 15, created_at: '2026-12-19T09:00:00Z' });
    const c4 = makeComment({ id: 4, like_count: 1, created_at: '2026-12-19T12:00:00Z' });
    const original = [c1, c2, c3, c4];

    expect(sortComments(original, 'hot').map((c) => c.id)).toEqual([3, 2, 1, 4]);
    expect(sortComments(original, 'latest').map((c) => c.id)).toEqual([4, 3, 2, 1]);
    // Input array was not mutated
    expect(original.map((c) => c.id)).toEqual([1, 2, 3, 4]);
  });

  it('identifies site author replies and builds canonical #comment-{id} anchor URLs', () => {
    expect(isCommentSiteAuthor(makeComment({ is_admin_reply: true }))).toBe(true);
    expect(isCommentSiteAuthor(makeComment({ is_admin_reply: false }))).toBe(false);

    expect(
      buildCommentAnchorUrl(408, 'https://blog.qianxi7988.me/hotspots/88?from=feed#old-hash'),
    ).toBe('https://blog.qianxi7988.me/hotspots/88?from=feed#comment-408');
    expect(buildCommentAnchorUrl(12, 'https://blog.qianxi7988.me/hotspots/88')).toBe(
      'https://blog.qianxi7988.me/hotspots/88#comment-12',
    );
  });

  it('inserts inline-code, code-block, quote, and formula Markdown snippets accurately', () => {
    const inlineRes = insertMarkdownSnippet('hello world', 6, 11, 'inline-code');
    expect(inlineRes.nextValue).toBe('hello `world`');

    const blockRes = insertMarkdownSnippet('先看结果：', 5, 5, 'code-block');
    expect(blockRes.nextValue).toContain('\n```python\n');
    expect(blockRes.nextValue).toContain('\n```\n');

    const quoteRes = insertMarkdownSnippet('line1\nline2', 0, 11, 'quote');
    expect(quoteRes.nextValue).toBe('> line1\n> line2');

    const formulaRes = insertMarkdownSnippet('其中 x > 0', 3, 8, 'formula');
    expect(formulaRes.nextValue).toBe('其中 $x > 0$');
  });
});

describe('Wave 11 Comment UX 2.0 UI integration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    getHotspotCommentsMock.mockReset();
    submitHotspotCommentMock.mockReset();
    likeCommentMock.mockReset();
    reportCommentMock.mockReset();
    copyToClipboardMock.mockReset();
    copyToClipboardMock.mockResolvedValue(true);
    window.history.replaceState(null, '', '/hotspots/99');
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
  });

  const setTextareaValue = (ta: HTMLTextAreaElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')
      ?.set;
    setter?.call(ta, value);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('supports intent capsule submission, Markdown preview with allowHtml=false, quick-insert tools, and preserves SelectionQuoteToolbar injection in preview mode', async () => {
    getHotspotCommentsMock.mockResolvedValue([]);
    submitHotspotCommentMock.mockResolvedValue(makeComment({ id: 501 }));

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(HotspotComments, {
          hotspotId: 99,
          hotspotTitle: 'DeepSeek MLA 架构实战剖析',
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Select '🧪 复现反馈' pill
    const reproPill = host.querySelector('[data-intent-pill="repro"]') as HTMLButtonElement;
    expect(reproPill).toBeTruthy();
    expect(reproPill.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      reproPill.click();
    });
    expect(reproPill.getAttribute('aria-pressed')).toBe('true');

    // 2. Quick-insert inline code & quote
    const inlineBtn = host.querySelector('[data-md-tool="inline-code"]') as HTMLButtonElement;
    expect(inlineBtn).toBeTruthy();
    await act(async () => {
      inlineBtn.click();
    });
    const textarea = host.querySelector('[data-testid="comment-textarea"]') as HTMLTextAreaElement;
    expect(textarea.value).toBe('`code`');

    // 3. Switch to real-time Markdown preview
    const previewTab = host.querySelector('[data-editor-tab="preview"]') as HTMLButtonElement;
    await act(async () => {
      previewTab.click();
    });
    const previewBox = host.querySelector('[data-testid="comment-preview"]');
    expect(previewBox).toBeTruthy();
    expect(host.querySelector('[data-preview-intent-badge="repro"]')?.textContent).toContain(
      '复现反馈',
    );
    const previewMd = previewBox?.querySelector('[data-testid="mock-markdown"]');
    expect(previewMd?.getAttribute('data-allow-html')).toBe('false');
    expect(previewMd?.textContent).toBe('`code`');

    // 4. Simulate HotspotDetail.tsx SelectionQuoteToolbar injection while in preview mode
    const section = host.querySelector('#hotspot-comments');
    const firstTextarea = section?.querySelector('textarea') as HTMLTextAreaElement | null;
    expect(firstTextarea).toBe(textarea);
    await act(async () => {
      setTextareaValue(firstTextarea!, '> 论文在长序列下降低了 93% KV Cache\n\n实测验证无误');
    });
    // Auto-switched back to edit tab so user sees the injected quote immediately
    expect(host.querySelector('[data-editor-tab="edit"]')?.getAttribute('aria-selected')).toBe(
      'true',
    );

    // 5. Submit comment -> verifies intent marker is prepended cleanly
    const submitBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('发布评论'),
    );
    expect(submitBtn).toBeTruthy();
    await act(async () => {
      submitBtn!.click();
    });

    expect(submitHotspotCommentMock).toHaveBeenCalledWith(99, {
      nickname: undefined,
      email: undefined,
      content: '[🧪 复现反馈]\n> 论文在长序列下降低了 93% KV Cache\n\n实测验证无误',
    });

    await act(async () => {
      root.unmount();
    });
  });

  it('renders intent badges, verified Site Author badge, instant hot/latest sort, and permanent #comment-{id} anchor copy', async () => {
    getHotspotCommentsMock.mockResolvedValue([
      makeComment({
        id: 201,
        nickname: '科研小白',
        content: '[🔍 边界/勘误探讨]\n表 2 的 FLOPs 口径似乎忽略了 RoPE 投影',
        like_count: 2,
        created_at: '2026-12-19T12:00:00Z',
        is_admin_reply: false,
      }),
      makeComment({
        id: 202,
        nickname: '千禧',
        admin_display_name: '千禧',
        content: '[💡 补充视角]\n好眼力！已在正文脚注补充说明。',
        like_count: 42,
        created_at: '2026-12-18T09:00:00Z',
        is_admin_reply: true,
      }),
    ]);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(HotspotComments, {
          hotspotId: 99,
          hotspotTitle: 'DeepSeek MLA 架构实战剖析',
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Default sort is latest: #201 (Dec 19) before #202 (Dec 18)
    const getCardIds = () =>
      Array.from(host.querySelectorAll('[data-comment-id]')).map((el) =>
        Number(el.getAttribute('data-comment-id')),
      );
    expect(getCardIds()).toEqual([201, 202]);

    // 2. Switch to hot sort -> #202 (42 likes) jumps ahead of #201 (2 likes) instantly
    const hotBtn = host.querySelector('[data-sort-mode="hot"]') as HTMLButtonElement;
    expect(hotBtn).toBeTruthy();
    await act(async () => {
      hotBtn.click();
    });
    expect(getCardIds()).toEqual([202, 201]);

    // 3. Switch back to latest sort
    const latestBtn = host.querySelector('[data-sort-mode="latest"]') as HTMLButtonElement;
    await act(async () => {
      latestBtn.click();
    });
    expect(getCardIds()).toEqual([201, 202]);

    // 4. Verified Site Author badge + Intent badges + allowHtml=false
    const authorCard = host.querySelector('#comment-202') as HTMLElement;
    expect(authorCard).toBeTruthy();
    expect(authorCard.querySelector('[data-badge="site-author"]')?.textContent).toContain(
      '站长 · Author',
    );
    expect(authorCard.querySelector('[data-intent-badge="perspective"]')?.textContent).toContain(
      '补充视角',
    );

    const readerCard = host.querySelector('#comment-201') as HTMLElement;
    expect(readerCard.querySelector('[data-intent-badge="boundary"]')?.textContent).toContain(
      '边界/勘误探讨',
    );
    expect(readerCard.querySelector('[data-badge="site-author"]')).toBeNull();

    const mdNodes = Array.from(host.querySelectorAll('[data-testid="mock-markdown"]'));
    expect(mdNodes.length).toBe(2);
    for (const node of mdNodes) {
      expect(node.getAttribute('data-allow-html')).toBe('false');
    }
    expect(readerCard.querySelector('[data-testid="mock-markdown"]')?.textContent).toBe(
      '表 2 的 FLOPs 口径似乎忽略了 RoPE 投影',
    );

    // 5. Copy permanent anchor link #comment-202
    const copyAnchorBtn = host.querySelector('[data-copy-anchor="202"]') as HTMLButtonElement;
    expect(copyAnchorBtn).toBeTruthy();
    await act(async () => {
      copyAnchorBtn.click();
    });
    expect(copyToClipboardMock).toHaveBeenCalledTimes(1);
    expect(String(copyToClipboardMock.mock.calls[0][0])).toMatch(/#comment-202$/);
    expect(copyAnchorBtn.textContent).toContain('已复制锚点');

    await act(async () => {
      root.unmount();
    });
  });
});
