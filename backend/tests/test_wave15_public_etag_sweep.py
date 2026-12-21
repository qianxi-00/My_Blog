"""Wave 15 Backend Tests: Full Public Analytics Weak ETag 304 Sweep.

Covers:
1. `GET /api/v1/stats/observatory`
2. `GET /api/v1/stats/knowledge-graph`
3. `GET /api/v1/radar/overview`
4. `GET /api/v1/briefings/weekly` (plus `/api/v1/briefings/issues` schema parity)

Verifies for all 4 endpoints:
- Cold `200 OK` returns valid JSON schema, RFC 7232 Weak `ETag` (`W/"..."`), `Vary: Accept-Encoding`,
  and public `Cache-Control` (`s-maxage=300, stale-while-revalidate=600`).
- Warm `200 OK` & conditional `If-None-Match` -> `304 Not Modified` (empty `b""` body),
  strictly `0 SQL` and `0 JSON serialization` (bytes served directly from `LocalVersionedBytesCache`).
- RFC 7232 weak ETag comparison (quoted tag without `W/`, comma-separated ETag list -> `304`;
  mismatched tag -> `200`).
- Cross-process SQLite `PRAGMA data_version` auto-invalidation on external writes:
  old `If-None-Match` never returns stale `304`, payload reflects new row, and ETag rotates.
- `sag2_corpus.db` update independently rotates `/api/v1/stats/observatory` ETag.
- Authenticated/private stats endpoints (`/overview`, `/daily`, `/popular-articles`) stay untouched
  with strict `private, no-store` isolation.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import os
import sqlite3
import sys
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import List
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core import cache as cache_mod
from app.core import redis as redis_mod
from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import ensure_schema_columns, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article, ArticleTag, Tag
from app.models.comment import Comment
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.prompt import Prompt
from app.models.user import User

CST = timezone(timedelta(hours=8))
EXPECTED_STANDARD_CC = "public, max-age=60, s-maxage=300, stale-while-revalidate=600"
EXPECTED_RADAR_CC = "public, max-age=120, s-maxage=300, stale-while-revalidate=600"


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


def _create_mock_sag2_db(sag2_dir: Path) -> Path:
    sag2_dir.mkdir(parents=True, exist_ok=True)
    db_path = sag2_dir / "sag2_corpus.db"
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.executescript(
            """
            CREATE TABLE sag2_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE sag2_documents (
                doc_key TEXT PRIMARY KEY,
                doc_type TEXT NOT NULL,
                doc_id INTEGER NOT NULL,
                title TEXT NOT NULL
            );
            CREATE TABLE sag2_passages (
                rowid INTEGER PRIMARY KEY AUTOINCREMENT,
                passage_id TEXT UNIQUE NOT NULL,
                doc_key TEXT NOT NULL,
                doc_type TEXT NOT NULL,
                body TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE sag2_passages_fts USING fts5(title_tok, heading_tok, body_tok);
            CREATE TABLE sag2_term_stats (term TEXT PRIMARY KEY, df INTEGER NOT NULL, idf REAL NOT NULL);
            """
        )
        conn.execute("INSERT INTO sag2_meta(key, value) VALUES ('built_at', '2026-12-20T00:00:00+08:00')")
        conn.execute(
            "INSERT INTO sag2_documents(doc_key, doc_type, doc_id, title) VALUES ('article:1', 'article', 1, 'MLA 工程解析')"
        )
        conn.execute(
            "INSERT INTO sag2_passages(passage_id, doc_key, doc_type, body) VALUES ('p1', 'article:1', 'article', 'MLA 低秩压缩')"
        )
        conn.execute("INSERT INTO sag2_term_stats(term, df, idf) VALUES ('mla', 1, 1.9)")
        conn.commit()
    finally:
        conn.close()
    return db_path


@asynccontextmanager
async def _isolated_w15_env(tmp_path: Path):
    db_file = tmp_path / "wave15_public_etag_sweep.db"
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    await ensure_schema_columns(target_engine=engine)
    session_maker = async_sessionmaker(
        engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    prev_sag2_dir = os.environ.get("SAG2_DATA_DIR")
    sag2_dir = tmp_path / "sag2"
    sag2_db_path = _create_mock_sag2_db(sag2_dir)
    os.environ["SAG2_DATA_DIR"] = str(sag2_dir)

    RATELIMIT_BUCKETS.clear()
    local_cache.close()
    app.dependency_overrides[get_db] = _override_get_db

    try:
        pw = await get_password_hash("Wave15EtagPass!2026")
        now_utc = datetime.now(timezone.utc)
        today_cst = datetime.now(CST).date()

        async with session_maker() as db:
            admin = User(
                username="w15_admin",
                email="w15_admin@example.com",
                password_hash=pw,
                display_name="千禧",
                role="super_admin",
                status="active",
                email_verified=True,
            )
            fcat = ForumCategory(name="推理架构", slug="w15-infra", sort_order=1, is_active=True)
            db.add_all([admin, fcat])
            await db.flush()

            t_mla = Tag(name="MLA", slug="mla")
            t_grpo = Tag(name="GRPO", slug="grpo")
            db.add_all([t_mla, t_grpo])
            await db.flush()

            art = Article(
                title="DeepSeek MLA 低秩注意力与 KV-Cache 带宽实测",
                slug="w15-mla-kv",
                summary="手算 MLA 权重吸收在 Decode 阶段的访存收益。",
                content_md="# 正文\n" + ("硬核架构分析" * 120),
                category="AI基础设施",
                author_id=admin.id,
                status="published",
                is_pinned=True,
                view_count=1280,
                like_count=56,
                read_time_minutes=12,
                published_at=now_utc - timedelta(hours=2),
                created_at=now_utc - timedelta(hours=2),
            )
            ht = HotTopic(
                topic_date=today_cst,
                title="GRPO 与可验证奖励后训练前沿精读",
                slug="w15-grpo-rlvr",
                summary="对比 PPO 与 GRPO 的组内相对优势收敛稳定性。",
                analysis_md="# 精读\n" + ("强化学习公式推演" * 150),
                key_points_json=["无 Critic 显存节省", "可验证数学与代码奖励"],
                primary_category="AI模型",
                topic_tag="强化学习",
                series_key="rl-post-training",
                series_title="强化学习与后训练",
                lesson_order=1,
                difficulty_level="beginner",
                status="published",
                review_score=94,
                heat_score=96.0,
                published_at=now_utc - timedelta(hours=1),
                created_at=now_utc - timedelta(hours=1),
            )
            prompt = Prompt(
                title="代码架构评审模板",
                description="检查并发与边界条件",
                content="请以资深架构师视角审查【模块】",
                category="Dev",
                status="approved",
                author_id=admin.id,
            )
            thread = ForumThread(
                category_id=fcat.id,
                user_id=admin.id,
                author_nickname="千禧",
                title="SQLite PRAGMA data_version 跨进程缓存失效实践",
                status="approved",
                is_hidden=False,
                reply_count=4,
                view_count=180,
                like_count=12,
                created_at=now_utc - timedelta(hours=3),
                last_post_at=now_utc - timedelta(hours=1),
            )
            db.add_all([art, ht, prompt, thread])
            await db.flush()

            db.add_all(
                [
                    ArticleTag(article_id=art.id, tag_id=t_mla.id),
                    HotTopicTag(topic_id=ht.id, tag_id=t_grpo.id),
                    Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        nickname="极客读者",
                        content="实测数据很清晰",
                        status="approved",
                    ),
                ]
            )
            await db.commit()
            admin_id = admin.id
            admin_token = create_access_token({"sub": str(admin.id), "role": admin.role})

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "engine": engine,
                "db_file": db_file,
                "sag2_db_path": sag2_db_path,
                "admin_id": admin_id,
                "admin_headers": {"Authorization": f"Bearer {admin_token}"},
            }
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.close()
        if prev_sag2_dir is None:
            os.environ.pop("SAG2_DATA_DIR", None)
        else:
            os.environ["SAG2_DATA_DIR"] = prev_sag2_dir
        await engine.dispose()


def test_wave15_four_public_analytics_endpoints_etag_304_zero_sql_and_rotation(tmp_path: Path):
    """Verify cold 200 -> warm 200 (0 SQL / 0 JSON) -> 304 (0 body / 0 SQL) -> DB write ETag rotation."""

    async def _run():
        async with _isolated_w15_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            engine = env["engine"]
            db_file: Path = env["db_file"]
            admin_id: int = env["admin_id"]

            endpoints = [
                (
                    "/api/v1/stats/observatory",
                    EXPECTED_STANDARD_CC,
                    lambda d: d["ecosystem"]["counts"]["articles"] == 1 and d["sag2"]["available"] is True,
                    lambda d: d["ecosystem"]["counts"]["articles"] == 2,
                ),
                (
                    "/api/v1/stats/knowledge-graph",
                    EXPECTED_STANDARD_CC,
                    lambda d: d["meta"]["counts"]["article"] == 1 and len(d["curriculum_tracks"]) == 20,
                    lambda d: d["meta"]["counts"]["article"] == 2,
                ),
                (
                    "/api/v1/radar/overview",
                    EXPECTED_RADAR_CC,
                    lambda d: d["summary"]["total_articles"] == 1 and d["summary"]["total_blips"] == 32,
                    lambda d: d["summary"]["total_articles"] == 2,
                ),
                (
                    "/api/v1/briefings/weekly",
                    EXPECTED_STANDARD_CC,
                    lambda d: d["summary"]["total_issues"] >= 1 and len(d["issues"]) >= 1 and d["summary"]["total_original_articles"] == 1,
                    lambda d: d["summary"]["total_original_articles"] == 2,
                ),
            ]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()
                initial_etags = {}

                # 1. Cold 200 -> Warm 200 (0 SQL, 0 dumps_bytes) -> 304 Not Modified (0 body, 0 SQL, 0 dumps_bytes)
                for path, expected_cc, assert_initial, _ in endpoints:
                    r_cold = await client.get(path)
                    assert r_cold.status_code == 200, f"{path} failed: {r_cold.text}"
                    assert r_cold.headers.get("cache-control") == expected_cc, (
                        f"{path} Cache-Control mismatch: {r_cold.headers.get('cache-control')}"
                    )
                    assert r_cold.headers.get("vary") == "Accept-Encoding"
                    etag = r_cold.headers.get("etag", "")
                    assert etag.startswith('W/"') and etag.endswith('"'), f"{path} invalid weak ETag: {etag}"
                    assert assert_initial(r_cold.json()), f"{path} initial payload assertion failed"
                    initial_etags[path] = etag

                    # Warm 200 & 304 must execute 0 SQL and 0 JSON serialization
                    orig_dumps = cache_mod.dumps_bytes
                    dumps_calls = 0

                    def _spy_dumps(value):
                        nonlocal dumps_calls
                        dumps_calls += 1
                        return orig_dumps(value)

                    with (
                        patch.object(cache_mod, "dumps_bytes", side_effect=_spy_dumps),
                        patch.object(redis_mod, "dumps_bytes", side_effect=_spy_dumps),
                        count_sql_statements(engine) as sqls_warm,
                    ):
                        r_warm = await client.get(path)
                        assert r_warm.status_code == 200
                        assert r_warm.headers.get("etag") == etag
                        assert r_warm.content == r_cold.content

                        r_304 = await client.get(path, headers={"If-None-Match": etag})
                        assert r_304.status_code == 304, f"{path} expected 304, got {r_304.status_code}"
                        assert r_304.content == b""
                        assert r_304.headers.get("etag") == etag
                        assert r_304.headers.get("cache-control") == expected_cc

                        # RFC 7232 weak matching: quoted tag without W/ and comma-separated ETag list
                        bare_tag = etag[2:]  # strip W/
                        r_304_weak = await client.get(path, headers={"If-None-Match": f'W/"0000000000000000", {bare_tag}'})
                        assert r_304_weak.status_code == 304
                        assert r_304_weak.content == b""

                        # Mismatched ETag returns 200 with cached bytes (still 0 SQL / 0 JSON)
                        r_miss_tag = await client.get(path, headers={"If-None-Match": 'W/"deadbeef12345678"'})
                        assert r_miss_tag.status_code == 200
                        assert len(r_miss_tag.content) > 0

                    assert len(sqls_warm) == 0, f"{path} executed SQL on warm/304 hit: {sqls_warm}"
                    assert dumps_calls == 0, f"{path} re-serialized JSON on warm/304 hit!"

                # Verify /briefings/weekly and /briefings/issues return matching structure
                r_issues = await client.get("/api/v1/briefings/issues")
                r_weekly = await client.get("/api/v1/briefings/weekly")
                assert r_issues.status_code == 200 and r_weekly.status_code == 200
                assert r_issues.json()["summary"] == r_weekly.json()["summary"]
                assert len(r_issues.json()["issues"]) == len(r_weekly.json()["issues"])

                # 2. Cross-process external SQLite write -> PRAGMA data_version auto-invalidation & ETag rotation
                now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        """
                        INSERT INTO articles (
                            title, slug, summary, content_md, category, author_id,
                            status, is_pinned, ai_intro_adopted, view_count, like_count, comment_count,
                            read_time_minutes, published_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'published', 0, 0, 320, 15, 0, 9, ?, ?, ?)
                        """,
                        (
                            "FlashMLA-3 与 FP8 推理内核跨进程新文章",
                            "w15-external-flashmla",
                            "外部进程直写 SQLite 验证 PRAGMA data_version 自动失效。",
                            "# 外部新增文章",
                            "AI基础设施",
                            admin_id,
                            now_str,
                            now_str,
                            now_str,
                        ),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Expire the 250ms version-check throttle so next read immediately polls PRAGMA data_version
                local_cache._last_version_check = 0.0

                for path, expected_cc, _, assert_after_write in endpoints:
                    old_etag = initial_etags[path]
                    r_after = await client.get(path, headers={"If-None-Match": old_etag})
                    assert r_after.status_code == 200, (
                        f"{path} returned stale {r_after.status_code} after external DB write!"
                    )
                    new_etag = r_after.headers.get("etag", "")
                    assert new_etag.startswith('W/"')
                    assert new_etag != old_etag, f"{path} ETag failed to rotate after DB write!"
                    assert r_after.headers.get("cache-control") == expected_cc
                    assert assert_after_write(r_after.json()), f"{path} did not reflect new DB row!"

                    # New ETag immediately negotiates 304 with 0 SQL
                    with count_sql_statements(engine) as sqls_new_304:
                        r_new_304 = await client.get(path, headers={"If-None-Match": new_etag})
                    assert r_new_304.status_code == 304
                    assert r_new_304.content == b""
                    assert len(sqls_new_304) == 0

    asyncio.run(_run())


def test_wave15_observatory_rotates_etag_on_sag2_update_and_private_stats_stay_isolated(tmp_path: Path):
    """Verify sag2_corpus.db write rotates /stats/observatory ETag & private stats stay private/no-store."""

    async def _run():
        async with _isolated_w15_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            db_file: Path = env["db_file"]
            sag2_db_path: Path = env["sag2_db_path"]
            admin_headers = env["admin_headers"]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                # 1. Observatory initial ETag
                r1 = await client.get("/api/v1/stats/observatory")
                assert r1.status_code == 200
                etag1 = r1.headers["etag"]
                assert r1.json()["sag2"]["documents_count"] == 1

                # Mutate ONLY sag2_corpus.db (leaving blog.db untouched)
                sconn = sqlite3.connect(str(sag2_db_path))
                try:
                    sconn.execute(
                        "INSERT INTO sag2_documents(doc_key, doc_type, doc_id, title) VALUES ('hotspot:1', 'hotspot', 1, 'GRPO')"
                    )
                    sconn.commit()
                finally:
                    sconn.close()

                r2 = await client.get("/api/v1/stats/observatory", headers={"If-None-Match": etag1})
                assert r2.status_code == 200, "Stale 304 after sag2_corpus.db update!"
                assert r2.json()["sag2"]["documents_count"] == 2
                assert r2.headers["etag"] != etag1

                # 2. Private admin stats endpoints remain strictly auth-gated and private, no-store
                for private_path in (
                    "/api/v1/stats/overview",
                    "/api/v1/stats/daily?days=7",
                    "/api/v1/stats/popular-articles?limit=5",
                ):
                    r_anon = await client.get(private_path)
                    assert r_anon.status_code in (401, 403), f"{private_path} should reject anonymous!"

                    r_adm = await client.get(private_path, headers=admin_headers)
                    assert r_adm.status_code == 200, f"{private_path} admin call failed: {r_adm.text}"
                    assert "private, no-store" in r_adm.headers.get("cache-control", "")
                    assert r_adm.headers.get("vary") == "Authorization"

    asyncio.run(_run())
