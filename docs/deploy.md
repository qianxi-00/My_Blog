# 部署指南

**DevLog v6 Research OS** 在生产环境采用 **「3 容器博客栈 + `magpie` 统一模型网关 + Nginx（6/6 安全响应头含 CSP）+ Cloudflare 橙云代理」** 架构。前端构建与预压缩一律在 **GitHub Actions Runner** 执行（生产服务器零 `npm/node` 构建红线），文档站自动发布至 GitHub Pages。

> 安全约定：本文档严禁出现任何真实服务器地址、私有网段或明文密钥，仅记录拓扑角色与环境变量键名。

## 生产容器拓扑

```text
用户 ──▶ Cloudflare (橙云代理 + /data/* 边缘缓存 5m)
          └──▶ 宿主 Nginx (:443, real_ip=CF-Connecting-IP, HTTP/2, 6/6 安全响应头含 CSP)
                ├─ /              → /var/www/blog/dist (React BrowserRouter SPA + SEO 静态壳)
                ├─ /assets/*      → 30d immutable（保留 3 天旧 chunk + .gz）
                ├─ /data/*        → AIHOT 2.0 静态 JSON
                ├─ /uploads/*     → 静态图片资源（30d 缓存）
                └─ /api/          → <回环地址>:8000 → Docker qianxi-blog (:7860, proxy_buffering off)

Docker 博客栈（docker network: blog-net）
├─ qianxi-blog            FastAPI 主业务容器（--memory 1536m --cpus 2, 2 workers）
├─ qianxi-agent-sandbox   独立物理只读 Claude Agent SDK 沙箱（:7865 仅内网, --read-only, 384MB / 0.75 vCPU）
├─ qianxi-hotspot-worker  独立低优热点写稿工作池容器（复用 qianxi-blog:current，Anti-Slop v3）
└─ magpie                 统一模型网关（:3425，OpenAI + Anthropic 双协议，group/blog-main）
```

## 6/6 边缘安全响应头加固（含 CSP）

宿主 Nginx 生产站点统一输出完备的 **6/6 安全响应头**（搭配后端附件路由的 `X-Content-Type-Options: nosniff`）：

| 响应头 | 防护目标 |
| --- | --- |
| `Content-Security-Policy` | 严格限制脚本、样式、字体、图片与连接来源，叠加前端 `rehype-sanitize` 形成纵深防 XSS |
| `Strict-Transport-Security` | 强制全站 HTTPS 传输，防协议降级与中间人劫持 |
| `X-Frame-Options` | 阻止站外 `iframe` 嵌套，防点击劫持 |
| `X-Content-Type-Options` | 固定 `nosniff`，禁止浏览器 MIME 嗅探执行伪装脚本 |
| `Referrer-Policy` | 精细控制跨源 `Referer` 泄露范围 |
| `Permissions-Policy` | 显式收敛摄像头/地理定位等非必要浏览器权限（保留麦克风供同域 ASR 录音使用） |

## GitHub Actions CI/CD 与 400+ 自动化门禁

推送 `master` 分支（触及 `backend/`、`sandbox/` 或 `frontend/` 时触发；纯 `**/*.md` 与 `docs/**` 不触发生产部署）：

1. **`backend-checks`**：
   - 运行 `python backend/scripts/selfcheck_skills.py`（AI 零写库红线与只读沙箱契约）；
   - 运行 Wave 2~9 核心 `pytest` 回归套件（含 `O(1)` ORM 断言、8192 桶 LRU 限流、Anti-Slop v3、SAG2 增量索引、统一搜索、专栏书架、论文库、工程周刊与缓存提速）。
2. **`frontend-checks`**（Ubuntu Runner，服务器零构建）：
   - `npm ci` → `npx tsc --noEmit` → `npx vitest run`（33 个测试文件，含 XSS 回归、PWA 隔离、快捷键与三大历史重型页 `<450` 行预算门禁）→ `npm run build`（自动生成 `.gz` 预压缩产物）；
   - 将 `frontend/dist` 上传为 `frontend-dist` Artifact。
3. **`deploy`**（按 `git diff` 串行部署变更端，含失败自动回滚）：
   - **后端与沙箱（`scripts/ci/deploy_backend.sh`）**：构建并自检 `qianxi-blog`（4 工具只读契约 + `jev-1.13-free` + Scheme A 预渲染）→ 构建并在 `--read-only` 下验证 `qianxi-agent-sandbox` 的 `strict_readonly_guard` → 增量合并 `/data/blog/runtime.env` 切换主容器 + 90s 健康检查 + 初始化 SAG2 语料（`journal_mode=DELETE` + `a+rX`）→ 按白名单 env 启动只读沙箱 + 45s 健康检查 → 公网冒烟、同步宿主定时脚本、打稳定标签 `qianxi-blog:current`。
   - **前端（`scripts/ci/deploy_frontend.sh`）**：Runner 上传并执行三关校验（`index.html` / 主 chunk / 文件数阈值）→ 保留线上 `uploads/`、`data/`、`.well-known/`、`live2d/` 与近 3 天旧 chunk（含 `.gz`）→ 原子替换 `/var/www/blog/dist` → 同步更新预渲染模板与静态 SEO HTML 壳（`seo/{hotspots,articles}/*.html`）的资源 hash 标签 → 公网冒烟 + 可选 Cloudflare 边缘刷新。

## 环境变量与沙箱白名单

所有生产凭据统一置于宿主 `/data/blog/runtime.env`（`chmod 600`，仅 root 可读）：

| 分组 | 环境变量名（仅列名称） |
| --- | --- |
| 基础与鉴权 | `JWT_SECRET_KEY`、`SUPER_ADMIN_USERNAME`、`SUPER_ADMIN_PASSWORD`、`SMTP_*` |
| 模型网关（`magpie`） | `OPENAI_API_BASE`、`OPENAI_API_KEY`、`OPENAI_MODEL`、`ZHAIYAO_MODEL`、`AGENT_API_BASE`、`AGENT_API_KEY`、`AGENT_MODEL`、`ANTHROPIC_BASE_URL`、`ANTHROPIC_API_KEY`、`SANDBOX_CLAUDE_MODEL` |
| SAG2 与只读沙箱 | `SAG2_DATA_DIR`、`JEV_API_KEY`、`AGENT_SANDBOX_URL`、`SANDBOX_INTERNAL_TOKEN`、`BLOG_INTERNAL_URL` |
| 多模态与联网 | `PADDLEOCR_API_TOKEN`、`SILICONFLOW_API_KEY`、`ANYSEARCH_API_KEYS`、`DEEPSEEK_API_KEY` |
| 热点流水线 | `PIPELINE_API_BASE`、`PIPELINE_API_KEY`、`PIPELINE_MODEL`、`PIPELINE_CRON_KEY` |

> **沙箱严格白名单**：`deploy_backend.sh` 绝不向 `qianxi-agent-sandbox` 注入 `JWT_SECRET_KEY`、`SMTP_*`、`DEEPSEEK_API_KEY`、`ANYSEARCH_API_KEYS`、`PADDLEOCR_API_TOKEN` 或 `SILICONFLOW_API_KEY`。

## 手动构建参考与快速回滚

```bash
# 构建主后端与独立物理只读沙箱镜像
docker build -t qianxi-blog:local -f backend/Dockerfile backend/
docker build -t qianxi-agent-sandbox:local -f sandbox/Dockerfile .

# 启动主后端（SQLite WAL 自动幂等初始化）
docker run -d --name qianxi-blog --network blog-net --restart unless-stopped \
  -v /data/blog/data:/data -v /data/blog/static-cache:/data/static-cache \
  -p <回环地址>:8000:7860 --env-file /data/blog/runtime.env \
  qianxi-blog:local \
  uvicorn app.main:app --host <容器绑定地址> --port 7860 --workers 2 \
  --proxy-headers --forwarded-allow-ips='*'

# 启动物理只读沙箱（仅 :ro 挂载脱敏语料，零宿主机端口暴露）
docker run -d --name qianxi-agent-sandbox --network blog-net --restart unless-stopped \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --tmpfs /run/claude:rw,noexec,nosuid,size=32m \
  --memory=384m --cpus=0.75 \
  --env-file /tmp/sandbox-whitelist.env \
  -v /data/blog/data/sag2:/workspace/corpus:ro \
  qianxi-agent-sandbox:local
```

- **后端回滚**：`bash /data/blog/rollback.sh <tag>`（仅切镜像不动数据卷，保留最近 2 个 `prev` 容器）。
- **前端回滚**：`/var/www/blog/dist.old-fe-*` 保留最近 2 份，原子 `mv` 即恢复。
- **备份与对账**：每日 `03:45` CST 执行 `sag2-reconcile` 差异对账压紧；`04:30` DB 热备；`04:35` NAS 导出。

## Nginx 关键配置要点

- `set_real_ip_from` 覆盖 Cloudflare 官方网段 + `real_ip_header CF-Connecting-IP`，`/api/` 透传真实访客地址配合 `8192` 桶 LRU 限流；
- `location /api/` 必须保留 `proxy_buffering off` 保障全站 SSE 实时流；
- `location /assets/` 配置 30 天 immutable 长缓存与 `gzip_static on`；
- `location /sw.js` 保持零强缓存，确保新版 Service Worker 快速生效；
- 根路径开放协议（`/feed.xml`、`/rss.xml`、`/atom.xml`、`/feed.json`、`/sitemap.xml`、`/llms.txt`）反代至主后端 `feeds.py`。

## 本文档站（VitePress）

docs/ 源码由 **VitePress + `vitepress-plugin-mermaid`** 构建，推送 `master` 后通过 [deploy-docs.yml](https://github.com/qianxi-00/My_Blog/blob/master/.github/workflows/deploy-docs.yml) 自动发布至 <https://qianxi-00.github.io/My_Blog/>。

```bash
cd docs
npm ci
npm run docs:dev      # 本地预览 http://localhost:5173
npm run docs:build    # 生产构建校验
```
