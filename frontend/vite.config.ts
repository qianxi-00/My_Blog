import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const GZIP_EXTENSIONS = new Set(['.js', '.css', '.svg', '.json', '.html']);
const GZIP_MIN_BYTES = 1024;

/**
 * 构建期零依赖预压缩插件：为 dist/ 下所有 >1KB 的静态文本产物生成 .gz（gzip level 9），
 * 配合宿主机 Nginx `gzip_static on;` 实现零 CPU 零拷贝直出。
 */
function gzipStaticPlugin(): Plugin {
  let outDir = 'dist';

  const walkAndCompress = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkAndCompress(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!GZIP_EXTENSIONS.has(ext)) continue;

      const raw = fs.readFileSync(fullPath);
      if (raw.byteLength < GZIP_MIN_BYTES) continue;
      const compressed = zlib.gzipSync(raw, { level: 9 });
      if (compressed.byteLength < raw.byteLength) {
        fs.writeFileSync(`${fullPath}.gz`, compressed);
      }
    }
  };

  return {
    name: 'vite-plugin-gzip-static-builtin',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      walkAndCompress(outDir);
    },
  };
}

const MARKDOWN_HEAVY_PKGS = [
  'react-markdown',
  'remark-',
  'rehype-',
  'unified',
  'micromark',
  'mdast-',
  'hast-',
  'unist-',
  'vfile',
  'katex',
  'highlight.js',
  'lowlight',
  'property-information',
  'comma-separated-tokens',
  'space-separated-tokens',
  'character-entities',
  'decode-named-character-reference',
  'markdown-table',
];

const ADMIN_CHART_PKGS = [
  'recharts',
  'd3-',
  'victory-vendor',
  'internmap',
  'delaunator',
  'robust-predicates',
];

const REACT_VENDOR_PKGS = [
  '/node_modules/react/',
  '/node_modules/react-dom/',
  '/node_modules/react-router/',
  '/node_modules/react-router-dom/',
  '/node_modules/scheduler/',
];

const MOTION_VENDOR_PKGS = [
  '/node_modules/motion/',
  '/node_modules/framer-motion/',
  '/node_modules/motion-dom/',
  '/node_modules/motion-utils/',
];

export default defineConfig(() => {
  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [react(), gzipStaticPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            if (!normalized.includes('/node_modules/') || normalized.endsWith('.css')) {
              return undefined;
            }

            if (REACT_VENDOR_PKGS.some((pkg) => normalized.includes(pkg))) {
              return 'react-vendor';
            }
            if (MOTION_VENDOR_PKGS.some((pkg) => normalized.includes(pkg))) {
              return 'motion-vendor';
            }
            if (normalized.includes('/node_modules/@dnd-kit/')) {
              return 'dnd-vendor';
            }
            if (normalized.includes('/node_modules/liquid-glass-react/')) {
              return 'liquid-glass-vendor';
            }
            if (
              normalized.includes('/node_modules/@number-flow/') ||
              normalized.includes('/node_modules/number-flow/')
            ) {
              return 'number-flow-vendor';
            }
            if (normalized.includes('/node_modules/lucide-react/')) {
              return 'icons';
            }
            if (ADMIN_CHART_PKGS.some((pkg) => normalized.includes(`/node_modules/${pkg}`))) {
              return 'admin-charts';
            }
            if (MARKDOWN_HEAVY_PKGS.some((pkg) => normalized.includes(`/node_modules/${pkg}`))) {
              return 'markdown-heavy';
            }
            return undefined;
          },
        },
      },
    },
  };
});
