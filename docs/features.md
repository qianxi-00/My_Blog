# 功能特性

**DevLog v6 Research OS** 将全站内容、研究工具与 AI 助手统一整合进 **4×4=16 可折叠能力矩阵** 与 **20 大交互研究模块**，配合 **24 组 `g`-chord 快捷键**、`Cmd/Ctrl + K` 命令面板与 **Network-First PWA 离线飞行阅读仓**，打造高信噪比、零服务器计算负担的 AI 工程研究工作台。

## 🧭 4×4=16 可折叠首页与二十大交互研究模块

首页 `Home.tsx` 严格按照 **4 大分类 × 4 个旗舰板块 = 16 张卡片** 排列（桌面端 4×4 满格方阵 / 平板 2×8，绝不留缺角），支持一键切换「展开全部 / 精选 1 行（4/16）/ 收起」；全部 **20 大研究模块** 可通过顶栏统一菜单、`Cmd/Ctrl + K` 或 `g`-chord 快捷键直达：

### ① 交互沙盒与计算（浏览器端零负载）

| 模块 | 路由 | 快捷键 | 核心特性 |
| --- | --- | --- | --- |
| **算法与显存实验室** | `/lab` | `g l` | **12 大实时算法/显存仿真**（Muon / GRPO / FlashAttention / KV-Cache 等）+ **Web Worker JS 秒开**与按需拉取的 **Pyodide WASM Python 运行时**（超时 `terminate` 防死循环） |
| **分布式集群与系统计算器** | `/calculators` | `g v` | ZeRO+Muon 训练显存与 FLOPS 估算、NCCL 集合通信带宽开销、以及 **SAG2 vs HNSW TCO 成本对比** |
| **LLM 内部机制显微镜** | `/inspector` | `g i` | Token 分词过程、注意力权重矩阵、RoPE 旋转位置编码与 Top-k/Top-p 采样分布实时可视化 |
| **架构图与公式工坊** | `/studio` | `g u` | 10 套 AI 系统 Mermaid 架构图模板（支持实时导出 SVG / 2×PNG）+ KaTeX 公式推导板（按需拆分加载） |

### ② 论文评测与拆解

| 模块 | 路由 | 快捷键 | 核心特性 |
| --- | --- | --- | --- |
| **论文与代码探索器** | `/papers` | `g e` | 聚合 arXiv 前沿论文脉冲与 GitHub 开源代码仓库，按方向筛选直达精读，支持 **`.bib` 综述篮** 一键收集导出 BibTeX |
| **模型帕累托与显卡匹配** | `/benchmarks` | `g b` | 2026 主流大模型性能/成本帕累托前沿分析（防标签重叠散点图）+ 本地 GPU 集群显存匹配器 |
| **架构对决矩阵** | `/compare` | `g m` | 主流模型、推理引擎与工程架构横向多维 PK 对比矩阵与可分享决策报告 |
| **论文拆解与反 Slop 体检** | `/deconstruct` | `g x` | **0ms 本地确定性反 AI Slop 体检**（套话/词频/结构诊断）+ **四棱镜只读流式论文审稿台** |

### ③ 知识图谱与系统学习

| 模块 | 路由 | 快捷键 | 核心特性 |
| --- | --- | --- | --- |
| **神经知识星图** | `/constellation` | `g c` | 全站文章、热点与 56 讲课程关系星轨图，支持零重叠标注、课程打卡与 **高清 PNG 导出** |
| **AI 技术雷达与演进史** | `/radar` | `g t` | 2026 四象限技术雷达（采纳/试验/评估/暂缓）与大模型范式演进河流图 |
| **六大通关路线图** | `/roadmaps` | `g k` | 跨语料 AI 工程进阶树，支持一键生成并导出 **`.ics` 学习日历课表** |
| **9 部数字技术专著书架** | `/collections` | `g z` | 自动整编 **4 部站长原创硬核专著** + **5 部系统化 AI 前沿教学专栏（共 56 讲）** |

### ④ 科研工作台与信息聚合

| 模块 | 路由 | 快捷键 | 核心特性 |
| --- | --- | --- | --- |
| **个人科研工作台** | `/workspace` | `g y` | 统一汇聚收藏书签、阅读批注、学习打卡与最近浏览的 **个人第二大脑 Hub** |
| **Prompt A/B 竞技场** | `/prompts` | `g p` | 变量自动填槽、只读 SSE 流式实验室、A/B 盲测 Diff、AI 一键润色、SDK 代码生成、云端书签与双 AI 联动 |
| **间隔重复闪卡** | `/deck` | `g d` | 基于 **SM-2 算法** 的主动回忆记忆卡队列与遗忘曲线复习调度 |
| **定制 RSS / OPML** | `/digest` | `g s` | 高信噪比主题订阅生成器，实时输出 `/feed/custom.{xml,json}` 与标准 OPML |

### ⑤ 生态中枢与透明治理（其余 4 大研究模块）

| 模块 | 路由 | 快捷键 | 核心特性 |
| --- | --- | --- | --- |
| **透明观测台** | `/observatory` | `g o` | SAG2 语料分布、反 Slop 质量雷达指标与 **FTS5 检索延迟实时探针** |
| **核心概念词典** | `/glossary` | `g w` | 66+ AI/系统工程核心术语、KaTeX 公式卡片与正文 **行内概念透镜弹窗** |
| **AI 工程精读周刊** | `/briefings` | `g n` | 自动策展的 Import-AI 风格每周工程精读刊期与深度导读归档 |
| **关于与系统架构展厅** | `/about` | `g j` | DevLog 设计宣言、全栈拓扑与实时系统架构能力展厅 |

## ⌨️ 24 组快捷键、`Cmd+K` 瞬时概念卡与离线 PWA

- **24 组 `g`-chord 导航键**：按 `g` 后接单字母即可瞬移至首页及全站核心模块（`h/a/r/c/l/m/d/p/f/o/s/t/x/w/k/b/u/e/v/z/y/i/n/j`），随时按 `?` 呼出快捷键 HUD。
- **统一命令面板（`Cmd/Ctrl + K`）**：直查 `GET /api/v1/search`（冷查 `<35ms` 单次扫描 SAG2 FTS5 倒排索引），同时内置 **0.2ms 本地瞬时概念卡**，输入核心术语即可原地预览释义与公式。
- **Network-First 智能 PWA 与离线飞行阅读仓**：按 `o` 打开离线阅读仓（`devlog-offline-vault-v1`）；`sw.js` 对 HTML 导航与公开只读 API/JSON 采用 Network-First（4.5s 超时回退），对带 Hash 的 `/assets/*` 走 Cache-First（容量上限 80 条并严防 HTML 回退污染），严格放行非 GET、鉴权、管理后台与 SSE 请求。

## 🔥 Anti-Slop v3 循证产文管线与 5 条教学专栏

独立低优容器 `qianxi-hotspot-worker` 按北京时间（CST）槽位并发运行 `LangGraph` 编辑闭环，产出深度论文解读与一期 **5 条教学专栏（共 56 讲）**：

- **Gate 0 价值复核与反套话硬闸**：严格执行 Anti-Slop v3 确定性体检——套话/高频废词熔断、标题门禁、截断检测、真表格/真代码/真图硬约束（禁用假占位 SVG）；
- **双擎零模型费联网检索**：AnySearch 双 Key 轮询主用 + DeepSeek `/v1/tools/{search,fetch}` 备援（白名单锁死不消耗推理额度）；
- **4 层参考资料消毒**：拦截 `curriculum://` 等非 HTTP 合成链接并转义嵌套括号，审稿 `≥85` 分过线（满轮 75–84 分自动进入 `polish_pending` 待精修池）；
- **教学专栏矩阵（共 56 讲）**：`embodied-zero-to-vla`（12 讲）、`agent-engineering`（12 讲）、`llm-arch-inference`（11 讲）、`rl-post-training`（11 讲）、`multimodal-world-models`（10 讲）。

## 🧠 100% 物理只读双端多模态 AI 助手

- **前台小魄罗（`DesktopPet`）+ 后台只读沙箱工作台（`/admin/ai-agent`）**：共享 Agentic-SAG2（`arXiv:2610.22588v2` + 原生硬锁 `jev-1.13-free`）、折叠「检索与思考链路总胶囊」、深度思考/联网双开关、实时 **500K 上下文占用仪**、**`PaddleOCR-VL-1.8`** 图片/PDF 解析、**硅基流动双免费 ASR**（`XingChenGSR-V1.0` / `SenseVoiceSmall`）与 DeepSeek 风格 5 档时间分组；
- **登录双向同步 & 匿名 24h 物理清理**：登录用户跨设备永久同步，管理员前台对话自动标注「前台同步」进入后台续聊，社区对话仅以只读审计模式呈现；未登录访客临时对话与附件满 24h 自动物理删除。

## 📚 内容、阅读器、社区与开放协议

- **知识档案馆（`/archives`）**：聚合 6 大知识域（原创文章 / AI 热点精读 / 教学专栏 / AI 日报档案 / Prompt 库 / 社区精华）+ 365 天创作活跃热力图 +「手气不错」随机漫游。
- **沉浸阅读增强**：GFM / KaTeX / Mermaid / XMind、**`MediaLightbox` 图片与图表放大拖拽灯箱**、可排序 CSV 导出表格、代码块折叠、实时阅读仪表盘、30 秒 TL;DR 卡片、划线引用工具条、极客表情反应与 **PDF 打印样式**。
- **AIHOT 2.0 资讯矩阵**：`/aihot`、`/ai-daily`、`/ai-weekly`、`/leaderboard`、`/ai-resets`（自动隐藏空筛选 Tab，静态 JSON 边缘缓存 5 分钟）。
- **开放协议生态**：根路径直接输出 `/feed.xml`、`/rss.xml`、`/atom.xml`、`/feed.json`、`/feed/custom.{xml,json}`、`/sitemap.xml` 与 `/llms.txt`。
- **移动端 390px 与管理后台 v3**：`<768px` 固定 5 Tab 底部导航栏（`MobileBottomNav`）+ 顶栏小魄罗快捷入口；管理后台 15+ 页面统一 Linear/Vercel 极简风，并已完成三大历史重型容器（`PipelineMonitor`、`AgentChat`、`AiHotHub`）模块化瘦身（`<450` / `<450` / `<400` 行）。

## 相关链接

线上体验：<https://blog.qianxi7988.me> · [AI 问答架构](/ai-architecture) · [开发历程](/history) · [部署指南](/deploy)
