# 功能特性

**DevLog v6 Research OS** 历经 **Wave 1 ~ Wave 22** 迭代，将全站内容、科研实验舱与 AI 助手整合进 **4×4=16 对称可折叠能力矩阵**、**5 大可折叠首页主模块**（`localStorage['devlog:home-sections:v1']`）与 **20 大统一研究模块（16+ 深度交互科研实验舱）**，配合 **24 组 `g`-chord 快捷键**、`Cmd/Ctrl + K` 命令面板与 **Network-First PWA 离线飞行阅读仓**，打造高信噪比、浏览器端零服务器计算负担的 AI 工程研究操作系统。

## 🧭 4×4=16 可折叠首页与二十大研究模块（终态规格）

首页 `Home.tsx` 严格按照 **4 大分类 × 4 个旗舰板块 = 16 张卡片** 对称排列（桌面 4×4 满格方阵 / 平板 2×8，绝不留缺角），且首页全部 **5 大主模块支持独立及全局折叠收起**；全部 **20 大模块** 可通过顶栏统一菜单、`Cmd/Ctrl + K` 或 `g`-chord 快捷键直达：

### ① 交互沙盒、显微镜与计算（浏览器端零负载）

| 模块 | 路由 | 快捷键 | v6 终态核心特性 |
| --- | --- | --- | --- |
| **算法与显存实验室** | `/lab` | `g l` | **12 大实时算法/显存仿真** + **Web Worker JS 秒开**与按需拉取的 **Pyodide WASM Python 运行时** + 本地 LRU 保险箱与免后端 **`?share=` 直链**；全站文章 Python/JS 代码块一键送入沙箱运行 |
| **工业算力与集群计算器** | `/calculators` | `g v` | **`3×2=6` 工业计算器**：① ZeRO+Muon 训练显存/算力；② NVLink·IB 集合通信；③ SAG2 vs HNSW TCO；④ vLLM 在线并发与自建 vs API 盈亏平衡；⑤ **Prefill-Decode 分离跨机 KV 传输仿真**；⑥ **BF16·FP8·AWQ·NF4·BitNet 全精度量化损益** |
| **大模型机理显微镜** | `/inspector` | `g i` | **`4×2=8` 机理可视化舱**：① BPE 分词；② RoPE·YaRN；③ DeepSeek 无辅助损失 MoE；④ 采样截断；⑤ **Causal·MLA 注意力热力图**；⑥ **IEEE FP8·BF16 位级翻转**；⑦ **PagedAttention·Radix 前缀块网格**；⑧ **DeepSeek MTP·EAGLE 树状投机解码** |
| **架构图与公式工坊** | `/studio` | `g u` | **12 套 Mermaid 架构图 + PyTorch 公式双生模板**（SVG / 2×PNG 导出）+ 本地 LRU 保险箱与 `?share=` 直链；全站服务端 Mermaid 图一键透传 `data-mermaid-source` 跳入二创 |

### ② 论文评测、比武与顶会审稿

| 模块 | 路由 | 快捷键 | v6 终态核心特性 |
| --- | --- | --- | --- |
| **论文与文献篮探索器** | `/papers` | `g e` | 聚合 arXiv 前沿论文与 GitHub 开源代码仓库，文献篮支持 **Overleaf `.bib` + LaTeX `booktabs` 三线表 + Zotero `.ris`** 一键导出 |
| **模型帕累托与比武台** | `/benchmarks` | `g b` | **22 模型帕累托前沿**（零重叠散点）+ **六维雷达比武台** + **Prompt Cache 月度 API 账单模拟器** + 本地 GPU 显存匹配器 |
| **架构对决矩阵** | `/compare` | `g m` | **`2×4=8` 横向架构/模型对决矩阵** + **LaTeX `booktabs` 三线表** 与可分享决策报告 |
| **论文拆解与顶会审稿台** | `/deconstruct` | `g x` | **0ms 本地反 Slop 段落热力图** + **NeurIPS/ICLR 五维顶会审稿评分卡** + **Rebuttal 行动清单** + **4 视角只读 SSE 论文审稿** |

### ③ 知识图谱、词典与认证学习

| 模块 | 路由 | 快捷键 | v6 终态核心特性 |
| --- | --- | --- | --- |
| **神经知识星图** | `/constellation` | `g c` | 全站文章/热点/课程关系星轨图，支持 **BFS 知识寻路**、**`1-Hop/2-Hop` 邻域聚焦**、**下一跳前沿推荐**、56 讲打卡与高清 PNG 导出 |
| **AI 技术雷达与 ADR** | `/radar` | `g t` | 2026 四象限技术雷达与范式演进河流图 + **团队 AI 技术栈组合评估器**与 **ADR `.md` 导出** |
| **六大通关路线图** | `/roadmaps` | `g k` | **6 大路线图 161 节点** + **DAG 先修高亮** + **周度冲刺排期** + 一键导出 **`.ics` 学习日历** |
| **9 部数字技术专著书架** | `/collections` | `g z` | 自动整编 4 部原创硬核专著 + 5 条教学专栏（56 讲），配备 **实时进度环** 与 **自包含离线 `.html` 电子书编译** |

### ④ 科研工作台、Prompt 5.0 与认证考试

| 模块 | 路由 | 快捷键 | v6 终态核心特性 |
| --- | --- | --- | --- |
| **个人科研工作台** | `/workspace` | `g y` | 第二大脑总控，支持 **数字学术护照 `devlog-research-os-passport.json`** 导出与跨设备无损合并（含校验摘要） |
| **Prompt 工作台 5.0** | `/prompts` | `g p` | 变量自动填槽、**`{{prev_output}}` 多步链式执行**、**双流 A/B 盲测**、**5 维 Linter**、一键编译为 **`SKILL.md` / Cursor `.mdc` / `AGENTS.md` / `mcp-prompt.json`**、SSE 实验室与双 AI 联动 |
| **间隔重复闪卡与认证统考** | `/deck` | `g d` | SM-2 复习队列 + 10 题抽考 + **`/deck?mode=exam` 五大 AI 系统教学专栏 12 题限时通关认证统考** + **`2× Retina PNG / 矢量 SVG` 防伪赛博学术荣誉证书（`DL-2026-XXXX`）** |
| **定制 RSS / OPML** | `/digest` | `g s` | 高信噪比主题订阅生成器，实时输出 `/feed/custom.{xml,json}`、Webhook 配置与标准 OPML |

### ⑤ 生态中枢、词典血缘与透明治理（其余 4 大研究模块）

| 模块 | 路由 | 快捷键 | v6 终态核心特性 |
| --- | --- | --- | --- |
| **透明观测台** | `/observatory` | `g o` | **HTTP `304` 实时基准台**、SAG2 语料分布、反 Slop 质量雷达与 `<35ms` FTS5 延迟探针 |
| **80 词条概念血缘词典** | `/glossary` | `g w` | **80 词条硬核概念血缘词典** + **`ConceptGlossaryPopover`**（前置基石 ➔ 当前 ➔ 进阶变体浮层内零跳出连跳 + **一键锻造 SM-2 闪卡** + 分领域公式速查手册 `.md` + 结合当前文章追问小魄罗） |
| **AI 工程精读周刊** | `/briefings` | `g n` | 自动策展的 Import-AI 风格每周工程精读刊期与深度导读归档 |
| **关于与系统架构展厅** | `/about` | `g j` | DevLog 设计宣言、全栈拓扑与实时系统架构能力展厅 |

## 📖 文章阅读器、代码块与思维脑图全链路打通

- **一键展开 24 节点贝塞尔 SVG 逻辑脑图**：文章目录支持一键打开交互式 SVG 脑图弹窗，并导出 **`.opml` / Markmap** 或跳入 `/studio` 继续编辑；
- **代码块直通 `/lab` 沙箱**：全站文章与热点的 Python/JS 代码块配备一键复制、脚本下载与直通 `/lab?share=...` 沙箱运行按钮；
- **服务端 Mermaid 交互工具条**：`render_markdown.mjs` 安全透传 `data-mermaid-source`，前端水合后支持缩放预览、导出 SVG 及一键带源码跳入 `/studio` 二创；
- **沉浸阅读与防遮挡体验**：`MediaLightbox` 图片/图表缩放拖拽灯箱、可排序 CSV 导出表格、代码折叠、30s AI 导读、划线引用工具条、反应信号洞察与页脚防悬浮球遮挡留白；
- **兼容路由自动重定向**：`/hotspots/series`、`/articles/series`、`/series`、`/monographs` 平滑重定向至 `/collections`；`/exam`、`/quiz` 平滑重定向至 `/deck`。

## ⌨️ 24 组快捷键、`Cmd+K` 瞬时概念卡与离线 PWA

- **24 组 `g`-chord 导航键**：按 `g` 后接单字母瞬移至全站核心模块（`h/a/r/c/l/m/d/p/f/o/s/t/x/w/k/b/u/e/v/z/y/i/n/j`），随时按 `?` 呼出快捷键 HUD；
- **统一命令面板（`Cmd/Ctrl + K`）**：直查 `GET /api/v1/search`（`<35ms` 专名零误判 SAG2 FTS5 + `mtime_ns` ETag `304`），内置 **0.2ms 本地瞬时概念卡**；
- **Network-First 智能 PWA 与离线飞行阅读仓**：按 `o` 打开离线阅读仓（`devlog-offline-vault-v1`）；`sw.js` 对导航与公开只读 JSON 采用 Network-First，对 `/assets/*` 采用 Cache-First（严防 HTML 回退污染并跳过非 GET、鉴权、管理后台与 SSE）。

## 🔥 Anti-Slop v4 循证产文管线与 840+ 篇内容翻新

独立低优容器 `qianxi-hotspot-worker` 按北京时间（CST）槽位并发运行 `LangGraph` 编辑闭环，并已完成 **600+ 篇存量热点外科手术式重写（总翻新 840+ 篇，覆盖全站 1,266+ 热点 66%+）**：

- **数据提取与防碎列（`paper_tools.py`）**：抽取论文真表、防竖线碎列转义、自动提取官方代码仓库并强化权威检索排序；
- **蓝图配额与确定性自愈（`planner.py` / `writer.py` / `quality_gates.py`）**：蓝图级分配图表与代码配额、Mermaid 括号自动修复、公式与表格确定性自愈、2026 扩展版反八股词频熔断（`≥85` 分准出，满轮 75–84 分入 `polish_pending` 待精修池）；
- **4 层参考资料消毒（`lock_and_queue.py`）**：拦截 `curriculum://` 等非 HTTP 合成链接并转义嵌套括号；
- **5 条教学专栏矩阵（共 56 讲）**：`embodied-zero-to-vla`（12 讲）、`agent-engineering`（12 讲）、`llm-arch-inference`（11 讲）、`rl-post-training`（11 讲）、`multimodal-world-models`（10 讲）。

## 🧠 100% 物理只读双端多模态 AI 助手与开放协议

- **前台小魄罗（`DesktopPet`）+ 后台只读沙箱工作台（`/admin/ai-agent`）**：共享 Agentic-SAG2（`arXiv:2610.22588v2` + 硬锁原生 `jev-1.13-free`）、折叠思考总胶囊、深度思考/联网双开关、**500K 上下文占用仪**、`PaddleOCR-VL-1.8` 图片/PDF 解析与硅基流动双免费 ASR 语音输入；登录双向同步、匿名 24h 物理清理；
- **AI-Native 开放协议（100% Weak ETag `304` 零拷贝缓存）**：根路径与 `/api/v1/feeds/*` 暴露 `/llms.txt`、`/llms-full.txt`、`/api/v1/feeds/ai-manifest.json`、`/rss.xml`、`/atom.xml`、`/feed.xml`、`/feed.json`、`/feed/custom.{xml,json}` 与 `/sitemap.xml`；
- **移动端 390px 与工程守卫**：`<768px` 固定 5 Tab 底部导航栏 + 顶栏小魄罗入口；全站受 **双 TypeScript AST 静态防线**（61 页 React #310 零早返回后 Hook + 全仓 0 原生 `alert()`）与 **1,180+ 项自动化测试** 保护。

## 相关链接

线上体验：<https://blog.qianxi7988.me> · [AI 架构](/ai-architecture) · [开发历程](/history) · [部署指南](/deploy)
