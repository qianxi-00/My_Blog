import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const routerState = vi.hoisted(() => ({
  initialEntries: ['/'],
  useParams: (() => ({})) as () => Record<string, string | undefined>,
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  routerState.useParams = actual.useParams;
  const MemoryRouterWrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
    React.createElement(actual.MemoryRouter, { initialEntries: routerState.initialEntries }, children);
  return {
    ...actual,
    BrowserRouter: MemoryRouterWrapper,
  };
});

vi.mock('../contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../contexts/ThemeContext', () => ({
  ThemeProvider: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../components/Toast', () => ({
  ToastProvider: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../components/ErrorBoundary', () => ({
  default: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('../components/RouteTransitionBar', () => ({
  default: () => null,
}));

vi.mock('../components/KeyboardShortcutsModal', () => ({
  default: () => null,
}));

vi.mock('../components/OfflineVaultModal', () => ({
  default: () => null,
}));

vi.mock('../components/CitationModal', () => ({
  default: () => null,
}));

vi.mock('../components/SharePosterModal', () => ({
  default: () => null,
}));

vi.mock('../layouts/PublicLayout', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    default: () => {
      const location = actual.useLocation();
      const navType = actual.useNavigationType();
      return React.createElement(
        'div',
        null,
        React.createElement('div', { 'data-testid': 'pathname' }, location.pathname),
        React.createElement('div', { 'data-testid': 'search' }, location.search),
        React.createElement('div', { 'data-testid': 'nav-type' }, navType),
        React.createElement(actual.Outlet),
      );
    },
  };
});

const hotspotDetailSpy = vi.fn();
const articleDetailSpy = vi.fn();

vi.mock('../pages/SeriesCollections', () => ({
  default: () => React.createElement('div', { 'data-testid': 'page' }, 'SeriesCollections'),
}));

vi.mock('../pages/KnowledgeDeck', () => ({
  default: () => React.createElement('div', { 'data-testid': 'page' }, 'KnowledgeDeck'),
}));

vi.mock('../pages/HotspotDetail', () => ({
  default: () => {
    const { id } = routerState.useParams();
    hotspotDetailSpy(id);
    return React.createElement('div', { 'data-testid': 'page' }, `HotspotDetail:${id ?? ''}`);
  },
}));

vi.mock('../pages/ArticleDetail', () => ({
  default: () => {
    const { id } = routerState.useParams();
    articleDetailSpy(id);
    return React.createElement('div', { 'data-testid': 'page' }, `ArticleDetail:${id ?? ''}`);
  },
}));

vi.mock('../pages/NotFoundPage', () => ({
  default: () => React.createElement('div', { 'data-testid': 'page' }, 'NotFoundPage'),
}));

import App from '../App';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

async function renderAndWaitForPage(root: Root, target: HTMLElement) {
  await act(async () => {
    root.render(React.createElement(App));
  });
  for (let i = 0; i < 40; i += 1) {
    if (target.querySelector('[data-testid="page"]')) {
      return;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

describe('Wave 22 App.tsx semantic route alias redirects', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, 'scrollTo', {
      writable: true,
      value: vi.fn(),
    });
  });

  beforeEach(() => {
    hotspotDetailSpy.mockClear();
    articleDetailSpy.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('declares all 6 static alias redirects before dynamic :id routes in App.tsx', () => {
    const appSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'App.tsx'), 'utf-8');

    const hotspotIdIdx = appSrc.indexOf('<Route path="hotspots/:id"');
    const articleIdIdx = appSrc.indexOf('<Route path="articles/:id"');
    expect(hotspotIdIdx).toBeGreaterThan(-1);
    expect(articleIdIdx).toBeGreaterThan(-1);

    const expectedRoutes = [
      '<Route path="/hotspots/series" element={<Navigate to="/collections" replace />} />',
      '<Route path="/articles/series" element={<Navigate to="/collections" replace />} />',
      '<Route path="/series" element={<Navigate to="/collections" replace />} />',
      '<Route path="/monographs" element={<Navigate to="/collections" replace />} />',
      '<Route path="/exam" element={<Navigate to="/deck?mode=exam" replace />} />',
      '<Route path="/quiz" element={<Navigate to="/deck?mode=quiz" replace />} />',
    ];

    for (const decl of expectedRoutes) {
      const idx = appSrc.indexOf(decl);
      expect(idx, `Missing route declaration: ${decl}`).toBeGreaterThan(-1);
      expect(idx, `Route must appear before /hotspots/:id: ${decl}`).toBeLessThan(hotspotIdIdx);
      expect(idx, `Route must appear before /articles/:id: ${decl}`).toBeLessThan(articleIdIdx);
    }
  });

  const redirectCases: Array<{
    from: string;
    expectedPathname: string;
    expectedSearch: string;
    expectedPage: string;
  }> = [
    {
      from: '/hotspots/series',
      expectedPathname: '/collections',
      expectedSearch: '',
      expectedPage: 'SeriesCollections',
    },
    {
      from: '/hotspots/series/',
      expectedPathname: '/collections',
      expectedSearch: '',
      expectedPage: 'SeriesCollections',
    },
    {
      from: '/articles/series',
      expectedPathname: '/collections',
      expectedSearch: '',
      expectedPage: 'SeriesCollections',
    },
    {
      from: '/series',
      expectedPathname: '/collections',
      expectedSearch: '',
      expectedPage: 'SeriesCollections',
    },
    {
      from: '/monographs',
      expectedPathname: '/collections',
      expectedSearch: '',
      expectedPage: 'SeriesCollections',
    },
    {
      from: '/exam',
      expectedPathname: '/deck',
      expectedSearch: '?mode=exam',
      expectedPage: 'KnowledgeDeck',
    },
    {
      from: '/quiz',
      expectedPathname: '/deck',
      expectedSearch: '?mode=quiz',
      expectedPage: 'KnowledgeDeck',
    },
  ];

  for (const tc of redirectCases) {
    it(`redirects ${tc.from} with replace to ${tc.expectedPathname}${tc.expectedSearch}`, async () => {
      routerState.initialEntries = [tc.from];

      await renderAndWaitForPage(root, container);

      expect(container.querySelector('[data-testid="pathname"]')?.textContent).toBe(tc.expectedPathname);
      expect(container.querySelector('[data-testid="search"]')?.textContent).toBe(tc.expectedSearch);
      expect(container.querySelector('[data-testid="nav-type"]')?.textContent).toBe('REPLACE');
      expect(container.querySelector('[data-testid="page"]')?.textContent).toBe(tc.expectedPage);
      expect(hotspotDetailSpy).not.toHaveBeenCalled();
      expect(articleDetailSpy).not.toHaveBeenCalled();
    });
  }

  it('keeps real /hotspots/1370 matching HotspotDetail without redirect', async () => {
    routerState.initialEntries = ['/hotspots/1370'];

    await renderAndWaitForPage(root, container);

    expect(container.querySelector('[data-testid="pathname"]')?.textContent).toBe('/hotspots/1370');
    expect(container.querySelector('[data-testid="page"]')?.textContent).toBe('HotspotDetail:1370');
    expect(hotspotDetailSpy).toHaveBeenCalledWith('1370');
  });

  it('keeps real /articles/142 matching ArticleDetail without redirect', async () => {
    routerState.initialEntries = ['/articles/142'];

    await renderAndWaitForPage(root, container);

    expect(container.querySelector('[data-testid="pathname"]')?.textContent).toBe('/articles/142');
    expect(container.querySelector('[data-testid="page"]')?.textContent).toBe('ArticleDetail:142');
    expect(articleDetailSpy).toHaveBeenCalledWith('142');
  });
});
