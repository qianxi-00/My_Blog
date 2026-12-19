"""Wave 17 Backend Tests: Open Feeds, Benchmarks & Roadmaps Weak ETag 304 + XML Security Hardening.

Covers all public read-only endpoints across feeds, benchmarks, and roadmaps:
1. Open Discovery & Feeds (`backend/app/api/v1/feeds.py`):
   - `GET /feed.xml` (RSS 2.0)
   - `GET /rss.xml` (RSS 2.0 alias)
   - `GET /atom.xml` (Atom 1.0)
   - `GET /feed.json` (JSON Feed 1.1)
   - `GET /sitemap.xml` (XML Sitemap)
   - `GET /llms.txt` (LLM Markdown Index)
   - `GET /feed/custom.xml` & `GET /api/v1/feeds/custom.xml` (Parameterized Custom RSS 2.0)
   - `GET /feed/custom.json` & `GET /api/v1/feeds/custom.json` (Parameterized Custom JSON Feed 1.1)
2. Benchmarks Arena (`backend/app/api/v1/benchmarks.py`):
   - `GET /api/v1/benchmarks/matrix` (`all`, `open`, `closed`)
3. Cross-Corpus Research Roadmaps (`backend/app/api/v1/roadmaps.py`):
   - `GET /api/v1/roadmaps/tracks`
   - `GET /api/v1/roadmaps/tracks/{track_id}`

Verifies:
- Cold `200 OK` returns contract-compatible `Content-Type`, `Cache-Control`, `Vary: Accept-Encoding`,
  and RFC 7232 Weak `ETag` (`W/"..."`).
- Warm `200 OK` & conditional `If-None-Match` -> `304 Not Modified` (strictly empty `b""` body)
  execute strictly `0 SQL` (and `0 JSON serialization` on JSON endpoints).
- RFC 7232 weak ETag matching (bare quoted tag without `W/`, comma-separated ETag list -> `304`;
  mismatched ETag -> `200` with `0 SQL`).
- Base snapshot reuse (`0 SQL`) for filtered `/benchmarks/matrix?license=open|closed` after `all`,
  and `/roadmaps/tracks/{id}` after `/tracks`.
- Query-parameter canonicalization & bucket isolation on custom feeds (`categories=A,B` == `categories=B, A, B`),
  plus invalid param `404`/`422` guards with `0 SQL` and no ETag.
- XML / CDATA injection & control-character security hardening: writing an article & hotspot containing
  `]]>`, `<script>alert("xss")</script>`, bare `&`, double quotes `"` in category/title/summary, and
  illegal XML 1.0 control characters (`\x00-\x08`, `\x0b`, `\x0c`, `\x0e-\x1f`, `\x7f`, `\ufffe`, `\uffff`)
  via an external SQLite connection triggers `PRAGMA data_version` automatic cache invalidation, rotates
  Weak `ETag` across all feeds/benchmarks/roadmaps endpoints (never stale `304`), and 100% of XML outputs
  pass strict `xml.etree.ElementTree.fromstring()` parsing with zero unescaped `]]>` or `<script>` tags.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sqlite3
import sys
from typing import List
from unittest.mock import patch
import xml.etree.ElementTree as ET

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401 - register ORM metadata
from app.api.v1 import benchmarks as benchmarks_module
from app.api.v1 import feeds as feeds_module
from app.api.v1 import roadmaps as roadmaps_module
from app.core import cache as cache_mod
from app.core import redis as redis_mod
from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.admin import Admin  # noqa: F401
from app.models.article import Article, ArticleTag, Tag
from app.models.comment import Comment  # noqa: F401
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt
from app.models.user import User

EXPECTED_FEED_CC = "public, max-age=300, s-maxage=600"
EXPECTED_CUSTOM_FEED_CC = "public, max-age=120, s-maxage=120"
EXPECTED_JSON_API_CC = "public, max-age=120, s-maxage=300, stale-while-revalidate=600"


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
async def _isolated_wave17_env(tmp_path: Path):
    db_file = tmp_path / "wave17_feeds_bench_roadmaps_etag.db"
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
    test_app.include_router(feeds_module.router)
    test_app.include_router(benchmarks_module.router, prefix="/api/v1")
    test_app.include_router(roadmaps_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.close()

    ids_map = {}
    try:
        pw_hash = await get_password_hash("Wave17EtagPass!2026")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            author = User(
                username="w17_author",
                email="w17-private-pii@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            t_ds = Tag(name="DeepSeek", slug="w17-deepseek")
            t_rl = Tag(name="强化学习", slug="w17-rl")
            session.add_all([t_ds, t_rl])
            await session.flush()

            art_ds = Article(
                title="DeepSeek-V4.1 MLA 低秩注意力与推理压缩实战",
                slug="w17-deepseek-mla",
                summary="手算 DeepSeek MLA KV-Cache 压缩比与矩阵吸收。",
                content_md="# MLA",
                category="AI基础设施",
                author_id=author.id,
                status="published",
                is_pinned=True,
                read_time_minutes=15,
                view_count=2400,
                like_count=88,
                published_at=now - timedelta(hours=3),
                created_at=now - timedelta(hours=3),
            )
            art_rl = Article(
                title="马尔可夫决策过程与 GRPO 强化学习后训练推演",
                slug="w17-grpo-rl",
                summary="从贝尔曼方程到无 Critic 组内相对优势优化。",
                content_md="# GRPO",
                category="AI模型",
                author_id=author.id,
                status="published",
                read_time_minutes=18,
                view_count=1900,
                like_count=72,
                published_at=now - timedelta(hours=5),
                created_at=now - timedelta(hours=5),
            )
            art_draft = Article(
                title="未发布草稿文章严禁暴露",
                slug="w17-draft-art",
                summary="草稿摘要",
                content_md="# draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
            )

            ht_ds = HotTopic(
                topic_date=today,
                title="DeepSeek-R1 与 FlashMLA 变长解码内核精读",
                slug="w17-ht-deepseek-mla",
                summary="解析 Hopper GPU 上 MLA 推理吞吐与显存带宽边界。",
                analysis_md="# FlashMLA",
                heat_score=96.0,
                status="published",
                primary_category="AI基础设施",
                topic_tag="推理优化",
                series_key="llm-arch-inference",
                series_title="大模型架构与高吞吐推理",
                lesson_order=3,
                difficulty_level="advanced",
                review_score=94,
                published_at=now - timedelta(hours=1),
                created_at=now - timedelta(hours=1),
            )
            ht_rl = HotTopic(
                topic_date=today,
                title="GRPO 与 RLVR 可验证奖励后训练精讲",
                slug="w17-ht-grpo-rlvr",
                summary="组内归一化优势估计消除 Critic 显存占用。",
                analysis_md="# GRPO",
                heat_score=93.0,
                status="published",
                primary_category="AI模型",
                topic_tag="强化学习",
                series_key="rl-post-training",
                series_title="强化学习与大模型后训练决策",
                lesson_order=1,
                difficulty_level="beginner",
                review_score=91,
                published_at=now - timedelta(hours=2),
                created_at=now - timedelta(hours=2),
            )
            ht_draft = HotTopic(
                topic_date=today,
                title="草稿热点严禁暴露",
                slug="w17-ht-draft",
                summary="未发布热点",
                analysis_md="# hidden",
                heat_score=99.0,
                status="draft",
                primary_category="AI模型",
                review_score=99,
            )

            prompt_ok = Prompt(
                title="论文反 Slop 架构审查 Prompt",
                description="检查技术文稿结构与公式严谨度。",
                content="请严格审查公式与实验表格。",
                category="Academic",
                status="approved",
                use_count=42,
                like_count=15,
            )

            cat = ForumCategory(name="技术讨论", slug="w17-tech", is_default=True, is_active=True)
            session.add(cat)
            await session.flush()

            thread_ok = ForumThread(
                category_id=cat.id,
                title="DeepSeek MLA 与 VLA 快慢脑架构讨论",
                status="approved",
                is_featured=True,
                is_hidden=False,
                reply_count=6,
                view_count=180,
                like_count=11,
                author_nickname="架构师A",
                author_email="forum-private-pii@example.com",
                ip_address="203.0.113.17",
                last_post_at=now - timedelta(minutes=30),
            )

            session.add_all([art_ds, art_rl, art_draft, ht_ds, ht_rl, ht_draft, prompt_ok, thread_ok])
            await session.flush()

            session.add_all(
                [
                    ArticleTag(article_id=art_ds.id, tag_id=t_ds.id),
                    ArticleTag(article_id=art_rl.id, tag_id=t_rl.id),
                    HotTopicTag(topic_id=ht_ds.id, tag_id=t_ds.id),
                    HotTopicTag(topic_id=ht_rl.id, tag_id=t_rl.id),
                ]
            )
            await session.commit()

            ids_map = {
                "author_id": author.id,
                "art_ds": art_ds.id,
                "art_rl": art_rl.id,
                "ht_ds": ht_ds.id,
                "ht_rl": ht_rl.id,
                "prompt_ok": prompt_ok.id,
                "thread_ok": thread_ok.id,
            }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, db_file, ids_map
    finally:
        local_cache.close()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_wave17_all_feeds_benchmarks_roadmaps_weak_etag_304_zero_sql(tmp_path: Path):
    """All open feed, custom feed, benchmarks, and roadmaps GET endpoints return Weak ETag and 304 with 0 SQL."""

    async def _run():
        async with _isolated_wave17_env(tmp_path) as (client, engine, db_file, _ids):
            endpoints = [
                ("/feed.xml", "application/rss+xml", EXPECTED_FEED_CC, False),
                ("/rss.xml", "application/rss+xml", EXPECTED_FEED_CC, False),
                ("/atom.xml", "application/atom+xml", EXPECTED_FEED_CC, False),
                ("/feed.json", "application/feed+json", EXPECTED_FEED_CC, False),
                ("/sitemap.xml", "application/xml", EXPECTED_FEED_CC, False),
                ("/llms.txt", "text/markdown", EXPECTED_FEED_CC, False),
                ("/feed/custom.xml?categories=AI基础设施", "application/rss+xml", EXPECTED_CUSTOM_FEED_CC, True),
                ("/api/v1/feeds/custom.xml?min_score=90", "application/rss+xml", EXPECTED_CUSTOM_FEED_CC, True),
                ("/feed/custom.json?categories=AI基础设施", "application/feed+json", EXPECTED_CUSTOM_FEED_CC, True),
                ("/api/v1/feeds/custom.json?min_score=90", "application/feed+json", EXPECTED_CUSTOM_FEED_CC, True),
                ("/api/v1/benchmarks/matrix", "application/json", EXPECTED_JSON_API_CC, False),
                ("/api/v1/benchmarks/matrix?license=open", "application/json", EXPECTED_JSON_API_CC, False),
                ("/api/v1/benchmarks/matrix?license=closed", "application/json", EXPECTED_JSON_API_CC, False),
                ("/api/v1/roadmaps/tracks", "application/json", EXPECTED_JSON_API_CC, False),
                (
                    "/api/v1/roadmaps/tracks/rl-post-training-mastery",
                    "application/json",
                    EXPECTED_JSON_API_CC,
                    False,
                ),
            ]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                for path, expected_ct, expected_cc, is_custom_feed in endpoints:
                    # 1. Cold 200 OK
                    r_cold = await client.get(path)
                    assert r_cold.status_code == 200, f"{path} failed: {r_cold.text}"
                    assert expected_ct in r_cold.headers.get("content-type", ""), (
                        f"{path} content-type mismatch: {r_cold.headers.get('content-type')}"
                    )
                    assert r_cold.headers.get("cache-control") == expected_cc, (
                        f"{path} Cache-Control mismatch: {r_cold.headers.get('cache-control')}"
                    )
                    assert r_cold.headers.get("vary") == "Accept-Encoding"
                    if is_custom_feed:
                        assert r_cold.headers.get("x-feed-cache") == "MISS"

                    etag = r_cold.headers.get("etag", "")
                    assert etag.startswith('W/"') and etag.endswith('"'), f"{path} invalid weak ETag: {etag}"
                    assert len(r_cold.content) > 0

                    # Strict XML well-formedness check for all XML feeds
                    if "xml" in expected_ct:
                        ET.fromstring(r_cold.text)

                    # 2. Warm 200 + conditional If-None-Match -> 304 Not Modified (strictly 0 SQL & 0 JSON dumps)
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
                        if is_custom_feed:
                            assert r_warm.headers.get("x-feed-cache") == "HIT"

                        r_304 = await client.get(path, headers={"If-None-Match": etag})
                        assert r_304.status_code == 304
                        assert r_304.content == b""
                        assert r_304.headers.get("etag") == etag
                        assert r_304.headers.get("cache-control") == expected_cc
                        assert r_304.headers.get("vary") == "Accept-Encoding"
                        if is_custom_feed:
                            assert r_304.headers.get("x-feed-cache") == "HIT"

                        # RFC 7232 weak comparison: bare quoted tag & comma-separated ETag list -> 304
                        bare_tag = etag[2:]
                        r_304_multi = await client.get(
                            path,
                            headers={"If-None-Match": f'W/"0000000000000000", {bare_tag}'},
                        )
                        assert r_304_multi.status_code == 304
                        assert r_304_multi.content == b""

                        # Mismatched ETag -> 200 OK from cached bytes (still 0 SQL)
                        r_miss_etag = await client.get(
                            path,
                            headers={"If-None-Match": 'W/"deadbeef12345678"'},
                        )
                        assert r_miss_etag.status_code == 200
                        assert r_miss_etag.content == r_cold.content

                    assert len(sqls_warm) == 0, f"{path} executed SQL on warm/304 hit: {sqls_warm}"
                    assert dumps_calls == 0, f"{path} re-serialized JSON on warm/304 hit!"

                # 3. Verify base snapshot reuse (0 SQL) on cold filtered benchmarks & roadmap track detail
                local_cache.close()
                assert (await client.get("/api/v1/benchmarks/matrix")).status_code == 200
                with count_sql_statements(engine) as sqls_bench_reuse:
                    r_open = await client.get("/api/v1/benchmarks/matrix?license=open")
                    r_closed = await client.get("/api/v1/benchmarks/matrix?license=closed")
                assert r_open.status_code == 200 and r_closed.status_code == 200
                assert all(m["license_type"] == "open" for m in r_open.json()["models"])
                assert all(m["license_type"] == "closed" for m in r_closed.json()["models"])
                assert len(sqls_bench_reuse) == 0, (
                    f"Cold filtered benchmarks should reuse full snapshot with 0 SQL, got {sqls_bench_reuse}"
                )

                assert (await client.get("/api/v1/roadmaps/tracks")).status_code == 200
                with count_sql_statements(engine) as sqls_rm_reuse:
                    r_rm_detail = await client.get("/api/v1/roadmaps/tracks/attention-inference-engine")
                assert r_rm_detail.status_code == 200
                assert r_rm_detail.json()["track"]["id"] == "attention-inference-engine"
                assert len(sqls_rm_reuse) == 0, (
                    f"Cold roadmap detail should reuse tracks snapshot with 0 SQL, got {sqls_rm_reuse}"
                )

                # 4. Verify custom feed canonical bucket sharing & invalid param guards (0 SQL, no ETag)
                r_canon_a = await client.get("/api/v1/feeds/custom.json?categories=AI模型,AI基础设施")
                assert r_canon_a.status_code == 200
                assert r_canon_a.headers.get("x-feed-cache") == "MISS"
                with count_sql_statements(engine) as sqls_canon:
                    r_canon_b = await client.get(
                        "/api/v1/feeds/custom.json?categories=AI基础设施, AI模型, AI模型"
                    )
                assert r_canon_b.status_code == 200
                assert r_canon_b.headers.get("x-feed-cache") == "HIT"
                assert r_canon_b.headers["etag"] == r_canon_a.headers["etag"]
                assert len(sqls_canon) == 0

                with count_sql_statements(engine) as sqls_err:
                    r_bad_lic = await client.get("/api/v1/benchmarks/matrix?license=invalid")
                    r_bad_track = await client.get("/api/v1/roadmaps/tracks/nonexistent-track")
                    r_bad_limit = await client.get("/api/v1/feeds/custom.xml?limit=999")
                assert r_bad_lic.status_code == 422
                assert r_bad_track.status_code == 404
                assert r_bad_limit.status_code == 422
                assert "etag" not in r_bad_lic.headers
                assert "etag" not in r_bad_track.headers
                assert "etag" not in r_bad_limit.headers
                assert len(sqls_err) == 0

    asyncio.run(_run())


def test_wave17_xml_cdata_injection_hardening_and_cross_process_etag_rotation(tmp_path: Path):
    """Hostile XML payloads (]]>, <script>, bare &, quotes, XML 1.0 illegal controls) parse cleanly & rotate ETags."""

    async def _run():
        async with _isolated_wave17_env(tmp_path) as (client, engine, db_file, ids):
            targets = [
                ("/feed.xml", "xml"),
                ("/rss.xml", "xml"),
                ("/atom.xml", "xml"),
                ("/feed.json", "json"),
                ("/sitemap.xml", "xml"),
                ("/llms.txt", "text"),
                ("/feed/custom.xml", "xml"),
                ("/api/v1/feeds/custom.xml", "xml"),
                ("/feed/custom.json", "json"),
                ("/api/v1/feeds/custom.json", "json"),
                ("/api/v1/benchmarks/matrix", "json"),
                ("/api/v1/benchmarks/matrix?license=open", "json"),
                ("/api/v1/roadmaps/tracks", "json"),
                ("/api/v1/roadmaps/tracks/rl-post-training-mastery", "json"),
            ]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()
                initial_etags = {}

                # 1. Prime every endpoint cache and capture initial Weak ETag
                for path, kind in targets:
                    r1 = await client.get(path)
                    assert r1.status_code == 200, f"{path} prime failed: {r1.text}"
                    etag1 = r1.headers.get("etag", "")
                    assert etag1.startswith('W/"')
                    initial_etags[path] = etag1
                    if kind == "xml":
                        ET.fromstring(r1.text)

                # 2. Simulate external process writing hostile XML/CDATA/control-char payloads directly to SQLite
                hostile_ctrl = "\x00\x01\x02\x07\x08\x0b\x0c\x0e\x1f\x7f\ufffe\uffff"
                hostile_art_title = (
                    f"DeepSeek MLA & GRPO 安全审计 ]]> <script>alert(\"xss\")</script>{hostile_ctrl} 实战"
                )
                hostile_art_summary = (
                    f"测试裸 & 符号、CDATA 终止符 ]]>、标签 <img src=x onerror=alert(1)> "
                    f"及非法控制字符{hostile_ctrl}的转义清洗。"
                )
                # Double quote & angle brackets inside category tests Atom <category term="..." /> attribute escaping!
                hostile_category = 'AI"基础&<设施>]]>\x00\x0b'

                hostile_hot_title = f"Qwen3.8 & DeepSeek ]]> <script>bad()</script>\x00\x08\x1f 前沿评测"
                hostile_hot_summary = f"含 ]]> 与 & 符号的外部热点摘要\x0b\x0c\x1e。"

                now_utc = datetime.now(timezone.utc) + timedelta(minutes=5)
                now_str = now_utc.strftime("%Y-%m-%d %H:%M:%S")
                today_str = now_utc.date().isoformat()

                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        """
                        INSERT INTO articles (
                            title, slug, summary, content_md, category, author_id,
                            status, is_pinned, ai_intro_adopted, view_count, like_count, comment_count,
                            read_time_minutes, published_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'published', 1, 0, 500, 20, 0, 10, ?, ?, ?)
                        """,
                        (
                            hostile_art_title,
                            "w17-hostile-xml-article",
                            hostile_art_summary,
                            "# Safe body",
                            hostile_category,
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
                        ) VALUES (?, ?, ?, ?, ?, 98.0, 'published', ?, '强化学习', 96, ?, ?, ?)
                        """,
                        (
                            today_str,
                            hostile_hot_title,
                            "w17-hostile-xml-hotspot",
                            hostile_hot_summary,
                            "# Safe hotspot",
                            hostile_category,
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

                # 3. Every endpoint must auto-invalidate, rotate Weak ETag, never return stale 304,
                #    and every XML feed must strictly parse via ElementTree.fromstring()!
                for path, kind in targets:
                    old_etag = initial_etags[path]
                    r_after = await client.get(path, headers={"If-None-Match": old_etag})
                    assert r_after.status_code == 200, (
                        f"{path} returned stale {r_after.status_code} after external SQLite write!"
                    )
                    new_etag = r_after.headers.get("etag", "")
                    assert new_etag.startswith('W/"')
                    assert new_etag != old_etag, f"{path} ETag failed to rotate after SQLite write!"

                    if kind == "xml":
                        raw_xml = r_after.text
                        # Zero illegal XML 1.0 control chars or raw CDATA terminators or raw <script> tags
                        assert feeds_module._XML_ILLEGAL_CTRL_RE.search(raw_xml) is None, (
                            f"{path} leaked illegal XML 1.0 control characters!"
                        )
                        assert "]]>" not in raw_xml, f"{path} leaked raw ']]>' sequence in XML!"
                        assert "<script>" not in raw_xml.lower(), f"{path} leaked raw <script> tag in XML!"

                        root = ET.fromstring(raw_xml)
                        # Verify no injected <script> child element exists anywhere in parsed DOM
                        assert all(not el.tag.lower().endswith("script") for el in root.iter())

                        if path in ("/feed.xml", "/rss.xml", "/feed/custom.xml", "/api/v1/feeds/custom.xml"):
                            titles = [it.findtext("title") or "" for it in root.findall("./channel/item")]
                            assert any("安全审计" in t and "]]>" in t and "<script>" in t for t in titles), (
                                f"{path} missing sanitized hostile article title: {titles}"
                            )
                        elif path == "/atom.xml":
                            atom_ns = {"a": "http://www.w3.org/2005/Atom"}
                            titles = [e.findtext("a:title", namespaces=atom_ns) or "" for e in root.findall("a:entry", atom_ns)]
                            assert any("安全审计" in t and "]]>" in t for t in titles)
                            cat_terms = [
                                c.attrib.get("term", "")
                                for c in root.findall(".//a:category", atom_ns)
                            ]
                            assert any('AI"基础&<设施>]]>' in term for term in cat_terms), (
                                f"/atom.xml category attribute failed round-trip: {cat_terms}"
                            )
                    elif path in ("/feed.json", "/feed/custom.json", "/api/v1/feeds/custom.json"):
                        data = r_after.json()
                        assert feeds_module._XML_ILLEGAL_CTRL_RE.search(r_after.text) is None
                        assert any("安全审计" in it["title"] for it in data["items"])
                    elif path == "/llms.txt":
                        assert feeds_module._XML_ILLEGAL_CTRL_RE.search(r_after.text) is None
                        assert "安全审计" in r_after.text
                    elif path.startswith("/api/v1/benchmarks/matrix"):
                        data = r_after.json()
                        assert data["summary"]["site_total_articles"] == 3
                        assert data["summary"]["site_total_hotspots"] == 3
                    elif path == "/api/v1/roadmaps/tracks":
                        data = r_after.json()
                        assert data["summary"]["total_articles_in_corpus"] == 3
                        assert data["summary"]["total_hotspots_in_corpus"] == 3
                    elif path == "/api/v1/roadmaps/tracks/rl-post-training-mastery":
                        data = r_after.json()
                        assert data["summary"]["total_articles_in_corpus"] == 3

                    # 4. Re-validating with rotated ETag immediately hits 304 Not Modified with 0 SQL
                    with count_sql_statements(engine) as sqls_reval:
                        r_reval = await client.get(path, headers={"If-None-Match": new_etag})
                    assert r_reval.status_code == 304
                    assert r_reval.content == b""
                    assert len(sqls_reval) == 0

    asyncio.run(_run())


def test_wave17_xml_sanitization_helpers_unit():
    """Direct unit verification of _xml_text, _xml_attr, and _xml_cdata helpers."""
    hostile = 'a & b <script> ]]> "quoted" \'single\'\x00\x08\x0b\x0c\x0e\x1f\x7f\ufffe\uffff\nline2'

    # 1. _xml_text: strips illegal controls, escapes &, <, > (eliminating raw ]]>)
    txt = feeds_module._xml_text(hostile)
    assert "]]>" not in txt
    assert "<script>" not in txt
    assert "&amp;" in txt
    assert feeds_module._XML_ILLEGAL_CTRL_RE.search(txt) is None
    parsed_txt = ET.fromstring(f"<node>{txt}</node>")
    assert parsed_txt.text == 'a & b <script> ]]> "quoted" \'single\'\nline2'

    # 2. _xml_attr: escapes quotes & apostrophes and folds newlines cleanly
    attr = feeds_module._xml_attr(hostile)
    assert '"' not in attr and "'" not in attr and "\n" not in attr
    assert "&quot;" in attr and "&apos;" in attr
    parsed_attr = ET.fromstring(f'<node attr="{attr}" />')
    assert parsed_attr.attrib["attr"] == 'a & b <script> ]]> "quoted" \'single\' line2'

    # 3. _xml_cdata: splits ]]> into ]]]]><![CDATA[> and strips illegal XML 1.0 chars
    cdata = feeds_module._xml_cdata("head ]]> middle ]]> tail\x00\x0b\x1f")
    assert cdata.startswith("<![CDATA[") and cdata.endswith("]]>")
    assert "]]]]><![CDATA[>" in cdata
    assert feeds_module._XML_ILLEGAL_CTRL_RE.search(cdata) is None
    parsed_cdata = ET.fromstring(f"<node>{cdata}</node>")
    assert parsed_cdata.text == "head ]]> middle ]]> tail"
