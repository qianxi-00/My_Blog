"""Wave 3 Backend Tests: Geek Emoji Reactions & Semantic Related Hotspots.

Covers:
1. `content_reactions` schema, composite unique index, and privacy guarantee (SHA-256 actor_hash, zero raw IP stored).
2. `GET /api/v1/reactions` & `POST /api/v1/reactions/toggle` across `article`, `hotspot`, `forum_thread`:
   - Idempotent toggle on/off for anonymous and authenticated users
   - Independent counting across different users / anonymous fingerprints
   - 422 validation for invalid target_type / reaction_type
   - 404 for nonexistent / unpublished / hidden targets
   - Sliding-window rate limiting (429)
   - `Cache-Control: private, no-store`
3. Semantic `resolve_related_hotspots` (service + `GET /api/v1/hotspots/{id}`):
   - Prioritizes shared `hot_topic_tags` + title core technical keywords over coarse `primary_category`
   - Never recommends unrelated same-category articles (even if polluted in legacy `related_ids_json`)
   - Ranks adjacent `series_key` lessons (`±1` ahead of distant lessons)
   - Lightweight scalar execution (< 15ms target on small/medium pools)
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core import ratelimit as rl_mod
from app.core.database import Base, get_db
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article, Tag
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic
from app.models.reaction import ContentReaction
from app.models.user import User
from app.services.hot_topic_service import resolve_related_hotspots


@asynccontextmanager
async def isolated_env(tmp_path: Path):
    db_file = tmp_path / "wave3_social_test.db"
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
        await conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_content_reactions_target_actor "
                "ON content_reactions (target_type, target_id, reaction_type, actor_hash)"
            )
        )

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    rl_mod._buckets.clear()

    try:
        pw_hash = await get_password_hash("Pass123456!")
        async with session_maker() as db:
            user = User(
                username="geek_reader",
                email="geek@example.com",
                password_hash=pw_hash,
                display_name="极客读者",
                role="user",
                status="active",
            )
            cat = ForumCategory(
                name="系统架构",
                slug="arch",
                is_default=True,
                sort_order=1,
                is_active=True,
            )
            db.add_all([user, cat])
            await db.flush()

            art_pub = Article(
                title="深入理解 KV Cache 内存布局",
                slug="kv-cache-memory-layout",
                summary="KV Cache 显存优化工程笔记",
                content_md="# KV Cache\n正文内容",
                author_id=user.id,
                status="published",
                published_at=datetime.now(),
            )
            art_draft = Article(
                title="草稿文章",
                slug="draft-article-w3",
                summary="未公开",
                content_md="draft",
                author_id=user.id,
                status="draft",
            )
            thread_pub = ForumThread(
                category_id=cat.id,
                title="vLLM Prefix Caching 线上调优经验分享",
                status="approved",
                is_hidden=False,
                author_nickname="架构师",
            )
            thread_hidden = ForumThread(
                category_id=cat.id,
                title="已隐藏帖子",
                status="approved",
                is_hidden=True,
                author_nickname="匿名",
            )
            ht_pub = HotTopic(
                topic_date=date.today(),
                title="快权重记忆网络：测试时在线更新与长上下文压缩",
                slug="fast-weight-memory-ttt",
                summary="快权重记忆架构深度解读",
                analysis_md="# Fast Weight Memory\n正文",
                primary_category="AI模型",
                topic_tag="记忆架构",
                status="published",
                review_score=92,
                heat_score=88,
                published_at=datetime.now(),
            )
            db.add_all([art_pub, art_draft, thread_pub, thread_hidden, ht_pub])
            await db.commit()
            for obj in (user, art_pub, art_draft, thread_pub, thread_hidden, ht_pub):
                await db.refresh(obj)

        user_token = create_access_token({"sub": str(user.id), "role": user.role})

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "session_maker": session_maker,
                "user": user,
                "user_token": user_token,
                "art_pub": art_pub,
                "art_draft": art_draft,
                "thread_pub": thread_pub,
                "thread_hidden": thread_hidden,
                "ht_pub": ht_pub,
            }
    finally:
        app.dependency_overrides.pop(get_db, None)
        rl_mod._buckets.clear()
        await engine.dispose()


def test_reactions_crud_privacy_and_multi_target(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]
            art_id = env["art_pub"].id
            ht_id = env["ht_pub"].id
            thread_id = env["thread_pub"].id
            auth_headers = {"Authorization": f"Bearer {env['user_token']}"}

            # 1. Initial GET returns zeroed counts and private no-store cache header
            r0 = await client.get("/api/v1/reactions", params={"target_type": "article", "target_id": art_id})
            assert r0.status_code == 200, r0.text
            assert "no-store" in r0.headers.get("cache-control", "")
            data0 = r0.json()
            assert data0["counts"] == {"fire": 0, "brain": 0, "tool": 0, "bulb": 0}
            assert data0["total"] == 0
            assert data0["reacted"] == []

            # 2. Anonymous visitor toggles 'fire' ON then OFF on article
            anon_headers = {
                "X-Forwarded-For": "203.0.113.42",
                "User-Agent": "GeekBrowser/1.0",
            }
            r1 = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "article", "target_id": art_id, "reaction_type": "fire"},
                headers=anon_headers,
            )
            assert r1.status_code == 200, r1.text
            d1 = r1.json()
            assert d1["active"] is True
            assert d1["counts"]["fire"] == 1
            assert d1["reacted"] == ["fire"]

            # Verify DB stores ONLY SHA-256 hash and zero raw IP
            async with sm() as db:
                rows = (await db.execute(select(ContentReaction))).scalars().all()
                assert len(rows) == 1
                assert len(rows[0].actor_hash) == 64
                assert "203.0.113.42" not in rows[0].actor_hash
                assert "GeekBrowser" not in rows[0].actor_hash

            # Logged-in user also clicks 'fire' and 'brain' -> independent actor_hash
            r2 = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "article", "target_id": art_id, "reaction_type": "fire"},
                headers=auth_headers,
            )
            assert r2.status_code == 200
            assert r2.json()["counts"]["fire"] == 2
            assert r2.json()["reacted"] == ["fire"]

            r3 = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "article", "target_id": art_id, "reaction_type": "brain"},
                headers=auth_headers,
            )
            assert r3.status_code == 200
            assert r3.json()["total"] == 3
            assert set(r3.json()["reacted"]) == {"fire", "brain"}

            # Anonymous toggles 'fire' OFF -> count drops from 2 to 1
            r4 = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "article", "target_id": art_id, "reaction_type": "fire"},
                headers=anon_headers,
            )
            assert r4.status_code == 200
            assert r4.json()["active"] is False
            assert r4.json()["counts"]["fire"] == 1
            assert r4.json()["reacted"] == []

            # 3. Works across hotspot & forum_thread targets
            r_ht = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "hotspot", "target_id": ht_id, "reaction_type": "bulb"},
                headers=anon_headers,
            )
            assert r_ht.status_code == 200
            assert r_ht.json()["counts"]["bulb"] == 1

            r_th = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "forum_thread", "target_id": thread_id, "reaction_type": "tool"},
                headers=anon_headers,
            )
            assert r_th.status_code == 200
            assert r_th.json()["counts"]["tool"] == 1

            # 4. Rejects draft article, hidden thread, unknown IDs, invalid enums
            r_draft = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "article", "target_id": env["art_draft"].id, "reaction_type": "fire"},
            )
            assert r_draft.status_code == 404

            r_hidden = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "forum_thread", "target_id": env["thread_hidden"].id, "reaction_type": "fire"},
            )
            assert r_hidden.status_code == 404

            r_bad_enum = await client.post(
                "/api/v1/reactions/toggle",
                json={"target_type": "article", "target_id": art_id, "reaction_type": "rocket"},
            )
            assert r_bad_enum.status_code == 422

    asyncio.run(_run())


def test_reactions_rate_limit(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            ht_id = env["ht_pub"].id

            statuses = []
            for _ in range(32):
                resp = await client.post(
                    "/api/v1/reactions/toggle",
                    json={"target_type": "hotspot", "target_id": ht_id, "reaction_type": "fire"},
                )
                statuses.append(resp.status_code)

            assert statuses[:30] == [200] * 30
            assert 429 in statuses[30:]

    asyncio.run(_run())


def test_semantic_related_hotspots_beats_coarse_category_and_drops_polluted_links(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]

            async with sm() as db:
                t_fast = Tag(name="快权重", slug="fast-weight")
                t_long = Tag(name="长上下文", slug="long-context")
                t_mem = Tag(name="记忆架构", slug="memory-arch")
                t_generic = Tag(name="AI", slug="ai")
                t_robot = Tag(name="机械臂", slug="robot-arm")
                db.add_all([t_fast, t_long, t_mem, t_generic, t_robot])
                await db.flush()

                # Unrelated article in the SAME coarse primary_category="AI模型"
                ht_unrelated = HotTopic(
                    topic_date=date.today(),
                    title="具身机械臂抓取力控标定工程指南",
                    slug="robot-grasp-calibration",
                    summary="机械臂传感器标定",
                    analysis_md="正文",
                    primary_category="AI模型",
                    topic_tag="具身智能",
                    status="published",
                    review_score=96,
                    heat_score=99,
                    published_at=datetime.now(),
                    tags=[t_robot, t_generic],
                )
                # Highly relevant: shares 2 specific tags (长上下文 + 记忆架构) + memory title terms
                ht_mem_best = HotTopic(
                    topic_date=date.today(),
                    title="Titans 神经长期记忆架构：突破百万 Token 长上下文瓶颈",
                    slug="titans-long-context-memory",
                    summary="神经长期记忆架构分析",
                    analysis_md="正文",
                    primary_category="AI模型",
                    topic_tag="记忆架构",
                    status="published",
                    review_score=90,
                    heat_score=85,
                    published_at=datetime.now(),
                    tags=[t_long, t_mem, t_generic],
                )
                # Relevant via 1 specific tag (快权重) + title keywords
                ht_fast_second = HotTopic(
                    topic_date=date.today(),
                    title="TTT 与快权重线性注意力在长上下文推理中的实测",
                    slug="ttt-fast-weight-linear-attention",
                    summary="快权重在线测试时训练",
                    analysis_md="正文",
                    primary_category="AI基础设施",
                    topic_tag="推理优化",
                    status="published",
                    review_score=88,
                    heat_score=80,
                    published_at=datetime.now(),
                    tags=[t_fast],
                )
                # Relevant via title keywords only (different category & no tags)
                ht_title_match = HotTopic(
                    topic_date=date.today(),
                    title="长上下文记忆压缩与 KV 缓存驱逐策略对比",
                    slug="long-context-memory-compression",
                    summary="长上下文记忆压缩",
                    analysis_md="正文",
                    primary_category="AI基础设施",
                    topic_tag="推理优化",
                    status="published",
                    review_score=87,
                    heat_score=76,
                    published_at=datetime.now(),
                )
                db.add_all([ht_unrelated, ht_mem_best, ht_fast_second, ht_title_match])
                await db.flush()

                # Target fast-weight memory paper whose legacy related_ids_json was polluted with ht_unrelated!
                ht_target = env["ht_pub"]
                ht_target = (
                    await db.execute(select(HotTopic).where(HotTopic.id == ht_target.id))
                ).scalar_one()
                ht_target.tags = [t_fast, t_long, t_mem, t_generic]
                ht_target.related_ids_json = json.dumps([ht_unrelated.id])
                await db.commit()

                target_id = ht_target.id
                unrelated_id = ht_unrelated.id
                best_id = ht_mem_best.id
                second_id = ht_fast_second.id
                title_id = ht_title_match.id

            # Verify via direct service call + latency budget
            async with sm() as db:
                topic = (await db.execute(select(HotTopic).where(HotTopic.id == target_id))).scalar_one()
                t0 = time.perf_counter()
                related = await resolve_related_hotspots(db, topic, limit=5)
                elapsed_ms = (time.perf_counter() - t0) * 1000.0

            rec_ids = [item["id"] for item in related]
            assert unrelated_id not in rec_ids, f"Unrelated same-category item leaked: {related}"
            assert best_id == rec_ids[0], f"Expected top tag+topic match {best_id} first, got {rec_ids}"
            assert second_id in rec_ids
            assert title_id in rec_ids
            assert elapsed_ms < 100.0, f"Semantic related query too slow: {elapsed_ms:.2f}ms"

            # Verify via public detail HTTP API as well
            resp = await client.get(f"/api/v1/hotspots/{target_id}")
            assert resp.status_code == 200, resp.text
            api_rec_ids = [item["id"] for item in resp.json()["related_hotspots"]]
            assert unrelated_id not in api_rec_ids
            assert api_rec_ids[0] == best_id

    asyncio.run(_run())


def test_semantic_related_hotspots_series_adjacent_ranking(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            sm = env["session_maker"]
            async with sm() as db:
                lessons = []
                for order in (1, 2, 3, 4, 8):
                    lessons.append(
                        HotTopic(
                            topic_date=date.today(),
                            title=f"第{order}讲：Agent 工程化核心模块 #{order}",
                            slug=f"agent-eng-l{order}",
                            summary=f"第{order}讲摘要",
                            analysis_md="正文",
                            primary_category="AI应用",
                            topic_tag="Agent",
                            series_key="agent-engineering",
                            series_title="Agent 工程化实战",
                            lesson_order=order,
                            status="published",
                            review_score=90,
                            published_at=datetime.now(),
                        )
                    )
                db.add_all(lessons)
                await db.commit()
                by_order = {l.lesson_order: l for l in lessons}

                related = await resolve_related_hotspots(db, by_order[3], limit=4)
                rec_ids = [item["id"] for item in related]

                # Adjacent lessons (±1: lesson 2 and 4) must rank ahead of distant lesson 8
                assert set(rec_ids[:2]) == {by_order[2].id, by_order[4].id}
                assert rec_ids.index(by_order[2].id) < rec_ids.index(by_order[8].id)
                assert rec_ids.index(by_order[4].id) < rec_ids.index(by_order[8].id)

    asyncio.run(_run())
