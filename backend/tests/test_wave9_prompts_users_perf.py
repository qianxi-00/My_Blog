"""Wave 9 Backend Services Verification Suite:
1. Prompts public list & detail LocalVersionedBytesCache + weak ETag 304 +
   Cache-Control (public, max-age=30, s-maxage=180, stale-while-revalidate=300) +
   immediate write invalidation & SQLite PRAGMA data_version cross-process awareness.
2. Users API (/me/bookmarks, /me/articles, /me/threads, /me/likes, /me/comments,
   /{username}) implicit selectin cascade elimination (constant O(1) SQL, zero
   spurious comments/article_images/article_likes/hot_topic_sources/forum_posts hits)
   + strict zero-PII guard on public profile (including nested articles[*].author).
3. Zero-conflict optional Wave 9 `briefings` route mounting in `router.py`.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import importlib
import sqlite3
import sys
import types
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List
from unittest.mock import patch

from fastapi import APIRouter
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article, ArticleLike, ArticleTag, Tag
from app.models.bookmark import Bookmark
from app.models.comment import Comment
from app.models.forum import (
    ForumCategory,
    ForumPost,
    ForumPostLike,
    ForumThread,
    ForumThreadLike,
)
from app.models.hot_topic import HotTopic, HotTopicSource, HotTopicTag
from app.models.image import ArticleImage
from app.models.prompt import Prompt
from app.models.user import User


@contextmanager
def count_sql_statements(engine):
    """Capture all SQL statements executed on `engine` via before_cursor_execute."""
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
async def _isolated_w9_env(tmp_path: Path):
    db_file = tmp_path / "wave9_perf.db"
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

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
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, session_maker, db_file
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.close()
        await engine.dispose()


# ---------------------------------------------------------------------------
# 1. Prompts Public Cache (60+ templates), ETag 304, Write Invalidation & data_version
# ---------------------------------------------------------------------------


def test_prompts_public_cache_etag_304_and_write_invalidation(tmp_path: Path):
    async def _run():
        async with _isolated_w9_env(tmp_path) as (client, engine, session_maker, db_file):
            pw = await get_password_hash("Wave9Pass!2026")
            now = datetime(2026, 12, 19, 10, 0, 0)
            categories = ("Dev", "Writing", "Business", "Academic", "Thinking", "Growth", "Other")

            async with session_maker() as db:
                admin = User(
                    username="w9_admin",
                    email="w9_admin_secret@example.com",
                    password_hash=pw,
                    display_name="千禧",
                    qq="100001",
                    wechat="wx_admin_secret",
                    role="super_admin",
                    status="active",
                    email_verified=True,
                )
                reader = User(
                    username="w9_reader",
                    email="w9_reader_secret@example.com",
                    password_hash=pw,
                    display_name="极客读者",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                db.add_all([admin, reader])
                await db.flush()

                approved_prompts: List[Prompt] = []
                for idx in range(65):
                    p = Prompt(
                        title=f"旗舰提示词模板 #{idx + 1}",
                        description=f"第 {idx + 1} 条面向工程与科研的高密度提示词",
                        content=f"你是专家，请处理 【任务_{idx + 1}】 并输出结构化报告。",
                        category=categories[idx % len(categories)],
                        author_id=admin.id,
                        status="approved",
                        use_count=200 - idx,
                        like_count=100 - (idx % 50),
                        created_at=now - timedelta(minutes=idx),
                    )
                    approved_prompts.append(p)
                pending_prompt = Prompt(
                    title="未审核私有草稿提示词",
                    description="仅管理员可见",
                    content="internal pending prompt",
                    category="Dev",
                    author_id=reader.id,
                    status="pending",
                    use_count=999,
                    like_count=999,
                    created_at=now,
                )
                db.add_all(approved_prompts + [pending_prompt])
                await db.commit()
                target_id = approved_prompts[0].id
                pending_id = pending_prompt.id

                admin_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(admin.id), 'role': admin.role})}"
                }
                reader_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(reader.id), 'role': reader.role})}"
                }

            # Patch settings.DB_PATH to test SQLite file so LocalVersionedBytesCache watches PRAGMA data_version
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                # A) Cold public list (65 templates in 1 page): <= 2 SQL, exact Cache-Control + weak ETag
                with count_sql_statements(engine) as sqls_list_cold:
                    r_list1 = await client.get("/api/v1/prompts?page=1&page_size=65&sort=popular")
                assert r_list1.status_code == 200, r_list1.text
                body_list1 = r_list1.json()
                assert body_list1["total"] == 65
                assert len(body_list1["data"]) == 65
                assert len(sqls_list_cold) <= 2, f"Expected <= 2 SQL on cold list, got {len(sqls_list_cold)}: {sqls_list_cold}"
                _assert_no_table_hits(sqls_list_cold, ("users",))

                cc_list = r_list1.headers.get("cache-control", "")
                assert cc_list == "public, max-age=30, s-maxage=180, stale-while-revalidate=300"
                list_etag = r_list1.headers.get("etag", "")
                assert list_etag.startswith('W/"')

                # B) Warm public list hit: 0 SQL!
                with count_sql_statements(engine) as sqls_list_warm:
                    r_list2 = await client.get("/api/v1/prompts?page=1&page_size=65&sort=popular")
                assert r_list2.status_code == 200
                assert r_list2.headers.get("etag") == list_etag
                assert len(sqls_list_warm) == 0, f"Expected 0 SQL on warm list hit, got {sqls_list_warm}"

                # C) Conditional ETag 304 Not Modified on list: 0 SQL, empty body!
                with count_sql_statements(engine) as sqls_list_304:
                    r_list_304 = await client.get(
                        "/api/v1/prompts?page=1&page_size=65&sort=popular",
                        headers={"If-None-Match": list_etag},
                    )
                assert r_list_304.status_code == 304
                assert r_list_304.content == b""
                assert r_list_304.headers.get("etag") == list_etag
                assert len(sqls_list_304) == 0

                # D) Cold public detail: 1 SQL (joinedload author), exact Cache-Control + weak ETag
                with count_sql_statements(engine) as sqls_det_cold:
                    r_det1 = await client.get(f"/api/v1/prompts/{target_id}")
                assert r_det1.status_code == 200, r_det1.text
                det1 = r_det1.json()
                assert det1["id"] == target_id
                assert det1["author"]["username"] == "w9_admin"
                assert "email" not in det1["author"]
                assert len(sqls_det_cold) == 1, f"Expected 1 SQL on cold detail, got {len(sqls_det_cold)}: {sqls_det_cold}"

                cc_det = r_det1.headers.get("cache-control", "")
                assert cc_det == "public, max-age=30, s-maxage=180, stale-while-revalidate=300"
                det_etag = r_det1.headers.get("etag", "")
                assert det_etag.startswith('W/"')

                # E) Warm detail hit & 304 Not Modified: 0 SQL!
                with count_sql_statements(engine) as sqls_det_warm:
                    r_det2 = await client.get(f"/api/v1/prompts/{target_id}")
                assert r_det2.status_code == 200
                assert r_det2.headers.get("etag") == det_etag
                assert len(sqls_det_warm) == 0

                with count_sql_statements(engine) as sqls_det_304:
                    r_det_304 = await client.get(
                        f"/api/v1/prompts/{target_id}",
                        headers={"If-None-Match": det_etag},
                    )
                assert r_det_304.status_code == 304
                assert len(sqls_det_304) == 0

                # F) Pending prompt hidden from public/reader, visible to admin with private, no-store
                assert (await client.get(f"/api/v1/prompts/{pending_id}")).status_code == 404
                assert (await client.get(f"/api/v1/prompts/{pending_id}", headers=reader_headers)).status_code == 404

                r_admin_pending = await client.get(f"/api/v1/prompts/{pending_id}", headers=admin_headers)
                assert r_admin_pending.status_code == 200
                assert "private, no-store" in r_admin_pending.headers.get("cache-control", "")
                assert r_admin_pending.json()["status"] == "pending"

                r_admin_approved = await client.get(f"/api/v1/prompts/{target_id}", headers=admin_headers)
                assert r_admin_approved.status_code == 200
                assert "private, no-store" in r_admin_approved.headers.get("cache-control", "")

                # G) Write operations (use / like / unlike / update / create / delete) invalidate immediately
                r_use = await client.post(f"/api/v1/prompts/{target_id}/use")
                assert r_use.status_code == 200
                expected_use = det1["use_count"] + 1
                assert r_use.json()["use_count"] == expected_use

                # Old ETag must NOT return stale 304 after write!
                r_det_after_use = await client.get(
                    f"/api/v1/prompts/{target_id}",
                    headers={"If-None-Match": det_etag},
                )
                assert r_det_after_use.status_code == 200
                assert r_det_after_use.json()["use_count"] == expected_use
                new_det_etag = r_det_after_use.headers["etag"]
                assert new_det_etag != det_etag

                r_like = await client.post(f"/api/v1/prompts/{target_id}/like")
                assert r_like.status_code == 200
                expected_like = det1["like_count"] + 1
                assert r_like.json()["like_count"] == expected_like
                r_det_after_like = await client.get(f"/api/v1/prompts/{target_id}")
                assert r_det_after_like.json()["like_count"] == expected_like

                r_unlike = await client.post(f"/api/v1/prompts/{target_id}/unlike")
                assert r_unlike.status_code == 200
                assert r_unlike.json()["like_count"] == det1["like_count"]
                r_det_after_unlike = await client.get(f"/api/v1/prompts/{target_id}")
                assert r_det_after_unlike.json()["like_count"] == det1["like_count"]

                # Admin update -> immediate invalidation
                with patch("app.api.v1.prompts._schedule_prompt_sag2_sync"):
                    r_upd = await client.put(
                        f"/api/v1/prompts/{target_id}",
                        headers=admin_headers,
                        json={"title": "旗舰提示词模板 #1（已修订）"},
                    )
                    assert r_upd.status_code == 200

                    r_det_after_upd = await client.get(f"/api/v1/prompts/{target_id}")
                    assert r_det_after_upd.json()["title"] == "旗舰提示词模板 #1（已修订）"
                    etag_before_ext = r_det_after_upd.headers["etag"]

                    # Create + Delete -> list total reflects 66 then 65 immediately
                    r_new = await client.post(
                        "/api/v1/prompts",
                        headers=admin_headers,
                        json={
                            "title": "Wave9 新增验证模板",
                            "description": "缓存失效验证",
                            "content": "测试内容",
                            "category": "Dev",
                        },
                    )
                    assert r_new.status_code == 200
                    created_id = r_new.json()["id"]
                    assert (await client.get("/api/v1/prompts?page=1&page_size=65&sort=popular")).json()["total"] == 66

                    r_del = await client.delete(f"/api/v1/prompts/{created_id}", headers=admin_headers)
                    assert r_del.status_code == 200
                    assert (await client.get("/api/v1/prompts?page=1&page_size=65&sort=popular")).json()["total"] == 65

                # H) Cross-process SQLite PRAGMA data_version auto-invalidation!
                # Warm detail cache first
                r_warm_pre = await client.get(f"/api/v1/prompts/{target_id}")
                assert r_warm_pre.status_code == 200
                etag_before_ext = r_warm_pre.headers["etag"]

                # Simulate an external process (e.g. another uvicorn worker or sync cron) mutating SQLite directly
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE prompts SET title = ? WHERE id = ?",
                        ("外部进程直写更新标题", target_id),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Expire the 250ms version-check throttle so next read polls PRAGMA data_version immediately
                local_cache._last_version_check = 0.0

                r_after_ext = await client.get(
                    f"/api/v1/prompts/{target_id}",
                    headers={"If-None-Match": etag_before_ext},
                )
                assert r_after_ext.status_code == 200, "Stale 304 returned after external SQLite write!"
                assert r_after_ext.json()["title"] == "外部进程直写更新标题"
                assert r_after_ext.headers["etag"] != etag_before_ext

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 2. Users API: Implicit selectin Cascade Elimination & Constant O(1) SQL
# ---------------------------------------------------------------------------


def test_users_endpoints_constant_sql_no_selectin_cascade(tmp_path: Path):
    async def _run():
        async with _isolated_w9_env(tmp_path) as (client, engine, session_maker, _db):
            pw = await get_password_hash("UsersPerf!2026")
            now = datetime(2026, 12, 19, 12, 0, 0)

            async with session_maker() as db:
                alice = User(
                    username="alice_perf",
                    email="alice_perf_private@example.com",
                    password_hash=pw,
                    display_name="Alice",
                    qq="88776655",
                    wechat="alice_wx_private",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                bob = User(
                    username="bob_perf",
                    email="bob_perf_private@example.com",
                    password_hash=pw,
                    display_name="Bob",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                db.add_all([alice, bob])
                await db.flush()

                tags = [Tag(name=n) for n in ("LLM", "SQLite", "FastAPI")]
                db.add_all(tags)
                await db.flush()

                # Seed 12 published articles for alice with nested comments, likes, images, tags
                articles: List[Article] = []
                for idx in range(12):
                    art = Article(
                        title=f"Alice 架构笔记 #{idx + 1}",
                        slug=f"alice-note-{idx + 1}",
                        summary=f"摘要 #{idx + 1}",
                        content_md="# 正文\n" + ("超长内容" * 50),
                        category="工程实践",
                        author_id=alice.id,
                        status="published",
                        published_at=now - timedelta(hours=idx),
                        created_at=now - timedelta(hours=idx),
                        updated_at=now - timedelta(hours=idx),
                        like_count=3,
                        comment_count=2,
                    )
                    db.add(art)
                    articles.append(art)
                await db.flush()

                for idx, art in enumerate(articles):
                    db.add(ArticleTag(article_id=art.id, tag_id=tags[idx % len(tags)].id))
                    for li in range(3):
                        db.add(ArticleLike(article_id=art.id, user_identifier=f"h_{idx}_{li}"))
                    for im in range(2):
                        db.add(ArticleImage(
                            article_id=art.id,
                            filename=f"f_{idx}_{im}.png",
                            stored_name=f"s_{idx}_{im}.png",
                            file_path=f"/uploads/s_{idx}_{im}.png",
                        ))
                    root_c = Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        user_id=bob.id,
                        nickname="Bob",
                        content=f"根评论 {idx}",
                        status="approved",
                    )
                    db.add(root_c)
                    await db.flush()
                    db.add(Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        parent_id=root_c.id,
                        user_id=alice.id,
                        nickname="Alice",
                        content=f"Alice 回复 {idx}",
                        status="approved",
                    ))

                # Seed 6 published HotTopics with sources, tags, and linked article_id
                hotspots: List[HotTopic] = []
                for idx in range(6):
                    ht = HotTopic(
                        topic_date=date(2026, 12, 19),
                        title=f"热点论文解析 #{idx + 1}",
                        slug=f"w9-hotspot-{idx + 1}",
                        summary=f"热点摘要 #{idx + 1}",
                        analysis_md="正文分析",
                        heat_score=90.0 + idx,
                        status="published",
                        primary_category="AI模型",
                        article_id=articles[idx].id if idx == 0 else None,
                        published_at=now - timedelta(hours=idx),
                    )
                    db.add(ht)
                    hotspots.append(ht)
                await db.flush()

                for idx, ht in enumerate(hotspots):
                    db.add(HotTopicTag(topic_id=ht.id, tag_id=tags[idx % len(tags)].id))
                    db.add(HotTopicSource(
                        topic_id=ht.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url=f"https://arxiv.org/abs/2612.{10000 + idx}",
                    ))

                # Seed 6 approved Prompts
                prompts: List[Prompt] = []
                for idx in range(6):
                    p = Prompt(
                        title=f"Alice 提示词 #{idx + 1}",
                        description=f"描述 #{idx + 1}",
                        content="内容模板",
                        category="Dev",
                        author_id=alice.id,
                        status="approved",
                    )
                    db.add(p)
                    prompts.append(p)
                await db.flush()

                # Seed ForumCategory + 6 threads by alice + 5 threads by bob (tests ForumCategory.threads cascade!)
                cat = ForumCategory(name="工程架构", slug="arch-w9", sort_order=1, is_active=True)
                db.add(cat)
                await db.flush()

                alice_threads: List[ForumThread] = []
                first_posts: List[ForumPost] = []
                for idx in range(6):
                    th = ForumThread(
                        category_id=cat.id,
                        title=f"Alice 讨论帖 #{idx + 1}",
                        status="approved",
                        is_hidden=False,
                        reply_count=2,
                        like_count=1,
                        last_floor=2,
                        user_id=alice.id,
                        author_nickname="Alice",
                        last_post_at=now - timedelta(minutes=idx),
                    )
                    db.add(th)
                    alice_threads.append(th)
                for idx in range(5):
                    db.add(ForumThread(
                        category_id=cat.id,
                        title=f"Bob 同分类讨论帖 #{idx + 1}",
                        status="approved",
                        is_hidden=False,
                        reply_count=1,
                        last_floor=1,
                        user_id=bob.id,
                        author_nickname="Bob",
                    ))
                await db.flush()

                for idx, th in enumerate(alice_threads):
                    p1 = ForumPost(
                        thread_id=th.id,
                        floor=1,
                        user_id=alice.id,
                        nickname="Alice",
                        content=f"首帖正文 {idx}",
                        status="approved",
                    )
                    db.add(p1)
                    await db.flush()
                    p2 = ForumPost(
                        thread_id=th.id,
                        parent_id=p1.id,
                        floor=2,
                        user_id=bob.id,
                        nickname="Bob",
                        content=f"回复正文 {idx}",
                        status="approved",
                    )
                    db.add(p2)
                    await db.flush()
                    th.last_post_id = p2.id
                    first_posts.append(p2)

                # Seed 16 Bookmarks across all 4 types (4 each)
                for i in range(4):
                    db.add(Bookmark(user_id=alice.id, target_type="article", target_id=articles[i].id))
                    db.add(Bookmark(user_id=alice.id, target_type="hotspot", target_id=hotspots[i].id))
                    db.add(Bookmark(user_id=alice.id, target_type="prompt", target_id=prompts[i].id))
                    db.add(Bookmark(user_id=alice.id, target_type="thread", target_id=alice_threads[i].id))

                # Seed Likes (threads + posts)
                for i in range(3):
                    db.add(ForumThreadLike(thread_id=alice_threads[i].id, user_id=alice.id))
                    db.add(ForumPostLike(post_id=first_posts[i].id, user_id=alice.id))

                await db.commit()
                alice_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(alice.id), 'role': alice.role})}"
                }

            # 1) GET /me/bookmarks across all 4 types: constant <= 7 SQL, zero implicit selectin tables
            with count_sql_statements(engine) as sqls_bm_all:
                r_bm = await client.get("/api/v1/users/me/bookmarks?page=1&page_size=20", headers=alice_headers)
            assert r_bm.status_code == 200, r_bm.text
            bm_body = r_bm.json()
            assert bm_body["total"] == 16
            assert len(bm_body["data"]) == 16
            bm_by_type = {}
            for item in bm_body["data"]:
                bm_by_type.setdefault(item["target_type"], []).append(item)
            assert len(bm_by_type["article"]) == 4
            assert len(bm_by_type["hotspot"]) == 4
            assert len(bm_by_type["prompt"]) == 4
            assert len(bm_by_type["thread"]) == 4
            assert bm_by_type["thread"][0]["extra"]["category"] == "工程架构"
            assert bm_by_type["thread"][0]["extra"]["reply_count"] == 2
            assert len(sqls_bm_all) <= 7, f"/me/bookmarks expected <= 7 SQL, got {len(sqls_bm_all)}: {sqls_bm_all}"
            _assert_no_table_hits(
                sqls_bm_all,
                ("comments", "article_images", "article_likes", "hot_topic_sources", "hot_topic_tags", "forum_posts", "admins"),
            )

            # 2) GET /me/articles: constant <= 4 SQL and O(1) scaling invariance (page_size 3 vs 12)
            with count_sql_statements(engine) as sqls_art_12:
                r_art12 = await client.get("/api/v1/users/me/articles?page=1&page_size=12", headers=alice_headers)
            assert r_art12.status_code == 200, r_art12.text
            assert r_art12.json()["total"] == 12
            assert len(r_art12.json()["data"]) == 12
            assert len(sqls_art_12) <= 4, f"/me/articles expected <= 4 SQL, got {len(sqls_art_12)}: {sqls_art_12}"
            _assert_no_table_hits(sqls_art_12, ("comments", "article_images", "article_likes"))

            with count_sql_statements(engine) as sqls_art_3:
                r_art3 = await client.get("/api/v1/users/me/articles?page=1&page_size=3", headers=alice_headers)
            assert r_art3.status_code == 200
            assert len(r_art3.json()["data"]) == 3
            assert len(sqls_art_3) == len(sqls_art_12), f"Non-constant /me/articles SQL: 3->{len(sqls_art_3)} vs 12->{len(sqls_art_12)}"

            # 3) GET /me/threads: constant <= 4 SQL, zero forum_posts & zero ForumCategory.threads cascade
            with count_sql_statements(engine) as sqls_th:
                r_th = await client.get("/api/v1/users/me/threads?page=1&page_size=10", headers=alice_headers)
            assert r_th.status_code == 200, r_th.text
            assert r_th.json()["total"] == 6
            assert r_th.json()["data"][0]["category_name"] == "工程架构"
            assert len(sqls_th) <= 4, f"/me/threads expected <= 4 SQL, got {len(sqls_th)}: {sqls_th}"
            _assert_no_table_hits(sqls_th, ("forum_posts", "admins"))

            # 4) GET /me/likes: zero implicit ForumCategory.threads or ForumPost.parent/replies/admin cascades
            with count_sql_statements(engine) as sqls_likes:
                r_likes = await client.get("/api/v1/users/me/likes?page=1&page_size=10", headers=alice_headers)
            assert r_likes.status_code == 200, r_likes.text
            assert r_likes.json()["total_threads"] == 3
            assert r_likes.json()["total_posts"] == 3
            assert len(sqls_likes) <= 5, f"/me/likes expected <= 5 SQL, got {len(sqls_likes)}: {sqls_likes}"
            _assert_no_table_hits(sqls_likes, ("admins",))

            # 5) GET /me/comments: zero recursive Comment.parent selectin query
            with count_sql_statements(engine) as sqls_cm:
                r_cm = await client.get("/api/v1/users/me/comments?page=1&page_size=10", headers=alice_headers)
            assert r_cm.status_code == 200, r_cm.text
            assert r_cm.json()["total"] == 12
            assert len(sqls_cm) <= 4, f"/me/comments expected <= 4 SQL, got {len(sqls_cm)}: {sqls_cm}"

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 3. Public Profile (/{username}): Constant SQL & Strict Zero-PII Guard
# ---------------------------------------------------------------------------


def test_public_profile_constant_sql_and_zero_pii_leak(tmp_path: Path):
    async def _run():
        async with _isolated_w9_env(tmp_path) as (client, engine, session_maker, _db):
            pw = await get_password_hash("SuperSecretPass!2026")
            now = datetime(2026, 12, 19, 14, 0, 0)

            async with session_maker() as db:
                boss = User(
                    username="boss_profile",
                    email="boss_super_secret@private.invalid",
                    password_hash=pw,
                    display_name="站长主页",
                    bio="系统架构师",
                    qq="9988776655",
                    wechat="boss_wx_secret_99",
                    github="https://github.com/boss",
                    website="https://blog.example.com",
                    role="super_admin",
                    status="active",
                    email_verified=True,
                )
                member = User(
                    username="member_profile",
                    email="member_private_mail@private.invalid",
                    password_hash=pw,
                    display_name="社区作者",
                    bio="AI 工程师",
                    qq="1122334455",
                    wechat="member_wx_secret_11",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                db.add_all([boss, member])
                await db.flush()

                tag = Tag(name="Systems")
                cat = ForumCategory(name="技术探讨", slug="tech-prof", sort_order=1, is_active=True)
                db.add_all([tag, cat])
                await db.flush()

                for u in (boss, member):
                    for idx in range(4):
                        art = Article(
                            title=f"{u.username} 原创文章 #{idx + 1}",
                            slug=f"{u.username}-art-{idx + 1}",
                            summary="文章摘要",
                            content_md="完整正文",
                            category="AI基础设施",
                            author_id=u.id,
                            status="published",
                            published_at=now - timedelta(hours=idx),
                            like_count=5,
                            comment_count=2,
                        )
                        db.add(art)
                        await db.flush()
                        db.add(ArticleTag(article_id=art.id, tag_id=tag.id))
                        db.add(ArticleLike(article_id=art.id, user_identifier=f"lk_{u.id}_{idx}"))
                        db.add(ArticleImage(
                            article_id=art.id,
                            filename=f"img_{u.id}_{idx}.png",
                            stored_name=f"st_{u.id}_{idx}.png",
                            file_path=f"/uploads/st_{u.id}_{idx}.png",
                        ))
                        db.add(Comment(
                            article_id=art.id,
                            target_type="article",
                            target_id=art.id,
                            nickname="访客",
                            content="测试评论",
                            status="approved",
                        ))

                    db.add(Prompt(
                        title=f"{u.username} 精选 Prompt",
                        description="描述",
                        content="模板正文",
                        category="Dev",
                        author_id=u.id,
                        status="approved",
                    ))
                    th = ForumThread(
                        category_id=cat.id,
                        title=f"{u.username} 社区主题",
                        status="approved",
                        is_hidden=False,
                        reply_count=1,
                        last_floor=1,
                        user_id=u.id,
                        author_nickname=u.display_name,
                    )
                    db.add(th)
                    await db.flush()
                    db.add(ForumPost(
                        thread_id=th.id,
                        floor=1,
                        user_id=u.id,
                        nickname=u.display_name,
                        content="主题首帖",
                        status="approved",
                    ))

                await db.commit()

            for uname, secrets_to_forbid in (
                ("boss_profile", ("boss_super_secret@private.invalid", "9988776655", "boss_wx_secret_99")),
                ("member_profile", ("member_private_mail@private.invalid", "1122334455", "member_wx_secret_11")),
            ):
                with count_sql_statements(engine) as sqls_prof:
                    resp = await client.get(f"/api/v1/users/{uname}")
                assert resp.status_code == 200, resp.text
                raw_text = resp.text
                data = resp.json()

                # Constant SQL <= 5 (user + articles + tags + prompts + threads JOIN category)
                assert len(sqls_prof) <= 5, f"/{uname} expected <= 5 SQL, got {len(sqls_prof)}: {sqls_prof}"
                _assert_no_table_hits(sqls_prof, ("comments", "article_images", "article_likes", "forum_posts", "admins"))

                # SQL-level check: users query must not even select email/qq/wechat/password_hash
                user_selects = [s.lower() for s in sqls_prof if "from users" in s.lower()]
                assert len(user_selects) == 1
                for sensitive_col in ("users.email", "users.qq", "users.wechat", "users.password_hash"):
                    assert sensitive_col not in user_selects[0], f"Sensitive column `{sensitive_col}` selected in {user_selects[0]}"

                # Payload-level zero-PII checks (top-level AND nested articles[*].author)
                assert "email" not in data
                assert "qq" not in data
                assert "wechat" not in data
                assert "password_hash" not in data
                assert data["stats"] == {"articles": 4, "prompts": 1, "threads": 1}
                assert len(data["articles"]) == 4
                for art_item in data["articles"]:
                    assert art_item["author"]["username"] == uname
                    assert art_item["author"]["email"] is None
                    assert art_item["author"]["qq"] is None
                    assert art_item["author"]["wechat"] is None
                for secret_val in secrets_to_forbid:
                    assert secret_val not in raw_text, f"PII leak `{secret_val}` found in /{uname} response!"

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 4. Zero-Conflict Optional Wave 9 `briefings` Route Mounting in router.py
# ---------------------------------------------------------------------------


def test_router_optional_wave9_briefings_mounting():
    """Verify router.py loads cleanly without briefings and auto-mounts it with or without prefix."""
    import app.api.v1.router as router_mod

    # 1) Base state: loads cleanly, core routes present
    base_paths = {getattr(r, "path", "") for r in router_mod.api_router.routes}
    assert "/health" in base_paths
    assert "/prompts" in base_paths
    assert "/users/{username}" in base_paths

    import app.api.v1 as v1_pkg

    prev_briefings = sys.modules.get("app.api.v1.briefings")
    prev_attr = getattr(v1_pkg, "briefings", None)
    try:
        # 2a) Simulate sibling module `briefings.py` with explicit prefix="/briefings"
        fake_prefixed = types.ModuleType("app.api.v1.briefings")
        prefixed_router = APIRouter(prefix="/briefings", tags=["Briefings"])

        @prefixed_router.get("/today")
        async def _fake_today_prefixed():
            return {"items": []}

        fake_prefixed.router = prefixed_router
        sys.modules["app.api.v1.briefings"] = fake_prefixed
        setattr(v1_pkg, "briefings", fake_prefixed)
        reloaded = importlib.reload(router_mod)
        mounted_paths = {getattr(r, "path", "") for r in reloaded.api_router.routes}
        assert "/briefings/today" in mounted_paths
        assert "/briefings/briefings/today" not in mounted_paths

        # 2b) Simulate sibling module `briefings.py` without prefix (auto-prefixed to /briefings)
        fake_unprefixed = types.ModuleType("app.api.v1.briefings")
        unprefixed_router = APIRouter(tags=["Briefings"])

        @unprefixed_router.get("/latest")
        async def _fake_latest():
            return {"items": []}

        fake_unprefixed.router = unprefixed_router
        sys.modules["app.api.v1.briefings"] = fake_unprefixed
        setattr(v1_pkg, "briefings", fake_unprefixed)
        reloaded2 = importlib.reload(router_mod)
        mounted_paths2 = {getattr(r, "path", "") for r in reloaded2.api_router.routes}
        assert "/briefings/latest" in mounted_paths2
    finally:
        if prev_briefings is None:
            sys.modules.pop("app.api.v1.briefings", None)
        else:
            sys.modules["app.api.v1.briefings"] = prev_briefings
        if prev_attr is None:
            if hasattr(v1_pkg, "briefings"):
                delattr(v1_pkg, "briefings")
        else:
            setattr(v1_pkg, "briefings", prev_attr)
        importlib.reload(router_mod)
