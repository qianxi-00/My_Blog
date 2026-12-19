# 开发历程

这个项目不是一次性设计出来的——每一代架构升级都被真实事故、瓶颈与体验痛点倒逼而成。下面按时间线记录从早期安全夯实到 **DevLog v6 Research OS 终态（Wave 1 ~ Wave 22）** 的完整演进史。

## 事故驱动的安全底线（2026-09）

**XSS 事故**：Markdown 渲染组件历史上默认允许原始 HTML 且缺少消毒，匿名评论中的 `<img onerror=...>` 曾在管理员浏览文章时执行并窃取 JWT。

修复直接固化为全站红线：

- 渲染器默认 `allowHtml=false`，仅作者原创正文在白名单消毒后允许受控富媒体；
- 评论、论坛、AI 聊天、Prompt 等一切用户与模型生成内容，一律禁原始 HTML 并经 `rehype-sanitize` 消毒。

## 静默 Bug 引出的契约测试与 CI/CD（2026-09 ~ 2026-10）

早期为后台助手编写 REST 封装技能时，连续踩中三个**不抛异常、只是结果不对**的静默 Bug。随后建立两项长期工程资产：

1. **零依赖契约自检进 CI**：将安全与接口契约写入 `backend/scripts/selfcheck_skills.py`，每次 `push` 必跑；
2. **GitHub Actions 自动发布**：淘汰手工构建上传，做到「检查失败炸在部署前，健康检查不过自动回滚」；前端构建彻底移出低内存宿主机（`<生产服务器>`），确立**服务器零构建红线**。

同月通过删表重启对照实验修复了 `create_all` 挂在 `DEBUG` 下的隐患，并上线真 SSE 单通道、QA 一级精确缓存与证据警示门。

## 首屏性能攻坚与 Cloudflare 代理（2026-11）

实测首屏传输 1,871KB、跨境直连 TTFB 超 11 秒后，连续实施三轮优化：移除运行时 Tailwind CDN 与阻塞字体源（首屏传输压缩 **72%** 至 524KB）、接入 Cloudflare 橙云代理与 `real_ip`（`CF-Connecting-IP`）、上线启动动画 / 防闪白 / 统一骨架屏与 `prefers-reduced-motion` 无障碍总闸。

## 高产档流水线进化：从 42 篇/日到 v2 50 篇/日与 5 条教学专栏（2026-12-04 ~ 2026-12-15）

1. **高产档闭环上线（12-04 ~ 12-11）**：建立 arXiv 选题库 `hotspot_topic_bank` + 任务队列 `hotspot_gen_jobs` + 多并发 `hotspot_worker`，修复容器 UTC 对比宿主 CST 槽位导致晚 8 小时触发的时区坑，跑通日产 42 篇闭环。
2. **v2 50 篇/日 Agentic 编辑提质（12-15）**：网关升级至 `magpie` `group/blog-main`（`DeepSeek-V4.1-1214`）；引入 Gate 0 价值复核、反八股多叙事蓝图、双擎零模型费联网检索（AnySearch 双 Key + DeepSeek `/v1/tools/{search,fetch}`）、一期 **5 条教学专栏（56 讲）**、4 层参考消毒与 `MediaLightbox` 放大灯箱，并将写稿池拆为独立低优容器 `qianxi-hotspot-worker`。

## 终极安全转向：100% 物理只读 Agentic-SAG2 沙箱（2026-12-15）

随着站内热点突破 1,040 篇，历史遗留的写库技能与 `execute_sql` 成为最大风险源。我们在 2026-12-15 做出彻底断舍离：

- **永久删除写库能力**：物理删除 `execute_sql.py`、`call_api.py` 与全部写业务技能；
- **独立 4 层物理只读沙箱**：基于 `Claude Agent SDK` 构建 `qianxi-agent-sandbox`（`--read-only` + `--cap-drop=ALL` + `uid=10001` + `:ro` 脱敏语料卷 + `?mode=ro` + `PreToolUse` 白名单钩子）；
- **Agentic-SAG2 零向量多跳检索引擎**：落地 `arXiv:2610.22588v2`（SQLite FTS5/BM25 + 原生硬锁 `jev-1.13-free` + 共现桥接词多跳超图）。

## Admin v3、双端多模态进化与知识档案馆（2026-12-15）

统一重塑 15+ 后台页面与双端个人中心为 Linear/Vercel 极简风；双端 AI 共享折叠思考总胶囊、深度思考/联网双开关、实时 **500K 上下文仪**、`PaddleOCR-VL-1.8` 图片/PDF 解析与硅基流动双免费 ASR 语音输入；上线登录双向同步与匿名 24h 物理清除，并将 `/archives` 进化为 6 域知识档案馆 + 365 天创作热力图。

## DevLog v5：提示词工作台、实时增量倒排与 390px 移动端重塑（2026-12-15）

- **Prompt 工作台 × 双 AI 联动**：重构 `/prompts` 与 `/prompts/:id`，补全服务端检索/排序与聚合统计，上线变量自动填槽、只读 SSE 实验室与 AI 一键润色，打通 `poro-ask` 与 `/admin/ai-agent?prefill=`；
- **跨进程锁实时增量 SAG2 + 统一 BM25 搜索**：全站写入口接入 `sync_hook.py` 与 `.sag2_write.lock`（`fcntl.flock`），维持 `PRAGMA journal_mode=DELETE` 与 `a+rX`，每日 `03:45` 对账压紧；新增 `GET /api/v1/search` 将命令面板 4 路并发合为 1 次倒排请求；
- **移动端 390px 与流畅度加速**：上线 5 Tab 底部导航栏与顶栏小魄罗按钮消除浮球遮挡，落地 `.cv-auto` 与论坛列表缓存复合索引，并新增 DeepSeek 风格 5 档 AI 会话时间分组与批量删除。

## DevLog v6 Research OS 二十二波次全景演进（Wave 1 ~ Wave 22，2026-12）

在 v5 基石之上，通过 **二十二个并行工程波次（Wave 1 ~ Wave 22）** 全面升级，将项目锻造为 **个人 AI 研究操作系统（Research OS）** 终态，并同步完成 **600+ 篇存量热点外科手术式重写（总翻新 840+ 篇，覆盖全站 66%+）**：

| 波次 | 主题 | 核心里程碑 |
| --- | --- | --- |
| **Wave 1** | 渲染与排版攻坚 | 修复 frontmatter 泄露、KaTeX 报错与滚动条异常、TOC 去重与详情页阅读体验打磨 |
| **Wave 2** | Linear 编辑风与社区重构 | 邮箱 OTP 鉴权、混合社区论坛、流水线监控台、AIHOT 聚合中枢与全站 RSS/Atom/JSON/Sitemap/`llms.txt` 开放协议 |
| **Wave 3** | 星图、观测台与互动层 | 上线神经知识星图（`/constellation`）与 56 讲打卡、透明观测台（`/observatory`）、极客表情反应、划线引用条与 30s TL;DR 卡片 |
| **Wave 4** | 实验室、竞技场与 Anti-Slop | 上线浏览器端实验室（`/lab`，Web Worker JS + 按需 Pyodide WASM）、Prompt A/B 竞技场、Anti-Slop v3 循证产文与后台质量雷达 |
| **Wave 5** | 对比、闪卡、PWA 与常数级 ORM | 上线架构对决（`/compare`）、SM-2 闪卡（`/deck`）、定制 RSS（`/digest`）、Network-First PWA 与离线仓；消除 `selectin` 锁定 **`O(1)` `≤4` SQL** |
| **Wave 6** | 雷达、拆解台、词典与瘦身 | 上线技术雷达（`/radar`）、论文拆解台（`/deconstruct`）、概念词典（`/glossary`）、Retina 海报；三大重型容器拆解瘦身（`<450` / `<450` / `<400` 行） |
| **Wave 7** | 帕累托榜、路线图与 8192 LRU | 上线 2026 模型帕累托榜（`/benchmarks`）、六大路线图与 `.ics`（`/roadmaps`）、Mermaid/KaTeX 工坊（`/studio`）、`Cmd+K` 0.2ms 概念卡；限流升级 **`MAX_BUCKETS = 8192` LRU** |
| **Wave 8** | 论文库、集群计算器与专著书架 | 上线论文探索器（`/papers`）、ZeRO+Muon/NCCL/SAG2 TCO 计算器（`/calculators`）、9 部数字技术专著书架（`/collections`）与 `chat_lab_service` 抽离 |
| **Wave 9** | 20 模块统一壳、16 宫格与显微镜 | 上线科研工作台（`/workspace`）、LLM 显微镜（`/inspector`）、精读周刊（`/briefings`）、架构展厅（`/about`）；首页重构为 **4×4=16 可折叠对称矩阵** |
| **Wave 10** | 深度能力与首轮文档升级 | 推进 `.bib` 综述篮、`/lab` 12 大仿真、`/deck` 闯关测验、小魄罗路由感知追问、后台静态缓存同步控制台与全仓文档重构 |
| **Wave 11** | Prompt 链、8 矩阵与在线并发计算 | `/prompts` **`{{prev_output}}` 多步链式执行**、`/inspector` **Causal·MLA 注意力热力图**、`/calculators` vLLM 并发与盈亏平衡、`/compare` **`2×4=8` 矩阵**与分面搜索 |
| **Wave 12** | PyTorch 双生、BFS 星图与审稿 Diff | `/studio` **12 模板 + PyTorch 公式双生**、`/constellation` **BFS 知识寻路**、`/deconstruct` 审稿 Diff、`/roadmaps` 掌握度追踪与 404 智能恢复 |
| **Wave 13** | 80 词条词典、22 模型比武与 ADR | `/glossary` 扩容至 **80 词条**、`/benchmarks` **22 模型帕累托 + 六维雷达比武台 + Prompt Cache 月度账单模拟器**、`/radar` **团队技术栈 ADR 评估器**与首批 ETag 化 |
| **Wave 14** | 认证统考、LRU 保险箱与零 `alert()` | `/deck?mode=exam` **五大专栏 12 题限时统考 + `DL-2026-XXXX` 防伪证书**、`/lab` & `/studio` 本地 LRU 保险箱与 `?share=` 直链、`.bib`/`.ris`/`booktabs` 导出、全仓 **0 原生 `alert()` 守卫** |
| **Wave 15** | PD 分离、量化损益与离线电子书 | `/calculators` **Prefill-Decode 分离与全精度量化损益**、`/inspector` **FP8·BF16 位级翻转 + PagedAttention·Radix + MTP·EAGLE 投机解码**、`/collections` **离线 `.html` 电子书编译**、`/workspace` 学术护照、公开接口 ETag 扫荡 |
| **Wave 16** | Prompt 编译器与 DAG 周度排期 | `/prompts` **5 维 Linter 与 `SKILL.md`/`.mdc`/`AGENTS.md`/`mcp-prompt.json` 编译器**、`/roadmaps` **161 节点 DAG 先修高亮与周度冲刺排期**、`/constellation` `1-Hop/2-Hop` 邻域聚焦、`/papers` & `/compare` ETag |
| **Wave 17** | 全站 304 缓存与流水线图表面板 | 开放协议与基准/路线图 **Weak ETag `304` 全覆盖**、`pipeline_charts` 图表面板、定制 RSS Webhook、`/archives` 深度分析与规范路由统一 |
| **Wave 18** | AI-Native 协议与学术引用生态 | 新增 **`/llms-full.txt`** 与 **`/api/v1/feeds/ai-manifest.json`**（100% `304` 零拷贝缓存）、预渲染模块化、CSL/RIS 引用生态、交互 Mermaid 增强与文章编辑器 HUD |
| **Wave 19** | 纵深安全不变量与预渲染 Mermaid | **Anti-Slop v4 流水线模块化拆分**（`harness.py` / `quality_gates.py`）、OpenAPI 安全不变量单测、Nginx/FastAPI 双层安全头、预渲染透传 `data-mermaid-source` 与 404 模糊导航 |
| **Wave 20** | 24 节点 SVG 脑图与血缘浮层 | 文章目录一键展开 **24 节点贝塞尔 SVG 逻辑脑图**（`.opml`/Markmap）、`ConceptGlossaryPopover` **零跳出概念血缘连跳 + SM-2 闪卡锻造**、Peer-Review 3.0 评论与 `writer`/`planner` v4 |
| **Wave 21** | 代码块直通沙箱与专名 FTS5 加固 | 全站 Python/JS 代码块一键送入 `/lab?share=...` 沙箱、SAG2 FTS5 **连字符/arXiv 冒号专名零误判 + 多跳容错**、`paper_tools` 防碎列与官方代码仓提取、专栏直通统考 CTA、页脚 80px 防遮挡 |
| **Wave 22** | v6 终态立传与终极 CI 守卫 | 补齐 `/hotspots/series` → `/collections` 与 `/exam` → `/deck` 路由重定向、密码熵值安全仪与通知铃快筛、`verify_articles.py` `?mode=ro` 遥测、**首页 `4×4=16` 与首屏懒加载终极守卫**、**600+ 篇存量深度重写（总翻新 840+ 篇，66%+）**、同步 `README.md` 与整套 VitePress 官方文档站 |

**DevLog v6 终态核心基准**：`<35ms` 专名零误判 SAG2 FTS5 · **公开 API 与 AI-Native 开放协议 100% Weak ETag `304` 零拷贝缓存** · **4 层物理只读沙箱** · **6/6 边缘安全头（兼容 Pyodide CSP）** · **双 AST 静态防线（61 页 Hook + 0 `alert()`）** · **1,180+ 项前后端自动化测试全绿** · **840+ 篇存量热点翻新（66%+）**。

## 贯穿始终的三条工程纪律

1. **安全靠物理边界，不靠口头约束**：从默认禁 HTML 到 4 层物理只读沙箱、6/6 安全响应头与双 AST 静态守卫，把安全写进容器、文件系统与 CI 断言。
2. **证据优先、契约挡人肉**：性能行预算、ORM 查询数、LRU 淘汰、ETag `304` 与零写库红线全部固化为自动化门禁，没有真实命令输出就不算完成。
3. **失败要能自己回家**：后端与沙箱双容器自检切换 + 自动回滚、前端 Runner 零服务器构建 + 保留 3 天旧 chunk + SEO 壳同步——让故障止步于部署前，线上始终稳态运行。
