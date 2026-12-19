"""Wave 10 Admin Cockpit 3.0: One-Click Static Cache Refresh & Ecosystem Reconciliation Tests."""

from __future__ import annotations

import asyncio
import json
import sqlite3
import sys
from datetime import date
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import httpx
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.main  # noqa: F401 - register all ORM models & mappers
from app.api.v1 import admin_ops
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.models.article import Article
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicBody
from app.models.prompt import Prompt
from app.models.user import User


def _build_mini_sag2_db(sag2_dir: Path, docs: list[tuple[str, int, str]]) -> Path:
    sag2_dir.mkdir(parents=True, exist_ok=True)
    db_path = sag2_dir / "sag2_corpus.db"
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.execute("CREATE TABLE sag2_meta (key TEXT PRIMARY KEY, value TEXT)")
        conn.execute(
            "CREATE TABLE sag2_documents (doc_type TEXT, doc_id INTEGER, title TEXT, PRIMARY KEY (doc_type, doc_id))"
        )
        conn.execute(
            "CREATE TABLE sag2_passages (id INTEGER PRIMARY KEY, doc_type TEXT, doc_id INTEGER, body TEXT)"
        )
        conn.execute("CREATE TABLE sag2_vocab (term TEXT PRIMARY KEY, df INTEGER, idf REAL)")

        counts: dict[str, int] = {}
        for dtype, _, _ in docs:
            counts[dtype] = counts.get(dtype, 0) + 1

        conn.executemany(
            "INSERT INTO sag2_meta(key, value) VALUES (?, ?)",
            [
                ("schema_version", "2"),
                ("built_at", "2026-12-19T12:00:00Z"),
                ("updated_at", "2026-12-19T14:30:00Z"),
                ("total_documents", str(len(docs))),
                ("total_passages", str(len(docs) * 2)),
                ("vocab_size", "42"),
                ("doc_counts_json", json.dumps(counts)),
            ],
        )
        conn.executemany(
            "INSERT INTO sag2_documents(doc_type, doc_id, title) VALUES (?, ?, ?)",
            docs,
        )
        conn.commit()
    finally:
        conn.close()
    return db_path


def _create_app(SessionLocal: async_sessionmaker[AsyncSession]) -> FastAPI:
    app = FastAPI()
    app.include_router(admin_ops.router, prefix="/api/v1/admin/ops")

    async def _override_get_db():
        async with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    return app


def test_wave10_admin_endpoints_enforce_admin_auth(tmp_path: Path):
    """Unauthenticated and regular non-admin users must be rejected on both Wave 10 ops endpoints."""
    db_file = tmp_path / "w10_auth.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with SessionLocal() as db:
            member = User(
                username="wave10_reader",
                email="wave10_reader@example.com",
                password_hash="x",
                display_name="Reader",
                role="user",
                status="active",
            )
            db.add(member)
            await db.commit()
            await db.refresh(member)
            member_token = create_access_token({"sub": str(member.id), "role": "user"})

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            for method, path in (
                ("POST", "/api/v1/admin/ops/refresh-static-cache"),
                ("GET", "/api/v1/admin/ops/ecosystem-status"),
            ):
                r_unauth = await client.request(method, path)
                assert r_unauth.status_code in (401, 403)

                r_user = await client.request(
                    method,
                    path,
                    headers={"Authorization": f"Bearer {member_token}"},
                )
                assert r_user.status_code == 403

        await engine.dispose()

    asyncio.run(_run())


def test_refresh_static_cache_and_ecosystem_reconciliation_e2e(tmp_path: Path, monkeypatch):
    """Verify one-click static cache refresh, LocalVersionedBytesCache eviction, and 4-domain SAG2 reconciliation."""
    db_file = tmp_path / "w10_e2e.db"
    static_dir = tmp_path / "static-cache"
    sag2_dir = tmp_path / "sag2"

    monkeypatch.setenv("MATERIALIZE_DIR", str(static_dir))
    monkeypatch.setenv("SAG2_DATA_DIR", str(sag2_dir))

    # Seed pre-existing SEO HTML files to verify file counting
    (static_dir / "seo" / "articles").mkdir(parents=True, exist_ok=True)
    (static_dir / "seo" / "hotspots").mkdir(parents=True, exist_ok=True)
    (static_dir / "seo" / "articles" / "1.html").write_text("<html>a1</html>", encoding="utf-8")
    (static_dir / "seo" / "articles" / "1.html.gz").write_bytes(b"gz")
    (static_dir / "seo" / "hotspots" / "1.html").write_text("<html>h1</html>", encoding="utf-8")

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        today = date(2026, 12, 19)

        async with SessionLocal() as db:
            admin = User(
                username="w10_ops_admin",
                email="w10_ops_admin@example.com",
                password_hash="x",
                display_name="OpsAdmin",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            await db.flush()

            # 1 published article + 1 draft (draft must NOT count)
            a_pub = Article(
                title="Wave 10 静态预渲染架构解析",
                slug="wave10-static-prerender",
                summary="完整拆解 Scheme A 静态预渲染与零停机元数据刷新机制。",
                content_md="# 架构\n\n```python\nprint('ok')\n```",
                category="AI基础设施",
                author_id=admin.id,
                status="published",
            )
            a_draft = Article(
                title="草稿不参与对账",
                slug="wave10-draft",
                summary="草稿",
                content_md="草稿正文",
                category="工程随笔",
                author_id=admin.id,
                status="draft",
            )
            db.add_all([a_pub, a_draft])

            # 2 published hotspots (with rendered_html bodies so refresh-static-cache creates JSON+.gz) + 1 draft
            ht1 = HotTopic(
                topic_date=today,
                title="DeepSeek 稀疏注意力内核拆解",
                slug="deepseek-sparse-attn",
                summary="解析分块稀疏注意力在长上下文推理中的显存与吞吐收益。",
                primary_category="大模型前沿",
                topic_tag="推理优化",
                review_score=91,
                status="published",
            )
            ht2 = HotTopic(
                topic_date=today,
                title="Agentic SAG2 零向量超图检索实践",
                slug="agentic-sag2-practice",
                summary="基于 FTS5 倒排与多跳局部超图实现毫秒级证据链召回。",
                primary_category="Agent应用",
                topic_tag="RAG",
                review_score=94,
                status="published",
            )
            ht_draft = HotTopic(
                topic_date=today,
                title="未发布热点草稿",
                slug="hotspot-draft-skip",
                summary="草稿",
                primary_category="大模型前沿",
                status="draft",
            )
            db.add_all([ht1, ht2, ht_draft])
            await db.flush()

            db.add_all(
                [
                    HotTopicBody(
                        topic_id=ht1.id,
                        analysis_md="## 正文\n\n内容一",
                        rendered_html="<h2 id='s1'>正文</h2><p>内容一</p>",
                        toc_json='[{"id":"s1","text":"正文","level":2}]',
                    ),
                    HotTopicBody(
                        topic_id=ht2.id,
                        analysis_md="## 正文\n\n内容二",
                        rendered_html="<h2 id='s2'>正文</h2><p>内容二</p>",
                        toc_json='[{"id":"s2","text":"正文","level":2}]',
                    ),
                ]
            )

            # 1 approved prompt + 1 pending prompt (pending must NOT count)
            p_ok = Prompt(
                title="论文精读审稿模板",
                description="结构化拆解论文贡献、实验边界与复现风险",
                content="请分析【论文标题】的核心方法与实验短板。",
                category="Academic",
                author_id=admin.id,
                status="approved",
            )
            p_pending = Prompt(
                title="待审核提示词",
                description="待审核",
                content="待审核内容",
                category="Dev",
                author_id=admin.id,
                status="pending",
            )
            db.add_all([p_ok, p_pending])

            # 1 visible approved forum thread + 1 hidden thread (hidden must NOT count)
            cat = ForumCategory(name="技术交流", slug="tech-chat", is_default=True, is_active=True)
            db.add(cat)
            await db.flush()

            ft_visible = ForumThread(
                category_id=cat.id,
                title="关于 Scheme A 静态缓存一致性的讨论",
                author_nickname="QianXi",
                status="approved",
                is_hidden=False,
            )
            ft_hidden = ForumThread(
                category_id=cat.id,
                title="被隐藏的帖子不入 SAG2",
                author_nickname="QianXi",
                status="approved",
                is_hidden=True,
            )
            db.add_all([ft_visible, ft_hidden])

            await db.commit()
            admin_token = create_access_token({"sub": str(admin.id), "role": "super_admin"})

        # Build SAG2 corpus with deliberate drift on hotspot (only 1 of 2 indexed)
        _build_mini_sag2_db(
            sag2_dir,
            docs=[
                ("article", 1, "Wave 10 静态预渲染架构解析"),
                ("hotspot", 1, "DeepSeek 稀疏注意力内核拆解"),
                ("prompt", 1, "论文精读审稿模板"),
                ("forum", 1, "关于 Scheme A 静态缓存一致性的讨论"),
            ],
        )

        # Put a canary entry in in-process LocalVersionedBytesCache
        local_cache.clear()
        local_cache.set_json("wave10:canary", {"stale": True}, ttl=300)
        assert local_cache.get_json("wave10:canary") == {"stale": True}

        headers = {"Authorization": f"Bearer {admin_token}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1) One-click static cache & global snapshot refresh
            r_refresh = await client.post("/api/v1/admin/ops/refresh-static-cache", headers=headers)
            assert r_refresh.status_code == 200
            assert "no-store" in (r_refresh.headers.get("cache-control") or "")
            ref = r_refresh.json()

            assert ref["checked"] == 2
            assert ref["updated"] == 2
            assert ref["globals_refreshed"] is True
            assert ref["local_cache_cleared"] is True
            assert ref["elapsed_ms"] >= 0
            assert ref["errors"] == 0

            # Verify LocalVersionedBytesCache was evicted
            assert local_cache.get_json("wave10:canary") is None

            # Verify materialized files exist on disk (.json + .gz)
            assert (static_dir / "data" / "home-bootstrap.json").is_file()
            assert (static_dir / "data" / "home-bootstrap.json.gz").is_file()
            assert (static_dir / "data" / "hotspots-meta.json").is_file()
            assert len(list((static_dir / "content" / "hotspots").glob("*.json"))) == 2

            # 2) Ecosystem status with 1-doc drift on hotspot
            r_eco = await client.get("/api/v1/admin/ops/ecosystem-status", headers=headers)
            assert r_eco.status_code == 200
            assert "no-store" in (r_eco.headers.get("cache-control") or "")
            eco = r_eco.json()

            sc = eco["static_cache"]
            assert sc["seo_articles"]["count"] == 1
            assert sc["seo_hotspots"]["count"] == 1
            assert sc["content_hotspots"]["count"] == 2
            assert sc["home_bootstrap"]["exists"] is True
            assert sc["home_bootstrap_updated_at"] is not None

            rec = eco["sag2_reconciliation"]
            assert rec["corpus_ready"] is True
            assert rec["readonly_mode"] is True
            assert rec["journal_mode"] == "delete"
            assert rec["total_main"] == 5  # 1 article + 2 hotspots + 1 prompt + 1 forum
            assert rec["total_sag2"] == 4
            assert rec["total_abs_diff"] == 1
            assert rec["all_synced"] is False
            assert rec["overall_status"] == "drift"

            by_dom = rec["by_domain"]
            assert by_dom["article"]["main_count"] == 1 and by_dom["article"]["synced"] is True
            assert by_dom["hotspot"]["main_count"] == 2 and by_dom["hotspot"]["sag2_count"] == 1
            assert by_dom["hotspot"]["diff"] == 1 and by_dom["hotspot"]["synced"] is False
            assert by_dom["prompt"]["main_count"] == 1 and by_dom["prompt"]["synced"] is True
            assert by_dom["forum"]["main_count"] == 1 and by_dom["forum"]["synced"] is True

            ros = eco["research_os"]
            assert ros["total_modules"] >= 10
            assert ros["healthy_modules"] >= 10
            assert len(ros["open_protocols"]) >= 5

            # 3) Bring SAG2 in sync -> all_synced must become True
            _build_mini_sag2_db(
                sag2_dir,
                docs=[
                    ("article", 1, "Wave 10 静态预渲染架构解析"),
                    ("hotspot", 1, "DeepSeek 稀疏注意力内核拆解"),
                    ("hotspot", 2, "Agentic SAG2 零向量超图检索实践"),
                    ("prompt", 1, "论文精读审稿模板"),
                    ("forum", 1, "关于 Scheme A 静态缓存一致性的讨论"),
                ],
            )
            r_synced = await client.get("/api/v1/admin/ops/ecosystem-status", headers=headers)
            assert r_synced.status_code == 200
            rec_synced = r_synced.json()["sag2_reconciliation"]
            assert rec_synced["all_synced"] is True
            assert rec_synced["overall_status"] == "synced"
            assert rec_synced["total_abs_diff"] == 0
            assert all(d["synced"] for d in rec_synced["domains"])

        await engine.dispose()

    asyncio.run(_run())


def test_ecosystem_status_handles_missing_sag2_and_empty_static_dir(tmp_path: Path, monkeypatch):
    """When SAG2 DB and static cache directory do not exist yet, endpoint degrades cleanly without 500."""
    db_file = tmp_path / "w10_empty.db"
    monkeypatch.setenv("MATERIALIZE_DIR", str(tmp_path / "missing_static"))
    monkeypatch.setenv("SAG2_DATA_DIR", str(tmp_path / "missing_sag2"))

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with SessionLocal() as db:
            admin = User(
                username="w10_empty_admin",
                email="w10_empty_admin@example.com",
                password_hash="x",
                display_name="EmptyAdmin",
                role="admin",
                status="active",
            )
            db.add(admin)
            await db.commit()
            await db.refresh(admin)
            token = create_access_token({"sub": str(admin.id), "role": "admin"})

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get(
                "/api/v1/admin/ops/ecosystem-status",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert resp.status_code == 200
            data = resp.json()
            assert data["static_cache"]["base_dir_exists"] is False
            assert data["static_cache"]["total_files"] == 0
            assert data["static_cache"]["home_bootstrap"]["exists"] is False
            assert data["sag2_reconciliation"]["corpus_ready"] is False
            assert data["sag2_reconciliation"]["overall_status"] == "not_built"
            assert data["sag2_reconciliation"]["all_synced"] is False
            assert len(data["sag2_reconciliation"]["domains"]) == 4

        await engine.dispose()

    asyncio.run(_run())
