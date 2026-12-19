import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../contexts/SiteBootstrapContext', () => ({
  useSiteBootstrap: () => ({
    settings: {
      site_title: 'DevLog',
      site_description: 'AI 与大模型实战笔记',
      admin_bio: '专注强化学习、训练动力学与单机高可靠 AI 系统工程。',
      contact: {
        github: 'https://github.com/qianxi-00/My_Blog',
      },
    },
    articles: [],
    hotspots: [],
    tags: [],
    counts: {
      articles: 57,
      hotspots: 1044,
      curriculum_lessons: 56,
      prompts: 37,
    },
    loading: false,
  }),
}));

import { ToastProvider } from '../components/Toast';
import AboutPlatform, {
  ARCHITECTURE_LAYERS,
  OPEN_PROTOCOLS,
  RESEARCH_PILLARS,
  TWENTY_CAPABILITIES,
} from '../pages/AboutPlatform';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 9 AboutPlatform data contracts & security hygiene', () => {
  it('defines 4 research pillars, 5 architecture layers, and all 20 unique Research OS capabilities', () => {
    expect(RESEARCH_PILLARS).toHaveLength(4);
    expect(ARCHITECTURE_LAYERS).toHaveLength(5);
    expect(TWENTY_CAPABILITIES).toHaveLength(20);

    const uniquePaths = new Set(TWENTY_CAPABILITIES.map((c) => c.path));
    expect(uniquePaths.size).toBe(20);
    expect(uniquePaths.has('/workspace')).toBe(true);
    expect(uniquePaths.has('/inspector')).toBe(true);
    expect(uniquePaths.has('/briefings')).toBe(true);
    expect(uniquePaths.has('/about')).toBe(true);

    expect(OPEN_PROTOCOLS.map((p) => p.path)).toEqual([
      '/rss.xml',
      '/atom.xml',
      '/feed.json',
      '/llms.txt',
      '/sitemap.xml',
    ]);
  });

  it('contains ZERO real IPs, internal ports, private filesystem paths, or secret env names', () => {
    const fullPath = path.join(FRONTEND_ROOT, 'pages/AboutPlatform.tsx');
    const src = fs.readFileSync(fullPath, 'utf-8');

    // No IPv4 literals
    expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    // No internal service ports
    expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    // No private host/container paths (standard Linux /dev/shm concept is explicitly allowed)
    expect(src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    // No secret/credential env names
    expect(src).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
  });

  it('ensures NO React hook appears after any early return in AboutPlatform.tsx', () => {
    const fullPath = path.join(FRONTEND_ROOT, 'pages/AboutPlatform.tsx');
    const src = fs.readFileSync(fullPath, 'utf-8');
    const lines = src.split(/\r?\n/);

    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SiteBootstrap)\s*(?:<[^>]*>)?\s*\(/;

    const mainCompStart = lines.findIndex((line) =>
      /^const\s+AboutPlatform\s*:\s*React\.FC/.test(line),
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
          `React Error #310 hazard in AboutPlatform.tsx:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});

describe('Wave 9 AboutPlatform UI integration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('sets exact SEO title, renders live bootstrap asset counts, switches interactive architecture layers, and filters 20 capabilities', async () => {
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/about'] },
          React.createElement(ToastProvider, null, React.createElement(AboutPlatform)),
        ),
      );
    });

    // 1. Exact page meta title
    expect(document.title).toBe('关于站长与系统架构 · DevLog');

    // 2. Live knowledge asset counts from SiteBootstrapContext
    const countersText = host.querySelector('[data-testid="live-asset-counters"]')?.textContent || '';
    expect(countersText).toContain('57');
    expect(countersText).toContain('1,044');
    expect(countersText).toContain('56');
    expect(countersText).toContain('37');

    // 3. Four technical pillars visible
    expect(host.textContent).toContain('强化学习与后训练对齐');
    expect(host.textContent).toContain('现代优化器与训练动力学');
    expect(host.textContent).toContain('高吞吐注意力与推理系统');
    expect(host.textContent).toContain('零向量超图检索与安全智能体');

    // 4. Interactive SVG topology & tabs switch architecture detail panel
    const sandboxNode = host.querySelector('[data-testid="topo-node-sandbox"]') as SVGGElement;
    expect(sandboxNode).not.toBeNull();
    await act(async () => {
      sandboxNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="arch-detail-panel"]')?.textContent).toContain(
      '100% 物理只读双端 AI 安全沙箱',
    );

    const protocolsTab = host.querySelector('[data-testid="arch-tab-protocols"]') as HTMLButtonElement;
    expect(protocolsTab).not.toBeNull();
    await act(async () => {
      protocolsTab.click();
    });
    expect(host.querySelector('[data-testid="arch-detail-panel"]')?.textContent).toContain(
      '/llms.txt',
    );
    expect(host.querySelector('[data-testid="arch-detail-panel"]')?.textContent).toContain(
      '/rss.xml',
    );

    // 5. All 20 capabilities rendered by default, filter works cleanly
    expect(host.querySelectorAll('[data-capability-card]').length).toBe(20);
    const wave9Tab = host.querySelector('[data-testid="cap-tab-wave9"]') as HTMLButtonElement;
    await act(async () => {
      wave9Tab.click();
    });
    expect(host.querySelectorAll('[data-capability-card]').length).toBe(4);

    await act(async () => {
      root.unmount();
    });
  });
});
