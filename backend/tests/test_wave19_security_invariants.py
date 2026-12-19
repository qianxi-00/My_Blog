"""Wave 19 Architecture & Security Invariants CI Guard Suite.

Permanently codifies all production security & operational redlines from AGENTS.md
into deterministic, offline, zero-mutation automated tests:

Invariant 1 — Zero Unauthenticated Admin & Content-Management Routes:
  - Static FastAPI dependency-tree verification across all `/api/v1/admin*`,
    `/api/v1/admins*`, `*/admin/*`, `/api/v1/agent*`, `/api/v1/settings*`,
    `/api/v1/subscribers*`, `/api/v1/hotspot-pipeline*`, `/api/v1/users/me*`,
    and article/hotspot/prompt management write routes.
  - Live anonymous HTTP ASGI probes against EVERY protected route asserting
    strict 401/403 rejection (never 200/500), plus regular-user 403 RBAC check
    and fail-closed internal token checks.

Invariant 2 — Four-Layer Physical Read-Only AI Contract:
  - Permanent deletion of `execute_sql.py`, `call_api.py`, and all write skills.
  - Docker sandbox (`qianxi-agent-sandbox`) non-root `uid=10001`, `--read-only`,
    `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `:ro` corpus mount,
    zero `blog.db` mount, zero host ports, and strict env-file allowlist excluding
    all sensitive business/search/OCR/ASR secrets.
  - SAG2 indexer `PRAGMA journal_mode = DELETE` + `a+rX` permissions and
    standalone `?mode=ro` + `PRAGMA query_only = ON` + `jev-1.13-free` lock.

Invariant 3 — CORS Allowlist, Origin Defense-in-Depth Headers & Nginx 6/6 + SSE:
  - `CORSMiddleware` with `allow_credentials=True` never allows `"*"`.
  - Direct FastAPI origin responses (including 200/401/404/SSE) include
    `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and
    `Referrer-Policy: strict-origin-when-cross-origin` without overwriting
    endpoint-specific headers.
  - `ops/nginx/blog.conf` preserves all 6/6 security headers on server + every
    `add_header` location block, keeps `proxy_buffering off` + `proxy_cache off`
    on every SSE streaming endpoint, and enforces `CF-Connecting-IP` + `$remote_addr`.

Invariant 4 — Zero Public Server IPs & Zero Plaintext Secrets in Public Repo:
  - Recursive static scan of backend, frontend, nginx, scripts, sandbox, and CI
    workflows asserting 0 hardcoded public IPv4 addresses and 0 leaked API keys /
    GitHub PATs / private keys.

Invariant 5 — Deployment Redline & Production Runtime Hardening:
  - Zero remote `npm ci` / `npm install` / `npm run build` / `vite build` in
    `scripts/ci/*` or `.github/workflows/ci-cd.yml` `deploy` SSH scripts.
  - Non-DEBUG `/docs` & `/redoc` disabled, weak JWT startup guard, valid
    OpenAPI schema with Bearer security declared on admin operations.
"""

from __future__ import annotations

import asyncio
import importlib.util
import ipaddress
import os
import re
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, Iterable, List, Set, Tuple
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.routing import APIRoute
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1.agent import verify_sandbox_internal_token  # noqa: E402
from app.core.config import Settings  # noqa: E402
from app.core.database import Base, get_db  # noqa: E402
from app.core.deps import (  # noqa: E402
    get_current_admin,
    get_current_user,
    get_super_admin,
)
from app.core.security import create_access_token, get_password_hash  # noqa: E402
from app.main import (  # noqa: E402
    SecurityHeadersMiddleware,
    app,
    validate_runtime_security,
)
from app.models.user import User  # noqa: E402
from app.services.agent import registry as agent_registry  # noqa: E402


# Documented public write engagement endpoints (intentionally anonymous/rate-limited)
PUBLIC_CONTENT_WRITE_ALLOWLIST: Set[Tuple[str, str]] = {
    ("POST", "/api/v1/articles/{article_id}/like"),
    ("POST", "/api/v1/prompts/{prompt_id}/use"),
    ("POST", "/api/v1/prompts/{prompt_id}/like"),
    ("POST", "/api/v1/prompts/{prompt_id}/unlike"),
}

# Authenticated regular-user write endpoints under content prefixes
USER_CONTENT_WRITE_ALLOWLIST: Set[Tuple[str, str]] = {
    ("POST", "/api/v1/prompts/submit"),
}

SCAN_SKIP_SUFFIXES: Set[str] = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".gz",
    ".zip",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".pyc",
    ".db",
    ".sqlite",
    ".dat",
    ".pdf",
    ".mp3",
    ".mp4",
}

SCAN_SKIP_DIRS: Set[str] = {
    "__pycache__",
    "node_modules",
    ".git",
    "dist",
    ".venv",
    "venv",
}


def _iter_dependant_calls(dependant) -> Set[object]:
    """Recursively collect every FastAPI dependency callable on a route."""
    calls: Set[object] = set()
    if dependant is None:
        return calls
    if getattr(dependant, "call", None) is not None:
        calls.add(dependant.call)
    for sub in getattr(dependant, "dependencies", None) or []:
        calls |= _iter_dependant_calls(sub)
    return calls


def _iter_api_routes() -> List[APIRoute]:
    return [r for r in app.routes if isinstance(r, APIRoute)]


def _fill_path_params(path: str) -> str:
    """Substitute route path parameters with safe dummy identifiers for probing."""

    def _repl(match: re.Match[str]) -> str:
        name = match.group(1).lower()
        if "key" in name or "slug" in name or "username" in name or "session" in name:
            return "probe-item"
        return "1"

    return re.sub(r"\{([^}:]+)(?::[^}]+)?\}", _repl, path)


def _iter_source_files(roots: Iterable[Path]) -> Iterable[Path]:
    for root in roots:
        if not root.exists():
            continue
        if root.is_file():
            yield root
            continue
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            if any(part in SCAN_SKIP_DIRS for part in path.parts):
                continue
            if path.suffix.lower() in SCAN_SKIP_SUFFIXES:
                continue
            yield path


def _extract_nginx_location_blocks(nginx_text: str) -> List[Tuple[str, str]]:
    """Parse all `location ... { ... }` blocks with balanced brace matching."""
    blocks: List[Tuple[str, str]] = []
    loc_re = re.compile(r"^\s*location\s+([^{]+?)\s*\{", re.MULTILINE)
    for m in loc_re.finditer(nginx_text):
        header = m.group(1).strip()
        start = m.end()
        depth = 1
        idx = start
        while idx < len(nginx_text) and depth > 0:
            ch = nginx_text[idx]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
            idx += 1
        body = nginx_text[start : idx - 1]
        blocks.append((header, body))
    return blocks


def _strip_shell_comments(text: str) -> str:
    """Remove shell comment lines while preserving executable command lines."""
    out: List[str] = []
    for line in text.splitlines():
        stripped = line.lstrip()
        if not stripped or stripped.startswith("#"):
            continue
        out.append(line)
    return "\n".join(out)


@asynccontextmanager
async def _isolated_db(tmp_path: Path, name: str = "wave19_sec.db"):
    db_file = tmp_path / name
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    try:
        yield session_maker
    finally:
        app.dependency_overrides.pop(get_db, None)
        await engine.dispose()


# ===========================================================================
# Invariant 1: Zero Unauthenticated Admin & Content-Management Write Routes
# ===========================================================================


def test_invariant1_admin_and_content_write_routes_enforce_auth_dependencies():
    """静态遍历全部 FastAPI 路由依赖树，确保管理端与内容写接口 100% 强制鉴权。"""
    routes = _iter_api_routes()
    assert len(routes) >= 120, f"路由注册异常偏少: {len(routes)}"

    admin_protected_count = 0
    violations: List[str] = []

    for route in routes:
        path = route.path
        methods = sorted(route.methods - {"HEAD", "OPTIONS"})
        deps = _iter_dependant_calls(route.dependant)
        has_admin = (get_current_admin in deps) or (get_super_admin in deps)
        has_super = get_super_admin in deps
        has_user = (get_current_user in deps) or has_admin

        for method in methods:
            label = f"{method} {path}"

            # 1) /api/v1/admin*, /api/v1/admins*, */admin/*
            if path.startswith("/api/v1/admin") or "/admin/" in path:
                if not has_admin:
                    violations.append(f"[admin-prefix missing get_current_admin] {label}")
                else:
                    admin_protected_count += 1
                continue

            # 2) /api/v1/agent/* (internal uses X-Sandbox-Token; all others require admin)
            if path.startswith("/api/v1/agent/internal/"):
                if verify_sandbox_internal_token not in deps:
                    violations.append(f"[agent-internal missing X-Sandbox-Token] {label}")
                continue
            if path.startswith("/api/v1/agent"):
                if not has_admin:
                    violations.append(f"[agent missing get_current_admin] {label}")
                else:
                    admin_protected_count += 1
                continue

            # 3) /api/v1/settings (except GET /api/v1/settings/public) -> super_admin
            if path.startswith("/api/v1/settings") and path != "/api/v1/settings/public":
                if not has_super:
                    violations.append(f"[settings missing get_super_admin] {label}")
                else:
                    admin_protected_count += 1
                continue

            # 4) /api/v1/subscribers* -> admin
            if path.startswith("/api/v1/subscribers"):
                if not has_admin:
                    violations.append(f"[subscribers missing get_current_admin] {label}")
                else:
                    admin_protected_count += 1
                continue

            # 5) /api/v1/hotspot-pipeline* (cron verified via header key separately)
            if path.startswith("/api/v1/hotspot-pipeline") and path != "/api/v1/hotspot-pipeline/cron":
                if not has_super:
                    violations.append(f"[hotspot-pipeline missing get_super_admin] {label}")
                else:
                    admin_protected_count += 1
                continue

            # 6) /api/v1/users/me* -> authenticated user
            if path.startswith("/api/v1/users/me"):
                if not has_user:
                    violations.append(f"[users/me missing get_current_user] {label}")
                continue

            # 7) Management write routes on articles / hotspots / prompts
            if method in {"POST", "PUT", "PATCH", "DELETE"} and (
                path.startswith("/api/v1/articles")
                or path.startswith("/api/v1/hotspots")
                or path.startswith("/api/v1/prompts")
            ):
                if (method, path) in PUBLIC_CONTENT_WRITE_ALLOWLIST:
                    continue
                if (method, path) in USER_CONTENT_WRITE_ALLOWLIST:
                    if not has_user:
                        violations.append(f"[user-submit missing get_current_user] {label}")
                    continue
                if not has_admin:
                    violations.append(f"[content-mgmt-write missing get_current_admin] {label}")
                else:
                    admin_protected_count += 1

    assert violations == [], "检测到未强制鉴权的管理/写接口:\n" + "\n".join(violations)
    assert admin_protected_count >= 60, f"受保护管理路由数量异常偏低: {admin_protected_count}"


def test_invariant1_anonymous_http_probes_never_bypass_auth(tmp_path: Path):
    """使用匿名 ASGI 客户端逐一实测全部管理与写操作接口，断言 100% 返回 401/403，绝无 200/500。"""

    async def _run() -> None:
        async with _isolated_db(tmp_path, "w19_auth_probes.db") as session_maker:
            # 准备一个普通 user 账号，额外验证普通用户无法越权访问管理员路由（必须 403）
            async with session_maker() as db:
                pw_hash = await get_password_hash("UserPass!2026Strong")
                normal_user = User(
                    username="w19_normal_user",
                    email="w19-normal@example.com",
                    password_hash=pw_hash,
                    display_name="普通读者",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                db.add(normal_user)
                await db.commit()
                await db.refresh(normal_user)
                user_token = create_access_token({"sub": str(normal_user.id)})

            transport = ASGITransport(app=app)
            with patch.dict(
                os.environ,
                {"SANDBOX_INTERNAL_TOKEN": "w19-ephemeral-probe-token"},
                clear=False,
            ):
                async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                    probed = 0
                    leaked: List[str] = []

                    for route in _iter_api_routes():
                        path = route.path
                        for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
                            is_admin_surface = (
                                path.startswith("/api/v1/admin")
                                or "/admin/" in path
                                or path.startswith("/api/v1/agent")
                                or (path.startswith("/api/v1/settings") and path != "/api/v1/settings/public")
                                or path.startswith("/api/v1/subscribers")
                                or path.startswith("/api/v1/hotspot-pipeline")
                            )
                            is_mgmt_write = (
                                method in {"POST", "PUT", "PATCH", "DELETE"}
                                and (
                                    path.startswith("/api/v1/articles")
                                    or path.startswith("/api/v1/hotspots")
                                    or path.startswith("/api/v1/prompts")
                                )
                                and (method, path) not in PUBLIC_CONTENT_WRITE_ALLOWLIST
                            )
                            if not (is_admin_surface or is_mgmt_write):
                                continue

                            url = _fill_path_params(path)
                            headers: Dict[str, str] = {}
                            if path == "/api/v1/hotspot-pipeline/cron":
                                headers["X-Cron-Key"] = "invalid-probe-cron-key"

                            resp = await client.request(
                                method,
                                url,
                                json={} if method in {"POST", "PUT", "PATCH"} else None,
                                headers=headers,
                            )
                            probed += 1
                            if resp.status_code not in (401, 403):
                                leaked.append(
                                    f"{method} {path} -> HTTP {resp.status_code} ({resp.text[:100]})"
                                )

                    assert probed >= 80, f"实测覆盖的管理/写接口数不足: {probed}"
                    assert leaked == [], "匿名探测发现未拦截路由:\n" + "\n".join(leaked)

                    # 普通登录用户越权访问管理员路由必须返回 403 Forbidden
                    user_headers = {"Authorization": f"Bearer {user_token}"}
                    for method, url in (
                        ("GET", "/api/v1/admin/ops/system-health"),
                        ("GET", "/api/v1/admins/users"),
                        ("GET", "/api/v1/agent/status"),
                        ("GET", "/api/v1/settings"),
                        ("GET", "/api/v1/subscribers"),
                        ("POST", "/api/v1/articles"),
                        ("POST", "/api/v1/hotspots"),
                        ("POST", "/api/v1/prompts"),
                        ("DELETE", "/api/v1/articles/1"),
                        ("DELETE", "/api/v1/hotspots/1"),
                    ):
                        r_user = await client.request(
                            method,
                            url,
                            json={} if method == "POST" else None,
                            headers=user_headers,
                        )
                        assert r_user.status_code == 403, (
                            f"普通用户访问 {method} {url} 必须返回 403，实际 {r_user.status_code}"
                        )

            # 验证内网沙箱代理在未配置 SANDBOX_INTERNAL_TOKEN 时 fail-closed (503)
            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("SANDBOX_INTERNAL_TOKEN", None)
                async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                    for internal_path in (
                        "/api/v1/agent/internal/web-search",
                        "/api/v1/agent/internal/web-fetch",
                    ):
                        r_closed = await client.post(internal_path, json={"query": "x", "url": "https://example.com"})
                        assert r_closed.status_code == 503, (
                            f"{internal_path} 未配令牌时必须 fail-closed 返回 503，实际 {r_closed.status_code}"
                        )

    asyncio.run(_run())


# ===========================================================================
# Invariant 2: AI 100% Physical Read-Only Four-Layer Contract
# ===========================================================================


def test_invariant2_agent_zero_write_tools_and_deleted_dangerous_modules():
    """断言 execute_sql.py / call_api.py 与所有写业务技能永久删除，registry 仅暴露 4 个只读 SAG2 工具。"""
    agent_dir = BACKEND_DIR / "app" / "services" / "agent"
    tools_dir = agent_dir / "tools"
    skills_dir = agent_dir / "skills"

    assert not (tools_dir / "execute_sql.py").exists(), "红线违规：execute_sql.py 必须永久删除"
    assert not (tools_dir / "call_api.py").exists(), "红线违规：call_api.py 必须永久删除"

    tool_py_files = [p.name for p in tools_dir.glob("*.py") if p.name != "__init__.py"]
    skill_py_files = [p.name for p in skills_dir.glob("*.py") if p.name != "__init__.py"]
    assert tool_py_files == [], f"agent/tools/ 不应包含额外危险工具模块: {tool_py_files}"
    assert skill_py_files == [], f"agent/skills/ 不应残留写业务技能模块: {skill_py_files}"

    expected = {"sag2_search", "sag2_read_document", "sag2_corpus_map", "sag2_site_analytics"}
    for role in ("admin", "super_admin"):
        names = {t["function"]["name"] for t in agent_registry.build_all_tools(role)}
        assert names == expected, f"role={role} 暴露工具集合偏离 4 只读契约: {names}"

    # registry.py 自身严禁引入任何写库 SQL / ORM 变更操作
    reg_src = (agent_dir / "registry.py").read_text(encoding="utf-8")
    for forbidden in ("db.add(", "db.delete(", "db.commit(", "DELETE FROM", "DROP TABLE", "UPDATE "):
        assert forbidden not in reg_src, f"agent/registry.py 出现禁止写库片段: {forbidden}"


def test_invariant2_sandbox_container_isolation_and_env_whitelist():
    """核验独立只读沙箱四层物理隔离：Dockerfile 非 root、部署参数、:ro 语料挂载与零敏感密钥白名单。"""
    dockerfile = (REPO_ROOT / "sandbox" / "Dockerfile").read_text(encoding="utf-8")
    deploy_sh = (REPO_ROOT / "scripts" / "ci" / "deploy_backend.sh").read_text(encoding="utf-8")
    sandbox_py = (REPO_ROOT / "sandbox" / "sandbox_server.py").read_text(encoding="utf-8")

    # 1) Dockerfile: 非 root uid=10001，仅拷贝纯只读检索引擎与沙箱服务，绝不拷主库或模型
    assert "useradd -u 10001" in dockerfile
    assert "USER sandbox" in dockerfile
    assert "sag2_retriever.py" in dockerfile
    assert "blog.db" not in dockerfile
    assert "backend/app/models" not in dockerfile

    # 2) deploy_backend.sh: 提取 docker run ... "$SANDBOX_IMAGE" 启动段并校验全部硬隔离标志
    run_match = re.search(
        r'docker run -d --name "\$SANDBOX_LIVE"[\s\S]*?"\$SANDBOX_IMAGE"',
        deploy_sh,
    )
    assert run_match is not None, "deploy_backend.sh 缺少 qianxi-agent-sandbox 启动命令"
    sandbox_run_cmd = run_match.group(0)
    for flag in (
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        '--tmpfs /tmp:rw,noexec,nosuid',
        '-v "$SAG2_HOST_DIR:/workspace/corpus:ro"',
    ):
        assert flag in sandbox_run_cmd, f"沙箱容器启动命令缺少强制隔离标志: {flag}"

    assert "blog.db" not in sandbox_run_cmd, "沙箱容器严禁挂载 blog.db"
    assert "/data/blog/data:/data" not in sandbox_run_cmd, "沙箱容器严禁挂载主数据卷"
    assert " -p " not in sandbox_run_cmd and "\n  -p " not in sandbox_run_cmd, "沙箱容器严禁映射宿主机端口"

    # 3) 提取沙箱白名单环境变量写入块 `{ ... } > "$SB_ENVF"`，断言绝不混入敏感业务/搜索/OCR/ASR 密钥
    env_block_match = re.search(r"\{\s*\n([\s\S]*?)\n\}\s*>\s*\"\$SB_ENVF\"", deploy_sh)
    assert env_block_match is not None, "deploy_backend.sh 缺少 SB_ENVF 白名单环境变量构造块"
    sb_env_block = env_block_match.group(1)

    forbidden_env_keys = (
        "JWT_SECRET_KEY",
        "SMTP_PASSWORD",
        "SMTP_USER",
        "DEEPSEEK_API_KEY",
        "DEEPSEEK_SEARCH_API_KEY",
        "ANYSEARCH_API_KEYS",
        "ANYSEARCH_API_KEY",
        "SILICONFLOW_API_KEY",
        "PADDLEOCR_API_TOKEN",
        "PIPELINE_CRON_KEY",
        "SUPER_ADMIN_PASSWORD",
    )
    for key in forbidden_env_keys:
        assert key not in sb_env_block, f"红线违规：沙箱环境变量白名单块混入了禁止密钥 {key}"

    # 4) sandbox_server.py 声明 strict_readonly_guard 并拦截写工具与越界读
    assert "async def strict_readonly_guard" in sandbox_py
    spec = importlib.util.spec_from_file_location("w19_sandbox_check", REPO_ROOT / "sandbox" / "sandbox_server.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)

    for tool_name, payload in (
        ("Write", {"file_path": "/tmp/pwn.txt", "content": "x"}),
        ("Edit", {"file_path": "/workspace/corpus/a.md"}),
        ("Bash", {"command": "sqlite3 /data/blog.db 'DROP TABLE articles'"}),
        ("Read", {"file_path": "/data/blog.db"}),
    ):
        decision = asyncio.run(
            mod.strict_readonly_guard({"tool_name": tool_name, "tool_input": payload})
        )["hookSpecificOutput"]["permissionDecision"]
        assert decision == "deny", f"strict_readonly_guard 必须拒绝 {tool_name}({payload})"


def test_invariant2_sag2_delete_journal_mode_and_readonly_retriever():
    """验证 sag2_indexer 强守 PRAGMA journal_mode=DELETE + a+rX 权限，retriever 强守 ?mode=ro 与 jev-1.13-free。"""
    indexer_src = (BACKEND_DIR / "app" / "services" / "sag2" / "sag2_indexer.py").read_text(encoding="utf-8")
    retriever_src = (BACKEND_DIR / "app" / "services" / "sag2" / "sag2_retriever.py").read_text(encoding="utf-8")
    deploy_sh = (REPO_ROOT / "scripts" / "ci" / "deploy_backend.sh").read_text(encoding="utf-8")

    assert "PRAGMA journal_mode = DELETE" in indexer_src
    assert not re.search(r"PRAGMA\s+journal_mode\s*=\s*WAL", indexer_src, re.IGNORECASE), (
        "sag2_corpus.db 严禁开启 WAL 模式（会导致 :ro 沙箱无法打开）"
    )
    assert "0o755" in indexer_src and "0o644" in indexer_src
    assert 'chmod -R a+rX "$SAG2_HOST_DIR"' in deploy_sh

    assert "mode=ro" in retriever_src
    assert "PRAGMA query_only = ON" in retriever_src
    assert 'JEV_MODEL = "jev-1.13-free"' in retriever_src


# ===========================================================================
# Invariant 3: CORS Allowlist, Origin Defense-in-Depth & Nginx 6/6 + SSE
# ===========================================================================


def test_invariant3_cors_whitelist_forbids_wildcard_with_credentials():
    """断言 CORS 在 allow_credentials=True 下绝不含通配符 '*'，且实测拒绝未授权 Origin。"""
    fresh = Settings(_env_file=None)
    assert "*" not in fresh.cors_origins_list
    assert "https://blog.qianxi7988.me" in fresh.cors_origins_list

    cors_middlewares = [m for m in app.user_middleware if m.cls is CORSMiddleware]
    assert len(cors_middlewares) == 1, "app 应注册且仅注册一个 CORSMiddleware"
    cors_kwargs = cors_middlewares[0].kwargs
    if cors_kwargs.get("allow_credentials"):
        origins = cors_kwargs.get("allow_origins") or []
        assert "*" not in origins, "安全红线违规：allow_credentials=True 时禁止 allow_origins 包含 '*'"

    async def _probe_cors() -> None:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            r_allow = await client.options(
                "/api/v1/health",
                headers={
                    "Origin": "https://blog.qianxi7988.me",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert r_allow.headers.get("access-control-allow-origin") == "https://blog.qianxi7988.me"
            assert r_allow.headers.get("access-control-allow-credentials") == "true"

            r_deny = await client.options(
                "/api/v1/health",
                headers={
                    "Origin": "https://evil-attacker.invalid",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert r_deny.headers.get("access-control-allow-origin") is None

    asyncio.run(_probe_cors())


def test_invariant3_fastapi_origin_defense_in_depth_security_headers():
    """验证绕过 Nginx 直连 FastAPI 时，全部响应附带纵深安全头且不覆盖端点自定义头、零缓冲 SSE。"""
    sec_middlewares = [m for m in app.user_middleware if m.cls is SecurityHeadersMiddleware]
    assert len(sec_middlewares) == 1, "app 必须注册 SecurityHeadersMiddleware"

    async def _run() -> None:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            for path, expected_status in (
                ("/", 200),
                ("/health", 200),
                ("/api/v1/health", 200),
                ("/nonexistent-wave19-probe", 404),
                ("/api/v1/admin/ops/system-health", 401),
            ):
                resp = await client.get(path)
                assert resp.status_code == expected_status
                assert resp.headers.get("x-content-type-options") == "nosniff", path
                assert resp.headers.get("x-frame-options") == "SAMEORIGIN", path
                assert resp.headers.get("referrer-policy") == "strict-origin-when-cross-origin", path

        # 独立验证：若端点已显式设置安全头，中间件不覆盖也不重复；SSE 流式响应正常透传
        mini = FastAPI()
        mini.add_middleware(SecurityHeadersMiddleware)

        @mini.get("/custom")
        async def _custom():
            return JSONResponse({"ok": True}, headers={"X-Frame-Options": "DENY"})

        @mini.get("/sse")
        async def _sse():
            async def _gen():
                yield b"data: chunk-1\n\n"
                yield b"data: chunk-2\n\n"

            return StreamingResponse(_gen(), media_type="text/event-stream")

        async with AsyncClient(transport=ASGITransport(app=mini), base_url="http://testserver") as c2:
            r_custom = await c2.get("/custom")
            assert r_custom.headers.get_list("x-frame-options") == ["DENY"]
            assert r_custom.headers.get("x-content-type-options") == "nosniff"
            assert r_custom.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

            r_sse = await c2.get("/sse")
            assert r_sse.status_code == 200
            assert r_sse.headers.get("x-content-type-options") == "nosniff"
            assert "data: chunk-1" in r_sse.text and "data: chunk-2" in r_sse.text

    asyncio.run(_run())


def test_invariant3_nginx_six_security_headers_and_sse_unbuffered():
    """核验 ops/nginx/blog.conf 全量保留 6/6 安全响应头、CF 真实 IP 还原与所有 SSE 流式端点禁用缓冲。"""
    nginx_text = (REPO_ROOT / "ops" / "nginx" / "blog.conf").read_text(encoding="utf-8")

    required_six_headers = (
        "Strict-Transport-Security",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Content-Security-Policy",
    )

    # 1) server 层级与每一个声明了 add_header 的 location 块均必须完整保留 6/6 安全头
    for hdr in required_six_headers:
        assert f"add_header {hdr} " in nginx_text, f"ops/nginx/blog.conf 缺少安全头: {hdr}"

    blocks = _extract_nginx_location_blocks(nginx_text)
    assert len(blocks) >= 15, f"解析到的 Nginx location 块过少: {len(blocks)}"

    missing_hdr_blocks: List[str] = []
    for loc_header, body in blocks:
        if "add_header " in body:
            for hdr in required_six_headers:
                if f"add_header {hdr} " not in body:
                    missing_hdr_blocks.append(f"location {loc_header} 缺少 {hdr}")
    assert missing_hdr_blocks == [], "Nginx child location 丢失继承安全头:\n" + "\n".join(missing_hdr_blocks)

    # 2) 所有 SSE 流式端点必须具备 proxy_buffering off 与 proxy_cache off
    required_sse_locations = (
        "= /api/v1/chat/message/agentic",
        "= /api/v1/chat/message/stream",
        "= /api/v1/chat/prompt-lab/stream",
        "= /api/v1/chat/prompt-optimize/stream",
        "= /api/v1/chat/paper-critic/stream",
        "^~ /api/v1/agent/",
    )
    block_map = {hdr: body for hdr, body in blocks}
    for sse_loc in required_sse_locations:
        assert sse_loc in block_map, f"ops/nginx/blog.conf 缺少 SSE location: {sse_loc}"
        body = block_map[sse_loc]
        assert "proxy_buffering off;" in body, f"{sse_loc} 缺少 proxy_buffering off;"
        assert "proxy_cache off;" in body, f"{sse_loc} 缺少 proxy_cache off;"

    # 3) Cloudflare 真实 IP 还原与防 X-Forwarded-For 伪造
    assert "real_ip_header CF-Connecting-IP;" in nginx_text
    assert "$proxy_add_x_forwarded_for" not in nginx_text
    assert "proxy_set_header X-Forwarded-For $remote_addr;" in nginx_text


# ===========================================================================
# Invariant 4: Zero Hardcoded Public Server IPs & Zero Plaintext Secrets
# ===========================================================================


def test_invariant4_zero_hardcoded_public_server_ips():
    """静态扫描前后端、Nginx、脚本与沙箱源码，断言 0 处硬编码公网服务器 IPv4 地址。"""
    scan_roots = (
        REPO_ROOT / "backend" / "app",
        REPO_ROOT / "frontend" / "src",
        REPO_ROOT / "frontend" / "pages",
        REPO_ROOT / "frontend" / "components",
        REPO_ROOT / "frontend" / "utils",
        REPO_ROOT / "ops" / "nginx",
        REPO_ROOT / "scripts",
        REPO_ROOT / "sandbox",
    )

    # 严格匹配非零前缀十进制四段 IPv4，排除紧邻小数点/版本号的误报
    ipv4_re = re.compile(r"(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])")
    svg_path_attr_re = re.compile(r'\bd="[^"]*"')
    cf_real_ip_line_re = re.compile(r"^\s*set_real_ip_from\s+\d{1,3}(?:\.\d{1,3}){3}/\d{1,2}\s*;")

    # RFC 5737 教学/文档保留网段，非真实公网主机
    doc_nets = (
        ipaddress.IPv4Network("192.0.2.0/24"),
        ipaddress.IPv4Network("198.51.100.0/24"),
        ipaddress.IPv4Network("203.0.113.0/24"),
    )

    hits: List[str] = []
    scanned = 0
    for path in _iter_source_files(scan_roots):
        scanned += 1
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8", errors="ignore")
        # 剔除 TSX/SVG 矢量路径坐标串（如 d="M2.3.8.8..."），避免浮点数拼接误判
        if path.suffix.lower() in {".tsx", ".jsx", ".svg"}:
            text = svg_path_attr_re.sub('d=""', text)

        for lineno, line in enumerate(text.splitlines(), 1):
            # 允许 ops/nginx/blog.conf 中官方 Cloudflare 回源 CIDR 白名单段
            if rel.startswith("ops/nginx/") and cf_real_ip_line_re.match(line):
                continue
            for m in ipv4_re.finditer(line):
                cand = m.group(1)
                octets = cand.split(".")
                if any((len(o) > 1 and o.startswith("0")) or int(o) > 255 for o in octets):
                    continue
                addr = ipaddress.IPv4Address(cand)
                if not addr.is_global:
                    continue
                if any(addr in net for net in doc_nets):
                    continue
                hits.append(f"{rel}:{lineno}: {cand}")

    assert scanned >= 100, f"源码扫描覆盖文件数偏低: {scanned}"
    assert hits == [], "公开仓库检测到疑似硬编码公网服务器 IP:\n" + "\n".join(hits)


def test_invariant4_zero_plaintext_secrets_or_tokens():
    """静态扫描全仓核心代码与 CI 配置，断言 0 处 sk-/ghp_/github_pat_/私钥明文凭据。"""
    scan_roots = (
        REPO_ROOT / "backend" / "app",
        REPO_ROOT / "frontend" / "src",
        REPO_ROOT / "frontend" / "pages",
        REPO_ROOT / "frontend" / "components",
        REPO_ROOT / "frontend" / "utils",
        REPO_ROOT / "ops" / "nginx",
        REPO_ROOT / "scripts",
        REPO_ROOT / "sandbox",
        REPO_ROOT / ".github" / "workflows",
    )

    secret_patterns: Tuple[Tuple[str, re.Pattern[str]], ...] = (
        ("api_sk_token", re.compile(r"\bsk-[a-zA-Z0-9]{20,}\b")),
        ("github_pat_classic", re.compile(r"\bghp_[A-Za-z0-9]{20,}\b")),
        ("github_pat_fine", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
        ("github_oauth", re.compile(r"\bgho_[A-Za-z0-9]{20,}\b")),
        ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
        (
            "private_key_pem",
            re.compile(r"-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----"),
        ),
    )

    leaks: List[str] = []
    for path in _iter_source_files(scan_roots):
        rel = path.relative_to(REPO_ROOT).as_posix()
        text = path.read_text(encoding="utf-8", errors="ignore")
        for lineno, line in enumerate(text.splitlines(), 1):
            for label, pat in secret_patterns:
                if pat.search(line):
                    leaks.append(f"{rel}:{lineno} [{label}]")

    assert leaks == [], "公开仓库检测到疑似明文密钥/令牌:\n" + "\n".join(leaks)


# ===========================================================================
# Invariant 5: Deployment Redlines & Production Runtime Hardening
# ===========================================================================


def test_invariant5_deploy_scripts_never_run_remote_npm_or_vite_build():
    """严守 AGENTS.md 红线 #6：生产服务器部署脚本与 SSH deploy 步骤 0 处执行 npm ci / npm run build / vite build。"""
    forbidden_build_re = re.compile(
        r"\b(?:npm\s+(?:ci|install|run\s+build)|vite\s+build|npx\s+vite)\b"
    )

    # 1) scripts/ci/* 全部可执行代码行中禁止出现远程前端构建命令
    ci_scripts_dir = REPO_ROOT / "scripts" / "ci"
    assert ci_scripts_dir.is_dir()
    ci_scripts = sorted(p for p in ci_scripts_dir.iterdir() if p.is_file())
    assert len(ci_scripts) >= 2

    violations: List[str] = []
    for script_path in ci_scripts:
        code_only = _strip_shell_comments(script_path.read_text(encoding="utf-8"))
        for m in forbidden_build_re.finditer(code_only):
            violations.append(f"{script_path.relative_to(REPO_ROOT).as_posix()}: {m.group(0)}")

    # 2) .github/workflows/ci-cd.yml 的 deploy job 中（全部在生产服务器或上传阶段执行）绝不出现远程构建命令
    ci_yml = (REPO_ROOT / ".github" / "workflows" / "ci-cd.yml").read_text(encoding="utf-8")
    deploy_idx = ci_yml.find("\n  deploy:\n")
    assert deploy_idx != -1, "ci-cd.yml 缺少 deploy job"
    deploy_section = _strip_shell_comments(ci_yml[deploy_idx:])
    for m in forbidden_build_re.finditer(deploy_section):
        violations.append(f".github/workflows/ci-cd.yml [deploy job]: {m.group(0)}")

    assert violations == [], "红线 #6 违规：部署脚本或远端 deploy 步骤包含前端构建命令:\n" + "\n".join(violations)

    # 3) 关键部署安全兜底：前端保留线上目录、后端默认不杀写稿 worker 且支持回滚
    fe_sh = (ci_scripts_dir / "deploy_frontend.sh").read_text(encoding="utf-8")
    for keep_dir in ("uploads", "data", ".well-known", "live2d"):
        assert keep_dir in fe_sh, f"deploy_frontend.sh 必须保留线上目录 {keep_dir}"
    assert "static-cache" in fe_sh

    be_sh = (ci_scripts_dir / "deploy_backend.sh").read_text(encoding="utf-8")
    assert 'RESTART_WORKER="${RESTART_WORKER:-0}"' in be_sh
    assert "回滚" in be_sh


def test_invariant5_non_debug_runtime_hardening_and_openapi_security():
    """验证非 DEBUG 生产基线（关闭 Swagger/ReDoc、弱 JWT 拦截）与 OpenAPI 3.x 鉴权声明完整性。"""
    assert app.docs_url is None, "非 DEBUG 生产模式必须关闭 /docs"
    assert app.redoc_url is None, "非 DEBUG 生产模式必须关闭 /redoc"

    # 弱默认密钥必须触发告警且 strict=True 抛 RuntimeError
    warnings = validate_runtime_security(strict=False)
    assert len(warnings) == 1
    with pytest.raises(RuntimeError):
        validate_runtime_security(strict=True)

    # 强密钥（>= 32 字符）通过严格校验
    with patch("app.main.settings.JWT_SECRET_KEY", "A" * 48):
        assert validate_runtime_security(strict=True) == []

    # OpenAPI 3.x Schema 可正常生成且全部 /api/v1/admin/ops/* 操作均声明安全鉴权方案
    schema = app.openapi()
    assert str(schema.get("openapi", "")).startswith("3.")
    paths = schema.get("paths") or {}
    admin_ops_paths = [p for p in paths if p.startswith("/api/v1/admin/ops/")]
    assert len(admin_ops_paths) >= 15, f"OpenAPI 中 /api/v1/admin/ops/* 路径偏少: {len(admin_ops_paths)}"

    missing_sec: List[str] = []
    for p in admin_ops_paths:
        for method, op in paths[p].items():
            if method.lower() not in {"get", "post", "put", "patch", "delete"}:
                continue
            if not op.get("security"):
                missing_sec.append(f"{method.upper()} {p}")
    assert missing_sec == [], f"OpenAPI 中管理路由缺少 security 声明: {missing_sec}"
