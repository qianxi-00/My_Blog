// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/articles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/articles')>();
  return {
    ...actual,
    getSeriesArticles: vi.fn(),
    prefetchArticleDetail: vi.fn(),
  };
});

import {
  type ArticleSeriesItem,
  getSeriesArticles,
} from '../api/articles';
import type { SeriesInfo } from '../api/hotspots';
import HotspotSeriesDirectory, {
  buildCurriculumExamUrl,
  computeHotspotSeriesStudyStats,
  filterHotspotSeriesLessons,
  resolveCurriculumExamTrack,
} from '../components/HotspotSeriesDirectory';
import SeriesDirectory, {
  computeArticleSeriesStudyStats,
  filterArticleSeriesItems,
  readArticleReadSignals,
} from '../components/SeriesDirectory';
import {
  RECENT_VISITS_KEY,
  recordRecentVisit,
} from '../utils/commandHistory';
import {
  CORE_TRACK_IDS,
  CURRICULUM_CERTS_STORAGE_KEY,
  saveCurriculumCert,
  type CurriculumCertificateRecord,
} from '../utils/examEngine';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  setLessonCompleted,
} from '../utils/learningProgress';
import {
  READING_POS_STORAGE_KEY,
  saveReadingPosition,
} from '../utils/readingPosition';
import {
  ROADMAP_EXTRA_PROGRESS_KEY,
  toggleRoadmapNodeCompleted,
} from '../utils/studyCalendar';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);
const GUARDED_HOOKS = new Set([
  'useToast',
  'useState',
  'useEffect',
  'useCallback',
  'useMemo',
  'useRef',
  'useLayoutEffect',
  'useReducer',
  'useContext',
  'useInRouterContext',
  'useNavigate',
]);

function scanForNativeAlertCalls(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isAlertCallee = (expr: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
      return isAlertCallee(expr.expression);
    }
    if (ts.isIdentifier(expr) && expr.text === 'alert') return true;
    if (
      ts.isPropertyAccessExpression(expr) &&
      expr.name.text === 'alert' &&
      ts.isIdentifier(expr.expression) &&
      ALERT_RECEIVERS.has(expr.expression.text)
    ) {
      return true;
    }
    if (
      ts.isElementAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      ALERT_RECEIVERS.has(expr.expression.text) &&
      ts.isStringLiteralLike(expr.argumentExpression) &&
      expr.argumentExpression.text === 'alert'
    ) {
      return true;
    }
    return false;
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isAlertCallee(node.expression)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      violations.push(`${fileLabel}:${line + 1} ${node.getText(sf)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function findHooksAfterEarlyReturn(fileLabel: string, source: string, componentName: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isHookCall = (node: ts.Node): string | null => {
    if (!ts.isCallExpression(node)) return null;
    if (ts.isIdentifier(node.expression) && GUARDED_HOOKS.has(node.expression.text)) {
      return node.expression.text;
    }
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'React' &&
      GUARDED_HOOKS.has(node.expression.name.text)
    ) {
      return `React.${node.expression.name.text}`;
    }
    return null;
  };

  const containsReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const checkBody = (body: ts.Block) => {
    let seenEarlyReturn = false;
    for (const stmt of body.statements) {
      const walk = (cur: ts.Node) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        const hook = isHookCall(cur);
        if (hook && seenEarlyReturn) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          violations.push(`${componentName}:${line + 1} ${hook} after early return`);
        }
        ts.forEachChild(cur, walk);
      };
      walk(stmt);
      if (ts.isIfStatement(stmt) && containsReturn(stmt)) {
        seenEarlyReturn = true;
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === componentName &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.isBlock(node.initializer.body)
    ) {
      checkBody(node.initializer.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function makeSampleSeriesInfo(
  seriesKey: string,
  seriesTitle: string,
  lessonTitles: string[],
  totalLessons = lessonTitles.length,
): SeriesInfo {
  const lessons = lessonTitles.map((title, idx) => ({
    id: 100 + idx + 1,
    title,
    slug: `${seriesKey}-lesson-${idx + 1}`,
    lesson_order: idx + 1,
    difficulty_level: idx < 2 ? 'beginner' : idx < 4 ? 'intermediate' : 'advanced',
  }));

  return {
    series_key: seriesKey,
    series_title: seriesTitle,
    total_lessons: totalLessons,
    published_count: lessons.length,
    current_order: 1,
    lessons,
    prev_lesson: null,
    next_lesson: lessons[1] ?? null,
  };
}

function makeCertRecord(
  trackId: (typeof CORE_TRACK_IDS)[number],
  scorePct = 92,
): CurriculumCertificateRecord {
  return {
    certId: 'DL-2026-A9F2',
    trackId,
    trackTitle: '大模型架构与推理加速',
    englishTitle: 'Modern LLM Architecture & High-Throughput Inference',
    holderName: 'Qian Xi',
    scorePct,
    correctCount: 11,
    totalCount: 12,
    gradeTier: '卓越精通 · Distinction',
    issuedDate: '2026-12-19',
    issuedAtMs: Date.now(),
    elapsedSeconds: 420,
    dimensions: [
      { dimension: 'formula', label: '核心数学公式辨析', total: 4, correct: 4, pct: 100, stars: 5 },
      { dimension: 'architecture', label: '系统架构选型权衡', total: 4, correct: 4, pct: 100, stars: 5 },
      { dimension: 'antipattern', label: '工程踩坑反模式诊断', total: 4, correct: 3, pct: 75, stars: 4 },
    ],
  };
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Wave 21 AST safety: React #310 Rules-of-Hooks & zero native alert() guards', () => {
  const hotspotDirSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'HotspotSeriesDirectory.tsx'),
    'utf8',
  );
  const articleDirSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'SeriesDirectory.tsx'),
    'utf8',
  );

  it('keeps 100% of React hooks strictly above early returns in both directory components', () => {
    expect(
      findHooksAfterEarlyReturn('HotspotSeriesDirectory.tsx', hotspotDirSource, 'HotspotSeriesDirectory'),
    ).toEqual([]);
    expect(
      findHooksAfterEarlyReturn('SeriesDirectory.tsx', articleDirSource, 'SeriesDirectory'),
    ).toEqual([]);
  });

  it('contains zero native alert() calls in HotspotSeriesDirectory.tsx and SeriesDirectory.tsx', () => {
    expect(scanForNativeAlertCalls('HotspotSeriesDirectory.tsx', hotspotDirSource)).toEqual([]);
    expect(scanForNativeAlertCalls('SeriesDirectory.tsx', articleDirSource)).toEqual([]);
  });

  it('keeps HotspotDetail bundle lean by avoiding runtime value imports from examEngine', () => {
    expect(hotspotDirSource).not.toMatch(/^import\s+(?!type\b).*from\s+['"][^'"]*examEngine['"]/m);
  });
});

describe('Wave 21 pure logic: 5 curriculum track mapping, progress & next-unread recommendation', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('maps all 5 core AI curriculum track slugs exactly to /deck?mode=exam&track=<slug>', () => {
    const expectedPairs: Array<[string, string]> = [
      ['embodied-zero-to-vla', '/deck?mode=exam&track=embodied-zero-to-vla'],
      ['agent-engineering', '/deck?mode=exam&track=agent-engineering'],
      ['llm-arch-inference', '/deck?mode=exam&track=llm-arch-inference'],
      ['rl-post-training', '/deck?mode=exam&track=rl-post-training'],
      ['multimodal-world-models', '/deck?mode=exam&track=multimodal-world-models'],
    ];

    for (const [slug, expectedUrl] of expectedPairs) {
      const resolved = resolveCurriculumExamTrack(slug);
      expect(resolved).toBe(slug);
      expect(buildCurriculumExamUrl(resolved!)).toBe(expectedUrl);
    }

    // Alias / Chinese title fallback
    expect(resolveCurriculumExamTrack('custom-key', '具身智能与 VLA 实战')).toBe('embodied-zero-to-vla');
    expect(resolveCurriculumExamTrack('custom-key', '多模态与世界模型前沿')).toBe('multimodal-world-models');

    // Non-curriculum series must not falsely attach an exam track
    expect(resolveCurriculumExamTrack('weekly-diary', '日常随笔合集')).toBeNull();
    expect(resolveCurriculumExamTrack('', '')).toBeNull();
  });

  it('computes HotspotSeriesDirectory progress, forward next-unread, wrap-around, and all-read states', () => {
    const info = makeSampleSeriesInfo('llm-arch-inference', '大模型架构与推理加速', [
      'Roofline 带宽墙',
      'DeepSeek MLA 矩阵吸收',
      'MoE 负载均衡',
      'PagedAttention 显存调度',
      'Speculative Decoding',
      'PD 分离与 KV 传输',
    ]);

    // Lesson 1 & 2 read, currently reading lesson 2 -> recommends lesson 3
    const s1 = computeHotspotSeriesStudyStats(info, 102, [
      'llm-arch-inference:1',
      'llm-arch-inference:2',
    ]);
    expect(s1.totalLessons).toBe(6);
    expect(s1.readCount).toBe(2);
    expect(s1.readPercent).toBe(33);
    expect(s1.readLessonIds.has(101)).toBe(true);
    expect(s1.readLessonIds.has(102)).toBe(true);
    expect(s1.nextUnreadLesson?.lesson.id).toBe(103);
    expect(s1.nextUnreadLesson?.order).toBe(3);
    expect(s1.allRead).toBe(false);

    // Currently reading lesson 5, lessons 5 & 6 already read -> wraps around to earliest unread (lesson 1)
    const sWrap = computeHotspotSeriesStudyStats(info, 105, [
      'llm-arch-inference:5',
      'llm-arch-inference:6',
    ]);
    expect(sWrap.nextUnreadLesson?.lesson.id).toBe(101);
    expect(sWrap.nextUnreadLesson?.order).toBe(1);

    // All 6 lessons mastered -> allRead true and nextUnreadLesson null
    const sDone = computeHotspotSeriesStudyStats(info, 106, [
      'llm-arch-inference:1',
      'llm-arch-inference:2',
      'llm-arch-inference:3',
      'llm-arch-inference:4',
      'llm-arch-inference:5',
      'llm-arch-inference:6',
    ]);
    expect(sDone.readCount).toBe(6);
    expect(sDone.readPercent).toBe(100);
    expect(sDone.allRead).toBe(true);
    expect(sDone.nextUnreadLesson).toBeNull();
  });

  it('filters lessons and articles by keyword & order number while preserving original order', () => {
    const info = makeSampleSeriesInfo('agent-engineering', 'Agent 系统工程', [
      'ReAct 状态机基础',
      'MCP 协议详解',
      'Context Rot 防治',
      'MicroVM 沙盒隔离',
      'Agentic Harness 闸门',
      'Trajectory 评测',
    ]);

    const byKeyword = filterHotspotSeriesLessons(info.lessons, 'mcp');
    expect(byKeyword).toHaveLength(1);
    expect(byKeyword[0].order).toBe(2);
    expect(byKeyword[0].lesson.id).toBe(102);

    const byOrder = filterHotspotSeriesLessons(info.lessons, '第5讲');
    expect(byOrder).toHaveLength(1);
    expect(byOrder[0].order).toBe(5);

    const articles: ArticleSeriesItem[] = [
      { id: 1, title: 'Docker 容器网络原理', slug: 'docker-net', published_at: '2026-01-01' },
      { id: 2, title: 'SQLite WAL 并发调优', slug: 'sqlite-wal', published_at: '2026-01-02' },
    ];
    const filteredArticles = filterArticleSeriesItems(articles, 'wal');
    expect(filteredArticles).toHaveLength(1);
    expect(filteredArticles[0].order).toBe(2);
    expect(filteredArticles[0].item.id).toBe(2);
  });

  it('aggregates SeriesDirectory read signals safely and survives corrupted localStorage JSON', () => {
    window.localStorage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, '{broken-json');
    window.localStorage.setItem(READING_POS_STORAGE_KEY, 'not-an-array');
    window.localStorage.setItem(RECENT_VISITS_KEY, '[{"bad":');

    const brokenSignals = readArticleReadSignals();
    expect(brokenSignals.roadmapExtraKeys.size).toBe(0);
    expect(brokenSignals.readingPercentById.size).toBe(0);
    expect(brokenSignals.visitedPaths.size).toBe(0);

    window.localStorage.clear();
    toggleRoadmapNodeCompleted({ node_id: 'article:10', kind: 'article' });
    saveReadingPosition('article:11', 48, { scrollY: 600 });
    recordRecentVisit({ path: '/article/deep-cuda', title: 'CUDA 深入', type: 'article' });

    const signals = readArticleReadSignals();
    const series: ArticleSeriesItem[] = [
      { id: 10, title: '第一篇：基础', slug: 'intro', published_at: '2026-01-01' },
      { id: 11, title: '第二篇：进阶', slug: 'adv', published_at: '2026-01-02' },
      { id: 12, title: '第三篇：CUDA 深入', slug: 'deep-cuda', published_at: '2026-01-03' },
      { id: 13, title: '第四篇：未读实战', slug: 'unread-lab', published_at: '2026-01-04' },
    ];

    const stats = computeArticleSeriesStudyStats(series, 11, signals);
    expect(stats.readCount).toBe(3);
    expect(stats.totalCount).toBe(4);
    expect(stats.readPercent).toBe(75);
    expect(stats.nextUnreadArticle?.item.id).toBe(13);
    expect(stats.nextUnreadArticle?.order).toBe(4);
  });
});

describe('Wave 21 DOM integration: HotspotSeriesDirectory & SeriesDirectory', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders HotspotSeriesDirectory progress, ✓ badges, next-unread link, >=6 filter & exam CTA toggle', () => {
    setLessonCompleted('llm-arch-inference', 1, true);
    setLessonCompleted('llm-arch-inference', 2, true);

    const seriesInfo = makeSampleSeriesInfo('llm-arch-inference', '大模型架构与推理加速', [
      'Roofline 带宽墙分析',
      'DeepSeek MLA 矩阵吸收',
      'MoE 路由负载均衡',
      'PagedAttention 显存分页',
      'Speculative Decoding 投机采样',
      'PD 分离部署架构',
    ]);

    act(() => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(HotspotSeriesDirectory, {
            currentHotspotId: 102,
            seriesInfo,
          }),
        ),
      );
    });

    // 1. Progress bar text & emerald ✓ badges
    expect(container.textContent).toContain('已研读 2 / 6 讲 (33%)');
    expect(container.querySelector('[data-testid="lesson-mastered-badge-101"]')?.textContent).toBe('✓');
    expect(container.querySelector('[data-testid="lesson-mastered-badge-102"]')?.textContent).toBe('✓');
    expect(container.querySelector('[data-testid="lesson-mastered-badge-103"]')).toBeNull();

    // 2. Smart next-unread button recommends lesson 3 (/hotspots/103)
    const nextBtn = container.querySelector<HTMLAnchorElement>('[data-testid="hotspot-next-unread-btn"]');
    expect(nextBtn).not.toBeNull();
    expect(nextBtn?.getAttribute('href')).toBe('/hotspots/103');
    expect(nextBtn?.textContent).toContain('⏭ 跳至下一未读讲 · 第3讲');

    // 3. Uncertified exam CTA points to /deck?mode=exam&track=llm-arch-inference
    const examLink = container.querySelector<HTMLAnchorElement>('[data-testid="curriculum-exam-cta"]');
    expect(examLink).not.toBeNull();
    expect(examLink?.getAttribute('href')).toBe('/deck?mode=exam&track=llm-arch-inference');
    expect(examLink?.getAttribute('data-certified')).toBe('false');
    expect(examLink?.textContent).toContain('🎓 挑战本专栏 12 题通关认证统考 →');

    // 4. >= 6 lessons enables 0ms keyword quick filter
    const filterInput = container.querySelector<HTMLInputElement>('[data-testid="hotspot-series-filter-input"]');
    expect(filterInput).not.toBeNull();

    act(() => {
      setNativeInputValue(filterInput!, 'PagedAttention');
    });
    const visibleLinks = container.querySelectorAll('nav[aria-label="专栏讲次列表"] a');
    expect(visibleLinks).toHaveLength(1);
    expect(visibleLinks[0].textContent).toContain('PagedAttention');
    expect(container.textContent).toContain('匹配 1 / 6 讲');

    // 5. Real-time sync when lesson 3 completed + certificate earned in devlog:curriculum-certs:v1
    act(() => {
      setLessonCompleted('llm-arch-inference', 3, true);
      saveCurriculumCert(makeCertRecord('llm-arch-inference', 92));
      window.dispatchEvent(new Event('storage'));
    });

    expect(container.textContent).toContain('已研读 3 / 6 讲 (50%)');
    const updatedNextBtn = container.querySelector<HTMLAnchorElement>('[data-testid="hotspot-next-unread-btn"]');
    expect(updatedNextBtn?.getAttribute('href')).toBe('/hotspots/104');

    const certifiedLink = container.querySelector<HTMLAnchorElement>('[data-testid="curriculum-exam-cta"]');
    expect(certifiedLink?.getAttribute('data-certified')).toBe('true');
    expect(certifiedLink?.getAttribute('href')).toBe('/deck?mode=exam&track=llm-arch-inference');
    expect(certifiedLink?.textContent).toContain('🏆 已获本专栏荣誉认证 (92% · 查看证书)');
  });

  it('hides quick filter when < 6 lessons and survives corrupted localStorage JSON gracefully', () => {
    window.localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, '{corrupted');
    window.localStorage.setItem(CURRICULUM_CERTS_STORAGE_KEY, '<<<invalid>>>');

    const shortSeries = makeSampleSeriesInfo('rl-post-training', '强化学习与后训练对齐', [
      'Bellman 最优方程',
      'PPO 裁剪目标',
      'GRPO 组内相对优势',
    ]);

    act(() => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(HotspotSeriesDirectory, {
            currentHotspotId: 101,
            seriesInfo: shortSeries,
          }),
        ),
      );
    });

    expect(container.textContent).toContain('已研读 0 / 3 讲 (0%)');
    expect(container.querySelector('[data-testid="hotspot-series-filter-input"]')).toBeNull();
    const examLink = container.querySelector<HTMLAnchorElement>('[data-testid="curriculum-exam-cta"]');
    expect(examLink?.getAttribute('href')).toBe('/deck?mode=exam&track=rl-post-training');
    expect(examLink?.getAttribute('data-certified')).toBe('false');
  });

  it('renders SeriesDirectory with real-time progress, ✓ badges, next-unread shortcut & >=6 keyword filter', async () => {
    const mockArticles: ArticleSeriesItem[] = [
      { id: 201, title: '深入理解 Transformer 位置编码', slug: 'rope-pos', published_at: '2026-02-01' },
      { id: 202, title: 'FlashAttention IO 感知优化', slug: 'flash-attn', published_at: '2026-02-02' },
      { id: 203, title: 'KV Cache 量化压缩实战', slug: 'kv-quant', published_at: '2026-02-03' },
      { id: 204, title: 'vLLM Continuous Batching 源码解析', slug: 'vllm-batch', published_at: '2026-02-04' },
      { id: 205, title: 'SGLang RadixAttention 前缀复用', slug: 'sglang-radix', published_at: '2026-02-05' },
      { id: 206, title: 'TensorRT-LLM 算子融合指南', slug: 'trt-llm', published_at: '2026-02-06' },
    ];
    vi.mocked(getSeriesArticles).mockResolvedValue(mockArticles);
    toggleRoadmapNodeCompleted({ node_id: 'article:201', kind: 'article' });
    saveReadingPosition('article:202', 64, { scrollY: 1200 });

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(SeriesDirectory, {
            currentArticleId: 202,
            category: '大模型推理深潜',
          }),
        ),
      );
      await Promise.resolve();
    });

    expect(container.textContent).toContain('已研读 2 / 6 讲 (33%)');
    expect(container.querySelector('[data-testid="article-mastered-badge-201"]')?.textContent).toBe('✓');
    expect(container.querySelector('[data-testid="article-mastered-badge-202"]')?.textContent).toBe('✓');
    expect(container.querySelector('[data-testid="article-mastered-badge-203"]')).toBeNull();

    const nextUnread = container.querySelector<HTMLAnchorElement>('[data-testid="article-next-unread-btn"]');
    expect(nextUnread?.getAttribute('href')).toBe('/article/kv-quant');
    expect(nextUnread?.textContent).toContain('⏭ 跳至下一未读讲 · 第3讲');

    const filterInput = container.querySelector<HTMLInputElement>('[data-testid="article-series-filter-input"]');
    expect(filterInput).not.toBeNull();
    act(() => {
      setNativeInputValue(filterInput!, 'RadixAttention');
    });
    const navLinks = container.querySelectorAll('nav[aria-label="系列文章列表"] a');
    expect(navLinks).toHaveLength(1);
    expect(navLinks[0].getAttribute('href')).toBe('/article/sglang-radix');
  });
});
