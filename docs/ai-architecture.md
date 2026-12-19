# AI 问答与检索架构

**DevLog v6 Research OS** 的 AI 体系围绕四条不可妥协的工程原则构建：**「4 层物理只读安全边界」**、**「`<35ms` 专名零误判 SAG2 FTS5 检索」**、**「全站公开协议 100% Weak ETag `304` 零拷贝缓存」** 与 **「浏览器端零负载可解释 AI 实验舱」**。

历史遗留的写库技能、`execute_sql.py` 与 `call_api.py` 已于 2026-12-15 **永久物理删除**——任何 AI 通道（包括前台小魄罗、Prompt 工作台 5.0、论文 4 视角审稿台与后台独立沙箱）均不持有任何数据库写入权限。

## 总览：双端只读多模态 + 零拷贝协议架构

| 维度 | 🐰 小魄罗看板娘（`DesktopPet`） | 🛡️ 后台只读工作台（`/admin/ai-agent`） |
| --- | --- | --- |
| 权限角色 | 公开访客与登录社区成员 | 管理员（强制 `get_current_admin`） |
| 运行载体 | `qianxi-blog` 主容器（`arag_agent.py` + LangChain） | 独立容器 `qianxi-agent-sandbox`（`Claude Agent SDK` + `sandbox_server.py`） |
| 检索引擎 | Agentic-SAG2（快速 FTS5/BM25 + 原生 `jev-1.13-free`） | 同源 Agentic-SAG2（进程内 MCP `sag2`，直读 `:ro` 脱敏卷） |
| 工具集 | 6 个公开只读工具 + 按需动态只读联网（无后台统计） | 4 个只读 SAG2 MCP 工具 + 语料内只读浏览 + 内网代理联网 |
| 物理边界 | 严格零写权限 + `Semaphore(8)` + 8192 桶 LRU 限流 | **4 层物理只读隔离**（`uid=10001`、`--read-only`、零写库工具、零业务/搜索密钥） |
| 网关与模型 | `magpie` `group/blog-main`（OpenAI 协议，原生 `thinking`） | `magpie` `group/blog-main`（Anthropic 协议，原生 `thinking`） |
| 交互与同步 | 折叠思考胶囊、双开关、500K 仪、OCR/双免费 ASR、登录双向同步 / 匿名 24h 清理 | 同款多模态组件 +「前台同步」双向续聊 + 社区用户只读审计 |

```mermaid
flowchart LR
    subgraph Client["Research OS 前端 (React 19, 61 页双 AST 守卫)"]
        UI["DesktopPet / /admin/ai-agent / /prompts / /deconstruct"]
        Cmd["CommandPalette (Cmd+K, 0.2ms 概念卡)"]
        Labs["/inspector (8舱) + /calculators (6舱) + /lab (12仿真)"]
    end

    subgraph BlogAPI["主业务容器 qianxi-blog (FastAPI, O(1) ORM)"]
        MediaSvc["多模态解析 chat_media_service.py"]
        SearchAPI["统一搜索 GET /api/v1/search (< 35ms FTS5 + ETag 304)"]
        FeedsAPI["开放协议 feeds.py (/llms-full.txt + ai-manifest.json, 100% 304)"]
        PublicAgent["前台小魄罗 arag_agent.py"]
        LabSvc["Prompt 5.0 与 4 视角审稿 chat_lab_service.py"]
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

    Cmd -->|"?mode=ro BM25 + mtime_ns ETag 304"| SearchAPI
    SearchAPI --> SagDB
    FeedsAPI -->|"Weak ETag 304 零拷贝字节缓存"| MainDB

    Indexer -->|"跨进程锁实时增量 upsert/delete + 03:45 对账"| SagDB
    Indexer --> DocsMD

    UI -->|"SSE /api/v1/chat/message/agentic"| PublicAgent
    UI -->|"只读 SSE (Prompt 链式/A-B/4 视角审稿)"| LabSvc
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

## 核心引擎：Agentic-SAG2 `<35ms` 零向量多跳检索

按论文 *SAG2: Embedding-Free Multi-Hop Retrieval with BM25 and Decision Models*（`arXiv:2610.22588v2`）实现全栈无向量多跳检索，并在 Wave 21 进一步加固前沿专名分词与多跳容错：

```mermaid
flowchart TD
    Q["用户提问 + 可选 prior_evidence"] --> T["中英混合分词 (Jieba + 连字符/arXiv 冒号专名零误判)"]
    T --> H1["Hop 1: search_passages_grouped_fast (< 35ms FTS5)"]
    H1 --> J1["硬锁原生 jev-1.13-free Output-Rank 打分"]
    J1 --> Seed["筛选高置信种子证据块"]
    Seed --> Bridge["共现超图桥接词激活 (高 IDF 术语提取)"]
    Bridge --> H2["Hop 2: 桥接词扩展与跨篇证据发现"]
    H2 --> J2["多跳融合排序与去重"]
    J2 --> Out["结构化证据 + BrowserRouter 规范链接"]
```

- **快速单次扫描路径（`GET /api/v1/search`）**：通过 `search_passages_grouped_fast` 以 `?mode=ro` + `PRAGMA query_only=ON` 扫描 `sag2_passages_fts`，按 BM25 权重 `(title=2.0, heading=2.0, body=1.0)` 排序并按 `(doc_type, doc_id)` 去重；安全转义连字符与 `arXiv:` 冒号专名，彻底消除 FTS5 语法误判；冷查 **`<35ms`**，叠加基于语料文件 **`mtime_ns` 的 Weak ETag `304` 缓存**。
- **零 PII 脱敏范围**：`sag2_indexer.py` 仅抽取已发布的原创文章、AI 热点（含 5 条教学专栏）、已审 Prompt、公开论坛与已审评论；绝不复制用户表、管理员表、邮箱、密码、订阅者或 IP。
- **跨进程锁实时增量同步**：`sync_hook.py` 通过 `.sag2_write.lock`（`fcntl.flock`）协调 `qianxi-blog`（2 workers）与 `qianxi-hotspot-worker` 串行写入；每次提交强制保持 `PRAGMA journal_mode = DELETE` 与 `a+rX` 可读权限，配合每日 `03:45` CST `sag2-reconcile` 对账与 FTS5 `optimize`。
- **硬锁决策模型与零重依赖**：`sag2_retriever.py` 将 `JEV_MODEL = "jev-1.13-free"` 写死为模块常量，仅依赖标准库、`jieba` 与轻量 HTTP 客户端，直接拷入独立沙箱容器运行。

## 全站 Weak ETag `304 Not Modified` 零拷贝缓存与 AI-Native 开放协议

Wave 13 ~ Wave 18 完成了全站公开只读 API 与开放协议的 ETag 扫荡升级，将静态与高频只读响应全面收敛至 **Weak ETag `304 Not Modified` 零拷贝字节缓存**：

- **AI-Native 协议族**：`/llms.txt`（精选索引）、`/llms-full.txt`（完整知识库语料导出）、`/api/v1/feeds/ai-manifest.json`（机器可读能力清单）；
- **订阅与站点地图**：`/rss.xml`、`/atom.xml`、`/feed.xml`、`/feed.json`、`/feed/custom.{xml,json}`、`/sitemap.xml`；
- **公开只读 API**：文章、热点、专著书架、论文库、架构对决、闪卡、排行榜、路线图、观测台基准、论坛排行榜等均返回确定性 Weak ETag，客户端命中 `If-None-Match` 即毫秒级返回 `304`，大幅节省源站 CPU 与出口带宽。

## 4 层物理只读沙箱（`qianxi-agent-sandbox`）与纵深安全防线

1. **容器与 OS 物理隔离**：`--read-only --cap-drop=ALL --security-opt=no-new-privileges`，非特权 `uid=10001` 运行，资源上限 `384MB / 0.75 vCPU`，仅暴露 Docker 内网 `:7865`（校验 `X-Sandbox-Token`），绝不挂载 `blog.db`，环境变量严格白名单化。
2. **只读脱敏语料卷（`:ro`）**：仅以 `-v /data/blog/data/sag2:/workspace/corpus:ro` 挂载；`sag2_corpus.db` 保持 `PRAGMA journal_mode = DELETE`，无需创建 `-wal`/`-shm` 即可并发读取。
3. **SQLite 驱动层只读强制**：连接 URI 强制 `?mode=ro` 并立即执行 `PRAGMA query_only = ON`，任何写入尝试在引擎层直接抛 `sqlite3.OperationalError`。
4. **SDK 与 `PreToolUse` 默认拒绝白名单钩子**：`strict_readonly_guard` 禁用全部写/改/删/原生联网/子任务工具，仅放行 4 个进程内只读 SAG2 MCP 工具、限定于 `/workspace/corpus` 的 `Read/Grep/Glob/LS`，以及无副作用的 `python3 -I -c` 纯数值验算；联网搜索仅经主容器内网代理代查。
5. **边缘与源站双层安全头 + 双 AST 静态守卫**：Nginx **6/6 安全响应头（含 Pyodide 兼容 CSP）** + FastAPI 源站纵深安全头；前端配备双 TypeScript AST 防线（**61 页 React #310 零早返回后 Hook 守卫** + **全仓 0 原生 `alert()` 守卫**）。

## Anti-Slop v4 循证产文与只读审稿工具链

- **后台自动产文（`hotspot_pipeline/`）**：模块化拆分为 `paper_tools.py`（抽真表/防竖线碎列/提取官方代码仓）、`planner.py` / `writer.py`（蓝图级图表代码配额与 Mermaid 括号自愈）、`quality_gates.py`（公式表格确定性自愈与 2026 反八股熔断）与 `lock_and_queue.py`（4 层参考资料消毒），审稿 `≥85` 分准出（75–84 分自动入 `polish_pending` 待精修池）。
- **前台论文拆解台（`/deconstruct`）**：**0ms 反 Slop 段落热力图** + **NeurIPS/ICLR 五维顶会审稿评分卡** + **Rebuttal 行动清单** + **4 视角只读 SSE 论文审稿**。
- **Prompt 工作台 5.0（`chat_lab_service.py` & `agentSkillCompiler.ts`）**：支持 `{{prev_output}}` 多步链式执行、双流 A/B 盲测、5 维 Linter、一键编译为 `SKILL.md` / Cursor `.mdc` / `AGENTS.md` / `mcp-prompt.json`，并打通小魄罗（`poro-ask`）与后台工作台（`/admin/ai-agent?prefill=...`）。

## 多模态解析、双开关、500K 上下文与双向同步

- **图片与 PDF（百度 `PaddleOCR-VL-1.8`）**：异步版面解析保留表格与 LaTeX 公式；代码/MD/TXT/`.docx` 本地直读；
- **音频与麦克风录音（硅基流动双免费 ASR）**：主用 `XingChenAGI/XingChenGSR-V1.0`，异常自动容灾切换 `FunAudioLLM/SenseVoiceSmall`；
- **深度思考 / 联网双开关（默认关）**：直驱 `magpie` `group/blog-main` 原生 `thinking` 开关与双擎零模型费联网检索；
- **实时 500K 上下文占用仪** + DeepSeek 风格 5 档时间分组与批量删除 + 登录双向同步与匿名 24h 物理清理。

## CI 安全契约自检与 1,180+ 自动化门禁

每次推送 `master`，CI 强制执行 `backend/scripts/selfcheck_skills.py`（零写库文件断言、严格 4 个只读工具、`?mode=ro` 写拦截、`JEV_MODEL == "jev-1.13-free"`、`strict_readonly_guard` 钩子白名单、`/api/v1/agent/*` 全量鉴权、内网代理令牌校验与零 Hash 旧链接）与 **53+ 后端 `pytest` 文件 + 113+ 前端 `vitest` 文件（共 1,180+ 项自动化门禁）**。

## 相关链接

[功能特性](/features) · [部署指南](/deploy) · [开发历程](/history) · [线上体验](https://blog.qianxi7988.me/)
