<p align="center">
  <img src="https://img.shields.io/badge/Version-6.0%20Research%20OS-blue" alt="Version">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%2B%20SQLite%20WAL-009688" alt="FastAPI + SQLite WAL">
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%206-646CFF" alt="React 19 + Vite 6">
  <img src="https://img.shields.io/badge/AI-Agentic--SAG2%20%2B%20Read--Only%20Sandbox-orange" alt="Agentic-SAG2 + Read-Only Sandbox">
  <img src="https://img.shields.io/badge/Tests-400%2B%20Automated%20Gates-brightgreen" alt="400+ Tests">
</p>

<h1 align="center">🚀 DevLog v6 Research OS — 千禧的个人 AI 研究操作系统</h1>

<p align="center">
  <strong>集 4×4=16 可折叠极客能力矩阵、20 大交互研究模块、Anti-Slop v3 循证产文管线、<code>&lt;35ms</code> 单次扫描 SAG2 FTS5 倒排检索、100% 物理只读多模态 AI 沙箱与 400+ 自动化测试门禁于一体的全栈 AI 工程知识平台。</strong>
</p>

<p align="center">
  <a href="#-项目简介">项目简介</a> •
  <a href="#-生产架构概览">生产架构</a> •
  <a href="#-十六大极客能力矩阵与二十大交互研究模块">20 大研究模块</a> •
  <a href="#-核心指标与工程纪律">核心指标</a> •
  <a href="#-项目结构">项目结构</a> •
  <a href="#-快速开始本地开发">快速开始</a> •
  <a href="#-api-路由与开放协议">API 与协议</a> •
  <a href="#-部署与-cicd">部署与 CI/CD</a> •
  <a href="https://qianxi-00.github.io/My_Blog/" target="_blank">📚 文档站</a> •
  <a href="https://blog.qianxi7988.me" target="_blank">🏠 在线博客</a>
</p>

---

## 📌 项目简介

`My_Blog`（**DevLog v6 Research OS**）是一个持续在线运行的个人全栈 AI 技术博客与研究操作系统，线上地址：[blog.qianxi7988.me](https://blog.qianxi7988.me)。

从单一博客一路演进至 **v6 Research OS**，平台围绕五条核心工程主线打造了完整闭环：

- **十六大极客能力矩阵 & 二十大交互研究模块**：首页采用严格 `4 分类 × 4 板块 = 16` 满格可折叠方阵（桌面 4×4 / 平板 2×8），配合 **24 组 `g`-chord 快捷键**、`Cmd/Ctrl + K` 命令面板（0.2ms 瞬时概念卡 + BM25 倒排检索）与 **Network-First PWA 离线飞行阅读仓**，串联论文、模型评测、仿真实验、闪卡复习、路线图与科研第二大脑。
- **Anti-Slop v3 循证产文管线 & 5 条教学专栏（56 讲）**：独立低优容器 `qianxi-hotspot-worker` 驱动 `LangGraph` 状态机，支持 Gate 0 价值复核、词频熔断反套话硬闸、真代码/真表格/真图检查（禁用假占位 SVG）、4 层参考消毒、双擎零模型费联网检索，满轮 75–84 分自动转入 `polish_pending` 待精修池。
- **`<35ms` 单次扫描 SAG2 FTS5 倒排索引 + 开放协议**：全站文章、热点、提示词、公开论坛变更经 `sync_hook.py` 与跨进程文件锁 `.sag2_write.lock`（`fcntl.flock`）实时增量写入 `sag2_corpus.db`；统一只读接口 `GET /api/v1/search` 冷查 `<35ms`；根路径暴露 RSS/Atom/JSON Feed、定制订阅、OPML、`sitemap.xml` 与 `llms.txt`。
- **100% 物理只读双端多模态 AI 体系**：永久废除历史写库工具（`execute_sql` / `call_api` 及全部写技能）。前台小魄罗（`DesktopPet`）与后台独立容器 **`qianxi-agent-sandbox`**（`Claude Agent SDK` + `--read-only` + `--cap-drop=ALL` + `:ro` 脱敏语料卷 + `?mode=ro` + `PreToolUse` 白名单钩子）共享 **Agentic-SAG2**（`arXiv:2610.22588v2` + 原生硬锁 `jev-1.13-free`），支持深度思考/联网双开关、500K 上下文仪、`PaddleOCR-VL-1.8` 图表 PDF 解析与硅基流动双免费 ASR 语音输入。
- **常数级 ORM、8192 桶 LRU 限流与 400+ 自动化门禁**：主库列表查询消除隐式 `selectin` 级联（`O(1)`、`≤4` 条 SQL），限流器升级 `MAX_BUCKETS = 8192` LRU 淘汰防内存洪泛，历史三大前端上帝文件容器瘦身至 `<450` 行并由测试锁定，边缘层配齐 **6/6 安全响应头（含 CSP）**。

> 仓库仅追踪源码、运维/部署脚本、CI 配置与文档；构建产物、密钥 `.env`、日志与数据库文件绝不进入 Git，公开仓库严禁出现任何真实服务器地址或明文凭据。

---

## 🌐 生产架构概览

```text
用户 ──▶ Cloudflare (橙云代理 + /data/* 边缘缓存 5m)
          └──▶ 宿主 Nginx (:443, real_ip=CF-Connecting-IP, HTTP/2, 6/6 安全响应头含 CSP)
                ├─ /              → /var/www/blog/dist（React BrowserRouter SPA + 预渲染 SEO 静态壳）
                ├─ /assets/*      → 30d immutable（保留 3 天旧 chunk + .gz pre-compression）
                ├─ /data/*        → AIHOT 2.0 静态 JSON
                ├─ /uploads/*     → 静态图片资源（30d 缓存）
                └─ /api/          → <回环地址>:8000 → Docker qianxi-blog (:7860, proxy_buffering off)

Docker 博客容器栈（docker network: blog-net）
├─ qianxi-blog            FastAPI 主后端（--workers 2, 1536MB / 2 vCPU）
│                         SQLite WAL (blog.db) + 跨进程锁增量写入 sag2_corpus.db
│                         27 个 /api/v1 路由模块 + 根路径开放协议 (feeds.py)
├─ qianxi-agent-sandbox   独立物理只读 Claude Agent SDK 沙箱（:7865 仅内网, 384MB / 0.75 vCPU）
│                         --read-only --cap-drop=ALL --security-opt=no-new-privileges uid=10001
│                         仅 :ro 挂载 /data/blog/data/sag2:/workspace/corpus:ro（绝不挂载 blog.db）
├─ qianxi-hotspot-worker  独立低优写稿工作池容器（复用 qianxi-blog:current，Anti-Slop v3）
└─ magpie                 统一模型网关（http://magpie:3425，OpenAI + Anthropic 双协议）
                          路由组 group/blog-main（轮询 DeepSeek-V4.1-1214，原生 thinking 开关）
```

> ⚠️ **生产红线**：前端构建一律在 **GitHub Actions Runner** 执行，**绝不在生产服务器运行 `npm/node` 构建**；容器时区为 **UTC**、宿主机为 **CST（UTC+8）**，跨边界比较统一用 `_now_bj()`；AI 侧永久保持 **100% 物理只读**。

---

## 🧭 十六大极客能力矩阵与二十大交互研究模块

首页 `Home.tsx` 以严格 **`4 分类 × 4 板块 = 16` 满格可折叠方阵** 呈现旗舰生态（桌面 4×4、平板 2×8，支持展开全部 / 精选 1 行 `4/16` / 折叠）；全站统一导航与 **24 组 `g`-chord 快捷键** 串联全部 **20 大交互研究模块**：

| # | 模块名称 | 路由 | 快捷键 | 核心能力亮点 |
| --- | --- | --- | --- | --- |
| 1 | 神经知识星图 | `/constellation` | `g c` | 全站文章/热点/课程关系星轨图、56 讲打卡、PNG 高清导出与去标签重叠优化 |
| 2 | 透明观测台 | `/observatory` | `g o` | SAG2 语料健康指标、反 Slop 质量分布与实时 FTS5 检索延迟探针 |
| 3 | 算法与显存实验室 | `/lab` | `g l` | **12 大交互仿真** + JS Web Worker 秒开 / Python 按需 Pyodide WASM 双沙箱 |
| 4 | 架构对决矩阵 | `/compare` | `g m` | 主流模型、推理框架与系统架构横向多维 PK 与对比报告 |
| 5 | 间隔重复闪卡 | `/deck` | `g d` | 基于 SM-2 算法的主动回忆闪卡复习队列与学习进度追踪 |
| 6 | 定制 RSS / OPML | `/digest` | `g s` | 高信噪比主题订阅聚合，实时生成 `/feed/custom.{xml,json}` 与 OPML |
| 7 | AI 技术雷达与演进史 | `/radar` | `g t` | 2026 四象限技术雷达与范式演进河流图 |
| 8 | 论文拆解台 | `/deconstruct` | `g x` | **0ms 本地反 Slop 体检** + 四棱镜流式深度审稿工作台 |
| 9 | 核心概念词典 | `/glossary` | `g w` | 66+ AI/系统工程核心术语、KaTeX 公式与行内概念透镜弹窗 |
| 10 | 模型帕累托与显卡匹配 | `/benchmarks` | `g b` | 2026 大模型性能/成本帕累托前沿分析与本地 GPU 显存匹配器 |
| 11 | 六大通关路线图 | `/roadmaps` | `g k` | 跨语料 AI 工程进阶树，一键导出 `.ics` 学习日历课表 |
| 12 | 架构图与公式工坊 | `/studio` | `g u` | Mermaid 系统架构图（SVG / 2×PNG 导出）与 KaTeX 实时推导板 |
| 13 | 论文与代码探索器 | `/papers` | `g e` | 聚合 arXiv 前沿脉冲与 GitHub 开源代码，支持 `.bib` 综述篮 |
| 14 | 分布式集群与系统计算器 | `/calculators` | `g v` | ZeRO+Muon 显存/算力、NCCL 集合通信开销与 SAG2 vs HNSW TCO 测算 |
| 15 | 9 部数字技术专著书架 | `/collections` | `g z` | 4 部原创硬核专著 + 5 部系统化 AI 前沿教学专栏（共 56 讲） |
| 16 | 个人科研工作台 | `/workspace` | `g y` | 书签、批注、阅读记录与个人研究看板（第二大脑 Hub） |
| 17 | LLM 内部机制显微镜 | `/inspector` | `g i` | Token 分词、注意力权重、RoPE 位置编码与采样参数可视化 |
| 18 | AI 工程精读周刊 | `/briefings` | `g n` | 自动策展的 Import-AI 风格每周工程精读刊期归档 |
| 19 | 关于与系统架构展厅 | `/about` | `g j` | DevLog 设计宣言、系统架构白皮书与实时生态能力总览 |
| 20 | Prompt A/B 竞技场 | `/prompts` | `g p` | 变量自动填槽、SSE 流式实验室、A/B 盲测 Diff、SDK 代码生成与双 AI 联动 |

> 其余核心入口：原创文章（`/articles`）、AI 热点与 5 条教学专栏（`/hotspots`）、AIHOT 2.0 资讯矩阵（`/aihot`、`/ai-daily`、`/ai-weekly`、`/leaderboard`、`/ai-resets`）、6 域知识档案馆（`/archives`）、技术社区（`/forum`）、个人中心（`/user`）、管理后台 v3（`/admin/*`）。

---

## 📊 核心指标与工程纪律

| 指标维度 | DevLog v6 Research OS 现状 |
| --- | --- |
| 检索冷查性能 | 统一 `GET /api/v1/search` 单次扫描 SAG2 FTS5 **`<35ms`** + 30s 弱 ETag / `304` 缓存 |
| ORM 查询复杂度 | 文章列表与评论树消除隐式 `selectin` 级联，严格 **`O(1)` 常数级**（列表 `≤4` SQL） |
| 边缘安全响应头 | **6/6 安全响应头完备**（`Content-Security-Policy`、`Strict-Transport-Security`、`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy`、`Permissions-Policy`） |
| 限流内存保护 | 进程内规则桶 `OrderedDict` LRU，硬上限 **`MAX_BUCKETS = 8192`** |
| 前端代码健康度 | 三大历史上帝文件容器重构瘦身：`PipelineMonitor.tsx <450`、`AgentChat.tsx <450`、`AiHotHub.tsx <400` 行（测试锁定） |
| 自动化测试门禁 | **400+ 自动化测试门禁**（29 个后端 `pytest` 文件 + 33 个前端 `vitest` 文件 + `selfcheck_skills.py` 只读安全契约） |
| 产文与内容规模 | 57+ 原创文章 · 1,040+ AI 热点精读 · 5 条教学专栏（56 讲）· 9 部数字专著 · 37+ 精选 Prompt |

---

## 📂 项目结构

```text
My_Blog/
├── .github/workflows/
│   ├── ci-cd.yml               # 安全契约自检 + Pytest + Vitest + Runner 构建与自动部署
│   └── deploy-docs.yml         # VitePress 文档站自动部署 GitHub Pages
├── sandbox/                    # 独立只读 Claude Agent SDK 沙箱镜像源码（uid=10001, --read-only）
├── backend/                    # FastAPI 主后端（详见 backend/README.md）
│   ├── app/api/v1/             # 27 个 REST 路由模块 + feeds.py 根路径开放协议
│   ├── app/services/sag2/      # Agentic-SAG2 零向量多跳索引、只读检索与跨进程增量同步
│   ├── app/services/hotspot_pipeline/ # Anti-Slop v3 写稿流水线与 5 条教学专栏目录
│   ├── scripts/selfcheck_skills.py    # 零写库安全红线 & 只读沙箱契约自检
│   └── tests/                  # 29 个 pytest 测试文件
├── frontend/                   # React 19 Research OS SPA（详见 frontend/README.md）
│   ├── pages/                  # 20 大交互研究模块 + 内容/社区/个人中心/管理后台
│   ├── components/             # CommandPalette、KeyboardShortcutsModal、DesktopPet、MediaLightbox 等
│   ├── public/sw.js            # Network-First 零陈旧风险智能 Service Worker
│   └── __tests__/              # 33 个 vitest 测试文件
├── scripts/                    # CI 部署脚本（ci/）、高产档脚本（bulk/）、AIHOT 抓取与台账脚本
├── docs/                       # VitePress 文档站源码
└── README.md                   # 项目总览（本文件）
```

---

## 🚀 快速开始（本地开发）

详细手册请直接阅读：

- **后端与只读 AI 沙箱手册**：[backend/README.md](./backend/README.md)（Python 3.11+ / `uv` / `selfcheck_skills.py` / 29 套 `pytest`）
- **前端 Research OS 手册**：[frontend/README.md](./frontend/README.md)（Node 22+ / `npm ci` / `tsc` / `vitest` / `vite build`）

```bash
# 克隆仓库
git clone https://github.com/qianxi-00/My_Blog.git
cd My_Blog

# 后端快速验证与启动
cd backend && python3 scripts/selfcheck_skills.py
uvicorn app.main:app --reload --port 8000

# 另开终端启动前端
cd ../frontend && npm ci && npm run dev
```

---

## 🔗 API 路由与开放协议

所有业务接口挂载在 `/api/v1` 下（共 **27 个路由模块**），另有 **10 条开放协议端点**挂载于站点根路径：

| 分类 | 路径前缀 | 说明 |
| --- | --- | --- |
| 内容与检索 | `/api/v1/articles`、`/hotspots`、`/prompts`、`/search`、`/collections` | 文章、热点与 5 条教学专栏、Prompt A/B 竞技场、`<35ms` 统一 BM25 搜索、9 部专著书架 |
| 研究与知识 | `/api/v1/compare`、`/deck`、`/radar`、`/benchmarks`、`/roadmaps`、`/papers`、`/briefings` | 架构对决、SM-2 闪卡、技术雷达、帕累托榜、6 大路线图、论文库、工程精读周刊 |
| 双端只读 AI | `/api/v1/chat`、`/api/v1/agent` | 小魄罗 SSE、Prompt 实验室/润色、多模态 OCR/ASR、会话同步与独立沙箱工作台 |
| 社区与互动 | `/api/v1/forum`、`/comments`、`/reactions`、`/subscribe` | 极客论坛（带缓存与采纳治理）、评论审核、表情反应、邮件订阅 |
| 运维与基础 | `/api/v1/auth`、`/users`、`/admins`、`/admin/ops`、`/hotspot-pipeline`、`/stats`、`/upload`、`/settings` | 邮箱 OTP 鉴权、个人中心、流水线与反 Slop 质量雷达、6 域档案馆统计、上传与配置 |
| 根路径开放协议 | `/feed.xml`、`/rss.xml`、`/atom.xml`、`/feed.json`、`/feed/custom.{xml,json}`、`/sitemap.xml`、`/llms.txt` | 标准 RSS/Atom/JSON Feed、定制主题订阅、站点地图与 LLM 友好索引 |

---

## 🚀 部署与 CI/CD

推送至 `master` 分支（触及 `backend/`、`sandbox/` 或 `frontend/`）自动触发 [ci-cd.yml](./.github/workflows/ci-cd.yml)：

1. **`backend-checks`**：运行 `backend/scripts/selfcheck_skills.py`（零写库与只读沙箱契约）与 Wave 2~9 核心 `pytest` 回归套件。
2. **`frontend-checks`**：在 GitHub Actions Runner 上执行 `npm ci` → `npx tsc --noEmit` → `npx vitest run` → `npm run build`（自动生成 `.gz` 预压缩产物）。
3. **`deploy`**：按 `git diff` 判定后端/前端变更，后端通过 `scripts/ci/deploy_backend.sh` 双镜像自检并切换 `qianxi-blog` 与 `qianxi-agent-sandbox`（失败自动回滚）；前端通过 `scripts/ci/deploy_frontend.sh` 原子替换 `/var/www/blog/dist`、保留 3 天旧 chunk 并同步刷新静态 SEO HTML 壳资源 hash。

---

## 📄 License

本项目采用 MIT License 协议（如需正式对外开源发行，请补充根目录 `LICENSE` 文件）。

<p align="center">
  <strong>Made with ❤️ by 千禧</strong>
</p>
