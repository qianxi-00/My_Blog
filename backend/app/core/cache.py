"""
进程内版本化预序列化字节缓存（替代 REDIS_ENABLED=false 时的空实现）

核心设计：
1. 预序列化 JSON bytes + 弱 ETag（blake2b 64-bit）直接入 LRU+TTL，
   命中后直接构造 Response(content=raw_bytes, media_type="application/json")，
   跳过 SQLAlchemy ORM + Pydantic 二次校验与 JSON 重复序列化。
2. 跨 worker 一致性：在 SQLite WAL 模式下维护独立只读连接的 PRAGMA data_version
   检查（节流 250ms 一次，单次耗时 ~6us），任一 worker 或独立后台进程（如
   blog-hotspot-worker）提交写事务后自动清空本进程陈旧缓存，零外部依赖。
3. 严格控制内存上限（默认 1024 条 / 32MB），并在公开响应上统一输出
   Cache-Control + ETag + 304 Not Modified；认证/管理端强制 private, no-store。
"""

from __future__ import annotations

import fnmatch
import hashlib
import json
import logging
import os
import sqlite3
import threading
import time
from collections import OrderedDict
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Optional, Tuple

from fastapi import Request, Response

try:
    import orjson as _orjson
except ImportError:  # pragma: no cover - fallback when orjson is absent
    _orjson = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

PUBLIC_CACHE_MAX_AGE = 60
PUBLIC_CACHE_S_MAXAGE = 300
PUBLIC_CACHE_SWR = 600
PUBLIC_CACHE_CONTROL = (
    f"public, max-age={PUBLIC_CACHE_MAX_AGE}, "
    f"s-maxage={PUBLIC_CACHE_S_MAXAGE}, "
    f"stale-while-revalidate={PUBLIC_CACHE_SWR}"
)
PRIVATE_NO_STORE = "private, no-store"


def _json_default(obj: Any) -> Any:
    if isinstance(obj, Decimal):
        return str(obj)
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    if hasattr(obj, "model_dump"):
        return obj.model_dump(mode="json")
    return str(obj)


def dumps_bytes(value: Any) -> bytes:
    """将 Python 对象序列化为 UTF-8 JSON bytes（优先 orjson）。"""
    if _orjson is not None:
        return _orjson.dumps(value, default=_json_default)
    return json.dumps(value, default=_json_default, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def loads_bytes(raw: bytes | str) -> Any:
    """将 JSON bytes/str 反序列化为 Python 对象（优先 orjson）。"""
    if _orjson is not None:
        return _orjson.loads(raw)
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8")
    return json.loads(raw)


def compute_etag(payload: bytes) -> str:
    """计算弱 ETag（blake2b 64-bit，C 实现极速且碰撞概率可忽略）。"""
    digest = hashlib.blake2b(payload, digest_size=8).hexdigest()
    return f'W/"{digest}"'


def _strip_weak_prefix(tag: str) -> str:
    tag = tag.strip()
    if tag.startswith("W/") or tag.startswith("w/"):
        return tag[2:].strip()
    return tag


def etag_matches(request: Optional[Request], etag: str) -> bool:
    """按 RFC 7232 弱比较规则检查请求头 If-None-Match 是否命中 ETag。"""
    if request is None or not etag:
        return False
    inm = request.headers.get("if-none-match")
    if not inm:
        return False
    inm = inm.strip()
    if inm == "*":
        return True
    target = _strip_weak_prefix(etag)
    for part in inm.split(","):
        if _strip_weak_prefix(part) == target:
            return True
    return False


def build_public_cache_control(
    max_age: int = PUBLIC_CACHE_MAX_AGE,
    s_maxage: int = PUBLIC_CACHE_S_MAXAGE,
    swr: int = PUBLIC_CACHE_SWR,
) -> str:
    return f"public, max-age={max_age}, s-maxage={s_maxage}, stale-while-revalidate={swr}"


def build_public_json_response(
    request: Optional[Request],
    payload_bytes: bytes,
    etag: str,
    *,
    max_age: int = PUBLIC_CACHE_MAX_AGE,
    s_maxage: int = PUBLIC_CACHE_S_MAXAGE,
    swr: int = PUBLIC_CACHE_SWR,
) -> Response:
    """直接返回带 Cache-Control + ETag 的预序列化 JSON 响应（支持 304）。"""
    headers = {
        "Cache-Control": build_public_cache_control(max_age=max_age, s_maxage=s_maxage, swr=swr),
        "ETag": etag,
        "Vary": "Accept-Encoding",
    }
    if etag_matches(request, etag):
        return Response(status_code=304, headers=headers)
    return Response(content=payload_bytes, media_type="application/json", headers=headers)


def set_private_no_store(response: Response) -> None:
    """认证/管理端响应强制禁止公共缓存与浏览器持久缓存。"""
    response.headers["Cache-Control"] = PRIVATE_NO_STORE
    response.headers["Vary"] = "Authorization"


class LocalVersionedBytesCache:
    """带 SQLite PRAGMA data_version 跨进程感知的有界 LRU+TTL 字节缓存。"""

    def __init__(
        self,
        *,
        max_entries: int = 1024,
        max_bytes: int = 32 * 1024 * 1024,
        version_check_interval: float = 0.25,
    ) -> None:
        self._max_entries = max_entries
        self._max_bytes = max_bytes
        self._version_check_interval = version_check_interval

        self._lock = threading.Lock()
        # key -> (payload_bytes, etag, expires_at)
        self._store: OrderedDict[str, Tuple[bytes, str, float]] = OrderedDict()
        self._current_bytes: int = 0

        self._ro_conn: Optional[sqlite3.Connection] = None
        self._ro_db_path: Optional[str] = None
        self._last_data_version: Optional[int] = None
        self._last_version_check: float = 0.0
        self._local_epoch: int = 0

    def _resolve_sqlite_path(self) -> Optional[str]:
        try:
            from .config import settings
            if settings.DB_TYPE != "sqlite":
                return None
            db_path = settings.DB_PATH
            if not db_path or db_path == ":memory:":
                return None
            return db_path
        except Exception:
            return None

    def _ensure_ro_conn_locked(self) -> Optional[sqlite3.Connection]:
        db_path = self._resolve_sqlite_path()
        if not db_path or not os.path.exists(db_path):
            return None
        if self._ro_conn is not None and self._ro_db_path == db_path:
            return self._ro_conn
        if self._ro_conn is not None:
            try:
                self._ro_conn.close()
            except Exception:
                pass
            self._ro_conn = None
        try:
            conn = sqlite3.connect(
                f"file:{db_path}?mode=ro",
                uri=True,
                timeout=1.0,
                check_same_thread=False,
            )
            conn.execute("PRAGMA busy_timeout=1000")
            self._ro_conn = conn
            self._ro_db_path = db_path
            return conn
        except Exception:
            return None

    def _sync_db_version_locked(self, now: float, force: bool = False) -> None:
        if not force and (now - self._last_version_check) < self._version_check_interval:
            return
        self._last_version_check = now
        conn = self._ensure_ro_conn_locked()
        if conn is None:
            return
        try:
            row = conn.execute("PRAGMA data_version").fetchone()
            if not row:
                return
            ver = int(row[0])
            if self._last_data_version is not None and ver != self._last_data_version:
                self._store.clear()
                self._current_bytes = 0
                self._local_epoch += 1
            self._last_data_version = ver
        except Exception:
            # 数据库重建或文件替换时重连
            try:
                conn.close()
            except Exception:
                pass
            self._ro_conn = None

    def _evict_if_needed_locked(self) -> None:
        while self._store and (
            len(self._store) > self._max_entries or self._current_bytes > self._max_bytes
        ):
            _, (old_bytes, _, _) = self._store.popitem(last=False)
            self._current_bytes = max(0, self._current_bytes - len(old_bytes))

    def get_bytes(self, key: str) -> Optional[Tuple[bytes, str]]:
        now = time.monotonic()
        with self._lock:
            self._sync_db_version_locked(now)
            entry = self._store.get(key)
            if entry is None:
                return None
            payload_bytes, etag, expires_at = entry
            if expires_at <= now:
                self._store.pop(key, None)
                self._current_bytes = max(0, self._current_bytes - len(payload_bytes))
                return None
            self._store.move_to_end(key)
            return payload_bytes, etag

    def set_bytes(
        self,
        key: str,
        payload_bytes: bytes,
        ttl: int = 60,
        etag: Optional[str] = None,
    ) -> str:
        resolved_etag = etag or compute_etag(payload_bytes)
        if ttl <= 0 or len(payload_bytes) > self._max_bytes // 2:
            return resolved_etag
        now = time.monotonic()
        expires_at = now + ttl
        with self._lock:
            self._sync_db_version_locked(now)
            old = self._store.pop(key, None)
            if old is not None:
                self._current_bytes = max(0, self._current_bytes - len(old[0]))
            self._store[key] = (payload_bytes, resolved_etag, expires_at)
            self._current_bytes += len(payload_bytes)
            self._evict_if_needed_locked()
        return resolved_etag

    def get_json(self, key: str) -> Optional[Any]:
        hit = self.get_bytes(key)
        if hit is None:
            return None
        try:
            return loads_bytes(hit[0])
        except Exception:
            self.delete(key)
            return None

    def set_json(self, key: str, value: Any, ttl: int = 60) -> Tuple[bytes, str]:
        payload_bytes = dumps_bytes(value)
        etag = self.set_bytes(key, payload_bytes, ttl=ttl)
        return payload_bytes, etag

    def delete(self, key: str) -> None:
        with self._lock:
            old = self._store.pop(key, None)
            if old is not None:
                self._current_bytes = max(0, self._current_bytes - len(old[0]))

    def delete_pattern(self, pattern: str) -> None:
        with self._lock:
            to_delete = [k for k in self._store.keys() if fnmatch.fnmatchcase(k, pattern)]
            for k in to_delete:
                old = self._store.pop(k, None)
                if old is not None:
                    self._current_bytes = max(0, self._current_bytes - len(old[0]))

    def clear(self) -> None:
        with self._lock:
            self._store.clear()
            self._current_bytes = 0
            self._local_epoch += 1

    def bump_version(self) -> None:
        """强制刷新本进程对 SQLite data_version 的感知。"""
        with self._lock:
            self._sync_db_version_locked(time.monotonic(), force=True)

    def close(self) -> None:
        with self._lock:
            if self._ro_conn is not None:
                try:
                    self._ro_conn.close()
                except Exception:
                    pass
                self._ro_conn = None
            self._store.clear()
            self._current_bytes = 0


# 全局单进程字节缓存实例
local_cache = LocalVersionedBytesCache()
