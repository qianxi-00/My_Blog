"""DevLog v5 Backend Verification Suite:
Prompt Workbench (search/sort/public-stats), Streaming Lab & Prompt Optimizer (SSE),
Unified BM25 Search (/api/v1/search: sag2_fts5 + db_fallback), and Forum Public Cache & Index.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Tuple
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.database import Base, _COMPOSITE_INDEXES, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article
from app.models.forum import ForumCategory, ForumPost, ForumThread
from app.models.hot_topic import HotTopic
from app.models.prompt import Prompt
from app.models.stats import DailyStat
from app.models.user import User
from app.services.sag2 import sag2_indexer


def _parse_sse(raw_body: str) -> List[Tuple[str, Dict[str, Any]]]:
    events: List[Tuple[str, Dict[str, Any]]] = []
    event_name = ""
    data_lines: List[str] = []
    for raw_line in raw_body.splitlines():
        line = raw_line.rstrip("\r")
        if line.startswith("event:"):
            event_name = line[6:].strip()
        elif line.startswith("data:"):
            data_lines.append(line[5:].strip())
        elif line == "":
            if event_name and data_lines:
                payload_str = "\n".join(data_lines)
                try:
                    payload = json.loads(payload_str)
                except json.JSONDecodeError:
                    payload = {"raw": payload_str}
                events.append((event_name, payload))
            event_name = ""
            data_lines = []
    if event_name and data_lines:
        payload_str = "\n".join(data_lines)
        try:
            payload = json.loads(payload_str)
        except json.JSONDecodeError:
            payload = {"raw": payload_str}
        events.append((event_name, payload))
    return events


@asynccontextmanager
async def _isolated_v5_env(tmp_path: Path, sag2_dir: Path | None = None):
    db_file = tmp_path / "blog_v5_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def override_get_db():
        async with session_maker() as session:
            yield session

    RATELIMIT_BUCKETS.clear()
    local_cache.clear()
    app.dependency_overrides[get_db] = override_get_db

    env_patch: Dict[str, str] = {}
    if sag2_dir is not None:
        env_patch["SAG2_DATA_DIR"] = str(sag2_dir)

    try:
        with patch.dict(os.environ, env_patch, clear=False):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                yield client, session_maker, db_file
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.clear()
        await engine.dispose()


async def _seed_users(session_maker) -> Dict[str, Any]:
    async with session_maker() as db:
        pw = await get_password_hash("StrongPass!123")
        admin = User(
            username="admin_v5",
            email="admin_v5@example.com",
            password_hash=pw,
            display_name="站长",
            role="super_admin",
            status="active",
            email_verified=True,
        )
        alice = User(
            username="alice_v5",
            email="alice_v5@example.com",
            password_hash=pw,
            display_name="Alice",
            role="user",
            status="active",
            email_verified=True,
        )
        db.add_all([admin, alice])
        await db.commit()
        await db.refresh(admin)
        await db.refresh(alice)

    return {
        "admin": admin,
        "alice": alice,
        "admin_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(admin.id)})}"},
        "alice_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(alice.id)})}"},
    }


# ---------------------------------------------------------------------------
# 1. Prompts: search, sort, public-stats, cache & SAG2 sync hook
# ---------------------------------------------------------------------------


def test_prompts_search_sort_public_stats_and_sag2_hook(tmp_path: Path):
    async def _run():
        async with _isolated_v5_env(tmp_path, sag2_dir=tmp_path / "no_sag2") as (client, session_maker, _db):
            users = await _seed_users(session_maker)
            now = datetime.utcnow()

            async with session_maker() as db:
                p1 = Prompt(
                    title="FastAPI 架构评审专家",
                    description="针对 Python 异步后端做性能与安全审查",
                    content="请评审以下 【模块名称】 的异步代码。",
                    category="Dev",
                    status="approved",
                    use_count=120,
                    like_count=10,
                    created_at=now - timedelta(days=3),
                )
                p2 = Prompt(
                    title="DeepSeek 论文精读助手",
                    description="提取核心公式与消融实验结论",
                    content="帮我拆解这篇 KV-Cache 论文的关键创新点。",
                    category="Academic",
                    status="approved",
                    use_count=40,
                    like_count=88,
                    created_at=now - timedelta(days=2),
                )
                p3 = Prompt(
                    title="技术博客结构化润色",
                    description="Linear 风格高密度技术文章改写",
                    content="将 {{draft}} 改写为清晰的工程文章，包含 fastapi 案例。",
                    category="Writing",
                    status="approved",
                    use_count=15,
                    like_count=5,
                    created_at=now - timedelta(hours=1),
                )
                p_pending = Prompt(
                    title="未审核 FastAPI 内部草稿",
                    description="不应出现在公开列表与统计中",
                    content="pending draft",
                    category="Dev",
                    status="pending",
                    use_count=999,
                    like_count=999,
                    created_at=now,
                )
                db.add_all([p1, p2, p3, p_pending])
                await db.commit()

            # Sort: popular (default) -> p1, p2, p3
            r_pop = await client.get("/api/v1/prompts?sort=popular&page_size=10")
            assert r_pop.status_code == 200, r_pop.text
            assert [x["title"] for x in r_pop.json()["data"]] == [
                "FastAPI 架构评审专家",
                "DeepSeek 论文精读助手",
                "技术博客结构化润色",
            ]
            assert "ETag" in r_pop.headers

            # Sort: likes -> p2, p1, p3 (must NOT collide with popular cache!)
            r_likes = await client.get("/api/v1/prompts?sort=likes&page_size=10")
            assert r_likes.status_code == 200
            assert [x["title"] for x in r_likes.json()["data"]] == [
                "DeepSeek 论文精读助手",
                "FastAPI 架构评审专家",
                "技术博客结构化润色",
            ]

            # Sort: latest -> p3, p2, p1
            r_latest = await client.get("/api/v1/prompts?sort=latest&page_size=10")
            assert r_latest.status_code == 200
            assert [x["title"] for x in r_latest.json()["data"]] == [
                "技术博客结构化润色",
                "DeepSeek 论文精读助手",
                "FastAPI 架构评审专家",
            ]

            # Case-insensitive search across title/description/content (bypasses cache)
            r_s1 = await client.get("/api/v1/prompts?search=fastapi")
            assert r_s1.status_code == 200
            titles_s1 = {x["title"] for x in r_s1.json()["data"]}
            assert titles_s1 == {"FastAPI 架构评审专家", "技术博客结构化润色"}
            assert r_s1.json()["total"] == 2

            r_s2 = await client.get("/api/v1/prompts?search=kv-cache")
            assert r_s2.status_code == 200
            assert [x["title"] for x in r_s2.json()["data"]] == ["DeepSeek 论文精读助手"]

            # Public stats: only approved prompts, 120s cache + 304 ETag
            r_stats = await client.get("/api/v1/prompts/public-stats")
            assert r_stats.status_code == 200, r_stats.text
            assert "max-age=120" in r_stats.headers.get("cache-control", "")
            etag = r_stats.headers["etag"]
            stats = r_stats.json()
            assert stats["total"] == 3
            assert stats["total_uses"] == 175
            assert stats["total_likes"] == 103
            cat_map = {c["name"]: c["count"] for c in stats["categories"]}
            assert cat_map == {"Dev": 1, "Academic": 1, "Writing": 1}

            r_stats_304 = await client.get(
                "/api/v1/prompts/public-stats",
                headers={"If-None-Match": etag},
            )
            assert r_stats_304.status_code == 304

            # Mutation triggers cache invalidation and _schedule_prompt_sag2_sync
            sync_calls: List[int] = []
            with patch(
                "app.api.v1.prompts._schedule_prompt_sag2_sync",
                side_effect=lambda pid: sync_calls.append(pid),
            ):
                r_create = await client.post(
                    "/api/v1/prompts",
                    headers=users["admin_headers"],
                    json={
                        "title": "Agent 工具调用约束模板",
                        "description": "只读安全约束",
                        "content": "你是一个只读研究助手。",
                        "category": "Dev",
                    },
                )
                assert r_create.status_code == 200, r_create.text
                created_id = r_create.json()["id"]
                assert created_id in sync_calls

            r_stats_after = await client.get("/api/v1/prompts/public-stats")
            assert r_stats_after.status_code == 200
            assert r_stats_after.json()["total"] == 4

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 2. Prompt Lab & Prompt Optimize SSE Streaming (mocked Magpie stream)
# ---------------------------------------------------------------------------


def test_prompt_lab_and_optimize_sse_streams(tmp_path: Path):
    captured_calls: List[Dict[str, Any]] = []

    class _FakeStream:
        def __init__(self, chunks: List[Any]):
            self._chunks = chunks

        def __aiter__(self):
            async def _gen():
                for c in self._chunks:
                    yield c

            return _gen()

    class _FakeCompletions:
        async def create(self, **kwargs):
            captured_calls.append(kwargs)
            thinking_on = (kwargs.get("extra_body") or {}).get("thinking", {}).get("type") == "enabled"
            chunks: List[Any] = []
            if thinking_on:
                chunks.append(
                    SimpleNamespace(
                        choices=[SimpleNamespace(delta=SimpleNamespace(reasoning_content="先拆解任务目标。", content=None))],
                        usage=None,
                    )
                )
            chunks.append(
                SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(reasoning_content=None, content="### 诊断要点\n"))],
                    usage=None,
                )
            )
            chunks.append(
                SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(reasoning_content=None, content="- 补充角色与输出格式"))],
                    usage=None,
                )
            )
            chunks.append(
                SimpleNamespace(
                    choices=[],
                    usage=SimpleNamespace(
                        prompt_tokens=42,
                        completion_tokens=18,
                        total_tokens=60,
                        completion_tokens_details=SimpleNamespace(reasoning_tokens=6 if thinking_on else 0),
                    ),
                )
            )
            return _FakeStream(chunks)

    class _FakeClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=_FakeCompletions())

    fake_endpoint = SimpleNamespace(
        provider="magpie",
        base_url="http://magpie:3425/v1",
        api_key="test-key",
        model_id="group/blog-main",
        ref="group/blog-main",
        client=lambda **_kw: _FakeClient(),
    )

    async def _run():
        async with _isolated_v5_env(tmp_path) as (client, session_maker, _db):
            with patch("app.api.v1.chat.resolve_model_endpoints", return_value=[fake_endpoint]):
                # 1) prompt-lab/stream with variable interpolation + thinking enabled
                r_lab = await client.post(
                    "/api/v1/chat/prompt-lab/stream",
                    json={
                        "prompt": "请用 {{lang}} 解释 【概念】，并参考 [文档](https://example.com)。",
                        "input_text": "面向工程团队",
                        "variables": {"lang": "中文", "概念": "BM25 倒排索引"},
                        "enable_thinking": True,
                        "temperature": 0.4,
                        "max_tokens": 1200,
                    },
                )
                assert r_lab.status_code == 200, r_lab.text
                assert "text/event-stream" in r_lab.headers.get("content-type", "")
                events = _parse_sse(r_lab.text)
                event_names = [e[0] for e in events]
                assert "reasoning" in event_names
                assert "text" in event_names
                assert "usage" in event_names
                assert event_names[-1] == "done"

                # Verify variable interpolation & extra_body thinking flag
                lab_call = captured_calls[0]
                assert lab_call["model"] == "group/blog-main"
                assert lab_call["extra_body"] == {"thinking": {"type": "enabled"}}
                sent_user_msg = lab_call["messages"][0]["content"]
                assert "请用 中文 解释 BM25 倒排索引" in sent_user_msg
                assert "[文档](https://example.com)" in sent_user_msg
                assert "面向工程团队" in sent_user_msg

                usage_evt = next(d for name, d in events if name == "usage")
                assert usage_evt["prompt_tokens"] == 42
                assert usage_evt["completion_tokens"] == 18
                assert usage_evt["reasoning_tokens"] == 6
                assert usage_evt["total_tokens"] == 60
                assert usage_evt["estimated"] is False

                # 2) prompt-optimize/stream
                r_opt = await client.post(
                    "/api/v1/chat/prompt-optimize/stream",
                    json={
                        "prompt": "帮我写代码",
                        "goal": "agent",
                        "context": "只读知识库问答场景",
                    },
                )
                assert r_opt.status_code == 200, r_opt.text
                opt_events = _parse_sse(r_opt.text)
                opt_names = [e[0] for e in opt_events]
                assert "text" in opt_names
                assert "usage" in opt_names
                assert opt_names[-1] == "done"

                opt_call = captured_calls[1]
                assert opt_call["extra_body"] == {"thinking": {"type": "disabled"}}
                assert opt_call["messages"][0]["role"] == "system"
                assert "诊断要点" in opt_call["messages"][0]["content"]
                assert "优化后 Prompt 模板" in opt_call["messages"][0]["content"]
                assert "推荐变量位" in opt_call["messages"][0]["content"]
                assert "只读知识库问答场景" in opt_call["messages"][1]["content"]

            # Both calls recorded in DailyStat.ai_api_calls
            async with session_maker() as db:
                rows = (await db.execute(select(DailyStat))).scalars().all()
                assert sum(int(r.ai_api_calls or 0) for r in rows) == 2

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 3. Unified Search: GET /api/v1/search (both sag2_fts5 and db_fallback)
# ---------------------------------------------------------------------------


def test_unified_search_sag2_fts5_and_db_fallback(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_volume"

    async def _run():
        async with _isolated_v5_env(tmp_path, sag2_dir=sag2_dir) as (client, session_maker, db_file):
            users = await _seed_users(session_maker)
            admin = users["admin"]
            now = datetime.utcnow()

            async with session_maker() as db:
                cat = ForumCategory(name="技术交流", slug="tech", sort_order=1, is_active=True)
                db.add(cat)
                await db.flush()

                art = Article(
                    title="DeepSeek MLA 与 KV-Cache 显存压缩实战",
                    slug="deepseek-mla-kv-cache",
                    summary="详解 Multi-Head Latent Attention 如何压缩 KV-Cache",
                    content_md="## 核心原理\nDeepSeek MLA 架构将 KV-Cache 压缩至原始体积的 10% 以下。\n\n## 工程压测\n重复段落测试去重：DeepSeek MLA 吞吐提升 3.2x。",
                    category="AI基础设施",
                    author_id=admin.id,
                    status="published",
                    published_at=now,
                )
                hot = HotTopic(
                    topic_date=date.today(),
                    title="DeepSeek V4.1 推理引擎深度解析",
                    slug="deepseek-v41-engine",
                    summary="全面剖析 DeepSeek V4.1 的稀疏注意力与算子融合",
                    analysis_md="DeepSeek V4.1 在长上下文场景中表现优异，显著降低 KV-Cache 占用。",
                    heat_score=96.5,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="推理优化",
                    published_at=now,
                )
                prm = Prompt(
                    title="DeepSeek 代码架构审查模板",
                    description="专为 DeepSeek 模型调优的代码评审提示词",
                    content="请审查以下 DeepSeek 推理代码并输出优化清单。",
                    category="Dev",
                    status="approved",
                    use_count=55,
                    like_count=12,
                )
                th = ForumThread(
                    category_id=cat.id,
                    title="DeepSeek 本地部署量化踩坑记录",
                    status="approved",
                    is_hidden=False,
                    reply_count=3,
                    last_post_at=now,
                    last_floor=1,
                    user_id=admin.id,
                    author_nickname="站长",
                )
                db.add_all([art, hot, prm, th])
                await db.flush()
                db.add(
                    ForumPost(
                        thread_id=th.id,
                        floor=1,
                        user_id=admin.id,
                        nickname="站长",
                        content="在单卡 24G 上跑 DeepSeek FP8 量化的实测心得。",
                        status="approved",
                    )
                )
                await db.commit()

            # A) Before sag2_corpus.db exists -> db_fallback path
            r_fb = await client.get("/api/v1/search?q=DeepSeek&types=article,hotspot,prompt,forum&limit=5")
            assert r_fb.status_code == 200, r_fb.text
            assert "max-age=30" in r_fb.headers.get("cache-control", "")
            fb = r_fb.json()
            assert fb["engine"] == "db_fallback"
            assert fb["query"] == "DeepSeek"
            assert isinstance(fb["took_ms"], (int, float))
            assert len(fb["articles"]) == 1
            assert len(fb["hotspots"]) == 1
            assert len(fb["prompts"]) == 1
            assert len(fb["threads"]) == 1
            assert fb["articles"][0]["url"] == "/articles/deepseek-mla-kv-cache"
            assert fb["hotspots"][0]["url"].startswith("/hotspots/")
            assert fb["prompts"][0]["url"].startswith("/prompts/")
            assert fb["threads"][0]["url"].startswith("/forum/threads/")

            # B) Build real read-only sag2_corpus.db -> sag2_fts5 path!
            sag2_indexer.rebuild_sag2_corpus(source_db_path=db_file, data_dir=sag2_dir)
            local_cache.clear()

            r_fts = await client.get("/api/v1/search?q=DeepSeek&types=article,hotspot,prompt,forum&limit=5")
            assert r_fts.status_code == 200, r_fts.text
            fts = r_fts.json()
            assert fts["engine"] == "sag2_fts5"
            assert len(fts["articles"]) == 1
            assert len(fts["hotspots"]) == 1
            assert len(fts["prompts"]) == 1
            assert len(fts["threads"]) == 1
            # Verify snippet preview and deduplication
            assert "DeepSeek" in fts["articles"][0]["snippet"] or "MLA" in fts["articles"][0]["snippet"]
            assert fts["hotspots"][0]["heat_score"] == 96.5
            assert fts["threads"][0]["reply_count"] == 3

            # Verify ETag / 304 Not Modified on /api/v1/search
            etag = r_fts.headers["etag"]
            r_304 = await client.get(
                "/api/v1/search?q=DeepSeek&types=article,hotspot,prompt,forum&limit=5",
                headers={"If-None-Match": etag},
            )
            assert r_304.status_code == 304

            # Verify types filter restricts returned domains
            r_only_prompt = await client.get("/api/v1/search?q=DeepSeek&types=prompt&limit=5")
            assert r_only_prompt.status_code == 200
            only_p = r_only_prompt.json()
            assert only_p["engine"] == "sag2_fts5"
            assert len(only_p["prompts"]) == 1
            assert only_p["articles"] == []
            assert only_p["hotspots"] == []
            assert only_p["threads"] == []

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 4. Forum Public Cache (30s threads / 120s categories), Invalidation & Index
# ---------------------------------------------------------------------------


def test_forum_public_cache_invalidation_and_composite_index(tmp_path: Path):
    # Verify composite index definition in database.py
    idx_names = {item[0]: (item[1], item[2]) for item in _COMPOSITE_INDEXES}
    assert "ix_forum_threads_public_list" in idx_names
    tbl, cols = idx_names["ix_forum_threads_public_list"]
    assert tbl == "forum_threads"
    for col in ("status", "is_hidden", "is_pinned", "last_post_at"):
        assert col in cols

    async def _run():
        async with _isolated_v5_env(tmp_path) as (client, session_maker, db_file):
            # Verify DDL creates valid SQLite index without error
            conn = sqlite3.connect(str(db_file))
            try:
                conn.execute(f"CREATE INDEX IF NOT EXISTS ix_forum_threads_public_list ON {tbl} ({cols})")
                idx_rows = conn.execute("PRAGMA index_info('ix_forum_threads_public_list')").fetchall()
                assert [r[2] for r in idx_rows] == ["status", "is_hidden", "is_pinned", "last_post_at"]
            finally:
                conn.close()

            users = await _seed_users(session_maker)
            async with session_maker() as db:
                cat = ForumCategory(name="问答区", slug="qa", sort_order=1, is_active=True)
                db.add(cat)
                await db.commit()
                await db.refresh(cat)
                cat_id = cat.id

            # 1) list_categories -> 120s public cache + ETag 304
            r_cat1 = await client.get("/api/v1/forum/categories")
            assert r_cat1.status_code == 200, r_cat1.text
            assert "max-age=120" in r_cat1.headers.get("cache-control", "")
            cat_etag = r_cat1.headers["etag"]
            assert r_cat1.json()[0]["thread_count"] == 0

            r_cat_304 = await client.get("/api/v1/forum/categories", headers={"If-None-Match": cat_etag})
            assert r_cat_304.status_code == 304

            # 2) list_threads unauthenticated without q -> 30s public cache + ETag 304
            r_th1 = await client.get("/api/v1/forum/threads")
            assert r_th1.status_code == 200
            assert "max-age=30" in r_th1.headers.get("cache-control", "")
            th_etag = r_th1.headers["etag"]
            assert r_th1.json()["total"] == 0

            r_th_304 = await client.get("/api/v1/forum/threads", headers={"If-None-Match": th_etag})
            assert r_th_304.status_code == 304

            # 3) Authenticated request bypasses public cache (no public Cache-Control)
            r_auth = await client.get("/api/v1/forum/threads", headers=users["alice_headers"])
            assert r_auth.status_code == 200
            assert "public" not in r_auth.headers.get("cache-control", "")

            # 4) Query with `q` bypasses public cache
            r_q = await client.get("/api/v1/forum/threads?q=缓存")
            assert r_q.status_code == 200
            assert "public" not in r_q.headers.get("cache-control", "")

            # 5) Creating a thread invalidates forum:* caches and calls _schedule_forum_sag2_sync
            forum_syncs: List[int] = []
            with patch(
                "app.api.v1.forum._schedule_forum_sag2_sync",
                side_effect=lambda tid: forum_syncs.append(tid),
            ):
                r_create = await client.post(
                    "/api/v1/forum/threads",
                    headers=users["alice_headers"],
                    json={
                        "category_id": cat_id,
                        "title": "如何验证论坛公共缓存失效",
                        "content": "发帖后应当立即失效 forum:* 缓存并触发增量同步。",
                    },
                )
                assert r_create.status_code == 201, r_create.text
                tid = r_create.json()["id"]
                assert tid in forum_syncs

                # Immediately reflected in unauthenticated list_threads & list_categories!
                r_th2 = await client.get("/api/v1/forum/threads")
                assert r_th2.status_code == 200
                assert r_th2.json()["total"] == 1
                assert r_th2.json()["data"][0]["title"] == "如何验证论坛公共缓存失效"

                r_cat2 = await client.get("/api/v1/forum/categories")
                assert r_cat2.status_code == 200
                assert r_cat2.json()[0]["thread_count"] == 1

                # Reply invalidates cache and bumps reply_count
                r_reply = await client.post(
                    f"/api/v1/forum/threads/{tid}/posts",
                    headers=users["admin_headers"],
                    json={"content": "这是站长回复，用于验收缓存失效。"},
                )
                assert r_reply.status_code == 201, r_reply.text
                reply_id = r_reply.json()["id"]

                r_th3 = await client.get("/api/v1/forum/threads")
                assert r_th3.json()["data"][0]["reply_count"] == 1

                # Like & accept-post invalidate cache
                r_like = await client.post(f"/api/v1/forum/threads/{tid}/like", headers=users["admin_headers"])
                assert r_like.status_code == 200
                r_accept = await client.post(
                    f"/api/v1/forum/threads/{tid}/accept-post",
                    headers=users["alice_headers"],
                    json={"post_id": reply_id},
                )
                assert r_accept.status_code == 200

                r_th4 = await client.get("/api/v1/forum/threads")
                assert r_th4.json()["data"][0]["like_count"] == 1
                assert r_th4.json()["data"][0]["is_solved"] is True

                # Hide thread invalidates cache and hides it from public list
                r_hide = await client.put(
                    f"/api/v1/forum/threads/{tid}/hide",
                    headers=users["admin_headers"],
                    json={"is_hidden": True},
                )
                assert r_hide.status_code == 200
                r_th5 = await client.get("/api/v1/forum/threads")
                assert r_th5.json()["total"] == 0

    asyncio.run(_run())
