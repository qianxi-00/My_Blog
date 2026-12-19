# 开发历程

这个项目不是一次性设计出来的——每一代架构升级都被真实事故、瓶颈与体验痛点倒逼而成。下面按时间线记录从早期安全夯实到 **DevLog v6 Research OS** 的完整演进史。

## 事故驱动的安全底线（2026-09）

**XSS 事故**：Markdown 渲染组件历史上默认允许原始 HTML 且缺少消毒，匿名评论中的 `<img onerror=...>` 曾在管理员浏览文章时执行并窃取 JWT。

修复直接固化为全站红线：

- 渲染器默认 `allowHtml=false`，仅作者原创正文在白名单消毒后允许受控富媒体；
- 评论、论坛、AI 聊天、Prompt 等一切用户与模型生成内容，一律禁原始 HTML 并经 `rehype-sanitize` 消毒。

## 静默 Bug 引出的契约测试与 CI/CD（2026-09 ~ 2026-10）

早期为后台助手编写 REST 封装技能时，连续踩中三个**不抛异常、只是结果不对**的静默 Bug（如路由声明 `search` 而技能传 `keyword`，被 FastAPI 静默忽略）。随后建立两项长期工程资产：

1. **零依赖契约自检进 CI**：将安全与接口契约写入 `backend/scripts/selfcheck_skills.py`，每次 `push` 必跑；
2. **GitHub Actions 自动发布**：淘汰手工构建上传，做到「检查失败炸在部署前，健康检查不过自动回滚」；前端构建彻底移出低内存宿主机，确立**服务器零构建红线**。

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

## DevLog v6 Research OS 大演进（Wave 1 ~ Wave 10，2026-12）

在 v5 稳固基石之上，通过 **十大波次（Wave 1 ~ Wave 10）** 并行工程战役，项目完成从「技术博客」到 **个人 AI 研究操作系统（Research OS）** 的代际跃迁：

| 波次 | 主题 | 核心里程碑 |
| --- | --- | --- |
| **Wave 1** | 渲染与排版攻坚 | 修复 frontmatter 泄露、KaTeX 报错与滚动条异常、TOC 去重与详情页阅读体验打磨 |
| **Wave 2** | Linear 编辑风与社区重构 | 邮箱 OTP 鉴权、混合社区论坛、流水线监控台、AIHOT 聚合中枢与全站 RSS/Atom/JSON/Sitemap/`llms.txt` 开放协议 |
| **Wave 3** | 星图、观测台与互动层 | 上线神经知识星图（`/constellation`）与 56 讲打卡、透明观测台（`/observatory`）、极客表情反应、划线引用条与 30s TL;DR 卡片 |
| **Wave 4** | 实验室、竞技场与 Anti-Slop | 上线浏览器端算法/显存实验室（`/lab`，Web Worker JS + 按需 Pyodide WASM）、Prompt A/B 竞技场与 SDK 代码生成、Anti-Slop v3 循证产文与后台质量雷达 |
| **Wave 5** | 对比、闪卡、PWA 与常数级 ORM | 上线架构对决（`/compare`）、SM-2 间隔重复闪卡（`/deck`）、定制 RSS（`/digest`）、Network-First 智能 PWA 与离线飞行阅读仓、`g`-chord 快捷键壳；后端消除 `selectin` N+1 锁定 **`O(1)` `≤4` SQL** |
| **Wave 6** | 雷达、拆解台、词典与瘦身 | 上线 AI 技术雷达（`/radar`）、0ms 反 Slop 体检 + 四棱镜论文拆解台（`/deconstruct`）、66+ 术语概念词典与行内透镜（`/glossary`）、Retina 分享海报与动态 SEO；三大重型容器完成模块化拆解（`<450` / `<450` / `<400` 行测试锁定） |
| **Wave 7** | 帕累托榜、路线图与 8192 LRU | 上线大模型帕累托与显卡匹配器（`/benchmarks`）、六大通关路线图与 `.ics` 课表（`/roadmaps`）、Mermaid/KaTeX 工坊（`/studio`）、`Cmd+K` 0.2ms 瞬时概念卡、打印 PDF 与 WCAG 焦点增强；限流器加固为 **`MAX_BUCKETS = 8192` LRU** 并拆分 `admin_ops`/`forum` 服务 |
| **Wave 8** | 论文库、集群计算器与专著书架 | 上线论文与代码探索器（`/papers`）、分布式训练/NCCL/SAG2 vs HNSW TCO 系统计算器（`/calculators`）、9 部数字技术专著书架（`/collections`）、热点实时阅读仪表盘与 `chat_lab_service` 抽离 |
| **Wave 9** | 20 模块统一壳、16 宫格与显微镜 | 上线个人科研工作台（`/workspace`）、LLM 内部机制显微镜（`/inspector`）、AI 工程精读周刊（`/briefings`）与系统架构展厅（`/about`）；首页重构为 **4×4=16 满格可折叠生态矩阵**、散点防重叠与 PNG 导出、`prompts` 缓存/ETag 提速与 `users` 级联清理 |
| **Wave 10** | 深度能力与文档升华 | 推进 `.bib` 综述篮、`/lab` 扩展至 12 大仿真、`/deck` 闯关测验与词典联动、小魄罗路由感知追问、后台一键静态缓存同步控制台，以及全面重写 `README.md`、`backend/README.md`、`frontend/README.md` 与整套 VitePress 技术文档（清理全部历史脚手架残留） |

**v6 收官关键基准**：冷查 `<35ms` 单次扫描 SAG2 FTS5 · **6/6 安全响应头（含 CSP）** · 24 组 `g`-chord 快捷键 · 三大历史前端上帝文件清零 `<450` 行 · **400+ 自动化测试门禁**（29 个后端 `pytest` + 33 个前端 `vitest` + 只读安全契约）。

## 贯穿始终的三条工程纪律

1. **安全靠物理边界，不靠口头约束**：从默认禁 HTML 到 4 层物理只读沙箱与 6/6 安全响应头，把安全写进容器、文件系统与 CI 断言。
2. **证据优先、契约挡人肉**：性能行预算、ORM 查询数、LRU 淘汰与零写库红线全部固化为自动化门禁，没有真实命令输出就不算完成。
3. **失败要能自己回家**：后端与沙箱双容器自检切换 + 自动回滚、前端 Runner 零服务器构建 + 保留 3 天旧 chunk + SEO 壳同步——让故障止步于部署前，线上始终稳态运行。
