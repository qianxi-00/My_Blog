# 项目介绍

**DevLog / My_Blog** 是一个面向 AI 技术内容自动化生产、系统化教学与全栈社区运营的现代化博客与知识平台，由 [千禧](https://blog.qianxi7988.me) 开发与维护，线上地址：<https://blog.qianxi7988.me>。

它早已超越「写文章的个人博客」——围绕 AI 时代的技术创作与知识检索，演进出 **v2 50 篇/日 Agentic 写稿流水线与 5 条系统教学专栏**、**100% 物理只读双端多模态 Agentic-SAG2 智能助手**、**6 域知识档案馆**、**AIHOT 2.0 资讯矩阵** 与 **Linear/Vercel 极简管理后台 v3**。

## 技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 后端主服务 | FastAPI + SQLAlchemy 2.0 (async) | Python 3.11 异步 API，16 个路由模块、150+ REST 端点 |
| 数据库与语料库 | SQLite WAL + SQLite FTS5 (`?mode=ro`) | 主库 `blog.db` 采用 WAL 模式；脱敏知识库 `sag2_corpus.db` 采用 `DELETE` 日志模式供只读沙箱挂载 |
| 前端 | React 19 + TypeScript + Vite 6 + React Router v7 | `BrowserRouter` 洁净路由 + `HashRedirect` 历史兼容 + 路由级懒加载 + 预压缩 `.gz` |
| 样式与设计 | Tailwind CSS 3.4（构建期编译） | Linear/Vercel 极简工程风，100% 亮/暗双色对齐，零运行时 CDN 依赖 |
| AI 检索与对话 | Agentic-SAG2 (`arXiv:2610.22588v2`) + `jev-1.13-free` + `Claude Agent SDK` + `LangChain` | 前台小魄罗与后台只读沙箱共用脱敏语料与 `magpie` 统一网关（`group/blog-main`） |
| 多模态与联网 | 百度 `PaddleOCR-VL-1.8` + 硅基流动双免费 ASR + AnySearch/DeepSeek 双擎工具 | 图片/PDF 版面解析、麦克风录音与音频转文字、零模型费实时联网搜索 |
| 内容自动化 | `LangGraph StateGraph` + 独立低优 `qianxi-hotspot-worker` 容器 | v2 50 篇/日 Agentic 编辑流水线、5 条一期教学专栏（56 讲）与自绘 SVG 信息图 |
| 部署架构 | 3 容器博客栈 + `magpie` + Nginx + Cloudflare 橙云 | GitHub Actions Runner 零服务器前端构建 + 静态 SEO HTML 壳同步 + 自动回滚 |

## 项目结构

```text
My_Blog/
├── sandbox/                     # 独立只读 Claude Agent SDK 沙箱镜像源码（uid=10001, --read-only）
│   ├── Dockerfile
│   └── sandbox_server.py        # PreToolUse 只读钩子 + 进程内 SAG2 MCP + 内网代理只读联网
├── backend/                     # FastAPI 主应用
│   ├── app/api/v1/              # 16 个路由模块（articles / hotspots / chat / agent / stats / admin_ops …）
│   ├── app/services/
│   │   ├── sag2/                # Agentic-SAG2 零向量多跳索引与检索（无 ORM 依赖）
│   │   ├── arag_agent.py        # 前台小魄罗只读 Agentic-SAG2 智能体
│   │   ├── chat_media_service.py# 多模态解析（PaddleOCR-VL-1.8 / 硅基流动双 ASR / 24h 清理）
│   │   ├── agent/               # 后台只读 Agent 代理、双向同步与 4 工具白名单注册表
│   │   ├── hotspot_pipeline/    # v2 50/日写稿流水线、双擎联网、SVG 信息图与 5 条教学专栏目录
│   │   └── prerender_service.py # Scheme A 预渲染与静态 SEO HTML 壳生成
│   ├── app/workers/             # 独立低优写稿工作池（hotspot_worker.py）
│   └── scripts/                 # 12 项 AI 零写库与只读沙箱安全契约自检（selfcheck_skills.py）
├── frontend/                    # React 19 SPA（BrowserRouter）
│   ├── pages/                   # 内容页、知识档案馆、AIHOT、社区、双端个人中心、管理后台 15+ 页面
│   └── components/              # MarkdownContent、MediaLightbox、DesktopPet、components/chat/ 共享组件
├── scripts/                     # CI 部署脚本（scripts/ci/）、高产档脚本（scripts/bulk/）、台账脚本
└── docs/                        # 本文档站（VitePress）
```

## 内容渲染与阅读体验

文章与热点正文采用自研 Markdown 渲染管线（配合服务端 Scheme A 预渲染与静态 SEO HTML 壳）：

- GFM 表格、删除线、任务列表
- LaTeX 数学公式（行内 `$` 与块级 `$$`，KaTeX 渲染）
- Mermaid 流程图/架构图 + 自绘统一主题 SVG 信息图
- 代码语法高亮 + 一键复制 + 语言标签
- **图片与 Mermaid 图表放大灯箱（`MediaLightbox`）**：右下角独立缩放入口，支持滚轮/按钮缩放与画布拖拽
- XMind 思维导图与受控富媒体嵌入

安全边界：所有用户可提交内容（评论、论坛、聊天、Prompt）渲染时**默认禁用原始 HTML** 并经 `rehype-sanitize` 消毒；参考资料落库前强制执行 **4 层消毒**（拦截 `curriculum://` 等非 HTTP 合成链接并转义嵌套方括号）。

## 规模速览

| 维度 | 现状 |
| --- | --- |
| REST 路由模块 | 16 个模块，150+ 公开与管理接口 |
| 内容知识库 | 57 篇原创文章 + 1,040+ 篇 AI 热点深度解读（含 5 条教学专栏共 56 讲）+ 37+ 精选 Prompt + 社区讨论 |
| AI 权限模型 | **100% 物理只读**：前台 6 工具 + 按需联网；后台沙箱 4 个只读 SAG2 MCP 工具 + 语料内只读浏览 + 内网代理联网；零写库技能 |
| CI 安全自检 | `selfcheck_skills.py` 12 项硬核安全契约（零写库文件断言 / `?mode=ro` 写拦截 / `PreToolUse` 钩子测试 / 路由鉴权 / 零 Hash 链接） |
| 生产容器栈 | 3 个博客容器（`qianxi-blog` / `qianxi-agent-sandbox` / `qianxi-hotspot-worker`）+ `magpie` 统一网关 |

## 设计原则

这些原则全部来自真实生产事故与架构复盘：

1. **物理级安全默认**：渲染默认禁 HTML、AI 助手默认且永久 **100% 物理只读**（容器只读 + 卷 `:ro` + SQLite `?mode=ro` + 钩子白名单），绝不把写库权限交给不可控的模型输出。
2. **零向量多跳优先**：在千篇级中文技术知识库上，SQLite FTS5/BM25 + 轻量决策模型（`jev-1.13-free`）+ 共现桥接词多跳超图比重量级向量库更透明、更低成本、可解释且零运维负担。
3. **契约测试挡人肉**：凡是安全红线与隐蔽回归，一律固化成 CI 必跑自检脚本，在合并与部署前直接拦下。
4. **服务器零构建 & 失败自动回家**：前端永远在 GitHub Actions Runner 构建；后端与沙箱双镜像自检切换，健康检查不通过立即自动回滚，绝不伤线上服务。

演进脉络见 [开发历程](/history)；AI 完整技术拆解见 [AI 问答架构](/ai-architecture)。

## 相关链接

- 线上博客：<https://blog.qianxi7988.me>
- 知识档案馆：<https://blog.qianxi7988.me/archives>
- GitHub 仓库：<https://github.com/qianxi-00/My_Blog>
- [功能特性](/features) · [AI 问答架构](/ai-architecture) · [开发历程](/history) · [部署指南](/deploy)
