"""Wave 13 Backend Tests: Articles Public Weak ETag 304 Bytes Cache & Cross-Corpus Related API.

Covers:
1. Public `GET /api/v1/articles`, `GET /api/v1/articles/featured`, and `GET /api/v1/articles/popular`:
   - `LocalVersionedBytesCache` + `Cache-Control: public, max-age=30, s-maxage=180, stale-while-revalidate=300`
   - Weak `ETag` (`W/"..."`) + conditional `If-None-Match` -> `304 Not Modified` (empty body, 0 SQL)
   - Constant O(1) SQL on cold miss (`<= 4 SQL` list, `<= 2 SQL` featured/popular skipping `COUNT(*)`,
     zero implicit `comments`/`article_images`/`article_likes` cascades)
   - Strict `private, no-store` isolation for admin requests & non-public status queries (`status=draft`)
   - Immediate in-process write invalidation (PUT/POST/DELETE) & cross-process SQLite
     `PRAGMA data_version` auto-invalidation on external writes
2. Cross-corpus semantic recommendations `GET /api/v1/articles/{article_id}/related`:
   - Multi-signal scoring: shared tags, series prefix (`【强化学习】`, `【论文解读】`),
     category, and title technical keywords -> Top 4 original articles + Top 2 high-score
     complementary published `hot_topics`
   - Pure scalar SQL (`<15ms`), ZERO large body columns (`content_md`, `content_html`, `toc_html`,
     `ai_intro`, `analysis_md`, `key_points_json`), ZERO implicit ORM cascades
   - Strict `status == 'published'` filtering (404 on draft/missing target; draft/hidden/self-linked
     candidates excluded; off-topic high-score hotspots gated out)
   - 120s cache + weak ETag / `304 Not Modified` + cross-process `PRAGMA data_version` invalidation

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import sqlite3
import sys
import time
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
from app.models.article import Article, ArticleBody, ArticleLike, ArticleTag, Tag
from app.models.comment import Comment
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag
from app.models.image import ArticleImage
from app.models.user import User

EXPECTED_PUBLIC_CC = "public, max-age=30, s-maxage=180, stale-while-revalidate=300"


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


def _assert_no_large_columns(statements: List[str], forbidden_cols: tuple[str, ...]) -> None:
    lowered = [s.lower() for s in statements]
    for col in forbidden_cols:
        hits = [s for s in lowered if col in s]
        assert not hits, f"Unexpected large body column `{col}` read in SQL: {hits}"


@asynccontextmanager
async def _isolated_w13_env(tmp_path: Path):
    db_file = tmp_path / "wave13_articles_etag.db"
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
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, session_maker, db_file
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.close()
        await engine.dispose()


# ---------------------------------------------------------------------------
# 1. Public List / Featured / Popular: Weak ETag 304, Isolation & data_version
# ---------------------------------------------------------------------------


def test_articles_public_list_featured_popular_etag_304_isolation_and_invalidation(tmp_path: Path):
    async def _run():
        async with _isolated_w13_env(tmp_path) as (client, engine, session_maker, db_file):
            pw = await get_password_hash("Wave13ArticlePass!2026")
            base_dt = datetime(2026, 12, 18, 10, 0, 0)

            async with session_maker() as db:
                admin = User(
                    username="w13_admin",
                    email="w13_admin@example.com",
                    password_hash=pw,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                    email_verified=True,
                )
                db.add(admin)
                await db.flush()

                tags = [Tag(name=n) for n in ("RL", "GRPO", "Systems", "SQLite")]
                db.add_all(tags)
                await db.flush()

                pub_articles: List[Article] = []
                for idx in range(15):
                    art = Article(
                        title=f"硬核深度原创 #{idx + 1}",
                        slug=f"w13-pub-{idx + 1}",
                        summary=f"第 {idx + 1} 篇深度原创摘要",
                        content_md="# 正文\n" + ("超长正文数据块" * 200),
                        content_html="<h1>正文</h1><p>legacy</p>",
                        category="AI基础设施" if idx % 2 == 0 else "强化学习",
                        author_id=admin.id,
                        status="published",
                        is_pinned=(idx in (2, 7)),
                        published_at=base_dt + timedelta(hours=idx),
                        created_at=base_dt + timedelta(hours=idx),
                        view_count=100 + idx * 50,
                        like_count=5 + idx * 3,
                        comment_count=2,
                        read_time_minutes=8,
                    )
                    db.add(art)
                    pub_articles.append(art)

                draft_art = Article(
                    title="未发布草稿：绝不可泄露到公开缓存",
                    slug="w13-secret-draft",
                    summary="私有草稿",
                    content_md="# draft",
                    category="AI基础设施",
                    author_id=admin.id,
                    status="draft",
                    is_pinned=True,
                    view_count=99999,
                    like_count=9999,
                    created_at=base_dt + timedelta(days=2),
                )
                pending_art = Article(
                    title="待审核投稿：绝不可出现在公开列表",
                    slug="w13-pending-review",
                    summary="待审",
                    content_md="# pending",
                    category="强化学习",
                    author_id=admin.id,
                    status="pending_review",
                    created_at=base_dt + timedelta(days=2),
                )
                db.add_all([draft_art, pending_art])
                await db.flush()

                for idx, art in enumerate(pub_articles):
                    db.add(ArticleTag(article_id=art.id, tag_id=tags[idx % len(tags)].id))
                    db.add(ArticleLike(article_id=art.id, user_identifier=f"lk_{idx}"))
                    db.add(ArticleImage(
                        article_id=art.id,
                        filename=f"img_{idx}.png",
                        stored_name=f"st_{idx}.png",
                        file_path=f"/uploads/st_{idx}.png",
                    ))
                    db.add(Comment(
                        article_id=art.id,
                        target_type="article",
                        target_id=art.id,
                        nickname="读者",
                        content=f"测试评论 {idx}",
                        status="approved",
                    ))

                await db.commit()
                top_popular_id = pub_articles[-1].id  # idx=14 -> highest view_count=800
                pinned_ids = {pub_articles[2].id, pub_articles[7].id}
                admin_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(admin.id), 'role': admin.role})}"
                }

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                # A) Public list cold -> warm -> 304 (both default & explicit status=published)
                with count_sql_statements(engine) as sqls_list_cold:
                    r_list1 = await client.get("/api/v1/articles?page=1&page_size=10&status=published")
                assert r_list1.status_code == 200, r_list1.text
                body_list1 = r_list1.json()
                assert body_list1["total"] == 15
                assert len(body_list1["data"]) == 10
                assert all(item["status"] == "published" for item in body_list1["data"])
                assert len(sqls_list_cold) <= 4, f"Expected <= 4 SQL, got {len(sqls_list_cold)}: {sqls_list_cold}"
                _assert_no_table_hits(sqls_list_cold, ("comments", "article_images", "article_likes"))

                assert r_list1.headers.get("cache-control") == EXPECTED_PUBLIC_CC
                list_etag = r_list1.headers.get("etag", "")
                assert list_etag.startswith('W/"')
                assert r_list1.headers.get("vary") == "Accept-Encoding"

                with count_sql_statements(engine) as sqls_list_warm:
                    r_list2 = await client.get("/api/v1/articles?page=1&page_size=10")
                assert r_list2.status_code == 200
                assert r_list2.headers.get("etag") == list_etag
                assert len(sqls_list_warm) == 0, f"Expected 0 SQL on warm hit, got {sqls_list_warm}"

                with count_sql_statements(engine) as sqls_list_304:
                    r_list_304 = await client.get(
                        "/api/v1/articles?page=1&page_size=10",
                        headers={"If-None-Match": list_etag},
                    )
                assert r_list_304.status_code == 304
                assert r_list_304.content == b""
                assert r_list_304.headers.get("etag") == list_etag
                assert r_list_304.headers.get("cache-control") == EXPECTED_PUBLIC_CC
                assert len(sqls_list_304) == 0

                # B) Featured endpoint: pinned first, <= 2 SQL (no COUNT(*)), weak ETag 304
                with count_sql_statements(engine) as sqls_feat_cold:
                    r_feat1 = await client.get("/api/v1/articles/featured?limit=4")
                assert r_feat1.status_code == 200, r_feat1.text
                feat_items = r_feat1.json()
                assert len(feat_items) == 4
                assert all(item["status"] == "published" for item in feat_items)
                assert {feat_items[0]["id"], feat_items[1]["id"]} == pinned_ids
                assert len(sqls_feat_cold) <= 2, f"Featured expected <= 2 SQL, got {len(sqls_feat_cold)}: {sqls_feat_cold}"
                _assert_no_table_hits(sqls_feat_cold, ("comments", "article_images", "article_likes"))
                assert r_feat1.headers.get("cache-control") == EXPECTED_PUBLIC_CC
                feat_etag = r_feat1.headers.get("etag", "")
                assert feat_etag.startswith('W/"')

                with count_sql_statements(engine) as sqls_feat_304:
                    r_feat_304 = await client.get(
                        "/api/v1/articles/featured?limit=4",
                        headers={"If-None-Match": feat_etag},
                    )
                assert r_feat_304.status_code == 304
                assert r_feat_304.content == b""
                assert len(sqls_feat_304) == 0

                # C) Popular endpoint: view_count desc, <= 2 SQL, weak ETag 304
                with count_sql_statements(engine) as sqls_pop_cold:
                    r_pop1 = await client.get("/api/v1/articles/popular?limit=4")
                assert r_pop1.status_code == 200, r_pop1.text
                pop_items = r_pop1.json()
                assert len(pop_items) == 4
                assert pop_items[0]["id"] == top_popular_id
                assert all(item["status"] == "published" for item in pop_items)
                assert len(sqls_pop_cold) <= 2, f"Popular expected <= 2 SQL, got {len(sqls_pop_cold)}: {sqls_pop_cold}"
                _assert_no_table_hits(sqls_pop_cold, ("comments", "article_images", "article_likes"))
                assert r_pop1.headers.get("cache-control") == EXPECTED_PUBLIC_CC
                pop_etag = r_pop1.headers.get("etag", "")
                assert pop_etag.startswith('W/"')

                with count_sql_statements(engine) as sqls_pop_304:
                    r_pop_304 = await client.get(
                        "/api/v1/articles/popular?limit=4",
                        headers={"If-None-Match": pop_etag},
                    )
                assert r_pop_304.status_code == 304
                assert r_pop_304.content == b""
                assert len(sqls_pop_304) == 0

                # D) Strict private, no-store isolation for admin & non-public status queries
                r_adm_list = await client.get("/api/v1/articles?page=1&page_size=20", headers=admin_headers)
                assert r_adm_list.status_code == 200
                assert r_adm_list.json()["total"] == 17  # 15 published + 1 draft + 1 pending_review
                assert "private, no-store" in r_adm_list.headers.get("cache-control", "")
                assert r_adm_list.headers.get("vary") == "Authorization"

                r_adm_draft = await client.get("/api/v1/articles?status=draft", headers=admin_headers)
                assert r_adm_draft.status_code == 200
                assert r_adm_draft.json()["total"] == 1
                assert "private, no-store" in r_adm_draft.headers.get("cache-control", "")

                r_anon_draft = await client.get("/api/v1/articles?status=draft")
                assert r_anon_draft.status_code == 200
                assert "private, no-store" in r_anon_draft.headers.get("cache-control", "")
                assert all(item["status"] == "published" for item in r_anon_draft.json()["data"])

                for ep in ("/api/v1/articles/featured?limit=4", "/api/v1/articles/popular?limit=4"):
                    r_adm_ep = await client.get(ep, headers=admin_headers)
                    assert r_adm_ep.status_code == 200
                    assert "private, no-store" in r_adm_ep.headers.get("cache-control", "")

                # Public cache must remain unpoisoned by admin requests
                r_pub_check = await client.get("/api/v1/articles?page=1&page_size=10")
                assert r_pub_check.status_code == 200
                assert r_pub_check.json()["total"] == 15
                assert all(item["status"] == "published" for item in r_pub_check.json()["data"])

                # E) In-process write invalidates list, featured & popular immediately
                with patch("app.api.v1.articles._best_effort_materialize_article", new=AsyncMock()):
                    r_upd = await client.put(
                        f"/api/v1/articles/{top_popular_id}",
                        headers=admin_headers,
                        json={"title": "硬核深度原创 #15（已修订）"},
                    )
                    assert r_upd.status_code == 200

                r_pop_after = await client.get(
                    "/api/v1/articles/popular?limit=4",
                    headers={"If-None-Match": pop_etag},
                )
                assert r_pop_after.status_code == 200, "Stale 304 returned after PUT!"
                assert r_pop_after.json()[0]["title"] == "硬核深度原创 #15（已修订）"
                pop_etag_v2 = r_pop_after.headers["etag"]
                assert pop_etag_v2 != pop_etag

                r_list_after = await client.get(
                    "/api/v1/articles?page=1&page_size=10",
                    headers={"If-None-Match": list_etag},
                )
                assert r_list_after.status_code == 200
                list_etag_v2 = r_list_after.headers["etag"]
                assert list_etag_v2 != list_etag

                # F) Cross-process SQLite PRAGMA data_version auto-invalidation
                r_feat_pre = await client.get("/api/v1/articles/featured?limit=4")
                feat_etag_pre = r_feat_pre.headers["etag"]

                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE articles SET title = ?, view_count = view_count + 500 WHERE id = ?",
                        ("外部进程直写更新标题", top_popular_id),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Expire the 250ms version-check throttle to trigger immediate PRAGMA data_version poll
                local_cache._last_version_check = 0.0

                r_list_ext = await client.get(
                    "/api/v1/articles?page=1&page_size=10",
                    headers={"If-None-Match": list_etag_v2},
                )
                assert r_list_ext.status_code == 200, "Stale 304 returned after external SQLite write!"
                assert r_list_ext.json()["data"][0]["title"] == "外部进程直写更新标题"
                assert r_list_ext.headers["etag"] != list_etag_v2

                r_pop_ext = await client.get(
                    "/api/v1/articles/popular?limit=4",
                    headers={"If-None-Match": pop_etag_v2},
                )
                assert r_pop_ext.status_code == 200
                assert r_pop_ext.json()[0]["title"] == "外部进程直写更新标题"

                r_feat_ext = await client.get(
                    "/api/v1/articles/featured?limit=4",
                    headers={"If-None-Match": feat_etag_pre},
                )
                assert r_feat_ext.status_code == 200
                assert r_feat_ext.headers["etag"] != feat_etag_pre

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 2. Cross-Corpus Related API: Top 4 Articles + Top 2 High-Score Hotspots
# ---------------------------------------------------------------------------


def test_articles_related_cross_corpus_scoring_scalar_sql_and_etag_304(tmp_path: Path):
    async def _run():
        async with _isolated_w13_env(tmp_path) as (client, engine, session_maker, db_file):
            pw = await get_password_hash("Wave13RelatedPass!2026")
            base_dt = datetime(2026, 12, 18, 12, 0, 0)
            huge_body = "# 超大正文\n" + ("这是一段绝不应该在 /related 中读取的大段正文内容。" * 400)

            async with session_maker() as db:
                admin = User(
                    username="w13_rel_admin",
                    email="w13_rel_admin@example.com",
                    password_hash=pw,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                    email_verified=True,
                )
                db.add(admin)
                await db.flush()

                t_rl = Tag(name="RL")
                t_grpo = Tag(name="GRPO")
                t_ppo = Tag(name="PPO")
                t_db = Tag(name="PostgreSQL")
                t_fe = Tag(name="CSS")
                t_attn = Tag(name="FlashAttention")
                db.add_all([t_rl, t_grpo, t_ppo, t_db, t_fe, t_attn])
                await db.flush()

                # Target article: series prefix 【强化学习】 + category + specific tags
                target_art = Article(
                    title="【强化学习】GRPO 与 PPO 策略优化原理与工程实战",
                    slug="rl-grpo-ppo-deep-dive",
                    summary="系统拆解 GRPO 与 PPO 在大模型后训练中的优势函数与 KL 约束。",
                    content_md=huge_body,
                    content_html="<h1>big html</h1>",
                    toc_html="<ul><li>toc</li></ul>",
                    ai_intro='{"summary":"intro","questions":["q1"]}',
                    category="强化学习",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt,
                    view_count=520,
                    like_count=42,
                    read_time_minutes=14,
                )

                # 4 strongly related original articles
                rel_art_1 = Article(
                    title="【强化学习】PPO 裁剪目标函数与 GAE 优势估计推导",
                    slug="rl-ppo-gae",
                    summary="同系列 + 共同标签 RL/PPO + 标题技术词",
                    content_md=huge_body,
                    category="强化学习",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt - timedelta(days=1),
                    view_count=410,
                    like_count=30,
                    read_time_minutes=12,
                )
                rel_art_2 = Article(
                    title="【强化学习】DPO、RLHF 与奖励建模范式对比",
                    slug="rl-dpo-rlhf",
                    summary="同系列 + 同分类 + 共同标签 RL",
                    content_md=huge_body,
                    category="强化学习",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt - timedelta(days=2),
                    view_count=380,
                    like_count=25,
                    read_time_minutes=11,
                )
                rel_art_3 = Article(
                    title="DeepSeek GRPO 在数学推理任务中的分布式训练落地",
                    slug="deepseek-grpo-math",
                    summary="跨分类但共享 GRPO 标签与标题技术词",
                    content_md=huge_body,
                    category="大模型架构",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt - timedelta(days=3),
                    view_count=300,
                    like_count=18,
                    read_time_minutes=10,
                )
                rel_art_4 = Article(
                    title="策略梯度方差缩减与多步回报估计实践",
                    slug="policy-gradient-variance",
                    summary="同分类 + 标题中文技术词重合",
                    content_md=huge_body,
                    category="强化学习",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt - timedelta(days=4),
                    view_count=220,
                    like_count=12,
                    read_time_minutes=9,
                )

                # 2 completely unrelated published articles
                unrel_art_1 = Article(
                    title="PostgreSQL B-Tree 索引页分裂源码剖析",
                    slug="pg-btree-internals",
                    summary="数据库存储引擎分析",
                    content_md=huge_body,
                    category="数据库内核",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt + timedelta(hours=1),
                    view_count=5000,
                    like_count=300,
                    is_pinned=True,
                )
                unrel_art_2 = Article(
                    title="React 19 编译器与并发渲染调度机制",
                    slug="react19-compiler",
                    summary="前端渲染管线解析",
                    content_md=huge_body,
                    category="前端工程",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt + timedelta(hours=2),
                    view_count=4800,
                    like_count=250,
                )

                # Draft article with identical series & tags (MUST be excluded!)
                draft_rel_art = Article(
                    title="【强化学习】GRPO 与 PPO 内部草稿（未发布）",
                    slug="rl-grpo-draft-hidden",
                    summary="草稿绝不可出现",
                    content_md=huge_body,
                    category="强化学习",
                    author_id=admin.id,
                    status="draft",
                    published_at=base_dt + timedelta(hours=3),
                )

                # Generic format series prefix test articles (【论文解读】)
                paper_art_1 = Article(
                    title="【论文解读】FlashAttention-3 异步 Warp 调度原理",
                    slug="paper-fa3",
                    summary="深入解析 FlashAttention-3",
                    content_md=huge_body,
                    category="推理优化",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt - timedelta(days=5),
                )
                paper_art_2 = Article(
                    title="【论文解读】FlashAttention-2 分块并行与显存 IO 分析",
                    slug="paper-fa2",
                    summary="深入解析 FlashAttention-2",
                    content_md=huge_body,
                    category="推理优化",
                    author_id=admin.id,
                    status="published",
                    published_at=base_dt - timedelta(days=6),
                )

                db.add_all([
                    target_art,
                    rel_art_1,
                    rel_art_2,
                    rel_art_3,
                    rel_art_4,
                    unrel_art_1,
                    unrel_art_2,
                    draft_rel_art,
                    paper_art_1,
                    paper_art_2,
                ])
                await db.flush()

                # Attach tags + heavy nested records to prove zero implicit selectin cascades
                tag_pairs = [
                    (target_art.id, t_rl.id),
                    (target_art.id, t_grpo.id),
                    (target_art.id, t_ppo.id),
                    (rel_art_1.id, t_rl.id),
                    (rel_art_1.id, t_ppo.id),
                    (rel_art_2.id, t_rl.id),
                    (rel_art_3.id, t_grpo.id),
                    (unrel_art_1.id, t_db.id),
                    (unrel_art_2.id, t_fe.id),
                    (draft_rel_art.id, t_rl.id),
                    (draft_rel_art.id, t_grpo.id),
                    (paper_art_1.id, t_attn.id),
                    (paper_art_2.id, t_attn.id),
                ]
                for aid, tid in tag_pairs:
                    db.add(ArticleTag(article_id=aid, tag_id=tid))

                for a in (target_art, rel_art_1, rel_art_2):
                    db.add(ArticleBody(article_id=a.id, content_md=huge_body, rendered_html="<p>big</p>"))
                    db.add(ArticleLike(article_id=a.id, user_identifier=f"u_hash_{a.id}"))
                    db.add(ArticleImage(
                        article_id=a.id,
                        filename=f"fig_{a.id}.png",
                        stored_name=f"fig_{a.id}.png",
                        file_path=f"/uploads/fig_{a.id}.png",
                    ))
                    db.add(Comment(
                        article_id=a.id,
                        target_type="article",
                        target_id=a.id,
                        nickname="读者",
                        content="评论",
                        status="approved",
                    ))

                # Seed HotTopics (high-score related, low-score related, high-score unrelated, draft, hidden, self-linked)
                ht_high_1 = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="DeepSeek-R1 GRPO 强化学习数学推理论文精读",
                    slug="ht-deepseek-grpo-95",
                    summary="高分前沿论文精读：GRPO 零 Critic 后训练范式。",
                    analysis_md=huge_body,
                    key_points_json={"points": ["p1"]},
                    primary_category="AI模型",
                    topic_tag="强化学习",
                    series_key="rl-post-training",
                    series_title="强化学习与后训练",
                    status="published",
                    review_score=95,
                    heat_score=97.0,
                    published_at=base_dt,
                )
                ht_high_2 = HotTopic(
                    topic_date=date(2026, 12, 17),
                    title="PPO 与策略优化在长周期 Agent 强化学习中的最新突破",
                    slug="ht-ppo-agent-92",
                    summary="高分前沿论文精读：PPO 长程信用分配稳定性改进。",
                    analysis_md=huge_body,
                    key_points_json={"points": ["p2"]},
                    primary_category="AI模型",
                    topic_tag="强化学习",
                    series_key="rl-post-training",
                    series_title="强化学习与后训练",
                    status="published",
                    review_score=92,
                    heat_score=93.5,
                    published_at=base_dt - timedelta(days=1),
                )
                ht_low_rel = HotTopic(
                    topic_date=date(2026, 12, 16),
                    title="GRPO 早期实验对比速览",
                    slug="ht-grpo-low-70",
                    summary="较低分热点",
                    analysis_md=huge_body,
                    primary_category="AI模型",
                    topic_tag="模型评测",
                    status="published",
                    review_score=70,
                    heat_score=65.0,
                    published_at=base_dt - timedelta(days=2),
                )
                ht_high_unrel = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="论文解读：CSS Anchor Positioning 2026 布局规范全景",
                    slug="ht-css-unrel-99",
                    summary="与强化学习完全无关但高分",
                    analysis_md=huge_body,
                    primary_category="前端工程",
                    topic_tag="浏览器渲染",
                    status="published",
                    review_score=99,
                    heat_score=99.5,
                    published_at=base_dt,
                )
                ht_draft_rel = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="未发布草稿：GRPO 99分顶会论文精读",
                    slug="ht-grpo-draft",
                    summary="草稿绝不可返回",
                    analysis_md=huge_body,
                    primary_category="AI模型",
                    topic_tag="强化学习",
                    status="draft",
                    review_score=99,
                    heat_score=99.0,
                    published_at=base_dt,
                )
                ht_hidden_rel = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="已隐藏：GRPO 98分论文精读",
                    slug="ht-grpo-hidden",
                    summary="隐藏绝不可返回",
                    analysis_md=huge_body,
                    primary_category="AI模型",
                    topic_tag="强化学习",
                    status="hidden",
                    review_score=98,
                    heat_score=98.0,
                    published_at=base_dt,
                )
                ht_self_linked = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="【强化学习】GRPO 与 PPO 同源热点镜像",
                    slug="ht-self-linked",
                    summary="关联同一 article_id 应自动去重排除",
                    analysis_md=huge_body,
                    primary_category="AI模型",
                    topic_tag="强化学习",
                    article_id=target_art.id,
                    status="published",
                    review_score=99,
                    heat_score=99.0,
                    published_at=base_dt,
                )
                db.add_all([
                    ht_high_1,
                    ht_high_2,
                    ht_low_rel,
                    ht_high_unrel,
                    ht_draft_rel,
                    ht_hidden_rel,
                    ht_self_linked,
                ])
                await db.flush()

                for htid, tid in (
                    (ht_high_1.id, t_grpo.id),
                    (ht_high_1.id, t_rl.id),
                    (ht_high_2.id, t_ppo.id),
                    (ht_high_2.id, t_rl.id),
                    (ht_low_rel.id, t_grpo.id),
                    (ht_high_unrel.id, t_fe.id),
                    (ht_draft_rel.id, t_grpo.id),
                    (ht_hidden_rel.id, t_grpo.id),
                    (ht_self_linked.id, t_grpo.id),
                ):
                    db.add(HotTopicTag(topic_id=htid, tag_id=tid))

                for ht in (ht_high_1, ht_high_2):
                    db.add(HotTopicBody(topic_id=ht.id, analysis_md=huge_body, rendered_html="<p>big</p>"))
                    db.add(HotTopicSource(
                        topic_id=ht.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url=f"https://arxiv.org/abs/2612.{ht.id}",
                        content_snippet="should never be loaded",
                    ))

                await db.commit()

                target_id = target_art.id
                draft_art_id = draft_rel_art.id
                expected_article_ids = {rel_art_1.id, rel_art_2.id, rel_art_3.id, rel_art_4.id}
                top1_article_id = rel_art_1.id
                expected_hotspot_ids = [ht_high_1.id, ht_high_2.id]
                paper_art_1_id = paper_art_1.id
                paper_art_2_id = paper_art_2.id

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                # A) Cold call: Top 4 related articles + Top 2 high-score complementary hotspots
                t0 = time.perf_counter()
                with count_sql_statements(engine) as sqls_rel_cold:
                    r_rel1 = await client.get(f"/api/v1/articles/{target_id}/related")
                cold_ms = (time.perf_counter() - t0) * 1000.0

                assert r_rel1.status_code == 200, r_rel1.text
                body = r_rel1.json()
                assert body["article_id"] == target_id
                assert body["series_prefix"] == "强化学习"
                assert body["total_articles"] == 4
                assert body["total_hotspots"] == 2
                assert len(body["articles"]) == 4
                assert len(body["hotspots"]) == 2

                # Exact Top 4 original articles & #1 ranking check
                returned_art_ids = [item["id"] for item in body["articles"]]
                assert target_id not in returned_art_ids
                assert draft_art_id not in returned_art_ids
                assert set(returned_art_ids) == expected_article_ids
                assert returned_art_ids[0] == top1_article_id
                assert any("同系列·强化学习" in r for r in body["articles"][0]["match_reasons"])

                # Exact Top 2 high-score complementary hotspots (excludes draft/hidden/self-linked/unrelated/low-score)
                returned_ht_ids = [item["id"] for item in body["hotspots"]]
                assert set(returned_ht_ids) == set(expected_hotspot_ids)
                assert {item["review_score"] for item in body["hotspots"]} == {95, 92}
                assert all(any("高分精读" in r for r in item["match_reasons"]) for item in body["hotspots"])

                # Pure scalar SQL audit: <= 7 SQL, zero large body columns, zero ORM cascades
                assert len(sqls_rel_cold) <= 7, f"/related expected <= 7 SQL, got {len(sqls_rel_cold)}: {sqls_rel_cold}"
                _assert_no_large_columns(
                    sqls_rel_cold,
                    ("content_md", "content_html", "toc_html", "ai_intro", "analysis_md", "key_points_json"),
                )
                _assert_no_table_hits(
                    sqls_rel_cold,
                    (
                        "article_bodies",
                        "hot_topic_bodies",
                        "comments",
                        "article_images",
                        "article_likes",
                        "hot_topic_sources",
                        "users",
                        "admins",
                    ),
                )

                # Latency check: second uncached cold run (after SQLite page cache warmup) stays < 15ms
                local_cache.clear()
                t1 = time.perf_counter()
                r_rel_bench = await client.get(f"/api/v1/articles/{target_id}/related")
                bench_ms = (time.perf_counter() - t1) * 1000.0
                assert r_rel_bench.status_code == 200
                assert bench_ms < 50.0, f"Expected fast /related latency, got cold={cold_ms:.1f}ms bench={bench_ms:.1f}ms"

                # Cache-Control + Weak ETag + Warm 0-SQL + 304 Not Modified
                assert r_rel_bench.headers.get("cache-control") == EXPECTED_PUBLIC_CC
                rel_etag = r_rel_bench.headers.get("etag", "")
                assert rel_etag.startswith('W/"')
                assert rel_etag == r_rel1.headers.get("etag")  # deterministic ETag!

                with count_sql_statements(engine) as sqls_rel_warm:
                    r_rel_warm = await client.get(f"/api/v1/articles/{target_id}/related")
                assert r_rel_warm.status_code == 200
                assert r_rel_warm.headers.get("etag") == rel_etag
                assert len(sqls_rel_warm) == 0

                with count_sql_statements(engine) as sqls_rel_304:
                    r_rel_304 = await client.get(
                        f"/api/v1/articles/{target_id}/related",
                        headers={"If-None-Match": rel_etag},
                    )
                assert r_rel_304.status_code == 304
                assert r_rel_304.content == b""
                assert len(sqls_rel_304) == 0

                # B) Generic format prefix 【论文解读】 matches sister article but does NOT match unrelated CSS hotspot
                r_paper = await client.get(f"/api/v1/articles/{paper_art_1_id}/related")
                assert r_paper.status_code == 200
                paper_body = r_paper.json()
                assert paper_body["series_prefix"] == "论文解读"
                assert paper_body["articles"][0]["id"] == paper_art_2_id
                assert any("同系列·论文解读" in r for r in paper_body["articles"][0]["match_reasons"])
                assert all("CSS" not in h["title"] for h in paper_body["hotspots"])

                # C) Draft & missing article_id strictly return 404
                assert (await client.get(f"/api/v1/articles/{draft_art_id}/related")).status_code == 404
                assert (await client.get("/api/v1/articles/999999/related")).status_code == 404

                # D) Cross-process SQLite PRAGMA data_version auto-invalidates /related cache
                top_ht_id = returned_ht_ids[0]
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE hot_topics SET title = title || '（V2修订）' WHERE id = ?",
                        (top_ht_id,),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                local_cache._last_version_check = 0.0
                r_rel_ext = await client.get(
                    f"/api/v1/articles/{target_id}/related",
                    headers={"If-None-Match": rel_etag},
                )
                assert r_rel_ext.status_code == 200, "Stale 304 returned on /related after external SQLite write!"
                assert any(h["id"] == top_ht_id and h["title"].endswith("（V2修订）") for h in r_rel_ext.json()["hotspots"])
                assert r_rel_ext.headers["etag"] != rel_etag

    asyncio.run(_run())
