import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanMarkdownForSpeech,
  computeSpeechProgress,
  extractSpeechSegmentsFromElement,
  extractSpeechSegmentsFromMarkdown,
  getNextSpeechRate,
  pickPreferredVoice,
  SPEECH_RATES,
  SpeechPodcastController,
  splitIntoSpeechSegments,
} from '../utils/speechReader';
import {
  addDocNote,
  buildExportFilename,
  buildForumDiscussionUrl,
  buildObsidianMarkdown,
  clearDocNotes,
  DEFAULT_READER_PREFS,
  deleteDocNote,
  isLabRelevantTopic,
  READER_NOTES_STORAGE_KEY,
  READER_PREFS_STORAGE_KEY,
  readDocNotes,
  readReaderPrefs,
  resolveDisplayHotspotTags,
  updateDocNote,
  writeReaderPrefs,
} from '../utils/readerNotes';
import { getReaderThemeClasses } from '../components/ReaderStudioBar';

describe('speechReader Neural Web Speech TTS utilities', () => {
  it('strips frontmatter, fenced code, mermaid diagrams, LaTeX, images, and tables while preserving readable text', () => {
    const md = [
      '---',
      'title: GRPO 深入剖析',
      'tags: [RL, GRPO]',
      '---',
      '',
      '# 核心动机',
      '',
      '本文介绍 [DeepSeek-R1](https://example.com/r1) 的 **GRPO** 优化目标，消除价值网络显存开销。',
      '',
      '![架构图](https://example.com/fig.png)',
      '',
      '$$J_{GRPO}(\\theta) = \\mathbb{E}[\\min(r_t A_t, \\text{clip}(r_t) A_t)]$$',
      '',
      '公式中的组内优势 $A_i = \\frac{r_i - \\mu}{\\sigma}$ 无需 Critic 模型。',
      '',
      '```python',
      'def grpo_loss(logits, rewards):',
      '    return -(logits * rewards).mean()',
      '```',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[Prompt] --> B[Group Sample]',
      '```',
      '',
      '| 方法 | 显存 |',
      '| --- | --- |',
      '| PPO | 高 |',
      '| GRPO | 低 |',
      '',
      '> 结论：组内相对归一化大幅降低了强化学习后训练门槛。',
    ].join('\n');

    const cleaned = cleanMarkdownForSpeech(md);
    expect(cleaned).toContain('核心动机');
    expect(cleaned).toContain('DeepSeek-R1');
    expect(cleaned).toContain('GRPO');
    expect(cleaned).toContain('无需 Critic 模型');
    expect(cleaned).toContain('组内相对归一化大幅降低了强化学习后训练门槛');

    expect(cleaned).not.toContain('title: GRPO');
    expect(cleaned).not.toContain('def grpo_loss');
    expect(cleaned).not.toContain('flowchart LR');
    expect(cleaned).not.toContain('\\mathbb');
    expect(cleaned).not.toContain('\\frac');
    expect(cleaned).not.toContain('https://example.com');
    expect(cleaned).not.toContain('| PPO |');
  });

  it('splits long Chinese/English paragraphs along sentence boundaries within max length', () => {
    const longPara =
      '第一句讨论注意力机制的二次复杂度瓶颈。第二句引入 FlashAttention 的分块计算与片上 SRAM 重用策略！第三句对比 Prefill 与 Decode 两个阶段的算力与带宽瓶颈；第四句总结在长上下文场景下 KV Cache 压缩的重要性。';
    const segments = splitIntoSpeechSegments(longPara, 60);
    expect(segments.length).toBeGreaterThanOrEqual(3);
    segments.forEach((seg) => {
      expect(seg.length).toBeLessThanOrEqual(65);
    });
  });

  it('extracts readable segments from rendered DOM while skipping code blocks, KaTeX, Mermaid, and tables', () => {
    const container = document.createElement('section');
    container.innerHTML = `
      <h2>架构演进</h2>
      <p>我们采用 <code>MLA</code> 压缩 <code>KV Cache</code> 显存占用。<span class="katex">\\sum_{i=1}^n x_i</span></p>
      <pre><code>import torch\nprint(torch.cuda.is_available())</code></pre>
      <div data-mermaid="true"><svg><text>Mermaid Node</text></svg></div>
      <table><tr><td>Col1</td><td>Col2</td></tr></table>
      <div data-quote-ignore="true"><p>工具栏隐藏文本</p></div>
      <blockquote><p>实测吞吐提升显著。</p></blockquote>
    `;

    const segments = extractSpeechSegmentsFromElement(container, 'MLA 低秩压缩详解');
    expect(segments[0]).toBe('MLA 低秩压缩详解');
    expect(segments.join(' ')).toContain('MLA');
    expect(segments.join(' ')).toContain('KV Cache');
    expect(segments.join(' ')).toContain('实测吞吐提升显著');
    expect(segments.join(' ')).not.toContain('import torch');
    expect(segments.join(' ')).not.toContain('Mermaid Node');
    expect(segments.join(' ')).not.toContain('Col1');
    expect(segments.join(' ')).not.toContain('工具栏隐藏文本');
    expect(segments.join(' ')).not.toContain('\\sum');
  });

  it('prefers natural Chinese neural voices over generic voices', () => {
    const voices = [
      { name: 'Google US English', lang: 'en-US' },
      { name: 'Microsoft Huihui - Chinese', lang: 'zh-CN' },
      { name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN' },
      { name: 'Tingting', lang: 'zh-CN' },
    ];
    const picked = pickPreferredVoice(voices);
    expect(picked?.name).toContain('Xiaoxiao');
  });

  it('cycles rates, computes progress, and cleans up speechSynthesis on destroy()', () => {
    expect(SPEECH_RATES).toEqual([1.0, 1.25, 1.5, 1.75]);
    expect(getNextSpeechRate(1.0)).toBe(1.25);
    expect(getNextSpeechRate(1.75)).toBe(1.0);
    expect(computeSpeechProgress(0, 4, 'idle')).toBe(0);
    expect(computeSpeechProgress(0, 4, 'playing')).toBe(25);
    expect(computeSpeechProgress(3, 4, 'playing')).toBe(100);

    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    const getVoicesMock = vi.fn(() => [
      { name: 'Microsoft Xiaoxiao Online (Natural)', lang: 'zh-CN' } as SpeechSynthesisVoice,
    ]);

    class MockUtterance {
      text: string;
      rate = 1;
      lang = 'zh-CN';
      voice: SpeechSynthesisVoice | null = null;
      onend: (() => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    const originalSynth = window.speechSynthesis;
    const originalUtterance = window.SpeechSynthesisUtterance;

    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: speakMock,
        cancel: cancelMock,
        getVoices: getVoicesMock,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: MockUtterance,
    });

    try {
      const ctrl = new SpeechPodcastController();
      const segments = extractSpeechSegmentsFromMarkdown('第一段内容。\n\n第二段内容。', '播客测试');
      ctrl.setSegments(segments);
      expect(ctrl.getSnapshot().totalSegments).toBe(3);

      ctrl.play();
      expect(ctrl.getSnapshot().status).toBe('playing');
      expect(speakMock).toHaveBeenCalledTimes(1);

      ctrl.next();
      expect(ctrl.getSnapshot().currentIndex).toBe(1);
      expect(ctrl.getSnapshot().progressPercent).toBe(67);

      ctrl.cycleRate();
      expect(ctrl.getSnapshot().rate).toBe(1.25);

      ctrl.pause();
      expect(ctrl.getSnapshot().status).toBe('paused');

      ctrl.prev();
      expect(ctrl.getSnapshot().currentIndex).toBe(0);

      const cancelBeforeDestroy = cancelMock.mock.calls.length;
      ctrl.destroy();
      expect(cancelMock.mock.calls.length).toBeGreaterThan(cancelBeforeDestroy);
      expect(ctrl.getSnapshot().status).toBe('idle');
    } finally {
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: originalSynth,
      });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        configurable: true,
        value: originalUtterance,
      });
    }
  });
});

describe('readerNotes preferences, local notebook, Obsidian export, and hotspot tags', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('persists reader typography/paper preferences and recovers from corrupted storage', () => {
    expect(readReaderPrefs()).toEqual(DEFAULT_READER_PREFS);

    writeReaderPrefs({ fontSize: 'large', paperTheme: 'sepia' });
    expect(readReaderPrefs()).toEqual({ fontSize: 'large', paperTheme: 'sepia' });

    localStorage.setItem(READER_PREFS_STORAGE_KEY, '{broken');
    expect(readReaderPrefs()).toEqual(DEFAULT_READER_PREFS);

    const sepiaClasses = getReaderThemeClasses({ fontSize: 'comfortable', paperTheme: 'sepia' });
    expect(sepiaClasses.pageBgClass).toContain('#efe6d2');
    expect(sepiaClasses.proseSizeClass).toContain('1.95');

    const oledClasses = getReaderThemeClasses({ fontSize: 'large', paperTheme: 'oled' });
    expect(oledClasses.pageBgClass).toContain('bg-black');
    expect(oledClasses.proseThemeClass).toContain('prose-invert');
  });

  it('manages per-document notes and quote bookmarks independently across articles and hotspots', () => {
    const afterNote = addDocNote('hotspot', 1370, {
      kind: 'note',
      content: 'Muon 正交化更新步长对 Transformer 矩阵层收敛更快。',
      heading: '数学推导',
    });
    expect(afterNote).toHaveLength(1);

    const afterQuote = addDocNote('hotspot', 1370, {
      kind: 'quote',
      quote: 'Newton-Schulz 迭代仅需 5 步即可在 BF16 下稳定近似正交投影。',
      content: '可尝试复现于 1B 模型。',
      heading: '工程细节',
    });
    expect(afterQuote).toHaveLength(2);
    expect(readDocNotes('article', 1370)).toEqual([]);

    const noteId = afterNote[0].id;
    const afterUpdate = updateDocNote('hotspot', 1370, noteId, '已补充梯度裁剪对比实验。');
    expect(afterUpdate.find((n) => n.id === noteId)?.content).toBe('已补充梯度裁剪对比实验。');

    const afterDelete = deleteDocNote('hotspot', 1370, noteId);
    expect(afterDelete).toHaveLength(1);

    clearDocNotes('hotspot', 1370);
    expect(readDocNotes('hotspot', 1370)).toEqual([]);

    localStorage.setItem(READER_NOTES_STORAGE_KEY, 'not-json');
    expect(readDocNotes('hotspot', 1370)).toEqual([]);
  });

  it('exports Obsidian/Notion Markdown with valid YAML frontmatter, quotes, and notes', () => {
    const notes = [
      {
        id: 'q1',
        kind: 'quote' as const,
        quote: '快权重记忆通过内循环测试时梯度更新替代静态注意力。',
        content: '对比 TTT-Linear 与 Titans 记忆模块。',
        heading: '快权重机制',
        createdAt: '2026-12-19T12:00:00.000Z',
        updatedAt: '2026-12-19T12:00:00.000Z',
      },
      {
        id: 'n1',
        kind: 'note' as const,
        content: '推理阶段单 token 延迟保持 O(1)，适合超长上下文。',
        heading: '复杂度分析',
        createdAt: '2026-12-19T12:05:00.000Z',
        updatedAt: '2026-12-19T12:05:00.000Z',
      },
    ];

    const md = buildObsidianMarkdown(
      {
        title: '快权重"记忆"架构解析',
        docType: 'hotspot',
        docId: 1370,
        url: 'https://blog.qianxi7988.me/hotspots/1370',
        category: 'AI模型',
        tags: ['快权重', '长上下文', '#快权重'],
        summary: '拆解测试时训练与快权重记忆的统一视角。',
        exportedAt: '2026-12-19T12:10:00.000Z',
      },
      notes,
    );

    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toContain('title: "快权重\\"记忆\\"架构解析"');
    expect(md).toContain('source_url: "https://blog.qianxi7988.me/hotspots/1370"');
    expect(md).toContain('note_count: 2');
    expect(md).toContain('  - "快权重"');
    expect(md).toContain('  - "长上下文"');
    expect(md).toContain('> [!quote]');
    expect(md).toContain('快权重记忆通过内循环测试时梯度更新替代静态注意力');
    expect(md).toContain('## 个人推导与随文批注');
    expect(md).toContain('推理阶段单 token 延迟保持 O(1)');

    const filename = buildExportFilename('FlashAttention-4 深入剖析', 'article', 136);
    expect(filename).toMatch(/^notes-article-136-.*\.md$/);
  });

  it('merges hotspot tags cleanly, drops bare AI/placeholders, detects lab relevance, and builds forum URL', () => {
    expect(
      resolveDisplayHotspotTags({
        tags: ['AI', 'KV-Cache', '无标签'],
        topic_tag: '推理与部署',
        primary_category: 'AI基础设施',
      }),
    ).toEqual(['KV-Cache', '推理与部署']);

    // Stale static JSON fallback with empty tags array still yields meaningful clickable chips
    expect(
      resolveDisplayHotspotTags({
        tags: [],
        topic_tag: '研究论文',
        primary_category: 'AI模型',
        key_points_json: { tags: ['#Speculative-Decoding', '研究论文'] },
      }),
    ).toEqual(['Speculative-Decoding', '研究论文']);

    expect(
      resolveDisplayHotspotTags({
        tags: [],
        topic_tag: null,
        primary_category: 'AI模型',
      }),
    ).toEqual(['AI模型']);

    expect(
      isLabRelevantTopic({
        title: 'GRPO 与 Muon 优化器在推理模型后训练中的协同效应',
        category: 'AI模型',
      }),
    ).toBe(true);

    expect(
      isLabRelevantTopic({
        title: '个人年度摄影与旅行随笔',
        category: '生活',
      }),
    ).toBe(false);

    const forumUrl = buildForumDiscussionUrl('hotspot', 1370, '快权重记忆架构解析');
    expect(forumUrl).toContain('/forum/new?');
    expect(forumUrl).toContain('ref_type=hotspot');
    expect(forumUrl).toContain('ref_id=1370');
    expect(forumUrl).toContain('ref_title=');
  });
});
