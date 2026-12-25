"""Wave 7 Backend Tests: Rate Limiter Memory-Leak Hardening, Modular Services & Wave 7 Route Pre-Mounting.

Covers:
1. `app.core.ratelimit`:
   - `MAX_BUCKETS = 8192` hard ceiling prevents unbounded memory growth under random IP flooding.
   - `OrderedDict` LRU eviction retains recently active keys and evicts the oldest untouched bucket.
   - Periodic expiry sweep clears stale buckets before LRU eviction.
   - Standard `Retry-After` response header emitted on HTTP 429 (both FastAPI dependency & direct engine).
   - Backward compatibility of `rate_limit(..., key_scope="ip"|"user")` & `_buckets.clear()`.
2. `app.services.quality_audit_service`:
   - Pure Anti-Slop defect detection, non-mermaid code block counting, radar scoring & ordering,
     and read-only storage telemetry.
3. `app.services.forum_service`:
   - Gravity hot-score decay, desensitized SHA-256 `actor_hash` (CF/XFF priority, zero PII leak),
     poll serialization/parsing, and shared LRU-protected `_memory_rl_buckets`.
4. `app.api.v1.router`:
   - Zero-conflict `try ... except ImportError` pre-mounting for Wave 7 `benchmarks` & `roadmaps`.
"""

from __future__ import annotations

import asyncio
import importlib
import sys
import types
from collections import OrderedDict
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi import APIRouter, Depends, FastAPI, HTTPException
from starlette.requests import Request

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1 import admin_ops as admin_ops_api
from app.api.v1 import forum as forum_api
from app.core import ratelimit as rl_mod
from app.services import forum_service, quality_audit_service


def _make_request(
    client_host: str = "198.51.100.10",
    headers: dict[str, str] | None = None,
) -> Request:
    raw_headers = [
        (k.lower().encode("latin-1"), v.encode("latin-1"))
        for k, v in (headers or {}).items()
    ]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/test",
        "headers": raw_headers,
        "client": (client_host, 12345),
    }
    return Request(scope)


# ------------------------------------------------------------------ #
#  1. Rate Limiter Memory-Leak Hardening & Retry-After
# ------------------------------------------------------------------ #


def test_ratelimit_flood_respects_max_buckets_8192_cap():
    """Flooding > 10,000 random IPs must never exceed MAX_BUCKETS (8192)."""
    assert rl_mod.MAX_BUCKETS == 8192
    buckets: dict = {}
    base_now = 1000.0

    for i in range(10_500):
        rl_mod.consume_sliding_window(
            buckets,
            name="flood_rule",
            key=f"ip:10.{(i >> 8) & 255}.{i & 255}.1",
            limit=5,
            window_seconds=60,
            now=base_now + (i * 0.0001),
        )

    store = buckets["flood_rule"]
    assert isinstance(store, OrderedDict)
    assert len(store) <= rl_mod.MAX_BUCKETS
    assert len(store) == rl_mod.MAX_BUCKETS


def test_ratelimit_lru_evicts_oldest_and_keeps_recently_touched():
    """OrderedDict LRU must evict the least-recently-used key while keeping refreshed hot keys."""
    buckets: dict = {}
    t0 = 500.0

    for key in ("k1", "k2", "k3", "k4"):
        rl_mod.consume_sliding_window(
            buckets, name="lru", key=key, limit=10, window_seconds=60, now=t0, max_buckets=4
        )
    # Touch k1 again so k2 becomes the oldest untouched bucket
    rl_mod.consume_sliding_window(
        buckets, name="lru", key="k1", limit=10, window_seconds=60, now=t0 + 1.0, max_buckets=4
    )
    # Insert k5 -> must evict k2, NOT k1
    rl_mod.consume_sliding_window(
        buckets, name="lru", key="k5", limit=10, window_seconds=60, now=t0 + 2.0, max_buckets=4
    )

    store = buckets["lru"]
    assert list(store.keys()) == ["k3", "k4", "k1", "k5"]
    assert "k2" not in store
    assert "k1" in store


def test_ratelimit_periodic_expiry_sweep_cleans_stale_keys():
    """Periodic sweep must purge expired entries once sweep_interval & window_seconds elapse."""
    buckets: dict = {}
    t0 = 100.0

    for i in range(50):
        rl_mod.consume_sliding_window(
            buckets,
            name="sweep_rule",
            key=f"ip:stale-{i}",
            limit=5,
            window_seconds=30,
            now=t0,
            max_buckets=100,
            sweep_interval=20.0,
        )
    assert len(buckets["sweep_rule"]) == 50

    # Advance past both window_seconds (30s) and sweep_interval (20s)
    rl_mod.consume_sliding_window(
        buckets,
        name="sweep_rule",
        key="ip:fresh",
        limit=5,
        window_seconds=30,
        now=t0 + 35.0,
        max_buckets=100,
        sweep_interval=20.0,
    )
    assert list(buckets["sweep_rule"].keys()) == ["ip:fresh"]


def test_ratelimit_429_emits_standard_retry_after_header():
    """Exceeding limit must raise HTTP 429 with valid integer Retry-After header."""
    rl_mod._buckets.clear()
    app = FastAPI()

    @app.get("/ping", dependencies=[Depends(rl_mod.rate_limit("wave7_ping", limit=2, window_seconds=45))])
    async def _ping():
        return {"ok": True}

    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            r1 = await client.get("/ping")
            r2 = await client.get("/ping")
            r3 = await client.get("/ping")

            assert r1.status_code == 200
            assert r2.status_code == 200
            assert r3.status_code == 429
            retry_after = r3.headers.get("retry-after")
            assert retry_after is not None and retry_after.isdigit()
            assert 1 <= int(retry_after) <= 45

    try:
        asyncio.run(_run())
    finally:
        rl_mod._buckets.clear()


def test_ratelimit_rejects_invalid_key_scope():
    with pytest.raises(ValueError):
        rl_mod.rate_limit("bad", limit=1, window_seconds=10, key_scope="cookie")


# ------------------------------------------------------------------ #
#  2. Quality Audit Service (Extracted from admin_ops.py)
# ------------------------------------------------------------------ #


def test_quality_audit_service_pure_scanning_and_scoring(tmp_path: Path, monkeypatch):
    """Pure Anti-Slop scanning, non-mermaid code block count & radar grading work standalone."""
    assert quality_audit_service.count_non_mermaid_code_blocks("no code here") == 0
    assert (
        quality_audit_service.count_non_mermaid_code_blocks(
            "```mermaid\ngraph TD\nA-->B\n```\n```python\nprint(1)\n```\n```bash\nls\n```"
        )
        == 2
    )

    diag = quality_audit_service.diagnose_hotspot_quality("短文", 78)
    assert diag["img_count"] == 0
    assert diag["table_count"] == 0
    assert diag["mermaid_count"] == 0
    assert diag["code_block_count"] == 0
    assert diag["has_references"] is False
    assert len(diag["issues"]) == 6

    # v3 Anti-Slop compliant article (>=4500 CN chars, >=1 visual, >=1 table, >=1 code, ## 参考资料, score>=85) -> 0 issues
    v3_ok_md = (
        "## 核心机制\n\n"
        + ("大模型块稀疏注意力推理优化与显存带宽工程拆解实测分析。" * 180)
        + "\n\n| 方法 | 延迟 |\n| --- | --- |\n| FlashSparse | 12ms |\n\n"
        + "```mermaid\nflowchart LR\n  A[\"输入\"] --> B[\"稀疏路由\"]\n```\n\n"
        + "```python\ndef route(q, k):\n    return q @ k.T\n```\n\n"
        + "## 参考资料\n\n- [FlashSparse](https://arxiv.org/abs/2612.01234)\n"
    )
    diag_ok = quality_audit_service.diagnose_hotspot_quality(v3_ok_md, 91)
    assert diag_ok["issues"] == []

    ht_good = SimpleNamespace(
        id=1,
        title="高质量内核解读",
        slug="good-kernel",
        summary="这是一段超过四十五个字符的高密度技术摘要，完整覆盖内核内存带宽、分块调度与吞吐收益对比分析。",
        primary_category="AI基础设施",
        topic_tag="推理优化",
        review_score=93,
        key_points_json={"points": ["要点一"]},
        analysis_md="",
        body_md="```python\nimport torch\n```",
    )
    ht_bad = SimpleNamespace(
        id=2,
        title="套话样本",
        slug="bad-slop",
        summary="短摘要",
        primary_category="大模型前沿",
        topic_tag="",
        review_score=70,
        key_points_json=None,
        analysis_md="账本 账本 账本 账本 笔者构造",
        body_md=None,
    )
    art_good = SimpleNamespace(
        id=10,
        title="原创深度长文",
        slug="orig-deep",
        summary="本文系统推导强化学习策略梯度与 GRPO 优势归一化，并给出可复现的 PyTorch 训练代码与显存对比。",
        category="强化学习",
        ai_intro_adopted=True,
        content_md="",
        body_md="```python\nadv = (r - r.mean()) / (r.std() + 1e-8)\n```",
    )

    report = quality_audit_service.compute_quality_radar_report(
        [ht_good, ht_bad],
        [art_good],
        tagged_hotspot_ids={1},
        tagged_article_ids={10},
        active_rework_ids={2},
    )
    assert report["totals"]["total_items"] == 3
    assert report["totals"]["anomalous_items"] == 1
    assert report["totals"]["clean_items"] == 2
    assert report["anomalies"][0]["id"] == 2
    assert report["anomalies"][0]["has_pending_rework"] is True
    assert set(report["anomalies"][0]["defect_codes"]) == {
        "cliche_overuse",
        "fabricated_or_broken_ref",
        "no_code_block",
        "short_summary",
        "low_or_missing_score",
    }

    # Storage telemetry on a real file (zero writes)
    dummy_db = tmp_path / "dummy.db"
    dummy_db.write_bytes(b"sqlite-test-bytes")
    monkeypatch.setenv("SAG2_DATA_DIR", str(tmp_path / "nonexistent_sag2"))
    telemetry = quality_audit_service.read_storage_telemetry(str(dummy_db))
    assert telemetry["db_size_bytes"] == len(b"sqlite-test-bytes")
    assert telemetry["sag2"]["readonly_mode"] is True


# ------------------------------------------------------------------ #
#  3. Forum Service (Extracted from forum.py)
# ------------------------------------------------------------------ #


def test_forum_service_gravity_score_actor_hash_poll_and_rl():
    """Verify extracted gravity hot score, privacy-safe SHA-256 actor_hash, poll validation & shared RL."""
    now = datetime(2026, 12, 19, 12, 0, 0)
    fresh_hot = forum_service.compute_hot_score(
        like_count=10,
        reply_count=6,
        is_featured=True,
        has_poll=True,
        created_at=now - timedelta(hours=2),
        now=now,
    )
    old_same = forum_service.compute_hot_score(
        like_count=10,
        reply_count=6,
        is_featured=True,
        has_poll=True,
        created_at=now - timedelta(days=30),
        now=now,
    )
    assert fresh_hot > old_same > 0

    # Privacy-safe SHA-256 actor_hash with CF-Connecting-IP > XFF > client.host precedence
    req_cf = _make_request(
        client_host="10.0.0.1",
        headers={
            "CF-Connecting-IP": "203.0.113.55",
            "X-Forwarded-For": "198.51.100.1, 10.0.0.1",
            "User-Agent": "DevLogBot/1.0",
        },
    )
    assert forum_service.extract_client_ip(req_cf) == "203.0.113.55"
    anon_hash = forum_service.compute_poll_actor_hash(req_cf, None)
    assert len(anon_hash) == 64
    assert "203.0.113.55" not in anon_hash
    assert "DevLogBot" not in anon_hash

    user_stub = SimpleNamespace(id=42)
    user_hash = forum_service.compute_poll_actor_hash(req_cf, user_stub)
    assert len(user_hash) == 64
    assert user_hash != anon_hash

    # Poll serialize & parse round-trip
    from app.schemas.forum import ForumPollCreate

    serialized = forum_service.serialize_poll(
        ForumPollCreate(question="路线选择？", options=["  GRPO ", "PPO", "GRPO"])
    )
    parsed = forum_service.parse_poll_json(serialized)
    assert parsed == ("路线选择？", ["GRPO", "PPO"])

    with pytest.raises(HTTPException) as exc_info:
        forum_service.serialize_poll(ForumPollCreate(question="无效", options=["A", "A"]))
    assert exc_info.value.status_code == 400

    # Forum in-memory RL alias & Retry-After enforcement
    assert forum_api._memory_rl_buckets is forum_service.memory_rl_buckets
    forum_api._memory_rl_buckets.clear()
    try:
        forum_service.memory_rate_limit("w7_forum_test", "198.51.100.9", limit=1, window_seconds=30)
        with pytest.raises(HTTPException) as rl_exc:
            forum_service.memory_rate_limit("w7_forum_test", "198.51.100.9", limit=1, window_seconds=30)
        assert rl_exc.value.status_code == 429
        assert rl_exc.value.headers and "Retry-After" in rl_exc.value.headers
    finally:
        forum_api._memory_rl_buckets.clear()


# ------------------------------------------------------------------ #
#  4. Modular Line-Count Guard & Wave 7 Zero-Conflict Router Pre-Mount
# ------------------------------------------------------------------ #


def test_monolith_routes_slimmed_down_cleanly():
    """Confirm admin_ops.py and forum.py were meaningfully slimmed after service extraction."""
    admin_lines = len(Path(admin_ops_api.__file__).read_text(encoding="utf-8").splitlines())
    forum_lines = len(Path(forum_api.__file__).read_text(encoding="utf-8").splitlines())
    assert admin_lines < 1500, f"admin_ops.py expected <1500 lines after extraction, got {admin_lines}"
    assert forum_lines < 1650, f"forum.py expected <1650 lines after extraction, got {forum_lines}"


def test_wave7_router_zero_conflict_premount():
    """router.py cleanly mounts benchmarks & roadmaps when present and ignores ImportError when absent."""
    import app.api.v1.router as router_mod

    # Inject synthetic Wave 7 modules temporarily and reload router.py
    bench_mod = types.ModuleType("app.api.v1.benchmarks")
    bench_router = APIRouter(prefix="/benchmarks", tags=["Benchmarks"])

    @bench_router.get("/matrix")
    async def _stub_matrix():
        return {"ok": True}

    bench_mod.router = bench_router

    roadmaps_mod = types.ModuleType("app.api.v1.roadmaps")
    roadmaps_router = APIRouter(prefix="/roadmaps", tags=["Roadmaps"])

    @roadmaps_router.get("/tracks")
    async def _stub_tracks():
        return {"ok": True}

    roadmaps_mod.router = roadmaps_router

    prev_bench = sys.modules.get("app.api.v1.benchmarks")
    prev_roadmaps = sys.modules.get("app.api.v1.roadmaps")
    try:
        sys.modules["app.api.v1.benchmarks"] = bench_mod
        sys.modules["app.api.v1.roadmaps"] = roadmaps_mod
        importlib.reload(router_mod)
        paths = {getattr(r, "path", "") for r in router_mod.api_router.routes}
        assert "/benchmarks/matrix" in paths
        assert "/roadmaps/tracks" in paths
    finally:
        if prev_bench is None:
            sys.modules.pop("app.api.v1.benchmarks", None)
        else:
            sys.modules["app.api.v1.benchmarks"] = prev_bench
        if prev_roadmaps is None:
            sys.modules.pop("app.api.v1.roadmaps", None)
        else:
            sys.modules["app.api.v1.roadmaps"] = prev_roadmaps
        importlib.reload(router_mod)
