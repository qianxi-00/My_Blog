"""Wave 6 Paper Copilot Backend Test Suite:
POST /api/v1/chat/paper-critic/stream

Verifies:
1. All 4 engineering lenses (mechanism / reviewer2 / deslop / blueprint) + thinking toggle SSE streaming.
2. 100% physical read-only contract: ZERO DB writes (DailyStat / ChatSession / ChatMessage untouched).
3. Published-only article_id / hotspot_id read-only lookup (with ArticleBody / HotTopicBody) & 404 on drafts/hidden.
4. SSRF & input validation hard redlines (extra url field -> 422, bare URL content -> 422, >12,000 chars -> 422, dual IDs -> 422).
5. _LAB_LIMIT sliding-window rate limiting (429 after 10 requests/60s).
"""

from __future__ import annotations

import asyncio
import json
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Tuple
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import Base, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import get_password_hash
from app.main import app
from app.models.article import Article, ArticleBody
from app.models.chat import ChatMessage, ChatSession
from app.models.hot_topic import HotTopic, HotTopicBody
from app.models.stats import DailyStat
from app.models.user import User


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
async def _isolated_env(tmp_path: Path):
    db_file = tmp_path / "wave6_paper_critic_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def override_get_db():
        async with session_maker() as session:
            yield session

    RATELIMIT_BUCKETS.clear()
    app.dependency_overrides[get_db] = override_get_db
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, session_maker
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        await engine.dispose()


def _make_fake_magpie(captured_calls: List[Dict[str, Any]]):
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
                        choices=[
                            SimpleNamespace(
                                delta=SimpleNamespace(reasoning_content="先核对复杂度与隐含假设。", content=None)
                            )
                        ],
                        usage=None,
                    )
                )
            chunks.append(
                SimpleNamespace(
                    choices=[
                        SimpleNamespace(
                            delta=SimpleNamespace(
                                reasoning_content=None,
                                content="### 拆解结果\n```python\nprint(1 + 1)\n```\n",
                            )
                        )
                    ],
                    usage=None,
                )
            )
            chunks.append(
                SimpleNamespace(
                    choices=[],
                    usage=SimpleNamespace(
                        prompt_tokens=120,
                        completion_tokens=45,
                        total_tokens=165,
                        completion_tokens_details=SimpleNamespace(reasoning_tokens=10 if thinking_on else 0),
                    ),
                )
            )
            return _FakeStream(chunks)

    class _FakeClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=_FakeCompletions())

    return SimpleNamespace(
        provider="magpie",
        base_url="http://magpie:3425/v1",
        api_key="test-key",
        model_id="group/blog-main",
        ref="group/blog-main",
        client=lambda **_kw: _FakeClient(),
    )


def test_paper_critic_four_lenses_and_zero_db_writes(tmp_path: Path):
    captured: List[Dict[str, Any]] = []
    fake_ep = _make_fake_magpie(captured)

    async def _run():
        async with _isolated_env(tmp_path) as (client, session_maker):
            with patch("app.api.v1.chat.resolve_model_endpoints", return_value=[fake_ep]):
                for idx, lens in enumerate(("mechanism", "reviewer2", "deslop", "blueprint")):
                    enable_thinking = idx % 2 == 0
                    resp = await client.post(
                        "/api/v1/chat/paper-critic/stream",
                        json={
                            "title": "FlashSparse Block Attention",
                            "content": "Given query Q and block-sparse KV cache, HBM traffic drops by 68%.",
                            "lens": lens,
                            "enable_thinking": enable_thinking,
                            "temperature": 0.3,
                            "max_tokens": 1800,
                        },
                    )
                    assert resp.status_code == 200, resp.text
                    assert "text/event-stream" in resp.headers.get("content-type", "")
                    events = _parse_sse(resp.text)
                    names = [e[0] for e in events]
                    assert names[0] == "meta"
                    assert "text" in names
                    assert "usage" in names
                    assert names[-1] == "done"
                    if enable_thinking:
                        assert "reasoning" in names
                    else:
                        assert "reasoning" not in names

                    meta = events[0][1]
                    assert meta["lens"] == lens
                    assert meta["source_type"] == "paste"
                    assert meta["readonly"] is True

            # Verify system prompts differ per lens and thinking flag forwarded
            assert len(captured) == 4
            assert "隐含数学假设" in captured[0]["messages"][0]["content"]
            assert captured[0]["extra_body"] == {"thinking": {"type": "enabled"}}
            assert "Reviewer #2" in captured[1]["messages"][0]["content"]
            assert captured[1]["extra_body"] == {"thinking": {"type": "disabled"}}
            assert "反 AI Slop" in captured[2]["messages"][0]["content"]
            assert "Pyodide" in captured[3]["messages"][0]["content"]

            # 100% physical read-only invariant: ZERO writes to DailyStat / ChatSession / ChatMessage
            async with session_maker() as db:
                assert (await db.execute(select(DailyStat))).scalars().all() == []
                assert (await db.execute(select(ChatSession))).scalars().all() == []
                assert (await db.execute(select(ChatMessage))).scalars().all() == []

    asyncio.run(_run())


def test_paper_critic_reads_published_article_and_hotspot_only(tmp_path: Path):
    captured: List[Dict[str, Any]] = []
    fake_ep = _make_fake_magpie(captured)

    async def _run():
        async with _isolated_env(tmp_path) as (client, session_maker):
            async with session_maker() as db:
                pw = await get_password_hash("StrongPass!123")
                author = User(
                    username="author_w6",
                    email="author_w6@example.com",
                    password_hash=pw,
                    display_name="Author",
                    role="admin",
                    status="active",
                    email_verified=True,
                )
                db.add(author)
                await db.flush()

                pub_article = Article(
                    title="PagedAttention 显存管理实录",
                    slug="paged-attention-w6",
                    content_md="fallback article content",
                    author_id=author.id,
                    status="published",
                    published_at=datetime.utcnow(),
                )
                draft_article = Article(
                    title="未发布内部草稿",
                    slug="draft-article-w6",
                    content_md="TOP SECRET DRAFT",
                    author_id=author.id,
                    status="draft",
                )
                db.add_all([pub_article, draft_article])
                await db.flush()

                db.add(
                    ArticleBody(
                        article_id=pub_article.id,
                        content_md="PagedAttention cuts KV fragmentation below 4% via block tables.",
                    )
                )

                pub_hot = HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="DeepSeek MLA 低秩键值压缩拆解",
                    slug="deepseek-mla-w6",
                    analysis_md="fallback hotspot",
                    status="published",
                    published_at=datetime.utcnow(),
                )
                hidden_hot = HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="隐藏热点草稿",
                    slug="hidden-hot-w6",
                    analysis_md="HIDDEN SECRET",
                    status="hidden",
                )
                db.add_all([pub_hot, hidden_hot])
                await db.flush()

                db.add(
                    HotTopicBody(
                        topic_id=pub_hot.id,
                        analysis_md="MLA compresses KV cache into latent c_KV of rank d_c = 512.",
                    )
                )
                await db.commit()

                pub_art_id = pub_article.id
                draft_art_id = draft_article.id
                pub_hot_id = pub_hot.id
                hidden_hot_id = hidden_hot.id

            with patch("app.api.v1.chat.resolve_model_endpoints", return_value=[fake_ep]):
                # Published article -> 200 and reads ArticleBody
                r1 = await client.post(
                    "/api/v1/chat/paper-critic/stream",
                    json={"article_id": pub_art_id, "lens": "mechanism"},
                )
                assert r1.status_code == 200, r1.text
                e1 = _parse_sse(r1.text)
                assert e1[0][1]["source_type"] == "article"
                assert "PagedAttention cuts KV fragmentation below 4%" in captured[0]["messages"][1]["content"]

                # Published hotspot -> 200 and reads HotTopicBody
                r2 = await client.post(
                    "/api/v1/chat/paper-critic/stream",
                    json={"hotspot_id": pub_hot_id, "lens": "reviewer2"},
                )
                assert r2.status_code == 200, r2.text
                e2 = _parse_sse(r2.text)
                assert e2[0][1]["source_type"] == "hotspot"
                assert "rank d_c = 512" in captured[1]["messages"][1]["content"]

                # Draft article & hidden hotspot -> 404 (never leak unpublished content)
                r_draft = await client.post(
                    "/api/v1/chat/paper-critic/stream",
                    json={"article_id": draft_art_id, "lens": "mechanism"},
                )
                assert r_draft.status_code == 404

                r_hidden = await client.post(
                    "/api/v1/chat/paper-critic/stream",
                    json={"hotspot_id": hidden_hot_id, "lens": "mechanism"},
                )
                assert r_hidden.status_code == 404

    asyncio.run(_run())


def test_paper_critic_ssrf_validation_and_rate_limit(tmp_path: Path):
    captured: List[Dict[str, Any]] = []
    fake_ep = _make_fake_magpie(captured)

    async def _run():
        async with _isolated_env(tmp_path) as (client, _sm):
            # 1) Reject arbitrary URL field (extra="forbid")
            r_extra = await client.post(
                "/api/v1/chat/paper-critic/stream",
                json={
                    "content": "Valid text",
                    "url": "http://169.254.169.254/latest/meta-data/",
                    "lens": "mechanism",
                },
            )
            assert r_extra.status_code == 422

            # 2) Reject bare external URL pasted as content
            for bad_url in (
                "https://arxiv.org/abs/2501.00001",
                "http://127.0.0.1:8000/health",
                "http://169.254.169.254/latest/meta-data/",
            ):
                r_url = await client.post(
                    "/api/v1/chat/paper-critic/stream",
                    json={"content": bad_url, "lens": "mechanism"},
                )
                assert r_url.status_code == 422, f"Should reject bare URL: {bad_url}"

            # 3) Reject > 12,000 chars
            r_long = await client.post(
                "/api/v1/chat/paper-critic/stream",
                json={"content": "a" * 12001, "lens": "deslop"},
            )
            assert r_long.status_code == 422

            # 4) Reject empty body without IDs & dual IDs
            r_empty = await client.post(
                "/api/v1/chat/paper-critic/stream",
                json={"lens": "mechanism"},
            )
            assert r_empty.status_code == 422

            r_both = await client.post(
                "/api/v1/chat/paper-critic/stream",
                json={"article_id": 1, "hotspot_id": 2, "lens": "mechanism"},
            )
            assert r_both.status_code == 422

            # 5) Rate limit: _LAB_LIMIT is 10 requests per 60s
            RATELIMIT_BUCKETS.clear()
            with patch("app.api.v1.chat.resolve_model_endpoints", return_value=[fake_ep]):
                for i in range(10):
                    r_ok = await client.post(
                        "/api/v1/chat/paper-critic/stream",
                        json={"content": f"Draft #{i} with O(N) complexity.", "lens": "mechanism"},
                    )
                    assert r_ok.status_code == 200, f"Request {i+1} unexpectedly failed: {r_ok.text}"

                r_429 = await client.post(
                    "/api/v1/chat/paper-critic/stream",
                    json={"content": "11th request should be rate limited", "lens": "mechanism"},
                )
                assert r_429.status_code == 429

    asyncio.run(_run())
