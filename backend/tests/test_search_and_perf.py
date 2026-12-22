"""Wave 2 Backend Performance, API Slimming, SEO/Feeds & Security Hardening Test Suite.

Covers:
1. /api/v1/search FTS5 BM25 fast path (<50ms on large corpus, 0 external calls, FTS5 escaping,
   grouping/dedup, Cache-Control s-maxage=180 & ETag 304).
2. Article & Hotspot detail payload slimming (omit redundant md when rendered_html exists,
   preserve full md for admin / include_md=true / missing rendered_html) + /api/v1/health
   + Prompt double-escaped \\n normalization (preserving fenced & inline code blocks).
3. SEO / Feed / AI Discovery (/sitemap.xml >1000 hotspots + /prompts/:id, /rss.xml, /atom.xml,
   /feed.json JSON Feed 1.1, upgraded /llms.txt with 5 learning paths & prompts).
4. Security & Infra hardening (no hardcoded IP in config, REDIS_ENABLED=False, CORS whitelist,
   non-DEBUG /docs & /redoc disabled, weak JWT guard, Nginx/Dockerfile/systemd/deploy checks).

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sqlite3
import sys
import time
import xml.etree.ElementTree as ET
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1.prompts import _normalize_prompt_text
from app.core.cache import local_cache
from app.core.config import Settings
from app.core.database import Base, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app, validate_runtime_security
from app.models.article import Article, ArticleBody
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicBody
from app.models.prompt import Prompt
from app.models.user import User
from app.services.sag2 import sag2_retriever


@asynccontextmanager
async def _isolated_env(tmp_path: Path, sag2_dir: Path | None = None):
    db_file = tmp_path / "blog_perf_test.db"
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


async def _create_admin(session_maker) -> tuple[User, Dict[str, str]]:
    async with session_maker() as db:
        pw = await get_password_hash("StrongAdminPass!2026")
        admin = User(
            username="perf_admin",
            email="perf_admin@example.com",
            password_hash=pw,
            display_name="站长",
            role="super_admin",
            status="active",
            email_verified=True,
        )
        db.add(admin)
        await db.commit()
        await db.refresh(admin)
        token = create_access_token({"sub": str(admin.id)})
        return admin, {"Authorization": f"Bearer {token}"}


def _build_large_sag2_corpus(sag2_dir: Path, hotspot_count: int = 500, passages_per_hotspot: int = 10) -> Path:
    """Create a realistic ~5,000+ passage sag2_corpus.db (DELETE journal mode) for perf benchmarking."""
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

    rag_body = "RAG retrieval augmented generation Agent Transformer DeepSeek KV-Cache " * 14
    other_body = "distributed consensus database storage engine optimizer benchmark latency " * 14

    docs: List[tuple] = []
    passages: List[tuple] = []
    fts_rows: List[tuple] = []
    rid = 0

    for i in range(1, hotspot_count + 1):
        dk = f"hotspot:{i}"
        title = f"Hotspot {i} Agent RAG Deep Dive" if i % 2 == 0 else f"Hotspot {i} Systems Note"
        docs.append((dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Summary {i}", "AI模型", "RAG", 95.0 - (i % 20), 2))
        for c in range(passages_per_hotspot):
            rid += 1
            body = rag_body if i % 2 == 0 else other_body
            passages.append((f"{dk}:p{c}", dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Section {c}", c, "AI模型", "RAG", "2026-12-19", body, 0, body.lower()))
            fts_rows.append((rid, title.lower(), f"section {c}", body.lower()))

    for i in range(1, 31):
        dk = f"article:{i}"
        title = f"Original Article {i} RAG Architecture" if i % 3 == 0 else f"Original Article {i} Engineering"
        docs.append((dk, "article", i, f"art-{i}", f"/articles/art-{i}", title, f"Art summary {i}", "工程实践", "", 0.0, 1))
        for c in range(5):
            rid += 1
            body = rag_body if i % 3 == 0 else other_body
            passages.append((f"{dk}:p{c}", dk, "article", i, f"art-{i}", f"/articles/art-{i}", title, f"Part {c}", c, "工程实践", "", "2026-12-19", body, 0, body.lower()))
            fts_rows.append((rid, title.lower(), f"part {c}", body.lower()))

    for i in range(1, 21):
        dk = f"prompt:{i}"
        title = f"Prompt {i} RAG Evaluator" if i <= 3 else f"Prompt {i} Helper"
        body = rag_body if i <= 3 else other_body
        docs.append((dk, "prompt", i, None, f"/prompts/{i}", title, f"Prompt desc {i}", "Dev", "", 0.0, 0))
        rid += 1
        passages.append((f"{dk}:p0", dk, "prompt", i, None, f"/prompts/{i}", title, "", 0, "Dev", "", "2026-12-19", body, 0, body.lower()))
        fts_rows.append((rid, title.lower(), "", body.lower()))

    for i in range(1, 6):
        dk = f"forum:{i}"
        title = f"Forum Thread {i} RAG Benchmarks" if i == 1 else f"Forum Thread {i} General"
        body = rag_body if i == 1 else other_body
        docs.append((dk, "forum", i, None, f"/forum/threads/{i}", title, "", "技术交流", "", 0.0, 4))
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


# ---------------------------------------------------------------------------
# 1. Search Performance (<50ms), Escaping, Deduplication & Cache Headers
# ---------------------------------------------------------------------------


def test_search_fast_path_benchmark_headers_and_escaping(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_perf"
    _build_large_sag2_corpus(sag2_dir, hotspot_count=500, passages_per_hotspot=10)

    async def _run():
        async with _isolated_env(tmp_path, sag2_dir=sag2_dir) as (client, _sm, _db):
            # Warm query (populating covering-index meta map once)
            r1 = await client.get("/api/v1/search?q=RAG&types=article,hotspot,prompt,forum&limit=6")
            assert r1.status_code == 200, r1.text
            data1 = r1.json()
            assert data1["engine"] == "sag2_fts5"
            assert len(data1["hotspots"]) == 6
            assert len(data1["articles"]) == 6
            assert len(data1["prompts"]) == 3
            assert len(data1["threads"]) == 1
            # Deduplication check: unique doc_ids per domain
            assert len({x["id"] for x in data1["hotspots"]}) == 6
            assert len({x["id"] for x in data1["articles"]}) == 6

            # Cache-Control must enable Nginx microcache + Cloudflare s-maxage=180
            cc = r1.headers.get("cache-control", "")
            assert "public" in cc
            assert "max-age=30" in cc
            assert "s-maxage=180" in cc
            assert "stale-while-revalidate=300" in cc
            etag = r1.headers.get("etag")
            assert etag

            # 304 Not Modified support
            r_304 = await client.get(
                "/api/v1/search?q=RAG&types=article,hotspot,prompt,forum&limit=6",
                headers={"If-None-Match": etag},
            )
            assert r_304.status_code == 304

            # Uncached cold query on 5,000+ passages must stay well under 50ms!
            local_cache.clear()
            t0 = time.perf_counter()
            r2 = await client.get("/api/v1/search?q=Agent&types=article,hotspot,prompt,forum&limit=6")
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            assert r2.status_code == 200
            data2 = r2.json()
            assert data2["engine"] == "sag2_fts5"
            assert data2["took_ms"] < 50.0, f"Expected backend took_ms < 50ms, got {data2['took_ms']}ms"
            assert elapsed_ms < 150.0, f"Expected end-to-end ASGI latency < 150ms, got {elapsed_ms:.1f}ms"

            # FTS5 operator injection / special syntax must never crash
            for nasty_q in ('"RAG" OR (Agent)*', 'NOT:foo ^bar', 'KV-Cache + "DeepSeek"'):
                local_cache.clear()
                r_esc = await client.get("/api/v1/search", params={"q": nasty_q, "limit": 4})
                assert r_esc.status_code == 200, f"Failed on query {nasty_q!r}: {r_esc.text}"

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 2. Detail API Slimming, /api/v1/health & Prompt Escape Normalization
# ---------------------------------------------------------------------------


def test_detail_api_slimming_health_and_prompt_normalization(tmp_path: Path):
    async def _run():
        async with _isolated_env(tmp_path) as (client, session_maker, _db):
            admin, admin_headers = await _create_admin(session_maker)
            now = datetime.utcnow()

            # A) /api/v1/health lightweight probe
            r_health = await client.get("/api/v1/health")
            assert r_health.status_code == 200
            assert r_health.json() == {"status": "ok"}
            assert "no-store" in r_health.headers.get("cache-control", "")

            # Seed article with rendered_html + article without rendered_html
            huge_md = "## 章节一\n\n" + ("这是一段很长的测试 Markdown 内容。" * 300)
            rendered = '<h2 id="sec-1">章节一</h2><p>预渲染 HTML 内容</p>'
            toc_json = json.dumps([{"id": "sec-1", "text": "章节一", "level": 2}], ensure_ascii=False)

            async with session_maker() as db:
                a_rendered = Article(
                    title="带预渲染 HTML 的原创文章",
                    slug="article-with-html",
                    summary="测试精简",
                    content_md=huge_md,
                    category="工程实践",
                    author_id=admin.id,
                    status="published",
                    published_at=now,
                    read_time_minutes=0,
                )
                a_plain = Article(
                    title="无预渲染 HTML 的原创文章",
                    slug="article-plain-md",
                    summary="测试兜底",
                    content_md="## 纯 Markdown\n\n必须保留原文",
                    category="工程实践",
                    author_id=admin.id,
                    status="published",
                    published_at=now,
                )
                h_rendered = HotTopic(
                    topic_date=date.today(),
                    title="带预渲染 HTML 的热点",
                    slug="hotspot-with-html",
                    summary="热点摘要",
                    analysis_md=huge_md,
                    heat_score=95.0,
                    status="published",
                    primary_category="AI模型",
                    published_at=now,
                )
                h_plain = HotTopic(
                    topic_date=date.today(),
                    title="无预渲染 HTML 的热点",
                    slug="hotspot-plain-md",
                    summary="热点兜底",
                    analysis_md="## 热点纯 Markdown\n\n保留原文",
                    heat_score=88.0,
                    status="published",
                    primary_category="AI模型",
                    published_at=now,
                )
                db.add_all([a_rendered, a_plain, h_rendered, h_plain])
                await db.flush()
                db.add(
                    ArticleBody(
                        article_id=a_rendered.id,
                        content_md=huge_md,
                        rendered_html=rendered,
                        toc_json=toc_json,
                    )
                )
                db.add(
                    HotTopicBody(
                        topic_id=h_rendered.id,
                        analysis_md=huge_md,
                        rendered_html=rendered,
                        toc_json=toc_json,
                    )
                )
                await db.commit()
                a_ren_id, a_pln_id = a_rendered.id, a_plain.id
                h_ren_id, h_pln_id = h_rendered.id, h_plain.id

            # B) Article detail: public omits redundant content_md when rendered_html exists
            r_art_pub = await client.get(f"/api/v1/articles/{a_ren_id}")
            assert r_art_pub.status_code == 200, r_art_pub.text
            j_art_pub = r_art_pub.json()
            assert j_art_pub["rendered_html"] == rendered
            assert j_art_pub["content_md"] == ""
            assert j_art_pub["toc"] == [{"id": "sec-1", "text": "章节一", "level": 2}]
            assert j_art_pub["read_time_minutes"] >= 1
            assert "public" in r_art_pub.headers.get("cache-control", "")
            assert r_art_pub.headers.get("etag")

            # Slug endpoint also slims public payload
            r_slug_pub = await client.get("/api/v1/articles/slug/article-with-html")
            assert r_slug_pub.status_code == 200
            assert r_slug_pub.json()["content_md"] == ""

            # Public with include_md=true receives full content_md (and does not poison default cache)
            r_art_inc = await client.get(f"/api/v1/articles/{a_ren_id}?include_md=true")
            assert r_art_inc.status_code == 200
            assert r_art_inc.json()["content_md"] == huge_md

            r_art_pub_again = await client.get(f"/api/v1/articles/{a_ren_id}")
            assert r_art_pub_again.json()["content_md"] == ""

            # Admin ALWAYS receives full content_md + private, no-store
            r_art_admin = await client.get(f"/api/v1/articles/{a_ren_id}", headers=admin_headers)
            assert r_art_admin.status_code == 200
            assert r_art_admin.json()["content_md"] == huge_md
            assert "private, no-store" in r_art_admin.headers.get("cache-control", "")

            # Article WITHOUT rendered_html preserves content_md for fallback Markdown rendering
            r_art_plain = await client.get(f"/api/v1/articles/{a_pln_id}")
            assert r_art_plain.status_code == 200
            assert "必须保留原文" in r_art_plain.json()["content_md"]

            # C) Hotspot detail: same slimming contract
            r_hot_pub = await client.get(f"/api/v1/hotspots/{h_ren_id}")
            assert r_hot_pub.status_code == 200, r_hot_pub.text
            j_hot_pub = r_hot_pub.json()
            assert j_hot_pub["rendered_html"] == rendered
            assert j_hot_pub["analysis_md"] == ""
            assert "public" in r_hot_pub.headers.get("cache-control", "")
            assert r_hot_pub.headers.get("etag")

            r_hot_inc = await client.get(f"/api/v1/hotspots/{h_ren_id}?include_md=true")
            assert r_hot_inc.status_code == 200
            assert r_hot_inc.json()["analysis_md"] == huge_md

            r_hot_admin = await client.get(f"/api/v1/hotspots/{h_ren_id}", headers=admin_headers)
            assert r_hot_admin.status_code == 200
            assert r_hot_admin.json()["analysis_md"] == huge_md
            assert "private, no-store" in r_hot_admin.headers.get("cache-control", "")

            r_hot_plain = await client.get(f"/api/v1/hotspots/{h_pln_id}")
            assert r_hot_plain.status_code == 200
            assert "保留原文" in r_hot_plain.json()["analysis_md"]

            # D) Prompt double-escaped \\n normalization (API + unit edge cases)
            async with session_maker() as db:
                p_escaped = Prompt(
                    title="图表选择指南",
                    description=r"第一行\n\n第二行描述",
                    content=r"# 角色\n\n## 图表选择指南\n- 折线图\n- 柱状图",
                    category="Writing",
                    status="approved",
                )
                p_with_code = Prompt(
                    title="Python 转义保留模板",
                    description="含代码块",
                    content='说明\\n\\n请运行：\n```python\nprint("hello\\nworld")\n```\n以及行内 `\\n` 占位符。',
                    category="Dev",
                    status="approved",
                )
                db.add_all([p_escaped, p_with_code])
                await db.commit()
                p_esc_id, p_code_id = p_escaped.id, p_with_code.id

            r_plist = await client.get("/api/v1/prompts?page_size=10")
            assert r_plist.status_code == 200
            by_id = {item["id"]: item for item in r_plist.json()["data"]}
            assert "\\n" not in by_id[p_esc_id]["content"]
            assert "\n\n## 图表选择指南\n" in by_id[p_esc_id]["content"]
            assert by_id[p_esc_id]["description"] == "第一行\n\n第二行描述"

            r_pcode = await client.get(f"/api/v1/prompts/{p_code_id}")
            assert r_pcode.status_code == 200
            code_content = r_pcode.json()["content"]
            assert code_content.startswith("说明\n\n请运行：\n")
            assert 'print("hello\\nworld")' in code_content
            assert "`\\n`" in code_content

    asyncio.run(_run())


def test_prompt_normalizer_preserves_code_escapes():
    raw = '头部\\n正文\n```bash\necho -e "a\\nb"\n```\n尾注 `\\r\\n` 保留'
    norm = _normalize_prompt_text(raw)
    assert norm == '头部\n正文\n```bash\necho -e "a\\nb"\n```\n尾注 `\\r\\n` 保留'


# ---------------------------------------------------------------------------
# 3. SEO / Sitemap (>1000 hotspots + prompts), RSS, Atom, JSON Feed 1.1 & llms.txt
# ---------------------------------------------------------------------------


def test_seo_sitemap_feeds_and_llms_txt(tmp_path: Path):
    async def _run():
        async with _isolated_env(tmp_path) as (client, session_maker, _db):
            admin, _ = await _create_admin(session_maker)
            now = datetime.utcnow()
            async with session_maker() as db:
                # Seed 1,030 published hotspots (> 1,000 old cap!) + 1 draft
                db.add_all(
                    [
                        HotTopic(
                            topic_date=date.today(),
                            title=f"热点测试 #{i}",
                            slug=f"hot-seo-{i}",
                            summary=f"摘要 {i}",
                            heat_score=80.0,
                            status="published",
                            primary_category="AI模型",
                            series_key="embodied-zero-to-vla" if i <= 2 else None,
                            lesson_order=i if i <= 2 else None,
                            published_at=now - timedelta(minutes=i),
                        )
                        for i in range(1, 1031)
                    ]
                )
                db.add(
                    HotTopic(
                        topic_date=date.today(),
                        title="草稿热点不应进 sitemap",
                        slug="hot-draft-hidden",
                        summary="草稿",
                        status="draft",
                    )
                )
                db.add(
                    Article(
                        title="站长精选原创：SQLite FTS5 深度优化",
                        slug="sqlite-fts5-opt",
                        summary="十倍提速方案",
                        content_md="# 正文",
                        category="后端架构",
                        author_id=admin.id,
                        status="published",
                        is_pinned=True,
                        published_at=now,
                    )
                )
                db.add_all(
                    [
                        Prompt(
                            title="架构评审 Prompt",
                            description="系统架构审查",
                            content="请评审架构",
                            category="Dev",
                            status="approved",
                            use_count=50,
                        ),
                        Prompt(
                            title="待审 Prompt 不应进 sitemap",
                            description="pending",
                            content="pending",
                            category="Dev",
                            status="pending",
                        ),
                    ]
                )
                cat = ForumCategory(name="讨论", slug="discuss", sort_order=1, is_active=True)
                db.add(cat)
                await db.flush()
                db.add(
                    ForumThread(
                        category_id=cat.id,
                        title="公开论坛帖",
                        status="approved",
                        is_hidden=False,
                        last_post_at=now,
                        user_id=admin.id,
                        author_nickname="站长",
                    )
                )
                await db.commit()

            # 1) /sitemap.xml includes ALL 1,030 hotspots + approved prompts, excludes draft/pending
            r_sm = await client.get("/sitemap.xml")
            assert r_sm.status_code == 200
            assert "application/xml" in r_sm.headers.get("content-type", "")
            root = ET.fromstring(r_sm.text)
            ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
            locs = [el.text for el in root.findall("sm:url/sm:loc", ns) if el.text]
            hotspot_locs = [u for u in locs if "/hotspots/" in u]
            prompt_locs = [u for u in locs if "/prompts/" in u]
            article_locs = [u for u in locs if "/articles/" in u]
            assert len(hotspot_locs) == 1030, f"Expected all 1030 hotspots in sitemap, got {len(hotspot_locs)}"
            assert len(prompt_locs) == 1, f"Expected 1 approved prompt in sitemap, got {len(prompt_locs)}"
            assert len(article_locs) == 1

            # 2) /rss.xml returns valid RSS 2.0 (not SPA HTML)
            r_rss = await client.get("/rss.xml")
            assert r_rss.status_code == 200
            assert "application/rss+xml" in r_rss.headers.get("content-type", "")
            rss_root = ET.fromstring(r_rss.text)
            assert rss_root.tag == "rss"
            assert len(rss_root.findall("./channel/item")) > 0

            # 3) /atom.xml returns valid Atom 1.0
            r_atom = await client.get("/atom.xml")
            assert r_atom.status_code == 200
            assert "application/atom+xml" in r_atom.headers.get("content-type", "")
            atom_root = ET.fromstring(r_atom.text)
            assert atom_root.tag == "{http://www.w3.org/2005/Atom}feed"
            assert len(atom_root.findall("{http://www.w3.org/2005/Atom}entry")) > 0

            # 4) /feed.json returns valid JSON Feed 1.1
            r_jf = await client.get("/feed.json")
            assert r_jf.status_code == 200
            assert "application/feed+json" in r_jf.headers.get("content-type", "")
            jf = r_jf.json()
            assert jf["version"] == "https://jsonfeed.org/version/1.1"
            assert jf["feed_url"].endswith("/feed.json")
            assert len(jf["items"]) > 0
            assert {"id", "url", "title", "date_published"} <= set(jf["items"][0].keys())

            # 5) /llms.txt structured index includes articles, 20 curriculum tracks, prompts & new feeds
            r_llms = await client.get("/llms.txt")
            assert r_llms.status_code == 200
            assert "text/markdown" in r_llms.headers.get("content-type", "")
            txt = r_llms.text
            assert "## AI Learning Paths (20 Curriculum Tracks · 236 Planned Lectures)" in txt
            assert "embodied-zero-to-vla" in txt
            assert "已发布 2/" in txt
            assert "## Featured & Latest Original Articles" in txt
            assert "SQLite FTS5 深度优化" in txt
            assert "## Curated Prompt Library" in txt
            assert "架构评审 Prompt" in txt
            assert "/feed.json" in txt and "/atom.xml" in txt and "/api/v1/search" in txt

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 4. Security & Infrastructure Hardening Checks
# ---------------------------------------------------------------------------


def test_security_config_cors_swagger_and_infra_hardening():
    # 1) Config defaults: zero hardcoded IP, REDIS_ENABLED=False, CORS whitelist
    fresh_settings = Settings(_env_file=None)
    assert fresh_settings.CPA_API_BASE == ""
    assert fresh_settings.REDIS_ENABLED is False
    assert "https://blog.qianxi7988.me" in fresh_settings.cors_origins_list
    assert "*" not in fresh_settings.cors_origins_list

    config_src = (BACKEND_DIR / "app" / "core" / "config.py").read_text(encoding="utf-8")
    # Ensure no non-loopback raw IPv4 URL is hardcoded in config.py
    for ip_match in re.findall(r"https?://(\d+\.\d+\.\d+\.\d+)", config_src):
        assert ip_match.startswith("127."), f"Unexpected hardcoded IP in config.py: {ip_match}"

    # 2) Non-DEBUG disables /docs & /redoc and enforces CORS whitelist + weak JWT guard
    assert app.docs_url is None
    assert app.redoc_url is None

    async def _check_http():
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            assert (await client.get("/docs")).status_code == 404
            assert (await client.get("/redoc")).status_code == 404

            # Allowed origin receives Access-Control-Allow-Origin
            r_ok = await client.options(
                "/api/v1/health",
                headers={
                    "Origin": "https://blog.qianxi7988.me",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert r_ok.headers.get("access-control-allow-origin") == "https://blog.qianxi7988.me"

            # Disallowed origin is NOT echoed back
            r_bad = await client.options(
                "/api/v1/health",
                headers={
                    "Origin": "https://evil.example",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert r_bad.headers.get("access-control-allow-origin") is None

    asyncio.run(_check_http())

    # Weak JWT guard triggers explicit warning and raises in strict mode
    warnings = validate_runtime_security(strict=False)
    assert len(warnings) == 1
    with pytest.raises(RuntimeError):
        validate_runtime_security(strict=True)

    # 3) Nginx configuration checks
    nginx_conf = (REPO_ROOT / "ops" / "nginx" / "blog.conf").read_text(encoding="utf-8")
    assert "location = /api/v1/chat/prompt-lab/stream" in nginx_conf
    assert "location = /api/v1/chat/prompt-optimize/stream" in nginx_conf
    for feed_name in ("rss\\.xml", "atom\\.xml", "feed\\.json"):
        assert feed_name in nginx_conf
    for hdr in (
        "Strict-Transport-Security",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
    ):
        assert hdr in nginx_conf
    # No duplicate `expires` directive on /assets/
    assets_block = re.search(r"location \^~ /assets/ \{[\s\S]*?\}", nginx_conf)
    assert assets_block is not None
    assert "expires " not in assets_block.group(0)
    assert 'add_header Cache-Control "public, max-age=31536000, immutable"' in assets_block.group(0)

    # 4) Deploy script, systemd worker, Dockerfile & CI workflow checks
    deploy_sh = (REPO_ROOT / "scripts" / "ci" / "deploy_backend.sh").read_text(encoding="utf-8")
    assert "qianxi-hotspot-worker.service" in deploy_sh
    assert "blog-hotspot-worker.service" in deploy_sh

    worker_svc = (REPO_ROOT / "ops" / "systemd" / "qianxi-hotspot-worker.service").read_text(encoding="utf-8")
    assert "HOTSPOT_WORKERS=2" in worker_svc

    dockerfile = (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    assert "seed_db.py" not in dockerfile

    ci_yml = (REPO_ROOT / ".github" / "workflows" / "ci-cd.yml").read_text(encoding="utf-8")
    assert "pytest" in ci_yml
    assert "test_search_and_perf.py" in ci_yml
