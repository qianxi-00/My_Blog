# 开发历程

这个项目不是一次性设计出来的——每一代架构升级都被真实事故、瓶颈与体验痛点倒逼而成。下面按时间线记录从早期夯实到 v5 全面进化的关键节点。

## 事故驱动的安全底线（2026-09）

**XSS 事故**：Markdown 渲染组件历史上默认允许原始 HTML 且缺少消毒，匿名评论中的 `<img onerror=...>` 曾在管理员浏览文章时执行并窃取 JWT。

修复直接固化为全站红线：

- 渲染器默认 `allowHtml=false`，仅作者原创正文在白名单消毒后允许受控富媒体；
- 评论、论坛、AI 聊天、Prompt 等一切用户与模型生成内容，一律禁原始 HTML 并经 `rehype-sanitize` 消毒。

## 静默 Bug 引出的契约测试与 CI/CD（2026-09 ~ 2026-10）

早期为后台助手编写 REST 封装技能时，曾连续踩中三个**不抛异常、只是结果不对**的静默 Bug（如路由声明 `search` 而技能传 `keyword`，被 FastAPI 静默忽略导致搜索永远返回全量）。随后项目建立了两项长期工程资产：

1. **零依赖契约自检进 CI**：将安全与接口契约写入 `backend/scripts/selfcheck_skills.py`，每次 `push` 必跑；
2. **GitHub Actions 自动发布**：淘汰手工构建上传，做到「检查失败炸在部署前，健康检查不过自动回滚」；前端构建彻底移出低内存宿主机，确立**服务器零构建红线**。

同月通过一次删表重启对照实验，发现 `create_all` 挂在 `DEBUG` 下导致新表在生产建不出的基建缝隙，将其迁移到无条件幂等启动流程，并上线了真 SSE 单通道、QA 一级精确缓存（同题 50s → 0s）与证据警示门。

## 首屏性能攻坚与 Cloudflare 代理（2026-11）

实测首屏传输 1,871KB、跨境直连 TTFB 超 11 秒后，连续实施三轮优化：

- **Tailwind 构建期编译 & 去外部阻塞源**：移除运行时 CDN JIT 与阻塞 Google Fonts，改用系统字体栈并精简公开文章接口响应体，首屏传输压缩 **72%**（1,871KB → 524KB）；
- **接入 Cloudflare 橙云代理**：清理遗留 Worker 路由、nginx 配置 `real_ip`（`CF-Connecting-IP`）还原真实访客 IP、为 `/data/*` 配置 5 分钟边缘缓存；
- **启动动画、防闪白与骨架屏**：内联 Boot Splash 与暗色主题引导脚本，全站替换纯文字加载态为统一骨架屏，并接入 `prefers-reduced-motion` 无障碍总闸。

## 高产档流水线进化：从 42 篇/日到 v2 50 篇/日与 5 条教学专栏（2026-12-04 ~ 2026-12-15）

1. **高产档闭环上线（12-04 ~ 12-11）**：建立 arXiv 选题库 `hotspot_topic_bank` + 任务队列 `hotspot_gen_jobs` + 4 并发 `hotspot_worker`，修复容器 UTC 对比宿主 CST 槽位导致晚 8 小时触发的时区坑，引入论文原图抓取与无图自绘 SVG 兜底，跑通日产 42 篇自动闭环。
2. **v2 50 篇/日 Agentic 编辑提质（12-15）**：
   - 全站模型网关升级至 `magpie` `group/blog-main`（13 个 WorkBuddy 账号轮询 `DeepSeek-V4.1-1214`）；
   - 引入 **Gate 0 价值复核**、反八股多叙事蓝图、`BULK_PROFILE` 提质（过线 85 分、字数底线 4,800 / 目标 5,800、满轮 75–84 分自动进入 `polish_pending` 待精修池）；
   - 接入 **AnySearch 双 Key + DeepSeek `/v1/tools/{search,fetch}` 双擎零模型费联网检索**（硬白名单杜绝误调对话模型）；
   - 上线一期 **5 条结构化 AI 教学专栏（共 56 讲）**（具身智能从零入门、Agent 工程、大模型架构与推理、RL 与后训练、多模态与世界模型）；
   - 补齐 **参考资料 4 层消毒**（拦截 `curriculum://` 等非 HTTP 合成链接并转义嵌套括号）、文章图片与 Mermaid **放大灯箱（`MediaLightbox`）**，以及前端部署自动同步静态 SEO HTML 壳资源 hash 标签，并将写稿工作池拆出为独立低优容器 `qianxi-hotspot-worker`。

## 终极安全转向：废除写库技能，迈向 100% 物理只读 Agentic-SAG2 沙箱（2026-12-15）

随着站内热点突破 1,040 篇、内容运营进入高自动化阶段，历史上给后台 AI 开放 54/55 个业务写入技能与 `execute_sql` 的做法成为最大安全隐患——任何提示词注入或幻觉误判都可能造成不可逆数据损毁。

我们在 2026-12-15 做出彻底的架构断舍离：

- **永久删除写库能力**：物理删除 `execute_sql.py`、`call_api.py` 与全部写业务技能，全站 AI 永久回归 **100% 只读**；
- **独立 4 层物理只读沙箱**：基于 `Claude Agent SDK` 构建独立容器 `qianxi-agent-sandbox`（`--read-only` + `--cap-drop=ALL` + `uid=10001` + `:ro` 脱敏语料卷 + `?mode=ro` + `PreToolUse` 白名单钩子），零业务密钥、绝不挂载主库 `blog.db`；
- **Agentic-SAG2 零向量多跳检索引擎**：工程化落地 `arXiv:2610.22588v2`（SQLite FTS5/BM25 + 原生硬锁 `jev-1.13-free` 决策模型 + 共现桥接词多跳超图），前后台共用一套可解释、零向量库维护成本的脱敏知识库；
- **CI 自检全面升级**：`selfcheck_skills.py` 升级为 12 项零写库与只读沙箱安全红线契约，防止未来任何提交偷偷恢复写权限。

## Admin v3 极简重塑、双端多模态进化与知识档案馆（2026-12-15）

在只读安全基石之上，同步完成全站体验与 AI 交互的代际升级：

- **Linear/Vercel 极简管理后台 v3 & 双端个人中心**：统一重塑 15+ 后台页面与 `/user`、`/admin/profile` 双端个人中心，全面采用 `BrowserRouter` 洁净路径与亮/暗双色对齐；
- **双端现代多模态 AI 助手**：前台小魄罗与后台 `/admin/ai-agent` 共享折叠「检索与思考链路总胶囊」与单条消息折叠、深度思考 / 联网搜索双开关、实时 **500K 上下文占用仪**、百度 **`PaddleOCR-VL-1.8`** 图片/PDF 解析、硅基流动免费双 ASR（`XingChenGSR-V1.0` → `SenseVoiceSmall`）麦克风语音输入；建立**登录用户跨设备永久双向同步**（含管理员前台对话同步后台续聊、社区用户对话后台只读审计）与**未登录访客 24 小时物理清除**；
- **前台 `/archives` 进化为知识档案馆**：整合 6 大全站知识域、类 GitHub 365 天创作活跃热力图、全归档即时搜索与「手气不错」随机漫游。

## DevLog v5：提示词工作台 × 双 AI 联动、实时增量倒排索引与 390px 移动端重塑（2026-12-15）

围绕日常高频使用的最后一公里痛点，v5 一次收口四条工程主线：

- **Prompt 提示词工作台 × 双 AI 深度联动**：以 Linear/Vercel 亮暗双色极简风重构 `/prompts` 与 `/prompts/:id`（清除原生 `alert()` 与旧渐变样式）；修复 `GET /api/v1/prompts` 长期忽略 `search`/`sort` 的历史缺口并补齐全库聚合统计 `GET /api/v1/prompts/public-stats`；新增模板变量自动识别填槽引擎（`【变量】`/`{{变量}}`/`[变量]`/`{变量}`）、100% 只读 SSE 流式实验室（`/api/v1/chat/prompt-lab/stream`）与 AI 一键润色（`/api/v1/chat/prompt-optimize/stream`），并打通云端书签收藏及「带入小魄罗（`poro-ask`）/ 送入后台只读工作台（`/admin/ai-agent?prefill=`）」双 AI 闭环；
- **跨进程锁实时增量倒排索引 + 统一 BM25 搜索**：在文章、热点（含独立容器 `qianxi-hotspot-worker` 发文节点）、提示词与公开论坛的全量写入口接入 `sync_hook.py`，通过 `/data/sag2/.sag2_write.lock`（`fcntl.flock`）串行写入 `sag2_corpus.db` 并持续维持 `PRAGMA journal_mode=DELETE` 与 `a+rX` 只读权限，配每日 `03:45` `sag2-reconcile` 对账优化；新增单请求倒排检索端点 `GET /api/v1/search`，将 `CommandPalette` 的 4 并发 `LIKE` 合并为 1 次 BM25 检索；
- **移动端 390px 深度重塑与全站丝滑加速**：新增 5 Tab 底部导航栏（`MobileBottomNav`，适配 iOS 安全区）并在移动端以顶栏小魄罗按钮替代左下角浮球彻底消除遮挡；完成全站核心公开页与后台高频页 390px 零横向溢出适配，落地 `.cv-auto` 长列表渲染优化、移除页面切换全屏模糊瓶颈、懒加载小魄罗 Markdown 渲染器、路由悬停预取以及论坛列表缓存与复合索引 `ix_forum_threads_public_list`；
- **AI 会话时间分组与批量治理**：双端 AI 会话上线 DeepSeek 风格 5 档时间分组（`今天 / 近 7 天 / 近一个月 / 近一年 / 更早`）、时间筛选及按勾选/按组/空会话批量删除，并修复 `/archives` 懒加载板块边界问题。

## 贯穿始终的三条工程纪律

1. **安全靠物理边界，不靠口头约束**：从默认禁 HTML 到 4 层物理只读沙箱（`--read-only` + `:ro` + `?mode=ro` + `PreToolUse`），把安全写进容器、文件系统与 CI 断言，而不是指望提示词自觉。
2. **证据优先、契约挡人肉**：每个架构参数都来自实测，每条红线都固化为自动测试（`selfcheck_skills.py`、`pytest`、`tsc`、`verify_articles.py`），没有真实命令输出就不算完成。
3. **失败要能自己回家**：后端与沙箱双容器自检切换 + 自动回滚、前端 Runner 零服务器构建 + 保留 3 天旧 chunk + SEO 壳同步——让故障止步于部署前，线上始终稳态运行。
