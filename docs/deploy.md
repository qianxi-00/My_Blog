# 部署指南

本项目在生产环境采用 **「3 容器博客栈 + `magpie` 统一模型网关 + Nginx 静态与反代 + Cloudflare 橙云代理」** 的架构；前端产物严格在 **GitHub Actions Runner** 构建（生产服务器零 `npm/node` 构建红线），文档站独立托管于 GitHub Pages。

## 生产容器拓扑

```text
用户 ──▶ Cloudflare (橙云代理 + /data/* 5m 边缘缓存)
          └──▶ 宿主 Nginx (:443, real_ip=CF-Connecting-IP, HTTP/2, certbot)
                ├─ /              → /var/www/blog/dist (React BrowserRouter SPA + SEO 静态壳)
                ├─ /assets/*      → 30d immutable（部署保留 3 天旧 chunk 与 .gz）
                ├─ /data/*        → AIHOT 2.0 静态 JSON
                ├─ /uploads/*     → 静态图片资源（30d 缓存）
                └─ /api/          → 127.0.0.1:8000 → Docker qianxi-blog (:7860, proxy_buffering off)

Docker 博客栈（docker network: blog-net）
├─ qianxi-blog            FastAPI 主业务容器（127.0.0.1:8000->7860, --memory 1536m --cpus 2, 2 workers）
├─ qianxi-agent-sandbox   独立物理只读 Claude Agent SDK 沙箱（:7865 仅内网, --read-only, 384MB / 0.75 vCPU）
├─ qianxi-hotspot-worker  独立低优热点写稿工作池容器（复用 qianxi-blog:current 镜像）
└─ magpie                 统一模型网关（:3425，OpenAI + Anthropic 双协议，group/blog-main）
```

## GitHub Actions CI/CD 流水线

推送代码至 `master` 分支（仅触及 `backend/`、`sandbox/` 或 `frontend/` 时触发；纯 `**/*.md` 与 `docs/**` 不触发生产部署）：

1. **`backend-checks`**：安装 Python 3.11 依赖并执行 `python backend/scripts/selfcheck_skills.py`（12 项 AI 零写库与只读沙箱安全红线契约）。
2. **`frontend-checks`**：在 Ubuntu Runner 上执行 `npm ci` → `npx tsc --noEmit` → `npm run build`，将 `frontend/dist` 上传为 `frontend-dist` Artifact。
3. **`deploy`**（按 `git diff` 判定后端或前端变更，串行防并发）：
   - **后端与沙箱（`scripts/ci/deploy_backend.sh`）**：
     1. 构建主后端镜像 `qianxi-blog:ci-<run>`；
     2. **镜像内安全与预渲染自检**：断言 `build_all_tools('admin' / 'super_admin')` 严格等于 4 个只读 SAG2 工具、无 `execute_sql.py` / `call_api.py`、`JEV_MODEL == 'jev-1.13-free'`，并校验 Scheme A Markdown/KaTeX/Mermaid 预渲染；
     3. 构建独立沙箱镜像 `qianxi-agent-sandbox:ci-<run>`，并在 `--read-only --cap-drop=ALL --security-opt=no-new-privileges` 下自检 `strict_readonly_guard` 拦截 `Write`/`Bash` 并放行只读 MCP；
     4. 增量合并 `/data/blog/runtime.env` 切换 `qianxi-blog` 容器 + 90s `/health` 检查（失败自动切回前一容器）+ 首次初始化脱敏语料库 `/data/blog/data/sag2/sag2_corpus.db`（确保 `chmod -R a+rX` 供 `uid=10001` 只读访问）；
     5. 按严格环境变量白名单拉起物理只读沙箱 `qianxi-agent-sandbox`（仅挂载 `/data/blog/data/sag2:/workspace/corpus:ro`，绝不挂载 `blog.db`，绝不注入业务与外部搜索密钥）+ 45s 健康检查；
     6. 公网冒烟验证、同步宿主定时脚本、打稳定标签 `qianxi-blog:current` 供低优写稿容器 `qianxi-hotspot-worker.service` 使用。
   - **前端（`scripts/ci/deploy_frontend.sh`，服务器零构建）**：
     1. Runner 下载 Artifact 打包并 `scp` 至服务器，解包后执行三关结构校验（`index.html` 存在、主 chunk 存在、文件数 ≥ 30）；
     2. 保留线上 `uploads/`、`data/`、`.well-known/`、`live2d/` 与近 3 天旧 chunk（含 `.gz`）避免发版期间老标签页白屏；
     3. 原子替换 `/var/www/blog/dist`，同步更新 `/data/blog/static-cache/_template/index.html` 并**自动刷新已落盘的静态 SEO HTML 壳（`seo/{hotspots,articles}/*.html` 及 `.gz`）中的 Vite 资源 hash 标签**；
     4. 公网验首页与主 chunk HTTP 200（失败自动恢复旧目录）+ 可选刷新 Cloudflare 首页边缘缓存；
     5. 裁剪历史备份与旧 `dist.old-fe-*` 目录。

## 环境变量与密钥管理约定

所有生产凭据统一存放于服务器 `/data/blog/runtime.env`（`chmod 600`，仅 root 可读），**严禁写入 Git 仓库或日志**。主要变量名如下：

| 分组 | 环境变量名（仅列名称） |
| --- | --- |
| 基础与鉴权 | `JWT_SECRET_KEY`、`SUPER_ADMIN_USERNAME`、`SUPER_ADMIN_PASSWORD`、`SMTP_*` |
| 模型网关（`magpie`） | `OPENAI_API_BASE`、`OPENAI_API_KEY`、`OPENAI_MODEL`、`ZHAIYAO_MODEL`、`AGENT_API_BASE`、`AGENT_API_KEY`、`AGENT_MODEL`、`ANTHROPIC_BASE_URL`、`ANTHROPIC_API_KEY`、`SANDBOX_CLAUDE_MODEL` |
| SAG2 与只读沙箱 | `SAG2_DATA_DIR`、`JEV_API_KEY`、`AGENT_SANDBOX_URL`、`SANDBOX_INTERNAL_TOKEN`、`BLOG_INTERNAL_URL` |
| 多模态与联网 | `PADDLEOCR_API_TOKEN`、`SILICONFLOW_API_KEY`、`ANYSEARCH_API_KEYS`、`DEEPSEEK_API_KEY` |
| 热点流水线 | `PIPELINE_API_BASE`、`PIPELINE_API_KEY`、`PIPELINE_MODEL`、`PIPELINE_CRON_KEY` |

> **沙箱白名单原则**：`deploy_backend.sh` 仅向 `qianxi-agent-sandbox` 注入 `ANTHROPIC_BASE_URL`、`ANTHROPIC_API_KEY`、`OPENAI_API_BASE`、`OPENAI_API_KEY`、`JEV_API_KEY`、`SANDBOX_INTERNAL_TOKEN`、`SANDBOX_CLAUDE_MODEL`、`SAG2_DATA_DIR`、`BLOG_INTERNAL_URL`；`JWT_SECRET_KEY`、`SMTP_*`、`DEEPSEEK_API_KEY`、`ANYSEARCH_API_KEYS`、`PADDLEOCR_API_TOKEN`、`SILICONFLOW_API_KEY` 永不进入沙箱容器。

## 手动构建与快速回滚

### 独立运行参考

```bash
# 1. 构建主后端与只读沙箱镜像
docker build -t qianxi-blog:local -f backend/Dockerfile backend/
docker build -t qianxi-agent-sandbox:local -f sandbox/Dockerfile .

# 2. 启动主后端（SQLite WAL 自动初始化）
docker run -d --name qianxi-blog --network blog-net --restart unless-stopped \
  -v /data/blog/data:/data -v /data/blog/static-cache:/data/static-cache \
  -p 127.0.0.1:8000:7860 --env-file /data/blog/runtime.env \
  qianxi-blog:local \
  uvicorn app.main:app --host 0.0.0.0 --port 7860 --workers 2 \
  --proxy-headers --forwarded-allow-ips='*'

# 3. 启动物理只读沙箱（仅 :ro 挂载脱敏语料，零宿主机端口暴露）
docker run -d --name qianxi-agent-sandbox --network blog-net --restart unless-stopped \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --tmpfs /run/claude:rw,noexec,nosuid,size=32m \
  --memory=384m --cpus=0.75 \
  --env-file /tmp/sandbox-whitelist.env \
  -v /data/blog/data/sag2:/workspace/corpus:ro \
  qianxi-agent-sandbox:local
```

### 回滚与定时备份

- **后端回滚**：镜像按 `ci-<run_number>` 打标并保留最近 2 个 `prev` 容器，执行 `bash /data/blog/rollback.sh <tag>` 只切镜像不动数据卷，秒级恢复。
- **前端回滚**：`/var/www/blog/dist.old-fe-*` 保留最近 2 份，原子 `mv` 即恢复。
- **数据库备份**：每日 `04:30`（CST）通过 `sqlite3 .backup` 热备至 `/data/blog/backups/`，`04:35` 同步导出至 NAS。

## Nginx 核心要点

- `set_real_ip_from` 覆盖 Cloudflare 官方网段 + `real_ip_header CF-Connecting-IP`，`/api/` 传 `X-Forwarded-For $remote_addr` 还原真实访客 IP；
- `location /api/` 必须保留 `proxy_buffering off`，保障前后台 SSE 推理流实时推送；
- `location /` 配置 BrowserRouter SPA fallback 与预渲染静态 SEO 壳优先命中；
- `location /assets/` 配置 30 天 immutable 长缓存与 `gzip_static on`。

## 本文档站（VitePress）

本站使用 **VitePress + `vitepress-plugin-mermaid`** 构建，通过 GitHub Actions 自动发布到 GitHub Pages：

1. 文档源码位于仓库 `docs/` 目录；
2. 推送 `master` 分支后，[deploy-docs.yml](https://github.com/qianxi-00/My_Blog/blob/master/.github/workflows/deploy-docs.yml) 自动触发 `npm ci` + `vitepress build` 并部署；
3. 在线访问：<https://qianxi-00.github.io/My_Blog/>。

本地预览与构建验证：

```bash
cd docs
npm ci
npm run docs:dev      # 本地预览 http://localhost:5173
npm run docs:build    # 生产构建校验
```
