"""Wave 15 Backend Tests: Collections Bookshelf & Syllabus Weak ETag 304 Bytes Cache.

Covers:
1. `GET /api/v1/collections/bookshelf`, `GET /api/v1/collections/bookshelf/{monograph_id}`,
   and `GET /api/v1/collections/bookshelf/{monograph_id}/syllabus`:
   - `LocalVersionedBytesCache` + `Cache-Control: public, max-age=120, s-maxage=300, stale-while-revalidate=600`
   - Weak `ETag` (`W/"..."`) + `Vary: Accept-Encoding`
   - Warm hit -> `0 SQL`; conditional `If-None-Match` -> `304 Not Modified` (empty body, `0 SQL`)
   - Syllabus cold miss reuses cached bookshelf bytes (`<= 1 SQL` for single monograph enrichment)
2. Cross-process SQLite `PRAGMA data_version` automatic invalidation & ETag rotation:
   - External direct SQLite write to `articles` / `hot_topics` invalidates both bookshelf & syllabus caches
   - Subsequent request with stale `If-None-Match` returns `200` with fresh data & rotated Weak `ETag`
   - Follow-up request with rotated `ETag` returns `304 Not Modified` (`0 SQL`)
3. Unknown monograph 404 guard:
   - Non-existent `monograph_id` returns `404` with `0 SQL`, no `ETag`, and is NEVER cached as an error entry.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import json
import sqlite3
import sys
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List
from unittest.mock import patch

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401
from app.api.v1 import collections as collections_module
from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.admin import Admin  # noqa: F401
from app.models.article import Article, ArticleTag, Tag
from app.models.comment import Comment  # noqa: F401
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.models.user import User

EXPECTED_CC = "public, max-age=120, s-maxage=300, stale-while-revalidate=600"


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
async def _isolated_w15_collections_env(tmp_path: Path):
    db_file = tmp_path / "wave15_collections_etag.db"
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
    test_app.include_router(collections_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.close()

    ids_map = {}
    try:
        pw_hash = await get_password_hash("Wave15CollectionsPass!2026")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            author = User(
                username="w15_press",
                email="w15-private-pii@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            t_rl = Tag(name="强化学习", slug="w15-rl")
            t_vla = Tag(name="具身智能", slug="w15-vla")
            session.add_all([t_rl, t_vla])
            await session.flush()

            art_rl = Article(
                title="【强化学习】1 马尔可夫决策与贝尔曼最优方程",
                slug="w15-rl-01",
                summary="MDP 五元组与贝尔曼压缩映射推导。",
                content_md="推" * 5200,
                category="强化学习",
                author_id=author.id,
                status="published",
                read_time_minutes=14,
                view_count=1800,
                like_count=66,
                published_at=now - timedelta(days=10),
                ai_intro=json.dumps(
                    {
                        "summary": "压缩映射定理确保贝尔曼最优算子存在唯一不动点。",
                        "questions": ["为何折扣因子 gamma < 1 能保证价值迭代收敛？"],
                    },
                    ensure_ascii=False,
                ),
                ai_intro_adopted=True,
            )

            ht_emb = HotTopic(
                topic_date=today - timedelta(days=2),
                title="具身智能感知-规划-控制 10Hz 闭环入门",
                slug="w15-emb-01",
                summary="从端起水杯拆解物理世界不可逆控制闭环。",
                analysis_md="具" * 6000,
                key_points_json={
                    "points": [
                        "10Hz 闭环每 100ms 融合视觉与关节力矩纠偏",
                        "物理交互不可逆决定了安全边界优先于生成多样性",
                    ],
                    "feynman_questions": [
                        "为什么视觉语言动作模型需要高频低延迟控制回路？"
                    ],
                },
                heat_score=93.0,
                status="published",
                primary_category="AI模型",
                topic_tag="具身智能",
                series_key="embodied-zero-to-vla",
                series_title="具身智能与机器人从零入门",
                lesson_order=1,
                difficulty_level="beginner",
                review_score=94,
                published_at=now - timedelta(days=2),
            )

            session.add_all([art_rl, ht_emb])
            await session.flush()
            session.add_all(
                [
                    ArticleTag(article_id=art_rl.id, tag_id=t_rl.id),
                    HotTopicTag(topic_id=ht_emb.id, tag_id=t_vla.id),
                ]
            )
            await session.commit()
            ids_map = {"art_rl": art_rl.id, "ht_emb": ht_emb.id}

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, db_file, ids_map
    finally:
        local_cache.close()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_collections_bookshelf_and_syllabus_weak_etag_304_zero_sql(tmp_path: Path):
    """Bookshelf & syllabus hit LocalVersionedBytesCache with 0 SQL on warm & 304 responses."""

    async def _run():
        async with _isolated_w15_collections_env(tmp_path) as (client, engine, db_file, _ids):
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                # 1) Cold bookshelf -> populates LocalVersionedBytesCache
                with count_sql_statements(engine) as sqls_cold:
                    r_shelf1 = await client.get("/api/v1/collections/bookshelf")
                assert r_shelf1.status_code == 200, r_shelf1.text
                assert len(sqls_cold) > 0
                assert r_shelf1.headers.get("cache-control") == EXPECTED_CC
                assert r_shelf1.headers.get("vary") == "Accept-Encoding"
                shelf_etag = r_shelf1.headers.get("etag", "")
                assert shelf_etag.startswith('W/"')

                # 2) Warm bookshelf -> 0 SQL, identical ETag
                with count_sql_statements(engine) as sqls_warm:
                    r_shelf2 = await client.get("/api/v1/collections/bookshelf")
                assert r_shelf2.status_code == 200
                assert r_shelf2.headers.get("etag") == shelf_etag
                assert len(sqls_warm) == 0, f"Expected 0 SQL on warm bookshelf hit, got {sqls_warm}"

                # 3) Conditional If-None-Match -> 304 Not Modified, empty body, 0 SQL
                with count_sql_statements(engine) as sqls_304:
                    r_shelf_304 = await client.get(
                        "/api/v1/collections/bookshelf",
                        headers={"If-None-Match": shelf_etag},
                    )
                assert r_shelf_304.status_code == 304
                assert r_shelf_304.content == b""
                assert r_shelf_304.headers.get("etag") == shelf_etag
                assert r_shelf_304.headers.get("cache-control") == EXPECTED_CC
                assert len(sqls_304) == 0, f"Expected 0 SQL on 304 bookshelf hit, got {sqls_304}"

                # Multi-tag If-None-Match header (RFC 7232 weak comparison)
                with count_sql_statements(engine) as sqls_304_multi:
                    r_shelf_304_multi = await client.get(
                        "/api/v1/collections/bookshelf",
                        headers={"If-None-Match": f'"unrelated", {shelf_etag}'},
                    )
                assert r_shelf_304_multi.status_code == 304
                assert len(sqls_304_multi) == 0

                # 4) Single monograph detail reuses warm bookshelf cache -> 0 SQL even on cold miss!
                with count_sql_statements(engine) as sqls_detail_cold:
                    r_detail1 = await client.get(
                        "/api/v1/collections/bookshelf/monograph-rl-foundations"
                    )
                assert r_detail1.status_code == 200
                assert len(sqls_detail_cold) == 0
                detail_etag = r_detail1.headers.get("etag", "")
                assert detail_etag.startswith('W/"')

                with count_sql_statements(engine) as sqls_detail_304:
                    r_detail_304 = await client.get(
                        "/api/v1/collections/bookshelf/monograph-rl-foundations",
                        headers={"If-None-Match": detail_etag},
                    )
                assert r_detail_304.status_code == 304
                assert r_detail_304.content == b""
                assert len(sqls_detail_304) == 0

                # 5) Syllabus cold hit reuses warm bookshelf cache -> <= 1 SQL (only scalar ai_intro/key_points)
                with count_sql_statements(engine) as sqls_syl_cold:
                    r_syl1 = await client.get(
                        "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus"
                    )
                assert r_syl1.status_code == 200, r_syl1.text
                assert len(sqls_syl_cold) <= 1, f"Expected <=1 SQL with warm bookshelf, got {sqls_syl_cold}"
                assert r_syl1.headers.get("cache-control") == EXPECTED_CC
                assert r_syl1.headers.get("vary") == "Accept-Encoding"
                syl_etag = r_syl1.headers.get("etag", "")
                assert syl_etag.startswith('W/"')

                # 6) Syllabus warm hit -> 0 SQL
                with count_sql_statements(engine) as sqls_syl_warm:
                    r_syl2 = await client.get(
                        "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus"
                    )
                assert r_syl2.status_code == 200
                assert r_syl2.headers.get("etag") == syl_etag
                assert len(sqls_syl_warm) == 0

                # 7) Syllabus If-None-Match -> 304 Not Modified, empty body, 0 SQL
                with count_sql_statements(engine) as sqls_syl_304:
                    r_syl_304 = await client.get(
                        "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus",
                        headers={"If-None-Match": syl_etag},
                    )
                assert r_syl_304.status_code == 304
                assert r_syl_304.content == b""
                assert r_syl_304.headers.get("etag") == syl_etag
                assert r_syl_304.headers.get("cache-control") == EXPECTED_CC
                assert len(sqls_syl_304) == 0

    asyncio.run(_run())


def test_collections_etag_rotates_automatically_on_sqlite_data_version_change(tmp_path: Path):
    """Cross-process SQLite writes bump PRAGMA data_version -> auto-invalidates cache & rotates ETag."""

    async def _run():
        async with _isolated_w15_collections_env(tmp_path) as (client, engine, db_file, ids):
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                # Prime bookshelf + both original & curriculum syllabus caches
                r_shelf_v1 = await client.get("/api/v1/collections/bookshelf")
                assert r_shelf_v1.status_code == 200
                shelf_etag_v1 = r_shelf_v1.headers["etag"]

                r_rl_syl_v1 = await client.get(
                    "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus"
                )
                assert r_rl_syl_v1.status_code == 200
                rl_syl_etag_v1 = r_rl_syl_v1.headers["etag"]

                r_emb_syl_v1 = await client.get(
                    "/api/v1/collections/bookshelf/curriculum-embodied-zero-to-vla/syllabus"
                )
                assert r_emb_syl_v1.status_code == 200
                emb_syl_etag_v1 = r_emb_syl_v1.headers["etag"]

                # Simulate an external process (e.g. hotspot_worker / second uvicorn worker) writing to SQLite
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE articles SET title = ? WHERE id = ?",
                        ("【强化学习】1 马尔可夫决策与贝尔曼最优方程（第二版修订）", ids["art_rl"]),
                    )
                    ext_conn.execute(
                        "UPDATE hot_topics SET title = ?, review_score = 98 WHERE id = ?",
                        ("具身智能感知-规划-控制 10Hz 闭环入门（精修升级版）", ids["ht_emb"]),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Expire the 250ms throttle so the next read polls PRAGMA data_version immediately
                local_cache._last_version_check = 0.0

                # Bookshelf must NOT return stale 304; must return 200 with updated title & rotated ETag
                r_shelf_v2 = await client.get(
                    "/api/v1/collections/bookshelf",
                    headers={"If-None-Match": shelf_etag_v1},
                )
                assert r_shelf_v2.status_code == 200, "Stale 304 returned after external SQLite write!"
                shelf_etag_v2 = r_shelf_v2.headers["etag"]
                assert shelf_etag_v2 != shelf_etag_v1
                assert "第二版修订" in r_shelf_v2.text
                assert "精修升级版" in r_shelf_v2.text

                # Original syllabus must rotate ETag & reflect updated title
                r_rl_syl_v2 = await client.get(
                    "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus",
                    headers={"If-None-Match": rl_syl_etag_v1},
                )
                assert r_rl_syl_v2.status_code == 200
                rl_syl_etag_v2 = r_rl_syl_v2.headers["etag"]
                assert rl_syl_etag_v2 != rl_syl_etag_v1
                assert "第二版修订" in r_rl_syl_v2.json()["chapters"][0]["title"]

                # Curriculum syllabus must rotate ETag & reflect updated review_score=98
                r_emb_syl_v2 = await client.get(
                    "/api/v1/collections/bookshelf/curriculum-embodied-zero-to-vla/syllabus",
                    headers={"If-None-Match": emb_syl_etag_v1},
                )
                assert r_emb_syl_v2.status_code == 200
                emb_syl_etag_v2 = r_emb_syl_v2.headers["etag"]
                assert emb_syl_etag_v2 != emb_syl_etag_v1
                assert r_emb_syl_v2.json()["chapters"][0]["review_score"] == 98

                # Re-validating with rotated ETag returns 304 Not Modified with 0 SQL
                with count_sql_statements(engine) as sqls_revalidated:
                    r_syl_304 = await client.get(
                        "/api/v1/collections/bookshelf/curriculum-embodied-zero-to-vla/syllabus",
                        headers={"If-None-Match": emb_syl_etag_v2},
                    )
                assert r_syl_304.status_code == 304
                assert len(sqls_revalidated) == 0

    asyncio.run(_run())


def test_collections_unknown_monograph_404_never_cached_and_zero_sql(tmp_path: Path):
    """Unknown monograph_id returns 404 with 0 SQL and never pollutes LocalVersionedBytesCache."""

    async def _run():
        async with _isolated_w15_collections_env(tmp_path) as (client, engine, db_file, _ids):
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                for bad_id in ("nonexistent-monograph", "monograph-999", "xss-attempt-id"):
                    with count_sql_statements(engine) as sqls_bad:
                        r_detail = await client.get(f"/api/v1/collections/bookshelf/{bad_id}")
                        r_syl = await client.get(f"/api/v1/collections/bookshelf/{bad_id}/syllabus")
                    assert r_detail.status_code == 404
                    assert r_syl.status_code == 404
                    assert "etag" not in r_detail.headers
                    assert "etag" not in r_syl.headers
                    assert len(sqls_bad) == 0, f"404 guard should reject before SQL: {sqls_bad}"
                    assert local_cache.get_bytes(f"collections:v1:monograph:{bad_id}") is None
                    assert local_cache.get_bytes(f"collections:v1:syllabus:{bad_id}") is None

    asyncio.run(_run())
