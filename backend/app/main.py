"""
FastAPI 应用入口
"""

from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

try:
    import orjson as _orjson  # noqa: F401
    from fastapi.responses import ORJSONResponse as DefaultJSONResponse
except ImportError:  # pragma: no cover - fallback when orjson is absent
    from fastapi.responses import JSONResponse as DefaultJSONResponse

from .api.v1.feeds import router as feeds_router
from .api.v1.router import api_router
from .api.v1.stats import start_view_beacon_flusher, stop_view_beacon_flusher
from .core.config import settings
from .core.database import close_db, ensure_schema_columns, init_db
from .core.redis import close_redis, init_redis
from .services.chat_media_service import (
    start_ephemeral_purge_worker,
    stop_ephemeral_purge_worker,
)
from .services.sag2.sag2_retriever import warm_tokenizer_async
from .services.storage_service import ensure_upload_dirs, resolve_upload_root

logger = logging.getLogger(__name__)

_DEFAULT_WEAK_JWT_SECRETS = frozenset({
    "",
    "your-super-secret-jwt-key-change-in-production",
    "secret",
    "changeme",
    "dev-secret",
})


def validate_runtime_security(strict: bool = False) -> list[str]:
    """非 DEBUG 模式下检查 JWT_SECRET_KEY 安全基线，输出显式告警并在严格模式下阻断启动。"""
    warnings: list[str] = []
    if not settings.DEBUG:
        secret = (settings.JWT_SECRET_KEY or "").strip()
        if secret in _DEFAULT_WEAK_JWT_SECRETS or len(secret) < 32:
            msg = (
                "SECURITY WARNING: JWT_SECRET_KEY is using a weak/default value "
                "(or length < 32) while DEBUG=False. Set a strong secret in runtime.env!"
            )
            warnings.append(msg)
            logger.critical(msg)
            print(f"🚨 {msg}")
    if strict and warnings:
        raise RuntimeError("; ".join(warnings))
    return warnings


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    应用生命周期管理
    启动时初始化数据库与默认配置，关闭时清理连接
    """
    print("🚀 正在启动应用...")

    # 非 DEBUG 模式下执行密钥安全守卫（STRICT_SECURITY_CHECKS=1 时强拦截）
    strict_sec = os.getenv("STRICT_SECURITY_CHECKS", "").strip().lower() in ("1", "true", "yes")
    validate_runtime_security(strict=strict_sec)

    # 后台预热中文分词字典，避免首个中文统一搜索冷查询受 jieba 词典加载拖慢
    warm_tokenizer_async()

    # 创建持久化上传目录（images / avatars / forum）
    ensure_upload_dirs()
    print("✅ 上传目录已准备就绪")

    # 初始化数据库表（DEBUG 模式下自动初始化并建超管）
    if settings.DEBUG:
        try:
            await init_db()
            print("✅ 数据库表已初始化")

            from .services.init_data import init_super_admin
            await init_super_admin()
        except Exception as e:
            print(f"⚠️ 初始化数据库时出错: {e}")
            print("提示：请确保数据库配置正确，或者手动运行 Alembic 迁移")

    # 无条件补齐新表、垂直正文表、复合索引、FTS5 与新增列（含 DEBUG=false 的生产环境）
    try:
        await ensure_schema_columns()
    except Exception as e:
        print(f"❌ schema 补列失败，服务可能不可用: {e}")
        raise

    # 生产/开发无条件执行幂等配置补齐、老白名单迁移与默认社区版块初始化
    try:
        from .services.init_data import ensure_default_data
        await ensure_default_data()
    except Exception as e:
        print(f"⚠️ 初始化默认数据出错: {e}")

    print("✅ 应用启动完成")
    if settings.DEBUG:
        print(f"📖 API 文档地址: http://{settings.APP_HOST}:{settings.APP_PORT}/docs")

    # 初始化缓存、异步批量浏览量落盘任务与匿名 24h 临时对话/附件物理清理任务
    await init_redis()
    start_view_beacon_flusher()
    start_ephemeral_purge_worker()

    yield

    print("🔄 正在关闭应用...")
    await stop_ephemeral_purge_worker()
    await stop_view_beacon_flusher()
    await close_redis()
    await close_db()
    print("✅ 应用已关闭")


_DEFAULT_SECURITY_HEADERS: tuple[tuple[bytes, bytes], ...] = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"SAMEORIGIN"),
    (b"referrer-policy", b"strict-origin-when-cross-origin"),
)


class SecurityHeadersMiddleware:
    """源站应用层纵深防御安全响应头中间件（纯 ASGI，零 SSE 缓冲，仅补齐缺失头）。"""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_security_headers(message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                existing = {name.lower() for name, _ in headers}
                for name, value in _DEFAULT_SECURITY_HEADERS:
                    if name not in existing:
                        headers.append((name, value))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


# 创建 FastAPI 应用（默认启用 ORJSONResponse 提速序列化；非 DEBUG 关闭公开 Swagger/ReDoc）
app = FastAPI(
    title="DevLog API",
    description="个人技术博客后端 API",
    version="1.0.0",
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url="/redoc" if settings.DEBUG else None,
    lifespan=lifespan,
    redirect_slashes=False,  # 禁用自动斜杠重定向，避免 307
    default_response_class=DefaultJSONResponse,
)

# 配置 CORS（显式白名单收敛，杜绝 allow_origins=["*"] + allow_credentials=True）
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 源站应用层纵深防御安全头（绕过 Nginx 直连时同样生效，仅补齐未设置的响应头）
app.add_middleware(SecurityHeadersMiddleware)

# 注册 API 路由与根路径开放订阅/发现路由（/feed.xml, /rss.xml, /atom.xml, /feed.json, /sitemap.xml, /llms.txt）
app.include_router(api_router, prefix="/api/v1")
app.include_router(feeds_router)

# 兼容开发期本地直接访问 /uploads（线上持久化读取主要走 /api/v1/upload/files/）
upload_path = resolve_upload_root()
if os.path.exists(upload_path):
    app.mount("/uploads", StaticFiles(directory=upload_path), name="uploads")


@app.get("/", tags=["Root"])
async def root():
    """根路径"""
    payload = {
        "message": "欢迎访问 DevLog API",
        "version": "1.0.0",
    }
    if settings.DEBUG:
        payload["docs"] = "/docs"
    return payload


@app.get("/health", tags=["Health"])
async def health_check():
    """健康检查"""
    return {"status": "healthy"}
