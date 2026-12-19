"""
进程内限流依赖工厂（2026-09-24 用户系统改造；Wave 7 防内存泄漏 LRU 加固）

滑动窗口计数实现：每个 (name, key) 维护一个窗口内的时间戳列表，超限抛 429 并返回标准 Retry-After 响应头。

防内存泄漏保护：
- 每个规则桶使用 `OrderedDict` 维护访问顺序，硬容量上限 `MAX_BUCKETS = 8192`；
- 周期性（`SWEEP_INTERVAL_SECONDS = 60`）以及触达容量上限时优先清理已过期桶，
  仍超限时按 LRU 淘汰最老桶，防止恶意随机 IP 洪泛撑爆 3.6GB 宿主机内存。

精度说明（已知天花板，接受）：
- 生产 uvicorn 跑 2 workers，本模块是进程内 dict，每个 worker 各持一份桶，
  实际限流精度减半（limit=5 实际最多放行 ~2*5 次/窗口），对防刷场景够用。
  需要跨进程精确限流时再换 Redis（ponytail: 升级路径 = core/redis.py 的 cache_get/set 加计数原语）。
- 单事件循环内无 await 竞争点，dict 读写不需要锁；
  time.monotonic() 不受系统时钟回拨影响。
"""

from collections import OrderedDict
import math
import time
from typing import Dict, List, MutableMapping, Optional

from fastapi import Depends, HTTPException, Request, status

from ..models.user import User
from .deps import get_current_user

# 单规则最大桶数硬上限（LRU 淘汰最老桶，防止随机 IP 洪泛撑爆内存）
MAX_BUCKETS: int = 8192
# 周期性全量过期清理间隔（秒）
SWEEP_INTERVAL_SECONDS: float = 60.0

# name -> OrderedDict[key, 窗口内命中时间戳列表]
_buckets: Dict[str, OrderedDict[str, List[float]]] = {}
# (id(buckets), name) -> 上次周期性清理的 monotonic 时间戳
_last_sweep_at: Dict[tuple[int, str], float] = {}


def _prune_expired(
    store: OrderedDict[str, List[float]],
    now: float,
    window_seconds: float,
) -> int:
    """移除窗口内已无有效时间戳的过期桶，返回清理数量。"""
    expired_keys = [
        k for k, ts in store.items() if not ts or now - ts[-1] >= window_seconds
    ]
    for k in expired_keys:
        store.pop(k, None)
    return len(expired_keys)


def consume_sliding_window(
    buckets: MutableMapping[str, MutableMapping[str, List[float]]],
    name: str,
    key: str,
    limit: int,
    window_seconds: int,
    *,
    now: Optional[float] = None,
    max_buckets: Optional[int] = None,
    sweep_interval: Optional[float] = None,
) -> None:
    """在指定滑动窗口桶字典中消费一次配额；超限抛 429 并附带 Retry-After 头。

    支持任意外部传入的 `buckets`（如 `forum._memory_rl_buckets`）复用同一套
    周期清理 + OrderedDict LRU 硬上限保护，保证单点加固全站生效。
    """
    current_now = time.monotonic() if now is None else float(now)
    cap = max(1, int(MAX_BUCKETS if max_buckets is None else max_buckets))
    interval = float(SWEEP_INTERVAL_SECONDS if sweep_interval is None else sweep_interval)

    raw_store = buckets.get(name)
    if raw_store is None:
        store: OrderedDict[str, List[float]] = OrderedDict()
        buckets[name] = store
        _last_sweep_at.pop((id(buckets), name), None)
    elif isinstance(raw_store, OrderedDict):
        store = raw_store
    else:
        store = OrderedDict(raw_store)
        buckets[name] = store

    sweep_key = (id(buckets), name)
    last_sweep = _last_sweep_at.get(sweep_key, 0.0)
    should_sweep = (
        len(store) > 0
        and (
            (current_now - last_sweep >= interval)
            or (len(store) >= cap)
        )
    )
    if should_sweep:
        _prune_expired(store, current_now, window_seconds)
        _last_sweep_at[sweep_key] = current_now

    existing = store.get(key)
    hits = [t for t in existing if current_now - t < window_seconds] if existing else []

    if len(hits) >= limit:
        if hits:
            remaining = window_seconds - (current_now - hits[0])
            retry_after = max(1, int(math.ceil(remaining)))
            store[key] = hits
            store.move_to_end(key)
        else:
            retry_after = max(1, int(math.ceil(window_seconds)))
            store.pop(key, None)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="操作过于频繁，请稍后再试",
            headers={"Retry-After": str(retry_after)},
        )

    hits.append(current_now)
    if key in store:
        store[key] = hits
        store.move_to_end(key)
    else:
        # 触达硬上限时淘汰最老桶（OrderedDict 队首即最久未活跃 key）
        while len(store) >= cap:
            store.popitem(last=False)
        store[key] = hits


def rate_limit(name: str, limit: int, window_seconds: int, key_scope: str = "ip"):
    """限流依赖工厂。

    Args:
        name: 限流规则名（隔离不同端点的桶）
        limit: 窗口内允许的次数
        window_seconds: 窗口长度（秒）
        key_scope: "ip" 按客户端 IP 维度（匿名请求也生效，不做认证）；
                   "user" 按当前登录用户 id 维度（需要有效 token，未认证会被 get_current_user 拦 401）
    """
    if key_scope not in ("ip", "user"):
        raise ValueError(f"key_scope 必须是 ip/user，收到: {key_scope!r}")

    def _consume(key: str) -> None:
        consume_sliding_window(
            _buckets,
            name=name,
            key=key,
            limit=limit,
            window_seconds=window_seconds,
        )

    if key_scope == "user":
        # 只有 user 维度才解析认证：ip 维度绝不碰 get_current_user，
        # 否则匿名请求会被它的 401 拦住（访客评论/注册都必须能过）
        async def _check_user(user: User = Depends(get_current_user)) -> None:
            _consume(f"user:{user.id}")

        return _check_user

    async def _check_ip(request: Request) -> None:
        client = request.client
        _consume(f"ip:{client.host if client else 'unknown'}")

    return _check_ip
