# AI 问答架构

本项目的 AI 问答体系不是简单套壳一个聊天 API，而是围绕**「100% 物理只读安全红线」**与**「零向量多跳超图检索（Agentic-SAG2）」**构建的双端多模态智能体架构：面向公开访客与社区成员的看板娘 **小魄罗（`DesktopPet`）**，以及面向站长的独立沙箱研究工作台 **（`/admin/ai-agent`）**。

自 v3/v4 架构升级起，历史遗留的写库技能（54/55 个业务写入技能）、`execute_sql` 与 `call_api` 已**永久物理删除**——全站任何 AI 通道均不再持有写库权限，彻底消除 Prompt 注入或模型误判导致的篡改风险。

## 总览：100% 只读双端多模态架构

| 维度 | 🐰 小魄罗看板娘（`DesktopPet`） | 🛡️ 后台只读 AI 工作台（`/admin/ai-agent`） |
| --- | --- | --- |
| 面向 | 公开访客与登录社区成员 | 管理员（强制 `get_current_admin` 鉴权） |
| 运行载体 | 主容器 `qianxi-blog`（`arag_agent.py` + LangChain `create_agent`） | 独立沙箱容器 `qianxi-agent-sandbox`（`Claude Agent SDK` + `sandbox_server.py`） |
| 检索引擎 | Agentic-SAG2（FTS5/BM25 + 原生 `jev-1.13-free` 多跳超图） | 同源 Agentic-SAG2（进程内 MCP `sag2`，直读 `:ro` 脱敏卷） |
| 工具权限 | 6 个公开只读工具 + 按需动态挂载只读联网工具（绝不暴露后台统计） | 4 个只读 SAG2 MCP 工具 + 语料内 `Read/Grep/Glob/LS` + 内网代理只读联网 |
| 写权限 | **物理零写权限** | **4 层物理只读隔离，零写库工具，零业务密钥** |
| 模型层 | `magpie` 统一网关 `group/blog-main`（OpenAI 协议，原生 `thinking` 开关） | `magpie` 统一网关 `group/blog-main`（Anthropic 协议，原生 `thinking` 开关） |
| 多模态与同步 | `PaddleOCR-VL-1.8` + 硅基流动双免费 ASR + 500K 上下文仪；登录永久同步 / 匿名 24h 物理清理 | 同款多模态与 500K 上下文仪；侧边栏支持管理员「前台同步」双向续聊 + 「社区用户对话」只读审计 |

```mermaid
flowchart LR
    subgraph Client["双端统一聊天体验 (DesktopPet + /admin/ai-agent)"]
        Toggle["控制栏: 深度思考 / 联网搜索 / 500K 上下文仪 / 附件与麦克风"]
        Chain["折叠链路总胶囊 (检索 + 思考 + 多跳轨迹) + 单条消息折叠"]
    end

    subgraph BlogAPI["主业务容器 qianxi-blog"]
        MediaSvc["多模态解析 chat_media_service.py"]
        SyncDB[("主库 blog.db (WAL) — 同步会话与 24h TTL 清理")]
        WebProxy["内网受控只读代理 /api/v1/agent/internal/web-*"]
        PublicAgent["前台只读小魄罗 arag_agent.py"]
        PromptLab["只读 Prompt SSE 实验室与润色 (/chat/prompt-*)"]
        SearchAPI["统一 BM25 只读搜索 GET /api/v1/search"]
        Indexer["实时增量索引 sync_hook.py + fcntl.flock"]
    end

    subgraph CorpusVol["只读脱敏语料卷 (/data/blog/data/sag2)"]
        SagDB[("sag2_corpus.db (?mode=ro, journal_mode=DELETE, 零 PII)")]
        DocsMD["docs/*.md + analytics_snapshot.json"]
    end

    subgraph Sandbox["独立物理只读沙箱 qianxi-agent-sandbox (:ro, 384MB)"]
        ClaudeSDK["Claude Agent SDK (uid=10001, --read-only)"]
        Guard["PreToolUse 严格只读钩子 strict_readonly_guard"]
        SagMCP["进程内只读 MCP sag2"]
    end

    subgraph External["模型网关与免模型费基础设施"]
        Magpie["容器 magpie (group/blog-main, DeepSeek-V4.1-1214)"]
        Jev["OpenCode Jev (jev-1.13-free 决策打分)"]
        Paddle["百度 PaddleOCR-VL-1.8 (图片/PDF 版面解析)"]
        SF["硅基流动免费双 ASR (XingChenGSR-V1.0 / SenseVoiceSmall)"]
        SearchEng["双擎只读联网 (AnySearch 双 Key / DeepSeek Tools)"]
    end

    Toggle -->|"上传与转写"| MediaSvc
    MediaSvc --> Paddle
    MediaSvc --> SF
    MediaSvc --> SyncDB

    Indexer -->|"跨进程锁实时增量 upsert/delete + 每日 03:45 对账"| SagDB
    Indexer --> DocsMD

    Client -->|"前台 SSE /api/v1/chat/message/agentic"| PublicAgent
    Client -->|"Prompt 实验室与润色 SSE (100% 只读)"| PromptLab
    Client -->|"CommandPalette 单请求 BM25"| SearchAPI
    SearchAPI -->|"?mode=ro 直查 FTS5"| SagDB
    PromptLab --> Magpie
    PublicAgent --> SagDB
    PublicAgent --> Jev
    PublicAgent --> Magpie
    PublicAgent -.->|"仅 enable_web_search=true"| WebProxy

    Client -->|"后台 SSE /api/v1/agent/*"| BlogAPI
    BlogAPI -->|"内网 X-Sandbox-Token RPC :7865"| ClaudeSDK
    ClaudeSDK --> Guard
    Guard --> SagMCP
    SagMCP -->|":ro 挂载"| SagDB
    SagMCP --> Jev
    SagMCP -.->|"仅 enable_web_search=true (无搜索密钥)"| WebProxy
    ClaudeSDK --> Magpie
    WebProxy --> SearchEng
```

## 核心引擎：Agentic-SAG2 零向量多跳超图检索

### 为什么选择无向量多跳（`arXiv:2610.22588v2`）

对于千篇级中文技术博客与论文深度解读知识库，维护一套重型 Embedding + 向量数据库会带来模型漂移、重建成本高、跨篇逻辑断层（语义相近但术语跳变查不到）等痛点。本项目按论文 *SAG2: Embedding-Free Multi-Hop Retrieval with BM25 and Decision Models*（`arXiv:2610.22588v2`）的 Algorithm 1 与 Output-Rank 协议实现全栈无向量多跳检索引擎：

```mermaid
flowchart TD
    Q["用户提问 + 可选 prior_evidence"] --> T["中英混合分词 (Jieba + 技术专词保留)"]
    T --> H1["Hop 1: SQLite FTS5 / BM25 候选池召回"]
    H1 --> J1["原生硬锁 jev-1.13-free Output-Rank 决策打分"]
    J1 --> Seed["筛选高置信度种子证据块"]
    Seed --> Bridge["共现超图桥接词激活 (高 IDF 关联术语提取)"]
    Bridge --> H2["Hop 2: 桥接词扩展检索 + 跨篇证据发现"]
    H2 --> J2["多跳证据融合排序与去重"]
    J2 --> Out["输出结构化证据 + BrowserRouter 规范链接"]
```

- **全站公开内容覆盖**：`sag2_indexer.py` 仅从主库以 `?mode=ro` 抽取公开已发布内容——`articles`（`published`）、`hot_topics`（1,040+ 篇含 5 条教学专栏）、`prompts`（`approved`）、`forum_threads`/`forum_posts`（`approved` 且未隐藏）以及 `comments`（`approved`，站长回复加权）。**绝不读取或复制任何 PII 表**（`users`、`admins`、`subscribers`、`email_verification_codes`、密码、邮箱或 IP）。
- **硬锁决策模型**：`sag2_retriever.py` 将 `JEV_MODEL = "jev-1.13-free"` 写死为模块常量，调用方与环境变量均不可覆盖，确保多跳打分零额外高价推理消耗。
- **零重依赖可独立移植**：`sag2_retriever.py` 仅依赖 Python 标准库、`jieba` 与 `httpx`/`urllib`（零 SQLAlchemy / FastAPI 依赖），`sandbox/Dockerfile` 可直接拷贝进轻量沙箱容器独立运行。
- **规范 BrowserRouter 链接**：所有命中结果均返回洁净路径（`/articles/{slug_or_id}`、`/hotspots/{id}`、`/prompts/{id}`、`/forum/threads/{id}`），彻底淘汰历史 Hash 路径。

### 实时增量倒排索引与统一 `/api/v1/search` BM25 检索（v5）

- **全内容写入实时同步（`sync_hook.py`）**：文章（`articles.py`）、热点（`hotspots.py` 及独立写稿容器 `hotspot_pipeline/graph.py` `publish` 节点）、提示词（`prompts.py`）与公开论坛（`forum.py`）在创建、更新、审核或删除时，通过 `schedule_sag2_sync`（按 `(doc_type, doc_id)` 去重合并的后台线程池调度）或 `sync_sag2_document_now` 实时增量更新 `sag2_documents`、`sag2_passages`、`sag2_passages_fts` 与 `sag2_term_stats`。
- **跨进程写锁与只读沙箱兼容**：`sag2_indexer.py` 通过 `_cross_process_write_lock`（进程内 `_WRITE_LOCK` + 基于 `fcntl.flock` 的 `/data/sag2/.sag2_write.lock` 文件锁）协调 `qianxi-blog`（2 uvicorn workers）与 `qianxi-hotspot-worker` 串行写入；每次提交后强制保持 `PRAGMA journal_mode = DELETE`、`0o644`/`0o755` 全局可读权限（`_ensure_tree_readable`）与 `analytics_snapshot.json` 刷新，保障 `:ro` 挂载的 `qianxi-agent-sandbox` 1–2 秒内即可检索新内容而不触发 WAL 锁冲突。
- **每日轻量对账与压紧（`sag2-reconcile`）**：每日 `03:45` CST 执行 `python3 -m app.services.sag2.sag2_indexer --reconcile-optimize`，比对 `blog.db` 与 `sag2_corpus.db` 差异 ID、自动补齐漏入库文档、清理已下架内容并执行 FTS5 `optimize`。
- **统一单请求 BM25 搜索端点**：`GET /api/v1/search?q=&types=article,hotspot,prompt,forum&limit=6` 严格以 `?mode=ro` + `PRAGMA query_only=ON` 直查 `sag2_passages_fts` 倒排索引（附 30s 公共缓存与自动 `db_fallback`），为前端 `CommandPalette` 提供跨四域去重结果与命中片段预览。

## 4 层物理只读沙箱隔离（`qianxi-agent-sandbox`）

后台 AI 工作台（`/admin/ai-agent`）运行在独立的 `qianxi-agent-sandbox` 容器内，通过四层纵深物理边界确保「即使模型输出完全被诱导，也无法修改站点一比特数据」：

1. **第一层 · 容器与 OS 物理隔离**：
   - 容器以 `--read-only --cap-drop=ALL --security-opt=no-new-privileges` 启动，非特权用户 `sandbox`（`uid=10001`，`/usr/sbin/nologin`）运行；
   - 资源硬限 `--memory=384m --cpus=0.75`，仅挂载极小 `noexec,nosuid` 内存临时目录 `/tmp` 与 `/run/claude`；
   - **不暴露任何宿主机端口**（仅在 Docker 内网 `blog-net` 的 `:7865` 接收带 `X-Sandbox-Token` 的主容器请求）；
   - **绝不挂载主库 `blog.db`**，环境变量走严格白名单（绝不注入 `JWT_SECRET_KEY`、`SMTP`、`DEEPSEEK_API_KEY`、`ANYSEARCH_API_KEYS`、`SILICONFLOW_API_KEY`、`PADDLEOCR_API_TOKEN`）。
2. **第二层 · 只读脱敏语料卷（`:ro`）**：
   - 仅以 `-v /data/blog/data/sag2:/workspace/corpus:ro` 挂载脱敏语料目录（`sag2_corpus.db` + `docs/*.md` + `analytics_snapshot.json`）；
   - `sag2_corpus.db` 显式使用 `PRAGMA journal_mode = DELETE`，在 `:ro` 卷上无需创建 `-wal`/`-shm` 即可并发读取。
3. **第三层 · SQLite 引擎级只读强制**：
   - `sag2_retriever.py` 每次建连强制 `sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)` 并立即执行 `PRAGMA query_only = ON`，任何写入尝试在 SQLite 驱动层即抛 `sqlite3.OperationalError`。
4. **第四层 · Claude Agent SDK 与 `PreToolUse` 白名单钩子**：
   - `ClaudeAgentOptions` 显式禁用 `Write`、`Edit`、`MultiEdit`、`NotebookEdit`、`WebFetch`、`WebSearch`、`TodoWrite`、`Task`、`Agent`、`Skill`、`KillShell`、`BashOutput`；
   - `PreToolUse` 钩子 `strict_readonly_guard` 实施默认拒绝白名单：仅放行进程内只读 MCP 工具（`mcp__sag2__sag2_search`、`sag2_read_document`、`sag2_corpus_map`、`sag2_site_analytics`）、限定在 `/workspace/corpus` 内的只读文件浏览（`Read`/`Grep`/`Glob`/`LS`），以及无副作用的纯数值验算（`python3 -I -c`）；
   - 当管理员显式开启「联网搜索」开关时，才动态向进程内 MCP 注册 `web_search_live` / `web_fetch_url`，经内网 `http://qianxi-blog:7860/api/v1/agent/internal/web-{search,fetch}`（校验 `X-Sandbox-Token`）代查，沙箱始终**零外部搜索密钥**。

## 双端工具矩阵与 Prompt 工作台联动

### 前台小魄罗（`arag_agent.py`）

| 工具名 | 权限 | 用途 |
| --- | --- | --- |
| `sag2_search` | 只读 | 全站零向量多跳超图检索（支持 `prior_evidence` 递进检索与已审评论补充） |
| `sag2_read_document` | 只读 | 按类型与 ID/Slug 分页精读文章、热点、Prompt 或公开论坛正文窗口 |
| `sag2_corpus_map` | 只读 | 浏览全站主题地图、5 大分类与 5 条教学专栏结构 |
| `list_latest_content` | 只读 | 获取最新发布的原创文章与 AI 热点 |
| `list_popular_content` | 只读 | 获取站内热门精选内容 |
| `get_site_facts` | 只读 | 获取站点规模、介绍与订阅信息 |
| `web_search_live` / `web_fetch_url` | 只读（按需） | 仅在前端开启「联网搜索」时动态挂载，走双擎零模型费搜索 |

### 后台只读沙箱（`sandbox_server.py` + `agent/registry.py`）

| 工具名 | 权限 | 用途 |
| --- | --- | --- |
| `sag2_search` | 只读 | 同源多跳超图检索，支持跨篇主题盘点与教学查漏 |
| `sag2_read_document` | 只读 | 分页读取脱敏知识库全文窗口 |
| `sag2_corpus_map` | 只读 | 按文档类型、分类、教学路径查看知识分布 |
| `sag2_site_analytics` | 只读（后台专属） | 读取脱敏聚合统计快照 `analytics_snapshot.json`（零 PII） |
| `Read` / `Grep` / `Glob` / `LS` | 只读（限定语料目录） | 在 `/workspace/corpus/docs` 中高效检索与交叉核对 Markdown 文本 |
| `web_search_live` / `web_fetch_url` | 只读（按需代理） | 仅开启「联网搜索」时经主容器内网代理转发，沙箱零外部密钥 |

### Prompt 工作台只读 SSE 与双 AI 联动（v5）

- **100% 只读流式试跑与优化**：`POST /api/v1/chat/prompt-lab/stream` 与 `POST /api/v1/chat/prompt-optimize/stream` 直连 `magpie` `group/blog-main`（透传原生 `thinking` 开关、受 `_LAB_LIMIT` 限流与 `record_ai_call` 统计），全程零写库工具调用；
- **双 AI 一键接力**：Prompt 填槽后可直接触发 `poro-ask` 带入前台小魄罗继续多轮追问（移动端自动唤起顶栏小魄罗底抽屉），管理员亦可一键送入 `/admin/ai-agent?prefill=...` 由后台只读工作台结合 SAG2 全站语料深度研读。

## 多模态解析、双开关、500K 上下文与双向同步

### 自研多模态解析管线（`chat_media_service.py`）

- **图片与 PDF（百度 `PaddleOCR-VL-1.8`）**：通过 `POST /api/v1/chat/attachments/upload` 异步提交至 `PaddleOCR-VL-1.8` 版面解析引擎，保留复杂表格与 LaTeX 公式；前端通过轻量轮询展示 `上传中 → OCR 解析中 → 已就绪 · N tok` 状态芯片，不阻塞 SSE 对话流。支持点击上传、`Ctrl+V` 截图粘贴与拖拽上传。
- **代码 / Markdown / 文本 / `.docx`**：后端直接 UTF-8 读取或基于标准库 `zipfile + xml.etree` 解析段落与表格，毫秒级就绪。
- **音频文件与麦克风语音输入（硅基流动免费双 ASR）**：前端 `MediaRecorder` 录音或上传音频发往 `POST /api/v1/chat/asr`，主用 **`XingChenAGI/XingChenGSR-V1.0`**（实测约 1.2s），超时或异常自动容灾切换 **`FunAudioLLM/SenseVoiceSmall`**，零语音模型费用。
- **分层配额与鉴权访问**：未登录访客（单文件 ≤ 5MB，同 IP 每日限 5 次）、登录普通用户（≤ 15MB，每日 30 次）、管理员（≤ 25MB，每日 200 次）；`GET /api/v1/chat/attachments/{id}/raw` 强制校验归属权限（匿名校验 IP、登录校验 `user_id` 或管理员身份），杜绝越权枚举。

### 双开关与实时 500K 上下文占用仪

- **深度思考开关（默认关）**：前台经 OpenAI 协议传 `thinking: {"type": "enabled" | "disabled"}`，后台沙箱经 Anthropic 协议透传 `ClaudeAgentOptions.thinking`，直驱 `magpie` `group/blog-main` 原生推理开关；关闭时零思考耗时，开启时流式透传思考增量。
- **联网搜索开关（默认关）**：关闭时极速站内优先；开启时动态挂载只读 `web_search_live` / `web_fetch_url`，底层复用 `hotspot_pipeline/web_search.py`（AnySearch 双 Key 主用 + DeepSeek `/v1/tools/{search,fetch}` 备援）。
- **实时 500K 上下文占用仪**：SSE 结束前发射 `context_usage` 帧，实时汇总 `prompt_tokens`、`completion_tokens`、`reasoning_tokens`、`attachment_tokens` 与 `max_context_tokens (500,000)` 占比，前端以环形进度徽标（`<60%` 蓝灰、`60–85%` 琥珀、`>85%` 玫红）与悬停明细展示。
- **统一折叠交互体验**：双端共享 `ChatReasoningChain` 与 `ChatComposerExtras` 组件，将每轮思考过程、工具调用、SAG2 多跳桥接轨迹与联网卡片收纳进单一可折叠「检索与思考链路总胶囊」（执行中自动展开、正文输出或完结后自动收起），同时支持全局「全部展开/收起」与单条长消息独立折叠。

### 登录双向同步、DeepSeek 风格时间分组与匿名 24 小时物理清除

- **登录用户永久双向同步**：登录后在小魄罗产生的会话（完整保存 `thinking_content`、`tool_trace_json`、`attachments_json`、`token_usage_json`）永久入库，跨设备经 `GET /api/v1/chat/sessions/mine` 同步，并与 `/user` 个人中心联动一键唤醒续聊。
- **DeepSeek 风格时间分组与批量治理（v5）**：前后台会话列表统一按本地自然日划分为 **`今天 / 近 7 天 / 近一个月 / 近一年 / 更早`** 5 档时间分组（`sessionBuckets.ts` 与后端时区偏移严格对齐），支持按时间段筛选以及按勾选、按时间分组、按无用/空会话批量删除。
- **管理员前后台无缝互通 + 社区只读审计**：`/admin/ai-agent` 左侧边栏分设「我的工作台（`scope=mine`）」与「社区用户对话（`scope=community`）」。管理员本人在前台小魄罗发起的对话自动标 `前台同步` 进入后台侧边栏并可双向续聊；社区登录用户的同步对话仅以严格只读审计模式供站长查看。
- **未登录访客 24 小时物理清除**：未登录会话与上传附件自动标记 `is_ephemeral=True, expires_at=now+24h`，由后端定时清理协程（每 30 分钟运行 `purge_expired_ephemeral_data()`）满期后同步物理删除磁盘文件与数据库记录。

## CI 安全契约自检（`backend/scripts/selfcheck_skills.py`）

每次推送 `master`，GitHub Actions `backend-checks` 必跑 `selfcheck_skills.py`（12 项零网络依赖安全红线用例）：

| 检查维度 | 强制断言内容 |
| --- | --- |
| 零写库文件断言 | `execute_sql.py` 与 `call_api.py` 必须永久不存在，`agent/skills/` 下零写业务技能模块 |
| 工具白名单与拒绝分发 | `build_all_tools("admin" / "super_admin")` 严格等于 4 个只读 SAG2 工具，`dispatch` 即使面对 `super_admin` 也硬拒绝一切写/SQL/API 调用 |
| SQLite 物理只读断言 | `sag2_retriever.py` 强制 `?mode=ro` + `PRAGMA query_only=ON`、`JEV_MODEL == "jev-1.13-free"` 且零 ORM 依赖，实测写入必抛 `sqlite3.OperationalError` |
| 沙箱 `PreToolUse` 钩子测试 | `strict_readonly_guard` 100% 拦截 `Write`/`Edit`/原生 `WebFetch`/`WebSearch`/危险 Bash 与越界 `Read`，放行白名单只读 MCP（含受控代理联网）与语料内读操作 |
| 路由鉴权、内网代理与洁净路径断言 | `/api/v1/agent/*` 公开路由全量挂载 `get_current_admin`；内网代理 `/internal/web-*` 强制校验 `X-Sandbox-Token` 与公网 URL 防 SSRF；前台绝不暴露 `sag2_site_analytics`，全链路零 Hash 路由旧链接 |

## 流式通道、QA 缓存与 XSS 防线

- **真 SSE 单通道**：前台对话统一走 `/api/v1/chat/message/agentic`，Prompt 实验室与润色走 `/api/v1/chat/prompt-{lab,optimize}/stream`（`text/event-stream`，受并发与限流保护）；`nginx` `/api/` 保持 `proxy_buffering off`。
- **QA 一级精确缓存与证据警示门**：同题归一化 SHA-256 精确命中直接零延迟回放（双条件写入 + 7 天 TTL 自愈）；使用检索却未引用站内来源时自动推送 `evidence_warning` 诚实信号。
- **XSS 硬边界**：所有 AI 输出、评论、论坛与 Prompt 渲染默认 `allowHtml=false` 并经 `rehype-sanitize` 白名单消毒。

## 相关链接

[功能特性](/features) · [部署指南](/deploy) · [开发历程](/history) · [线上体验（和小魄罗聊聊）](https://blog.qianxi7988.me/)
