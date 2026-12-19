"""Wave 14 Unified Search Weak ETag 304, Adversarial FTS5/XSS Hardening & SAG2 Read-Only Contracts.

Covers:
1. Adversarial FTS5 syntax injection matrix (>= 15 malformed queries: unclosed quotes,
   NEAR/OR/AND NOT/column syntax, NUL/control bytes, pure punctuation / SQL LIKE
   wildcards, long mixed CJK/English, over-length 422) -> 100% HTTP 200/422, zero 500.
2. XSS corpus injection defense across all 4 domains (article/hotspot/prompt/forum) on
   both `sag2_fts5` and `db_fallback`: snippets only allow safe `<mark>...</mark>`
   highlighting; all original HTML tags (`<script>`, `<img onerror=...>`, `<svg>`,
   smuggled `<mark onclick=...>`) are 100% HTML-escaped.
3. Weak `ETag` (`W/"..."`) + `304 Not Modified` with 0 SQLite I/O on LRU hit,
   case/whitespace query normalization, 256-bucket LRU bound, and immediate automatic
   invalidation & ETag rotation upon `sag2_corpus.db` mutation (mtime_ns/size/change_counter).
4. Four-domain `facets` (`article`/`hotspot`/`prompt`/`forum`) distinct-document count
   consistency (`all == sum(4 domains)`, uncapped by `limit`) & `doc_type`/`types`
   filtering contracts on both `sag2_fts5` and `db_fallback`.
5. Warm/cold search latency benchmark (`< 50ms` on 5,000+ passage corpus) & strict
   read-only SQLite contract (`PRAGMA journal_mode = DELETE` preserved, zero `-wal`/`-shm`
   files created, zero corpus byte mutation, read-only connection rejects writes).

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import os
import sqlite3
import sys
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, List, Tuple
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1 import search as search_api
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import get_password_hash
from app.main import app
from app.models.article import Article
from app.models.forum import ForumCategory, ForumPost, ForumThread
from app.models.hot_topic import HotTopic
from app.models.prompt import Prompt
from app.models.user import User
from app.services.sag2 import sag2_indexer, sag2_retriever


@asynccontextmanager
async def _isolated_w14_env(tmp_path: Path, sag2_dir: Path | None = None):
    tmp_path.mkdir(parents=True, exist_ok=True)
    db_file = tmp_path / "blog_w14_search.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def override_get_db():
        async with session_maker() as session:
            yield session

    RATELIMIT_BUCKETS.clear()
    local_cache.clear()
    search_api._SEARCH_LRU_CACHE.clear()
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
        search_api._SEARCH_LRU_CACHE.clear()
        await engine.dispose()


def _assert_snippet_xss_safe(snippet: str) -> None:
    """Strict invariant: removing literal `<mark>` and `</mark>` leaves zero `<` or `>`."""
    stripped = snippet.replace("<mark>", "").replace("</mark>", "")
    assert "<" not in stripped, f"Unescaped `<` leaked in snippet: {snippet!r}"
    assert ">" not in stripped, f"Unescaped `>` leaked in snippet: {snippet!r}"
    for forbidden in ("<script", "<img", "<svg", "<iframe", "<mark ", "javascript:alert"):
        assert forbidden not in snippet.lower(), f"Forbidden XSS fragment {forbidden!r} in snippet: {snippet!r}"


def _build_benchmark_sag2_corpus(
    sag2_dir: Path,
    hotspot_count: int = 500,
    passages_per_hotspot: int = 10,
) -> Path:
    """Create a ~5,200 passage sag2_corpus.db in strict DELETE journal mode."""
    sag2_dir.mkdir(parents=True, exist_ok=True)
    dbp = sag2_dir / "sag2_corpus.db"
    conn = sqlite3.connect(str(dbp))
    conn.execute("PRAGMA journal_mode = DELETE")
    conn.executescript(
        """
        CREATE TABLE sag2_documents (
            doc_key TEXT PRIMARY KEY,
            doc_type TEXT NOT NULL,
            doc_id INTEGER NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            summary TEXT,
            category TEXT,
            topic_tag TEXT,
            heat_score REAL NOT NULL DEFAULT 0,
            comment_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE sag2_passages (
            rowid INTEGER PRIMARY KEY AUTOINCREMENT,
            passage_id TEXT UNIQUE NOT NULL,
            doc_key TEXT NOT NULL,
            doc_type TEXT NOT NULL,
            doc_id INTEGER NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            heading TEXT NOT NULL DEFAULT '',
            chunk_index INTEGER NOT NULL DEFAULT 0,
            category TEXT,
            topic_tag TEXT,
            published_at TEXT,
            body TEXT NOT NULL,
            is_comment INTEGER NOT NULL DEFAULT 0,
            body_tok TEXT NOT NULL
        );
        CREATE INDEX ix_sag2_passages_doc_key ON sag2_passages(doc_key);
        CREATE INDEX ix_sag2_passages_type_id ON sag2_passages(doc_type, doc_id);
        CREATE VIRTUAL TABLE sag2_passages_fts USING fts5(
            title_tok,
            heading_tok,
            body_tok,
            tokenize="unicode61 tokenchars '-_.+'"
        );
        """
    )

    hot_body = "DeepSeek MLA KV-Cache FlashAttention GRPO Agentic SAG2 benchmark " * 12
    other_body = "distributed storage transaction index compaction kernel latency " * 12

    docs: List[Tuple] = []
    passages: List[Tuple] = []
    fts_rows: List[Tuple] = []
    rid = 0

    for i in range(1, hotspot_count + 1):
        dk = f"hotspot:{i}"
        title = f"Hotspot {i} DeepSeek KV-Cache Architecture" if i % 2 == 0 else f"Hotspot {i} Kernel Note"
        docs.append((dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Summary {i}", "AI模型", "推理优化", 92.0, 2))
        for c in range(passages_per_hotspot):
            rid += 1
            body = hot_body if i % 2 == 0 else other_body
            passages.append(
                (f"{dk}:p{c}", dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Sec {c}", c, "AI模型", "推理优化", "2026-12-19", body, 0, body.lower())
            )
            fts_rows.append((rid, title.lower(), f"sec {c}", body.lower()))

    for i in range(1, 21):
        dk = f"article:{i}"
        title = f"Original Article {i} DeepSeek MLA Optimization" if i <= 8 else f"Original Article {i} Storage"
        body = hot_body if i <= 8 else other_body
        docs.append((dk, "article", i, f"art-{i}", f"/articles/art-{i}", title, f"Art summary {i}", "工程实践", "", 0.0, 3))
        for c in range(5):
            rid += 1
            passages.append(
                (f"{dk}:p{c}", dk, "article", i, f"art-{i}", f"/articles/art-{i}", title, f"Part {c}", c, "工程实践", "", "2026-12-19", body, 0, body.lower())
            )
            fts_rows.append((rid, title.lower(), f"part {c}", body.lower()))

    for i in range(1, 11):
        dk = f"prompt:{i}"
        title = f"Prompt {i} DeepSeek Reviewer" if i <= 4 else f"Prompt {i} Generic"
        body = hot_body if i <= 4 else other_body
        docs.append((dk, "prompt", i, None, f"/prompts/{i}", title, f"Prompt desc {i}", "Dev", "", 0.0, 0))
        rid += 1
        passages.append((f"{dk}:p0", dk, "prompt", i, None, f"/prompts/{i}", title, "", 0, "Dev", "", "2026-12-19", body, 0, body.lower()))
        fts_rows.append((rid, title.lower(), "", body.lower()))

    for i in range(1, 7):
        dk = f"forum:{i}"
        title = f"Forum {i} DeepSeek Deployment" if i <= 3 else f"Forum {i} General"
        body = hot_body if i <= 3 else other_body
        docs.append((dk, "forum", i, None, f"/forum/threads/{i}", title, "", "技术交流", "", 0.0, 5))
        rid += 1
        passages.append((f"{dk}:p0", dk, "forum", i, None, f"/forum/threads/{i}", title, "", 0, "技术交流", "", "2026-12-19", body, 0, body.lower()))
        fts_rows.append((rid, title.lower(), "", body.lower()))

    conn.executemany("INSERT INTO sag2_documents VALUES (?,?,?,?,?,?,?,?,?,?,?)", docs)
    conn.executemany(
        "INSERT INTO sag2_passages (passage_id,doc_key,doc_type,doc_id,slug,url,title,heading,chunk_index,category,topic_tag,published_at,body,is_comment,body_tok) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        passages,
    )
    conn.executemany("INSERT INTO sag2_passages_fts (rowid,title_tok,heading_tok,body_tok) VALUES (?,?,?,?)", fts_rows)
    conn.commit()
    conn.close()
    return dbp


async def _seed_basic_admin_and_cat(session_maker) -> Tuple[int, int]:
    async with session_maker() as db:
        pw = await get_password_hash("Wave14StrongPass!2026")
        admin = User(
            username="w14_admin",
            email="w14_admin@example.com",
            password_hash=pw,
            display_name="站长",
            role="super_admin",
            status="active",
            email_verified=True,
        )
        cat = ForumCategory(name="技术交流", slug="tech-w14", sort_order=1, is_active=True)
        db.add_all([admin, cat])
        await db.commit()
        await db.refresh(admin)
        await db.refresh(cat)
        return int(admin.id), int(cat.id)


# ---------------------------------------------------------------------------
# Test 1: Adversarial FTS5 Syntax Injection Matrix (>= 15 malformed queries)
# ---------------------------------------------------------------------------


def test_adversarial_fts5_syntax_injection_matrix_zero_500(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_adversarial"
    _build_benchmark_sag2_corpus(sag2_dir, hotspot_count=20, passages_per_hotspot=3)

    adversarial_queries_200 = [
        '"foo',
        '"""',
        '"DeepSeek',
        "NEAR(a, b)",
        "NEAR/3(DeepSeek KV-Cache)",
        "OR *",
        "AND NOT ()",
        "^foo*",
        "^DeepSeek*",
        "title_tok:DeepSeek OR body_tok:*",
        "{title_tok heading_tok} : DeepSeek",
        "NOT AND OR -DeepSeek +MLA",
        '("DeepSeek" OR "RAG"*) AND NOT (foo:bar)',
        "DeepSeek\x00RAG",
        "\x00\x01\x02\x1f",
        "\x7f\x08\x0b\x0cDeepSeek\x00",
        "%%%",
        "___",
        "!!!@@@###$$$***()[]{}",
        "DeepSeek MLA 推理优化与 KV-Cache 显存压缩分布式架构实战性能评测 " * 4,  # ~180 chars mixed CJK/EN
    ]
    assert len(adversarial_queries_200) >= 15

    overlength_query_422 = "DeepSeek 强化学习架构优化 " * 20  # > 200 chars -> FastAPI Query max_length=200 -> 422

    async def _run():
        # Phase A: With sag2_corpus.db (sag2_fts5 path + fallback)
        async with _isolated_w14_env(tmp_path, sag2_dir=sag2_dir) as (client, session_maker, _db):
            admin_id, _cat_id = await _seed_basic_admin_and_cat(session_maker)
            async with session_maker() as db:
                db.add(
                    Article(
                        title="Normal Article DeepSeek MLA",
                        slug="normal-deepseek",
                        summary="Normal summary",
                        content_md="DeepSeek MLA KV-Cache content",
                        category="工程实践",
                        author_id=admin_id,
                        status="published",
                        published_at=datetime.utcnow(),
                    )
                )
                await db.commit()

            for nasty_q in adversarial_queries_200:
                resp = await client.get("/api/v1/search", params={"q": nasty_q, "limit": 5})
                assert resp.status_code in (200, 422), f"Unexpected {resp.status_code} on {nasty_q!r}: {resp.text}"
                if resp.status_code == 200:
                    data = resp.json()
                    assert isinstance(data["facets"], dict)
                    assert set(data["facets"].keys()) == {"all", "article", "hotspot", "prompt", "forum"}
                    # Pure punctuation / LIKE wildcard / NUL-only queries MUST NOT dump all rows
                    if nasty_q in ("%%%", "___", "!!!@@@###$$$***()[]{}", "\x00\x01\x02\x1f", '"""'):
                        assert data["facets"]["all"] == 0, f"Wildcard/punctuation query {nasty_q!r} leaked rows: {data}"

            # Control-byte-laden valid query still retrieves matching DeepSeek content safely
            r_ctrl = await client.get("/api/v1/search", params={"q": "\x00DeepSeek\x1f", "limit": 5})
            assert r_ctrl.status_code == 200
            d_ctrl = r_ctrl.json()
            assert "\x00" not in d_ctrl["query"]
            assert d_ctrl["facets"]["all"] > 0

            # Over-length query returns clean 422 (never 500)
            r_long = await client.get("/api/v1/search", params={"q": overlength_query_422, "limit": 5})
            assert r_long.status_code == 422

        # Phase B: Without sag2_corpus.db (pure db_fallback path)
        async with _isolated_w14_env(tmp_path / "fallback_only", sag2_dir=tmp_path / "no_sag2") as (client, session_maker, _db):
            admin_id, _cat_id = await _seed_basic_admin_and_cat(session_maker)
            async with session_maker() as db:
                db.add(
                    Article(
                        title="Fallback Guard Article DeepSeek",
                        slug="fallback-guard",
                        summary="Safe summary",
                        content_md="DeepSeek fallback body",
                        category="工程实践",
                        author_id=admin_id,
                        status="published",
                        published_at=datetime.utcnow(),
                    )
                )
                await db.commit()

            for nasty_q in adversarial_queries_200:
                resp = await client.get("/api/v1/search", params={"q": nasty_q, "limit": 5})
                assert resp.status_code in (200, 422), f"Fallback failed on {nasty_q!r}: {resp.text}"
                if resp.status_code == 200 and nasty_q in ("%%%", "___", "!!!@@@###$$$***()[]{}"):
                    assert resp.json()["facets"]["all"] == 0

            # SQL LIKE wildcard embedded in real word (`DeepSeek%`) must NOT act as SQL wildcard
            r_like_esc = await client.get("/api/v1/search", params={"q": "DeepSeek%", "limit": 5})
            assert r_like_esc.status_code == 200
            assert r_like_esc.json()["facets"]["all"] == 0

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# Test 2: XSS Corpus Injection Defense (only safe `<mark>...</mark>` allowed)
# ---------------------------------------------------------------------------


def test_xss_corpus_injection_snippets_escape_all_raw_html_and_only_allow_mark(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_xss"
    xss_img = '<img src=x onerror=alert(1)>'
    xss_script = '<script>alert("xss")</script>'
    xss_svg = "<svg/onload=alert('svg')>"
    xss_smuggled_mark = '<mark onclick=alert(9)>smuggled</mark>'

    async def _run():
        async with _isolated_w14_env(tmp_path, sag2_dir=sag2_dir) as (client, session_maker, db_file):
            admin_id, cat_id = await _seed_basic_admin_and_cat(session_maker)
            now = datetime.utcnow()

            async with session_maker() as db:
                art = Article(
                    title=f"XSSGuard {xss_img} Article",
                    slug="xss-guard-article",
                    summary=f"XSSGuard {xss_img} and {xss_script} safe check",
                    content_md=f"XSSGuard {xss_img} {xss_script} {xss_smuggled_mark} DeepSeek",
                    category="安全",
                    author_id=admin_id,
                    status="published",
                    published_at=now,
                )
                hot = HotTopic(
                    topic_date=date.today(),
                    title=f"XSSGuard {xss_svg} Hotspot",
                    slug="xss-guard-hotspot",
                    summary=f"XSSGuard {xss_img} hotspot summary",
                    analysis_md=f"XSSGuard {xss_svg} {xss_img} analysis",
                    heat_score=90.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="安全",
                    published_at=now,
                )
                prm = Prompt(
                    title=f"XSSGuard {xss_script} Prompt",
                    description=f"XSSGuard {xss_img} {xss_smuggled_mark} prompt desc",
                    content=f"XSSGuard {xss_img} prompt body",
                    category="Dev",
                    status="approved",
                )
                th = ForumThread(
                    category_id=cat_id,
                    title=f"XSSGuard {xss_img} Forum Thread",
                    status="approved",
                    is_hidden=False,
                    reply_count=1,
                    last_post_at=now,
                    last_floor=1,
                    user_id=admin_id,
                    author_nickname="站长",
                )
                db.add_all([art, hot, prm, th])
                await db.flush()
                db.add(
                    ForumPost(
                        thread_id=th.id,
                        floor=1,
                        user_id=admin_id,
                        nickname="站长",
                        content=f"XSSGuard {xss_script} {xss_img} forum reply",
                        status="approved",
                    )
                )
                await db.commit()

            # A) db_fallback path (before sag2_corpus.db exists)
            for q_str in ("XSSGuard", "script", "onerror", xss_img):
                r_fb = await client.get("/api/v1/search", params={"q": q_str, "limit": 6})
                assert r_fb.status_code == 200, r_fb.text
                d_fb = r_fb.json()
                assert d_fb["engine"] == "db_fallback"
                all_items = d_fb["articles"] + d_fb["hotspots"] + d_fb["prompts"] + d_fb["threads"]
                if q_str == "XSSGuard":
                    assert len(all_items) == 4
                for item in all_items:
                    snip = item["snippet"]
                    _assert_snippet_xss_safe(snip)
                    if q_str == "XSSGuard":
                        assert "<mark>XSSGuard</mark>" in snip
                        assert "&lt;img" in snip or "&lt;script" in snip or "&lt;svg" in snip

            # B) sag2_fts5 path (real rebuilt sag2_corpus.db)
            sag2_indexer.rebuild_sag2_corpus(source_db_path=db_file, data_dir=sag2_dir)
            for q_str in ("XSSGuard", "script", "onerror", xss_img):
                r_fts = await client.get("/api/v1/search", params={"q": q_str, "limit": 6})
                assert r_fts.status_code == 200, r_fts.text
                d_fts = r_fts.json()
                all_items = d_fts["articles"] + d_fts["hotspots"] + d_fts["prompts"] + d_fts["threads"]
                if q_str == "XSSGuard":
                    assert d_fts["engine"] == "sag2_fts5"
                    assert len(all_items) == 4
                for item in all_items:
                    snip = item["snippet"]
                    _assert_snippet_xss_safe(snip)
                    if q_str == "XSSGuard":
                        assert "<mark>XSSGuard</mark>" in snip

            # Verify highlight does not corrupt HTML entities (e.g. searching "amp" or "lt")
            r_ent = await client.get("/api/v1/search", params={"q": "lt", "limit": 6})
            assert r_ent.status_code == 200
            for bucket in ("articles", "hotspots", "prompts", "threads"):
                for item in r_ent.json()[bucket]:
                    _assert_snippet_xss_safe(item["snippet"])

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# Test 3: Weak ETag 304 Hit (0 SQLite I/O) & Auto-Invalidation on Corpus Update
# ---------------------------------------------------------------------------


def test_weak_etag_304_zero_sqlite_io_and_auto_invalidation_on_corpus_mutation(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_etag"

    async def _run():
        async with _isolated_w14_env(tmp_path, sag2_dir=sag2_dir) as (client, session_maker, db_file):
            admin_id, _cat_id = await _seed_basic_admin_and_cat(session_maker)
            now = datetime.utcnow()

            async with session_maker() as db:
                db.add(
                    Article(
                        title="QuantumCache V1 Architecture",
                        slug="quantum-cache-v1",
                        summary="Initial corpus entry for ETag negotiation",
                        content_md="QuantumCache delivers sub-millisecond Weak ETag negotiation.",
                        category="工程实践",
                        author_id=admin_id,
                        status="published",
                        published_at=now,
                    )
                )
                await db.commit()

            sag2_indexer.rebuild_sag2_corpus(source_db_path=db_file, data_dir=sag2_dir)

            open_calls = 0
            real_open_ro = sag2_retriever._open_readonly_db

            def _counting_open_ro(path):
                nonlocal open_calls
                open_calls += 1
                return real_open_ro(path)

            with patch.object(sag2_retriever, "_open_readonly_db", side_effect=_counting_open_ro):
                # 1) Cold miss -> 1 SQLite read-only open, Weak ETag W/"...", public Cache-Control
                r1 = await client.get("/api/v1/search", params={"q": "QuantumCache", "limit": 6})
                assert r1.status_code == 200, r1.text
                assert open_calls == 1
                d1 = r1.json()
                assert d1["engine"] == "sag2_fts5"
                assert d1["facets"]["article"] == 1
                etag_v1 = r1.headers.get("etag", "")
                assert etag_v1.startswith('W/"') and etag_v1.endswith('"')
                cc = r1.headers.get("cache-control", "")
                assert "public" in cc and "max-age=" in cc and "stale-while-revalidate=" in cc

                # 2) Warm hit with normalized whitespace & case -> 0 SQLite I/O, identical ETag
                r2 = await client.get("/api/v1/search", params={"q": "  quantumcache  ", "limit": 6})
                assert r2.status_code == 200
                assert open_calls == 1, f"Expected 0 extra SQLite opens on LRU hit, got {open_calls}"
                assert r2.headers.get("etag") == etag_v1

                # 3) Matching If-None-Match -> 304 Not Modified, empty body, 0 SQLite I/O
                t0 = time.perf_counter()
                r304 = await client.get(
                    "/api/v1/search",
                    params={"q": "QuantumCache", "limit": 6},
                    headers={"If-None-Match": etag_v1},
                )
                hit_304_ms = (time.perf_counter() - t0) * 1000.0
                assert r304.status_code == 304
                assert r304.content == b""
                assert r304.headers.get("etag") == etag_v1
                assert open_calls == 1, f"Expected 0 SQLite I/O on 304 hit, got {open_calls}"
                assert hit_304_ms < 25.0, f"Expected fast 304 response, got {hit_304_ms:.2f}ms"

                # 4) Mutate sag2_corpus.db WITHOUT clearing any cache -> auto-invalidates & rotates ETag!
                async with session_maker() as db:
                    db.add(
                        Article(
                            title="QuantumCache V2 Incremental Update",
                            slug="quantum-cache-v2",
                            summary="Second corpus entry added after caching",
                            content_md="QuantumCache V2 triggers automatic mtime/size/change_counter ETag rotation.",
                            category="工程实践",
                            author_id=admin_id,
                            status="published",
                            published_at=now + timedelta(minutes=1),
                        )
                    )
                    await db.commit()

                sag2_indexer.rebuild_sag2_corpus(source_db_path=db_file, data_dir=sag2_dir)

                # Sending stale If-None-Match MUST return fresh 200 (NEVER stale 304!) with rotated ETag
                r_after = await client.get(
                    "/api/v1/search",
                    params={"q": "QuantumCache", "limit": 6},
                    headers={"If-None-Match": etag_v1},
                )
                assert r_after.status_code == 200, "Stale 304 returned after sag2_corpus.db mutation!"
                assert open_calls == 2
                d_after = r_after.json()
                assert d_after["facets"]["article"] == 2
                etag_v2 = r_after.headers.get("etag", "")
                assert etag_v2.startswith('W/"')
                assert etag_v2 != etag_v1, "ETag failed to rotate after sag2_corpus.db update!"

                # 5) Re-checking with new etag_v2 hits 304 immediately with 0 SQLite I/O
                r_after_304 = await client.get(
                    "/api/v1/search",
                    params={"q": "QuantumCache", "limit": 6},
                    headers={"If-None-Match": etag_v2},
                )
                assert r_after_304.status_code == 304
                assert open_calls == 2

                # 6) Touching mtime_ns alone also invalidates cache & rotates ETag
                dbp = sag2_dir / "sag2_corpus.db"
                st = dbp.stat()
                os.utime(dbp, ns=(st.st_atime_ns, st.st_mtime_ns + 2_000_000_000))
                r_mtime = await client.get(
                    "/api/v1/search",
                    params={"q": "QuantumCache", "limit": 6},
                    headers={"If-None-Match": etag_v2},
                )
                assert r_mtime.status_code == 200
                assert r_mtime.headers.get("etag") != etag_v2
                assert open_calls == 3

        # 7) Unit check: 256-bucket LRU cache enforces strict max capacity bound
        lru = search_api._SearchResponseLRUCache(max_entries=256, ttl_seconds=30.0)
        sig = ("/tmp/test.db", 100, 4096, 1, 1)
        for idx in range(300):
            lru.set((f"q{idx}", "article", "all", 6, "/tmp/test.db"), sig, 0, b"{}", f'W/"{idx}"')
        assert len(lru._store) == 256
        assert lru.get(("q0", "article", "all", 6, "/tmp/test.db"), sig, 0) is None
        assert lru.get(("q299", "article", "all", 6, "/tmp/test.db"), sig, 0) == (b"{}", 'W/"299"')

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# Test 4: 4-Domain Facets Consistency & Type Filtering Contract
# ---------------------------------------------------------------------------


def test_four_domain_facets_consistency_and_type_filter_contract(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_facets"

    async def _run():
        async with _isolated_w14_env(tmp_path, sag2_dir=sag2_dir) as (client, session_maker, db_file):
            admin_id, cat_id = await _seed_basic_admin_and_cat(session_maker)
            now = datetime.utcnow()

            # Seed exact distinct counts for keyword "FacetKernel":
            # 4 articles, 7 hotspots, 3 prompts, 2 forum threads => total all = 16
            async with session_maker() as db:
                for i in range(1, 5):
                    db.add(
                        Article(
                            title=f"FacetKernel Article {i}",
                            slug=f"fk-art-{i}",
                            summary=f"FacetKernel summary {i}",
                            content_md=("## Part A\nFacetKernel details.\n\n## Part B\nFacetKernel repeated.\n" * 6),
                            category="工程实践",
                            author_id=admin_id,
                            status="published",
                            published_at=now - timedelta(hours=i),
                        )
                    )
                for i in range(1, 8):
                    db.add(
                        HotTopic(
                            topic_date=date.today(),
                            title=f"FacetKernel Hotspot {i}",
                            slug=f"fk-hot-{i}",
                            summary=f"FacetKernel hotspot summary {i}",
                            analysis_md=("FacetKernel benchmark analysis.\n\n" * 8),
                            heat_score=90.0 - i,
                            status="published",
                            primary_category="AI模型",
                            topic_tag="推理",
                            published_at=now - timedelta(hours=i),
                        )
                    )
                for i in range(1, 4):
                    db.add(
                        Prompt(
                            title=f"FacetKernel Prompt {i}",
                            description=f"FacetKernel prompt desc {i}",
                            content=f"Use FacetKernel to audit code {i}",
                            category="Dev",
                            status="approved",
                        )
                    )
                for i in range(1, 3):
                    th = ForumThread(
                        category_id=cat_id,
                        title=f"FacetKernel Forum {i}",
                        status="approved",
                        is_hidden=False,
                        reply_count=i,
                        last_post_at=now - timedelta(hours=i),
                        last_floor=1,
                        user_id=admin_id,
                        author_nickname="站长",
                    )
                    db.add(th)
                    await db.flush()
                    db.add(
                        ForumPost(
                            thread_id=th.id,
                            floor=1,
                            user_id=admin_id,
                            nickname="站长",
                            content=f"FacetKernel forum post {i}",
                            status="approved",
                        )
                    )
                # Also add draft/pending/hidden docs that MUST NEVER appear in facets
                db.add(
                    Article(
                        title="FacetKernel Draft Hidden",
                        slug="fk-draft",
                        summary="Draft",
                        content_md="FacetKernel draft",
                        category="工程实践",
                        author_id=admin_id,
                        status="draft",
                    )
                )
                db.add(
                    Prompt(
                        title="FacetKernel Pending Prompt",
                        description="Pending",
                        content="FacetKernel pending",
                        category="Dev",
                        status="pending",
                    )
                )
                await db.commit()

            expected_facets = {"all": 16, "article": 4, "hotspot": 7, "prompt": 3, "forum": 2}

            async def _verify_engine(expected_engine: str) -> None:
                # Uncapped facets while buckets are capped by limit=2
                r_all = await client.get("/api/v1/search", params={"q": "FacetKernel", "limit": 2})
                assert r_all.status_code == 200
                d_all = r_all.json()
                assert d_all["engine"] == expected_engine
                assert d_all["facets"] == expected_facets
                assert d_all["facets"]["all"] == sum(d_all["facets"][k] for k in ("article", "hotspot", "prompt", "forum"))
                assert len(d_all["articles"]) == 2
                assert len(d_all["hotspots"]) == 2
                assert len(d_all["prompts"]) == 2
                assert len(d_all["threads"]) == 2

                # Single-domain doc_type filter returns only active bucket while preserving full 4-domain facets
                for dt, bucket in (
                    ("article", "articles"),
                    ("hotspot", "hotspots"),
                    ("prompt", "prompts"),
                    ("forum", "threads"),
                ):
                    r_dt = await client.get("/api/v1/search", params={"q": "FacetKernel", "doc_type": dt, "limit": 10})
                    assert r_dt.status_code == 200
                    dd = r_dt.json()
                    assert dd["engine"] == expected_engine
                    assert dd["doc_type"] == dt
                    assert dd["facets"] == expected_facets
                    assert len(dd[bucket]) == expected_facets[dt]
                    assert len({item["id"] for item in dd[bucket]}) == expected_facets[dt]
                    for other_bucket in ("articles", "hotspots", "prompts", "threads"):
                        if other_bucket != bucket:
                            assert dd[other_bucket] == []

                # Multi-domain `types=article,prompt` filter
                r_multi = await client.get(
                    "/api/v1/search",
                    params={"q": "FacetKernel", "types": "article,prompt", "limit": 10},
                )
                assert r_multi.status_code == 200
                dm = r_multi.json()
                assert dm["facets"] == expected_facets
                assert len(dm["articles"]) == 4
                assert len(dm["prompts"]) == 3
                assert dm["hotspots"] == []
                assert dm["threads"] == []

            # Verify on db_fallback first
            await _verify_engine("db_fallback")

            # Build sag2_corpus.db and verify on sag2_fts5 (no manual cache clear needed!)
            sag2_indexer.rebuild_sag2_corpus(source_db_path=db_file, data_dir=sag2_dir)
            await _verify_engine("sag2_fts5")

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# Test 5: Hot Latency Benchmark (< 50ms) & Strict Read-Only SQLite Contract
# ---------------------------------------------------------------------------


def test_latency_benchmark_under_50ms_and_strict_readonly_delete_mode_contract(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_bench_ro"
    dbp = _build_benchmark_sag2_corpus(sag2_dir, hotspot_count=500, passages_per_hotspot=10)

    def _read_journal_mode(path: Path) -> str:
        c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            row = c.execute("PRAGMA journal_mode").fetchone()
            return str(row[0]).lower() if row else ""
        finally:
            c.close()

    assert _read_journal_mode(dbp) == "delete"
    assert not Path(f"{dbp}-wal").exists()
    assert not Path(f"{dbp}-shm").exists()

    sig_before = search_api._get_corpus_signature(dbp)

    # Verify strict read-only connection rejects every mutating SQL statement
    ro_conn = sag2_retriever._open_readonly_db(dbp)
    try:
        assert ro_conn.execute("PRAGMA query_only").fetchone()[0] == 1
        for bad_sql in (
            "DELETE FROM sag2_documents WHERE doc_id = 1",
            "UPDATE sag2_documents SET title = 'hacked' WHERE doc_id = 1",
            "CREATE TABLE rogue_tbl (id INT)",
        ):
            raised = False
            try:
                ro_conn.execute(bad_sql)
            except sqlite3.OperationalError:
                raised = True
            assert raised, f"Read-only SAG2 connection failed to block: {bad_sql}"
    finally:
        ro_conn.close()

    async def _run():
        async with _isolated_w14_env(tmp_path, sag2_dir=sag2_dir) as (client, _sm, _db):
            # 1) Prime file stat/title/meta maps once
            r_prime = await client.get("/api/v1/search", params={"q": "GRPO", "limit": 6})
            assert r_prime.status_code == 200
            assert r_prime.json()["engine"] == "sag2_fts5"

            # 2) Cold uncached search on 5,100+ passages must stay < 50ms
            for q_word in ("DeepSeek", "FlashAttention", "KV-Cache"):
                t0 = time.perf_counter()
                r_cold = await client.get("/api/v1/search", params={"q": q_word, "limit": 6})
                wall_ms = (time.perf_counter() - t0) * 1000.0
                assert r_cold.status_code == 200
                body = r_cold.json()
                assert body["engine"] == "sag2_fts5"
                assert body["took_ms"] < 50.0, f"Cold query {q_word!r} took_ms={body['took_ms']}ms >= 50ms"
                assert wall_ms < 150.0, f"Cold query {q_word!r} wall_ms={wall_ms:.1f}ms"

                # 3) Hot LRU + Weak ETag 304 repeat hit must be ultra-fast (< 25ms end-to-end ASGI)
                etag = r_cold.headers["etag"]
                t1 = time.perf_counter()
                r_304 = await client.get(
                    "/api/v1/search",
                    params={"q": q_word, "limit": 6},
                    headers={"If-None-Match": etag},
                )
                hot_304_ms = (time.perf_counter() - t1) * 1000.0
                assert r_304.status_code == 304
                assert hot_304_ms < 25.0, f"Hot 304 for {q_word!r} took {hot_304_ms:.2f}ms"

    asyncio.run(_run())

    # Post-search strict read-only physical audit:
    # - PRAGMA journal_mode remains `delete`
    # - Zero `-wal` / `-shm` / `-journal` files created
    # - Corpus file stat & SQLite change_counter 100% untouched
    assert _read_journal_mode(dbp) == "delete"
    assert not Path(f"{dbp}-wal").exists(), "Search created forbidden -wal file on sag2_corpus.db!"
    assert not Path(f"{dbp}-shm").exists(), "Search created forbidden -shm file on sag2_corpus.db!"
    assert not Path(f"{dbp}-journal").exists(), "Search left -journal file on sag2_corpus.db!"
    sig_after = search_api._get_corpus_signature(dbp)
    assert sig_after == sig_before, f"sag2_corpus.db signature mutated during read-only search: {sig_before} -> {sig_after}"
