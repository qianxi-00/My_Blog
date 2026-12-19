"""Wave 12 Backend Armor Tests: Hotspots Constant-SQL Hardening & Public Weak ETag 304.

Covers:
1. Implicit `selectin` cascade elimination on `HotTopic` list / featured / series /
   paths / detail / admin batch / write endpoints via SQLAlchemy `before_cursor_execute`
   listener on a dense dataset (25 published + 2 draft + 1 hidden hotspots, each
   published hotspot carrying 3 sources with long `content_snippet`, 3 M2M tags,
   2 approved comments, plus linked `Article` & `Admin` rows):
   - `GET /api/v1/hotspots` executes strictly constant <= 5 SQL (page 1) / <= 6 SQL
     (deep page / dedup), 100% field zero loss (`source_count`, `source_type`,
     `source_types`, `source_domains`, `tags`, `comment_count`, etc.), zero hits on
     `articles`/`admins`, zero `analysis_md`/`key_points_json`/`content_snippet` loads,
     and zero duplicate `tags` selectin queries.
   - Constant O(1) SQL scaling invariance across page sizes (5 vs 25).
   - `GET /api/v1/hotspots/featured` skips redundant COUNT(*) (<= 4 SQL).
   - `GET /api/v1/hotspots/paths` runs 1 scalar SQL.
   - `POST /api/v1/hotspots/admin/batch` (publish/hide/delete) & `POST/PUT /api/v1/hotspots`
     eliminate implicit `articles`/`admins` selectin storms and batch Tag lookups.
2. Public weak `ETag` + `If-None-Match` -> `304 Not Modified` (0 body bytes, 0 SQL on
   warm hit) across public list, featured, series list, and learning paths; admin
   `private, no-store` cache isolation; immediate in-process write invalidation; and
   cross-process SQLite `PRAGMA data_version` auto-invalidation on external writes.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import sqlite3
import sys
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, List
from unittest.mock import AsyncMock, patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import ensure_schema_columns, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.admin import Admin
from app.models.article import Article, ArticleLike, Tag
from app.models.comment import Comment
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag
from app.models.image import ArticleImage
from app.models.user import User


@contextmanager
def count_sql_statements(engine):
    """Attach a `before_cursor_execute` listener to capture all executed SQL strings."""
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


def _assert_no_table_hits(statements: List[str], forbidden_tables: tuple[str, ...]) -> None:
    lowered = [s.lower() for s in statements]
    for tbl in forbidden_tables:
        hits = [s for s in lowered if f"from {tbl}" in s or f"join {tbl}" in s]
        assert not hits, f"Unexpected implicit query touching table `{tbl}`: {hits}"


@asynccontextmanager
async def _dense_hotspots_env(tmp_path: Path):
    """Build an isolated SQLite DB seeded with 25 published + 3 non-public hotspots."""
    db_file = tmp_path / "wave12_hotspots_perf.db"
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

    RATELIMIT_BUCKETS.clear()
    local_cache.close()
    app.dependency_overrides[get_db] = _override_get_db

    try:
        pw_hash = await get_password_hash("Wave12HotspotPass!2026")
        base_time = datetime(2026, 12, 18, 10, 0, 0)

        async with session_maker() as db:
            admin_user = User(
                username="w12_admin",
                email="w12_admin@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
                email_verified=True,
            )
            legacy_admin = Admin(
                username="w12_legacy_admin",
                password_hash=pw_hash,
                display_name="Legacy Admin",
            )
            db.add_all([admin_user, legacy_admin])
            await db.flush()

            # Seed an Article with comments/likes/images linked to hotspot #1 to catch any Article selectin cascade!
            linked_article = Article(
                title="被热点关联的宿文章",
                slug="w12-linked-article",
                summary="宿文章摘要",
                content_md="# Linked Article\n" + ("正文" * 80),
                category="AI基础设施",
                author_id=admin_user.id,
                status="published",
                published_at=base_time,
                created_at=base_time,
            )
            db.add(linked_article)
            await db.flush()
            db.add(ArticleLike(article_id=linked_article.id, user_identifier="w12_liker"))
            db.add(
                ArticleImage(
                    article_id=linked_article.id,
                    filename="linked.png",
                    stored_name="linked.png",
                    file_path="/uploads/linked.png",
                )
            )

            tag_pool = [
                Tag(name="AI", slug="ai"),
                Tag(name="LLM推理", slug="llm-inference"),
                Tag(name="Agent工程", slug="agent-engineering"),
                Tag(name="KV-Cache", slug="kv-cache"),
                Tag(name="多模态", slug="multimodal"),
                Tag(name="强化学习", slug="rl"),
            ]
            db.add_all(tag_pool)
            await db.flush()

            published_ids: List[int] = []
            series_ids: List[int] = []
            draft_ids: List[int] = []
            hidden_ids: List[int] = []

            for idx in range(1, 29):
                if idx <= 25:
                    st = "published"
                elif idx <= 27:
                    st = "draft"
                else:
                    st = "hidden"

                in_series = idx <= 8
                created_dt = base_time + timedelta(minutes=idx * 10)
                ht = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title=f"Wave12 热点深度解析 #{idx:02d}",
                    slug=f"w12-hotspot-{idx:02d}",
                    summary=f"第 {idx} 篇热点核心摘要：覆盖推理优化与系统设计。",
                    analysis_md=f"# 第 {idx} 篇正文\n" + ("超长分析正文用于验证列表严禁读取大字段。" * 60),
                    key_points_json={"summary": f"kp-{idx}", "tags": ["KP-Ignored-On-List"]},
                    heat_score=float(100 + idx * 3),
                    status=st,
                    primary_category="AI模型" if idx % 2 == 1 else "AI基础设施",
                    topic_tag="推理优化" if idx % 2 == 1 else "Agent框架",
                    series_key="agent-engineering" if in_series else None,
                    series_title="Agent 工程实战专栏" if in_series else None,
                    lesson_order=idx if in_series else None,
                    difficulty_level="进阶" if in_series else None,
                    review_score=85 + (idx % 15),
                    published_at=created_dt if st == "published" else None,
                    article_id=linked_article.id if idx == 1 else None,
                    created_by=legacy_admin.id,
                    created_at=created_dt,
                    updated_at=created_dt,
                )
                db.add(ht)
                await db.flush()

                if st == "published":
                    published_ids.append(ht.id)
                    if in_series:
                        series_ids.append(ht.id)
                elif st == "draft":
                    draft_ids.append(ht.id)
                else:
                    hidden_ids.append(ht.id)

                # Attach 3 sources with heavy content_snippet to every published hotspot
                if st == "published":
                    db.add_all(
                        [
                            HotTopicSource(
                                topic_id=ht.id,
                                source_type="manual",
                                source_name=f"arXiv Paper #{idx}",
                                source_domain="www.arxiv.org:443",
                                source_url=f"https://www.arxiv.org/abs/2612.{10000 + idx}",
                                original_title=f"Original arXiv Paper Title #{idx}",
                                content_snippet="超长原文摘录片段，列表查询绝不应加载该 TEXT 列。" * 25,
                                quality_score=92,
                            ),
                            HotTopicSource(
                                topic_id=ht.id,
                                source_type="manual",
                                source_name=f"GitHub Repo #{idx}",
                                source_domain=None,
                                source_url=f"https://github.com/qianxi-00/repo-{idx}",
                                original_title=f"GitHub Repo #{idx}",
                                content_snippet="GitHub README 长片段。" * 20,
                                quality_score=88,
                            ),
                            HotTopicSource(
                                topic_id=ht.id,
                                source_type="manual",
                                source_name=f"HF Model #{idx}",
                                source_domain="huggingface.co",
                                source_url=f"https://huggingface.co/org/model-{idx}",
                                original_title=f"HF Card #{idx}",
                                content_snippet="HuggingFace Model Card 片段。" * 20,
                                quality_score=85,
                            ),
                        ]
                    )

                    # Attach 3 M2M tags (including bare "AI" + 2 specific tags -> bare "AI" dropped!)
                    t1 = tag_pool[0]  # "AI"
                    t2 = tag_pool[1 + (idx % 5)]
                    t3 = tag_pool[1 + ((idx + 1) % 5)]
                    db.add_all(
                        [
                            HotTopicTag(topic_id=ht.id, tag_id=t1.id),
                            HotTopicTag(topic_id=ht.id, tag_id=t2.id),
                            HotTopicTag(topic_id=ht.id, tag_id=t3.id),
                        ]
                    )

                    # Attach 2 approved comments + 1 pending comment (only approved counted!)
                    db.add_all(
                        [
                            Comment(
                                target_type="hotspot",
                                target_id=ht.id,
                                nickname=f"读者A_{idx}",
                                content=f"精彩解析 {idx}-1",
                                status="approved",
                            ),
                            Comment(
                                target_type="hotspot",
                                target_id=ht.id,
                                nickname=f"读者B_{idx}",
                                content=f"工程细节很清晰 {idx}-2",
                                status="approved",
                            ),
                            Comment(
                                target_type="hotspot",
                                target_id=ht.id,
                                nickname=f"待审_{idx}",
                                content="未审核评论不应计入 comment_count",
                                status="pending",
                            ),
                        ]
                    )

                    if idx == 1:
                        db.add(
                            HotTopicBody(
                                topic_id=ht.id,
                                analysis_md=ht.analysis_md,
                                rendered_html="<h1>Wave12 #01</h1><p>prerendered</p>",
                                toc_json='[{"id":"sec1","text":"导语","level":2}]',
                            )
                        )

            await db.commit()
            admin_token = create_access_token({"sub": str(admin_user.id), "role": admin_user.role})

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "engine": engine,
                "session_maker": session_maker,
                "db_file": db_file,
                "admin_headers": {"Authorization": f"Bearer {admin_token}"},
                "published_ids": published_ids,
                "series_ids": series_ids,
                "draft_ids": draft_ids,
                "hidden_ids": hidden_ids,
            }
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.close()
        await engine.dispose()


def test_hotspots_list_featured_series_constant_sql_and_zero_field_loss(tmp_path: Path):
    """Hard assertion: 25 hotspots x (3 sources + 3 tags + 2 comments) => strict O(1) SQL & 100% schema fidelity."""

    async def _run():
        async with _dense_hotspots_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            engine = env["engine"]
            published_ids: List[int] = env["published_ids"]

            # 1) Cold full 25-item list: <= 5 SQL, zero articles/admins cascade, zero big columns
            local_cache.clear()
            with count_sql_statements(engine) as sqls_25:
                r25 = await client.get("/api/v1/hotspots?page=1&page_size=25")
            assert r25.status_code == 200, r25.text
            b25 = r25.json()
            assert b25["total"] == 25
            assert len(b25["data"]) == 25
            assert len(sqls_25) <= 5, f"Expected <= 5 SQL for 25-hotspot list, got {len(sqls_25)}: {sqls_25}"
            _assert_no_table_hits(sqls_25, ("articles", "admins", "article_images", "article_likes"))

            # Verify SQL column hygiene: no analysis_md/key_points_json, no content_snippet, single tag query
            ht_selects = [s.lower() for s in sqls_25 if "from hot_topics" in s.lower() and "count(" not in s.lower()]
            assert len(ht_selects) == 1
            assert "analysis_md" not in ht_selects[0]
            assert "key_points_json" not in ht_selects[0]

            src_selects = [s.lower() for s in sqls_25 if "from hot_topic_sources" in s.lower()]
            assert len(src_selects) == 1
            assert "content_snippet" not in src_selects[0]
            assert "original_title" not in src_selects[0]
            assert "dedupe_hash" not in src_selects[0]

            tag_selects = [s.lower() for s in sqls_25 if "hot_topic_tags" in s.lower()]
            assert len(tag_selects) == 1, f"Duplicate tag query detected: {tag_selects}"

            # Verify 100% field zero loss on list items
            by_id = {item["id"]: item for item in b25["data"]}
            first = by_id[published_ids[0]]
            assert first["title"] == "Wave12 热点深度解析 #01"
            assert first["slug"] == "w12-hotspot-01"
            assert first["comment_count"] == 2
            assert first["source_count"] == 3
            assert first["source_domains"] == ["arxiv.org", "github.com", "huggingface.co"]
            assert first["source_types"] == ["arxiv", "github", "huggingface"]
            assert first["source_type"] == "arxiv"
            assert first["series_key"] == "agent-engineering"
            assert first["series_title"] == "Agent 工程实战专栏"
            assert first["lesson_order"] == 1
            assert first["difficulty_level"] == "进阶"
            assert first["review_score"] == 86
            assert first["article_id"] is not None
            assert "AI" not in first["tags"]  # bare "AI" dropped when specific tags exist
            assert "推理优化" in first["tags"]
            assert len(first["tags"]) >= 3

            # 2) O(1) scaling invariance: page_size=5 runs exact same SQL count as page_size=25
            local_cache.clear()
            with count_sql_statements(engine) as sqls_5:
                r5 = await client.get("/api/v1/hotspots?page=1&page_size=5")
            assert r5.status_code == 200
            assert len(r5.json()["data"]) == 5
            assert len(sqls_5) == len(sqls_25), f"Non-constant SQL scaling: 5->{len(sqls_5)} vs 25->{len(sqls_25)}"

            # 3) Deep pagination (page=2) & filtered lists stay constant <= 6 SQL
            for qs in (
                "page=2&page_size=10",
                "sort=hottest&page=1&page_size=12",
                "category=AI模型&page=1&page_size=12",
                "source_domain=arxiv&page=1&page_size=12",
                "tag=KV-Cache&page=1&page_size=12",
            ):
                local_cache.clear()
                with count_sql_statements(engine) as sqls_q:
                    rq = await client.get(f"/api/v1/hotspots?{qs}")
                assert rq.status_code == 200, f"{qs}: {rq.text}"
                assert len(sqls_q) <= 6, f"Query `{qs}` exceeded 6 SQL ({len(sqls_q)}): {sqls_q}"
                _assert_no_table_hits(sqls_q, ("articles", "admins", "article_images", "article_likes"))

            # 4) Series list (8 lessons < page_size=20): skips redundant COUNT(*) -> <= 4 SQL!
            local_cache.clear()
            with count_sql_statements(engine) as sqls_series:
                r_ser = await client.get("/api/v1/hotspots?series_key=agent-engineering&page=1&page_size=20")
            assert r_ser.status_code == 200
            ser_body = r_ser.json()
            assert ser_body["total"] == 8
            assert [x["lesson_order"] for x in ser_body["data"]] == [1, 2, 3, 4, 5, 6, 7, 8]
            assert len(sqls_series) <= 4, f"Series list expected <= 4 SQL, got {len(sqls_series)}: {sqls_series}"
            _assert_no_table_hits(sqls_series, ("articles", "admins"))

            # 5) Featured top-3: skips redundant COUNT(*) -> <= 4 SQL!
            local_cache.clear()
            with count_sql_statements(engine) as sqls_feat:
                r_feat = await client.get("/api/v1/hotspots/featured?limit=3")
            assert r_feat.status_code == 200
            feat_data = r_feat.json()
            assert len(feat_data) == 3
            assert feat_data[0]["id"] == published_ids[-1]  # highest heat_score (idx=25)
            assert feat_data[0]["source_count"] == 3
            assert feat_data[0]["comment_count"] == 2
            assert feat_data[0]["source_domains"] == ["arxiv.org", "github.com", "huggingface.co"]
            assert len(sqls_feat) <= 4, f"Featured expected <= 4 SQL, got {len(sqls_feat)}: {sqls_feat}"
            _assert_no_table_hits(sqls_feat, ("articles", "admins", "article_images", "article_likes"))
            assert not any("count(hot_topics.id)" in s.lower() for s in sqls_feat)

            # 6) Teaching paths overview (/paths): 1 scalar SQL!
            local_cache.clear()
            with count_sql_statements(engine) as sqls_paths:
                r_paths = await client.get("/api/v1/hotspots/paths")
            assert r_paths.status_code == 200
            tracks = {t["series_key"]: t for t in r_paths.json()["tracks"]}
            assert tracks["agent-engineering"]["published_count"] == 8
            assert len(sqls_paths) == 1, f"/paths expected 1 SQL, got {len(sqls_paths)}: {sqls_paths}"

            # 7) Detail endpoint: zero articles/admins cascade, full sources preserved, no selectinload(tags) dup
            local_cache.clear()
            with count_sql_statements(engine) as sqls_det:
                r_det = await client.get(f"/api/v1/hotspots/{published_ids[0]}")
            assert r_det.status_code == 200
            det = r_det.json()
            assert det["source_count"] == 3
            assert len(det["sources"]) == 3
            assert det["comment_count"] == 2
            assert det["series_info"]["published_count"] == 8
            _assert_no_table_hits(sqls_det, ("articles", "admins", "article_images", "article_likes"))
            # Ensure no ORM selectinload(HotTopic.tags) pattern ("from hot_topics as hot_topics_1 join hot_topic_tags")
            assert not any("hot_topics_1" in s.lower() and "hot_topic_tags" in s.lower() for s in sqls_det)

    asyncio.run(_run())


def test_hotspots_public_weak_etag_304_admin_isolation_and_external_invalidation(tmp_path: Path):
    """Verify weak ETag 304 (0 SQL, 0 bytes), admin isolation, write & external PRAGMA data_version invalidation."""

    async def _run():
        async with _dense_hotspots_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            engine = env["engine"]
            db_file: Path = env["db_file"]
            admin_headers: Dict[str, str] = env["admin_headers"]
            published_ids: List[int] = env["published_ids"]
            draft_ids: List[int] = env["draft_ids"]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                # 1) Verify weak ETag + 304 Not Modified (0 SQL, empty body) across list, featured, series & paths
                endpoints = (
                    "/api/v1/hotspots?page=1&page_size=12",
                    "/api/v1/hotspots/featured?limit=3",
                    "/api/v1/hotspots?series_key=agent-engineering&page=1&page_size=20",
                    "/api/v1/hotspots/paths",
                )
                etags: Dict[str, str] = {}
                for ep in endpoints:
                    r1 = await client.get(ep)
                    assert r1.status_code == 200, f"{ep}: {r1.text}"
                    etag = r1.headers.get("etag", "")
                    cc = r1.headers.get("cache-control", "")
                    assert etag.startswith('W/"') and etag.endswith('"'), f"{ep} bad ETag: {etag}"
                    assert "public" in cc and "max-age=" in cc, f"{ep} bad Cache-Control: {cc}"
                    etags[ep] = etag

                    # Warm hit: 0 SQL, same ETag
                    with count_sql_statements(engine) as sqls_warm:
                        r_warm = await client.get(ep)
                    assert r_warm.status_code == 200
                    assert r_warm.headers.get("etag") == etag
                    assert len(sqls_warm) == 0, f"{ep} warm hit ran SQL: {sqls_warm}"

                    # Exact weak ETag -> 304 Not Modified, empty body, 0 SQL
                    with count_sql_statements(engine) as sqls_304:
                        r_304 = await client.get(ep, headers={"If-None-Match": etag})
                    assert r_304.status_code == 304
                    assert r_304.content == b""
                    assert r_304.headers.get("etag") == etag
                    assert len(sqls_304) == 0, f"{ep} 304 ran SQL: {sqls_304}"

                    # RFC 7232 weak comparison: strong-form / multi-tag list -> 304, 0 SQL
                    strong_tag = etag[2:]
                    with count_sql_statements(engine) as sqls_multi:
                        r_multi = await client.get(
                            ep,
                            headers={"If-None-Match": f'W/"0000000000000000", {strong_tag}'},
                        )
                    assert r_multi.status_code == 304
                    assert r_multi.content == b""
                    assert len(sqls_multi) == 0

                    # Mismatched ETag -> 200 OK with full payload, still 0 SQL from warm cache
                    with count_sql_statements(engine) as sqls_miss_etag:
                        r_miss = await client.get(ep, headers={"If-None-Match": 'W/"ffffffffffffffff"'})
                    assert r_miss.status_code == 200
                    assert len(r_miss.content) > 0
                    assert len(sqls_miss_etag) == 0

                # 2) Admin isolation: admin sees all 28 rows with private, no-store, NO ETag, never pollutes public cache
                r_adm = await client.get("/api/v1/hotspots?page=1&page_size=12", headers=admin_headers)
                assert r_adm.status_code == 200
                assert r_adm.json()["total"] == 28
                assert "private, no-store" in r_adm.headers.get("cache-control", "")
                assert "etag" not in r_adm.headers

                # Public cache unaffected -> still returns 304 for public ETag with 0 SQL
                with count_sql_statements(engine) as sqls_pub_after_adm:
                    r_pub_check = await client.get(
                        "/api/v1/hotspots?page=1&page_size=12",
                        headers={"If-None-Match": etags["/api/v1/hotspots?page=1&page_size=12"]},
                    )
                assert r_pub_check.status_code == 304
                assert len(sqls_pub_after_adm) == 0

                # 3) Admin write & batch operations: zero implicit selectin on articles/admins + immediate cache invalidation
                target_id = published_ids[-1]  # newest & highest heat_score (idx=25), appears in both list & featured!
                with patch("app.api.v1.hotspots._best_effort_materialize_hotspot", new=AsyncMock(return_value=[])):
                    with count_sql_statements(engine) as sqls_put:
                        r_put = await client.put(
                            f"/api/v1/hotspots/{target_id}",
                            headers=admin_headers,
                            json={
                                "title": "Wave12 管理员修订标题",
                                "tag_names": ["LLM推理", "Agent工程", "Wave12NewTag"],
                            },
                        )
                    assert r_put.status_code == 200, r_put.text
                    _assert_no_table_hits(sqls_put, ("articles", "admins", "article_images", "article_likes"))
                    direct_tag_selects = [
                        s for s in sqls_put if s.lower().startswith("select tags.") and "hot_topic_tags" not in s.lower()
                    ]
                    assert len(direct_tag_selects) == 1, f"Expected 1 batch Tag SELECT on PUT, got {direct_tag_selects}"

                    # Old ETag must NOT return stale 304 after PUT!
                    r_after_put = await client.get(
                        "/api/v1/hotspots?page=1&page_size=12",
                        headers={"If-None-Match": etags["/api/v1/hotspots?page=1&page_size=12"]},
                    )
                    assert r_after_put.status_code == 200
                    assert r_after_put.json()["data"][0]["title"] == "Wave12 管理员修订标题"
                    assert r_after_put.headers["etag"] != etags["/api/v1/hotspots?page=1&page_size=12"]

                    # Admin batch publish + hide + delete: zero implicit selectin on articles/admins/sources/tags!
                    with count_sql_statements(engine) as sqls_batch_pub:
                        r_bpub = await client.post(
                            "/api/v1/hotspots/admin/batch",
                            headers=admin_headers,
                            json={"ids": draft_ids, "action": "publish"},
                        )
                    assert r_bpub.status_code == 200 and r_bpub.json()["affected"] == 2
                    _assert_no_table_hits(
                        sqls_batch_pub,
                        ("articles", "admins", "hot_topic_sources", "hot_topic_tags", "tags"),
                    )

                    with count_sql_statements(engine) as sqls_batch_del:
                        r_bdel = await client.post(
                            "/api/v1/hotspots/admin/batch",
                            headers=admin_headers,
                            json={"ids": draft_ids, "action": "delete"},
                        )
                    assert r_bdel.status_code == 200 and r_bdel.json()["affected"] == 2
                    _assert_no_table_hits(sqls_batch_del, ("articles", "admins", "tags"))

                    # Create -> Hide -> Publish -> Delete lifecycle: zero articles/admins selectin & clean refresh
                    with count_sql_statements(engine) as sqls_create:
                        r_create = await client.post(
                            "/api/v1/hotspots",
                            headers=admin_headers,
                            json={
                                "topic_date": "2026-12-19",
                                "title": "Wave12 新建生命周期验证热点",
                                "slug": "w12-lifecycle-verify",
                                "summary": "生命周期验证摘要",
                                "analysis_md": "# 生命周期验证\n正文",
                                "primary_category": "AI模型",
                                "tag_names": ["LLM推理", "Wave12LifecycleTag"],
                                "sources": [
                                    {
                                        "source_type": "manual",
                                        "source_name": "arXiv",
                                        "source_url": "https://arxiv.org/abs/2612.99999",
                                        "source_domain": "arxiv.org",
                                    }
                                ],
                                "status": "draft",
                            },
                        )
                    assert r_create.status_code == 201, r_create.text
                    created_body = r_create.json()
                    created_id = created_body["id"]
                    assert created_body["source_count"] == 1
                    assert len(created_body["sources"]) == 1
                    assert "Wave12LifecycleTag" in created_body["tags"]
                    _assert_no_table_hits(sqls_create, ("articles", "admins", "article_images", "article_likes"))

                    with count_sql_statements(engine) as sqls_lifecycle:
                        r_pub1 = await client.post(
                            f"/api/v1/hotspots/{created_id}/publish",
                            headers=admin_headers,
                            json={},
                        )
                        assert r_pub1.status_code == 200 and r_pub1.json()["status"] == "published"
                        r_hide1 = await client.post(
                            f"/api/v1/hotspots/{created_id}/hide",
                            headers=admin_headers,
                        )
                        assert r_hide1.status_code == 200 and r_hide1.json()["status"] == "hidden"
                        r_del1 = await client.delete(
                            f"/api/v1/hotspots/{created_id}",
                            headers=admin_headers,
                        )
                        assert r_del1.status_code == 200
                    _assert_no_table_hits(sqls_lifecycle, ("articles", "admins", "article_images", "article_likes"))

                # 4) Cross-process external SQLite write -> PRAGMA data_version invalidates list, featured & series!
                warm_etags: Dict[str, str] = {}
                for ep in endpoints:
                    r_pre = await client.get(ep)
                    assert r_pre.status_code == 200
                    warm_etags[ep] = r_pre.headers["etag"]

                # Mutate both top-featured item (published_ids[-1]) and series lesson #1 (published_ids[0]) externally
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE hot_topics SET title = ? WHERE id = ?",
                        ("外部进程直写刷新标题-Top", published_ids[-1]),
                    )
                    ext_conn.execute(
                        "UPDATE hot_topics SET title = ? WHERE id = ?",
                        ("外部进程直写刷新标题-SeriesL1", published_ids[0]),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Expire the 250ms version-check throttle so next read immediately checks PRAGMA data_version
                local_cache._last_version_check = 0.0

                for ep, expected_substr in (
                    ("/api/v1/hotspots?page=1&page_size=12", "外部进程直写刷新标题-Top"),
                    ("/api/v1/hotspots/featured?limit=3", "外部进程直写刷新标题-Top"),
                    ("/api/v1/hotspots?series_key=agent-engineering&page=1&page_size=20", "外部进程直写刷新标题-SeriesL1"),
                    ("/api/v1/hotspots/paths", "外部进程直写刷新标题-SeriesL1"),
                ):
                    r_fresh = await client.get(ep, headers={"If-None-Match": warm_etags[ep]})
                    assert r_fresh.status_code == 200, f"{ep} returned stale 304 after external SQLite write!"
                    assert expected_substr in r_fresh.text
                    new_etag = r_fresh.headers["etag"]
                    assert new_etag != warm_etags[ep]

                    # Next request with new ETag -> 304 Not Modified, 0 SQL
                    with count_sql_statements(engine) as sqls_re304:
                        r_re304 = await client.get(ep, headers={"If-None-Match": new_etag})
                    assert r_re304.status_code == 304
                    assert r_re304.content == b""
                    assert len(sqls_re304) == 0

    asyncio.run(_run())
