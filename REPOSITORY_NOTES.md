# Repository Notes

> [!IMPORTANT]
> **历史归档声明（已过时，仅保留供历史溯源）**
> 本文档为仓库早期简略说明（其中提及的本地构建上传方式已废止，现行前端构建一律在 GitHub Actions Runner 执行，生产服务器零 `npm/node` 构建）。
> 现行生产已演进至 **DevLog v6 Research OS** 自建三容器 + `magpie` + 四层物理只读沙箱架构，最新权威架构与部署规范请查阅：[README.md](README.md)、[docs/deploy.md](docs/deploy.md)、[docs/ai-architecture.md](docs/ai-architecture.md) 与 [AGENTS.md](AGENTS.md)。

This repository tracks the deployable source code for `My_Blog`.

Excluded intentionally:

- `frontend/dist*`: build artifacts; build locally and deploy the generated dist separately.
- `node_modules/`, Python virtualenvs and caches.
- runtime uploads/logs/temp packages.
- large Live2D/static runtime assets and article media should be managed separately if needed, preferably via object storage or Git LFS.
