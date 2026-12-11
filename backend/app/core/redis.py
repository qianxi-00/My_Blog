"""
Redis 缓存服务 + 进程内版本化字节缓存降级

当 REDIS_ENABLED=false 或 Redis 不可用时，自动降级至 core/cache.py 的
LocalVersionedBytesCache（支持 SQLite PRAGMA data_version 跨 worker 失效）。
"""

import logging
from typing import Optional, Any, Tuple

import redis.asyncio as aioredis

from .cache import (
    compute_etag,
    dumps_bytes,
    loads_bytes,
    local_cache,
)
from .config import settings

logger = logging.getLogger(__name__)

# ---- 全局 Redis 连接池 ----
_redis_pool: Optional[aioredis.Redis] = None


async def init_redis() -> aioredis.Redis | None:
    """初始化 Redis 连接池（应用启动时调用）"""
    global _redis_pool

    if not getattr(settings, "REDIS_ENABLED", True):
        logger.info("ℹ️ Redis 已禁用（REDIS_ENABLED=false），启用进程内版本化字节缓存")
        _redis_pool = None
        return None

    try:
        _redis_pool = aioredis.Redis(
            host=settings.REDIS_HOST,
            port=settings.REDIS_PORT,
            password=settings.REDIS_PASSWORD or None,
            db=settings.REDIS_DB,
            decode_responses=True,
            socket_connect_timeout=max(1, int(getattr(settings, "REDIS_CONNECT_TIMEOUT", 1) or 1)),
            socket_timeout=max(1, int(getattr(settings, "REDIS_SOCKET_TIMEOUT", 1) or 1)),
            retry_on_timeout=False,
            health_check_interval=30,
        )
        await _redis_pool.ping()
        logger.info("✅ Redis 连接成功 (%s:%s)", settings.REDIS_HOST, settings.REDIS_PORT)
        return _redis_pool
    except Exception as e:
        logger.warning("⚠️ Redis 连接失败，降级使用进程内版本化字节缓存: %s", e)
        _redis_pool = None
        return None


async def close_redis():
    """关闭 Redis 连接及本地缓存只读版本连接（应用关闭时调用）"""
    global _redis_pool
    if _redis_pool:
        await _redis_pool.close()
        _redis_pool = None
        logger.info("✅ Redis 连接已关闭")
    local_cache.close()


def get_redis() -> Optional[aioredis.Redis]:
    """获取 Redis 实例（可能为 None）"""
    return _redis_pool


async def cache_get(key: str) -> Optional[Any]:
    """从缓存获取 JSON 数据（Redis 优先，不可用时自动走进程内版本化缓存）。"""
    if _redis_pool:
        try:
            raw = await _redis_pool.get(key)
            if raw is not None:
                return loads_bytes(raw)
        except Exception as e:
            logger.warning("cache_get(%s) 失败: %s", key, e)
    return local_cache.get_json(key)


async def cache_set(key: str, value: Any, ttl: int = 60):
    """写入 JSON 缓存（Redis 不可用时写入进程内版本化字节缓存）。"""
    payload_bytes, _ = local_cache.set_json(key, value, ttl=ttl)
    if _redis_pool:
        try:
            await _redis_pool.set(key, payload_bytes.decode("utf-8"), ex=ttl)
        except Exception as e:
            logger.warning("cache_set(%s) 失败: %s", key, e)


async def cache_get_bytes(key: str) -> Optional[Tuple[bytes, str]]:
    """读取预序列化 JSON bytes + ETag，用于热点公开只读接口零二次序列化直出。"""
    hit = local_cache.get_bytes(key)
    if hit is not None:
        return hit
    if _redis_pool:
        try:
            raw = await _redis_pool.get(key)
            if raw is not None:
                raw_bytes = raw.encode("utf-8") if isinstance(raw, str) else raw
                etag = local_cache.set_bytes(key, raw_bytes, ttl=30)
                return raw_bytes, etag
        except Exception as e:
            logger.warning("cache_get_bytes(%s) 失败: %s", key, e)
    return None


async def cache_set_bytes(key: str, value: Any, ttl: int = 60) -> Tuple[bytes, str]:
    """将对象（或原始 bytes）序列化并存入预序列化字节缓存，返回 (bytes, etag)。"""
    if isinstance(value, (bytes, bytearray)):
        payload_bytes = bytes(value)
        etag = local_cache.set_bytes(key, payload_bytes, ttl=ttl)
    else:
        payload_bytes = dumps_bytes(value)
        etag = compute_etag(payload_bytes)
        local_cache.set_bytes(key, payload_bytes, ttl=ttl, etag=etag)

    if _redis_pool:
        try:
            await _redis_pool.set(key, payload_bytes.decode("utf-8"), ex=ttl)
        except Exception as e:
            logger.warning("cache_set_bytes(%s) 失败: %s", key, e)
    return payload_bytes, etag


async def cache_delete(key: str):
    """删除单个缓存键"""
    local_cache.delete(key)
    if _redis_pool:
        try:
            await _redis_pool.delete(key)
        except Exception as e:
            logger.warning("cache_delete(%s) 失败: %s", key, e)


async def cache_delete_pattern(pattern: str):
    """按模式批量删除缓存键（如 articles:*）"""
    local_cache.delete_pattern(pattern)
    if _redis_pool:
        try:
            cursor = 0
            while True:
                cursor, keys = await _redis_pool.scan(cursor=cursor, match=pattern, count=100)
                if keys:
                    await _redis_pool.delete(*keys)
                if cursor == 0:
                    break
        except Exception as e:
            logger.warning("cache_delete_pattern(%s) 失败: %s", pattern, e)


class CacheKeys:
    """缓存键名称空间"""

    ARTICLES_LIST = "articles:list"
    ARTICLE_DETAIL = "articles:detail"
    ARTICLES_TAGS = "articles:tags"
    ARTICLES_CATEGORIES = "articles:categories"
    ARTICLES_ARCHIVES = "articles:archives"

    SETTINGS_PUBLIC = "settings:public"
    SETTINGS_ALL = "settings:all"

    STATS_OVERVIEW = "stats:overview"
    STATS_DAILY = "stats:daily"
    STATS_POPULAR = "stats:popular"
    STATS_HOME_BOOTSTRAP = "stats:home_bootstrap"
    STATS_PUBLIC_OVERVIEW = "stats:public_overview"

    PROMPTS_LIST = "prompts:list"
    PROMPT_DETAIL = "prompts:detail"

    COMMENTS_ARTICLE = "comments:article"

    @staticmethod
    def article_detail(article_id: int) -> str:
        return f"articles:detail:{article_id}"

    @staticmethod
    def article_slug(slug: str) -> str:
        return f"articles:slug:{slug}"

    @staticmethod
    def articles_list(**params) -> str:
        import hashlib
        param_str = "&".join(f"{k}={v}" for k, v in sorted(params.items()) if v is not None)
        h = hashlib.md5(param_str.encode()).hexdigest()[:12]
        return f"articles:list:{h}"

    @staticmethod
    def prompts_list(**params) -> str:
        import hashlib
        param_str = "&".join(f"{k}={v}" for k, v in sorted(params.items()) if v is not None)
        h = hashlib.md5(param_str.encode()).hexdigest()[:12]
        return f"prompts:list:{h}"

    @staticmethod
    def prompt_detail(prompt_id: int) -> str:
        return f"prompts:detail:{prompt_id}"

    @staticmethod
    def stats_daily(days: int) -> str:
        return f"stats:daily:{days}"

    @staticmethod
    def comments_article(article_id: int) -> str:
        return f"comments:article:{article_id}"
