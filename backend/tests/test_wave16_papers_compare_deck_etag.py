"""Wave 16 Backend Tests: Final Three Public Modules Weak ETag 304 Bytes Cache Sweep.

Covers all 5 public read-only endpoints across papers, compare, and deck:
1. `GET /api/v1/papers/explorer`
2. `GET /api/v1/papers/trends`
3. `GET /api/v1/compare/catalog`
4. `GET /api/v1/compare/matrix`
5. `GET /api/v1/deck/cards`

Verifies:
- Cold `200 OK` returns valid JSON schema, RFC 7232 Weak `ETag` (`W/"..."`),
  `Vary: Accept-Encoding`, and contract-compatible `Cache-Control` headers.
- Warm `200 OK` & conditional `If-None-Match` -> `304 Not Modified` (empty `b""` body)
  execute strictly `0 SQL` and `0 JSON serialization` (`dumps_bytes` spy == 0) for both
  unfiltered and filtered query buckets.
- RFC 7232 weak ETag matching (bare quoted tag without `W/`, comma-separated ETag list -> `304`;
  mismatched ETag -> `200` with `0 SQL` / `0 JSON`).
- Cross-process SQLite `PRAGMA data_version` automatic invalidation & ETag rotation:
  external direct SQLite writes to `articles` and `hot_topics` invalidate all 5 endpoints
  (and filtered buckets), returning `200` with fresh data and rotated Weak `ETag`, never stale `304`.
- Strict query-parameter bucket isolation, canonicalization without cache poisoning
  (e.g. `category=ai基础设施` vs `category=AI基础设施`, `track=RL` vs `track=强化学习`,
  `ids=A:1, H:2, a:1` vs `ids=a:1,h:2`), and error/nonexistent-only no-cache guards.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import sys
from typing import List
from unittest.mock import patch

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401 - register ORM metadata
from app.api.v1 import compare as compare_module
from app.api.v1 import deck as deck_module
from app.api.v1 import papers as papers_module
from app.core import cache as cache_mod
from app.core import redis as redis_mod
from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.admin import Admin  # noqa: F401
from app.models.article import Article, ArticleTag, Tag
from app.models.comment import Comment  # noqa: F401
from app.models.hot_topic import HotTopic, HotTopicSource, HotTopicTag
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.models.user import User

EXPECTED_CC_120 = "public, max-age=120, s-maxage=300, stale-while-revalidate=600"
EXPECTED_CC_60 = "public, max-age=60, s-maxage=180, stale-while-revalidate=300"


@contextmanager
def count_sql_statements(engine):
    statements: List[str] = []

    def _listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        stmt = (statement or "").strip()
        if stmt:
            statements.append(stmt)

    event.listen(engine.sync_engine, "before_cursor_execute", _listener)
    try:
        yield statements
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", _listener)


@asynccontextmanager
async def _isolated_wave16_env(tmp_path: Path):
    db_file = tmp_path / "wave16_papers_compare_deck_etag.db"
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    session_maker = async_sessionmaker(
        engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    test_app = FastAPI()
    test_app.include_router(papers_module.router, prefix="/api/v1")
    test_app.include_router(compare_module.router, prefix="/api/v1")
    test_app.include_router(deck_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.close()

    ids_map = {}
    try:
        pw_hash = await get_password_hash("Wave16EtagPass!2026")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            author = User(
                username="w16_author",
                email="w16-private-pii@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            t_mla = Tag(name="MLA", slug="w16-mla")
            t_grpo = Tag(name="GRPO", slug="w16-grpo")
            t_rl = Tag(name="强化学习", slug="w16-rl")
            t_muon = Tag(name="Muon", slug="w16-muon")
            session.add_all([t_mla, t_grpo, t_rl, t_muon])
            await session.flush()

            art_mla = Article(
                title="DeepSeek MLA 低秩注意力与推理矩阵吸收",
                slug="w16-mla-article",
                summary="手算 MLA 低秩潜向量压缩与 Decode 带宽优化。",
                content_md=(
                    "## 1. MLA 低秩投影\n\n"
                    "$$c_t^{KV} = W^{DKV} h_t$$\n\n"
                    "```python\n"
                    "def mla_step(q, w_uk, c_kv):\n"
                    "    return (q @ w_uk) @ c_kv.T\n"
                    "```\n\n"
                    "- [DeepSeek-V2](https://arxiv.org/abs/2405.04434)\n"
                ),
                category="AI基础设施",
                author_id=author.id,
                status="published",
                is_pinned=True,
                read_time_minutes=12,
                view_count=1500,
                like_count=48,
                ai_intro=json.dumps(
                    {
                        "summary": "MLA 通过低秩潜向量压缩将 KV-Cache 体积缩减至标准 MHA 的 7% 以内。",
                        "questions": ["为何 MLA 在 Decode 阶段可以通过矩阵吸收免解压计算？"],
                    },
                    ensure_ascii=False,
                ),
                ai_intro_adopted=True,
                published_at=now - timedelta(days=2),
                created_at=now - timedelta(days=2),
            )

            art_muon = Article(
                title="Muon 优化器与 Newton-Schulz 正交化实践",
                slug="w16-muon-article",
                summary="剖析二维隐藏层权重矩阵正交动量更新与 AdamW 混合方案。",
                content_md=(
                    "## 1. Newton-Schulz 迭代\n\n"
                    "```python\n"
                    "def ns_ortho(g):\n"
                    "    return g\n"
                    "```\n"
                ),
                category="AI模型",
                author_id=author.id,
                status="published",
                read_time_minutes=9,
                view_count=860,
                like_count=31,
                ai_intro=json.dumps({"summary": "UNADOPTED_SECRET_MUST_NOT_LEAK"}, ensure_ascii=False),
                ai_intro_adopted=False,
                published_at=now - timedelta(days=4),
                created_at=now - timedelta(days=4),
            )

            art_draft = Article(
                title="未发布草稿文章严禁出现在公开接口",
                slug="w16-draft-article",
                summary="草稿摘要",
                content_md="# draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
            )

            ht_mla = HotTopic(
                topic_date=today - timedelta(days=1),
                title="FlashMLA Hopper 变长解码内核开源实测",
                slug="w16-ht-flashmla",
                summary="在 Hopper GPU 上实现极致显存带宽利用率的 MLA 解码算子。",
                analysis_md=(
                    "## 1. Hopper 异步流水线\n\n"
                    "```cuda\n"
                    "__global__ void flash_mla() {}\n"
                    "```\n\n"
                    "| 内核 | 吞吐 |\n"
                    "| --- | --- |\n"
                    "| FlashMLA | 3000 GB/s |\n"
                ),
                key_points_json={
                    "points": [
                        "FP8 KV-Cache 与分页调度叠加降低解码延迟 42%",
                        "面向变长序列的 Warp 级负载均衡调度",
                    ],
                    "tags": ["Hopper", "CUDA"],
                },
                heat_score=96.0,
                status="published",
                primary_category="AI基础设施",
                topic_tag="推理优化",
                series_key="llm-arch-inference",
                series_title="大模型架构与高吞吐推理",
                lesson_order=2,
                difficulty_level="advanced",
                review_score=94,
                published_at=now - timedelta(days=1),
                created_at=now - timedelta(days=1),
            )

            ht_grpo = HotTopic(
                topic_date=today,
                title="GRPO 组内相对优势与可验证奖励后训练",
                slug="w16-ht-grpo",
                summary="去除 Critic 网络将强化学习后训练显存减半并稳定长思维链收敛。",
                analysis_md=(
                    "## 1. 组内归一化\n\n"
                    "$$\\hat{A}_i = \\frac{r_i - \\mu}{\\sigma + \\epsilon}$$\n"
                ),
                key_points_json={
                    "points": [
                        "同 Prompt 组内奖励标准化替代独立 Value Head",
                        "天然适配数学与代码可验证规则奖励（RLVR）",
                    ]
                },
                heat_score=93.5,
                status="published",
                primary_category="AI模型",
                topic_tag="强化学习",
                series_key="rl-post-training",
                series_title="强化学习与后训练",
                lesson_order=1,
                difficulty_level="intermediate",
                review_score=91,
                published_at=now,
                created_at=now,
            )

            ht_draft = HotTopic(
                topic_date=today,
                title="草稿热点严禁暴露",
                slug="w16-ht-draft",
                summary="未发布热点",
                analysis_md="# hidden draft",
                heat_score=99.0,
                status="draft",
                primary_category="AI模型",
                review_score=99,
            )

            session.add_all([art_mla, art_muon, art_draft, ht_mla, ht_grpo, ht_draft])
            await session.flush()

            session.add_all(
                [
                    ArticleTag(article_id=art_mla.id, tag_id=t_mla.id),
                    ArticleTag(article_id=art_muon.id, tag_id=t_muon.id),
                    HotTopicTag(topic_id=ht_mla.id, tag_id=t_mla.id),
                    HotTopicTag(topic_id=ht_grpo.id, tag_id=t_grpo.id),
                    HotTopicTag(topic_id=ht_grpo.id, tag_id=t_rl.id),
                    HotTopicSource(
                        topic_id=ht_mla.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2502.12345v2",
                        original_title="FlashMLA: Efficient MLA Decoding Kernel",
                        quality_score=96,
                    ),
                    HotTopicSource(
                        topic_id=ht_mla.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/deepseek-ai/FlashMLA",
                        original_title="deepseek-ai/FlashMLA",
                        quality_score=95,
                    ),
                    HotTopicSource(
                        topic_id=ht_grpo.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2610.22588v1",
                        original_title="Group Relative Policy Optimization",
                        quality_score=94,
                    ),
                ]
            )
            await session.commit()

            ids_map = {
                "author_id": author.id,
                "art_mla": art_mla.id,
                "art_muon": art_muon.id,
                "art_draft": art_draft.id,
                "ht_mla": ht_mla.id,
                "ht_grpo": ht_grpo.id,
                "ht_draft": ht_draft.id,
            }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, db_file, ids_map
    finally:
        local_cache.close()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_wave16_five_endpoints_weak_etag_304_zero_sql_zero_json(tmp_path: Path):
    """All 5 endpoints (unfiltered + filtered buckets) hit cache with 0 SQL & 0 JSON serialization."""

    async def _run():
        async with _isolated_wave16_env(tmp_path) as (client, engine, db_file, ids):
            matrix_ids = f"a:{ids['art_mla']},h:{ids['ht_mla']}"
            endpoints = [
                (
                    "/api/v1/papers/explorer",
                    EXPECTED_CC_120,
                    lambda d: d["stats"]["total_published"] == 2 and len(d["items"]) == 2,
                ),
                (
                    "/api/v1/papers/trends",
                    EXPECTED_CC_120,
                    lambda d: d["months"] == 12 and d["summary"]["window_total"] == 2,
                ),
                (
                    "/api/v1/compare/catalog",
                    EXPECTED_CC_120,
                    lambda d: d["counts"]["article"] == 2 and d["counts"]["curriculum"] == 2,
                ),
                (
                    f"/api/v1/compare/matrix?ids={matrix_ids}",
                    EXPECTED_CC_60,
                    lambda d: len(d["items"]) == 2 and d["missing_ids"] == [],
                ),
                (
                    "/api/v1/deck/cards",
                    EXPECTED_CC_120,
                    lambda d: d["stats"]["foundations"] == len(deck_module.FOUNDATION_CARDS) == 60
                    and d["stats"]["curriculum"] == 236,
                ),
                (
                    "/api/v1/deck/cards?track=rl",
                    EXPECTED_CC_120,
                    lambda d: len(d["cards"]) >= 11 and d["stats"]["returned"] == len(d["cards"]),
                ),
            ]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                for path, expected_cc, assert_payload in endpoints:
                    # 1. Cold 200 OK
                    r_cold = await client.get(path)
                    assert r_cold.status_code == 200, f"{path} failed: {r_cold.text}"
                    assert r_cold.headers.get("cache-control") == expected_cc, (
                        f"{path} Cache-Control mismatch: {r_cold.headers.get('cache-control')}"
                    )
                    assert r_cold.headers.get("vary") == "Accept-Encoding"
                    etag = r_cold.headers.get("etag", "")
                    assert etag.startswith('W/"') and etag.endswith('"'), f"{path} invalid weak ETag: {etag}"
                    assert assert_payload(r_cold.json()), f"{path} schema assertion failed"

                    # 2. Warm 200 + 304 Not Modified -> strictly 0 SQL and 0 JSON serialization
                    orig_dumps = cache_mod.dumps_bytes
                    dumps_calls = 0

                    def _spy_dumps(value):
                        nonlocal dumps_calls
                        dumps_calls += 1
                        return orig_dumps(value)

                    with (
                        patch.object(cache_mod, "dumps_bytes", side_effect=_spy_dumps),
                        patch.object(redis_mod, "dumps_bytes", side_effect=_spy_dumps),
                        patch.object(compare_module, "dumps_bytes", side_effect=_spy_dumps),
                        count_sql_statements(engine) as sqls_warm,
                    ):
                        r_warm = await client.get(path)
                        assert r_warm.status_code == 200
                        assert r_warm.headers.get("etag") == etag
                        assert r_warm.content == r_cold.content

                        r_304 = await client.get(path, headers={"If-None-Match": etag})
                        assert r_304.status_code == 304
                        assert r_304.content == b""
                        assert r_304.headers.get("etag") == etag
                        assert r_304.headers.get("cache-control") == expected_cc

                        # RFC 7232 weak matching: bare quoted tag & comma-separated ETag list
                        bare_tag = etag[2:]
                        r_304_multi = await client.get(
                            path,
                            headers={"If-None-Match": f'W/"0000000000000000", {bare_tag}'},
                        )
                        assert r_304_multi.status_code == 304
                        assert r_304_multi.content == b""

                        # Mismatched ETag -> 200 OK from cached bytes (still 0 SQL / 0 JSON)
                        r_miss_etag = await client.get(
                            path,
                            headers={"If-None-Match": 'W/"deadbeef12345678"'},
                        )
                        assert r_miss_etag.status_code == 200
                        assert r_miss_etag.content == r_cold.content

                    assert len(sqls_warm) == 0, f"{path} executed SQL on warm/304 hit: {sqls_warm}"
                    assert dumps_calls == 0, f"{path} re-serialized JSON on warm/304 hit!"

                # 3. Verify base snapshot reuse on cold sibling/filtered misses (0 SQL)
                local_cache.close()
                assert (await client.get("/api/v1/papers/explorer")).status_code == 200
                with count_sql_statements(engine) as sqls_trends_reuse:
                    r_trends = await client.get("/api/v1/papers/trends?months=6")
                assert r_trends.status_code == 200
                assert len(sqls_trends_reuse) == 0, (
                    f"Cold /papers/trends should reuse base papers index with 0 SQL, got {sqls_trends_reuse}"
                )

                assert (await client.get("/api/v1/deck/cards")).status_code == 200
                with count_sql_statements(engine) as sqls_deck_filter_cold:
                    r_deck_f = await client.get("/api/v1/deck/cards?source_type=foundation&limit=4")
                assert r_deck_f.status_code == 200
                assert len(r_deck_f.json()["cards"]) == 4
                assert len(sqls_deck_filter_cold) == 0, (
                    f"Cold filtered /deck/cards should reuse full deck snapshot with 0 SQL, got {sqls_deck_filter_cold}"
                )

    asyncio.run(_run())


def test_wave16_cross_process_sqlite_data_version_invalidation_and_etag_rotation(tmp_path: Path):
    """External SQLite writes bump PRAGMA data_version -> auto-invalidates all 5 endpoints & rotates ETag."""

    async def _run():
        async with _isolated_wave16_env(tmp_path) as (client, engine, db_file, ids):
            matrix_path = f"/api/v1/compare/matrix?ids=a:{ids['art_mla']},h:{ids['ht_mla']}"
            targets = [
                (
                    "/api/v1/papers/explorer",
                    EXPECTED_CC_120,
                    lambda d: d["stats"]["total_published"] == 3,
                ),
                (
                    "/api/v1/papers/explorer?category=AI基础设施",
                    EXPECTED_CC_120,
                    lambda d: d["total"] == 2 and any("FlashMLA-v2" in it["title"] for it in d["items"]),
                ),
                (
                    "/api/v1/papers/trends",
                    EXPECTED_CC_120,
                    lambda d: d["summary"]["window_total"] == 3,
                ),
                (
                    "/api/v1/compare/catalog",
                    EXPECTED_CC_120,
                    lambda d: d["counts"]["article"] == 3 and d["counts"]["hotspot"] == 1,
                ),
                (
                    matrix_path,
                    EXPECTED_CC_60,
                    lambda d: any("修订版" in it["title"] for it in d["items"]),
                ),
                (
                    "/api/v1/deck/cards",
                    EXPECTED_CC_120,
                    lambda d: any("外部跨进程新闪卡文章" in c["source_title"] for c in d["cards"]),
                ),
                (
                    "/api/v1/deck/cards?track=originals",
                    EXPECTED_CC_120,
                    lambda d: any("外部跨进程新闪卡文章" in c["source_title"] for c in d["cards"]),
                ),
            ]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()
                initial_etags = {}

                # Prime every endpoint & filtered bucket
                for path, expected_cc, _ in targets:
                    r1 = await client.get(path)
                    assert r1.status_code == 200, f"{path} initial failed: {r1.text}"
                    assert r1.headers.get("cache-control") == expected_cc
                    etag1 = r1.headers.get("etag", "")
                    assert etag1.startswith('W/"')
                    initial_etags[path] = etag1

                # Simulate external process (e.g. qianxi-hotspot-worker / second uvicorn worker) writing SQLite
                now_utc = datetime.now(timezone.utc)
                now_str = now_utc.strftime("%Y-%m-%d %H:%M:%S")
                today_str = now_utc.date().isoformat()
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE articles SET title = ? WHERE id = ?",
                        ("DeepSeek MLA 低秩注意力与推理矩阵吸收（修订版）", ids["art_mla"]),
                    )
                    ext_conn.execute(
                        """
                        INSERT INTO articles (
                            title, slug, summary, content_md, category, author_id,
                            status, is_pinned, ai_intro_adopted, view_count, like_count, comment_count,
                            read_time_minutes, published_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'published', 0, 0, 210, 9, 0, 7, ?, ?, ?)
                        """,
                        (
                            "外部跨进程新闪卡文章：PagedAttention 内存页表实测",
                            "w16-external-paged-attn",
                            "外部进程直写 SQLite 触发 PRAGMA data_version 缓存自动失效。",
                            "# PagedAttention\n零拷贝前缀共享。",
                            "AI基础设施",
                            ids["author_id"],
                            now_str,
                            now_str,
                            now_str,
                        ),
                    )
                    ext_conn.execute(
                        """
                        INSERT INTO hot_topics (
                            topic_date, title, slug, summary, analysis_md,
                            heat_score, status, primary_category, topic_tag,
                            review_score, published_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, 95.0, 'published', 'AI基础设施', '推理优化', 95, ?, ?, ?)
                        """,
                        (
                            today_str,
                            "FlashMLA-v2 跨进程发布新论文精读",
                            "w16-external-flashmla-v2",
                            "外部 worker 写入新论文验证 papers/compare 缓存失效。",
                            "# FlashMLA-v2",
                            now_str,
                            now_str,
                            now_str,
                        ),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Expire 250ms version-check throttle so next read immediately polls PRAGMA data_version
                local_cache._last_version_check = 0.0

                for path, expected_cc, assert_updated in targets:
                    old_etag = initial_etags[path]
                    r_after = await client.get(path, headers={"If-None-Match": old_etag})
                    assert r_after.status_code == 200, (
                        f"{path} returned stale {r_after.status_code} after external SQLite write!"
                    )
                    new_etag = r_after.headers.get("etag", "")
                    assert new_etag.startswith('W/"')
                    assert new_etag != old_etag, f"{path} ETag failed to rotate after SQLite write!"
                    assert r_after.headers.get("cache-control") == expected_cc
                    assert assert_updated(r_after.json()), f"{path} did not reflect external DB write!"

                    # Re-validating with rotated ETag immediately returns 304 Not Modified with 0 SQL
                    with count_sql_statements(engine) as sqls_revalidated:
                        r_new_304 = await client.get(path, headers={"If-None-Match": new_etag})
                    assert r_new_304.status_code == 304
                    assert r_new_304.content == b""
                    assert len(sqls_revalidated) == 0

    asyncio.run(_run())


def test_wave16_query_bucket_isolation_normalization_and_error_no_cache(tmp_path: Path):
    """Query buckets stay isolated, equivalent params normalize cleanly, and error/empty probes never pollute cache."""

    async def _run():
        async with _isolated_wave16_env(tmp_path) as (client, engine, db_file, ids):
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                # 1. Papers Explorer & Trends: bucket isolation + case-insensitive category normalization (no poisoning!)
                r_infra_low = await client.get("/api/v1/papers/explorer?category=ai基础设施")
                assert r_infra_low.status_code == 200
                d_infra_low = r_infra_low.json()
                assert d_infra_low["total"] == 1
                assert d_infra_low["filters"]["category"] == "AI基础设施"
                assert [it["id"] for it in d_infra_low["items"]] == [ids["ht_mla"]]

                with count_sql_statements(engine) as sqls_cat_canon:
                    r_infra_std = await client.get("/api/v1/papers/explorer?category=AI基础设施")
                assert r_infra_std.status_code == 200
                assert len(sqls_cat_canon) == 0
                assert r_infra_std.headers["etag"] == r_infra_low.headers["etag"]
                assert [it["id"] for it in r_infra_std.json()["items"]] == [ids["ht_mla"]]

                r_model = await client.get("/api/v1/papers/explorer?category=AI模型")
                assert r_model.status_code == 200
                assert r_model.headers["etag"] != r_infra_std.headers["etag"]
                assert [it["id"] for it in r_model.json()["items"]] == [ids["ht_grpo"]]

                # Trends category case normalization & months bucket isolation
                r_t_low = await client.get("/api/v1/papers/trends?months=6&category=ai基础设施")
                assert r_t_low.status_code == 200
                assert r_t_low.json()["summary"]["window_total"] == 1
                with count_sql_statements(engine) as sqls_t_canon:
                    r_t_std = await client.get("/api/v1/papers/trends?months=6&category=AI基础设施")
                assert r_t_std.status_code == 200
                assert len(sqls_t_canon) == 0
                assert r_t_std.headers["etag"] == r_t_low.headers["etag"]

                r_t_12 = await client.get("/api/v1/papers/trends?months=12&category=AI模型")
                assert r_t_12.status_code == 200
                assert r_t_12.headers["etag"] != r_t_std.headers["etag"]
                assert len(r_t_12.json()["series"]) == 12

                # Invalid papers params -> 422 with 0 SQL and no ETag
                with count_sql_statements(engine) as sqls_papers_422:
                    r_bad_sort = await client.get("/api/v1/papers/explorer?sort=invalid")
                    r_bad_months = await client.get("/api/v1/papers/trends?months=1")
                assert r_bad_sort.status_code == 422
                assert r_bad_months.status_code == 422
                assert "etag" not in r_bad_sort.headers
                assert "etag" not in r_bad_months.headers
                assert len(sqls_papers_422) == 0

                # 2. Compare Catalog & Matrix: bucket isolation + ID canonicalization + error/missing no-cache guard
                r_cat_mla = await client.get("/api/v1/compare/catalog?q=MLA")
                r_cat_muon = await client.get("/api/v1/compare/catalog?q=Muon")
                assert r_cat_mla.status_code == 200 and r_cat_muon.status_code == 200
                assert r_cat_mla.headers["etag"] != r_cat_muon.headers["etag"]
                assert all("MLA" in it["title"] for it in r_cat_mla.json()["items"])
                assert all("Muon" in it["title"] for it in r_cat_muon.json()["items"])

                with count_sql_statements(engine) as sqls_cat_norm:
                    r_cat_mla_lower = await client.get("/api/v1/compare/catalog?q=%20mla%20")
                assert r_cat_mla_lower.status_code == 200
                assert len(sqls_cat_norm) == 0
                assert r_cat_mla_lower.headers["etag"] == r_cat_mla.headers["etag"]

                # Matrix canonicalization (case/whitespace/dedup) vs order-preserving bucket isolation
                canonical_ids = f"a:{ids['art_mla']},h:{ids['ht_mla']}"
                messy_ids = f" A:{ids['art_mla']} , H:{ids['ht_mla']}, a:{ids['art_mla']} "
                reversed_ids = f"h:{ids['ht_mla']},a:{ids['art_mla']}"

                r_m1 = await client.get(f"/api/v1/compare/matrix?ids={canonical_ids}")
                assert r_m1.status_code == 200
                with count_sql_statements(engine) as sqls_m_canon:
                    r_m2 = await client.get(f"/api/v1/compare/matrix?ids={messy_ids}")
                assert r_m2.status_code == 200
                assert len(sqls_m_canon) == 0
                assert r_m2.headers["etag"] == r_m1.headers["etag"]

                r_m_rev = await client.get(f"/api/v1/compare/matrix?ids={reversed_ids}")
                assert r_m_rev.status_code == 200
                assert r_m_rev.headers["etag"] != r_m1.headers["etag"]
                assert [it["uid"] for it in r_m_rev.json()["items"]] == [
                    f"h:{ids['ht_mla']}",
                    f"a:{ids['art_mla']}",
                ]

                # Invalid compare/matrix requests -> 400 with 0 SQL, no ETag, never cached
                for bad_ids in ("x:99", "", "a:0", "a:1,a:2,h:1,h:2,h:3"):
                    with count_sql_statements(engine) as sqls_m_400:
                        r_bad = await client.get(f"/api/v1/compare/matrix?ids={bad_ids}")
                    assert r_bad.status_code == 400
                    assert "etag" not in r_bad.headers
                    assert len(sqls_m_400) == 0

                # Nonexistent-only / draft-only compare/matrix request -> 200 schema preserved, NEVER cached!
                nonexistent_ids = f"a:{ids['art_draft']},h:999999"
                nonexistent_key = compare_module._build_matrix_cache_key(
                    compare_module._parse_compare_ids(nonexistent_ids)
                )
                r_missing = await client.get(f"/api/v1/compare/matrix?ids={nonexistent_ids}")
                assert r_missing.status_code == 200
                assert r_missing.json()["items"] == []
                assert r_missing.json()["missing_ids"] == [f"a:{ids['art_draft']}", "h:999999"]
                assert local_cache.get_bytes(nonexistent_key) is None, (
                    "All-missing compare/matrix probe must NOT pollute LocalVersionedBytesCache!"
                )

                # 3. Deck Cards: track/source_type/limit bucket isolation + alias canonicalization
                r_deck_found = await client.get("/api/v1/deck/cards?track=foundations")
                r_deck_rl = await client.get("/api/v1/deck/cards?track=rl")
                r_deck_art = await client.get("/api/v1/deck/cards?source_type=article")
                r_deck_lim = await client.get("/api/v1/deck/cards?source_type=foundation&limit=3")
                assert all(r.status_code == 200 for r in (r_deck_found, r_deck_rl, r_deck_art, r_deck_lim))

                etags_deck = {
                    r_deck_found.headers["etag"],
                    r_deck_rl.headers["etag"],
                    r_deck_art.headers["etag"],
                    r_deck_lim.headers["etag"],
                }
                assert len(etags_deck) == 4, "Distinct deck query buckets must produce distinct ETags"
                assert len(r_deck_found.json()["cards"]) == len(deck_module.FOUNDATION_CARDS) == 60
                assert all(c["source_type"] == "article" for c in r_deck_art.json()["cards"])
                assert len(r_deck_lim.json()["cards"]) == 3

                # Equivalent RL aliases share exact bucket -> 0 SQL & 0 JSON serialization
                orig_dumps = cache_mod.dumps_bytes
                dumps_calls = 0

                def _spy_dumps(value):
                    nonlocal dumps_calls
                    dumps_calls += 1
                    return orig_dumps(value)

                with (
                    patch.object(cache_mod, "dumps_bytes", side_effect=_spy_dumps),
                    patch.object(redis_mod, "dumps_bytes", side_effect=_spy_dumps),
                    count_sql_statements(engine) as sqls_rl_alias,
                ):
                    r_rl_upper = await client.get("/api/v1/deck/cards?track=RL")
                    r_rl_zh = await client.get("/api/v1/deck/cards?track=强化学习")
                    r_rl_304 = await client.get(
                        "/api/v1/deck/cards?track=强化学习",
                        headers={"If-None-Match": r_deck_rl.headers["etag"]},
                    )
                assert r_rl_upper.status_code == 200
                assert r_rl_zh.status_code == 200
                assert r_rl_304.status_code == 304
                assert r_rl_304.content == b""
                assert r_rl_upper.headers["etag"] == r_deck_rl.headers["etag"]
                assert r_rl_zh.headers["etag"] == r_deck_rl.headers["etag"]
                assert len(sqls_rl_alias) == 0
                assert dumps_calls == 0

    asyncio.run(_run())
