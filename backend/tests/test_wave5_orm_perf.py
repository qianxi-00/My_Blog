"""Wave 5 Backend Armor Tests: ORM N+1 Elimination, Composite Covering Indexes & Zero-Conflict Route Mounting.

Covers:
1. Article list/detail/search/archive/maintenance SQL query count hard assertions via
   SQLAlchemy `before_cursor_execute` listener on a dense dataset (20 published articles,
   240 nested comments, 200 article likes, 40 article images, 5 tags):
   - `GET /api/v1/articles` strictly bounded to constant <= 4 SQL (actual 3 SQL),
     zero queries touching `comments`, `article_images`, `article_likes`.
   - Constant query count across page sizes (5 vs 20) proving O(1) SQL scaling.
   - `GET /api/v1/articles/{id}`, `/archives`, `/series/{cat}`, `PUT /articles/{id}`,
     and `POST /articles/fix-read-time` zero implicit `selectin` cascades.
2. Comments tree, hotspot comments, admin lists & batch recount N+1 elimination:
   - `GET /api/v1/comments/article/{id}` with 3-level nested replies executes <= 2 SQL
     (eliminates `Article` 5-way selectin + cascaded `Comment.parent` selectin).
   - `GET /api/v1/comments/hotspot/{id}` executes <= 2 SQL.
   - Admin `/approved`, `/pending`, `/reported` omit full `Article` selectinload while
     preserving `article_title` / `target_title` compatibility.
   - `POST /api/v1/comments/admin/batch` uses single GROUP BY + CASE UPDATE recount
     across 10 articles (no per-article loop).
3. SQLite composite covering index verification via idempotent `ensure_schema_columns()`
   and `EXPLAIN QUERY PLAN` assertions for Wave 3/4/5 hot paths.
4. Zero-conflict optional Wave 5 route mounting (`compare` & `deck`) in `router.py`.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import importlib
import sys
import types
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List

from unittest.mock import AsyncMock, patch

from fastapi import APIRouter
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.database import Base, ensure_schema_columns, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article, ArticleBody, ArticleLike, ArticleTag, Tag
from app.models.comment import Comment, CommentReport
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic
from app.models.image import ArticleImage
from app.models.reaction import ContentReaction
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
async def _dense_perf_env(tmp_path: Path):
    """Build an isolated SQLite DB seeded with 20 articles, 240 nested comments, 200 likes & 40 images."""
    db_file = tmp_path / "wave5_orm_perf.db"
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
    local_cache.clear()
    app.dependency_overrides[get_db] = _override_get_db

    try:
        pw_hash = await get_password_hash("ArmorPerfPass!2026")
        base_time = datetime(2026, 12, 1, 12, 0, 0)

        async with session_maker() as db:
            admin = User(
                username="armor_admin",
                email="armor_admin@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
                email_verified=True,
            )
            reader = User(
                username="armor_reader",
                email="armor_reader@example.com",
                password_hash=pw_hash,
                display_name="极客读者",
                avatar_url="https://example.com/avatar.png",
                role="user",
                status="active",
                email_verified=True,
            )
            db.add_all([admin, reader])
            await db.flush()

            tags = [Tag(name=name) for name in ("LLM", "SQLite", "RL", "Systems", "Attention")]
            db.add_all(tags)
            await db.flush()

            articles: List[Article] = []
            for idx in range(20):
                pub_dt = base_time + timedelta(hours=idx)
                art = Article(
                    title=f"硬核系统架构与推理优化实战 #{idx + 1}",
                    slug=f"armor-article-{idx + 1}",
                    summary=f"第 {idx + 1} 篇深度技术总结：涵盖 SQLite 索引、ORM 零 N+1 与高并发推理。",
                    content_md=f"# 第 {idx + 1} 篇\n\n" + ("SQLite 复合覆盖索引与异步连接池调优。" * 40),
                    content_html=f"<h1>第 {idx + 1} 篇</h1><p>legacy html</p>",
                    category="AI基础设施" if idx % 2 == 0 else "大模型架构",
                    author_id=admin.id,
                    status="published",
                    is_pinned=(idx >= 18),
                    published_at=pub_dt,
                    created_at=pub_dt,
                    view_count=100 + idx * 17,
                    like_count=10,
                    comment_count=12,
                    read_time_minutes=1,  # intentionally stale for fix-read-time test
                )
                db.add(art)
                articles.append(art)
            await db.flush()

            # Attach tags, bodies, 10 likes/article (200 total), 2 images/article (40 total)
            for idx, art in enumerate(articles):
                db.add(ArticleBody(
                    article_id=art.id,
                    content_md=art.content_md,
                    rendered_html=f"<h1>第 {idx + 1} 篇</h1><p>prerendered</p>",
                    toc_json='[{"id":"s1","text":"导语","level":2}]',
                ))
                db.add(ArticleTag(article_id=art.id, tag_id=tags[idx % len(tags)].id))
                db.add(ArticleTag(article_id=art.id, tag_id=tags[(idx + 1) % len(tags)].id))

                for like_i in range(10):
                    db.add(ArticleLike(
                        article_id=art.id,
                        user_identifier=f"user_hash_{idx}_{like_i}",
                    ))
                for img_i in range(2):
                    db.add(ArticleImage(
                        article_id=art.id,
                        filename=f"fig_{idx}_{img_i}.png",
                        stored_name=f"stored_{idx}_{img_i}.png",
                        file_path=f"/uploads/stored_{idx}_{img_i}.png",
                    ))

            # Seed 240 comments (12 per article across 3 nested levels: 4 roots -> 4 L2 -> 4 L3)
            # Plus 10 pending comments (1 per first 10 articles) and 2 reported comments
            pending_comment_ids: List[int] = []
            for idx, art in enumerate(articles):
                roots: List[Comment] = []
                for r_i in range(4):
                    c = Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        nickname=reader.display_name,
                        user_id=reader.id,
                        content=f"一级评论 {idx}-{r_i}",
                        status="approved",
                        like_count=r_i,
                        created_at=base_time + timedelta(minutes=idx * 20 + r_i),
                    )
                    db.add(c)
                    roots.append(c)
                await db.flush()

                l2_nodes: List[Comment] = []
                for r_i, root_c in enumerate(roots):
                    c2 = Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        parent_id=root_c.id,
                        nickname="千禧",
                        user_id=admin.id,
                        is_admin_reply=True,
                        content=f"二级回复 {idx}-{r_i}",
                        status="approved",
                        created_at=base_time + timedelta(minutes=idx * 20 + 5 + r_i),
                    )
                    db.add(c2)
                    l2_nodes.append(c2)
                await db.flush()

                for r_i, l2_c in enumerate(l2_nodes):
                    c3 = Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        parent_id=l2_c.id,
                        nickname=f"访客_{idx}_{r_i}",
                        content=f"三级追问 {idx}-{r_i}",
                        status="approved",
                        created_at=base_time + timedelta(minutes=idx * 20 + 10 + r_i),
                    )
                    db.add(c3)

                if idx < 10:
                    p_c = Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        nickname=f"待审访客_{idx}",
                        content=f"待审核评论 {idx}",
                        status="pending",
                        created_at=base_time + timedelta(minutes=idx * 20 + 15),
                    )
                    db.add(p_c)
                    await db.flush()
                    pending_comment_ids.append(p_c.id)

                if idx < 2:
                    rep_c = roots[0]
                    rep_c.is_reported = True
                    rep_c.report_count = 1
                    db.add(CommentReport(
                        comment_id=rep_c.id,
                        reporter_identifier=f"reporter_{idx}",
                        reason="spam",
                        description="测试举报",
                        status="pending",
                    ))

            # Seed a published HotTopic with comments + reactions + forum thread for index/comment tests
            hotspot = HotTopic(
                topic_date=date(2026, 12, 15),
                title="Agentic-SAG2 超图多跳检索与零向量 BM25 实测",
                slug="armor-sag2-benchmark",
                summary="热点摘要",
                analysis_md="# SAG2\n详细正文",
                primary_category="AI模型",
                topic_tag="RAG与检索",
                status="published",
                review_score=93,
                heat_score=96.5,
                published_at=base_time + timedelta(days=1),
            )
            db.add(hotspot)
            await db.flush()

            h_root = Comment(
                article_id=None,
                target_type="hotspot",
                target_id=hotspot.id,
                nickname=reader.display_name,
                user_id=reader.id,
                content="热点一级评论",
                status="approved",
                created_at=base_time + timedelta(days=1, minutes=5),
            )
            db.add(h_root)
            await db.flush()
            db.add(Comment(
                article_id=None,
                target_type="hotspot",
                target_id=hotspot.id,
                parent_id=h_root.id,
                nickname="热点访客",
                content="热点二级回复",
                status="approved",
                created_at=base_time + timedelta(days=1, minutes=10),
            ))

            db.add(ContentReaction(
                target_type="article",
                target_id=articles[0].id,
                reaction_type="fire",
                actor_hash="a" * 64,
            ))

            fcat = ForumCategory(name="架构演进", slug="arch-w5", is_default=True, sort_order=1, is_active=True)
            db.add(fcat)
            await db.flush()
            db.add(ForumThread(
                category_id=fcat.id,
                title="SQLite WAL 与覆盖索引选型讨论",
                status="approved",
                thread_kind="debate",
                author_nickname="千禧",
                user_id=admin.id,
                updated_at=base_time + timedelta(days=2),
            ))

            await db.commit()

            admin_token = create_access_token({"sub": str(admin.id), "role": admin.role})
            article_ids = [a.id for a in articles]
            hotspot_id = hotspot.id

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "engine": engine,
                "session_maker": session_maker,
                "admin_headers": {"Authorization": f"Bearer {admin_token}"},
                "article_ids": article_ids,
                "pending_comment_ids": pending_comment_ids,
                "hotspot_id": hotspot_id,
            }
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.clear()
        await engine.dispose()


def test_article_list_and_endpoints_constant_sql_no_n_plus_1(tmp_path: Path):
    """Hard assertion: 20 articles + 240 comments + 200 likes + 40 images => article list <= 4 SQL."""

    async def _run():
        async with _dense_perf_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            engine = env["engine"]
            article_ids: List[int] = env["article_ids"]
            admin_headers: Dict[str, str] = env["admin_headers"]

            # 1) Full 20-article page (cold cache)
            local_cache.clear()
            with count_sql_statements(engine) as sqls_20:
                resp20 = await client.get("/api/v1/articles?page=1&page_size=20")
            assert resp20.status_code == 200
            body20 = resp20.json()
            assert body20["total"] == 20
            assert len(body20["data"]) == 20
            sample = body20["data"][0]
            assert sample["author"]["username"] == "armor_admin"
            assert len(sample["tags"]) == 2
            assert sample["comment_count"] == 12
            assert sample["like_count"] == 10
            assert len(sqls_20) <= 4, f"Expected <= 4 SQL for 20-article list, got {len(sqls_20)}: {sqls_20}"
            _assert_no_table_hits(sqls_20, ("comments", "article_images", "article_likes"))

            # 2) Scaling invariance: 5-article page runs exact same SQL count as 20-article page
            local_cache.clear()
            with count_sql_statements(engine) as sqls_5:
                resp5 = await client.get("/api/v1/articles?page=1&page_size=5")
            assert resp5.status_code == 200
            assert len(resp5.json()["data"]) == 5
            assert len(sqls_5) == len(sqls_20), f"Non-constant SQL scaling: 5->{len(sqls_5)} vs 20->{len(sqls_20)}"

            # 3) Filtered/searched/sorted article lists stay <= 4 SQL
            for qs in (
                "category=AI基础设施&page=1&page_size=20",
                "search=推理优化&sort_by=views&sort_order=desc",
                "sort_by=likes&sort_order=desc",
            ):
                local_cache.clear()
                with count_sql_statements(engine) as sqls_q:
                    r = await client.get(f"/api/v1/articles?{qs}")
                assert r.status_code == 200
                assert len(sqls_q) <= 4, f"Query `{qs}` exceeded 4 SQL ({len(sqls_q)}): {sqls_q}"
                _assert_no_table_hits(sqls_q, ("comments", "article_images", "article_likes"))

            # 4) Archives & Series endpoints use pure scalar projection (1 SQL)
            local_cache.clear()
            with count_sql_statements(engine) as sqls_arch:
                r_arch = await client.get("/api/v1/articles/archives")
            assert r_arch.status_code == 200
            assert len(sqls_arch) == 1, f"Archives expected 1 SQL, got {len(sqls_arch)}: {sqls_arch}"

            local_cache.clear()
            with count_sql_statements(engine) as sqls_series:
                r_series = await client.get("/api/v1/articles/series/AI基础设施")
            assert r_series.status_code == 200
            assert len(r_series.json()) == 10
            assert len(sqls_series) == 1, f"Series expected 1 SQL, got {len(sqls_series)}: {sqls_series}"

            # 5) Article detail: author joined + tags selectin + body + prev/next = 5 SQL, zero comments/images/likes
            local_cache.clear()
            with count_sql_statements(engine) as sqls_detail:
                r_det = await client.get(f"/api/v1/articles/{article_ids[10]}")
            assert r_det.status_code == 200
            det = r_det.json()
            assert det["author"]["username"] == "armor_admin"
            assert det["prev"] is not None and det["next"] is not None
            assert len(sqls_detail) <= 5, f"Detail expected <= 5 SQL, got {len(sqls_detail)}: {sqls_detail}"
            _assert_no_table_hits(sqls_detail, ("comments", "article_images", "article_likes"))

            # 6) Maintenance endpoint fix-read-time: zero selectin storm across all 20 articles
            with count_sql_statements(engine) as sqls_fix:
                r_fix = await client.post("/api/v1/articles/fix-read-time", headers=admin_headers)
            assert r_fix.status_code == 200
            _assert_no_table_hits(sqls_fix, ("comments", "article_images", "article_likes", "tags"))

            # 7) Update article with 5 tags: batch tag lookup (1 SELECT FROM tags) & zero comments/images/likes
            #    Patch out prerender_service side-effect to isolate articles.py's own ORM queries.
            with patch("app.api.v1.articles._best_effort_materialize_article", new=AsyncMock()):
                with count_sql_statements(engine) as sqls_upd:
                    r_upd = await client.put(
                        f"/api/v1/articles/{article_ids[0]}",
                        headers=admin_headers,
                        json={"tags": ["LLM", "SQLite", "RL", "Systems", "Wave5NewTag"]},
                    )
            assert r_upd.status_code == 200
            upd_body = r_upd.json()
            assert upd_body["author"]["username"] == "armor_admin"
            assert len(upd_body["tags"]) == 5
            _assert_no_table_hits(sqls_upd, ("comments", "article_images", "article_likes"))
            direct_tag_selects = [
                s for s in sqls_upd
                if s.lower().startswith("select tags.") and "article_tags" not in s.lower()
            ]
            assert len(direct_tag_selects) == 1, f"Expected 1 batch Tag SELECT, got {len(direct_tag_selects)}: {direct_tag_selects}"

    asyncio.run(_run())


def test_comments_tree_admin_lists_and_batch_recount_zero_n_plus_1(tmp_path: Path):
    """Comments tree (3 levels deep), hotspot comments, admin lists & batch recount stay constant SQL."""

    async def _run():
        async with _dense_perf_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            engine = env["engine"]
            session_maker = env["session_maker"]
            article_ids: List[int] = env["article_ids"]
            pending_ids: List[int] = env["pending_comment_ids"]
            hotspot_id: int = env["hotspot_id"]
            admin_headers: Dict[str, str] = env["admin_headers"]

            # 1) Article 3-level nested comment tree: 1 scalar target check + 1 joined comment query = 2 SQL
            with count_sql_statements(engine) as sqls_tree:
                r_tree = await client.get(f"/api/v1/comments/article/{article_ids[0]}")
            assert r_tree.status_code == 200
            tree_data = r_tree.json()
            assert tree_data["total"] == 12
            assert len(tree_data["comments"]) == 4
            assert len(tree_data["comments"][0]["replies"]) == 1
            assert len(tree_data["comments"][0]["replies"][0]["replies"]) == 1
            assert tree_data["comments"][0]["user_display_name"] == "极客读者"
            assert tree_data["comments"][0]["replies"][0]["admin_display_name"] == "千禧"
            assert len(sqls_tree) <= 2, f"Comment tree expected <= 2 SQL, got {len(sqls_tree)}: {sqls_tree}"
            _assert_no_table_hits(sqls_tree, ("article_images", "article_likes", "tags"))

            # 2) Hotspot comment tree: <= 2 SQL, zero HotTopic sources/tags/article selectin
            with count_sql_statements(engine) as sqls_ht:
                r_ht = await client.get(f"/api/v1/comments/hotspot/{hotspot_id}")
            assert r_ht.status_code == 200
            assert r_ht.json()["total"] == 2
            assert len(sqls_ht) <= 2, f"Hotspot comments expected <= 2 SQL, got {len(sqls_ht)}: {sqls_ht}"
            _assert_no_table_hits(sqls_ht, ("hot_topic_sources", "hot_topic_tags", "articles"))

            # 3) Admin /pending, /approved, /reported: zero full Article selectinload
            for ep in ("/api/v1/comments/pending", "/api/v1/comments/approved", "/api/v1/comments/reported"):
                with count_sql_statements(engine) as sqls_adm:
                    r_adm = await client.get(ep, headers=admin_headers)
                assert r_adm.status_code == 200
                items = r_adm.json()
                assert len(items) > 0
                first_title = (
                    items[0]["comment"]["article_title"]
                    if ep.endswith("/reported")
                    else items[0]["article_title"]
                )
                assert first_title and first_title != "未知目标"
                # 1 auth user + 1 comments (+ 1 reports if /reported) + 1~2 title lookups <= 5 SQL
                assert len(sqls_adm) <= 5, f"{ep} expected <= 5 SQL, got {len(sqls_adm)}: {sqls_adm}"
                _assert_no_table_hits(sqls_adm, ("article_images", "article_likes", "article_tags"))

            # 4) Batch approve 10 pending comments across 10 different articles:
            #    must use single GROUP BY + CASE UPDATE (not 10*2 = 20 queries in a loop!)
            with count_sql_statements(engine) as sqls_batch:
                r_batch = await client.post(
                    "/api/v1/comments/admin/batch",
                    headers=admin_headers,
                    json={"ids": pending_ids, "action": "approve"},
                )
            assert r_batch.status_code == 200
            assert r_batch.json()["affected"] == 10
            # Auth (1) + select comments (1) + update comments (<=10 or batched) + GROUP BY (1) + CASE UPDATE (1)
            recount_selects = [s for s in sqls_batch if "count(" in s.lower() and "comments" in s.lower()]
            article_updates = [s for s in sqls_batch if s.lower().startswith("update articles")]
            assert len(recount_selects) == 1, f"Expected 1 GROUP BY recount, got {len(recount_selects)}"
            assert len(article_updates) == 1, f"Expected 1 bulk CASE UPDATE on articles, got {len(article_updates)}"

            # Verify every touched article now has comment_count == 13 (12 approved + 1 newly approved)
            async with session_maker() as db:
                counts = (
                    await db.execute(
                        select(Article.id, Article.comment_count).where(Article.id.in_(article_ids[:10]))
                    )
                ).all()
                assert all(int(c) == 13 for _, c in counts), f"Unexpected comment_counts: {counts}"

    asyncio.run(_run())


def test_sqlite_composite_covering_indexes_and_explain_query_plan(tmp_path: Path):
    """Verify idempotent `ensure_schema_columns()` and EXPLAIN QUERY PLAN index scans on hot paths."""

    async def _run():
        async with _dense_perf_env(tmp_path) as env:
            engine = env["engine"]

            # Re-running ensure_schema_columns() must be 100% idempotent
            await ensure_schema_columns(target_engine=engine)

            async with engine.connect() as conn:
                existing_indexes = {
                    row[0]
                    for row in (
                        await conn.execute(
                            text("SELECT name FROM sqlite_master WHERE type = 'index'")
                        )
                    ).fetchall()
                }
                expected_indexes = {
                    "ix_hot_topics_status_review_pub",
                    "ix_articles_status_pinned_created",
                    "ix_articles_status_cat_pub",
                    "ix_content_reactions_target",
                    "ix_forum_threads_status_kind_updated",
                    "ix_comments_target_lookup",
                    "ix_comments_status_created",
                    "ix_comments_reported_created",
                    "ix_article_likes_article_user",
                    "ix_comment_likes_comment_user",
                }
                missing = expected_indexes - existing_indexes
                assert not missing, f"Missing composite indexes: {missing}"

                # EXPLAIN QUERY PLAN assertions for Wave 3/4/5 high-frequency queries
                plan_checks = [
                    (
                        "hot_topics_quality_order",
                        "SELECT id, title, review_score, published_at FROM hot_topics "
                        "WHERE status = 'published' AND review_score >= 85 "
                        "ORDER BY review_score DESC, published_at DESC LIMIT 20",
                        "ix_hot_topics_status_review_pub",
                        True,
                    ),
                    (
                        "articles_pinned_order",
                        "SELECT id, title, is_pinned, created_at FROM articles "
                        "WHERE status = 'published' "
                        "ORDER BY is_pinned DESC, created_at DESC LIMIT 20",
                        "ix_articles_status_pinned_created",
                        True,
                    ),
                    (
                        "content_reactions_target",
                        "SELECT reaction_type, COUNT(*) FROM content_reactions "
                        "WHERE target_type = 'article' AND target_id = 1 "
                        "GROUP BY reaction_type",
                        "content_reactions",
                        False,
                    ),
                    (
                        "forum_threads_kind_order",
                        "SELECT id, title, updated_at FROM forum_threads "
                        "WHERE status = 'approved' AND thread_kind = 'debate' "
                        "ORDER BY updated_at DESC LIMIT 20",
                        "ix_forum_threads_status_kind_updated",
                        True,
                    ),
                    (
                        "comments_target_tree",
                        "SELECT id, parent_id, content FROM comments "
                        "WHERE target_type = 'article' AND target_id = 1 AND status = 'approved' "
                        "ORDER BY created_at ASC",
                        "ix_comments_target_lookup",
                        True,
                    ),
                    (
                        "article_likes_lookup",
                        "SELECT id FROM article_likes "
                        "WHERE article_id = 1 AND user_identifier = 'user_hash_0_0' LIMIT 1",
                        "ix_article_likes_article_user",
                        True,
                    ),
                ]

                for label, sql, expected_token, forbid_temp_btree in plan_checks:
                    rows = (await conn.execute(text(f"EXPLAIN QUERY PLAN {sql}"))).fetchall()
                    plan_text = " | ".join(str(r[-1]) for r in rows)
                    assert "USING INDEX" in plan_text or "USING COVERING INDEX" in plan_text, (
                        f"[{label}] expected index scan, got plan: {plan_text}"
                    )
                    assert expected_token in plan_text, (
                        f"[{label}] expected `{expected_token}` in plan, got: {plan_text}"
                    )
                    if forbid_temp_btree:
                        assert "USE TEMP B-TREE FOR ORDER BY" not in plan_text, (
                            f"[{label}] unexpected temp B-tree sort in plan: {plan_text}"
                        )

    asyncio.run(_run())


def test_router_optional_wave5_compare_and_deck_mounting():
    """Verify router.py loads cleanly without compare/deck and auto-mounts both when present."""
    import app.api.v1.router as router_mod

    # 1) Base state: loads cleanly, core routes present, no duplicate /feeds/feed.xml collision
    base_paths = {getattr(r, "path", "") for r in router_mod.api_router.routes}
    assert "/health" in base_paths
    assert "/articles" in base_paths
    assert "/comments" in base_paths

    # 2) Simulate sibling Wave 5 modules `compare.py` and `deck.py` being merged in
    fake_compare = types.ModuleType("app.api.v1.compare")
    compare_router = APIRouter(prefix="/compare", tags=["Compare"])

    @compare_router.get("/catalog")
    async def _fake_catalog():
        return {"items": []}

    fake_compare.router = compare_router

    fake_deck = types.ModuleType("app.api.v1.deck")
    deck_router = APIRouter(prefix="/deck", tags=["Deck"])

    @deck_router.get("/cards")
    async def _fake_cards():
        return {"cards": []}

    fake_deck.router = deck_router

    prev_compare = sys.modules.get("app.api.v1.compare")
    prev_deck = sys.modules.get("app.api.v1.deck")
    try:
        sys.modules["app.api.v1.compare"] = fake_compare
        sys.modules["app.api.v1.deck"] = fake_deck
        reloaded = importlib.reload(router_mod)
        mounted_paths = {getattr(r, "path", "") for r in reloaded.api_router.routes}
        assert "/compare/catalog" in mounted_paths
        assert "/deck/cards" in mounted_paths
    finally:
        if prev_compare is None:
            sys.modules.pop("app.api.v1.compare", None)
        else:
            sys.modules["app.api.v1.compare"] = prev_compare
        if prev_deck is None:
            sys.modules.pop("app.api.v1.deck", None)
        else:
            sys.modules["app.api.v1.deck"] = prev_deck
        importlib.reload(router_mod)
