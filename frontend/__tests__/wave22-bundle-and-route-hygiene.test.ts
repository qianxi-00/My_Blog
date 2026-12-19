import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteBootstrapProvider } from '../contexts/SiteBootstrapContext';
import Home from '../pages/Home';

vi.mock('../contexts/SiteBootstrapContext', () => ({
  SiteBootstrapProvider: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  useSiteBootstrap: () => ({
    articles: [],
    hotspots: [],
    tags: [],
    settings: null,
    counts: { articles: 57, hotspots: 1266, curriculum_lessons: 56, prompts: 40 },
    loading: false,
    refresh: vi.fn(),
  }),
}));

vi.mock('../components/QuotaResetCards', () => ({
  HomeQuotaResetsSection: () =>
    React.createElement('div', { 'data-testid': 'mock-quota-resets' }, 'Quota Resets'),
}));

const FRONTEND_ROOT = path.resolve(__dirname, '..');

const HEAVY_RESEARCH_LABS = [
  'KnowledgeConstellation',
  'CodeLab',
  'DiagramFormulaStudio',
  'BenchmarkArena',
  'ModelInspector',
  'SystemsCalculator',
  'TechRadar',
  'KnowledgeDeck',
  'PaperExplorer',
  'SeriesCollections',
  'ResearchWorkspace',
  'PaperDeconstructor',
  'TechGlossary',
  'ResearchRoadmaps',
] as const;

const HOME_SECTION_KEYS = ['ecosystem', 'aihot', 'articles', 'hotspots', 'bottom'] as const;

const EXPECTED_ECOSYSTEM_CATEGORIES = ['sandbox', 'research', 'knowledge', 'workbench'] as const;

// Grandfathered Wave 7–21 lazy-loaded rich research/editor pages that pre-date the 1,600-line ceiling.
// Every entry MUST remain dynamically lazy-loaded in App.tsx and stay strictly <= 5,500 lines.
// Any page NOT listed here (including Home, auth pages, Wave-6 refactored pages, and all future pages)
// is strictly capped at <= 1,600 lines.
const GRANDFATHERED_LAZY_PAGES = new Set<string>([
  'pages/ModelInspector.tsx',
  'pages/PromptDetail.tsx',
  'pages/SystemsCalculator.tsx',
  'pages/CodeLab.tsx',
  'pages/SeriesCollections.tsx',
  'pages/KnowledgeConstellation.tsx',
  'pages/ResearchWorkspace.tsx',
  'pages/BenchmarkArena.tsx',
  'pages/ForumThreadDetail.tsx',
  'pages/TechRadar.tsx',
  'pages/PaperDeconstructor.tsx',
  'pages/KnowledgeDeck.tsx',
  'pages/ArticleEditor.tsx',
  'pages/WeeklyBriefings.tsx',
  'pages/DiagramFormulaStudio.tsx',
  'pages/AboutPlatform.tsx',
  'pages/ArticleDetail.tsx',
  'pages/WritePage.tsx',
  'pages/AdminOps.tsx',
  'pages/PaperExplorer.tsx',
  'pages/HotspotDetail.tsx',
  'pages/HotspotManager.tsx',
  'pages/ForumNewThread.tsx',
  'pages/ResearchRoadmaps.tsx',
  'pages/Observatory.tsx',
  'pages/HotspotsList.tsx',
  'pages/CustomDigest.tsx',
  'pages/TechCompare.tsx',
  'pages/PromptLibrary.tsx',
  'pages/NotFoundPage.tsx',
  'pages/ForumManager.tsx',
  'pages/PromptManager.tsx',
]);

// Grandfathered interactive modal/palette components (capped at <= 2,100 lines);
// every other component under frontend/components/**/*.tsx MUST stay strictly <= 1,600 lines.
const GRANDFATHERED_COMPONENTS = new Set<string>([
  'components/CommandPalette.tsx',
  'components/SharePosterModal.tsx',
  'components/HotspotComments.tsx',
]);

function readFrontendFile(relPath: string): string {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf8');
}

function parseTsAst(relPath: string): ts.SourceFile {
  const fullPath = path.join(FRONTEND_ROOT, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const scriptKind = relPath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : relPath.endsWith('.ts')
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  return ts.createSourceFile(fullPath, content, ts.ScriptTarget.Latest, true, scriptKind);
}

function walkFiles(
  rootDir: string,
  options: { skipDirs?: Set<string>; extensions?: Set<string> } = {},
): string[] {
  const skipDirs = options.skipDirs ?? new Set(['node_modules', 'dist', '.git']);
  const results: string[] = [];

  const visit = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) {
          visit(fullPath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (options.extensions && !options.extensions.has(path.extname(entry.name).toLowerCase())) {
        continue;
      }
      results.push(fullPath);
    }
  };

  visit(rootDir);
  return results;
}

function toPosixRel(absPath: string): string {
  return path.relative(FRONTEND_ROOT, absPath).replace(/\\/g, '/');
}

function countLines(absPath: string): number {
  const text = fs.readFileSync(absPath, 'utf8');
  return text.split(/\r?\n/).length;
}

function getPropertyKeyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function findVariableInitializer(sf: ts.SourceFile, varName: string): ts.Expression | null {
  let found: ts.Expression | null = null;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === varName) {
      found = node.initializer ?? null;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function unwrapAsExpression(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur)) {
    cur = cur.expression;
  }
  return cur;
}

interface LazyBindingInfo {
  name: string;
  helper: string;
  specifier: string;
}

function extractAppImportInfo(sf: ts.SourceFile): {
  staticImports: Array<{ specifier: string; bindings: string[]; isTypeOnly: boolean }>;
  lazyBindings: Map<string, LazyBindingInfo>;
  jsxComponentNames: Set<string>;
} {
  const staticImports: Array<{ specifier: string; bindings: string[]; isTypeOnly: boolean }> = [];
  const lazyBindings = new Map<string, LazyBindingInfo>();
  const jsxComponentNames = new Set<string>();

  const extractDynamicImportSpecifier = (callExpr: ts.CallExpression): string | null => {
    if (callExpr.arguments.length === 0) return null;
    const firstArg = callExpr.arguments[0];
    if (!ts.isArrowFunction(firstArg) && !ts.isFunctionExpression(firstArg)) return null;

    let foundSpec: string | null = null;
    const scan = (node: ts.Node) => {
      if (foundSpec) return;
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        foundSpec = node.arguments[0].text;
        return;
      }
      ts.forEachChild(node, scan);
    };
    scan(firstArg.body);
    return foundSpec;
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings: string[] = [];
      const clause = node.importClause;
      const isTypeOnly = Boolean(clause?.isTypeOnly);
      if (clause?.name) bindings.push(clause.name.text);
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          bindings.push(clause.namedBindings.name.text);
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            if (!el.isTypeOnly) bindings.push(el.name.text);
          }
        }
      }
      staticImports.push({ specifier: node.moduleSpecifier.text, bindings, isTypeOnly });
    }

    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer)
    ) {
      const calleeText = node.initializer.expression.getText(sf);
      if (
        calleeText === 'lazyWithRetry' ||
        calleeText === 'lazyOptional' ||
        calleeText === 'lazy' ||
        calleeText === 'React.lazy'
      ) {
        const spec = extractDynamicImportSpecifier(node.initializer);
        if (spec) {
          lazyBindings.set(node.name.text, {
            name: node.name.text,
            helper: calleeText,
            specifier: spec,
          });
        }
      }
    }

    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      jsxComponentNames.add(node.tagName.getText(sf));
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return { staticImports, lazyBindings, jsxComponentNames };
}

function resolveLocalImport(fromAbsFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromAbsFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function collectSyncImportClosure(entryRelPaths: string[]): {
  visitedFiles: Set<string>;
  externalSpecifiers: Array<{ file: string; specifier: string }>;
} {
  const visitedFiles = new Set<string>();
  const externalSpecifiers: Array<{ file: string; specifier: string }> = [];
  const queue = entryRelPaths.map((p) => path.join(FRONTEND_ROOT, p));

  while (queue.length > 0) {
    const absFile = queue.pop()!;
    const rel = toPosixRel(absFile);
    if (visitedFiles.has(rel)) continue;
    visitedFiles.add(rel);

    const ext = path.extname(absFile).toLowerCase();
    if (!['.ts', '.tsx', '.js', '.jsx'].includes(ext)) continue;

    const sf = parseTsAst(rel);
    for (const stmt of sf.statements) {
      let spec: string | null = null;
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        if (stmt.importClause?.isTypeOnly) continue;
        // Skip named-only imports where every specifier is `type`
        if (
          stmt.importClause &&
          !stmt.importClause.name &&
          stmt.importClause.namedBindings &&
          ts.isNamedImports(stmt.importClause.namedBindings) &&
          stmt.importClause.namedBindings.elements.length > 0 &&
          stmt.importClause.namedBindings.elements.every((el) => el.isTypeOnly)
        ) {
          continue;
        }
        spec = stmt.moduleSpecifier.text;
      } else if (
        ts.isExportDeclaration(stmt) &&
        !stmt.isTypeOnly &&
        stmt.moduleSpecifier &&
        ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        spec = stmt.moduleSpecifier.text;
      }

      if (!spec) continue;
      if (spec.startsWith('.')) {
        const resolved = resolveLocalImport(absFile, spec);
        if (resolved) queue.push(resolved);
      } else {
        externalSpecifiers.push({ file: rel, specifier: spec });
      }
    }
  }

  return { visitedFiles, externalSpecifiers };
}

function isRoutablePublicIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  // Unspecified / "this network" (also excludes SVG decimal fragments like 0.5.5.2)
  if (a === 0) return false;
  // Loopback 127.0.0.0/8
  if (a === 127) return false;
  // RFC 1918 private ranges
  if (a === 10) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  // Link-local 169.254.0.0/16 & CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  // RFC 5737 documentation/example networks
  if (a === 192 && b === 0 && c === 2) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  // Multicast / reserved >= 224
  if (a >= 224) return false;
  return true;
}

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Wave 22 Guard 1: User #143 Home 4×4=16 symmetric matrix & 5-section collapse contract', () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    vi.restoreAllMocks();
  });

  it('AST-verifies ENGINEERING_SUITE_CARDS is an exact 4×4=16 zero-gap matrix with unique keys/routes and 4 compact featured cards', () => {
    const sf = parseTsAst('pages/Home.tsx');
    const init = findVariableInitializer(sf, 'ENGINEERING_SUITE_CARDS');
    expect(init).not.toBeNull();

    const arr = unwrapAsExpression(init!);
    expect(ts.isArrayLiteralExpression(arr)).toBe(true);
    if (!ts.isArrayLiteralExpression(arr)) return;

    expect(arr.elements).toHaveLength(16);

    const categoryCounts: Record<string, number> = {
      sandbox: 0,
      research: 0,
      knowledge: 0,
      workbench: 0,
    };
    const keys = new Set<string>();
    const routes = new Set<string>();
    let compactCount = 0;

    for (const el of arr.elements) {
      expect(ts.isObjectLiteralExpression(el)).toBe(true);
      if (!ts.isObjectLiteralExpression(el)) continue;

      const props = new Map<string, ts.Expression>();
      for (const prop of el.properties) {
        if (ts.isPropertyAssignment(prop)) {
          const propName = getPropertyKeyName(prop.name);
          if (propName) props.set(propName, prop.initializer);
        }
      }

      const keyExpr = props.get('key');
      const catExpr = props.get('category');
      const toExpr = props.get('to');
      const routeExpr = props.get('route');
      const titleExpr = props.get('title');
      const descExpr = props.get('desc');
      const featuredExpr = props.get('featuredInCompact');

      expect(keyExpr && ts.isStringLiteral(keyExpr)).toBe(true);
      expect(catExpr && ts.isStringLiteral(catExpr)).toBe(true);
      expect(toExpr && ts.isStringLiteral(toExpr)).toBe(true);
      expect(routeExpr && ts.isStringLiteral(routeExpr)).toBe(true);
      expect(titleExpr && ts.isStringLiteral(titleExpr) && titleExpr.text.length > 0).toBe(true);
      expect(descExpr && ts.isStringLiteral(descExpr) && descExpr.text.length > 0).toBe(true);

      const keyVal = (keyExpr as ts.StringLiteral).text;
      const catVal = (catExpr as ts.StringLiteral).text;
      const toVal = (toExpr as ts.StringLiteral).text;
      const routeVal = (routeExpr as ts.StringLiteral).text;

      expect(keys.has(keyVal)).toBe(false);
      expect(routes.has(toVal)).toBe(false);
      expect(routeVal).toBe(toVal);
      keys.add(keyVal);
      routes.add(toVal);

      expect(Object.prototype.hasOwnProperty.call(categoryCounts, catVal)).toBe(true);
      categoryCounts[catVal] += 1;

      if (featuredExpr && featuredExpr.kind === ts.SyntaxKind.TrueKeyword) {
        compactCount += 1;
      }
    }

    // Strict 4 categories × 4 cards = 16 symmetric grid
    for (const cat of EXPECTED_ECOSYSTEM_CATEGORIES) {
      expect(categoryCounts[cat]).toBe(4);
    }
    expect(keys.size).toBe(16);
    expect(routes.size).toBe(16);
    // Compact single-row mode also stays full-row (4 cards)
    expect(compactCount).toBe(4);

    // Companion links stay outside the 4×4 matrix so they never break symmetry
    const companionInit = findVariableInitializer(sf, 'ECOSYSTEM_COMPANION_LINKS');
    expect(companionInit).not.toBeNull();
    const companionArr = unwrapAsExpression(companionInit!);
    expect(ts.isArrayLiteralExpression(companionArr)).toBe(true);
    if (ts.isArrayLiteralExpression(companionArr)) {
      expect(companionArr.elements).toHaveLength(4);
    }
  });

  it('AST-verifies all 5 Home main sections support independent & global collapse persisted to devlog:home-sections:v1', () => {
    const sf = parseTsAst('pages/Home.tsx');
    const src = readFrontendFile('pages/Home.tsx');

    const storageKeyInit = findVariableInitializer(sf, 'HOME_SECTIONS_STORAGE_KEY');
    expect(storageKeyInit && ts.isStringLiteral(storageKeyInit)).toBe(true);
    expect((storageKeyInit as ts.StringLiteral).text).toBe('devlog:home-sections:v1');

    const defaultStateInit = findVariableInitializer(sf, 'DEFAULT_HOME_SECTIONS_STATE');
    expect(defaultStateInit).not.toBeNull();
    const defaultObj = unwrapAsExpression(defaultStateInit!);
    expect(ts.isObjectLiteralExpression(defaultObj)).toBe(true);

    let collapsedKeys: string[] = [];
    if (ts.isObjectLiteralExpression(defaultObj)) {
      for (const prop of defaultObj.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          getPropertyKeyName(prop.name) === 'collapsed' &&
          ts.isObjectLiteralExpression(prop.initializer)
        ) {
          collapsedKeys = prop.initializer.properties
            .filter(ts.isPropertyAssignment)
            .map((p) => getPropertyKeyName(p.name))
            .filter((k): k is string => Boolean(k));
        }
      }
    }
    expect(collapsedKeys).toEqual([...HOME_SECTION_KEYS]);

    for (const key of HOME_SECTION_KEYS) {
      expect(src).toContain(`data-testid="toggle-section-${key}"`);
    }
    expect(src).toContain('data-testid="toggle-all-sections-btn"');
    expect(src).toContain('data-testid="toggle-ecosystem-compact"');
  });

  it('renders Home in jsdom and enforces 4×4=16 filtering, independent 5-section collapse, global toggle, and localStorage rehydration', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({}),
      }),
    );

    const mountHome = () => {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      act(() => {
        root!.render(
          React.createElement(
            SiteBootstrapProvider,
            null,
            React.createElement(MemoryRouter, null, React.createElement(Home)),
          ),
        );
      });
    };

    mountHome();

    const ecoSection = host!.querySelector('section[aria-label="DevLog 2026 十六大极客能力生态"]');
    expect(ecoSection).not.toBeNull();
    expect(ecoSection!.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(16);

    // Every category filter tab strictly yields 4 cards (4 × 4 = 16)
    const tabs = Array.from(ecoSection!.querySelectorAll<HTMLButtonElement>('button[role="tab"]'));
    expect(tabs).toHaveLength(5);
    for (const tab of tabs.slice(1)) {
      act(() => tab.click());
      expect(ecoSection!.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(4);
    }
    act(() => tabs[0].click());
    expect(ecoSection!.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(16);

    // Every one of the 5 main sections toggles independently and persists to localStorage
    for (const key of HOME_SECTION_KEYS) {
      const btn = host!.querySelector<HTMLButtonElement>(`[data-testid="toggle-section-${key}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('aria-expanded')).toBe('true');

      act(() => btn!.click());
      expect(btn!.getAttribute('aria-expanded')).toBe('false');

      const saved = JSON.parse(window.localStorage.getItem('devlog:home-sections:v1') || '{}');
      expect(saved.collapsed?.[key]).toBe(true);
    }

    // All 5 are now collapsed → global button offers "展开全部模块"
    const toggleAllBtn = host!.querySelector<HTMLButtonElement>('[data-testid="toggle-all-sections-btn"]');
    expect(toggleAllBtn).not.toBeNull();
    expect(toggleAllBtn!.textContent).toContain('展开全部模块');

    // Unmount and remount Home → persisted collapsed state must rehydrate identically
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;

    mountHome();
    for (const key of HOME_SECTION_KEYS) {
      const btn = host!.querySelector<HTMLButtonElement>(`[data-testid="toggle-section-${key}"]`);
      expect(btn!.getAttribute('aria-expanded')).toBe('false');
    }

    // Clicking global button expands all 5 sections and updates persistence
    const remountToggleAll = host!.querySelector<HTMLButtonElement>(
      '[data-testid="toggle-all-sections-btn"]',
    );
    act(() => remountToggleAll!.click());
    const expandedState = JSON.parse(window.localStorage.getItem('devlog:home-sections:v1') || '{}');
    for (const key of HOME_SECTION_KEYS) {
      expect(expandedState.collapsed?.[key]).toBe(false);
    }
    expect(remountToggleAll!.textContent).toContain('收起全部模块');
  });
});

describe('Wave 22 Guard 2: First-screen bundle budget & 100% React.lazy code splitting', () => {
  it('guarantees all 14 heavy research labs are 100% lazy-loaded and mounted in App.tsx (0 synchronous imports)', () => {
    const sf = parseTsAst('App.tsx');
    const { staticImports, lazyBindings, jsxComponentNames } = extractAppImportInfo(sf);

    const staticBindingSet = new Set(
      staticImports.filter((imp) => !imp.isTypeOnly).flatMap((imp) => imp.bindings),
    );
    const staticSpecifierList = staticImports
      .filter((imp) => !imp.isTypeOnly)
      .map((imp) => imp.specifier);

    for (const labName of HEAVY_RESEARCH_LABS) {
      expect(staticBindingSet.has(labName), `${labName} must NOT be statically imported`).toBe(false);
      expect(
        staticSpecifierList.some((spec) => spec.includes(labName)),
        `${labName} path must NOT appear in static imports`,
      ).toBe(false);

      const lazyInfo = lazyBindings.get(labName);
      expect(lazyInfo, `${labName} must be declared with lazyWithRetry / React.lazy`).toBeDefined();
      expect(lazyInfo?.specifier).toBe(`./pages/${labName}`);
      expect(jsxComponentNames.has(labName), `${labName} must be rendered inside <Routes>`).toBe(true);
    }

    expect(jsxComponentNames.has('Suspense')).toBe(true);
  });

  it('forbids synchronous page/AdminLayout imports in App.tsx and heavy overlays in PublicLayout.tsx', () => {
    const appAst = parseTsAst('App.tsx');
    const appInfo = extractAppImportInfo(appAst);

    const offendingAppImports = appInfo.staticImports.filter(
      (imp) =>
        !imp.isTypeOnly &&
        (imp.specifier.startsWith('./pages/') || imp.specifier.includes('AdminLayout')),
    );
    expect(offendingAppImports).toEqual([]);

    // Global modals in App.tsx stay lazily loaded
    for (const modalName of ['OfflineVaultModal', 'CitationModal', 'SharePosterModal']) {
      expect(appInfo.lazyBindings.has(modalName), `${modalName} must be lazy-loaded`).toBe(true);
    }

    // Heavy overlays in PublicLayout.tsx (DesktopPet + CommandPalette) stay lazily loaded
    const layoutAst = parseTsAst('layouts/PublicLayout.tsx');
    const layoutInfo = extractAppImportInfo(layoutAst);
    const layoutStaticSpecs = layoutInfo.staticImports
      .filter((imp) => !imp.isTypeOnly)
      .map((imp) => imp.specifier);

    expect(layoutStaticSpecs.some((s) => s.includes('DesktopPet'))).toBe(false);
    expect(layoutStaticSpecs.some((s) => s.includes('CommandPalette'))).toBe(false);
    expect(layoutInfo.lazyBindings.has('DesktopPet')).toBe(true);
    expect(layoutInfo.lazyBindings.has('CommandPalette')).toBe(true);
  });

  it('preserves Vite manualChunks vendor splitting and build-time gzip pre-compression in vite.config.ts', () => {
    const viteCfg = readFrontendFile('vite.config.ts');
    expect(viteCfg).toContain('manualChunks');
    expect(viteCfg).toContain("'react-vendor'");
    expect(viteCfg).toContain("'icons'");
    expect(viteCfg).toContain("'admin-charts'");
    expect(viteCfg).toContain("'markdown-heavy'");
    expect(viteCfg).toContain("'katex'");
    expect(viteCfg).toContain('gzipStaticPlugin()');
  });
});

describe('Wave 22 Guard 3: Zero first-screen KaTeX @font-face & heavy renderer blocking', () => {
  it('ensures index.tsx, App.tsx, Home.tsx, PublicLayout.tsx, and index.html never synchronously reference katex.min.css', () => {
    const entryFiles = [
      'index.tsx',
      'App.tsx',
      'pages/Home.tsx',
      'layouts/PublicLayout.tsx',
      'index.html',
    ];

    for (const relPath of entryFiles) {
      const content = readFrontendFile(relPath);
      expect(content, `${relPath} must not import katex.min.css`).not.toMatch(/katex(\.min)?\.css/i);
      expect(content, `${relPath} must not import katex/rehype-katex directly`).not.toMatch(
        /from\s+['"](katex|rehype-katex|remark-math)['"]/,
      );
    }
  });

  it('walks the full transitive synchronous import closure of index.tsx + App.tsx + Home.tsx and confirms 0 KaTeX/Mermaid/Recharts/Markdown leaks', () => {
    const { visitedFiles, externalSpecifiers } = collectSyncImportClosure([
      'index.tsx',
      'App.tsx',
      'pages/Home.tsx',
    ]);

    expect(visitedFiles.size).toBeGreaterThan(5);

    const forbiddenExternal = externalSpecifiers.filter(({ specifier }) =>
      /^(katex|rehype-katex|remark-math|mermaid|recharts|react-markdown|highlight\.js|@uiw\/react-md-editor)(\/|$)/.test(
        specifier,
      ),
    );
    expect(forbiddenExternal).toEqual([]);

    const forbiddenLocal = Array.from(visitedFiles).filter(
      (f) => f === 'components/MarkdownContent.tsx' || f === 'components/PreRenderedArticle.tsx',
    );
    expect(forbiddenLocal).toEqual([]);
  });
});

describe('Wave 22 Guard 4: High-cohesion modularity & anti-monolith line-count ratchet', () => {
  it('keeps core entry shell, Home, Auth/UserCenter, and Wave-6 refactored pages strictly under modular line budgets', () => {
    const strictShellAndCoreFiles = [
      'index.tsx',
      'App.tsx',
      'layouts/PublicLayout.tsx',
      'layouts/AdminLayout.tsx',
      'pages/Home.tsx',
      'pages/PipelineMonitor.tsx',
      'pages/AgentChat.tsx',
      'pages/AiHotHub.tsx',
      'pages/UserCenter.tsx',
      'pages/Login.tsx',
      'pages/Register.tsx',
      'components/DesktopPet.tsx',
      'components/PreRenderedArticle.tsx',
      'components/MarkdownContent.tsx',
      'components/NotificationBell.tsx',
      'components/user/SecurityTab.tsx',
    ];

    for (const rel of strictShellAndCoreFiles) {
      const lines = countLines(path.join(FRONTEND_ROOT, rel));
      expect(lines, `${rel} (${lines} lines) must stay <= 1,600 lines`).toBeLessThanOrEqual(1600);
    }

    // Wave-6 refactored flagship containers must never regress back into monoliths
    for (const refactored of ['pages/PipelineMonitor.tsx', 'pages/AgentChat.tsx', 'pages/AiHotHub.tsx']) {
      const lines = countLines(path.join(FRONTEND_ROOT, refactored));
      expect(lines, `${refactored} (${lines} lines) must stay < 500 lines`).toBeLessThan(500);
    }
  });

  it('enforces the <= 1,600 line ceiling across all non-grandfathered pages/**/*.tsx & components/**/*.tsx and verifies grandfathered pages stay lazy & bounded', () => {
    const appInfo = extractAppImportInfo(parseTsAst('App.tsx'));
    const lazyPageSpecs = new Set(Array.from(appInfo.lazyBindings.values()).map((b) => b.specifier));

    const pageFiles = walkFiles(path.join(FRONTEND_ROOT, 'pages'), {
      extensions: new Set(['.tsx']),
    });
    const componentFiles = walkFiles(path.join(FRONTEND_ROOT, 'components'), {
      extensions: new Set(['.tsx']),
    });

    expect(pageFiles.length).toBeGreaterThan(30);
    expect(componentFiles.length).toBeGreaterThan(20);

    const newPageViolations: string[] = [];
    const grandfatheredCeilingViolations: string[] = [];
    const grandfatheredNotLazy: string[] = [];

    for (const absFile of pageFiles) {
      const rel = toPosixRel(absFile);
      const lines = countLines(absFile);
      if (GRANDFATHERED_LAZY_PAGES.has(rel)) {
        if (lines > 5500) {
          grandfatheredCeilingViolations.push(`${rel} (${lines} lines > 5500)`);
        }
        const expectedSpec = `./${rel.replace(/\.tsx$/, '')}`;
        if (!lazyPageSpecs.has(expectedSpec)) {
          grandfatheredNotLazy.push(`${rel} is missing lazyWithRetry in App.tsx`);
        }
      } else if (lines > 1600) {
        newPageViolations.push(`${rel} (${lines} lines > 1600)`);
      }
    }

    const componentViolations: string[] = [];
    for (const absFile of componentFiles) {
      const rel = toPosixRel(absFile);
      const lines = countLines(absFile);
      const cap = GRANDFATHERED_COMPONENTS.has(rel) ? 2100 : 1600;
      if (lines > cap) {
        componentViolations.push(`${rel} (${lines} lines > ${cap})`);
      }
    }

    expect(newPageViolations).toEqual([]);
    expect(grandfatheredCeilingViolations).toEqual([]);
    expect(grandfatheredNotLazy).toEqual([]);
    expect(componentViolations).toEqual([]);
  });
});

describe('Wave 22 Guard 5: Zero backup/temp garbage, zero hardcoded public IP, zero plaintext secrets', () => {
  it('confirms zero .bak/.tmp/.orig/.swp/.old or OS junk files exist anywhere under frontend/', () => {
    const allFiles = walkFiles(FRONTEND_ROOT, {
      skipDirs: new Set(['node_modules', 'dist', '.git']),
    });
    const junkPattern = /(\.(bak|tmp|orig|swp|swo|old|rej)$|~$|^(\.DS_Store|Thumbs\.db)$)/i;
    const junkFiles = allFiles
      .filter((absPath) => junkPattern.test(path.basename(absPath)))
      .map(toPosixRel);

    expect(junkFiles).toEqual([]);
  });

  it('confirms zero hardcoded routable public IPv4s, zero internal Docker hostnames, and zero plaintext secrets in frontend sources', () => {
    const textExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.css', '.html', '.json', '.sh']);
    const sourceFiles = walkFiles(FRONTEND_ROOT, {
      skipDirs: new Set(['node_modules', 'dist', '.git', '__tests__']),
      extensions: textExtensions,
    }).filter((absPath) => path.basename(absPath) !== 'package-lock.json');

    expect(sourceFiles.length).toBeGreaterThan(100);

    const ipv4Regex =
      /(?<![0-9.a-zA-Z_-])((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(?![0-9.a-zA-Z_-])/g;
    // Strip SVG path coordinate strings (`d="M..."`) so compact bezier decimals like `2.3.8.8`
    // are never misidentified as IPv4 literals.
    const svgPathDataRegex = /\bd=["'][^"']*["']/g;

    const secretPatterns: Array<{ label: string; regex: RegExp }> = [
      { label: 'API key sk-*', regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
      { label: 'GitHub classic PAT', regex: /\bghp_[A-Za-z0-9]{20,}\b/ },
      { label: 'GitHub fine-grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
      { label: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
      { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
      { label: 'PEM private key', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
      {
        label: 'Hardcoded JWT_SECRET_KEY assignment',
        regex: /JWT_SECRET_KEY\s*[:=]\s*['"][^'"]{12,}['"]/,
      },
      {
        label: 'Internal Docker service hostname',
        regex: /https?:\/\/(?:magpie|qianxi-agent-sandbox|qianxi-blog|new-api)(?::\d+)?\b/i,
      },
    ];

    const publicIpHits: string[] = [];
    const secretHits: string[] = [];

    for (const absPath of sourceFiles) {
      const rel = toPosixRel(absPath);
      const content = fs.readFileSync(absPath, 'utf8');
      const contentWithoutSvgPaths = content.replace(svgPathDataRegex, 'd=""');

      for (const match of contentWithoutSvgPaths.matchAll(ipv4Regex)) {
        const ip = match[1];
        if (isRoutablePublicIpv4(ip)) {
          publicIpHits.push(`${rel}: ${ip}`);
        }
      }

      for (const { label, regex } of secretPatterns) {
        if (regex.test(content)) {
          secretHits.push(`${rel}: ${label}`);
        }
      }
    }

    expect(publicIpHits).toEqual([]);
    expect(secretHits).toEqual([]);
  });
});
