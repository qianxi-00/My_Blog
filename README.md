<p align="center">
  <img src="https://img.shields.io/badge/Version-6.0%20Research%20OS%20Finale-blue" alt="Version">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%2B%20SQLite%20WAL-009688" alt="FastAPI + SQLite WAL">
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%206-646CFF" alt="React 19 + Vite 6">
  <img src="https://img.shields.io/badge/AI-Agentic--SAG2%20%2B%20Read--Only%20Sandbox-orange" alt="Agentic-SAG2 + Read-Only Sandbox">
  <img src="https://img.shields.io/badge/Tests-1220%2B%20Automated%20Gates-brightgreen" alt="1220+ Tests">
</p>

<h1 align="center">🚀 DevLog v6 Research OS — 千禧的个人 AI 研究操作系统</h1>

<p align="center">
  <strong>集 4×4=16 对称可折叠极客矩阵、20 大统一研究模块（16+ 科研交互实验舱）、Anti-Slop v4 循证产文与 625+ 篇存量深度重写（总翻新 860+ 篇，覆盖全站 68%+）、<code>&lt;35ms</code> SAG2 FTS5 倒排检索、全站公开协议 100% Weak ETag <code>304</code> 零拷贝缓存、4 层物理只读 AI 沙箱与 1,220+ 项自动化 CI 门禁全绿于一体的全栈 AI 工程知识平台。</strong>
</p>

<p align="center">
  <a href="#-项目简介">项目简介</a> •
  <a href="#-生产架构概览">生产架构</a> •
  <a href="#-十六大极客能力矩阵与二十大研究模块终态规格">研究模块</a> •
  <a href="#-核心指标与工程纪律">核心指标</a> •
  <a href="#-项目结构">项目结构</a> •
  <a href="#-快速开始本地开发">快速开始</a> •
  <a href="#-api-路由与-ai-native-开放协议">API 与协议</a> •
  <a href="#-部署与-cicd">部署与 CI/CD</a> •
  <a href="https://qianxi-00.github.io/My_Blog/" target="_blank">📚 文档站</a> •
  <a href="https://blog.qianxi7988.me" target="_blank">🏠 在线博客</a>
</p>

---

## 📌 项目简介

`My_Blog`（**DevLog v6 Research OS**）是一个持续在线运行的个人全栈 AI 技术博客与研究操作系统，线上地址：[blog.qianxi7988.me](https://blog.qianxi7988.me)。

历经 **23 个并行工程波次（Wave 1 ~ Wave 23）** 演进至 v6 终态，平台围绕五条核心工程主线完成完整闭环：

- **4×4=16 对称极客方阵 & 全站 5 模块折叠生态**：首页严格按 `4 大分类 × 4 板块 = 16` 零缺角满格方阵排布，支持首页全部 **5 大主模块独立及全局折叠收起**（状态持久化于 `localStorage['devlog:home-sections:v1']`）；配合 **24 组 `g`-chord 快捷键**、`Cmd/Ctrl + K` 命令面板（0.2ms 瞬时概念卡 + BM25 倒排检索）与 **Network-First PWA 离线飞行阅读仓**，串联 **20 大统一研究模块**。
- **Anti-Slop v4 循证产文管线 & 625+ 篇存量深度重写**：独立低优容器 `qianxi-hotspot-worker` 驱动 `LangGraph` 状态机（`paper_tools.py` 抽真表/防竖线碎列/提取官方代码仓、`planner.py`/`writer.py` 图表代码配额与 Mermaid 括号自愈、`quality_gates.py` 公式表格确定性自愈与 2026 反八股熔断、`lock_and_queue.py` 4 层参考消毒）；同步完成 **625+ 篇存量热点外科手术式重写 + 235 篇确定性去噪（总翻新 860+ 篇，覆盖全站 68%+）** 与 5 条系统化教学专栏（56 讲），配合 `verify_articles.py` 零告警巡检状态。
- **`<35ms` SAG2 FTS5 倒排检索 + 全站 Weak ETag `304` 零拷贝缓存**：全站发布/编辑/删除经 `sync_hook.py` 与跨进程文件锁 `.sag2_write.lock`（`fcntl.flock`）实时增量写入 `sag2_corpus.db`；统一检索 `GET /api/v1/search` 走 `search_passages_grouped_fast`（`<35ms`，连字符/arXiv 冒号专名零误判 + `mtime_ns` ETag `304`）；**全站公开只读 API 与 AI-Native 开放协议（`/llms.txt`、`/llms-full.txt`、`/api/v1/feeds/ai-manifest.json`、`/rss.xml`、`/atom.xml`、`/feed.json`、`/sitemap.xml`）100% 覆盖 Weak ETag `304 Not Modified` 零拷贝字节缓存**。
- **4 层物理只读双端多模态 AI 体系**：永久物理删除 `execute_sql.py`、`call_api.py` 与全部写业务技能。前台小魄罗（`DesktopPet`）与后台独立容器 **`qianxi-agent-sandbox`**（`Claude Agent SDK` + `uid=10001` + `--read-only` + `--cap-drop=ALL` + `:ro` 脱敏语料卷 + `sag2_corpus.db` `journal_mode=DELETE` + `?mode=ro` + `PreToolUse` 白名单钩子）共享 **Agentic-SAG2**（`arXiv:2610.22588v2` + 硬锁原生 `jev-1.13-free`），支持深度思考/联网双开关、500K 上下文仪、`PaddleOCR-VL-1.8` 图表/PDF 解析与硅基流动双免费 ASR 语音输入。
- **双 AST 静态防线、纵深安全头与 1,220+ 项自动化 CI 门禁全绿**：主库列表查询保持 **`O(1)` 常数级 ORM**（`≤4` 条 SQL），限流器采用 **`MAX_BUCKETS = 8192` LRU** 淘汰，边缘 Nginx 配齐 **6/6 安全响应头（含 Pyodide 兼容 CSP）** + FastAPI 源站纵深安全头；内置 **双 TypeScript AST 静态防线**（61 页 React #310 零早返回后 Hook 守卫 + 全仓 0 原生 `alert()` 守卫），支撑 **1,220+ 项自动化 CI 门禁全绿**。

> 仓库仅追踪源码、运维/部署脚本、CI 配置与文档；构建产物、密钥 `.env`、日志与数据库文件绝不进入 Git，公开仓库严禁出现任何真实服务器 IP 或明文凭据（生产节点统一标记为 `<生产服务器>`）。

---

## 🌐 生产架构概览

```text
用户 ──▶ Cloudflare (橙云代理 + /data/* 边缘缓存 5m)
          └──▶ 宿主 Nginx (:443, real_ip=CF-Connecting-IP, HTTP/2, 6/6 安全响应头含 Pyodide 兼容 CSP)
                ├─ /              → /var/www/blog/dist（React BrowserRouter SPA + 预渲染 SEO 静态壳）
                ├─ /assets/*      → 30d immutable（保留 3 天旧 chunk + .gz pre-compression）
                ├─ /data/*        → AIHOT 2.0 静态 JSON
                ├─ /uploads/*     → 静态图片资源（30d 缓存）
                └─ /api/          → <回环地址>:8000 → Docker qianxi-blog (:7860, proxy_buffering off)

Docker 博客容器栈（宿主机: <生产服务器>, docker network: blog-net）
├─ qianxi-blog            FastAPI 主后端（--workers 2, 1536MB / 2 vCPU）
│                         SQLite WAL (blog.db) + 跨进程锁增量写入 sag2_corpus.db
│                         27 个 /api/v1 路由模块 + 13 条根路径/开放协议端点 (100% Weak ETag 304)
├─ qianxi-agent-sandbox   独立物理只读 Claude Agent SDK 沙箱（:7865 仅内网, 384MB / 0.75 vCPU）
│                         --read-only --cap-drop=ALL --security-opt=no-new-privileges uid=10001
│                         仅 :ro 挂载 /data/blog/data/sag2:/workspace/corpus:ro（绝不挂载 blog.db）
├─ qianxi-hotspot-worker  独立低优写稿工作池容器（复用 qianxi-blog:current，Anti-Slop v4）
└─ magpie                 统一模型网关（http://magpie:3425，OpenAI + Anthropic 双协议）
                          路由组 group/blog-main（轮询 DeepSeek-V4.1-1214，原生 thinking 开关）
```

> ⚠️ **生产红线**：前端构建一律在 **GitHub Actions Runner** 执行，**绝不在生产服务器运行 `npm/node` 构建**；容器时区为 **UTC**、宿主机为 **CST（UTC+8）**，跨边界比较统一用 `_now_bj()`；AI 侧永久保持 **100% 物理只读**，`sag2_corpus.db` 必须维持 `PRAGMA journal_mode = DELETE`。

---

## 🧭 十六大极客能力矩阵与二十大研究模块（终态规格）

首页 `Home.tsx` 以严格 **`4 分类 × 4 板块 = 16` 对称满格方阵** 呈现生态入口，且全站首页 **5 大主模块均支持独立与全局折叠收起**（`localStorage['devlog:home-sections:v1']`）。全站统一导航与 **24 组 `g`-chord 快捷键** 串联全部 **20 大研究模块（16+ 深度交互科研实验舱）**：

| # | 模块名称 | 路由 | 快捷键 | DevLog v6 终态核心能力 |
| --- | --- | --- | --- | --- |
| 1 | 神经知识星图 | `/constellation` | `g c` | **BFS 知识寻路** + **`1-Hop/2-Hop` 邻域聚焦** + 下一跳前沿推荐 + 56 讲打卡与高清 PNG 导出 |
| 2 | 透明观测台 | `/observatory` | `g o` | HTTP `304` 实时基准台、SAG2 语料健康度、反 Slop 质量雷达与 `<35ms` FTS5 延迟探针 |
| 3 | 算法与显存实验室 | `/lab` | `g l` | **12 大交互仿真** + JS Web Worker / 按需 Pyodide WASM 双沙箱 + 本地 LRU 保险箱与免后端 `?share=` 直链（**全站文章 Python/JS 代码块一键送入沙箱**） |
| 4 | 架构对决矩阵 | `/compare` | `g m` | **`2×4=8` 横向架构/模型对决矩阵** + **LaTeX `booktabs` 三线表**一键导出 |
| 5 | 间隔重复闪卡与统考 | `/deck` | `g d` | SM-2 复习队列 + 10 题抽考 + **`/deck?mode=exam` 五大 AI 专栏 12 题限时通关统考**与 **`2× Retina PNG / 矢量 SVG` 防伪学术荣誉证书（`DL-2026-XXXX`）** |
| 6 | 定制 RSS / OPML | `/digest` | `g s` | 高信噪比主题订阅聚合，实时生成 `/feed/custom.{xml,json}`、Webhook 模板与标准 OPML |
| 7 | AI 技术雷达与 ADR | `/radar` | `g t` | 2026 四象限技术雷达 + **团队 AI 技术栈组合评估器**与 **ADR `.md` 架构决策记录导出** |
| 8 | 论文拆解与审稿台 | `/deconstruct` | `g x` | **0ms 反 Slop 段落热力图** + **NeurIPS/ICLR 五维顶会审稿评分卡** + **Rebuttal 行动清单** + **4 视角 SSE 论文审稿** |
| 9 | 核心概念血缘词典 | `/glossary` | `g w` | **80 词条硬核概念血缘词典**（`ConceptGlossaryPopover` 支持前置基石➔当前➔进阶变体浮层内零跳出连跳 + **一键锻造 SM-2 闪卡** + 分领域公式速查手册 `.md`） |
| 10 | 模型帕累托与比武台 | `/benchmarks` | `g b` | **22 模型帕累托前沿** + **六维雷达比武台** + **Prompt Cache 月度 API 账单模拟器** + 本地 GPU 显存匹配 |
| 11 | 六大通关路线图 | `/roadmaps` | `g k` | **6 大路线图 161 节点** + **DAG 先修高亮** + **周度冲刺排期**与 `.ics` 日历导出 |
| 12 | 架构图与公式工坊 | `/studio` | `g u` | **12 套 Mermaid 架构图 / PyTorch 公式双生模板** + 本地 LRU 保险箱与 `?share=` 直链（**全站服务端 Mermaid 图一键透传 `data-mermaid-source` 跳入二创**） |
| 13 | 论文与文献篮探索器 | `/papers` | `g e` | 聚合 arXiv 与 GitHub 开源代码，文献篮支持 **Overleaf `.bib` + LaTeX `booktabs` 三线表 + Zotero `.ris`** 导出 |
| 14 | 工业算力与集群计算器 | `/calculators` | `g v` | **`3×2=6` 工业计算器**：ZeRO+Muon 训练 / NVLink·IB 集合通信 / SAG2 vs HNSW TCO / vLLM 在线并发与自建 vs API 盈亏平衡 / **Prefill-Decode 分离跨机 KV 传输仿真** / **BF16·FP8·AWQ·NF4·BitNet 全精度量化损益** |
| 15 | 9 部数字技术专著书架 | `/collections` | `g z` | 4 部原创硬核专著 + 5 部教学专栏（56 讲）+ 实时阅读进度环 + **自包含离线 `.html` 电子书编译** |
| 16 | 个人科研工作台 | `/workspace` | `g y` | **数字学术护照 `devlog-research-os-passport.json`** 跨设备无损合并（含确定性校验摘要）与第二大脑总控 |
| 17 | 大模型机理显微镜 | `/inspector` | `g i` | **`4×2=8` 机理显微镜**：BPE / RoPE·YaRN / DeepSeek 无辅助损失 MoE / 采样截断 / **Causal·MLA 注意力热力图** / **IEEE FP8·BF16 位级翻转** / **PagedAttention·Radix 前缀块网格** / **DeepSeek MTP·EAGLE 树状投机解码** |
| 18 | AI 工程精读周刊 | `/briefings` | `g n` | 自动策展的 Import-AI 风格每周工程精读刊期归档与导读 |
| 19 | 关于与系统架构展厅 | `/about` | `g j` | DevLog 设计宣言、系统架构白皮书与实时生态能力总览 |
| 20 | Prompt 工作台 5.0 | `/prompts` | `g p` | 自动变量填槽、**`{{prev_output}}` 多步链式执行**、**双流 A/B 盲测**、**5 维 Linter**、一键编译为 **`SKILL.md` / Cursor `.mdc` / `AGENTS.md` / `mcp-prompt.json`**、SSE 实验室与双 AI 联动 |

> **阅读器全链路联动**：文章详情页目录一键展开 **24 节点贝塞尔 SVG 逻辑脑图**（支持导出 `.opml` / Markmap）；全站正文 Python/JS 代码块一键送入 `/lab` 沙箱，服务端 Mermaid 图一键带源码跳入 `/studio` 二创；全站配备 `MediaLightbox` 缩放拖拽灯箱、划线引用工具条、30s AI 导读与旧路径路由别名重定向闭环（`/hotspots/series` & `/series` → `/collections`、`/exam` → `/deck?mode=exam`）。

---

## 📊 核心指标与工程纪律

| 指标维度 | DevLog v6 Research OS 终态指标 |
| --- | --- |
| 检索冷查性能 | `GET /api/v1/search` 走 `search_passages_grouped_fast` 严格 **`<35ms`**（连字符/arXiv 冒号专名零误判 + `mtime_ns` Weak ETag `304`） |
| 公开协议缓存 | 全站公开只读 API 与开放协议（含 `/llms.txt`、`/llms-full.txt`、`/api/v1/feeds/ai-manifest.json`、`/rss.xml`、`/atom.xml`、`/feed.json`、`/sitemap.xml`）**100% Weak ETag `304 Not Modified` 零拷贝字节缓存** |
| 安全隔离与响应头 | **4 层物理只读 `qianxi-agent-sandbox`**（`uid=10001`、`--read-only`、`sag2_corpus.db` `journal_mode=DELETE`）+ Nginx **6/6 安全响应头（含 Pyodide 兼容 CSP）** + FastAPI 源站纵深安全头 |
| ORM 与限流保护 | 文章列表与评论树消除隐式 `selectin` 级联，严格 **`O(1)` 常数级**（列表 `≤4` SQL）；限流器 `OrderedDict` LRU 硬上限 **`MAX_BUCKETS = 8192`** |
| 双 AST 静态防线 | **61 页 React #310 零早返回后 Hook 守卫** + **全仓 0 原生 `alert()` 守卫** + 三大重型前端容器瘦身锁（`<450` / `<450` / `<400` 行） |
| 自动化测试门禁 | **1,220+ 项自动化 CI 门禁全绿**（**53+** 后端 `pytest` 文件 + **113+** 前端 `vitest` 文件 + `selfcheck_skills.py` 只读安全契约） |
| 内容治理与产文规模 | 57 篇原创深文（100% 图床镜像与 30s 导读）· **1,266+ 篇 AI 热点（625+ 篇存量热点外科手术式重写 + 235 篇确定性去噪，总翻新 860+ 篇，覆盖全站 68%+，`verify_articles.py` 零告警巡检状态）** · 5 条教学专栏（56 讲）· 9 部专著 · 60 条零 `Other` 工程提示词 |

---

## 📂 项目结构

```text
My_Blog/
├── .github/workflows/
│   ├── ci-cd.yml                      # 只读契约自检 + 全量 Pytest + Vitest + Runner 构建与自动部署
│   └── deploy-docs.yml                # VitePress 文档站自动部署 GitHub Pages
├── sandbox/                           # 独立物理只读 Claude Agent SDK 沙箱镜像（uid=10001, --read-only）
├── backend/                           # FastAPI 主后端（详见 backend/README.md）
│   ├── app/api/v1/                    # 27 个 REST 路由模块 + feeds.py 13 条开放协议路由
│   ├── app/services/sag2/             # Agentic-SAG2 无向量多跳检索、快速 FTS5 与跨进程增量同步
│   ├── app/services/hotspot_pipeline/ # Anti-Slop v4 流水线（paper_tools / planner / writer / quality_gates）
│   ├── scripts/selfcheck_skills.py    # 零写库红线 & 只读沙箱契约自检
│   └── tests/                         # 53+ 个 pytest 测试文件
├── frontend/                          # React 19 Research OS SPA（详见 frontend/README.md）
│   ├── pages/                         # 61 个页面（20 大统一研究模块 + 内容/社区/用户中心/管理后台）
│   ├── components/                    # ConceptGlossaryPopover、CommandPalette、DesktopPet、MediaLightbox 等
│   ├── utils/                         # promptTemplates、agentSkillCompiler、examEngine、researchPassportBundle 等
│   ├── public/sw.js                   # Network-First 零陈旧风险智能 Service Worker
│   └── __tests__/                     # 113+ 个 vitest 测试文件（含双 AST 静态防线与性能/路由守卫）
├── scripts/                           # CI 部署脚本（ci/）、高产档巡检脚本（bulk/）、AIHOT 抓取与台账脚本
├── docs/                              # VitePress 官方文档站源码
└── README.md                          # 项目总览（本文件）
```

---

## 🚀 快速开始（本地开发）

详细手册请直接阅读：

- **后端与只读 AI 沙箱手册**：[backend/README.md](./backend/README.md)（Python 3.11+ / `uv` / `selfcheck_skills.py` / 53+ 套 `pytest`）
- **前端 Research OS 手册**：[frontend/README.md](./frontend/README.md)（Node 22+ / `npm ci` / `tsc` / `vitest` / `vite build`）

```bash
# 克隆仓库
git clone https://github.com/qianxi-00/My_Blog.git
cd My_Blog

# 后端安全契约自检与启动
cd backend && python3 scripts/selfcheck_skills.py
uvicorn app.main:app --reload --port 8000

# 另开终端启动前端
cd ../frontend && npm ci && npm run dev
```

---

## 🔗 API 路由与 AI-Native 开放协议

所有业务接口挂载在 `/api/v1` 下（共 **27 个路由模块**），另有 **13 条开放协议路由绑定**支持全站 **100% Weak ETag `304` 零拷贝缓存**：

| 分类 | 路径前缀 | 说明 |
| --- | --- | --- |
| 内容与检索 | `/api/v1/articles`、`/hotspots`、`/prompts`、`/search`、`/collections` | 文章、热点与 5 条专栏、Prompt 工作台 5.0、`<35ms` 统一 BM25 搜索、9 部专著书架 |
| 研究与知识 | `/api/v1/compare`、`/deck`、`/radar`、`/benchmarks`、`/roadmaps`、`/papers`、`/briefings` | `2×4=8` 对决、SM-2/认证统考、技术雷达、22 模型榜、161 节点路线图、文献篮、精读周刊 |
| 双端只读 AI | `/api/v1/chat`、`/api/v1/agent` | 小魄罗 SSE、Prompt 实验室/A/B/润色、4 视角审稿、OCR/ASR、会话同步与独立沙箱工作台 |
| 社区与互动 | `/api/v1/forum`、`/comments`、`/reactions`、`/subscribe` | 极客论坛（含 8 场旗舰辩论与立场投票）、Peer-Review 评论、表情洞察与订阅 |
| 运维与基础 | `/api/v1/auth`、`/users`、`/admins`、`/admin/ops`、`/hotspot-pipeline`、`/stats`、`/upload`、`/settings` | 邮箱 OTP 鉴权、个人中心、流水线与质量雷达、档案馆分析、上传自愈与静态缓存控制台 |
| AI-Native 开放协议 | `/llms.txt`、`/llms-full.txt`、`/api/v1/feeds/ai-manifest.json`、`/rss.xml`、`/atom.xml`、`/feed.xml`、`/feed.json`、`/feed/custom.{xml,json}`、`/sitemap.xml` | 面向人类订阅器与 AI Agent 的全套机器可读协议（**100% Weak ETag `304 Not Modified`**） |

---

## 🚀 部署与 CI/CD

推送至 `master` 分支（触及 `backend/`、`sandbox/` 或 `frontend/`）自动触发 [ci-cd.yml](./.github/workflows/ci-cd.yml)；推送至 `docs/` 自动触发 VitePress 文档站构建发布：

1. **`backend-checks`**：运行 `backend/scripts/selfcheck_skills.py`（零写库与只读沙箱契约）与 Wave 2 ~ Wave 23 全量 `pytest` 回归套件。
2. **`frontend-checks`**：在 GitHub Actions Runner 上执行 `npm ci` → `npx tsc --noEmit` → `npx vitest run`（含双 AST 守卫与首屏懒加载卫生守卫）→ `npm run build`（自动生成 `.gz` 预压缩产物）。
3. **`deploy`**：按 `git diff` 判定后端/前端变更，后端通过 `scripts/ci/deploy_backend.sh` 双镜像自检并切换 `qianxi-blog` 与 `qianxi-agent-sandbox`（失败自动回滚）；前端通过 `scripts/ci/deploy_frontend.sh` 原子替换 `/var/www/blog/dist`、保留 3 天旧 chunk 并同步刷新静态 SEO HTML 壳资源 hash。

---

## 📄 License

本项目采用 MIT License 协议（如需正式对外开源发行，请补充根目录 `LICENSE` 文件）。

<p align="center">
  <strong>Made with ❤️ by 千禧</strong>
</p>
