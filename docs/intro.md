# 项目介绍

**DevLog v6 Research OS**（`My_Blog`）是一个面向 AI 工程研究、系统化学习与循证内容生产的个人全栈研究操作系统，由 [千禧](https://blog.qianxi7988.me) 开发与持续维护，线上地址：<https://blog.qianxi7988.me>。

经过多轮架构跃迁（v3 物理只读沙箱 → v5 提示词工作台与增量倒排 → **v6 Research OS 十大波次重构**），平台已从传统技术博客进化为集 **4×4=16 可折叠能力方阵**、**20 大交互研究模块**、**Anti-Slop v3 循证产文管线**、**`<35ms` 单次扫描 SAG2 FTS5 检索** 与 **400+ 自动化测试门禁** 于一体的统一知识工作台。

## 技术栈

| 层 | 选型 | 关键特性 |
| --- | --- | --- |
| 后端主服务 | FastAPI + SQLAlchemy 2.0 (async) | Python 3.11+，`27` 个 `/api/v1` 路由模块 + 根路径 `feeds.py`（10 条开放协议端点） |
| 数据与倒排检索 | SQLite WAL + SQLite FTS5 (`?mode=ro`) | 主库常数级 ORM（`O(1)`、`≤4` SQL）；脱敏语料库 `sag2_corpus.db` 单次扫描冷查 `<35ms` |
| 前端壳与构建 | React 19 + TypeScript 5.8 + Vite 6 + React Router v7 | `BrowserRouter` 洁净路径、`lazyWithRetry` 懒加载、KaTeX CSS 按需拆分、`.gz` 零依赖预压缩 |
| 样式与离线 | Tailwind CSS 3.4（构建期编译）+ Network-First PWA | 亮/暗双色对齐、390px 底部 5 Tab 导航、`sw.js` 零陈旧风险离线飞行阅读仓 |
| 浏览器端沙箱 | Web Worker JS + 按需 Pyodide WASM | `/lab` 12 大实时算法/显存仿真，零服务器负载、超时 `terminate` 防死循环 |
| AI 与只读安全 | Agentic-SAG2 (`arXiv:2610.22588v2`) + `jev-1.13-free` + `Claude Agent SDK` | 4 层物理只读沙箱 `qianxi-agent-sandbox` + `magpie` 统一网关（`group/blog-main`） |
| 多模态与联网 | `PaddleOCR-VL-1.8` + 硅基流动双免费 ASR + AnySearch/DeepSeek 工具 | 图表/PDF 版面解析、麦克风语音转文字、零模型费双擎联网检索 |
| 安全与限流 | `OrderedDict` LRU (`MAX_BUCKETS=8192`) + 6/6 安全响应头 | 边缘层含 CSP/HSTS/XFO/nosniff/Referrer/Permissions；防随机 IP 洪泛撑爆内存 |
| 部署架构 | 3 容器博客栈 + `magpie` + Nginx + Cloudflare 橙云 | GitHub Actions Runner 零服务器构建 + 静态 SEO HTML 壳同步 + 失败自动回滚 |

## 项目结构

```text
My_Blog/
├── sandbox/                     # 独立只读 Claude Agent SDK 沙箱镜像源码（uid=10001, --read-only）
├── backend/                     # FastAPI 主后端（详见 backend/README.md）
│   ├── app/api/v1/              # 27 个 REST 路由模块 + feeds.py 根路径开放协议
│   ├── app/core/                # database / cache (ETag+304) / ratelimit (8192 LRU) / security
│   ├── app/services/
│   │   ├── sag2/                # Agentic-SAG2 零向量多跳索引、只读检索与跨进程增量同步
│   │   ├── hotspot_pipeline/    # Anti-Slop v3 写稿流水线与 5 条教学专栏目录
│   │   ├── agent/               # 后台只读沙箱代理、双向同步与 4 工具白名单注册表
│   │   ├── arag_agent.py        # 前台小魄罗只读 Agentic-SAG2 智能体
│   │   ├── chat_lab_service.py  # Prompt A/B 竞技场与流式实验室服务
│   │   ├── chat_media_service.py# 多模态 OCR/ASR 解析与 24h 匿名物理清理
│   │   └── prerender_service.py # Scheme A 预渲染与静态 SEO HTML 壳生成
│   ├── scripts/selfcheck_skills.py # 零写库与只读沙箱安全契约自检
│   └── tests/                   # 29 个 pytest 测试文件
├── frontend/                    # React 19 Research OS SPA（详见 frontend/README.md）
│   ├── pages/                   # 20 大研究模块、内容页、档案馆、社区、个人中心与管理后台
│   ├── components/              # CommandPalette / KeyboardShortcutsModal / DesktopPet / MediaLightbox 等
│   ├── public/sw.js             # Network-First 零陈旧风险 Service Worker
│   ├── utils/                   # 33 个纯函数工具模块（Worker/Pyodide、SM-2、反 Slop、集群公式等）
│   └── __tests__/               # 33 个 vitest 测试文件
├── scripts/                     # CI 部署脚本（ci/）、高产档脚本（bulk/）、AIHOT 与台账脚本
└── docs/                        # 本文档站（VitePress）
```

## 规模与质量基准（2026-12-19）

| 维度 | 指标 |
| --- | --- |
| 路由与协议 | 27 个 `/api/v1` 路由模块 + 10 条根路径开放协议（RSS/Atom/JSON/Custom/Sitemap/`llms.txt`） |
| 研究 OS 规模 | 首页 `4×4=16` 可折叠矩阵 · **20 大交互研究模块** · **24 组 `g`-chord 快捷键** |
| 知识语料库 | 57+ 原创文章 · 1,040+ AI 热点深度精读 · 5 条教学专栏（56 讲）· 9 部数字专著 · 37+ 精选 Prompt |
| 性能与安全 | SAG2 冷查 **`<35ms`** · 列表 ORM **`≤4` SQL** · **6/6 安全响应头（含 CSP）** · `8192` 桶 LRU 限流 |
| 代码模块化 | `PipelineMonitor <450`、`AgentChat <450`、`AiHotHub <400` 行，测试硬锁定 |
| 自动化门禁 | **400+ 测试门禁**（29 个后端 `pytest` + 33 个前端 `vitest` + `selfcheck_skills.py`） |

## 四条设计原则

1. **物理级安全边界**：AI 助手永久 100% 物理只读（只读容器 + `:ro` 卷 + `?mode=ro` + `PreToolUse` 白名单）；渲染默认禁 HTML 并经 `rehype-sanitize` 消毒。
2. **零向量可解释优先**：在千篇级中文技术语料上，单次扫描 SQLite FTS5/BM25 + 原生 `jev-1.13-free` + 共现桥接词多跳超图兼具 `<35ms` 速度、透明可解释与零运维成本。
3. **浏览器能算的绝不压后端**：算法仿真、JS/Pyodide 代码沙箱、0ms 反 Slop 体检、分布式集群显存计算器与 Mermaid/KaTeX 工坊全部下沉前端，零服务器算力争抢。
4. **门禁挡回归、部署能自愈**：性能行预算、安全红线、ORM 查询次数与限流 LRU 全部固化进 CI 自动化门禁；后端与沙箱自检切换、前端 Runner 零构建发布，异常自动回滚。

## 相关链接

- 线上站点：<https://blog.qianxi7988.me> · [关于与系统架构](https://blog.qianxi7988.me/about)
- 延伸阅读：[功能特性](/features) · [AI 问答架构](/ai-architecture) · [开发历程](/history) · [部署指南](/deploy)
