# AI 问答与检索架构

**DevLog v6 Research OS** 的 AI 体系围绕三条不可妥协的工程原则构建：**「100% 物理只读安全红线」**、**「`<35ms` 单次扫描 Agentic-SAG2 零向量多跳检索」** 与 **「浏览器端可解释 AI 实验室」**。

历史遗留的写库技能、`execute_sql` 与 `call_api` 已于 2026-12-15 **永久物理删除**——任何 AI 通道（包括前台小魄罗、Prompt A/B 竞技场、论文四棱镜审稿台与后台独立沙箱）均不持有任何数据库写入权限。

## 总览：双端只读多模态 + 单次扫描倒排架构

| 维度 | 🐰 小魄罗看板娘（`DesktopPet`） | 🛡️ 后台只读工作台（`/admin/ai-agent`） |
| --- | --- | --- |
| 权限角色 | 公开访客与登录社区成员 | 管理员（强制 `get_current_admin`） |
| 运行载体 | `qianxi-blog` 主容器（`arag_agent.py` + LangChain） | 独立容器 `qianxi-agent-sandbox`（`Claude Agent SDK` + `sandbox_server.py`） |
| 检索引擎 | Agentic-SAG2（单次扫描 FTS5/BM25 + 原生 `jev-1.13-free`） | 同源 Agentic-SAG2（进程内 MCP `sag2`，直读 `:ro` 脱敏卷） |
| 工具集 | 6 个公开只读工具 + 按需动态只读联网（无后台统计） | 4 个只读 SAG2 MCP 工具 + 语料内只读浏览 + 内网代理联网 |
| 物理边界 | 严格零写权限 + `Semaphore(8)` + 8192 桶 LRU 限流 | **4 层物理只读隔离**，零写库工具，零业务/搜索密钥 |
| 网关与模型 | `magpie` `group/blog-main`（OpenAI 协议，原生 `thinking`） | `magpie` `group/blog-main`（Anthropic 协议，原生 `thinking`） |
| 交互与同步 | 折叠思考胶囊、双开关、500K 仪、OCR/双免费 ASR、登录双向同步 / 匿名 24h 清理 | 同款多模态组件 +「前台同步」双向续聊 + 社区用户只读审计 |

```mermaid
flowchart LR
    subgraph Client["Research OS 前端 (React 19)"]
        UI["DesktopPet / /admin/ai-agent / /prompts / /deconstruct"]
        Cmd["CommandPalette (Cmd+K, 0.2ms 概念卡)"]
        Inspector["/inspector (LLM 内部显微镜, 纯前端零负载)"]
    end

    subgraph BlogAPI["主业务容器 qianxi-blog (FastAPI, O(1) ORM)"]
        MediaSvc["多模态解析 chat_media_service.py"]
        SearchAPI["统一搜索 GET /api/v1/search (< 35ms 单次扫描 FTS5)"]
        PublicAgent["前台小魄罗 arag_agent.py"]
        LabSvc["Prompt 竞技场与四棱镜审稿 chat_lab_service.py"]
        WebProxy["内网受控只读代理 /api/v1/agent/internal/web-*"]
        Indexer["实时增量 sync_hook.py + fcntl.flock"]
        MainDB[("blog.db (SQLite WAL)")]
    end

    subgraph CorpusVol["只读脱敏语料卷 (/data/blog/data/sag2)"]
        SagDB[("sag2_corpus.db (?mode=ro, journal_mode=DELETE, 零 PII)")]
        DocsMD["docs/*.md + analytics_snapshot.json"]
    end

    subgraph Sandbox["独立物理只读沙箱 qianxi-agent-sandbox (:ro, 384MB)"]
        ClaudeSDK["Claude Agent SDK (uid=10001, --read-only)"]
        Guard["PreToolUse 白名单钩子 strict_readonly_guard"]
        SagMCP["进程内只读 MCP sag2"]
    end

    subgraph External["模型网关与免模型费基础设施"]
        Magpie["容器 magpie (group/blog-main, DeepSeek-V4.1-1214)"]
        Jev["OpenCode Jev (jev-1.13-free 决策打分)"]
        Paddle["百度 PaddleOCR-VL-1.8 (图片/PDF OCR)"]
        SF["硅基流动双免费 ASR (XingChenGSR / SenseVoiceSmall)"]
        SearchEng["双擎只读联网 (AnySearch 双 Key / DeepSeek Tools)"]
    end

    UI -->|"附件上传/录音"| MediaSvc
    MediaSvc --> Paddle
    MediaSvc --> SF
    MediaSvc --> MainDB

    Cmd -->|"?mode=ro BM25 + ETag/304"| SearchAPI
    SearchAPI --> SagDB

    Indexer -->|"跨进程锁实时增量 upsert/delete + 03:45 对账"| SagDB
    Indexer --> DocsMD

    UI -->|"SSE /api/v1/chat/message/agentic"| PublicAgent
    UI -->|"只读 SSE (Prompt Lab / A/B / 四棱镜)"| LabSvc
    LabSvc --> Magpie
    PublicAgent --> SagDB
    PublicAgent --> Jev
    PublicAgent --> Magpie
    PublicAgent -.->|"仅 enable_web_search=true"| WebProxy

    UI -->|"SSE /api/v1/agent/*"| BlogAPI
    BlogAPI -->|"内网 X-Sandbox-Token RPC :7865"| ClaudeSDK
    ClaudeSDK --> Guard
    Guard --> SagMCP
    SagMCP -->|":ro 挂载"| SagDB
    SagMCP --> Jev
    SagMCP -.->|"仅 enable_web_search=true (零密钥)"| WebProxy
    ClaudeSDK --> Magpie
    WebProxy --> SearchEng
```

## 核心引擎：Agentic-SAG2 单次扫描零向量多跳检索

按论文 *SAG2: Embedding-Free Multi-Hop Retrieval with BM25 and Decision Models*（`arXiv:2610.22588v2`）实现全栈无向量多跳检索：

```mermaid
flowchart TD
    Q["用户提问 + 可选 prior_evidence"] --> T["中英混合分词 (Jieba + 技术专词保留)"]
    T --> H1["Hop 1: SQLite FTS5 / BM25 单次扫描候选召回 (< 35ms)"]
    H1 --> J1["硬锁原生 jev-1.13-free Output-Rank 打分"]
    J1 --> Seed["筛选高置信种子证据块"]
    Seed --> Bridge["共现超图桥接词激活 (高 IDF 术语提取)"]
    Bridge --> H2["Hop 2: 桥接词扩展与跨篇证据发现"]
    H2 --> J2["多跳融合排序与去重"]
    J2 --> Out["结构化证据 + BrowserRouter 规范链接"]
```

- **单次扫描快速路径（`GET /api/v1/search`）**：直接以 `?mode=ro` + `PRAGMA query_only=ON` 单次扫描 `sag2_passages_fts`，按 BM25 权重 `(title=2.0, heading=2.0, body=1.0)` 排序并按 `(doc_type, doc_id)` 分组去重；冷查延迟 **`<35ms`**，叠加 30s 弱 ETag / `304` 公共缓存；语料库未就绪时自动优雅回退主库只读 `db_fallback`。
- **零 PII 脱敏范围**：`sag2_indexer.py` 仅抽取已发布的原创文章、AI 热点（含 5 条教学专栏）、已审 Prompt、公开论坛与已审评论；绝不复制用户表、管理员表、邮箱、密码、订阅者或 IP。
- **跨进程锁实时增量同步**：`sync_hook.py` 通过进程内锁 + 基于 `fcntl.flock` 的 `/data/sag2/.sag2_write.lock` 协调 `qianxi-blog`（2 workers）与 `qianxi-hotspot-worker` 串行写入；每次提交后强制保持 `PRAGMA journal_mode = DELETE` 与 `a+rX` 可读权限，配合每日 `03:45` CST `sag2-reconcile` 差异对账与 FTS5 `optimize`。
- **硬锁决策模型与零重依赖**：`sag2_retriever.py` 将 `JEV_MODEL = "jev-1.13-free"` 写死为模块常量，仅依赖 Python 标准库、`jieba` 与轻量 HTTP 客户端（零 SQLAlchemy/FastAPI 依赖），直接拷入独立沙箱容器运行。

## 4 层物理只读沙箱（`qianxi-agent-sandbox`）

1. **容器与 OS 物理隔离**：`--read-only --cap-drop=ALL --security-opt=no-new-privileges`，非特权 `uid=10001` 运行，资源上限 `384MB / 0.75 vCPU`，仅暴露 Docker 内网 `:7865`（校验 `X-Sandbox-Token`），绝不挂载 `blog.db`，环境变量严格白名单化。
2. **只读脱敏语料卷（`:ro`）**：仅以 `-v /data/blog/data/sag2:/workspace/corpus:ro` 挂载；`sag2_corpus.db` 保持 `PRAGMA journal_mode = DELETE`，无需创建 `-wal`/`-shm` 即可并发读取。
3. **SQLite 驱动层只读强制**：连接 URI 强制 `?mode=ro` 并立即执行 `PRAGMA query_only = ON`，任何写入尝试在引擎层直接抛 `sqlite3.OperationalError`。
4. **SDK 与 `PreToolUse` 默认拒绝白名单钩子**：`strict_readonly_guard` 禁用全部写/改/删/原生联网/子任务工具，仅放行 4 个进程内只读 SAG2 MCP 工具、限定于 `/workspace/corpus` 的 `Read/Grep/Glob/LS`，以及无副作用的 `python3 -I -c` 纯数值验算；联网搜索仅在开关启用时经主容器内网代理代查（防 SSRF 校验公网 URL）。

## Anti-Slop v3 循证产文与只读审稿工具链

- **后台自动产文（`hotspot_pipeline/harness.py` & `graph.py`）**：Anti-Slop v3 确定性程序闸在写稿阶段强制执行——废话套词词频熔断、标题门禁、截断检测、真表格/真代码/真图数量硬门槛（**彻底禁用假占位 SVG**）、4 层参考资料消毒（拦截 `curriculum://` 等非 HTTP 链接）与审稿 `≥85` 分准出（75–84 分自动进入 `polish_pending` 待精修池）。
- **前台论文拆解台（`/deconstruct`）**：复用同源 Anti-Slop 理念提供 **0ms 纯前端确定性体检（`slopLinter.ts`）**，并结合只读 SSE 流式后端实现 **四棱镜审稿**（数学严谨度 / 工程落地性 / 新颖性与对比基线 / 潜在失效边界）。
- **Prompt A/B 竞技场与双 AI 联动（`chat_lab_service.py`）**：`/prompts` 提供变量自动填槽、只读 SSE 流式实验室、A/B 盲测对比 Diff、AI 一键润色与多语言 SDK 代码生成，一键带入小魄罗（`poro-ask`）或管理员后台沙箱工作台（`/admin/ai-agent?prefill=...`）。

## 多模态解析、双开关、500K 上下文与双向同步

- **图片与 PDF（百度 `PaddleOCR-VL-1.8`）**：异步版面解析保留表格与 LaTeX 公式；代码/MD/TXT/`.docx` 本地直读；
- **音频与麦克风录音（硅基流动双免费 ASR）**：主用 `XingChenAGI/XingChenGSR-V1.0`，异常自动容灾切换 `FunAudioLLM/SenseVoiceSmall`；
- **深度思考 / 联网双开关（默认关）**：直驱 `magpie` `group/blog-main` 原生 `thinking` 开关与双擎零模型费联网检索；
- **实时 500K 上下文占用仪**：SSE 结束前推送 `context_usage` 帧展示分项 Token 占比；
- **双向同步与 24h 清理**：DeepSeek 风格 5 档时间分组 + 批量删除；管理员前台会话标「前台同步」直通后台续聊，社区对话只读审计；未登录临时会话与附件满 24h 自动物理删除。

## CI 安全契约自检（`backend/scripts/selfcheck_skills.py`）

每次推送 `master`，CI `backend-checks` 强制验证零写库文件断言（`execute_sql.py` / `call_api.py` 永久不存在）、`build_all_tools("admin" / "super_admin")` 严格等于 4 个只读工具、`?mode=ro` 写拦截实测、`JEV_MODEL == "jev-1.13-free"`、`strict_readonly_guard` 钩子白名单、`/api/v1/agent/*` 全量 `get_current_admin` 鉴权、内网代理令牌校验与零 Hash 旧链接。

## 相关链接

[功能特性](/features) · [部署指南](/deploy) · [开发历程](/history) · [线上体验](https://blog.qianxi7988.me/)
