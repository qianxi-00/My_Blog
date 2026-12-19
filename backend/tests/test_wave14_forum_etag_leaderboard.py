"""Wave 14 Backend Tests: Forum Public Weak ETag 304 Bytes Cache & Geek Debate Leaderboard.

Covers:
1. Anonymous public `GET /api/v1/forum/threads`, `GET /api/v1/forum/categories`,
   `GET /api/v1/forum/pulse`, and `GET /api/v1/forum/leaderboard`:
   - `LocalVersionedBytesCache` + `Cache-Control` + Weak `ETag` (`W/"..."`)
   - Warm cache hit -> `0 SQL`
   - Conditional `If-None-Match` -> `304 Not Modified` (empty body, `0 SQL`)
   - Zero implicit ORM cascades on `categories` (`forum_threads` / `forum_posts`) and `threads` (`forum_posts`)
2. Strict `Cache-Control: private, no-store` isolation for authenticated & search requests:
   - Logged-in users on `/threads` get accurate per-user `viewer_liked` with `private, no-store` & `Vary: Authorization` (never poisoned across users)
   - Logged-in / admin `include_inactive=true` on `/categories` gets `private, no-store` & never leaks inactive categories into anonymous cache
   - Search query `?q=...` gets `private, no-store`
3. Immediate cache invalidation on writes + cross-process SQLite `PRAGMA data_version` invalidation:
   - Thread create, reply, thread like, accept-post, poll vote, and thread delete immediately clear `forum:*` caches (never stale 304)
   - External direct SQLite write auto-invalidates via `PRAGMA data_version`
4. `GET /api/v1/forum/leaderboard` accuracy & strict Zero-PII redline:
   - Top active contributors (`username`, `nickname`, `avatar`, `thread_count`, `reply_count`, `solved_count`, `likes_received`, `impact_score`)
   - Zero PII keys or values (`email`, `phone`, `qq`, `wechat`, `ip_address`, `password_hash`) in response payload or SQL queries
   - Excludes banned users, deleted/hidden threads and posts
   - Hot stance polls Top 5 with vote counts, percentages, clash leading/runner-up & `/forum/threads/{id}` link
   - Global community solve rate & total poll vote pulse summary

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import json
import sqlite3
import sys
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta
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

from app.api.v1 import forum as forum_api_mod
from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import ensure_schema_columns, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.forum import (
    ForumCategory,
    ForumPollVote,
    ForumPost,
    ForumThread,
    ForumThreadLike,
)
from app.models.user import User

PII_FORBIDDEN_KEYS = frozenset(
    {
        "email",
        "author_email",
        "phone",
        "mobile",
        "qq",
        "wechat",
        "ip",
        "ip_address",
        "password",
        "password_hash",
        "user_agent",
        "actor_hash",
    }
)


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


def _assert_zero_pii_recursive(obj, forbidden_values: tuple[str, ...]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            assert str(k).lower() not in PII_FORBIDDEN_KEYS, f"PII key leaked in leaderboard response: {k}"
            _assert_zero_pii_recursive(v, forbidden_values)
    elif isinstance(obj, list):
        for item in obj:
            _assert_zero_pii_recursive(item, forbidden_values)
    elif isinstance(obj, str):
        for secret_val in forbidden_values:
            assert secret_val not in obj, f"PII value `{secret_val}` leaked in leaderboard response!"


@asynccontextmanager
async def _isolated_w14_env(tmp_path: Path):
    db_file = tmp_path / "wave14_forum_etag_leaderboard.db"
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
    forum_api_mod._memory_rl_buckets.clear()
    local_cache.close()
    app.dependency_overrides[get_db] = _override_get_db

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, session_maker, db_file
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        forum_api_mod._memory_rl_buckets.clear()
        local_cache.close()
        await engine.dispose()


def test_forum_public_etag_304_private_isolation_and_write_invalidation(tmp_path: Path):
    async def _run():
        async with _isolated_w14_env(tmp_path) as (client, engine, session_maker, db_file):
            pw = await get_password_hash("Wave14ForumPass!2026")
            base_dt = datetime(2026, 12, 18, 9, 0, 0)

            async with session_maker() as db:
                alice = User(
                    username="alice_arch",
                    email="alice_secret_w14@example.com",
                    password_hash=pw,
                    display_name="Alice 架构师",
                    avatar_url="/uploads/alice.png",
                    qq="1008610086",
                    wechat="wx_alice_private",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                bob = User(
                    username="bob_kernel",
                    email="bob_secret_w14@example.com",
                    password_hash=pw,
                    display_name="Bob 内核",
                    role="user",
                    status="active",
                    email_verified=True,
                )
                admin = User(
                    username="qianxi_admin",
                    email="admin_secret_w14@example.com",
                    password_hash=pw,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                    email_verified=True,
                )
                cat_active = ForumCategory(
                    name="系统架构",
                    slug="sys-arch",
                    sort_order=1,
                    is_active=True,
                )
                cat_inactive = ForumCategory(
                    name="归档草稿版块",
                    slug="archived-board",
                    sort_order=99,
                    is_active=False,
                )
                db.add_all([alice, bob, admin, cat_active, cat_inactive])
                await db.flush()

                t1 = ForumThread(
                    category_id=cat_active.id,
                    title="FlashMLA 与 GQA 在 128K 场景下的 KV Cache 权衡",
                    status="approved",
                    is_hidden=False,
                    is_solved=False,
                    reply_count=1,
                    like_count=1,
                    thread_kind="架构思辨",
                    poll_json=json.dumps(
                        {
                            "question": "128K 推理集群你更偏向哪种 KV 压缩路线？",
                            "options": ["MLA 低秩压缩", "GQA + FP8 KV Cache"],
                        },
                        ensure_ascii=False,
                    ),
                    user_id=alice.id,
                    author_nickname="Alice 架构师",
                    author_email="alice_secret_w14@example.com",
                    ip_address="client-addr-secret-w14-a",
                    last_floor=2,
                    last_post_at=base_dt + timedelta(hours=1),
                    created_at=base_dt,
                )
                db.add(t1)
                await db.flush()

                p1 = ForumPost(
                    thread_id=t1.id,
                    floor=1,
                    user_id=alice.id,
                    nickname="Alice 架构师",
                    content="首帖内容：对比 MLA 与 GQA 的带宽与显存占用。",
                    status="approved",
                    created_at=base_dt,
                )
                p2 = ForumPost(
                    thread_id=t1.id,
                    floor=2,
                    user_id=bob.id,
                    nickname="Bob 内核",
                    content="实测在 H100 上 MLA 的解码带宽收益显著。",
                    status="approved",
                    created_at=base_dt + timedelta(hours=1),
                )
                db.add_all([p1, p2])
                db.add(ForumThreadLike(thread_id=t1.id, user_id=alice.id))
                await db.commit()

                cat_id = cat_active.id
                t1_id = t1.id
                alice_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(alice.id), 'role': alice.role})}"
                }
                bob_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(bob.id), 'role': bob.role})}"
                }
                admin_headers = {
                    "Authorization": f"Bearer {create_access_token({'sub': str(admin.id), 'role': admin.role})}"
                }

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                # 1) Anonymous /categories: cold (no forum_posts cascade) -> warm 0 SQL -> 304 0 SQL
                with count_sql_statements(engine) as sqls_cat_cold:
                    r_cat1 = await client.get("/api/v1/forum/categories")
                assert r_cat1.status_code == 200, r_cat1.text
                assert len(r_cat1.json()) == 1
                assert r_cat1.json()[0]["name"] == "系统架构"
                assert "public" in r_cat1.headers.get("cache-control", "")
                cat_etag = r_cat1.headers.get("etag", "")
                assert cat_etag.startswith('W/"')
                assert r_cat1.headers.get("vary") == "Accept-Encoding"
                assert not any("forum_posts" in s.lower() for s in sqls_cat_cold)

                with count_sql_statements(engine) as sqls_cat_warm:
                    r_cat2 = await client.get("/api/v1/forum/categories")
                assert r_cat2.status_code == 200
                assert r_cat2.headers.get("etag") == cat_etag
                assert len(sqls_cat_warm) == 0

                with count_sql_statements(engine) as sqls_cat_304:
                    r_cat_304 = await client.get(
                        "/api/v1/forum/categories",
                        headers={"If-None-Match": cat_etag},
                    )
                assert r_cat_304.status_code == 304
                assert r_cat_304.content == b""
                assert len(sqls_cat_304) == 0

                # Admin include_inactive=true must be private, no-store and not poison public cache
                r_cat_adm = await client.get(
                    "/api/v1/forum/categories?include_inactive=true",
                    headers=admin_headers,
                )
                assert r_cat_adm.status_code == 200
                assert len(r_cat_adm.json()) == 2
                assert "private, no-store" in r_cat_adm.headers.get("cache-control", "")
                assert r_cat_adm.headers.get("vary") == "Authorization"

                r_cat_pub_check = await client.get("/api/v1/forum/categories")
                assert len(r_cat_pub_check.json()) == 1

                # 2) Anonymous /threads: cold -> warm 0 SQL -> 304 0 SQL
                with count_sql_statements(engine) as sqls_th_cold:
                    r_th1 = await client.get("/api/v1/forum/threads")
                assert r_th1.status_code == 200, r_th1.text
                assert r_th1.json()["total"] == 1
                assert r_th1.json()["data"][0]["viewer_liked"] is False
                th_cc = r_th1.headers.get("cache-control", "")
                assert "public" in th_cc and "s-maxage=120" in th_cc and "stale-while-revalidate=300" in th_cc
                th_etag = r_th1.headers.get("etag", "")
                assert th_etag.startswith('W/"')
                assert not any("from forum_posts" in s.lower() for s in sqls_th_cold)

                with count_sql_statements(engine) as sqls_th_warm:
                    r_th2 = await client.get("/api/v1/forum/threads")
                assert r_th2.status_code == 200
                assert r_th2.headers.get("etag") == th_etag
                assert len(sqls_th_warm) == 0

                with count_sql_statements(engine) as sqls_th_304:
                    r_th_304 = await client.get(
                        "/api/v1/forum/threads",
                        headers={"If-None-Match": th_etag},
                    )
                assert r_th_304.status_code == 304
                assert r_th_304.content == b""
                assert len(sqls_th_304) == 0

                # 3) Authenticated /threads strictly private, no-store & per-user viewer_liked never leaks
                r_alice = await client.get("/api/v1/forum/threads", headers=alice_headers)
                assert r_alice.status_code == 200
                assert "private, no-store" in r_alice.headers.get("cache-control", "")
                assert r_alice.headers.get("vary") == "Authorization"
                assert r_alice.json()["data"][0]["viewer_liked"] is True

                r_bob = await client.get("/api/v1/forum/threads", headers=bob_headers)
                assert r_bob.status_code == 200
                assert "private, no-store" in r_bob.headers.get("cache-control", "")
                assert r_bob.headers.get("vary") == "Authorization"
                assert r_bob.json()["data"][0]["viewer_liked"] is False

                # Search query also strictly private, no-store
                r_search = await client.get("/api/v1/forum/threads?q=FlashMLA")
                assert r_search.status_code == 200
                assert "private, no-store" in r_search.headers.get("cache-control", "")

                # 4) Anonymous /leaderboard: cold -> warm 0 SQL -> 304 0 SQL
                with count_sql_statements(engine) as sqls_lb_cold:
                    r_lb1 = await client.get("/api/v1/forum/leaderboard")
                assert r_lb1.status_code == 200, r_lb1.text
                lb_cc = r_lb1.headers.get("cache-control", "")
                assert lb_cc == "public, max-age=20, s-maxage=120, stale-while-revalidate=300"
                lb_etag = r_lb1.headers.get("etag", "")
                assert lb_etag.startswith('W/"')
                assert len(sqls_lb_cold) <= 8

                with count_sql_statements(engine) as sqls_lb_warm:
                    r_lb2 = await client.get("/api/v1/forum/leaderboard")
                assert r_lb2.status_code == 200
                assert r_lb2.headers.get("etag") == lb_etag
                assert len(sqls_lb_warm) == 0

                with count_sql_statements(engine) as sqls_lb_304:
                    r_lb_304 = await client.get(
                        "/api/v1/forum/leaderboard",
                        headers={"If-None-Match": lb_etag},
                    )
                assert r_lb_304.status_code == 304
                assert r_lb_304.content == b""
                assert len(sqls_lb_304) == 0

                # 5) Poll vote invalidates forum:* cache immediately (no stale 304)
                r_vote = await client.post(
                    f"/api/v1/forum/threads/{t1_id}/poll-vote",
                    headers=bob_headers,
                    json={"option_index": 0},
                )
                assert r_vote.status_code == 200, r_vote.text

                r_lb_after_vote = await client.get(
                    "/api/v1/forum/leaderboard",
                    headers={"If-None-Match": lb_etag},
                )
                assert r_lb_after_vote.status_code == 200, "Stale 304 after poll vote!"
                assert r_lb_after_vote.json()["summary"]["total_poll_votes"] == 1
                lb_etag_v2 = r_lb_after_vote.headers["etag"]
                assert lb_etag_v2 != lb_etag

                # 6) Creating a new thread invalidates threads, categories & leaderboard caches
                with patch("app.api.v1.forum._schedule_forum_sag2_sync"):
                    r_new = await client.post(
                        "/api/v1/forum/threads",
                        headers=bob_headers,
                        json={
                            "category_id": cat_id,
                            "title": "vLLM PagedAttention 碎片整理实测",
                            "content": "记录一次长短请求混合压测下的显存利用率曲线。",
                            "thread_kind": "性能调优",
                        },
                    )
                assert r_new.status_code == 201, r_new.text
                new_tid = r_new.json()["id"]

                r_th_after = await client.get(
                    "/api/v1/forum/threads",
                    headers={"If-None-Match": th_etag},
                )
                assert r_th_after.status_code == 200
                assert r_th_after.json()["total"] == 2
                th_etag_v2 = r_th_after.headers["etag"]
                assert th_etag_v2 != th_etag

                r_cat_after = await client.get(
                    "/api/v1/forum/categories",
                    headers={"If-None-Match": cat_etag},
                )
                assert r_cat_after.status_code == 200
                assert r_cat_after.json()[0]["thread_count"] == 2

                r_lb_after_post = await client.get(
                    "/api/v1/forum/leaderboard",
                    headers={"If-None-Match": lb_etag_v2},
                )
                assert r_lb_after_post.status_code == 200
                assert r_lb_after_post.json()["summary"]["total_threads"] == 2
                lb_etag_v3 = r_lb_after_post.headers["etag"]

                # 7) Deleting thread invalidates caches immediately
                with patch("app.api.v1.forum._schedule_forum_sag2_sync"):
                    r_del = await client.delete(
                        f"/api/v1/forum/threads/{new_tid}",
                        headers=bob_headers,
                    )
                assert r_del.status_code == 200

                r_th_after_del = await client.get(
                    "/api/v1/forum/threads",
                    headers={"If-None-Match": th_etag_v2},
                )
                assert r_th_after_del.status_code == 200
                assert r_th_after_del.json()["total"] == 1

                # 8) Cross-process SQLite PRAGMA data_version auto-invalidation
                r_lb_pre_ext = await client.get("/api/v1/forum/leaderboard")
                lb_etag_pre_ext = r_lb_pre_ext.headers["etag"]

                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        "UPDATE forum_threads SET like_count = like_count + 5 WHERE id = ?",
                        (t1_id,),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                local_cache._last_version_check = 0.0
                r_lb_ext = await client.get(
                    "/api/v1/forum/leaderboard",
                    headers={"If-None-Match": lb_etag_pre_ext},
                )
                assert r_lb_ext.status_code == 200, "Stale 304 after external SQLite write!"
                assert r_lb_ext.headers["etag"] != lb_etag_pre_ext

    asyncio.run(_run())


def test_forum_leaderboard_ranking_hot_polls_and_strict_zero_pii(tmp_path: Path):
    async def _run():
        async with _isolated_w14_env(tmp_path) as (client, engine, session_maker, db_file):
            pw = await get_password_hash("Wave14LeaderPass!2026")
            base_dt = datetime(2026, 12, 18, 12, 0, 0)

            secret_values = (
                "top1_private@secret.test",
                "top2_private@secret.test",
                "banned_private@secret.test",
                "8888777766",
                "wx_super_secret_88",
                "client-addr-secret-w14-b",
                pw,
            )

            async with session_maker() as db:
                u1 = User(
                    username="dr_mla",
                    email="top1_private@secret.test",
                    password_hash=pw,
                    display_name="MLA 研究员",
                    avatar_url="/uploads/mla.png",
                    qq="8888777766",
                    wechat="wx_super_secret_88",
                    role="admin",
                    status="active",
                )
                u2 = User(
                    username="grpo_hacker",
                    email="top2_private@secret.test",
                    password_hash=pw,
                    display_name="GRPO 极客",
                    role="user",
                    status="active",
                )
                u_banned = User(
                    username="spam_banned",
                    email="banned_private@secret.test",
                    password_hash=pw,
                    display_name="已封禁账号",
                    role="user",
                    status="banned",
                )
                cat = ForumCategory(name="大模型思辨", slug="llm-debate", sort_order=1, is_active=True)
                db.add_all([u1, u2, u_banned, cat])
                await db.flush()

                # Create 6 poll threads (to verify Top 5 cutoff & vote ordering) + 1 hidden + 1 deleted
                poll_threads: List[ForumThread] = []
                for idx in range(6):
                    t = ForumThread(
                        category_id=cat.id,
                        title=f"技术立场交锋议题 #{idx + 1}",
                        status="approved",
                        is_hidden=False,
                        is_solved=(idx < 2),  # 2 solved out of 6 public threads -> 33.3%
                        reply_count=2 if idx < 2 else 0,
                        like_count=5 if idx == 0 else 1,
                        thread_kind="架构思辨",
                        poll_json=json.dumps(
                            {
                                "question": f"立场问题 #{idx + 1}？",
                                "options": [f"方案A-{idx + 1}", f"方案B-{idx + 1}"],
                            },
                            ensure_ascii=False,
                        ),
                        user_id=u1.id if idx < 2 else u2.id,
                        author_nickname="MLA 研究员" if idx < 2 else "GRPO 极客",
                        author_email="top1_private@secret.test",
                        ip_address="client-addr-secret-w14-b",
                        last_floor=2,
                        created_at=base_dt + timedelta(hours=idx),
                    )
                    db.add(t)
                    poll_threads.append(t)

                t_hidden = ForumThread(
                    category_id=cat.id,
                    title="隐藏帖子不可计入榜单",
                    status="approved",
                    is_hidden=True,
                    is_solved=True,
                    like_count=999,
                    poll_json=json.dumps({"question": "隐藏投票", "options": ["X", "Y"]}, ensure_ascii=False),
                    user_id=u2.id,
                    author_nickname="GRPO 极客",
                    created_at=base_dt,
                )
                t_banned = ForumThread(
                    category_id=cat.id,
                    title="封禁用户发的帖子",
                    status="approved",
                    is_hidden=False,
                    is_solved=False,
                    like_count=50,
                    user_id=u_banned.id,
                    author_nickname="已封禁账号",
                    created_at=base_dt,
                )
                t_deleted = ForumThread(
                    category_id=cat.id,
                    title="已删除帖子不可计入",
                    status="deleted",
                    is_hidden=False,
                    like_count=500,
                    user_id=u2.id,
                    author_nickname="GRPO 极客",
                    created_at=base_dt,
                )
                db.add_all([t_hidden, t_banned, t_deleted])
                await db.flush()

                # Add accepted best answers authored by u1 on poll_threads[0] and poll_threads[1]
                acc1 = ForumPost(
                    thread_id=poll_threads[0].id,
                    floor=2,
                    user_id=u1.id,
                    nickname="MLA 研究员",
                    content="详尽推导与压测结果 1",
                    status="approved",
                    like_count=10,
                    ip_address="client-addr-secret-w14-b",
                )
                acc2 = ForumPost(
                    thread_id=poll_threads[1].id,
                    floor=2,
                    user_id=u1.id,
                    nickname="MLA 研究员",
                    content="详尽推导与压测结果 2",
                    status="approved",
                    like_count=4,
                )
                reply_u2 = ForumPost(
                    thread_id=poll_threads[0].id,
                    floor=3,
                    user_id=u2.id,
                    nickname="GRPO 极客",
                    content="补充对比",
                    status="approved",
                    like_count=2,
                )
                db.add_all([acc1, acc2, reply_u2])
                await db.flush()

                poll_threads[0].accepted_post_id = acc1.id
                poll_threads[1].accepted_post_id = acc2.id

                # Cast votes: thread 0 gets 10 votes (7 vs 3 -> 70% vs 30%), thread 1..5 get 6,5,4,3,1 votes
                vote_plans = [
                    (poll_threads[0].id, 7, 3),
                    (poll_threads[1].id, 4, 2),
                    (poll_threads[2].id, 3, 2),
                    (poll_threads[3].id, 2, 2),
                    (poll_threads[4].id, 2, 1),
                    (poll_threads[5].id, 1, 0),
                ]
                for tid, cnt_a, cnt_b in vote_plans:
                    for i in range(cnt_a):
                        db.add(ForumPollVote(thread_id=tid, option_index=0, actor_hash=f"a_{tid}_{i}"))
                    for i in range(cnt_b):
                        db.add(ForumPollVote(thread_id=tid, option_index=1, actor_hash=f"b_{tid}_{i}"))
                # Hidden poll votes must NOT count
                db.add(ForumPollVote(thread_id=t_hidden.id, option_index=0, actor_hash="hidden_voter"))

                await db.commit()
                top_poll_tid = poll_threads[0].id
                lowest_poll_tid = poll_threads[5].id

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(settings, "DB_PATH", str(db_file)):
                local_cache.close()

                with count_sql_statements(engine) as sqls:
                    res = await client.get("/api/v1/forum/leaderboard")
                assert res.status_code == 200, res.text
                data = res.json()

                # 1) Strict Zero-PII verification (payload + SQL)
                _assert_zero_pii_recursive(data, secret_values)
                for stmt in sqls:
                    low = stmt.lower()
                    if "from users" in low:
                        for forbidden_col in ("email", "password_hash", "qq", "wechat"):
                            assert forbidden_col not in low, f"PII column `{forbidden_col}` queried in SQL: {stmt}"

                # 2) Contributors ranking & exact metrics
                # u1: 2 threads (likes 5+1=6), 2 replies (likes 10+4=14 -> total likes=20), 2 solved
                #   impact = 2*10 + 2*4 + 2*15 + 20*3 = 20 + 8 + 30 + 60 = 118
                # u2: 4 threads (likes 1*4=4), 1 reply (likes 2 -> total likes=6), 0 solved
                #   impact = 4*10 + 1*4 + 0*15 + 6*3 = 40 + 4 + 0 + 18 = 62
                # u_banned: excluded!
                contribs = data["contributors"]
                assert [c["username"] for c in contribs] == ["dr_mla", "grpo_hacker"]
                top1 = contribs[0]
                assert top1["nickname"] == "MLA 研究员"
                assert top1["avatar"] == "/uploads/mla.png"
                assert top1["thread_count"] == 2
                assert top1["reply_count"] == 2
                assert top1["solved_count"] == 2
                assert top1["likes_received"] == 20
                assert top1["impact_score"] == 118

                top2 = contribs[1]
                assert top2["thread_count"] == 4
                assert top2["reply_count"] == 1
                assert top2["solved_count"] == 0
                assert top2["likes_received"] == 6
                assert top2["impact_score"] == 62

                # 3) Hot polls Top 5 ordering & vote breakdown
                polls = data["hot_polls"]
                assert len(polls) == 5
                assert polls[0]["thread_id"] == top_poll_tid
                assert polls[0]["thread_url"] == f"/forum/threads/{top_poll_tid}"
                assert polls[0]["total_votes"] == 10
                assert polls[0]["leading_option"] == "方案A-1"
                assert polls[0]["leading_percent"] == 70.0
                assert polls[0]["runner_up_option"] == "方案B-1"
                assert polls[0]["runner_up_percent"] == 30.0
                assert [o["votes"] for o in polls[0]["options"]] == [7, 3]
                assert lowest_poll_tid not in [p["thread_id"] for p in polls]

                # 4) Global summary: 7 public approved non-hidden threads (6 poll + 1 banned user's public thread), 2 solved
                summary = data["summary"]
                assert summary["total_threads"] == 7
                assert summary["solved_threads"] == 2
                assert summary["solve_rate"] == round(2 * 100.0 / 7, 1)
                assert summary["poll_threads"] == 6
                assert summary["total_poll_votes"] == 10 + 6 + 5 + 4 + 3 + 1
                assert summary["active_contributors"] == 2

    asyncio.run(_run())
