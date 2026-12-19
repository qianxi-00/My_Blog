# DevLog / My_Blog — Research OS 前端架构手册

`frontend/` 是 **DevLog v6 Research OS**（线上地址：<https://blog.qianxi7988.me>）的单页应用源码，采用 **React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS 3.4（构建期编译）+ React Router v7（`BrowserRouter`）**，承载 **16 宫格可折叠生态首页**、**20 大交互研究模块**、**24 组 `g`-chord 快捷键体系** 与 **Network-First PWA 离线阅读仓**。

> 生产构建红线：线上产物一律在 **GitHub Actions Runner** 中编译并预压缩为 `.gz`，**严禁在低内存生产服务器上执行 `npm ci` / `npm run build`**。

---

## 核心技术与性能架构

| 能力 | 实现细节 | 关键文件 |
| --- | --- | --- |
| 路由与代码分割 | React Router v7 `BrowserRouter` + `HashRedirect` 历史兼容；全部研究页与后台页采用 `lazyWithRetry` 路由级懒加载与悬停 Chunk 预取 | `App.tsx`、`utils/lazyWithRetry.ts`、`utils/routePrefetch.ts` |
| 构建分包与预压缩 | Vite 6 手动分包（`react-vendor` / `icons` / `admin-charts` / `markdown-heavy`）+ 内置零依赖 `gzipStaticPlugin()` 生成 `.gz`（level 9）配合 Nginx `gzip_static on` | `vite.config.ts` |
| KaTeX CSS 按需拆分 | `katex/dist/katex.min.css` 与 `katex` 仅在 `MarkdownContent`、`PreRenderedArticle`、`DiagramFormulaStudio`（动态 `import()`）与 `TechGlossary`（动态 `import()`）按需加载，不污染非公式首屏包 | `components/MarkdownContent.tsx`、`pages/DiagramFormulaStudio.tsx`、`pages/TechGlossary.tsx` |
| 4×4=16 可折叠生态首页 | 严格按「交互沙盒与计算 / 论文评测与拆解 / 知识图谱与路径 / 科研工作台」4 分类 × 4 板块构建桌面端 4×4 满格方阵（平板 2×8），支持「展开全部 / 精选 1 行 (4/16) / 收起」无缺角切换 | `pages/Home.tsx` |
| 24 组 `g`-chord 快捷键 | 全站内置 24 组 `g + <key>` 瞬移组合键（覆盖首页及全部核心研究/内容域）、`Cmd/Ctrl + K` 统一命令面板（含 0.2ms 瞬时概念卡与 BM25 检索）、`o` 离线飞行阅读仓、`?` 快捷键指南 | `components/KeyboardShortcutsModal.tsx`、`components/CommandPalette.tsx` |
| WebWorker / Pyodide 双沙箱 | `/lab`（`CodeLab.tsx`）浏览器端零服务器负载运行 **12 大交互算法/显存仿真**，并内置独立 Web Worker JS 沙箱（秒开）与按需拉取的 **Pyodide WebAssembly** Python 运行时（零首屏开销、超时 `terminate` 防死循环） | `pages/CodeLab.tsx`、`utils/codeSandboxWorker.ts` |
| Network-First 智能 PWA | `sw.js` 对 HTML 导航与公开只读 API/JSON 走 Network-First（4.5s 超时回退），对带 Hash 的 `/assets/*` 走 Cache-First（上限 80 条并防 HTML 回退污染）；严格放行非 GET、鉴权、管理后台与 SSE 请求，并独立保护 `devlog-offline-vault-v1` 离线阅读仓 | `public/sw.js`、`public/manifest.webmanifest`、`utils/offlineVault.ts` |
| 渲染安全与无障碍 | `MarkdownContent` 默认 `allowHtml=false` + `rehype-sanitize` 白名单消毒；全站支持亮/暗双色对齐、390px 移动端底部 5 Tab 导航、WCAG 焦点环、打印 PDF 样式、`JsonLdSchema` 与 `.cv-auto` 虚拟化 | `components/MarkdownContent.tsx`、`components/MobileBottomNav.tsx`、`components/JsonLdSchema.tsx` |
| 上帝文件模块化门禁 | 历史三大重型容器页已完成拆分并由测试锁定行预算：`PipelineMonitor.tsx` `<450` 行、`AgentChat.tsx` `<450` 行、`AiHotHub.tsx` `<400` 行 | `components/pipeline/`、`components/agent/`、`components/aihot/`、`__tests__/wave6-modular-refactor.test.ts` |

---

## 目录结构

```text
frontend/
├── App.tsx                     # 全站 BrowserRouter 路由表（20 大研究模块 + 社区 + 15+ 管理后台页）
├── index.html / index.css      # 启动动画、防闪白主题脚本、.cv-auto 渲染优化、打印 PDF 样式与动效
├── vite.config.ts              # manualChunks 分包 + 构建期零依赖 .gz 预压缩插件
├── public/
│   ├── manifest.webmanifest    # PWA 应用清单
│   ├── sw.js                   # Network-First 零陈旧风险 Service Worker（保护离线阅读仓）
│   └── logo.svg / logo.png     # 矢量品牌标识
├── api/                        # Axios 封装、SWR 缓存与 SSE 流式客户端
├── components/
│   ├── chat/ & agent/ & pet/   # 双端共享折叠思考胶囊、多模态 500K 上下文仪与小魄罗看板娘组件
│   ├── pipeline/ & aihot/      # 模块化拆分后的流水线与 AIHOT 工具/子面板
│   ├── CommandPalette.tsx      # 统一 BM25 搜索 + 0.2ms 瞬时概念卡
│   ├── KeyboardShortcutsModal.tsx # 24 组 g-chord 导航键与快捷键指南
│   ├── MarkdownContent.tsx     # GFM / KaTeX / Mermaid / 代码高亮 / 安全消毒渲染管线
│   ├── MediaLightbox.tsx       # 图片、SVG 与 Mermaid 图表全屏缩放拖拽灯箱
│   ├── MobileBottomNav.tsx     # <768px 移动端 5 Tab 底部导航栏（iOS 安全区适配）
│   ├── OfflineVaultModal.tsx   # 离线飞行阅读仓（devlog-offline-vault-v1）
│   └── SharePosterModal.tsx    # Retina 分享海报生成
├── pages/                      # 20 大研究模块、原创文章/热点/AIHOT/档案馆/社区/个人中心与管理后台
├── utils/                      # 33 个纯函数工具模块（codeSandboxWorker / srsScheduler / slopLinter / inspectorMath / clusterFormulas / studyCalendar / promptTemplates 等）
└── __tests__/                  # 33 个 Vitest 测试文件（XSS 回归、模块化行预算、PWA、快捷键与 Wave 3~9 单测）
```

---

## 本地开发与环境变量

### 1. 安装依赖

```bash
cd frontend
npm ci
```

### 2. 配置 `frontend/.env.local`（勿提交至 Git）

```ini
# 本地开发指向本地后端地址（生产构建时必须留空，走同域相对路径 /api/v1）
VITE_API_BASE_URL=http://localhost:8000
```

### 3. 启动与校验命令

```bash
npm run dev          # 启动 Vite 开发服务器（localhost:3000）
npx tsc --noEmit     # TypeScript 全量类型检查
npm test             # 运行 Vitest 测试套件（vitest run --passWithNoTests）
npm run build        # 生产构建并自动生成 .gz 预压缩产物
npm run preview      # 本地预览 dist/ 构建产物
```

---

## Vitest 测试套件说明

`frontend/__tests__/` 当前包含 **33 个测试文件**（250+ 条用例，持续随功能演进扩充），覆盖：

- **安全与渲染底线**：`xss-regression.test.ts`（防原始 HTML 与危险属性注入）、`lazy-retry.test.ts`、`wave7-a11y-print.test.ts`；
- **模块化与性能门禁**：`wave6-modular-refactor.test.ts`（锁定 `PipelineMonitor <450` / `AgentChat <450` / `AiHotHub <400` 行）、`perf-refactor.test.ts`、`frontend-ux-v2.test.ts`；
- **离线 PWA 与快捷键壳**：`wave5-offline-pwa.test.ts`（验证 SW 放行规则与离线仓隔离）、`wave5-shortcuts-shell.test.ts`（验证 `g`-chord 与壳导航）；
- **核心研究模块纯逻辑与 UI**：`wave3-constellation`、`wave4-codelab`、`wave4-prompt-arena`、`wave4-reader`、`wave5-compare`、`wave5-srs`、`wave5-citations-archives`、`wave6-slop-linter`、`wave6-glossary`、`wave6-radar`、`wave6-editor`、`wave7-benchmarks`、`wave7-roadmaps`、`wave7-studio`、`wave7-table-code-ux`、`wave8-papers`、`wave8-calculators`、`wave8-collections`、`wave8-aihot-suite`、`wave8-hotspot-reader-ux`、`wave9-about`、`wave9-briefings`、`wave9-inspector`、`wave9-viz-polish`、`wave9-workspace`。

---

## 常见问题

1. **生产构建请求发往了本地地址**：构建前确认未注入非空的 `VITE_API_BASE_URL`，保证请求走同域相对路径 `/api/v1/...`。
2. **新增研究页面后命令面板或快捷键缺失**：同步在 `App.tsx` 注册 `lazyWithRetry` 路由、在 `components/KeyboardShortcutsModal.tsx` 添加 `g`-chord 映射，并在 `utils/routePrefetch.ts` 补齐预取入口。
3. **Service Worker 调试**：`sw.js` 已豁免管理后台、鉴权与 SSE 流；若本地切换分支出现旧静态资源，可在 DevTools Application 面板点击 Unregister 或强制刷新。

完整系统总览见根目录 [README.md](../README.md)，后端手册见 [backend/README.md](../backend/README.md)，在线文档站见 <https://qianxi-00.github.io/My_Blog/>。
