"""
边缘缓存清理服务（Cloudflare Purge API + Nginx 本地缓存失效钩子）

设计原则：
- 仅在配置了 CF_ZONE_ID 与 CF_API_TOKEN 环境变量时调用 Cloudflare API，未配置时静默 no-op。
- 严禁将任何凭证写入代码或日志。
- 所有清理操作最佳努力执行（best-effort），异常仅记 warning，绝不阻断业务写请求。
"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
from pathlib import Path
from typing import Coroutine, Iterable, Optional, Set

import httpx

from ..core.config import settings

logger = logging.getLogger(__name__)

_BACKGROUND_TASKS: Set[asyncio.Task] = set()
_CF_PURGE_TIMEOUT = 6.0
_CF_PURGE_BATCH_LIMIT = 30


def _site_origin() -> str:
    raw = (os.environ.get("SITE_URL") or getattr(settings, "SITE_URL", "") or "").strip().rstrip("/")
    if not raw or "localhost" in raw or "127.0.0.1" in raw:
        return os.environ.get("PUBLIC_SITE_ORIGIN", "").strip().rstrip("/") or raw
    return raw


def _build_full_urls(paths: Iterable[str]) -> list[str]:
    origin = _site_origin()
    urls: list[str] = []
    seen: set[str] = set()
    for p in paths:
        if not p:
            continue
        if p.startswith("http://") or p.startswith("https://"):
            full = p
        elif origin:
            full = f"{origin}/{p.lstrip('/')}"
        else:
            continue
        if full not in seen:
            seen.add(full)
            urls.append(full)
    return urls


def invalidate_nginx_cache() -> int:
    """可选清理本地 Nginx proxy_cache 目录（仅当 NGINX_CACHE_DIR 已配置且可写时生效）。"""
    cache_dir = (os.environ.get("NGINX_CACHE_DIR") or "").strip()
    if not cache_dir:
        return 0
    root = Path(cache_dir)
    if not root.exists() or not root.is_dir():
        return 0
    removed = 0
    try:
        for child in root.iterdir():
            try:
                if child.is_dir():
                    shutil.rmtree(child, ignore_errors=True)
                else:
                    child.unlink(missing_ok=True)
                removed += 1
            except Exception:
                continue
    except Exception as exc:
        logger.debug("Nginx cache dir cleanup skipped (%s): %s", cache_dir, exc)
    return removed


async def purge_urls(paths: Iterable[str]) -> bool:
    """按精确 URL 批量清理 Cloudflare 边缘缓存；未配置凭证时静默 no-op。"""
    invalidate_nginx_cache()

    zone_id = (os.environ.get("CF_ZONE_ID") or "").strip()
    api_token = (os.environ.get("CF_API_TOKEN") or "").strip()
    if not zone_id or not api_token:
        return False

    full_urls = _build_full_urls(paths)
    if not full_urls:
        return False

    endpoint = f"https://api.cloudflare.com/client/v4/zones/{zone_id}/purge_cache"
    headers = {
        "Authorization": f"Bearer {api_token}",
        "Content-Type": "application/json",
    }

    ok = True
    try:
        async with httpx.AsyncClient(timeout=_CF_PURGE_TIMEOUT) as client:
            for i in range(0, len(full_urls), _CF_PURGE_BATCH_LIMIT):
                batch = full_urls[i : i + _CF_PURGE_BATCH_LIMIT]
                resp = await client.post(endpoint, headers=headers, json={"files": batch})
                if resp.status_code >= 400:
                    ok = False
                    logger.warning(
                        "Cloudflare cache purge failed: status=%s urls=%d",
                        resp.status_code,
                        len(batch),
                    )
    except Exception as exc:
        ok = False
        logger.warning("Cloudflare cache purge error: %s", exc)
    return ok


async def purge_hotspot(
    topic_id: Optional[int] = None,
    extra_topic_ids: Optional[Iterable[int]] = None,
) -> None:
    paths = [
        "/api/v1/hotspots",
        "/api/v1/hotspots/meta",
        "/api/v1/hotspots/paths",
        "/api/v1/hotspots/featured",
        "/api/v1/stats/home-bootstrap",
        "/api/v1/stats/public-overview",
        "/data/hotspots-meta.json",
        "/data/home-bootstrap.json",
    ]
    all_ids: list[int] = []
    if topic_id is not None:
        all_ids.append(int(topic_id))
    if extra_topic_ids:
        for eid in extra_topic_ids:
            if eid is not None and int(eid) not in all_ids:
                all_ids.append(int(eid))
    for tid in all_ids:
        paths.extend([
            f"/api/v1/hotspots/{tid}",
            f"/api/v1/hotspots/{tid}/sources",
            f"/content/hotspots/{tid}.json",
            f"/hotspots/{tid}",
        ])
    await purge_urls(paths)


async def purge_article(article_id: Optional[int] = None, slug: Optional[str] = None) -> None:
    paths = [
        "/api/v1/articles",
        "/api/v1/articles/archives",
        "/api/v1/articles/tags",
        "/api/v1/articles/categories",
        "/api/v1/stats/home-bootstrap",
        "/api/v1/stats/public-overview",
        "/data/home-bootstrap.json",
    ]
    if article_id is not None:
        paths.extend([
            f"/api/v1/articles/{article_id}",
            f"/content/articles/{article_id}.json",
            f"/articles/{article_id}",
        ])
    if slug:
        paths.extend([
            f"/api/v1/articles/slug/{slug}",
            f"/article/{slug}",
        ])
    await purge_urls(paths)


async def purge_settings() -> None:
    await purge_urls([
        "/api/v1/settings/public",
        "/api/v1/stats/home-bootstrap",
        "/data/home-bootstrap.json",
    ])


async def purge_prompts(prompt_id: Optional[int] = None) -> None:
    paths = [
        "/api/v1/prompts",
        "/api/v1/stats/public-overview",
    ]
    if prompt_id is not None:
        paths.append(f"/api/v1/prompts/{prompt_id}")
    await purge_urls(paths)


def schedule_purge(coro: Coroutine) -> None:
    """以非阻塞后台任务调度缓存清理，避免 Cloudflare 网络延迟拖慢写接口。"""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        coro.close()
        return

    task = loop.create_task(coro)
    _BACKGROUND_TASKS.add(task)

    def _done(t: asyncio.Task) -> None:
        _BACKGROUND_TASKS.discard(t)
        if t.cancelled():
            return
        exc = t.exception()
        if exc is not None:
            logger.warning("Background cache purge failed: %s", exc)

    task.add_done_callback(_done)
