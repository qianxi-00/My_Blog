# DevLog / My_Blog — 后端与四层物理只读 AI 架构手册

`backend/` 是 **DevLog v6 Research OS**（线上地址：<https://blog.qianxi7988.me>）的 FastAPI 异步主后端服务。系统围绕 **O(1) 常数级 SQLite WAL 数据访问**、**`<35ms` 单次扫描 SAG2 FTS5 倒排检索**、**Anti-Slop v3 循证产文管线**、**8192 桶 LRU 内存防洪限流** 与 **四层物理只读 AI 沙箱** 构建。

> 安全约定：生产配置统一存于宿主 `/data/blog/runtime.env`（仅 root 可读），本仓库及文档严禁写入任何真实服务器地址、端口私密凭据、Token 或密码明文。

---

## 核心架构特性

| 维度 | 实现方案 | 关键模块 |
| --- | --- | --- |
| 异步 Web 框架 | FastAPI + Uvicorn（`--workers 2`）+ SQLAlchemy 2.0 (async) + `aiosqlite` | `app/main.py`、`app/api/v1/router.py`（27 个 `/api/v1` 路由模块 + 根路径 `feeds.py` 10 条开放协议端点） |
| 数据库与常数级 ORM | SQLite WAL + 复合覆盖索引 + 消除隐式 `selectin` 级联（列表严格 `O(1)`、`≤4` 条 SQL）+ 启动期幂等 `ensure_schema_columns()` | `app/core/database.py`、`app/models/`、`tests/test_wave5_orm_perf.py` |
| 单次扫描 SAG2 倒排 | `arXiv:2610.22588v2` 无向量多跳超图检索 + 硬锁原生 `jev-1.13-free`；统一 `GET /api/v1/search` 以 `?mode=ro` + `PRAGMA query_only=ON` 单次扫描 `sag2_passages_fts`（冷查 `<35ms`）+ 30s 弱 ETag 缓存 | `app/services/sag2/`、`app/api/v1/search.py` |
| 实时增量同步 | 发布/编辑/删除经 `sync_hook.py` 与跨进程文件锁 `.sag2_write.lock`（`fcntl.flock`）串行增量更新 `sag2_corpus.db`（强制 `PRAGMA journal_mode=DELETE` + `a+rX`），每日 `03:45` CST 对账压紧 | `app/services/sag2/sync_hook.py`、`app/services/sag2/sag2_indexer.py` |
| 四层物理只读 AI | 前台小魄罗（`arag_agent.py`）6 只读工具 + 后台独立容器 `qianxi-agent-sandbox`（`Claude Agent SDK` + `--read-only` + `--cap-drop=ALL` + `:ro` 脱敏卷 + `?mode=ro` + `PreToolUse` 白名单钩子）；写库技能与 `execute_sql`/`call_api` 永久删除 | `app/services/arag_agent.py`、`app/services/agent/`、`../sandbox/sandbox_server.py` |
| Anti-Slop v3 循证产文 | 独立低优容器 `qianxi-hotspot-worker` 跑 LangGraph 状态机：Gate 0 价值复核、词频熔断与反套话硬闸、真表格/真代码/真图检查（禁用假占位 SVG）、4 层参考消毒、审稿 `≥85` 分过线（满轮 75–84 分转 `polish_pending` 待精修池） | `app/services/hotspot_pipeline/`、`app/workers/hotspot_worker.py` |
| 8192 桶 LRU 限流 | 按规则桶使用 `OrderedDict` 维护访问顺序，单规则硬上限 `MAX_BUCKETS = 8192`，超限自动淘汰最老桶，防止随机 IP 洪泛撑爆低内存宿主机 | `app/core/ratelimit.py`、`tests/test_wave7_ratelimit_modular.py` |
| 开放协议与预渲染 | Scheme A 服务端 Markdown/KaTeX/Mermaid 预渲染与静态 SEO HTML 壳；根路径暴露 `/feed.xml`、`/rss.xml`、`/atom.xml`、`/feed.json`、`/feed/custom.{xml,json}`、`/sitemap.xml` 与 `/llms.txt` | `app/services/prerender_service.py`、`app/api/v1/feeds.py` |
| 性能与缓存加固 | 公共只读接口统一 `build_public_json_response`（字节缓存 + 弱 ETag / `304 Not Modified`）；Wave 9 提速 `prompts` 缓存并清理 `users` 级联 `selectin`，`admin_ops` 与 `forum` 职责解耦拆分 | `app/core/cache.py`、`app/services/quality_audit_service.py`、`app/services/forum_service.py` |

---

## 目录结构

```text
backend/
├── Dockerfile                  # 主后端镜像构建（python:3.11-slim）
├── requirements.txt            # 运行依赖清单
├── scripts/
│   └── selfcheck_skills.py     # AI 零写库安全红线 & 只读 SAG2/沙箱契约自检（CI 必跑）
├── tests/                      # 29 个 pytest 测试文件（ORM 性能、只读沙箱、Anti-Slop v3、限流与 Wave 2~9 接口）
└── app/
    ├── main.py                 # FastAPI 入口、lifespan（幂等建表补列 + 24h 匿名清理协程）、密钥安全守卫
    ├── api/v1/                 # 27 个 REST 路由模块 + router.py 聚合 + feeds.py 根路径开放协议
    │   ├── articles.py / hotspots.py / prompts.py / forum.py / comments.py
    │   ├── search.py           # 统一只读 BM25 倒排搜索（sag2_fts5 + db_fallback）
    │   ├── chat.py / agent.py  # 前台小魄罗/Prompt 实验室 SSE 与后台沙箱只读 RPC
    │   ├── compare.py / deck.py / radar.py / benchmarks.py / roadmaps.py
    │   ├── papers.py / collections.py / briefings.py / reactions.py
    │   ├── admin_ops.py / hotspot_pipeline.py / stats.py / upload.py / settings.py
    │   └── auth.py / users.py / admins.py / subscribe.py / feeds.py
    ├── core/                   # config / database / cache / ratelimit (8192 LRU) / security / deps / prompt
    ├── models/                 # SQLAlchemy 2.0 ORM 模型（含热点选题/任务队列、附件、表情反应等）
    ├── schemas/                # Pydantic v2 请求与响应模型
    ├── services/
    │   ├── sag2/               # 零重依赖 Agentic-SAG2 索引、只读检索与跨进程增量同步钩子
    │   ├── hotspot_pipeline/   # Anti-Slop v3 写稿流水线（bulk / planner / writer / harness / charts / curriculum_catalog）
    │   ├── agent/              # 后台只读沙箱客户端、双向同步与 4 工具白名单注册表
    │   ├── arag_agent.py       # 前台小魄罗只读多跳智能体
    │   ├── chat_lab_service.py # Prompt 实验室/润色与 A/B 竞技场流式服务
    │   ├── chat_media_service.py # PaddleOCR-VL-1.8 + 硅基流动双免费 ASR + 24h 匿名物理清理
    │   ├── prerender_service.py# Scheme A 服务端预渲染与静态 SEO 壳生成
    │   ├── quality_audit_service.py # 流水线质量雷达与运维巡检服务
    │   └── forum_service.py    # 论坛公共列表缓存与治理服务
    └── workers/
        └── hotspot_worker.py   # 独立低优容器写稿工作池（_now_bj() 时区安全抢占）
```

---

## 本地启动

### 1. 创建虚拟环境并安装依赖

建议使用 `uv` 或 Python 3.11+ 标准 `venv`（以 `uv` 为例）：

```bash
cd backend
uv venv
uv pip install -r requirements.txt pytest greenlet
```

或使用 `venv`：

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate   # Windows pwsh: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt pytest greenlet
```

### 2. 配置环境变量（`backend/.env`，勿提交至 Git）

仅列常用环境变量键名占位：

```ini
DB_TYPE=sqlite
DB_PATH=./blog.db
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PASSWORD=<strong-password>
JWT_SECRET_KEY=<random-long-secret>
OPENAI_API_BASE=http://magpie:3425/v1
OPENAI_API_KEY=<gateway-key>
OPENAI_MODEL=group/blog-main
SAG2_DATA_DIR=./sag2
JEV_API_KEY=<jev-key>
AGENT_SANDBOX_URL=http://qianxi-agent-sandbox:7865
SANDBOX_INTERNAL_TOKEN=<internal-token>
PADDLEOCR_API_TOKEN=<optional-ocr-token>
SILICONFLOW_API_KEY=<optional-asr-key>
ANYSEARCH_API_KEYS=<optional-comma-separated-keys>
DEEPSEEK_API_KEY=<optional-deepseek-tools-key>
DEBUG=true
SITE_URL=http://localhost:5173
```

### 3. 启动开发服务

```bash
uvicorn app.main:app --reload --port 8000
```

- 健康探针：`/health` 与 `/api/v1/health`
- OpenAPI 文档：`/docs`

---

## 安全契约自检与 Pytest 测试套件

所有改动合入前均应跑通安全契约自检与目标 Pytest 套件：

```bash
# 1. AI 零写库安全红线 & 只读沙箱契约自检（零网络依赖、CI 必跑）
python backend/scripts/selfcheck_skills.py

# 2. 核心性能、安全、Anti-Slop 与 Wave 2~9 全量回归套件
pytest backend/tests/test_search_and_perf.py \
  backend/tests/test_v5_prompt_search_sync.py \
  backend/tests/test_v5_sag2_incremental.py \
  backend/tests/test_hotspot_antislop.py \
  backend/tests/test_v2_editorial_upgrade.py \
  backend/tests/test_wave3_stats_graph.py \
  backend/tests/test_wave3_reactions_related.py \
  backend/tests/test_wave4_forum.py \
  backend/tests/test_wave4_admin_quality.py \
  backend/tests/test_wave5_compare.py \
  backend/tests/test_wave5_deck.py \
  backend/tests/test_wave5_custom_feed.py \
  backend/tests/test_wave5_orm_perf.py \
  backend/tests/test_wave6_prerender_meta.py \
  backend/tests/test_wave6_radar.py \
  backend/tests/test_wave6_paper_critic.py \
  backend/tests/test_wave7_benchmarks.py \
  backend/tests/test_wave7_roadmaps.py \
  backend/tests/test_wave7_ratelimit_modular.py \
  backend/tests/test_wave8_papers.py \
  backend/tests/test_wave8_collections.py \
  backend/tests/test_wave8_snapshot_source_count.py \
  backend/tests/test_wave9_briefings.py \
  backend/tests/test_wave9_prompts_users_perf.py -q
```

也可直接针对单个模块快速运行，例如 `pytest backend/tests/test_wave5_orm_perf.py -q`（断言文章列表 `O(1)` `≤4` 条 SQL 与复合覆盖索引）或 `pytest backend/tests/test_wave7_ratelimit_modular.py -q`（验证 `MAX_BUCKETS = 8192` LRU 淘汰与模块拆分）。

---

## 生产运维红线

1. **沙箱物理隔离**：绝不向 `qianxi-agent-sandbox` 挂载 `blog.db`，绝不注入业务/外部搜索/多模态密钥，绝不恢复任何写库工具或技能。
2. **SAG2 日志模式**：`sag2_corpus.db` 必须持续保持 `PRAGMA journal_mode = DELETE` 与全局可读权限（`a+rX`），防止 `:ro` 挂载的沙箱容器打开只读库时报 `-wal`/`-shm` 权限错误。
3. **跨时区槽位**：容器运行在 UTC，宿主机入队槽位为北京时间（CST），时间窗口比较统一走 `_now_bj()`。
4. **公网分页边界**：列表接口 `page_size` 上限为 `100`。

完整系统总览见根目录 [README.md](../README.md)，在线文档站见 <https://qianxi-00.github.io/My_Blog/>。
