<p align="center">
  <img src="https://img.shields.io/badge/Version-2.0-blue" alt="Version">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
  <img src="https://img.shields.io/badge/Status-Active-success" alt="Status">
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%2B%20SQLite%20WAL-009688" alt="FastAPI + SQLite WAL">
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%206-646CFF" alt="React 19 + Vite 6">
  <img src="https://img.shields.io/badge/AI-LangChain%20%2B%20LangGraph-orange" alt="LangChain + LangGraph">
</p>

<h1 align="center">🚀 DevLog / My_Blog — 千禧的个人 AI 技术博客系统</h1>

<p align="center">
  <strong>面向 AI 技术内容自动化生产、论文深度解读、AIHOT 资讯聚合与全栈内容运营的个人博客平台。</strong>
</p>

<p align="center">
  <a href="#-项目简介">项目简介</a> •
  <a href="#-核心架构与功能">核心架构与功能</a> •
  <a href="#-技术栈">技术栈</a> •
  <a href="#-项目结构">项目结构</a> •
  <a href="#-快速开始">快速开始</a> •
  <a href="#-api-路由概览">API 路由</a> •
  <a href="#-部署与-cicd">部署与 CI/CD</a> •
  <a href="https://qianxi-00.github.io/My_Blog/" target="_blank">📚 文档站</a> •
  <a href="https://blog.qianxi7988.me" target="_blank">🏠 在线博客</a>
</p>

---

## 📌 项目简介

`My_Blog`（DevLog）是一个在线运行的全栈个人 AI 技术博客系统，线上地址：[blog.qianxi7988.me](https://blog.qianxi7988.me)。

后端基于 **FastAPI + SQLAlchemy 2.0 (async) + SQLite WAL**，前端基于 **React 19 + TypeScript + Vite 6 + Tailwind CSS 3**。除传统博客文章外，系统已演化为完整的 AI 内容生产与运维平台：

- **高产档 AI 热点自动生产流水线**：基于 LangGraph + 多并发 Worker，从 arXiv 选题库自动抓取论文、并发撰写深度技术解读、自动配论文原图或自绘 SVG 数据图、经程序结构闸与 LLM 审稿后按槽位自动发布（日配额 42 篇）。
- **AIHOT 2.0 资讯矩阵**：定时同步 AI 日报、周报/月报、模型排行榜与额度重置信息。
- **双 AI 能力体系**：公开侧 A-RAG 智能看板娘（LangChain `create_agent` + SSE 推理流）与后台 AI 运维助手（50+ 业务技能 + 26 项 CI 契约自检）。
- **完整社区与内容管理**：技术文章、Prompt 提示词库、技术论坛、用户注册/邮箱验证/个人工作台、评论治理、邮件订阅与管理后台。
- **现代化 CI/CD 与运维闭环**：GitHub Actions 自动检查并在 Runner 构建前端、服务器零构建原子替换（保留旧 chunk 防白屏）、后端镜像自检 + 自动回滚、每日 SQLite 热备与自动化运行台账。

> 仓库只追踪源码、迁移/运维脚本、CI 配置与文档；构建产物、密钥 `.env`、运行日志、数据库文件与大媒体资源不进入 Git。

---

## 🌐 生产架构概览

```text
用户 ──▶ Cloudflare (CDN / 橙云代理) ──▶ 宿主 Nginx (:443, real_ip + HTTP/2 + certbot)
                                            ├─ /              → /var/www/blog/dist（React 静态产物，SPA fallback）
                                            ├─ /assets/*      → 长缓存 immutable（部署保留 3 天旧 chunk）
                                            ├─ /data/*        → AIHOT 静态 JSON（CF 边缘缓存 5 分钟）
                                            ├─ /uploads/*     → 静态图片资源（30 天缓存）
                                            └─ /api/v1/*      → 127.0.0.1:8000 → Docker qianxi-blog (:7860)

Docker 容器层（docker network: blog-net）
├─ qianxi-blog          FastAPI + Uvicorn (--workers 2, --proxy-headers)，挂载 /data/blog/data:/data
└─ magpie               统一 OpenAI 兼容模型网关（http://magpie:3425/v1）

宿主常驻与定时任务（CST / UTC+8）
├─ systemd: blog-hotspot-worker.service   docker exec 进容器运行 4 并发热点写稿工作池
└─ cron (/etc/cron.d/)                    选题采集/入队/成品体检/图床推图/AIHOT同步/DB热备/运行台账
```

> ⚠️ **生产红线**：前端构建只在 **GitHub Actions Runner** 执行，**绝不在生产服务器跑 `npm run build`**；容器内时间为 **UTC**、宿主为 **CST（UTC+8）**，所有跨边界时间比较必须显式换算。

---

## ✨ 核心架构与功能

### 🔥 高产档 AI 热点流水线（主力内容引擎）

基于 `LangGraph StateGraph` 与 SQLite 任务队列实现无人值守的每日技术长文生产：

| 环节 | 实现模块 | 说明 |
|---|---|---|
| 选题采集 | `scripts/bulk/harvest_topics.py` | 抓取近 6 个月 arXiv 6 大学科列表页与摘要，写入 `hotspot_topic_bank` |
| 配额排槽 | `scripts/bulk/enqueue_jobs.py` | 按 7 类题材比例生成当日 `hotspot_gen_jobs`，均分 `08:00–23:00`（CST）槽位 |
| 并发工作池 | `backend/app/workers/hotspot_worker.py` | 4 并发协程原子抢占到点任务，单实例 PID 守卫 + 启动自动回收僵死 `running` |
| 规划与查重 | `backend/app/services/hotspot_pipeline/bulk.py` | 读取 arXiv 全文产出 6–9 节计划，近 5 天标题 `difflib` 相似度硬拦截（`< 0.75`） |
| 并发写节与配图 | `writer.py` / `harness.py` / `paper_tools.py` / `charts.py` | 多节并发写作 + 多源补充检索（GitHub/HF）+ 论文原图或统一主题自绘 SVG 图表 |
| 质量闸与审稿 | `graph.py` | 程序闸（图 ≥ 1 且 图+表 ≥ 3、表 ≥ 2、Mermaid ≥ 2、正文 ≥ 4500 中文字、标题 ≤ 32 字、参考资料 ≥ 4 条）+ LLM 审稿（高产档 ≥ 80 过审 / ≥ 76 兜底） |
| 图床与体检 | `scripts/bulk/push_figures_watch.sh`、`verify_articles.py` | 宿主定时批量推图至图床仓库，每 30 分钟对当日已发布文章做图表与外链 200 体检 |

同时保留常规档单篇流水线（`POST /api/v1/hotspot-pipeline/run` 或 `/cron`，支持 `hot` / `curriculum` / `rework_file` 回炉模式）。

### 🤖 双 AI 能力体系

| 模块 | 实现位置 | 说明 |
|---|---|---|
| 公开 A-RAG 看板娘 | `backend/app/services/arag_agent.py` | LangChain `create_agent` 工具循环，SSE 实时流式输出 `reasoning`/`tool_start`/`tool_result`/`text`/`done`，支持文章/证据块/热点检索与站内导航 |
| 后台 AI 运维助手 | `backend/app/services/agent/` | 50+ 业务技能（覆盖文章、热点、评论、论坛、用户、Prompt、订阅、统计、批量操作等）+ 只读安全默认 + `backend/scripts/selfcheck_skills.py` 26 项 CI 契约自检 |
| 统一模型路由 | `backend/app/services/llm_router.py` | OpenAI 兼容多模型 fallback 链；生产环境统一接入 `magpie` 模型网关 |

### 📰 AIHOT 2.0 资讯与站内内容

| 模块 | 前端路由 | 说明 |
|---|---|---|
| 热点深度解读 | `/#/hotspots`、`/#/hotspots/:id` | 5 大标准分类（AI模型 / AI基础设施 / AI应用 / AI安全 / AI产品）、专题标签、评论、参考来源 |
| AI 日报 / 周报 / 排行榜 / 额度重置 | `/#/ai-daily`、`/#/ai-weekly`、`/#/leaderboard`、`/#/ai-resets` | 宿主脚本定时抓取外部 AIHOT 数据写入 `dist/data/` 静态 JSON |
| 技术文章与归档 | `/#/articles`、`/#/articles/:id`、`/#/archives` | Markdown 渲染（GFM / KaTeX / Mermaid / XMind / 代码高亮）、可追问 AI 导读卡、时间轴与主题归档 |
| Prompt 提示词库 | `/#/prompts`、`/#/prompts/:id` | 多分类提示词展示、后台审核、支持 Coze 定时同步 |
| 用户系统与论坛 | `/#/login`、`/#/register`、`/#/user`、`/#/write`、`/#/forum` | 邮箱验证码认证、三级权限、个人工作台、作者主页、论坛发帖/回复/采纳/举报治理 |
| 管理后台 | `/#/admin/*` | 仪表盘统计、文章/热点/评论/Prompt/用户/订阅管理、AI 助手工作台、站点设置 |

### 🎨 前端性能与交互体验

- **构建期 Tailwind 编译**：移除运行时 CDN JIT 与阻塞 Google Fonts 请求，显著压缩首屏传输体积。
- **路由级按需分包**：`lazyWithRetry` 懒加载 + 部署期保留旧 chunk，避免发版期间老标签页切页报 `Failed to fetch dynamically imported module`。
- **首屏与加载体验**：内联启动动画（Boot Splash）、防闪白暗色主题引导脚本、全局骨架屏（`Skeleton.tsx`）与 `prefers-reduced-motion` 无障碍支持。
- **XSS 安全边界**：用户侧可提交内容（评论、论坛、聊天、Prompt）默认禁用原始 HTML 并经 `rehype-sanitize` 消毒。

---

## 🛠️ 技术栈

### 后端

| 技术 | 版本 / 说明 |
|---|---|
| Python | `3.11+`（容器基础镜像 `python:3.11-slim`） |
| FastAPI / Uvicorn | `0.115.6` / `0.34.0`，异步 ASGI，2 workers |
| SQLAlchemy / aiosqlite | `2.0.36` / `0.20.0`，SQLite WAL 模式 + `AsyncAdaptedQueuePool`（也兼容 MySQL） |
| LangChain / LangGraph | `langchain==1.4.2`、`langchain-openai==1.6.6`、`langgraph>=1.2,<2` |
| OpenAI SDK / httpx | `openai==3.19.2`、`httpx==0.28.1` |
| Pydantic Settings | `2.7.1`，环境变量与 `.env` 配置管理 |
| 鉴权与安全 | `python-jose[cryptography]`（JWT）、`passlib` + `bcrypt`（线程池异步验密） |
| Markdown 解析 | `markdown`、`beautifulsoup4`、`pygments`、`pyyaml` |

### 前端

| 技术 | 版本 / 说明 |
|---|---|
| React / React DOM | `19.2.4` |
| TypeScript | `5.8.x` |
| Vite | `6.2.x` |
| Tailwind CSS | `3.4.x`（构建期 PostCSS 编译） |
| React Router | `7.13.x`（`HashRouter`） |
| Markdown 与可视化 | `react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`rehype-highlight`、`rehype-sanitize`、`mermaid`、`recharts`、`xmind-embed-viewer` |
| 编辑器与图标 | `@uiw/react-md-editor`、`react-easy-crop`、`lucide-react` |
| 测试 | `vitest` + `jsdom` |

---

## 📂 项目结构

```text
My_Blog/
├── .github/workflows/
│   ├── ci-cd.yml                       # 自动自检 + Runner 构建前端 + 生产部署与回滚
│   └── deploy-docs.yml                 # VitePress 文档站自动部署 GitHub Pages
├── backend/                            # FastAPI 后端（Docker 镜像构建源）
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── alembic/                        # 历史迁移脚本（现行表/列补齐由 ensure_schema_columns 负责）
│   ├── scripts/
│   │   ├── selfcheck_skills.py         # 后台 Agent 26 项契约自检（CI 必跑）
│   │   └── seed_db.py                  # 历史种子库拼装脚本
│   └── app/
│       ├── main.py                     # FastAPI 入口与 lifespan（补表/补列/默认数据）
│       ├── api/v1/                     # 15 个 REST API 路由模块 + router.py
│       ├── core/                       # config / database / deps / security / ratelimit / prompt
│       ├── models/                     # 17 个 ORM 模型文件（含 hotspot_bulk.py）
│       ├── schemas/                    # Pydantic 请求/响应模型
│       ├── services/
│       │   ├── arag_agent.py           # 公开 A-RAG 看板娘（LangChain create_agent）
│       │   ├── agent/                  # 后台 AI 运维助手（registry / service / skills / tools）
│       │   ├── hotspot_pipeline/       # 热点写稿流水线（graph / harness / bulk / planner / writer / paper_tools / charts / tools / prompts）
│       │   ├── llm_router.py           # 多模型路由与 fallback
│       │   └── ...                     # hot_topic / markdown / email / notification / storage / verification
│       ├── workers/
│       │   └── hotspot_worker.py       # 高产档 4 并发写稿工作池
│       └── utils/
├── frontend/                           # React 19 + Vite 6 前端 SPA
│   ├── App.tsx                         # 路由表（35+ 懒加载页面）
│   ├── index.html                      # 启动动画（Boot Splash）+ 主题防闪白脚本
│   ├── index.css                       # 全局样式、骨架屏、过渡微动效与 reduced-motion 总闸
│   ├── tailwind.config.js / postcss.config.js / vite.config.ts
│   ├── api/                            # Axios API 客户端封装
│   ├── components/                     # MarkdownContent / Skeleton / DesktopPet / AgentProcessStrip 等
│   ├── contexts/ / layouts/ / utils/
│   └── pages/                          # 前台内容、AIHOT、社区、用户中心、管理后台页面
├── scripts/
│   ├── bulk/                           # 高产档宿主脚本（harvest_topics / enqueue_jobs / verify_articles / daily_report / push_figures_watch）
│   ├── ci/                             # 生产部署脚本（deploy_backend.sh / deploy_frontend.sh）
│   ├── ops/                            # 自动化运行台账脚本（activity_commit.py）
│   ├── fetch_ai_daily.py / fetch_ai_extras.py / fetch_ai_leaderboard.py
│   └── wkq_migration/                  # 历史博客迁移脚本留档
├── ops/
│   ├── activity/                       # 每日自动化运行台账（YYYY-MM-DD.md）
│   └── cron/                           # 宿主 cron 配置留档
├── docs/                               # VitePress 项目文档站源码
├── AGENTS.md                           # 站内运维约定、实测现状与完整期次演进记录
├── DEPLOY.md                           # 部署补充说明（含历史记录）
└── README.md                           # 项目总览（本文件）
```

---

## 🚀 快速开始（本地开发）

### 1. 环境要求

| 依赖 | 建议版本 |
|---|---|
| Python | `3.11+` |
| Node.js | `22+`（与 CI 一致，最低 `20+`） |
| npm | `10+`（请使用 `npm`，不要混用 `pnpm`） |
| 数据库 | 默认内置 **SQLite WAL**，零额外数据库安装 |

### 2. 克隆与配置后端

```bash
git clone https://github.com/qianxi-00/My_Blog.git
cd My_Blog/backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

创建 `backend/.env`（不要提交到 Git）：

```ini
# 数据库（默认 SQLite）
DB_TYPE=sqlite
DB_PATH=./blog.db

# 初始管理员与 JWT
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PASSWORD=change_me_strong_password
JWT_SECRET_KEY=change_me_to_a_long_random_secret
JWT_ACCESS_TOKEN_EXPIRE_MINUTES=1440

# OpenAI 兼容模型接口（对话 / A-RAG / 后台 Agent）
OPENAI_API_KEY=your_api_key
OPENAI_API_BASE=https://your-gateway/v1
OPENAI_MODEL=your-model-id
ZHAIYAO_MODEL=your-model-id
AGENT_API_KEY=your_api_key
AGENT_API_BASE=https://your-gateway/v1
AGENT_MODEL=your-model-id

# 热点写稿流水线（可选，需跑流水线时必填，拒绝静默 fallback）
PIPELINE_API_KEY=your_pipeline_key
PIPELINE_API_BASE=https://your-gateway/v1
PIPELINE_MODEL=your-model-id
PIPELINE_CRON_KEY=change_me_cron_secret

# Redis（默认关闭即可）
REDIS_ENABLED=false

# 应用与站点
DEBUG=true
SITE_URL=http://localhost:5173
```

启动后端与运行自检：

```bash
# 运行 26 项后台 Agent 技能契约自检
python backend/scripts/selfcheck_skills.py

# 启动开发服务（首次启动自动建表并补齐默认配置）
cd backend
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

启动后可访问：
- Swagger 文档：`http://localhost:8000/docs`
- 健康检查：`http://localhost:8000/health`

### 3. 启动前端

```bash
cd frontend
npm ci

cat > .env.local <<'EOF'
VITE_API_BASE_URL=http://localhost:8000
EOF

npm run dev
```

常用前端校验命令：

```bash
cd frontend
npx tsc --noEmit   # 类型检查
npm test           # Vitest 测试
npm run build      # 生产构建（生产环境需确保 VITE_API_BASE_URL 为空字符串）
```

---

## 🔗 API 路由概览

所有后端接口挂载在 `/api/v1` 下（健康检查为 `/health`）：

| 模块 | 路径前缀 | 说明 |
|---|---|---|
| 认证 | `/api/v1/auth` | 登录、邮箱验证码、注册、Token 刷新、密码重置 |
| 用户 | `/api/v1/users` | 用户资料、作者主页、收藏、通知、关注、前台投稿 |
| 管理员 | `/api/v1/admins` | 管理员账号与后台管理接口 |
| 文章 | `/api/v1/articles` | 文章 CRUD、归档、点赞、AI 导读卡、Markdown 导入 |
| 热点 | `/api/v1/hotspots` | AI 热点列表/详情/来源/分类统计/后台管理 |
| 热点流水线 | `/api/v1/hotspot-pipeline` | 手动触发（`/run`）、cron 触发（`/cron`）、运行状态（`/runs`） |
| 评论 | `/api/v1/comments` | 评论、嵌套回复、点赞、举报、后台审核 |
| 论坛 | `/api/v1/forum` | 版块、主题帖、回复、采纳解答、治理 |
| Prompt | `/api/v1/prompts` | Prompt 提示词展示、投稿与审核 |
| AI 聊天 | `/api/v1/chat` | 公开 A-RAG SSE 对话（`/message/agentic`）、会话历史、Prompt 实验室 |
| 后台 Agent | `/api/v1/agent` | 管理后台 AI 运维助手流式对话与会话管理 |
| 上传 | `/api/v1/upload` | 图片/头像/论坛附件上传与读取 |
| 统计 | `/api/v1/stats` | PV/UV 访问统计与后台仪表盘 |
| 站点设置 | `/api/v1/settings` | 站点基础信息与功能开关 |
| 订阅 | `/api/v1/subscribe` | 邮件订阅与退订 |

---

## 🚀 部署与 CI/CD

本项目采用 **GitHub Actions 自动发布**：

1. 推送代码到 `master`（仅改动 `backend/` 或 `frontend/` 时触发；纯 `**/*.md` 或 `docs/**` 不会触发生产部署）。
2. **`backend-checks`**：安装 Python 依赖并执行 `python backend/scripts/selfcheck_skills.py`。
3. **`frontend-checks`**：在 Ubuntu Runner 上执行 `npm ci` → `npx tsc --noEmit` → `npm run build`，上传 `frontend-dist` Artifact。
4. **`deploy`**（按 `git diff` 判定实际变更范围）：
   - **后端**：SSH 到服务器执行 `scripts/ci/deploy_backend.sh` → `docker build` → 镜像内校验可导入与技能数 `> 50` → 合并环境变量切换容器 → 90s 健康检查与公网冒烟 → 失败自动回滚到前一容器。
   - **前端**：下载 Artifact 打包 `scp` 上传 → 服务器执行 `scripts/ci/deploy_frontend.sh` → 三关结构校验 → 保留线上 `uploads/`、`data/`、`.well-known/` 与 3 天内旧 chunk → 原子替换 `/var/www/blog/dist` → 公网验 chunk → 失败自动回滚。

> 详细运维手册、服务器目录约定、高产档流水线参数与历史排障记录见 [AGENTS.md](./AGENTS.md)。

---

## 🧯 常见问题

1. **前端请求打到了 `127.0.0.1:8000`**：生产构建时 `VITE_API_BASE_URL` 必须为空字符串，使请求走同域相对路径 `/api/v1/...`。
2. **热点 worker 定时任务晚 8 小时才触发**：容器默认 UTC，宿主入队写入的 `scheduled_at` 为北京时间（CST），跨边界比较必须统一用北京时间（见 `backend/app/workers/hotspot_worker.py` 的 `_now_bj()`）。
3. **写稿高峰推送后端导致任务重跑**：CI 重建 `qianxi-blog` 容器会中断正在进行的 `hotspot_worker` 任务（重启后自动回收重跑），尽量避开 `08:00–23:00`（CST）频繁推后端。
4. **公网接口分页 `page_size` 传过大返回空**：接口 `page_size` 上限为 `100`，排查时请注意参数范围。

---

## 📄 License

本项目采用 MIT License 协议（如需正式对外开源发行，请补充根目录 `LICENSE` 文件）。

<p align="center">
  <strong>Made with ❤️ by 千禧</strong>
</p>
