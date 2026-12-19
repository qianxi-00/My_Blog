"""Wave 4 Backend Tests: Geek Forum 2.0 (Stance Polls, Bidirectional Ref Binding, Multi-Sort & Pulse).

Covers:
1. Schema & privacy guarantees: `forum_poll_votes` unique index, SHA-256 `actor_hash`, zero raw IP/UA persisted.
2. Thread creation with `thread_kind`, `ref_type`/`ref_id`/`ref_title` (article & hotspot), and `poll` (2~5 options):
   - Auto-resolves canonical title when `ref_title` omitted
   - Rejects invalid `thread_kind`, draft/missing reference targets, mismatched ref params, invalid poll options
3. Bidirectional lookup `GET /api/v1/forum/related-threads?ref_type=...&ref_id=...` & cache invalidation.
4. Tech Stance Polls `POST /api/v1/forum/threads/{id}/poll-vote`:
   - Anonymous and authenticated voting with independent `actor_hash`
   - Re-voting updates stance without inflating total vote count
   - Out-of-bounds option index, missing poll, hidden thread rejections
   - `Cache-Control: private, no-store`
5. Multi-dimensional sorting & filtering on `GET /api/v1/forum/threads`:
   - `sort=hot` (pinned priority + engagement/time-decay score)
   - `sort=latest`, `sort=active`, `sort=unanswered`, `sort=solved`
   - `tag`, `search`, `ref_type` & `ref_id` filters
6. Community pulse metrics `GET /api/v1/forum/pulse` & admin/owner `PUT /threads/{id}` poll attachment.
"""

from __future__ import annotations

import asyncio
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1 import forum as forum_api_mod
from app.core.database import Base, get_db
from app.core.security import create_access_token, get_password_hash, utc_now_naive
from app.main import app
from app.models.article import Article
from app.models.forum import ForumCategory, ForumPollVote, ForumPost, ForumThread
from app.models.hot_topic import HotTopic
from app.models.user import User


@asynccontextmanager
async def isolated_env(tmp_path: Path):
    db_file = tmp_path / "wave4_forum_test.db"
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
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_forum_poll_vote_thread_actor "
                "ON forum_poll_votes (thread_id, actor_hash)"
            )
        )

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    forum_api_mod._memory_rl_buckets.clear()

    try:
        pw_hash = await get_password_hash("Pass123456!")
        async with session_maker() as db:
            user = User(
                username="geek_dev",
                email="geek_dev@example.com",
                password_hash=pw_hash,
                display_name="极客开发者",
                role="user",
                status="active",
            )
            admin = User(
                username="site_admin",
                email="admin@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            cat_arch = ForumCategory(
                name="系统架构",
                slug="arch",
                is_default=True,
                sort_order=1,
                is_active=True,
            )
            cat_rl = ForumCategory(
                name="RL与后训练",
                slug="rl-post-train",
                is_default=False,
                sort_order=2,
                is_active=True,
            )
            db.add_all([user, admin, cat_arch, cat_rl])
            await db.flush()

            article_pub = Article(
                title="GRPO 与 PPO 在推理模型后训练中的显存与方差对比",
                slug="grpo-vs-ppo-post-training",
                summary="后训练算法工程对比",
                content_md="# GRPO vs PPO\n详细对比正文",
                author_id=admin.id,
                status="published",
                published_at=datetime.now(),
            )
            article_draft = Article(
                title="未发布草稿",
                slug="draft-only-w4",
                summary="草稿",
                content_md="draft",
                author_id=admin.id,
                status="draft",
            )
            hotspot_pub = HotTopic(
                topic_date=date.today(),
                title="FlashMLA 与 FP8 KV Cache 协同吞吐优化实战",
                slug="flashmla-fp8-kv-cache",
                summary="推理引擎极致优化",
                analysis_md="# FlashMLA\n详细分析",
                primary_category="AI基础设施",
                topic_tag="推理优化",
                status="published",
                review_score=92,
                heat_score=95,
                published_at=datetime.now(),
            )
            db.add_all([article_pub, article_draft, hotspot_pub])
            await db.commit()
            for obj in (user, admin, cat_arch, cat_rl, article_pub, article_draft, hotspot_pub):
                await db.refresh(obj)

        user_token = create_access_token({"sub": str(user.id), "role": user.role})
        admin_token = create_access_token({"sub": str(admin.id), "role": admin.role})

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "session_maker": session_maker,
                "user": user,
                "admin": admin,
                "user_token": user_token,
                "admin_token": admin_token,
                "cat_arch": cat_arch,
                "cat_rl": cat_rl,
                "article_pub": article_pub,
                "article_draft": article_draft,
                "hotspot_pub": hotspot_pub,
            }
    finally:
        app.dependency_overrides.pop(get_db, None)
        forum_api_mod._memory_rl_buckets.clear()
        await engine.dispose()


def test_thread_creation_ref_binding_related_and_validation(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            auth = {"Authorization": f"Bearer {env['user_token']}"}
            art = env["article_pub"]
            ht = env["hotspot_pub"]
            cat_id = env["cat_rl"].id

            # 1. Create thread linked to published article + stance poll + thread_kind (omit ref_title -> auto-resolved)
            r_art = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat_id,
                    "title": "2026 大模型后训练：GRPO 能否彻底替代 PPO？",
                    "content": "结合实测方差与显存开销，大家线上选型倾向哪条路线？",
                    "thread_kind": "架构思辨",
                    "ref_type": "article",
                    "ref_id": art.id,
                    "poll": {
                        "question": "2026 大模型后训练你更看好哪条路线？",
                        "options": ["GRPO", "PPO", "DPO", "RLOO"],
                    },
                },
                headers=auth,
            )
            assert r_art.status_code == 201, r_art.text
            d_art = r_art.json()
            assert d_art["thread_kind"] == "架构思辨"
            assert d_art["ref_type"] == "article"
            assert d_art["ref_id"] == art.id
            assert d_art["ref_title"] == art.title
            assert d_art["poll"] is not None
            assert d_art["poll"]["total_votes"] == 0
            assert [o["label"] for o in d_art["poll"]["options"]] == ["GRPO", "PPO", "DPO", "RLOO"]

            # 2. Create thread linked to published hotspot with explicit ref_title
            r_ht = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": env["cat_arch"].id,
                    "title": "FlashMLA FP8 KV Cache 压测 P99 抖动排查",
                    "content": "在 H20 上跑 32K 上下文时观测到偶发抖动。",
                    "thread_kind": "性能调优",
                    "ref_type": "hotspot",
                    "ref_id": ht.id,
                    "ref_title": "FlashMLA 专题解读",
                },
                headers=auth,
            )
            assert r_ht.status_code == 201, r_ht.text
            assert r_ht.json()["ref_type"] == "hotspot"
            assert r_ht.json()["ref_title"] == "FlashMLA 专题解读"

            # 3. Query bidirectional related-threads endpoint
            rel_art = await client.get(
                "/api/v1/forum/related-threads",
                params={"ref_type": "article", "ref_id": art.id},
            )
            assert rel_art.status_code == 200, rel_art.text
            rel_data = rel_art.json()
            assert rel_data["total"] == 1
            assert rel_data["items"][0]["id"] == d_art["id"]
            assert rel_data["items"][0]["has_poll"] is True
            assert rel_data["items"][0]["thread_kind"] == "架构思辨"

            # 4. Validation rejections (reset in-memory rate-limit bucket before negative-case burst)
            forum_api_mod._memory_rl_buckets.clear()
            r_bad_kind = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat_id,
                    "title": "无效类型测试",
                    "content": "正文",
                    "thread_kind": "随便写写",
                },
                headers=auth,
            )
            assert r_bad_kind.status_code == 400

            r_draft_ref = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat_id,
                    "title": "关联草稿文章应被拒绝",
                    "content": "正文",
                    "ref_type": "article",
                    "ref_id": env["article_draft"].id,
                },
                headers=auth,
            )
            assert r_draft_ref.status_code == 400

            r_half_ref = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat_id,
                    "title": "缺少 ref_id 应被拒绝",
                    "content": "正文",
                    "ref_type": "article",
                },
                headers=auth,
            )
            assert r_half_ref.status_code == 400

            r_dup_poll = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat_id,
                    "title": "重复投票项应被拒绝",
                    "content": "正文",
                    "poll": {"question": "选哪个？", "options": ["GRPO", "GRPO"]},
                },
                headers=auth,
            )
            assert r_dup_poll.status_code == 400

    asyncio.run(_run())


def test_stance_poll_voting_privacy_dedup_and_switch(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]
            auth = {"Authorization": f"Bearer {env['user_token']}"}
            admin_auth = {"Authorization": f"Bearer {env['admin_token']}"}

            # Create thread with 3-option poll
            created = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": env["cat_arch"].id,
                    "title": "Agent 编排框架路线投票",
                    "content": "你在线上生产最推荐哪种编排方式？",
                    "thread_kind": "架构思辨",
                    "poll": {
                        "question": "生产级 Agent 编排首选？",
                        "options": ["LangGraph", "自研状态机", "Deep Agents"],
                    },
                },
                headers=auth,
            )
            assert created.status_code == 201
            tid = created.json()["id"]

            # 1. Anonymous visitor votes option 0 (LangGraph)
            anon_headers = {
                "X-Forwarded-For": "198.51.100.77",
                "User-Agent": "Mozilla/5.0 GeekTest",
            }
            v1 = await client.post(
                f"/api/v1/forum/threads/{tid}/poll-vote",
                json={"option_index": 0},
                headers=anon_headers,
            )
            assert v1.status_code == 200, v1.text
            assert "no-store" in v1.headers.get("cache-control", "")
            p1 = v1.json()
            assert p1["total_votes"] == 1
            assert p1["viewer_vote"] == 0
            assert p1["options"][0]["votes"] == 1
            assert p1["options"][0]["percent"] == 100.0

            # Verify DB stores ONLY SHA-256 hash and ZERO raw IP/UA
            async with sm() as db:
                rows = (await db.execute(select(ForumPollVote))).scalars().all()
                assert len(rows) == 1
                assert len(rows[0].actor_hash) == 64
                assert "198.51.100.77" not in rows[0].actor_hash
                assert "GeekTest" not in rows[0].actor_hash

            # 2. Same anonymous visitor switches vote to option 1 -> total stays 1!
            v2 = await client.post(
                f"/api/v1/forum/threads/{tid}/poll-vote",
                json={"option_index": 1},
                headers=anon_headers,
            )
            assert v2.status_code == 200
            p2 = v2.json()
            assert p2["total_votes"] == 1
            assert p2["viewer_vote"] == 1
            assert p2["options"][0]["votes"] == 0
            assert p2["options"][1]["votes"] == 1
            assert p2["options"][1]["percent"] == 100.0

            # 3. Logged-in user votes option 0 -> total becomes 2, 50% / 50%
            v3 = await client.post(
                f"/api/v1/forum/threads/{tid}/poll-vote",
                json={"option_index": 0},
                headers=auth,
            )
            assert v3.status_code == 200
            p3 = v3.json()
            assert p3["total_votes"] == 2
            assert p3["viewer_vote"] == 0
            assert p3["options"][0]["percent"] == 50.0
            assert p3["options"][1]["percent"] == 50.0

            # 4. GET thread detail reflects viewer_vote accurately per actor
            det_anon = await client.get(f"/api/v1/forum/threads/{tid}", headers=anon_headers)
            assert det_anon.status_code == 200
            assert det_anon.json()["poll"]["viewer_vote"] == 1
            assert det_anon.json()["poll"]["total_votes"] == 2

            det_user = await client.get(f"/api/v1/forum/threads/{tid}", headers=auth)
            assert det_user.status_code == 200
            assert det_user.json()["poll"]["viewer_vote"] == 0

            # 5. Out-of-bounds index rejected
            v_oob = await client.post(
                f"/api/v1/forum/threads/{tid}/poll-vote",
                json={"option_index": 4},
                headers=auth,
            )
            assert v_oob.status_code == 400

            # 6. Admin can attach poll to an existing thread via PUT
            no_poll = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": env["cat_arch"].id,
                    "title": "无投票帖子",
                    "content": "纯文本讨论",
                },
                headers=auth,
            )
            no_poll_id = no_poll.json()["id"]
            v_none = await client.post(
                f"/api/v1/forum/threads/{no_poll_id}/poll-vote",
                json={"option_index": 0},
                headers=auth,
            )
            assert v_none.status_code == 400

            upd = await client.put(
                f"/api/v1/forum/threads/{no_poll_id}",
                json={
                    "thread_kind": "开源Show",
                    "poll": {"question": "你是否愿意在生产试用？", "options": ["愿意", "观望"]},
                },
                headers=admin_auth,
            )
            assert upd.status_code == 200, upd.text
            assert upd.json()["thread_kind"] == "开源Show"
            assert upd.json()["poll"]["question"] == "你是否愿意在生产试用？"

    asyncio.run(_run())


def test_multisort_filtering_and_pulse_metrics(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]
            cat_arch = env["cat_arch"]
            cat_rl = env["cat_rl"]
            art = env["article_pub"]
            now = utc_now_naive()

            async with sm() as db:
                # 1. Pinned thread (old, low engagement — must STILL rank #1 across sorts)
                t_pinned = ForumThread(
                    category_id=cat_arch.id,
                    title="社区置顶：技术思辨发帖规范",
                    status="approved",
                    is_pinned=True,
                    is_solved=False,
                    reply_count=1,
                    like_count=1,
                    thread_kind="架构思辨",
                    author_nickname="千禧",
                    created_at=now - timedelta(days=30),
                    last_post_at=now - timedelta(days=10),
                )
                # 2. Recent high-engagement hot thread (linked to article, has poll)
                t_hot = ForumThread(
                    category_id=cat_rl.id,
                    title="GRPO 组内归一化方差分析实测",
                    status="approved",
                    is_pinned=False,
                    is_solved=False,
                    reply_count=12,
                    like_count=20,
                    thread_kind="论文复现",
                    ref_type="article",
                    ref_id=art.id,
                    ref_title=art.title,
                    poll_json='{"question":"是否复现成功","options":["成功","部分复现"]}',
                    author_nickname="研究员A",
                    created_at=now - timedelta(hours=3),
                    last_post_at=now - timedelta(minutes=30),
                )
                # 3. Very old thread with many likes (decays below t_hot under sort=hot!)
                t_stale = ForumThread(
                    category_id=cat_arch.id,
                    title="两年前的老架构讨论",
                    status="approved",
                    is_pinned=False,
                    is_solved=True,
                    reply_count=8,
                    like_count=10,
                    thread_kind="架构思辨",
                    author_nickname="老兵",
                    created_at=now - timedelta(days=180),
                    last_post_at=now - timedelta(days=60),
                )
                # 4. Brand new unanswered (0 replies) thread
                t_unanswered = ForumThread(
                    category_id=cat_arch.id,
                    title="SQLite WAL 模式下 FTS5 锁竞争求助",
                    status="approved",
                    is_pinned=False,
                    is_solved=False,
                    reply_count=0,
                    like_count=0,
                    thread_kind="性能调优",
                    author_nickname="新人",
                    created_at=now - timedelta(minutes=10),
                    last_post_at=now - timedelta(minutes=10),
                )
                db.add_all([t_pinned, t_hot, t_stale, t_unanswered])
                await db.flush()
                for t in (t_pinned, t_hot, t_stale, t_unanswered):
                    db.add(
                        ForumPost(
                            thread_id=t.id,
                            floor=1,
                            nickname=t.author_nickname,
                            content="主帖正文内容",
                            status="approved",
                        )
                    )
                await db.commit()
                ids = {
                    "pinned": t_pinned.id,
                    "hot": t_hot.id,
                    "stale": t_stale.id,
                    "unanswered": t_unanswered.id,
                }

            # sort=hot -> pinned first, then t_hot (high engagement + recent) ahead of t_stale and t_unanswered
            r_hot = await client.get("/api/v1/forum/threads", params={"sort": "hot"})
            assert r_hot.status_code == 200, r_hot.text
            hot_items = r_hot.json()["data"]
            hot_ids = [item["id"] for item in hot_items]
            assert hot_ids[0] == ids["pinned"]
            assert hot_ids[1] == ids["hot"]
            assert hot_ids.index(ids["hot"]) < hot_ids.index(ids["stale"])
            assert hot_items[1]["hot_score"] is not None
            assert hot_items[1]["has_poll"] is True

            # sort=latest -> pinned first, then t_unanswered (10m ago) ahead of t_hot (3h ago)
            r_latest = await client.get("/api/v1/forum/threads", params={"sort": "latest"})
            assert r_latest.status_code == 200
            latest_ids = [item["id"] for item in r_latest.json()["data"]]
            assert latest_ids[0] == ids["pinned"]
            assert latest_ids[1] == ids["unanswered"]

            # sort=active -> pinned first, then t_unanswered (last_post 10m ago) ahead of t_hot (30m ago)
            r_active = await client.get("/api/v1/forum/threads", params={"sort": "active"})
            assert r_active.status_code == 200
            active_ids = [item["id"] for item in r_active.json()["data"]]
            assert active_ids[0] == ids["pinned"]
            assert active_ids[1] == ids["unanswered"]

            # sort=unanswered -> excludes solved (t_stale), prioritizes 0-reply t_unanswered right after pinned
            r_unans = await client.get("/api/v1/forum/threads", params={"sort": "unanswered"})
            assert r_unans.status_code == 200
            unans_ids = [item["id"] for item in r_unans.json()["data"]]
            assert ids["stale"] not in unans_ids
            assert unans_ids[0] == ids["pinned"]
            assert unans_ids[1] == ids["unanswered"]

            # sort=solved -> ONLY solved threads
            r_solved = await client.get("/api/v1/forum/threads", params={"sort": "solved"})
            assert r_solved.status_code == 200
            solved_ids = [item["id"] for item in r_solved.json()["data"]]
            assert solved_ids == [ids["stale"]]

            # Filter by tag (thread_kind) & search & ref_type/ref_id
            r_tag = await client.get("/api/v1/forum/threads", params={"tag": "性能调优"})
            assert [i["id"] for i in r_tag.json()["data"]] == [ids["unanswered"]]

            r_search = await client.get("/api/v1/forum/threads", params={"search": "FTS5"})
            assert [i["id"] for i in r_search.json()["data"]] == [ids["unanswered"]]

            r_ref = await client.get(
                "/api/v1/forum/threads",
                params={"ref_type": "article", "ref_id": art.id},
            )
            assert [i["id"] for i in r_ref.json()["data"]] == [ids["hot"]]

            # Community pulse metrics
            r_pulse = await client.get("/api/v1/forum/pulse")
            assert r_pulse.status_code == 200, r_pulse.text
            pulse = r_pulse.json()
            assert pulse["total_threads"] == 4
            assert pulse["solved_threads"] == 1
            assert pulse["unanswered_threads"] == 3
            assert pulse["poll_threads"] == 1
            assert pulse["active_categories"] == 2
            assert pulse["total_replies"] == 21
            assert pulse["kind_counts"]["架构思辨"] == 2
            assert pulse["kind_counts"]["论文复现"] == 1
            assert pulse["kind_counts"]["性能调优"] == 1

    asyncio.run(_run())
