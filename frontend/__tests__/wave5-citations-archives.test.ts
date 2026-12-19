import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPEN_CITATION_EVENT,
  buildBibtexFilename,
  extractArxivId,
  extractDoi,
  generateAllCitations,
  normalizeCitationMeta,
  openCitationModal,
} from '../utils/citations';
import {
  AIHOT_READ_IDS_STORAGE_KEY,
  AIHOT_STARRED_STORAGE_KEY,
  PASSPORT_SCHEMA,
  PROMPT_FAVORITES_STORAGE_KEY,
  exportGeekPassportJson,
  importGeekPassportJson,
  readGeekPassportSummary,
} from '../components/archives/passportStorage';
import {
  buildHeatmapGrid,
  computeHeatmapLevel,
  getMonthBounds,
  isArchiveTab,
  resolveRandomPickPath,
} from '../components/archives/types';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  setLessonCompleted,
} from '../utils/learningProgress';
import {
  READER_NOTES_STORAGE_KEY,
  addDocNote,
} from '../utils/readerNotes';
import {
  PROMPT_FORKS_STORAGE_KEY,
  savePromptFork,
} from '../utils/promptTemplates';
import {
  RECENT_VISITS_KEY,
  recordRecentVisit,
} from '../utils/commandHistory';

describe('Wave 5 Academic Citation Generator (citations.ts)', () => {
  it('extracts modern and legacy arXiv IDs from URLs and prose', () => {
    expect(extractArxivId('https://arxiv.org/abs/2502.12345v2')).toBe('2502.12345v2');
    expect(extractArxivId('See https://arxiv.org/pdf/2610.22588v1.pdf for details')).toBe('2610.22588v1');
    expect(extractArxivId('HTML version: https://arxiv.org/html/2405.04434')).toBe('2405.04434');
    expect(extractArxivId('论文编号 arXiv: 2501.09876')).toBe('2501.09876');
    expect(extractArxivId('参考文献 arXiv：cs/0601001v1')).toBe('cs/0601001v1');
    expect(extractArxivId('no paper identifier here')).toBeNull();
  });

  it('extracts DOIs accurately and strips trailing prose punctuation', () => {
    expect(extractDoi('https://doi.org/10.1145/3600006.3613165.')).toBe('10.1145/3600006.3613165');
    expect(extractDoi('(doi: 10.48550/arXiv.2502.12345).')).toBe('10.48550/arXiv.2502.12345');
    expect(extractDoi('Published at 10.1038/s41586-024-07487-w, Nature.')).toBe(
      '10.1038/s41586-024-07487-w',
    );
    expect(extractDoi('plain text without doi')).toBeNull();
  });

  it('generates all 5 scholarly formats for an arXiv + DOI paper hotspot', () => {
    const bundle = generateAllCitations({
      type: 'hotspot',
      id: 420,
      title: 'Agentic-SAG2: Zero-Vector Multi-Hop Hypergraph Retrieval',
      authors: ['Alice Zhang', 'Bob Li', 'Carol Wang', 'Dave Chen'],
      publishedAt: '2026-10-15',
      accessedAt: '2026-12-19',
      sources: [
        { source_url: 'https://arxiv.org/abs/2610.22588v2', source_name: 'arXiv' },
      ],
      content: 'Official DOI: https://doi.org/10.48550/arXiv.2610.22588.',
    });

    expect(bundle.meta.arxivId).toBe('2610.22588v2');
    expect(bundle.meta.doi).toBe('10.48550/arXiv.2610.22588');
    expect(bundle.meta.year).toBe('2026');
    expect(bundle.meta.citeKey).toMatch(/^zhang2026/);

    // 1. BibTeX (@article with eprint + doi)
    expect(bundle.formats.bibtex).toContain(`@article{${bundle.meta.citeKey},`);
    expect(bundle.formats.bibtex).toContain('eprint       = {2610.22588v2}');
    expect(bundle.formats.bibtex).toContain('archivePrefix = {arXiv}');
    expect(bundle.formats.bibtex).toContain('doi          = {10.48550/arXiv.2610.22588}');

    // 2. GB/T 7714-2015 (>3 English authors -> et al., [J/OL])
    expect(bundle.formats.gbt7714).toContain('Alice Zhang, Bob Li, Carol Wang, et al.');
    expect(bundle.formats.gbt7714).toContain('[J/OL]');
    expect(bundle.formats.gbt7714).toContain('DOI:10.48550/arXiv.2610.22588');

    // 3. IEEE
    expect(bundle.formats.ieee).toContain('Alice Zhang, Bob Li, Carol Wang, and Dave Chen');
    expect(bundle.formats.ieee).toContain('Oct. 2026');
    expect(bundle.formats.ieee).toContain('doi: 10.48550/arXiv.2610.22588');

    // 4. APA 7th
    expect(bundle.formats.apa).toContain('Alice Zhang, Bob Li, Carol Wang, & Dave Chen');
    expect(bundle.formats.apa).toContain('(2026, October 15)');
    expect(bundle.formats.apa).toContain('https://doi.org/10.48550/arXiv.2610.22588');

    // 5. Markdown academic footnote
    expect(bundle.formats.markdown).toContain(`[^${bundle.meta.citeKey}]:`);
    expect(bundle.formats.markdown).toContain('[arXiv:2610.22588v2](https://arxiv.org/abs/2610.22588v2)');
    expect(bundle.formats.markdown).toContain('[DOI:10.48550/arXiv.2610.22588](https://doi.org/10.48550/arXiv.2610.22588)');

    expect(buildBibtexFilename(bundle.meta)).toBe(`${bundle.meta.citeKey}.bib`);
  });

  it('generates @misc and [EB/OL] for standard blog articles and escapes BibTeX symbols', () => {
    const bundle = generateAllCitations({
      type: 'article',
      id: 18,
      title: 'C++ & Rust 100% 零拷贝实战 #1',
      publishedAt: '2026-08-09',
      accessedAt: '2026-12-19',
      url: 'https://blog.qianxi7988.me/articles/18',
    });

    expect(bundle.meta.authors).toEqual(['QianXi']);
    expect(bundle.meta.arxivId).toBeNull();
    expect(bundle.meta.doi).toBeNull();
    expect(bundle.formats.bibtex).toContain('@misc{');
    expect(bundle.formats.bibtex).toContain('C++ \\& Rust 100\\% 零拷贝实战 \\#1');
    expect(bundle.formats.gbt7714).toContain('[EB/OL]. (2026-08-09)[2026-12-19]');
    expect(bundle.formats.gbt7714).toContain('https://blog.qianxi7988.me/articles/18');
  });

  it('dispatches global devlog:open-citation CustomEvent via openCitationModal', () => {
    const listener = vi.fn();
    window.addEventListener(OPEN_CITATION_EVENT, listener as EventListener);
    openCitationModal({ title: 'Test Paper', arxivId: '2502.00001' });
    window.removeEventListener(OPEN_CITATION_EVENT, listener as EventListener);

    expect(listener).toHaveBeenCalledTimes(1);
    const ev = listener.mock.calls[0][0] as CustomEvent;
    expect(ev.detail.title).toBe('Test Paper');
    expect(normalizeCitationMeta(ev.detail).arxivId).toBe('2502.00001');
  });
});

describe('Wave 5 Geek Learning Passport (passportStorage.ts)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('recovers gracefully from empty or corrupted localStorage entries', () => {
    localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, '{broken');
    localStorage.setItem(READER_NOTES_STORAGE_KEY, 'not-json');
    localStorage.setItem(PROMPT_FORKS_STORAGE_KEY, '123');
    localStorage.setItem(AIHOT_STARRED_STORAGE_KEY, '[]');
    localStorage.setItem(RECENT_VISITS_KEY, '{bad');

    const summary = readGeekPassportSummary();
    expect(summary.completedLessons).toBe(0);
    expect(summary.totalLessons).toBe(56);
    expect(summary.notedDocsCount).toBe(0);
    expect(summary.promptForksCount).toBe(0);
    expect(summary.starredItemsCount).toBe(0);
    expect(summary.recentVisitsCount).toBe(0);
    expect(summary.rankLabel).toBe('新晋旅人');
  });

  it('aggregates cross-module footprint and supports lossless cross-device JSON export/merge', () => {
    // Device A footprint
    setLessonCompleted('embodied-zero-to-vla', 1, true);
    setLessonCompleted('agent-engineering', 2, true);
    addDocNote('hotspot', 101, { kind: 'note', content: 'GRPO 组内相对优势无需 Critic 网络' });
    addDocNote('hotspot', 101, { kind: 'quote', content: '关键公式', quote: 'A_i = (r_i - mean)/std' });
    savePromptFork({
      sourcePromptId: 7,
      sourceTitle: 'Paper Reader',
      sourceCategory: 'Academic',
      sourceContent: 'Summarize {{paper}}',
      title: 'My Paper Reader Fork',
      content: 'Deep dive {{paper}} with math',
    });
    localStorage.setItem(PROMPT_FAVORITES_STORAGE_KEY, JSON.stringify([7, 9]));
    localStorage.setItem(
      AIHOT_STARRED_STORAGE_KEY,
      JSON.stringify({
        'item-1': { id: 'item-1', title: 'DeepSeek-V4.1 Release' },
      }),
    );
    localStorage.setItem(AIHOT_READ_IDS_STORAGE_KEY, JSON.stringify(['item-1', 'item-2']));
    recordRecentVisit({ path: '/hotspots/101', title: 'GRPO 深入解析', type: 'hotspot' });

    const summaryA = readGeekPassportSummary();
    expect(summaryA.completedLessons).toBe(2);
    expect(summaryA.notedDocsCount).toBe(1);
    expect(summaryA.totalNotesCount).toBe(2);
    expect(summaryA.promptForksCount).toBe(1);
    expect(summaryA.promptFavoritesCount).toBe(2);
    expect(summaryA.starredItemsCount).toBe(1);
    expect(summaryA.readFeedCount).toBe(2);
    expect(summaryA.recentVisitsCount).toBe(1);

    const exportedJson = exportGeekPassportJson();
    const parsedExport = JSON.parse(exportedJson);
    expect(parsedExport.schema).toBe(PASSPORT_SCHEMA);
    expect(parsedExport.summary.completed_lessons).toBe(2);

    // Simulate Device B with its own existing lesson + auth token that MUST NOT be touched
    localStorage.clear();
    localStorage.setItem('access_token', 'keep-this-secret-untouched');
    setLessonCompleted('llm-arch-inference', 5, true);

    const importRes = importGeekPassportJson(exportedJson, 'merge');
    expect(importRes.ok).toBe(true);
    expect(importRes.stats?.lessons).toBe(3); // 2 from Device A + 1 existing on Device B
    expect(importRes.stats?.notedDocs).toBe(1);
    expect(importRes.stats?.notes).toBe(2);
    expect(importRes.stats?.promptForks).toBe(1);
    expect(importRes.stats?.starredItems).toBe(1);
    expect(importRes.stats?.recentVisits).toBe(1);
    expect(localStorage.getItem('access_token')).toBe('keep-this-secret-untouched');
  });

  it('rejects invalid schema and strips unsafe recent visit URLs on import', () => {
    expect(importGeekPassportJson('{bad').ok).toBe(false);
    expect(importGeekPassportJson(JSON.stringify({ schema: 'unknown.v1', data: {} })).ok).toBe(false);

    const maliciousPayload = JSON.stringify({
      schema: PASSPORT_SCHEMA,
      version: 1,
      data: {
        curriculum_progress: ['valid-track:1', 'bad-key'],
        recent_visits: [
          { path: 'javascript:alert(1)', title: 'Evil', type: 'page', visitedAt: 10 },
          { path: '//evil.tld/phish', title: 'Evil2', type: 'page', visitedAt: 11 },
          { path: '/articles/12', title: 'Safe Article', type: 'article', visitedAt: 12 },
        ],
      },
    });

    const res = importGeekPassportJson(maliciousPayload, 'replace');
    expect(res.ok).toBe(true);
    expect(res.stats?.lessons).toBe(1);
    expect(res.stats?.recentVisits).toBe(1);
    expect(readGeekPassportSummary().recentVisits[0].path).toBe('/articles/12');
  });
});

describe('Wave 5 Archives modular helpers (components/archives/types.ts)', () => {
  it('builds 365-day heatmap grid with accurate counts and intensity levels', () => {
    const grid = buildHeatmapGrid([
      { date: '2026-12-19', count: 25, articles: 2, hotspots: 23 },
      { date: '2026-12-18', count: 5, articles: 1, hotspots: 4 },
      { date: '2026-12-17', count: 1, articles: 0, hotspots: 1 },
    ]);

    expect(grid.totalCount).toBe(31);
    expect(grid.activeDays).toBe(3);
    expect(grid.maxCount).toBe(25);
    expect(grid.weeks.length).toBeGreaterThanOrEqual(52);
    expect(computeHeatmapLevel(0, 25)).toBe(0);
    expect(computeHeatmapLevel(1, 25)).toBe(1);
    expect(computeHeatmapLevel(5, 25)).toBe(2);
    expect(computeHeatmapLevel(12, 25)).toBe(3);
    expect(computeHeatmapLevel(25, 25)).toBe(4);
  });

  it('validates archive tabs, month bounds, and random pick path resolution', () => {
    expect(isArchiveTab('articles')).toBe(true);
    expect(isArchiveTab('curriculum')).toBe(true);
    expect(isArchiveTab('invalid')).toBe(false);

    expect(getMonthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(getMonthBounds('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(getMonthBounds('bad')).toEqual({ from: '', to: '' });

    expect(resolveRandomPickPath({ type: 'hotspot', id: 88, title: 'x', url: '/hotspots/88' })).toBe('/hotspots/88');
    expect(resolveRandomPickPath({ type: 'article', id: 12, title: 'x', url: '/articles/12' })).toBe('/articles/12');
    expect(resolveRandomPickPath({ type: 'article', id: 0, slug: 'hello-world', title: 'x', url: '/articles/hello-world' })).toBe('/article/hello-world');
  });
});
