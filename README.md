<p align="center">
  <img src="https://img.shields.io/badge/Version-5.0-blue" alt="Version">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License">
  <img src="https://img.shields.io/badge/Status-Active-success" alt="Status">
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%2B%20SQLite%20WAL-009688" alt="FastAPI + SQLite WAL">
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%206-646CFF" alt="React 19 + Vite 6">
  <img src="https://img.shields.io/badge/AI-Agentic--SAG2%20%2B%20Claude%20SDK%20Sandbox-orange" alt="Agentic-SAG2 + Claude SDK Sandbox">
</p>

<h1 align="center">🚀 DevLog / My_Blog — 千禧的个人 AI 技术博客与知识平台</h1>

<p align="center">
  <strong>集 v2 50 篇/日 Agentic 写稿与教学专栏、100% 物理只读 Agentic-SAG2 多模态问答、Prompt 工作台 × 双 AI 联动、实时增量 BM25 倒排检索、移动端 390px 深度适配与 Linear/Vercel 极简管理后台于一体的全栈平台。</strong>
</p>

<p align="center">
  <a href="#-项目简介">项目简介</a> •
  <a href="#-生产架构概览">生产架构</a> •
  <a href="#-核心架构与功能">核心功能</a> •
  <a href="#-技术栈">技术栈</a> •
  <a href="#-项目结构">项目结构</a> •
  <a href="#-快速开始本地开发">快速开始</a> •
  <a href="#-api-路由概览">API 路由</a> •
  <a href="#-部署与-cicd">部署与 CI/CD</a> •
  <a href="https://qianxi-00.github.io/My_Blog/" target="_blank">📚 文档站</a> •
  <a href="https://blog.qianxi7988.me" target="_blank">🏠 在线博客</a>
</p>

---

## 📌 项目简介

`My_Blog`（DevLog）是一个持续在线运行的个人全栈 AI 技术博客与知识平台，线上地址：[blog.qianxi7988.me](https://blog.qianxi7988.me)。

后端基于 **FastAPI + SQLAlchemy 2.0 (async) + SQLite WAL**，前端基于 **React 19 + TypeScript + Vite 6 + Tailwind CSS 3.4（构建期编译）+ React Router v7（BrowserRouter）**。经过 v3 → v5 持续演进，系统围绕五条主线构建了完整的生产闭环：

- **v2 50 篇/日 Agentic 编辑流水线 & 5 条系统教学专栏**：基于 `LangGraph StateGraph`、Gate 0 价值复核、反八股多叙事蓝图、双擎零模型费联网检索（AnySearch 双 Key + DeepSeek `/v1/tools/{search,fetch}`）、自绘 SVG 信息图与 4 层参考资料消毒；内置一期 **5 条核心 AI 教学专栏（共 56 讲）** 与满轮 75–84 分自动返稿精修池。
- **100% 物理只读 Agentic-SAG2 + 独立沙箱双端多模态 AI 助手**：
  - 彻底废除历史写库工具（`execute_sql` / `call_api` 及全部写业务技能永久删除），全站 AI 严格 **100% 只读**；
  - 底层搭载无向量多跳超图检索引擎 **Agentic-SAG2**（`arXiv:2610.22588v2` 工程化实现，SQLite FTS5/BM25 + 原生硬锁 `jev-1.13-free` 决策模型 + 共现桥接词多跳扩展，强制 `?mode=ro` + `PRAGMA query_only=ON`）；
  - 后台 AI 工作台（`/admin/ai-agent`）运行在 4 层物理只读隔离容器 **`qianxi-agent-sandbox`**（`Claude Agent SDK` + `--read-only` + `--cap-drop=ALL` + `:ro` 脱敏语料卷 + `PreToolUse` 钩子）；
  - 双端统一现代多模态交互：折叠「检索与思考链路总胶囊」+ 单条消息折叠、**深度思考 / 联网搜索双开关**、**实时 500K 上下文占用仪**、**图片/PDF `PaddleOCR-VL-1.8` 版面解析**、**硅基流动双免费 ASR 语音输入**、**DeepSeek 风格会话时间分组（今天/近 7 天/近一个月/近一年/更早）与批量删除**、**登录双向同步**与**未登录 24 小时物理清理**。
- **Prompt 提示词工作台 × 双 AI 深度联动（v5）**：
  - `/prompts` 与 `/prompts/:id` 按 Linear/Vercel 亮暗双色极简风重构，补齐全库真实统计 KPI（`GET /api/v1/prompts/public-stats`）、服务端搜索/排序与登录用户云端书签同步；
  - 自动识别 `【变量】`/`{{变量}}`/`[变量]`/`{变量}` 生成实时变量填槽表单，内置 **100% 只读 SSE 流式实验室（`/api/v1/chat/prompt-lab/stream`）** 与 **AI 一键润色优化（`/api/v1/chat/prompt-optimize/stream`）**，支持一键带入前台小魄罗（`poro-ask`）或管理员一键送入后台只读工作台（`/admin/ai-agent?prefill=...`）。
- **实时增量 SAG2 倒排索引 + 统一 `/api/v1/search` BM25 极速检索（v5）**：
  - 全站文章、热点（含独立容器 `qianxi-hotspot-worker` 自动发文）、提示词与公开论坛写入口全面挂接 `sync_hook.py`，通过跨进程文件锁 `/data/sag2/.sag2_write.lock`（`fcntl.flock`）实时增量写入 `sag2_corpus.db`（保持 `PRAGMA journal_mode=DELETE` + `a+rX`），配合每日 `03:45` `sag2-reconcile` 对账优化；
  - 新增统一单请求只读 BM25 搜索接口 **`GET /api/v1/search`**，全局命令面板（`CommandPalette`）由 4 并发 `LIKE` 请求合并为 1 次倒排检索并展示命中片段。
- **知识档案馆、移动端 390px 适配与零构建 CI/CD**：
  - `/archives` 覆盖 **6 大全站知识域** + **365 天创作活跃热力图** + 随机漫游；管理后台 15+ 页面与双端个人中心统一 Linear/Vercel 极简风；
  - 移动端（`< 768px`）配备 5 Tab 底部导航栏（`MobileBottomNav`，适配 iOS 安全区）与顶栏小魄罗 AI 快捷按钮（彻底告别左下角浮球遮挡），全站完成 390px 零横向溢出适配与 `.cv-auto` / 路由预取 / 论坛缓存复合索引性能加速；
  - GitHub Actions Runner 自动跑 12 项安全契约自检与前端构建，生产服务器零 `npm/node` 构建并自动同步静态 SEO HTML 壳资源标签。

> 仓库只追踪源码、运维/部署脚本、CI 配置与文档；构建产物、密钥 `.env`、运行日志、数据库文件与大媒体资源绝不进入 Git。

---

## 🌐 生产架构概览

```text
用户 ──▶ Cloudflare (CDN / 橙云代理) ──▶ 宿主 Nginx (:443, real_ip + HTTP/2 + certbot)
                                            ├─ /              → /var/www/blog/dist（React BrowserRouter SPA + 预渲染 SEO 静态壳）
                                            ├─ /assets/*      → 长缓存 immutable（部署保留 3 天旧 chunk + .gz）
                                            ├─ /data/*        → AIHOT 2.0 静态 JSON（CF 边缘缓存 5 分钟）
                                            ├─ /uploads/*     → 静态图片资源（30 天缓存）
                                            └─ /api/v1/*      → 127.0.0.1:8000 → Docker qianxi-blog (:7860)

Docker 博客容器栈（docker network: blog-net）
├─ qianxi-blog            FastAPI + Uvicorn (--workers 2, --proxy-headers, 1536MB / 2 vCPU)
│                         挂载 /data/blog/data:/data、/data/blog/static-cache:/data/static-cache
│                         跨进程文件锁 (.sag2_write.lock) 实时增量更新 sag2_corpus.db + /api/v1/search
├─ qianxi-agent-sandbox   独立只读 Claude Agent SDK 沙箱 (:7865 仅内网可见, 384MB / 0.75 vCPU)
│                         --read-only --cap-drop=ALL --security-opt=no-new-privileges uid=10001
│                         仅 :ro 挂载脱敏语料卷 /data/blog/data/sag2:/workspace/corpus:ro（绝不挂载 blog.db）
├─ qianxi-hotspot-worker  独立低优热点写稿工作池容器（复用 qianxi-blog:current 镜像，发文后实时触发 SAG2 增量同步）
└─ magpie                 统一模型网关（http://magpie:3425，OpenAI + Anthropic 双协议）
                          路由组 group/blog-main（13 个 WorkBuddy 账号轮询 DeepSeek-V4.1-1214）

外部免模型费基础设施（按需调用，密钥仅存宿主 /data/blog/runtime.env）
├─ OpenCode Jev           jev-1.13-free（Agentic-SAG2 多跳决策打分）
├─ 百度 PaddleOCR-VL-1.8   图片与 PDF 异步高精度版面解析（保留表格与 LaTeX 公式）
├─ 硅基流动双免费 ASR      XingChenAGI/XingChenGSR-V1.0（主用）→ FunAudioLLM/SenseVoiceSmall（容灾）
└─ 双擎联网搜索            AnySearch 双 Key（主用）→ DeepSeek /v1/tools/{search,fetch}（备援）
```

> ⚠️ **生产红线**：前端构建只在 **GitHub Actions Runner** 执行，**绝不在生产服务器跑 `npm run build`**；容器内时间为 **UTC**、宿主为 **CST（UTC+8）**，跨边界时间比较必须显式换算；AI 侧保持 **100% 物理只读**，严禁恢复任何写库工具。

---

## ✨ 核心架构与功能

### 🔥 v2 50 篇/日 Agentic 热点流水线与 5 条教学专栏

基于 `LangGraph StateGraph` 与 SQLite 选题/任务队列实现高质、反八股的无人值守深度长文生产与系统化教学专栏：

| 环节 | 实现模块 | 说明 |
|---|---|---|
| 选题库 & 教学大纲 | `scripts/bulk/harvest_topics.py`、`curriculum_catalog.py` | arXiv 论文池 + 一期 **5 条结构化教学路径（共 56 讲）** |
| 配额排槽 | `scripts/bulk/enqueue_jobs.py` | 日配额升级至 **50 篇/日**，均分 CST 时段槽位入 `hotspot_gen_jobs` |
| 独立工作池 | `backend/app/workers/hotspot_worker.py` | 独立低优容器 `qianxi-hotspot-worker` 多并发抢占，启动自动回收僵死 `running` |
| 规划、蓝图与查重 | `bulk.py`、`planner.py` | Gate 0 价值复核、按题材选叙事蓝图、近 5 天标题 `difflib < 0.75` 硬拦截 |
| 并发写节与双擎联网 | `writer.py`、`harness.py`、`web_search.py`、`paper_tools.py` | 多节并发写作 + AnySearch 双 Key & DeepSeek `/v1/tools/{search,fetch}` 零模型费联网检索 + 论文原图抓取 |
| SVG 信息图 & 4 层消毒 | `charts.py`、`writer.py` | 统一主题自绘多类 SVG 架构/数据信息图；参考资料 4 层消毒（拦截 `curriculum://` 等非 HTTP 合成链接并转义嵌套括号） |
| 质量闸、审稿与返稿精修 | `graph.py` | `BULK_PROFILE`：`min_score=85`、`max_revision=3`、`research_calls=8`、`BULK_MIN_CHARS=4800`、`BULK_TARGET_CHARS=5800`、`BULK_MAX_MERMAID=4`；满轮 75–84 分自动转入 `polish_pending` 待精修池；发布成功即时同步 SAG2 倒排索引 |
| 图床同步与成品体检 | `scripts/bulk/push_figures_watch.sh`、`verify_articles.py` | 宿主定时批量推图至图床仓库，每 30 分钟对当日已发布文章做图表、链接与图片 HTTP 200 体检 |

**一期 5 条结构化 AI 教学专栏（共 56 讲，访问 `/hotspots` 顶部教学路径卡片）**：

| 路径标识 | 专栏名称 | 讲数 | 定位 |
|---|---|---|---|
| `embodied-zero-to-vla` | 具身智能与机器人从零入门 | 12 讲 | 零机器人基础小白友好，生活类比 + 手算推演 + VLA/LeRobot 实战 |
| `agent-engineering` | Agent 工程与前沿智能体架构 | 12 讲 | ReAct、工具编排、MCP、长程记忆、Multi-Agent 与评测体系 |
| `llm-arch-inference` | 现代大模型架构与高效推理系统 | 11 讲 | Transformer/MoE/MLA 架构与 vLLM/PagedAttention/量化推理优化 |
| `rl-post-training` | 强化学习与大模型后训练决策 | 11 讲 | SFT、DPO、GRPO、PRM/ORM 与推理模型后训练演进 |
| `multimodal-world-models` | 多模态理解生成与物理世界模型 | 10 讲 | 视觉编码、Diffusion/DiT、视频生成与物理世界建模 |

### 🧠 100% 物理只读双端多模态 Agentic-SAG2 体系

| 维度 | 前台小魄罗（`DesktopPet`） | 后台 AI 工作台（`/admin/ai-agent`） |
|---|---|---|
| 运行位置 | `qianxi-blog`（`arag_agent.py` + LangChain `create_agent`） | 独立容器 `qianxi-agent-sandbox`（`Claude Agent SDK` + `sandbox_server.py`） |
| 检索引擎 | Agentic-SAG2（实时增量 FTS5/BM25 + 原生 `jev-1.13-free` 多跳超图检索） | 同源 Agentic-SAG2（进程内 MCP `sag2`，读取 `:ro` 脱敏卷 `sag2_corpus.db`） |
| 工具权限 | 6 个公开只读工具（`sag2_search`/`sag2_read_document`/`sag2_corpus_map` + 3 导航），按需动态启用只读联网 | 4 个只读 SAG2 MCP 工具（含脱敏聚合统计 `sag2_site_analytics`）+ 语料内 `Read/Grep/Glob/LS` + 内网代理只读联网 |
| 安全边界 | 严格只读 + IP 限流 + `Semaphore(8)`，绝不暴露后台统计 | 4 层物理只读隔离（`--read-only` / `:ro` 卷 / `?mode=ro` / `PreToolUse` 钩子），零写库工具，零业务密钥 |
| 多模态与交互 | 折叠检索思考总胶囊、单条消息折叠、深度思考/联网双开关、500K 上下文仪、图片/PDF OCR、麦克风语音转文字、移动端顶栏入口防遮挡 | 同款极简组件 + 侧边栏「我的工作台（含前台同步续聊 & `?prefill=` 接收）」与「社区用户对话（只读审计）」双页签 |
| 会话持久与治理 | DeepSeek 风格 5 档时间分组 + 批量删除；登录跨设备永久同步；匿名访客满 **24 小时物理清除** | DeepSeek 风格 5 档时间分组 + 批量删除；管理员会话永久保留，与前台小魄罗双向无缝同步 |

### 📚 Prompt 工作台 × 双 AI、统一检索、知识档案馆与移动端体验

| 模块 | 前端路由（BrowserRouter） | 说明 |
|---|---|---|
| Prompt 工作台 v5 | `/prompts`、`/prompts/:id` | Linear/Vercel 极简重塑：全库真实统计 KPI、服务端检索/排序、云端书签同步、`【变量】`/`{{变量}}`/`[变量]`/`{变量}` 自动填槽、只读 SSE 流式实验室与 AI 一键润色、一键带入小魄罗或管理员后台工作台 |
| 统一 BM25 搜索与实时索引 | 全局 `Cmd/Ctrl + K`（`GET /api/v1/search`） | 直查 `sag2_passages_fts` 倒排索引 + 命中片段高亮（4 请求合 1）；全站写入口经跨进程 `fcntl.flock` 实时增量同步，每日 `03:45` 自动 `--reconcile-optimize` |
| 移动端 390px 深度适配 | 全站 `< 768px` 视口 | 固定 5 Tab 底部导航栏（`MobileBottomNav`，适配 iOS 安全区）、顶栏小魄罗按钮消除浮球遮挡、全核心页面 390px 零横向溢出 + `.cv-auto` 与路由悬停预取 |
| 知识档案馆 | `/archives` | Linear/Vercel 极简风：**6 大全站知识域**（原创文章 / AI 热点精读 / 教学专栏路径 / AI 日报档案 / Prompt 提示词库 / 社区精华讨论）+ **365 天创作活跃热力图** + 全归档即时搜索 +「手气不错」随机漫游 |
| 热点与教学专栏 | `/hotspots`、`/hotspots/:id` | 5 大标准分类（AI模型 / AI基础设施 / AI应用 / AI安全 / AI产品）、5 条教学专栏路径、来源溯源与评论 |
| AIHOT 2.0 资讯矩阵 | `/aihot`、`/ai-daily`、`/ai-weekly`、`/leaderboard`、`/ai-resets` | 定时抓取外部 AIHOT 数据写入 `dist/data/` 静态 JSON，CF 边缘缓存 5 分钟 |
| 原创文章与阅读体验 | `/articles`、`/articles/:id`、`/article/:slug` | GFM / KaTeX / Mermaid / XMind / 代码高亮 + **图片与 Mermaid 图表放大灯箱（`MediaLightbox`）** + 可追问 AI 导读卡 + Scheme A 预渲染 |
| 社区论坛与个人中心 | `/forum`、`/forum/threads/:id`、`/user`、`/write` | 论坛公开列表 30s 缓存与复合索引加速、采纳解答治理、看板娘一键转帖；邮箱验证码认证、同步 AI 对话历史与投稿工作台 |
| 管理后台 v3 | `/admin/*`（15+ 页面） | Linear/Vercel 极简风全后台重塑：仪表盘、文章/热点/评论/论坛/Prompt/用户/订阅管理、流水线监控（`/admin/pipeline`）、只读 AI 工作台（`/admin/ai-agent`）、运维监控（`/admin/ops`）、站长个人中心（`/admin/profile`） |

---

## 🛠️ 技术栈

### 后端与沙箱

| 技术 | 版本 / 说明 |
|---|---|
| Python | `3.11+`（主镜像与沙箱镜像均基于 `python:3.11-slim`） |
| FastAPI / Uvicorn | `0.115.6` / `0.34.0`，异步 ASGI，主服务 2 workers，沙箱服务 1 worker |
| SQLAlchemy / aiosqlite / SQLite FTS5 | `2.0.36` / `0.20.0`，主库 SQLite WAL；脱敏语料库 `sag2_corpus.db` 为 `journal_mode=DELETE` + `?mode=ro` |
| Agentic-SAG2 | 零 SQLAlchemy/FastAPI 依赖的独立多跳检索引擎（`jieba` + FTS5/BM25 + 原生 `jev-1.13-free`） |
| Claude Agent SDK / LangChain / LangGraph | 后台沙箱采用 `claude-agent-sdk` + 进程内 MCP；前台与热点流水线采用 `langchain` / `langgraph` |
| 多模态解析 | 百度 `PaddleOCR-VL-1.8` 异步 OCR + 硅基流动双免费 ASR + 标准库本地直读（代码/MD/DOCX） |
| 鉴权与安全 | `python-jose[cryptography]`（JWT）、`passlib` + `bcrypt`（线程池异步验密）、`X-Sandbox-Token` 内网令牌 |

### 前端

| 技术 | 版本 / 说明 |
|---|---|
| React / React DOM | `19.2.4` |
| TypeScript | `5.8.x` |
| Vite | `6.2.x`（预压缩 `.gz` + 路由级代码分割 + `lazyWithRetry`） |
| Tailwind CSS | `3.4.x`（构建期 PostCSS 编译，亮/暗双色 100% 对齐） |
| React Router | `7.13.x`（`BrowserRouter` + `HashRedirect` 兼容历史链接） |
| Markdown 与可视化 | `react-markdown`、`remark-gfm`、`remark-math`、`rehype-katex`、`rehype-highlight`、`rehype-sanitize`、`mermaid`、`recharts`、`xmind-embed-viewer` |
| 编辑器与图标 | `@uiw/react-md-editor`、`react-easy-crop`、`lucide-react` |
| 测试 | `vitest` + `jsdom` |

---

## 📂 项目结构

```text
My_Blog/
├── .github/workflows/
│   ├── ci-cd.yml                       # 安全契约自检 + Runner 构建前端 + 后端/沙箱/前端自动部署
│   └── deploy-docs.yml                 # VitePress 文档站自动部署 GitHub Pages
├── sandbox/                            # 独立只读 Claude Agent SDK 沙箱镜像源码
│   ├── Dockerfile                      # 非 root (uid=10001)，仅拷入 sag2_retriever.py 与 sandbox_server.py
│   ├── requirements.txt
│   └── sandbox_server.py               # PreToolUse 严格只读钩子 + 进程内 SAG2 MCP + 受控只读联网代理
├── backend/                            # FastAPI 主后端（Docker 镜像构建源）
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── scripts/
│   │   └── selfcheck_skills.py         # 12 项 AI 零写库安全红线 & 只读 SAG2 契约自检（CI 必跑）
│   ├── tests/                          # pytest 单元测试（含 v2 流水线、只读沙箱、多模态/同步/档案馆、v5 增量索引与搜索测试）
│   └── app/
│       ├── main.py                     # FastAPI 入口、lifespan（自动建表/补列 + 24h 匿名数据清理协程）
│       ├── api/v1/                     # 17 个 REST API 路由模块（含 search / admin_ops / agent / chat / hotspots / prompts / stats）
│       ├── core/                       # config / database / deps / security / ratelimit / prompt
│       ├── models/                     # ORM 模型（含 hotspot_bulk / chat_attachment 等）
│       ├── schemas/                    # Pydantic 请求/响应模型
│       ├── services/
│       │   ├── sag2/                   # Agentic-SAG2 零向量多跳索引与检索（sag2_indexer / sag2_retriever / sync_hook）
│       │   ├── arag_agent.py           # 前台小魄罗只读 Agentic-SAG2 智能体（双开关 + 动态联网）
│       │   ├── chat_media_service.py   # 多模态解析（PaddleOCR-VL-1.8 / 硅基流动双 ASR / 本地直读 / 24h 清理）
│       │   ├── agent/                  # 后台只读 Agent 客户端、会话双向同步与 4 工具白名单注册表
│       │   ├── hotspot_pipeline/       # v2 50/日写稿流水线（graph / harness / bulk / planner / writer / charts / web_search / curriculum_catalog）
│       │   ├── prerender_service.py    # Scheme A 服务端 Markdown/KaTeX/Mermaid 预渲染与静态 SEO 壳生成
│       │   └── llm_router.py           # 多模型路由与 Magpie 透传
│       └── workers/
│           └── hotspot_worker.py       # 独立低优容器多并发写稿工作池
├── frontend/                           # React 19 + Vite 6 前端 SPA（BrowserRouter）
│   ├── App.tsx                         # 路由表（BrowserRouter + HashRedirect + 35+ 懒加载页面）
│   ├── index.html / index.css          # 启动动画（Boot Splash）+ 防闪白主题脚本 + 骨架屏、.cv-auto 与动效
│   ├── api/                            # Axios + SSE 客户端封装（含 Prompt 实验室/润色流与 SWR 缓存）
│   ├── components/
│   │   ├── chat/                       # 双端共享 ChatReasoningChain（折叠总胶囊）+ ChatComposerExtras（双开关/500K/OCR/ASR）
│   │   ├── MobileBottomNav.tsx         # 移动端 5 Tab 底部导航栏（适配 iOS 安全区与触摸预取）
│   │   ├── MediaLightbox.tsx           # 图片与 Mermaid 图表放大/拖拽灯箱
│   │   └── ...                         # CommandPalette / MarkdownContent / DesktopPet / Skeleton / AdminLayout 等
│   ├── utils/                          # promptTemplates / sessionBuckets / routePrefetch 等核心工具
│   └── pages/                          # Prompt 工作台、知识档案馆、AIHOT、社区、双端个人中心、Linear/Vercel 后台 15+ 页面
├── scripts/
│   ├── bulk/                           # 高产档与教学专栏宿主脚本（harvest_topics / enqueue_jobs / verify_articles / daily_report / push_figures_watch）
│   ├── ci/                             # 生产部署脚本（deploy_backend.sh / deploy_frontend.sh）
│   ├── ops/                            # 自动化运行台账脚本（activity_commit.py）
│   └── fetch_ai_daily.py / fetch_ai_extras.py / fetch_ai_leaderboard.py
├── docs/                               # VitePress 项目文档站源码
├── AGENTS.md                           # 站内运维约定、实测现状与完整期次演进记录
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

创建 `backend/.env`（不要提交到 Git，以下仅列变量名占位）：

```ini
# 数据库（默认 SQLite WAL）
DB_TYPE=sqlite
DB_PATH=./blog.db

# 初始管理员与 JWT
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PASSWORD=change_me_strong_password
JWT_SECRET_KEY=change_me_to_a_long_random_secret
JWT_ACCESS_TOKEN_EXPIRE_MINUTES=1440

# 统一模型网关（OpenAI / Anthropic 兼容）
OPENAI_API_KEY=your_gateway_key
OPENAI_API_BASE=http://magpie:3425/v1
OPENAI_MODEL=group/blog-main
ZHAIYAO_MODEL=group/blog-main
AGENT_API_KEY=your_gateway_key
AGENT_API_BASE=http://magpie:3425/v1
AGENT_MODEL=group/blog-main

# Agentic-SAG2 与只读沙箱
SAG2_DATA_DIR=./sag2
JEV_API_KEY=your_jev_api_key
AGENT_SANDBOX_URL=http://127.0.0.1:7865
SANDBOX_INTERNAL_TOKEN=change_me_random_internal_token

# 多模态解析（可选：图片/PDF OCR 与免费双 ASR 语音转文字）
PADDLEOCR_API_TOKEN=your_paddleocr_token
SILICONFLOW_API_KEY=your_siliconflow_key

# 双擎联网检索（可选：AnySearch 双 Key + DeepSeek 纯工具端点）
ANYSEARCH_API_KEYS=key1,key2
DEEPSEEK_API_KEY=your_deepseek_tools_key

# 热点写稿流水线（可选，运行流水线时必填）
PIPELINE_API_KEY=your_pipeline_key
PIPELINE_API_BASE=http://magpie:3425/v1
PIPELINE_MODEL=group/blog-main
PIPELINE_CRON_KEY=change_me_cron_secret

# 应用与站点
REDIS_ENABLED=false
DEBUG=true
SITE_URL=http://localhost:5173
```

运行安全契约自检与启动后端：

```bash
# 运行 AI 零写库安全红线 & 只读 Agentic-SAG2 契约自检
python3 backend/scripts/selfcheck_skills.py

# 启动开发服务（首次启动自动幂等建表与补列）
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

所有后端接口挂载在 `/api/v1` 下（健康检查为 `/health`），共 17 个路由模块：

| 模块 | 路径前缀 | 说明 |
|---|---|---|
| 认证 | `/api/v1/auth` | 登录、邮箱验证码、注册、Token 刷新、密码重置 |
| 用户 | `/api/v1/users` | 用户资料、作者主页、云端收藏（含 `prompt`）、通知、关注、前台投稿 |
| 管理员 | `/api/v1/admins` | 管理员账号与站长个人中心接口 |
| 文章 | `/api/v1/articles` | 文章 CRUD、归档、点赞、AI 导读卡、Markdown 导入（变更自动增量同步 SAG2） |
| 热点与教学专栏 | `/api/v1/hotspots` | AI 热点列表/详情、5 条教学路径（`/learning-paths`）、分类与来源统计（变更自动增量同步 SAG2） |
| 热点流水线 | `/api/v1/hotspot-pipeline` | 手动触发（`/run`）、cron 触发（`/cron`）、运行状态（`/runs`） |
| 评论 | `/api/v1/comments` | 评论、嵌套回复、点赞、举报、后台审核 |
| 论坛 | `/api/v1/forum` | 版块（120s 缓存）、主题帖（30s 公共缓存 + 复合索引）、回复、采纳解答、治理与 SAG2 同步 |
| Prompt 工作台 | `/api/v1/prompts` | 支持 `search`/`sort` 的 Prompt 检索、全库聚合统计（`/public-stats`）、投稿、审核、Coze 同步与 SAG2 同步 |
| 统一 BM25 搜索 | `/api/v1/search` | 单请求直查 `sag2_corpus.db` FTS5/BM25 倒排索引（`?mode=ro` + 30s 缓存 + `db_fallback`），返回四域结果与命中片段 |
| 前台 AI 与多模态 | `/api/v1/chat` | 小魄罗只读 Agentic-SAG2 SSE（`/message/agentic`）、Prompt 流式实验室/润色（`/prompt-{lab,optimize}/stream`）、附件 OCR（`/attachments/*`）、双免费 ASR（`/asr`）、会话同步与批量删除（`/sessions/mine`） |
| 后台只读 Agent | `/api/v1/agent` | 转发至 `qianxi-agent-sandbox` 的只读 SSE 工作台、双向同步与批量删除（`scope=mine\|community`）、受控内网联网代理（`/internal/web-*`） |
| 运维监控 | `/api/v1/admin/ops` | 流水线任务队列、返稿精修池、SAG2 语料重建与运维健康指标 |
| 上传 | `/api/v1/upload` | 图片/头像/论坛附件上传与读取 |
| 统计与知识档案馆 | `/api/v1/stats` | PV/UV 统计、后台仪表盘、知识档案馆聚合（`/archives-overview`）与随机漫游（`/random-pick`） |
| 站点设置 | `/api/v1/settings` | 站点基础信息与功能开关 |
| 订阅 | `/api/v1/subscribe` | 邮件订阅与退订 |

---

## 🚀 部署与 CI/CD

本项目采用 **GitHub Actions 自动发布**：

1. 推送代码到 `master`（仅改动 `backend/`、`sandbox/` 或 `frontend/` 时触发；纯 `**/*.md` 或 `docs/**` 不会触发生产部署）。
2. **`backend-checks`**：安装 Python 依赖并执行 `python backend/scripts/selfcheck_skills.py`（12 项零写库与只读沙箱安全红线契约）。
3. **`frontend-checks`**：在 Ubuntu Runner 上执行 `npm ci` → `npx tsc --noEmit` → `npm run build`，上传 `frontend-dist` Artifact。
4. **`deploy`**（按 `git diff` 判定实际变更范围）：
   - **后端与沙箱**：SSH 到服务器执行 `scripts/ci/deploy_backend.sh` → 构建 `qianxi-blog` 并校验 4 工具只读契约 + `jev-1.13-free` + Scheme A 预渲染 → 构建 `qianxi-agent-sandbox` 并在 `--read-only` 下校验 `strict_readonly_guard` → 切换主容器 + 90s 健康检查 + SAG2 语料初始化 → 拉起物理只读沙箱 + 公网冒烟 + 更新 `qianxi-blog:current` 供 `qianxi-hotspot-worker` 使用 → 失败自动回滚。
   - **前端**：下载 Artifact 打包 `scp` 上传 → 服务器执行 `scripts/ci/deploy_frontend.sh` → 三关结构校验 → 保留线上 `uploads/`、`data/`、`.well-known/` 与 3 天内旧 chunk → 原子替换 `/var/www/blog/dist` → **同步刷新静态 SEO HTML 壳资源 hash 标签** → 公网验 chunk + 可选 Cloudflare 边缘刷新 → 失败自动回滚。

> 详细运维手册、服务器目录约定、高产档流水线参数与完整期次演进记录见 [AGENTS.md](./AGENTS.md)。

---

## 🧯 常见问题

1. **前端请求打到了 `127.0.0.1:8000`**：生产构建时 `VITE_API_BASE_URL` 必须为空字符串，使请求走同域相对路径 `/api/v1/...`。
2. **热点 worker 定时任务晚 8 小时才触发**：容器默认 UTC，宿主入队写入的 `scheduled_at` 为北京时间（CST），跨边界比较必须统一用北京时间（见 `backend/app/workers/hotspot_worker.py` 的 `_now_bj()`）。
3. **沙箱无法读取 `sag2_corpus.db`**：`sag2_corpus.db` 必须保持 `PRAGMA journal_mode = DELETE` 且宿主机目录具备 `a+rX` 权限，确保非 root 用户（`uid=10001`）在 `:ro` 挂载下无需创建 `-wal`/`-shm` 即可只读查询。
4. **公网接口分页 `page_size` 传过大返回空**：接口 `page_size` 上限为 `100`，排查时请注意参数范围。

---

## 📄 License

本项目采用 MIT License 协议（如需正式对外开源发行，请补充根目录 `LICENSE` 文件）。

<p align="center">
  <strong>Made with ❤️ by 千禧</strong>
</p>
