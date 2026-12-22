import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import SeriesCollections, {
  BookshelfApiResponse,
  MonographSyllabusResponse,
  MonographVolume,
  buildMonographEbookFilename,
  compileMonographOfflineEbookHtml,
  computeMonographProgress,
  escapeHtml,
  resolveSmartResumeTarget,
  safeReadReadingPositions,
  sanitizeEbookHref,
} from '../pages/SeriesCollections';
import { LEARNING_PROGRESS_STORAGE_KEY } from '../utils/learningProgress';
import { READING_POS_STORAGE_KEY, saveReadingPosition } from '../utils/readingPosition';
import { ROADMAP_EXTRA_PROGRESS_KEY } from '../utils/studyCalendar';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeSampleBookshelf(): BookshelfApiResponse {
  const rlBook: MonographVolume = {
    id: 'monograph-rl-foundations',
    volume_number: 1,
    volume_code: 'VOL. 01',
    edition_code: 'DEVLOG PRESS · MONOGRAPH I',
    kind: 'original',
    series_key: null,
    title: '强化学习数学基石与大模型后训练',
    english_title: 'Mathematical Foundations of Reinforcement Learning & LLM Post-Training',
    subtitle: '从马尔可夫决策、贝尔曼方程到 PPO→GRPO 与 DPO 完整推导',
    description: '站长原创强化学习系列完整数字专著。',
    discipline: 'Reinforcement Learning',
    accent: 'violet',
    cover_motif: 'lattice',
    difficulty: '入门 → 硬核',
    deck_track: 'rl-combo',
    roadmap_id: 'rl-post-training-mastery',
    chapter_count: 3,
    planned_chapters: 3,
    total_words: 17400,
    total_words_label: '1.7 万字',
    total_read_minutes: 42,
    total_estimated_hours: 0.7,
    avg_review_score: null,
    chapters: [
      {
        chapter_id: 'article:101',
        entity_id: 101,
        kind: 'article',
        chapter_number: 1,
        lesson_index: 1,
        title: '【强化学习】1 马尔可夫决策过程与贝尔曼最优方程',
        slug: 'rl-01',
        summary: 'MDP 五元组与状态价值迭代基础推导。',
        url: '/articles/101',
        category: '强化学习',
        tags: ['强化学习', '贝尔曼方程'],
        word_count: 5400,
        read_time_minutes: 14,
        difficulty_level: 'intermediate',
        review_score: null,
        view_count: 3100,
        like_count: 112,
        series_key: null,
        progress_key: 'article:101',
        published_at: '2026-10-01T00:00:00Z',
      },
      {
        chapter_id: 'article:102',
        entity_id: 102,
        kind: 'article',
        chapter_number: 2,
        lesson_index: 2,
        title: '【强化学习】4 时序差分与 Q-Learning 采样估计',
        slug: 'rl-04',
        summary: 'TD(0) 自举与 SARSA 收敛性质对比。',
        url: '/articles/102',
        category: '强化学习',
        tags: ['TD', 'Q-Learning'],
        word_count: 5800,
        read_time_minutes: 14,
        difficulty_level: 'intermediate',
        review_score: null,
        view_count: 2200,
        like_count: 85,
        series_key: null,
        progress_key: 'article:102',
        published_at: '2026-10-15T00:00:00Z',
      },
      {
        chapter_id: 'article:103',
        entity_id: 103,
        kind: 'article',
        chapter_number: 3,
        lesson_index: 3,
        title: '【强化学习】11 从 PPO 到 GRPO 与 DPO 后训练演进',
        slug: 'rl-11',
        summary: '组内相对优势替代 Critic 与闭式偏好优化。',
        url: '/articles/103',
        category: '强化学习',
        tags: ['GRPO', 'PPO', 'DPO'],
        word_count: 6200,
        read_time_minutes: 14,
        difficulty_level: 'advanced',
        review_score: null,
        view_count: 2800,
        like_count: 98,
        series_key: null,
        progress_key: 'article:103',
        published_at: '2026-11-12T00:00:00Z',
      },
    ],
  };

  const embodiedBook: MonographVolume = {
    id: 'curriculum-embodied-zero-to-vla',
    volume_number: 5,
    volume_code: 'VOL. 05',
    edition_code: 'CURRICULUM SERIES · TRACK I',
    kind: 'curriculum',
    series_key: 'embodied-zero-to-vla',
    title: '具身智能与机器人从零入门',
    english_title: 'Embodied Intelligence & Robotics: Zero to VLA',
    subtitle: '零机器人基础直通 VLA 与物理世界模型',
    description: '12 讲系统化具身智能专栏。',
    discipline: 'Embodied AI & VLA',
    accent: 'rose',
    cover_motif: 'rings',
    difficulty: '零基础 → 进阶',
    deck_track: 'embodied-zero-to-vla',
    roadmap_id: 'embodied-zero-to-vla-path',
    chapter_count: 2,
    planned_chapters: 12,
    total_words: 12600,
    total_words_label: '1.3 万字',
    total_read_minutes: 28,
    total_estimated_hours: 0.5,
    avg_review_score: 95.0,
    chapters: [
      {
        chapter_id: 'hotspot:501',
        entity_id: 501,
        kind: 'hotspot',
        chapter_number: 1,
        lesson_index: 1,
        title: '具身智能到底在做什么：感知-规划-控制 10Hz 闭环',
        slug: 'emb-01',
        summary: '从端起水杯拆解物理世界不可逆控制闭环。',
        url: '/hotspots/501',
        category: 'AI模型',
        tags: ['具身智能', 'VLA'],
        word_count: 6400,
        read_time_minutes: 14,
        difficulty_level: 'beginner',
        review_score: 96,
        view_count: null,
        like_count: null,
        series_key: 'embodied-zero-to-vla',
        progress_key: 'embodied-zero-to-vla:1',
        published_at: '2026-12-10T00:00:00Z',
      },
      {
        chapter_id: 'hotspot:502',
        entity_id: 502,
        kind: 'hotspot',
        chapter_number: 2,
        lesson_index: 2,
        title: '机器人如何感知世界：RGB-D 相机与 6-DoF 观测向量',
        slug: 'emb-02',
        summary: '6-DoF 末端位姿与视觉力矩融合手算。',
        url: '/hotspots/502',
        category: 'AI模型',
        tags: ['具身智能', '6-DoF'],
        word_count: 6200,
        read_time_minutes: 14,
        difficulty_level: 'beginner',
        review_score: 94,
        view_count: null,
        like_count: null,
        series_key: 'embodied-zero-to-vla',
        progress_key: 'embodied-zero-to-vla:2',
        published_at: '2026-12-11T00:00:00Z',
      },
    ],
  };

  return {
    summary: {
      total_monographs: 2,
      original_monographs: 1,
      curriculum_monographs: 1,
      total_chapters: 5,
      original_chapter_count: 3,
      curriculum_published_count: 2,
      curriculum_planned_count: 56,
      total_words: 30000,
      total_words_label: '3.0 万字',
      total_read_minutes: 70,
      total_estimated_hours: 1.2,
    },
    monographs: [rlBook, embodiedBook],
    generated_at: '2026-12-19T18:00:00Z',
  };
}

function makeSampleSyllabus(): MonographSyllabusResponse {
  const { chapters: _omit, ...monographMeta } = makeSampleBookshelf().monographs[0];
  return {
    monograph: monographMeta,
    syllabus_stats: {
      chapter_count: 2,
      planned_chapters: 2,
      total_words: 11200,
      total_words_label: '1.1 万字',
      total_read_minutes: 28,
      total_estimated_hours: 0.5,
      enriched_chapters: 1,
      total_insights: 4,
      total_feynman_questions: 3,
      top_tags: ['强化学习', '贝尔曼方程', 'GRPO'],
    },
    chapters: [
      {
        chapter_id: 'article:101',
        entity_id: 101,
        kind: 'article',
        chapter_number: 1,
        lesson_index: 1,
        title: '【强化学习】1 马尔可夫决策过程与贝尔曼最优方程',
        slug: 'rl-01',
        url: '/articles/101',
        category: '强化学习',
        tags: ['强化学习', '贝尔曼方程'],
        word_count: 5400,
        word_count_label: '5,400 字',
        read_time_minutes: 14,
        difficulty_level: 'intermediate',
        review_score: null,
        series_key: null,
        progress_key: 'article:101',
        published_at: '2026-10-01T00:00:00Z',
        executive_summary: '通过压缩映射定理证明贝尔曼最优算子存在唯一不动点。',
        key_insights: [
          'MDP 五元组刻画马尔可夫环境动力学',
          '折扣因子 gamma < 1 保证贝尔曼最优算子为压缩映射',
        ],
        feynman_questions: ['为什么折扣因子 gamma < 1 是压缩映射的充分条件？'],
        intro_source: 'ai_intro',
        questions_source: 'ai_intro',
        learning_goal: '掌握贝尔曼最优方程与价值迭代收敛证明',
      },
      {
        chapter_id: 'article:102',
        entity_id: 102,
        kind: 'article',
        chapter_number: 2,
        lesson_index: 2,
        title: '【强化学习】4 时序差分与 Q-Learning 采样估计',
        slug: 'rl-04',
        url: '/articles/102',
        category: '强化学习',
        tags: ['TD', 'Q-Learning'],
        word_count: 5800,
        word_count_label: '5,800 字',
        read_time_minutes: 14,
        difficulty_level: 'intermediate',
        review_score: 95,
        series_key: null,
        progress_key: 'article:102',
        published_at: '2026-10-15T00:00:00Z',
        executive_summary: 'TD(0) 利用单步自举在无模型环境下在线更新状态价值。',
        key_insights: [
          'TD 误差平衡了蒙特卡洛高方差与动态规划需模型的痛点',
          'Off-policy Q-Learning 在探索与目标策略分离时易出现过估计偏差',
        ],
        feynman_questions: [
          'SARSA 与 Q-Learning 在悬崖行走环境中为何学出不同策略？',
          '如何利用 Double Q-Learning 缓解最大化算子带来的正偏差？',
        ],
        intro_source: 'summary',
        questions_source: 'generated',
        learning_goal: null,
      },
    ],
    generated_at: '2026-12-19T18:00:00Z',
  };
}

describe('Wave 15 Monograph Progress, Smart Resume & Corrupt JSON Resilience', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('computes progress, prioritizes in-progress reading history, and locates first unread chapter', () => {
    const { monographs } = makeSampleBookshelf();
    const [rlBook, embBook] = monographs;

    // 1. Fresh state -> starts at chapter 1
    const t0 = resolveSmartResumeTarget(rlBook, new Set(), new Set(), []);
    expect(t0?.chapter.chapter_id).toBe('article:101');
    expect(t0?.reason).toBe('next-unread');
    expect(t0?.label).toContain('第 1 章');

    // 2. Complete chapter 1 -> next unread automatically advances to chapter 2
    const extraAfterCh1 = new Set(['article:101']);
    const prog1 = computeMonographProgress(rlBook, new Set(), extraAfterCh1);
    expect(prog1).toEqual({ completed: 1, total: 3, percent: 33 });
    const t1 = resolveSmartResumeTarget(rlBook, new Set(), extraAfterCh1, []);
    expect(t1?.chapter.chapter_id).toBe('article:102');
    expect(t1?.reason).toBe('next-unread');
    expect(t1?.label).toContain('继续研读下一讲');

    // 3. In-progress reading history on chapter 3 (newer) takes priority over unread chapter 2
    saveReadingPosition('article:103', 62, { scrollY: 1800, now: 2000 });
    saveReadingPosition('article:101', 45, { scrollY: 900, now: 3000 }); // already completed -> must be ignored!
    const positions = safeReadReadingPositions();
    const tInProgress = resolveSmartResumeTarget(rlBook, new Set(), extraAfterCh1, positions);
    expect(tInProgress?.chapter.chapter_id).toBe('article:103');
    expect(tInProgress?.reason).toBe('in-progress');
    expect(tInProgress?.scrollPercent).toBe(62);
    expect(tInProgress?.label).toContain('62%');

    // 4. Curriculum book progress via learningProgress.ts keys
    const currAfterL1 = new Set(['embodied-zero-to-vla:1']);
    const embProg = computeMonographProgress(embBook, currAfterL1, new Set());
    expect(embProg).toEqual({ completed: 1, total: 2, percent: 50 });
    const embNext = resolveSmartResumeTarget(embBook, currAfterL1, new Set(), []);
    expect(embNext?.chapter.chapter_id).toBe('hotspot:502');
    expect(embNext?.chapter.url).toBe('/hotspots/502');
    expect(embNext?.label).toContain('第 2 讲');

    // 5. All chapters completed -> review mode pointing back to chapter 1
    const currAllDone = new Set(['embodied-zero-to-vla:1', 'embodied-zero-to-vla:2']);
    const embDone = resolveSmartResumeTarget(embBook, currAllDone, new Set(), []);
    expect(embDone?.reason).toBe('review');
    expect(embDone?.chapter.chapter_id).toBe('hotspot:501');
  });

  it('gracefully tolerates corrupted JSON in localStorage without throwing', () => {
    localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, '{corrupt::json');
    localStorage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, 'not-an-array');
    localStorage.setItem(READING_POS_STORAGE_KEY, '<<<broken>>>');

    expect(() => safeReadReadingPositions()).not.toThrow();
    expect(safeReadReadingPositions()).toEqual([]);
  });
});

describe('Wave 15 Offline Academic Ebook (.html) Compiler & 100% XSS Sanitization', () => {
  it('escapes all HTML special characters and blocks dangerous URL schemes', () => {
    expect(escapeHtml(`<script>alert("x&'y\`")</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&amp;&#39;y&#96;&quot;)&lt;/script&gt;',
    );

    expect(sanitizeEbookHref('/articles/101', 'https://blog.qianxi7988.me')).toBe(
      'https://blog.qianxi7988.me/articles/101',
    );
    expect(sanitizeEbookHref('https://arxiv.org/abs/2610.22588', 'https://blog.qianxi7988.me')).toBe(
      'https://arxiv.org/abs/2610.22588',
    );
    expect(sanitizeEbookHref('javascript:alert(1)', 'https://blog.qianxi7988.me')).toBe('#');
    expect(sanitizeEbookHref('  JaVaScRiPt:alert(2)', 'https://blog.qianxi7988.me')).toBe('#');
    expect(sanitizeEbookHref('data:text/html,<script>alert(3)</script>', 'https://blog.qianxi7988.me')).toBe('#');
    expect(sanitizeEbookHref('//evil.example.com/phish', 'https://blog.qianxi7988.me')).toBe('#');
  });

  it('compiles self-contained print-ready HTML ebook with 100% escaped XSS payloads and zero scripts', () => {
    const filename = buildMonographEbookFilename({
      volume_code: 'VOL. 01',
      title: '强化学习:数学/基石<script>',
    });
    expect(filename).toBe('VOL01-强化学习-数学-基石-script-离线学术电子书.html');
    expect(filename.endsWith('.html')).toBe(true);

    const maliciousSyllabus = makeSampleSyllabus();
    maliciousSyllabus.monograph.title = `RL 专著 <script>alert('title')</script>`;
    maliciousSyllabus.monograph.subtitle = `<img src=x onerror="alert('sub')">`;
    maliciousSyllabus.monograph.description = `</style><script>alert('desc')</script>`;
    maliciousSyllabus.syllabus_stats.top_tags = [`"><svg onload=alert('tag')>`, `RL&PPO`];
    maliciousSyllabus.chapters[0].title = `第1章 <img src=x onerror=alert(1)> & <script>evil()</script>`;
    maliciousSyllabus.chapters[0].executive_summary = `摘要含 <iframe src="javascript:alert(2)"></iframe>`;
    maliciousSyllabus.chapters[0].key_insights = [`洞见 <svg/onload=alert(3)>`];
    maliciousSyllabus.chapters[0].feynman_questions = [`问题 ' onclick="alert(4)"`];
    maliciousSyllabus.chapters[0].tags = [`<script>tag</script>`];
    maliciousSyllabus.chapters[0].url = `javascript:alert('xss-link')`;

    const html = compileMonographOfflineEbookHtml(maliciousSyllabus, {
      siteOrigin: 'https://blog.qianxi7988.me',
      extraKeys: new Set(['article:101']),
      checkedQuestionIds: new Set(['article:101::q0']),
      exportedAt: '2026-12-19T18:30:00Z',
    });

    // Valid standalone HTML5 with @media print PDF layout
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<meta charset="UTF-8" />');
    expect(html).toContain('@media print');
    expect(html).toContain('@page { size: A4;');
    expect(html).toContain('page-break-after: always');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('.no-print { display: none !important; }');

    // Zero raw script/iframe/svg/img tags, zero dangerous href/src protocols, zero inline event handlers
    expect(html.toLowerCase()).not.toContain('<script');
    expect(html.toLowerCase()).not.toContain('<iframe');
    expect(html.toLowerCase()).not.toContain('<svg');
    expect(html.toLowerCase()).not.toContain('<img');
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']\s*(?:javascript|data|vbscript):/i);

    // Parse compiled HTML with real DOMParser to guarantee zero executable XSS elements or attributes
    const parsedDoc = new DOMParser().parseFromString(html, 'text/html');
    expect(parsedDoc.querySelectorAll('script, iframe, svg, img, object, embed').length).toBe(0);
    const allElements = Array.from(parsedDoc.querySelectorAll('*'));
    for (const el of allElements) {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.name.toLowerCase().startsWith('on')).toBe(false);
        if (attr.name.toLowerCase() === 'href' || attr.name.toLowerCase() === 'src') {
          expect(attr.value.trim().toLowerCase()).not.toMatch(/^(?:javascript|data|vbscript):/);
        }
      }
    }

    // Escaped content preserved faithfully for display
    expect(html).toContain('&lt;script&gt;alert(&#39;title&#39;)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(&#39;sub&#39;)&quot;&gt;');
    expect(html).toContain('&lt;/style&gt;&lt;script&gt;alert(&#39;desc&#39;)&lt;/script&gt;');
    expect(html).toContain('&quot;&gt;&lt;svg onload=alert(&#39;tag&#39;)&gt;');
    expect(html).toContain('RL&amp;PPO');
    expect(html).toContain('href="#"');
    expect(html).toContain('全书费曼终极自检清单');
  });
});

describe('Wave 15 SeriesCollections.tsx DOM Integration & Zero-Alert / React #310 Guards', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    host.remove();
  });

  it('renders progress ring, smart resume link on card, and compiles offline .html ebook on click', async () => {
    const bookshelfResp = makeSampleBookshelf();
    const syllabusResp = makeSampleSyllabus();

    // Pre-mark chapter 1 of RL book as completed + corrupt reading pos ignored after valid test
    localStorage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, JSON.stringify(['article:101']));
    localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, JSON.stringify(['embodied-zero-to-vla:1']));

    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/collections/bookshelf') {
        return { data: bookshelfResp } as never;
      }
      if (url === '/collections/bookshelf/monograph-rl-foundations/syllabus') {
        return { data: syllabusResp } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const createdBlobs: Blob[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:mock-offline-ebook';
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();

    let downloadedName = '';
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        vi.spyOn(el as HTMLAnchorElement, 'click').mockImplementation(() => {
          downloadedName = (el as HTMLAnchorElement).download;
        });
      }
      return el;
    }) as typeof document.createElement);

    try {
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/collections'] },
            React.createElement(ToastProvider, null, React.createElement(SeriesCollections)),
          ),
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      // 1. Progress ring & "已研读 X / N 章 (Y%)" displayed on card
      const rlProgressText = host.querySelector(
        '[data-monograph-progress-text="monograph-rl-foundations"]',
      );
      expect(rlProgressText?.textContent).toContain('已研读 1 / 3 章 (33%)');

      const embProgressText = host.querySelector(
        '[data-monograph-progress-text="curriculum-embodied-zero-to-vla"]',
      );
      expect(embProgressText?.textContent).toContain('已研读 1 / 2 章 (50%)');

      const progressRings = host.querySelectorAll('[role="progressbar"]');
      expect(progressRings.length).toBeGreaterThanOrEqual(2);

      // 2. Smart resume link on each card targets first unread chapter
      const rlResumeLink = host.querySelector(
        '[data-resume-monograph="monograph-rl-foundations"]',
      ) as HTMLAnchorElement;
      expect(rlResumeLink).not.toBeNull();
      expect(rlResumeLink.getAttribute('href')).toBe('/articles/102');
      expect(rlResumeLink.textContent).toContain('继续研读下一讲');

      const embResumeLink = host.querySelector(
        '[data-resume-monograph="curriculum-embodied-zero-to-vla"]',
      ) as HTMLAnchorElement;
      expect(embResumeLink).not.toBeNull();
      expect(embResumeLink.getAttribute('href')).toBe('/hotspots/502');

      // 3. Click card "电子书 .html" button -> fetches syllabus & downloads standalone HTML ebook
      const cardCompileBtn = host.querySelector(
        '[data-compile-ebook="monograph-rl-foundations"]',
      ) as HTMLButtonElement;
      expect(cardCompileBtn).not.toBeNull();

      await act(async () => {
        cardCompileBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(downloadedName).toBe('VOL01-强化学习数学基石与大模型后训练-离线学术电子书.html');
      expect(createdBlobs.length).toBe(1);
      expect(createdBlobs[0].type).toContain('text/html');

      const htmlText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(createdBlobs[0]);
      });
      expect(htmlText).toContain('<!DOCTYPE html>');
      expect(htmlText).toContain('《强化学习数学基石与大模型后训练》');
      expect(htmlText).toContain('@media print');
      expect(htmlText).toContain('压缩映射定理');

      // 4. Open drawer & click drawer compile button -> reuses cached syllabus (still 1 API call)
      const openBtn = host.querySelector(
        '[data-open-monograph="monograph-rl-foundations"]',
      ) as HTMLButtonElement;
      await act(async () => {
        openBtn.click();
      });
      const drawerCompileBtn = host.querySelector(
        '[data-testid="drawer-compile-ebook-html"]',
      ) as HTMLButtonElement;
      expect(drawerCompileBtn).not.toBeNull();
      await act(async () => {
        drawerCompileBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(createdBlobs.length).toBe(2);
      const syllabusCalls = getSpy.mock.calls.filter(
        ([url]) => url === '/collections/bookshelf/monograph-rl-foundations/syllabus',
      );
      expect(syllabusCalls).toHaveLength(1);

      await act(async () => {
        root.unmount();
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('renders collapsible Phase 2-4 upcoming monographs preview section when upcoming_monographs is non-empty', async () => {
    const bookshelfResp = makeSampleBookshelf();
    bookshelfResp.summary.total_curriculum_tracks = 20;
    bookshelfResp.summary.total_planned_lessons = 236;
    bookshelfResp.summary.upcoming_count = 1;
    bookshelfResp.upcoming_monographs = [
      {
        id: 'curriculum-gpu-kernel-triton',
        volume_number: 101,
        volume_code: 'PLAN · 二期',
        edition_code: 'CURRICULUM SERIES · PHASE II · TRACK VI',
        kind: 'curriculum',
        phase: 'phase2',
        phase_label: '二期',
        series_key: 'gpu-kernel-triton',
        title: 'GPU 体系结构与 Triton/CUDA 内核实战',
        english_title: 'GPU Architecture & Triton/CUDA Kernel Engineering',
        subtitle: '从 Warp 执行、Roofline 访存账到 FlashAttention、FP8 融合算子与 Nsight 调优',
        description: '二期 GPU 内核专栏。',
        discipline: 'GPU Kernels & Systems',
        accent: 'cyan',
        cover_motif: 'matrix',
        difficulty: '进阶 → 硬核',
        deck_track: 'gpu-kernel-triton',
        roadmap_id: 'attention-inference-engine',
        chapter_count: 0,
        planned_chapters: 12,
        total_words: 0,
        total_words_label: '0 字',
        total_read_minutes: 0,
        total_estimated_hours: 0,
        avg_review_score: null,
        chapters: [],
      },
    ];

    vi.spyOn(api, 'get').mockResolvedValue({ data: bookshelfResp } as never);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/collections'] },
          React.createElement(ToastProvider, null, React.createElement(SeriesCollections)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const toggleBtn = host.querySelector(
      '[data-testid="toggle-upcoming-monographs"]',
    ) as HTMLButtonElement | null;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn?.textContent).toContain('二~四期筹备预告书单');
    expect(host.querySelector('[data-testid="upcoming-monographs-grid"]')).toBeNull();

    await act(async () => {
      toggleBtn!.click();
    });
    expect(host.querySelector('[data-testid="upcoming-monographs-grid"]')).not.toBeNull();
    expect(host.querySelector('[data-upcoming-monograph="curriculum-gpu-kernel-triton"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('enforces React #310 hook ordering and zero alert()/confirm()/prompt() in SeriesCollections.tsx', () => {
    const fullPath = path.join(FRONTEND_ROOT, 'pages/SeriesCollections.tsx');
    const src = fs.readFileSync(fullPath, 'utf-8');

    // Zero native browser dialogs (alert / confirm / prompt)
    expect(src).not.toMatch(/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/);

    // React Error #310 guard: zero hooks after first early return
    const lines = src.split(/\r?\n/);
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SearchParams)\s*(?:<[^>]*>)?\s*\(/;
    const mainCompStart = lines.findIndex((line) =>
      /^const\s+SeriesCollections\s*:\s*React\.FC/.test(line),
    );
    expect(mainCompStart).toBeGreaterThanOrEqual(0);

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
          `React #310 violation at SeriesCollections.tsx:${i + 1}: ${line.trim()} after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});
