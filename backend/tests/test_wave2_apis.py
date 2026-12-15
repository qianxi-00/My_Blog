"""Wave 2 Backend API integration tests.

Covers:
1. Forum hybrid guest + logged-in posting, honeypot rejection, guest reply notifications,
   and strict authentication on like/accept/report/edit/delete endpoints.
2. Admin Ops & 42/day Pipeline Monitor API (`/api/v1/admin/ops/*`):
   admin-only auth (401/403), `Cache-Control: private, no-store`, pending summary,
   CST timezone pipeline overview, failed-job requeue, zero-secret system health, cache refresh.
3. Open Feeds & Agent Discovery (`/feed.xml`, `/sitemap.xml`, `/llms.txt`):
   valid XML/Markdown, public cache headers, publish filtering, ordering.

Zero third-party pytest plugin dependencies (runs under plain `pytest` or `unittest`).
"""

from __future__ import annotations

import asyncio
import os
import sys
import xml.etree.ElementTree as ET
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Ensure `backend/` is importable when pytest runs from repo root
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1 import forum as forum_api
from app.core.database import Base, get_db
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article, ArticleBody
from app.models.comment import Comment
from app.models.forum import ForumCategory, ForumReport, ForumThread
from app.models.hot_topic import HotTopic, HotTopicBody
from app.models.hotspot_bulk import HotspotGenJob, HotspotTopicBank
from app.models.notification import Notification
from app.models.prompt import Prompt
from app.models.user import User

CST = timezone(timedelta(hours=8))


@asynccontextmanager
async def isolated_env(tmp_path: Path):
    db_file = tmp_path / "wave2_test.db"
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

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    forum_api._memory_rl_buckets.clear()

    prev_materialize_dir = os.environ.get("MATERIALIZE_DIR")
    os.environ["MATERIALIZE_DIR"] = str(tmp_path / "static-cache")

    try:
        admin_pw = await get_password_hash("AdminPass123!")
        member_pw = await get_password_hash("MemberPass123!")
        async with session_maker() as session:
            admin_user = User(
                username="admin_test",
                email="admin@example.com",
                password_hash=admin_pw,
                display_name="站点管理员",
                role="super_admin",
                status="active",
            )
            normal_user = User(
                username="member_test",
                email="member@example.com",
                password_hash=member_pw,
                display_name="普通成员",
                role="user",
                status="active",
            )
            cat = ForumCategory(
                name="技术讨论",
                slug="tech",
                is_default=True,
                sort_order=1,
                is_active=True,
            )
            session.add_all([admin_user, normal_user, cat])
            await session.commit()
            await session.refresh(admin_user)
            await session.refresh(normal_user)
            await session.refresh(cat)

        admin_token = create_access_token({"sub": str(admin_user.id), "role": admin_user.role})
        user_token = create_access_token({"sub": str(normal_user.id), "role": normal_user.role})

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "session_maker": session_maker,
                "admin_user": admin_user,
                "normal_user": normal_user,
                "category": cat,
                "admin_headers": {"Authorization": f"Bearer {admin_token}"},
                "user_headers": {"Authorization": f"Bearer {user_token}"},
            }
    finally:
        app.dependency_overrides.clear()
        forum_api._memory_rl_buckets.clear()
        if prev_materialize_dir is None:
            os.environ.pop("MATERIALIZE_DIR", None)
        else:
            os.environ["MATERIALIZE_DIR"] = prev_materialize_dir
        await engine.dispose()


def test_forum_hybrid_guest_and_logged_in_posting(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            session_maker = env["session_maker"]
            cat = env["category"]
            normal_user = env["normal_user"]
            user_headers = env["user_headers"]

            # 1. Guest creates thread with nickname & email (email must never be returned publicly)
            resp_guest = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat.id,
                    "title": "访客发起的讨论",
                    "content": "这是访客发布的首帖内容",
                    "nickname": "热心路人",
                    "email": "guest-private@example.com",
                },
            )
            assert resp_guest.status_code == 201, resp_guest.text
            g_thread = resp_guest.json()
            assert g_thread["user_id"] is None
            assert g_thread["author_nickname"] == "热心路人"
            assert "author_email" not in g_thread
            assert "email" not in g_thread

            async with session_maker() as session:
                db_thread = await session.get(ForumThread, g_thread["id"])
                assert db_thread is not None
                assert db_thread.author_email == "guest-private@example.com"

            # 2. Guest creates thread without nickname -> auto-generated 游客XXXX
            resp_anon = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat.id,
                    "title": "匿名访客问题",
                    "content": "没有填昵称的提问",
                },
            )
            assert resp_anon.status_code == 201, resp_anon.text
            anon_thread = resp_anon.json()
            assert anon_thread["user_id"] is None
            assert anon_thread["author_nickname"].startswith("游客")
            assert len(anon_thread["author_nickname"]) == 6

            # 3. Guest honeypot rejected
            resp_bot = await client.post(
                "/api/v1/forum/threads",
                json={
                    "category_id": cat.id,
                    "title": "机器人帖",
                    "content": "spam",
                    "honeypot": "http://spam.invalid",
                },
            )
            assert resp_bot.status_code == 400

            # 4. Logged-in user creates thread
            resp_user = await client.post(
                "/api/v1/forum/threads",
                headers=user_headers,
                json={
                    "category_id": cat.id,
                    "title": "注册用户的提问",
                    "content": "请问如何配置 WAL 模式？",
                    "nickname": "会被忽略的昵称",
                },
            )
            assert resp_user.status_code == 201, resp_user.text
            u_thread = resp_user.json()
            assert u_thread["user_id"] == normal_user.id
            assert u_thread["author_nickname"] == "普通成员"

            # 5. Guest replies to registered user's thread -> 201 + safe notification with actor=None
            resp_guest_reply = await client.post(
                f"/api/v1/forum/threads/{u_thread['id']}/posts",
                json={
                    "content": "直接在 SQLite 连接钩子里执行 PRAGMA journal_mode=WAL。",
                    "nickname": "数据库专家游客",
                    "email": "expert-guest@example.com",
                },
            )
            assert resp_guest_reply.status_code == 201, resp_guest_reply.text
            g_post = resp_guest_reply.json()
            assert g_post["user_id"] is None
            assert g_post["is_admin_post"] is False
            assert g_post["nickname"] == "数据库专家游客"
            assert "email" not in g_post

            async with session_maker() as session:
                notifs = (
                    await session.execute(
                        select(Notification).where(Notification.user_id == normal_user.id)
                    )
                ).scalars().all()
                assert len(notifs) == 1
                assert notifs[0].actor_id is None
                assert notifs[0].actor_name == "数据库专家游客"
                assert "注册用户的提问" in notifs[0].title

            # 6. Logged-in user replies to guest's thread -> binds user_id
            resp_user_reply = await client.post(
                f"/api/v1/forum/threads/{g_thread['id']}/posts",
                headers=user_headers,
                json={"content": "欢迎来到社区！"},
            )
            assert resp_user_reply.status_code == 201, resp_user_reply.text
            assert resp_user_reply.json()["user_id"] == normal_user.id

            # 7. Like, accept-post, report, edit, delete remain strictly authenticated
            assert (await client.post(f"/api/v1/forum/threads/{u_thread['id']}/like")).status_code == 401
            assert (await client.post(f"/api/v1/forum/posts/{g_post['id']}/like")).status_code == 401
            assert (
                await client.post(
                    f"/api/v1/forum/threads/{u_thread['id']}/accept-post",
                    json={"post_id": g_post["id"]},
                )
            ).status_code == 401
            assert (
                await client.post(
                    f"/api/v1/forum/threads/{u_thread['id']}/report",
                    json={"reason": "spam"},
                )
            ).status_code == 401
            assert (
                await client.put(
                    f"/api/v1/forum/threads/{g_thread['id']}",
                    json={"title": "篡改标题"},
                )
            ).status_code == 401
            assert (await client.delete(f"/api/v1/forum/threads/{g_thread['id']}")).status_code == 401
            assert (await client.delete(f"/api/v1/forum/posts/{g_post['id']}")).status_code == 401

    asyncio.run(_run())


def test_admin_ops_auth_cache_headers_and_endpoints(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            session_maker = env["session_maker"]
            admin_user = env["admin_user"]
            admin_headers = env["admin_headers"]
            user_headers = env["user_headers"]

            # 1. Auth enforcement: anonymous -> 401, non-admin -> 403
            for method, path in [
                ("GET", "/api/v1/admin/ops/pending-summary"),
                ("GET", "/api/v1/admin/ops/pipeline-overview"),
                ("GET", "/api/v1/admin/ops/system-health"),
                ("POST", "/api/v1/admin/ops/cache/refresh"),
                ("POST", "/api/v1/admin/ops/pipeline-jobs/1/requeue"),
            ]:
                r_anon = await client.request(method, path)
                assert r_anon.status_code == 401, f"{method} {path} expected 401, got {r_anon.status_code}"
                r_user = await client.request(method, path, headers=user_headers)
                assert r_user.status_code == 403, f"{method} {path} expected 403, got {r_user.status_code}"

            # 2. Empty pipeline-overview returns clean zeroed payload + private, no-store
            r_empty = await client.get("/api/v1/admin/ops/pipeline-overview", headers=admin_headers)
            assert r_empty.status_code == 200
            assert r_empty.headers.get("cache-control") == "private, no-store"
            empty_data = r_empty.json()
            assert empty_data["daily_quota"] == 50
            assert empty_data["today_counts"]["total"] == 0
            assert len(empty_data["daily_7d"]) == 7
            assert empty_data["recent_jobs"] == []

            # 3. Seed pending records, published + prerendered content, and bulk pipeline jobs
            today_cst = datetime.now(CST).date()
            today_slot_1 = datetime(today_cst.year, today_cst.month, today_cst.day, 9, 0, 0)
            today_slot_2 = datetime(today_cst.year, today_cst.month, today_cst.day, 10, 0, 0)
            yesterday_slot = today_slot_1 - timedelta(days=1)

            async with session_maker() as session:
                art_pub = Article(
                    title="已发布文章",
                    slug="pub-art",
                    content_md="# Hello",
                    author_id=admin_user.id,
                    status="published",
                    published_at=datetime.utcnow(),
                )
                art_pending = Article(
                    title="待审核文章",
                    slug="pending-art",
                    content_md="# Pending",
                    author_id=admin_user.id,
                    status="pending_review",
                )
                session.add_all([art_pub, art_pending])
                await session.flush()

                session.add(
                    ArticleBody(
                        article_id=art_pub.id,
                        content_md="# Hello",
                        rendered_html="<h1>Hello</h1>",
                    )
                )
                session.add(
                    Comment(
                        article_id=art_pub.id,
                        target_type="article",
                        target_id=art_pub.id,
                        nickname="评论者",
                        content="待审核评论",
                        status="pending",
                    )
                )
                session.add(
                    Prompt(
                        title="待审核提示词",
                        content="You are helpful.",
                        category="Dev",
                        status="pending",
                    )
                )
                session.add(
                    ForumReport(
                        target_type="thread",
                        target_id=1,
                        reporter_identifier="abc",
                        reason="spam",
                        status="pending",
                    )
                )

                ht_pub = HotTopic(
                    topic_date=today_cst,
                    title="已发布热点",
                    slug="pub-hotspot",
                    summary="摘要",
                    status="published",
                    published_at=datetime.utcnow(),
                )
                session.add(ht_pub)
                await session.flush()
                session.add(
                    HotTopicBody(
                        topic_id=ht_pub.id,
                        analysis_md="## 分析",
                        rendered_html="<h2>分析</h2>",
                    )
                )

                t1 = HotspotTopicBank(
                    external_id="arxiv:2612.00001",
                    title="论文选题一",
                    status="used",
                )
                t2 = HotspotTopicBank(
                    external_id="arxiv:2612.00002",
                    title="论文选题二（失败）",
                    status="used",
                )
                t3 = HotspotTopicBank(
                    external_id="arxiv:2612.00003",
                    title="论文选题三（待写）",
                    status="pending",
                )
                session.add_all([t1, t2, t3])
                await session.flush()

                j_done = HotspotGenJob(
                    topic_id=t1.id,
                    status="done",
                    attempts=1,
                    worker="w1",
                    scheduled_at=today_slot_1,
                    started_at=datetime.utcnow(),
                    finished_at=datetime.utcnow(),
                    hotspot_id=ht_pub.id,
                )
                j_failed = HotspotGenJob(
                    topic_id=t2.id,
                    status="failed",
                    attempts=2,
                    worker="w2",
                    scheduled_at=today_slot_2,
                    started_at=datetime.utcnow(),
                    finished_at=datetime.utcnow(),
                    error="LLM timeout",
                )
                j_yest = HotspotGenJob(
                    topic_id=t3.id,
                    status="done",
                    attempts=1,
                    worker="w1",
                    scheduled_at=yesterday_slot,
                    started_at=datetime.utcnow(),
                    finished_at=datetime.utcnow(),
                )
                session.add_all([j_done, j_failed, j_yest])
                await session.commit()
                failed_job_id = j_failed.id
                done_job_id = j_done.id

            # 4. Pending summary
            r_pending = await client.get("/api/v1/admin/ops/pending-summary", headers=admin_headers)
            assert r_pending.status_code == 200
            assert r_pending.headers.get("cache-control") == "private, no-store"
            assert r_pending.json() == {
                "pending_comments": 1,
                "pending_articles": 1,
                "pending_prompts": 1,
                "pending_forum_reports": 1,
                "total_pending": 4,
            }

            # 5. Pipeline overview (CST aligned)
            r_pipe = await client.get("/api/v1/admin/ops/pipeline-overview", headers=admin_headers)
            assert r_pipe.status_code == 200
            assert r_pipe.headers.get("cache-control") == "private, no-store"
            pipe = r_pipe.json()
            assert pipe["today_cst"] == today_cst.isoformat()
            assert pipe["daily_quota"] == 50
            assert pipe["today_counts"] == {"pending": 0, "running": 0, "polishing": 0, "done": 1, "failed": 1, "total": 2}
            assert pipe["all_job_counts"] == {"pending": 0, "running": 0, "polishing": 0, "done": 2, "failed": 1}
            assert pipe["bank_counts"] == {"pending": 1, "used": 2, "skipped": 0, "total": 3}
            assert pipe["daily_7d"][-1] == {"date": today_cst.isoformat(), "done": 1, "failed": 1}
            assert pipe["daily_7d"][-2] == {
                "date": (today_cst - timedelta(days=1)).isoformat(),
                "done": 1,
                "failed": 0,
            }
            assert len(pipe["recent_jobs"]) == 3
            assert pipe["recent_jobs"][0]["title"] == "论文选题二（失败）"

            # 6. Requeue failed job -> succeeds; requeue done job -> 400
            r_req = await client.post(
                f"/api/v1/admin/ops/pipeline-jobs/{failed_job_id}/requeue",
                headers=admin_headers,
            )
            assert r_req.status_code == 200, r_req.text
            assert r_req.headers.get("cache-control") == "private, no-store"
            requeued = r_req.json()
            assert requeued["status"] == "pending"
            assert requeued["error"] is None
            assert requeued["started_at"] is None
            assert requeued["finished_at"] is None
            assert requeued["scheduled_at"] == today_slot_2.isoformat()

            r_req_bad = await client.post(
                f"/api/v1/admin/ops/pipeline-jobs/{done_job_id}/requeue",
                headers=admin_headers,
            )
            assert r_req_bad.status_code == 400

            # 7. System health (zero secrets)
            r_health = await client.get("/api/v1/admin/ops/system-health", headers=admin_headers)
            assert r_health.status_code == 200
            assert r_health.headers.get("cache-control") == "private, no-store"
            health = r_health.json()
            assert health["db_size_bytes"] > 0
            assert isinstance(health["db_journal_mode"], str)
            assert health["prerendered_articles"] == 1
            assert health["total_published_articles"] == 1
            assert health["prerendered_hotspots"] == 1
            assert health["total_published_hotspots"] == 1
            assert health["cache_backend"] in ("redis", "memory")
            assert "password" not in str(health["smtp"]).lower()
            assert "configured" in health["smtp"]

            # 8. Cache refresh
            r_refresh = await client.post("/api/v1/admin/ops/cache/refresh", headers=admin_headers)
            assert r_refresh.status_code == 200
            assert r_refresh.headers.get("cache-control") == "private, no-store"
            ref_body = r_refresh.json()
            assert "message" in ref_body and "refreshed_at" in ref_body

    asyncio.run(_run())


def test_open_feeds_rss_sitemap_and_llms_txt(tmp_path: Path):
    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            session_maker = env["session_maker"]
            admin_user = env["admin_user"]
            cat = env["category"]

            now = datetime.utcnow()
            async with session_maker() as session:
                a1 = Article(
                    title="深入理解 FlashAttention & KV Cache",
                    slug="flash-attention",
                    summary="分析 GPU HBM 带宽瓶颈与分块注意力机制。",
                    content_md="# FlashAttention",
                    category="AI基础设施",
                    author_id=admin_user.id,
                    status="published",
                    published_at=now - timedelta(hours=2),
                )
                a_draft = Article(
                    title="未公开草稿",
                    slug="secret-draft",
                    content_md="# Draft",
                    author_id=admin_user.id,
                    status="draft",
                )
                h1 = HotTopic(
                    topic_date=date.today(),
                    title="前沿多模态推理框架深度解析",
                    slug="multimodal-reasoning",
                    summary="最新视觉语言推理架构与基准评测。",
                    primary_category="AI模型",
                    status="published",
                    published_at=now - timedelta(hours=1),
                )
                h_draft = HotTopic(
                    topic_date=date.today(),
                    title="草稿热点",
                    slug="draft-hotspot",
                    status="draft",
                )
                t_pub = ForumThread(
                    category_id=cat.id,
                    title="公开论坛主题",
                    status="approved",
                    is_hidden=False,
                    author_nickname="用户A",
                    last_post_at=now,
                )
                t_hidden = ForumThread(
                    category_id=cat.id,
                    title="隐藏论坛主题",
                    status="approved",
                    is_hidden=True,
                    author_nickname="用户B",
                    last_post_at=now,
                )
                session.add_all([a1, a_draft, h1, h_draft, t_pub, t_hidden])
                await session.commit()
                a1_id, a_draft_id = a1.id, a_draft.id
                h1_id, h_draft_id = h1.id, h_draft.id
                t_pub_id, t_hidden_id = t_pub.id, t_hidden.id

            # 1. /feed.xml
            r_rss = await client.get("/feed.xml")
            assert r_rss.status_code == 200
            assert "application/rss+xml" in r_rss.headers.get("content-type", "")
            assert r_rss.headers.get("cache-control") == "public, max-age=300, s-maxage=600"

            rss_root = ET.fromstring(r_rss.text)
            assert rss_root.tag == "rss"
            assert rss_root.attrib.get("version") == "2.0"
            items = rss_root.findall("./channel/item")
            assert len(items) == 2
            # Newer hotspot (1h ago) must sort before older article (2h ago)
            assert items[0].findtext("title") == "前沿多模态推理框架深度解析"
            assert items[1].findtext("title") == "深入理解 FlashAttention & KV Cache"
            assert "未公开草稿" not in r_rss.text
            assert "草稿热点" not in r_rss.text

            # 2. /sitemap.xml
            r_sm = await client.get("/sitemap.xml")
            assert r_sm.status_code == 200
            assert "application/xml" in r_sm.headers.get("content-type", "")
            assert r_sm.headers.get("cache-control") == "public, max-age=300, s-maxage=600"

            sm_root = ET.fromstring(r_sm.text)
            ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            locs = [el.text for el in sm_root.findall("sm:url/sm:loc", ns)]
            for suffix in ("/", "/articles", "/hotspots", "/aihot", "/prompts", "/forum", "/archives"):
                assert any(loc.endswith(suffix) for loc in locs), f"Missing core page {suffix} in sitemap"
            assert any(loc.endswith(f"/articles/{a1_id}") for loc in locs)
            assert not any(loc.endswith(f"/articles/{a_draft_id}") for loc in locs)
            assert any(loc.endswith(f"/hotspots/{h1_id}") for loc in locs)
            assert not any(loc.endswith(f"/hotspots/{h_draft_id}") for loc in locs)
            assert any(loc.endswith(f"/forum/threads/{t_pub_id}") for loc in locs)
            assert not any(loc.endswith(f"/forum/threads/{t_hidden_id}") for loc in locs)

            # 3. /llms.txt
            r_llms = await client.get("/llms.txt")
            assert r_llms.status_code == 200
            assert "text/markdown" in r_llms.headers.get("content-type", "")
            assert "/feed.xml" in r_llms.text
            assert "/sitemap.xml" in r_llms.text
            assert "深入理解 FlashAttention & KV Cache" in r_llms.text
            assert "前沿多模态推理框架深度解析" in r_llms.text
            assert "未公开草稿" not in r_llms.text

    asyncio.run(_run())


def test_stats_beacon_unique_visitors_and_daily_merge(tmp_path: Path):
    from app.api.v1 import stats as stats_api
    from app.models.stats import DailyStat, PageView

    async def _run():
        async with isolated_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            session_maker = env["session_maker"]
            admin_user = env["admin_user"]
            admin_headers = env["admin_headers"]

            # Seed an article + legacy PageView from 2 days ago + DailyStat from 1 day ago
            today_cst = datetime.now(CST).date()
            yesterday_cst = today_cst - timedelta(days=1)
            two_days_ago_utc = datetime.combine(today_cst - timedelta(days=2), datetime.min.time())

            async with session_maker() as session:
                art = Article(
                    title="统计验证文章",
                    slug="stats-verify-art",
                    content_md="hello",
                    author_id=admin_user.id,
                    status="published",
                    view_count=5,
                )
                session.add(art)
                await session.flush()

                # Legacy PageView row 2 days ago
                session.add(
                    PageView(
                        page_path="/articles/1",
                        article_id=art.id,
                        ip_address="198.51.100.1",
                        created_at=two_days_ago_utc,
                    )
                )
                # DailyStat row yesterday (no PageView row, simulating post-beacon era)
                session.add(
                    DailyStat(
                        date=str(yesterday_cst),
                        total_views=81,
                        unique_visitors=0,
                        article_views=62,
                        ai_api_calls=45,
                    )
                )
                await session.commit()
                art_id = art.id

            # Reset in-memory beacon state and point flusher at isolated session_maker
            with stats_api._beacon_lock:
                stats_api._beacon_counts.clear()
                stats_api._seen_visitor_date = ""
                stats_api._seen_visitor_hashes.clear()
                stats_api._pending_unique_visitors.clear()
            await stats_api.cache_delete(stats_api.CacheKeys.STATS_OVERVIEW)

            orig_maker = stats_api.async_session_maker
            stats_api.async_session_maker = session_maker
            try:
                # 1. Two visits from same IP (home + article) -> 2 views, 1 UV
                r1 = await client.post(
                    "/api/v1/stats/beacon",
                    json={"target_type": "page", "target_id": 1},
                    headers={"CF-Connecting-IP": "203.0.113.10"},
                )
                r2 = await client.post(
                    "/api/v1/stats/beacon",
                    json={"target_type": "article", "target_id": art_id},
                    headers={"CF-Connecting-IP": "203.0.113.10"},
                )
                # 2. One visit from second IP -> +1 view, +1 UV
                r3 = await client.post(
                    "/api/v1/stats/beacon",
                    json={"target_type": "hotspot", "target_id": 100},
                    headers={"CF-Connecting-IP": "203.0.113.20"},
                )
                assert r1.status_code == 200
                assert r2.status_code == 200
                assert r3.status_code == 200

                flushed = await stats_api.flush_view_beacons()
                assert flushed == 3

                # Check /stats/daily merges legacy PageView + yesterday DailyStat + today beacons
                r_daily = await client.get("/api/v1/stats/daily?days=7", headers=admin_headers)
                assert r_daily.status_code == 200, r_daily.text
                by_day = {item["date"]: item for item in r_daily.json()}

                two_days_ago_item = by_day[str(today_cst - timedelta(days=2))]
                assert two_days_ago_item["total_views"] >= 1
                assert two_days_ago_item["unique_visitors"] >= 1

                yest_item = by_day[str(yesterday_cst)]
                assert yest_item["total_views"] == 81
                assert yest_item["article_views"] == 62
                assert yest_item["ai_api_calls"] == 45

                today_item = by_day[str(today_cst)]
                assert today_item["total_views"] == 3
                assert today_item["unique_visitors"] == 2
                assert today_item["article_views"] == 1

                # Check /stats/overview reflects today's beacon views & UVs
                r_ov = await client.get("/api/v1/stats/overview", headers=admin_headers)
                assert r_ov.status_code == 200, r_ov.text
                ov = r_ov.json()
                assert ov["today_views"] == 3
                assert ov["today_visitors"] == 2
            finally:
                stats_api.async_session_maker = orig_maker
                await stats_api.cache_delete(stats_api.CacheKeys.STATS_OVERVIEW)

    asyncio.run(_run())

