"""Wave 14 Admin Telemetry: GET /api/v1/admin/ops/system-vitals Tests."""

from __future__ import annotations

import asyncio
import json
import sqlite3
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import httpx
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.main  # noqa: F401 - register all ORM models & mappers
from app.api.v1 import admin_ops
from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.models.article import Article
from app.models.hot_topic import HotTopic
from app.models.hotspot_bulk import HotspotGenJob, HotspotReworkJob, HotspotTopicBank
from app.models.prompt import Prompt
from app.models.user import User

CST = timezone(timedelta(hours=8))


def _create_app(SessionLocal: async_sessionmaker[AsyncSession]) -> FastAPI:
    app = FastAPI()
    app.include_router(admin_ops.router, prefix="/api/v1/admin/ops")

    async def _override_get_db():
        async with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    return app


def _build_sag2_corpus(
    sag2_dir: Path,
    *,
    journal_mode: str = "DELETE",
    doc_count: int = 4,
    passage_count: int = 12,
) -> Path:
    sag2_dir.mkdir(parents=True, exist_ok=True)
    db_path = sag2_dir / "sag2_corpus.db"
    for suffix in ("", "-wal", "-shm"):
        p = Path(f"{db_path}{suffix}")
        if p.exists():
            p.unlink()

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(f"PRAGMA journal_mode = {journal_mode}")
        conn.execute("CREATE TABLE sag2_meta (key TEXT PRIMARY KEY, value TEXT)")
        conn.execute(
            "CREATE TABLE sag2_documents (doc_type TEXT, doc_id INTEGER, title TEXT, PRIMARY KEY (doc_type, doc_id))"
        )
        conn.execute(
            "CREATE TABLE sag2_passages (id INTEGER PRIMARY KEY, doc_type TEXT, doc_id INTEGER, body TEXT)"
        )
        conn.executemany(
            "INSERT INTO sag2_meta(key, value) VALUES (?, ?)",
            [
                ("schema_version", "2"),
                ("updated_at", "2026-12-20T01:00:00Z"),
                ("total_documents", str(doc_count)),
                ("total_passages", str(passage_count)),
            ],
        )
        conn.executemany(
            "INSERT INTO sag2_documents(doc_type, doc_id, title) VALUES (?, ?, ?)",
            [("hotspot", idx + 1, f"Doc {idx + 1}") for idx in range(doc_count)],
        )
        conn.executemany(
            "INSERT INTO sag2_passages(id, doc_type, doc_id, body) VALUES (?, ?, ?, ?)",
            [(idx + 1, "hotspot", (idx % max(1, doc_count)) + 1, f"Passage {idx + 1}") for idx in range(passage_count)],
        )
        conn.commit()
    finally:
        conn.close()
    return db_path


def test_system_vitals_enforces_admin_auth(tmp_path: Path):
    """Unauthenticated and non-admin requests must be rejected with 401/403."""
    db_file = tmp_path / "w14_auth.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with SessionLocal() as db:
            member = User(
                username="w14_regular_user",
                email="w14_regular@example.com",
                password_hash="x",
                display_name="Regular",
                role="user",
                status="active",
            )
            db.add(member)
            await db.commit()
            await db.refresh(member)
            user_token = create_access_token({"sub": str(member.id), "role": "user"})

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            r_unauth = await client.get("/api/v1/admin/ops/system-vitals")
            assert r_unauth.status_code in (401, 403)

            r_user = await client.get(
                "/api/v1/admin/ops/system-vitals",
                headers={"Authorization": f"Bearer {user_token}"},
            )
            assert r_user.status_code == 403

        await engine.dispose()

    asyncio.run(_run())


def test_system_vitals_full_schema_buckets_sag2_and_zero_secret_leak(tmp_path: Path, monkeypatch):
    """Verify full telemetry schema, quality bucketing, 24h pipeline, SAG2 DELETE compliance, and zero secret leaks."""
    db_file = tmp_path / "w14_vitals.db"
    static_dir = tmp_path / "static-cache"
    sag2_dir = tmp_path / "sag2"

    canary_secrets = {
        "JWT_SECRET_KEY": "canary-jwt-secret-999111",
        "DEEPSEEK_API_KEY": "canary-deepseek-key-888222",
        "SANDBOX_INTERNAL_TOKEN": "canary-sandbox-token-777333",
        "SMTP_PASSWORD": "canary-smtp-password-666444",
        "ANYSEARCH_API_KEYS": "canary-anysearch-key-555000",
    }
    for k, v in canary_secrets.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("MATERIALIZE_DIR", str(static_dir))
    monkeypatch.setenv("SAG2_DATA_DIR", str(sag2_dir))

    # Populate Scheme A static cache artifacts
    (static_dir / "seo" / "articles").mkdir(parents=True, exist_ok=True)
    (static_dir / "seo" / "hotspots").mkdir(parents=True, exist_ok=True)
    (static_dir / "content" / "hotspots").mkdir(parents=True, exist_ok=True)
    (static_dir / "data").mkdir(parents=True, exist_ok=True)
    (static_dir / "seo" / "articles" / "1.html").write_text("<html>a1</html>", encoding="utf-8")
    (static_dir / "seo" / "hotspots" / "1.html").write_text("<html>h1</html>", encoding="utf-8")
    (static_dir / "seo" / "hotspots" / "2.html").write_text("<html>h2</html>", encoding="utf-8")
    (static_dir / "content" / "hotspots" / "1.json").write_text('{"id":1}', encoding="utf-8")
    (static_dir / "data" / "home-bootstrap.json").write_text('{"ok":true}', encoding="utf-8")

    sag2_path = _build_sag2_corpus(sag2_dir, journal_mode="DELETE", doc_count=5, passage_count=17)

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        today = date(2026, 12, 20)
        now_cst_naive = datetime.now(CST).replace(tzinfo=None)
        old_cst_naive = now_cst_naive - timedelta(hours=48)

        async with SessionLocal() as db:
            admin = User(
                username="w14_admin",
                email="w14_admin@example.com",
                password_hash="x",
                display_name="VitalsAdmin",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            await db.flush()

            # Published hotspots covering all 4 buckets + unscored + 1 draft (must be excluded)
            hotspots = [
                HotTopic(topic_date=today, title="HT 95", slug="ht-95", review_score=95, status="published"),
                HotTopic(topic_date=today, title="HT 90", slug="ht-90", review_score=90, status="published"),
                HotTopic(topic_date=today, title="HT 87", slug="ht-87", review_score=87, status="published"),
                HotTopic(topic_date=today, title="HT 82", slug="ht-82", review_score=82, status="published"),
                HotTopic(topic_date=today, title="HT 76", slug="ht-76", review_score=76, status="published"),
                HotTopic(topic_date=today, title="HT None", slug="ht-none", review_score=None, status="published"),
                HotTopic(topic_date=today, title="HT Draft", slug="ht-draft", review_score=99, status="draft"),
            ]
            db.add_all(hotspots)

            # Published articles: 3 of 4 have ai_intro_adopted=True + 1 draft (excluded)
            articles = [
                Article(
                    title=f"Art {i}",
                    slug=f"art-{i}",
                    content_md="# body",
                    author_id=admin.id,
                    status="published",
                    ai_intro_adopted=(i < 3),
                )
                for i in range(4)
            ] + [
                Article(
                    title="Art Draft",
                    slug="art-draft",
                    content_md="# draft",
                    author_id=admin.id,
                    status="draft",
                    ai_intro_adopted=False,
                )
            ]
            db.add_all(articles)

            # Prompts: 3 approved non-Other + 1 approved Other + 1 pending Other (excluded)
            prompts = [
                Prompt(title="P1", content="c", category="Dev", author_id=admin.id, status="approved"),
                Prompt(title="P2", content="c", category="Academic", author_id=admin.id, status="approved"),
                Prompt(title="P3", content="c", category="Thinking", author_id=admin.id, status="approved"),
                Prompt(title="P4", content="c", category="Other", author_id=admin.id, status="approved"),
                Prompt(title="P5", content="c", category="Other", author_id=admin.id, status="pending"),
            ]
            db.add_all(prompts)

            # Topic bank & 24h pipeline jobs
            topics = [
                HotspotTopicBank(external_id=f"arxiv-{i}", title=f"Topic {i}", status=("pending" if i < 3 else "used"))
                for i in range(8)
            ]
            db.add_all(topics)
            await db.flush()

            jobs = [
                HotspotGenJob(topic_id=topics[0].id, status="pending", scheduled_at=now_cst_naive - timedelta(hours=1)),
                HotspotGenJob(topic_id=topics[1].id, status="running", scheduled_at=now_cst_naive - timedelta(hours=2)),
                HotspotGenJob(topic_id=topics[2].id, status="done", scheduled_at=now_cst_naive - timedelta(hours=3)),
                HotspotGenJob(topic_id=topics[3].id, status="done", scheduled_at=now_cst_naive - timedelta(hours=4)),
                HotspotGenJob(topic_id=topics[4].id, status="polishing", scheduled_at=now_cst_naive - timedelta(hours=5)),
                HotspotGenJob(topic_id=topics[5].id, status="polish_pending", scheduled_at=now_cst_naive - timedelta(hours=6)),
                HotspotGenJob(topic_id=topics[6].id, status="failed", scheduled_at=now_cst_naive - timedelta(hours=7)),
                # Stale 48h job must not count in 24h window
                HotspotGenJob(topic_id=topics[7].id, status="done", scheduled_at=old_cst_naive),
            ]
            db.add_all(jobs)
            db.add(HotspotReworkJob(hotspot_id=1, mode="admin_polish", status="pending", priority=10))

            await db.commit()
            token = create_access_token({"sub": str(admin.id), "role": "super_admin"})

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get(
                "/api/v1/admin/ops/system-vitals",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert resp.status_code == 200
            assert "no-store" in (resp.headers.get("cache-control") or "")

            raw_text = resp.text
            for secret_val in canary_secrets.values():
                assert secret_val not in raw_text

            data = resp.json()
            assert data["generated_at"]
            assert data["scan_ms"] >= 0

            # 1. Storage & SAG2 DELETE compliance
            storage = data["storage"]
            assert storage["main_db"]["size_bytes"] > 0
            assert storage["main_db"]["wal_size_bytes"] >= 0
            sag2 = storage["sag2"]
            assert sag2["available"] is True
            assert sag2["readonly_mode"] is True
            assert sag2["size_bytes"] > 0
            assert sag2["journal_mode"] == "delete"
            assert sag2["journal_mode_delete_compliant"] is True
            assert sag2["documents_count"] == 5
            assert sag2["passages_count"] == 17
            # Verify read-only inspection created no WAL/SHM sidecars on sag2_corpus.db
            assert not Path(f"{sag2_path}-wal").exists()
            assert not Path(f"{sag2_path}-shm").exists()

            # 2. Quality histogram & coverage
            buckets = data["quality"]["hotspot_score_buckets"]
            assert buckets["hall_of_fame_90_plus"] == 2  # 95, 90
            assert buckets["high_85_89"] == 1  # 87
            assert buckets["pass_80_84"] == 1  # 82
            assert buckets["legacy_below_80"] == 2  # 76 + None
            assert buckets["unscored_count"] == 1
            assert buckets["total_published"] == 6
            assert buckets["avg_score"] == 86.0  # (95+90+87+82+76)/5 = 430/5

            ai_intro = data["quality"]["articles_ai_intro"]
            assert ai_intro["total_published"] == 4
            assert ai_intro["covered_count"] == 3
            assert ai_intro["coverage_pct"] == 75.0

            purity = data["quality"]["prompts_purity"]
            assert purity["total_approved"] == 4
            assert purity["other_count"] == 1
            assert purity["purity_pct"] == 75.0
            assert purity["zero_other_clean"] is False

            # 3. Pipeline 24h
            pipe = data["pipeline_24h"]
            assert pipe["available"] is True
            assert pipe["jobs_24h"]["pending"] == 1
            assert pipe["jobs_24h"]["running"] == 1
            assert pipe["jobs_24h"]["done"] == 2  # excludes 48h stale done job
            assert pipe["jobs_24h"]["polish_pending"] == 2  # polishing + polish_pending
            assert pipe["jobs_24h"]["failed"] == 1
            assert pipe["jobs_24h"]["total"] == 7
            assert pipe["rework_queue_pending"] == 1
            assert pipe["topic_bank"]["pending"] == 3
            assert pipe["topic_bank"]["used"] == 5

            # 4. Static cache
            sc = data["static_cache"]
            assert sc["available"] is True
            assert sc["seo_articles_count"] == 1
            assert sc["seo_hotspots_count"] == 2
            assert sc["seo_html_count"] == 3
            assert sc["static_json_count"] == 2  # 1 content hotspot json + home-bootstrap.json
            assert sc["total_files"] == 5
            assert sc["home_bootstrap_exists"] is True
            assert sc["latest_updated_at"] is not None

            # 5. Flip SAG2 to WAL mode -> must flag journal_mode_delete_compliant=False
            _build_sag2_corpus(sag2_dir, journal_mode="WAL", doc_count=2, passage_count=6)
            resp_wal = await client.get(
                "/api/v1/admin/ops/system-vitals",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert resp_wal.status_code == 200
            sag2_wal = resp_wal.json()["storage"]["sag2"]
            assert sag2_wal["available"] is True
            assert sag2_wal["journal_mode"] == "wal"
            assert sag2_wal["journal_mode_delete_compliant"] is False

        await engine.dispose()

    asyncio.run(_run())


def test_system_vitals_graceful_degradation_when_sag2_static_and_pipeline_missing(
    tmp_path: Path, monkeypatch
):
    """When sag2_corpus.db, static cache dir, and pipeline tables are missing, return 200 cleanly."""
    db_file = tmp_path / "w14_degraded.db"
    monkeypatch.setenv("MATERIALIZE_DIR", str(tmp_path / "nonexistent_static"))
    monkeypatch.setenv("SAG2_DATA_DIR", str(tmp_path / "nonexistent_sag2"))

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            # Simulate environment without bulk pipeline tables
            await conn.execute(text("DROP TABLE IF EXISTS hotspot_gen_jobs"))
            await conn.execute(text("DROP TABLE IF EXISTS hotspot_topic_bank"))
            await conn.execute(text("DROP TABLE IF EXISTS hotspot_rework_jobs"))

        async with SessionLocal() as db:
            admin = User(
                username="w14_degraded_admin",
                email="w14_degraded@example.com",
                password_hash="x",
                display_name="DegradedAdmin",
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
                "/api/v1/admin/ops/system-vitals",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert resp.status_code == 200
            data = resp.json()

            assert data["storage"]["sag2"]["available"] is False
            assert data["storage"]["sag2"]["journal_mode"] is None
            assert data["storage"]["sag2"]["journal_mode_delete_compliant"] is False
            assert data["pipeline_24h"]["available"] is False
            assert data["pipeline_24h"]["jobs_24h"]["total"] == 0
            assert data["static_cache"]["available"] is False
            assert data["static_cache"]["total_files"] == 0
            assert data["static_cache"]["latest_updated_at"] is None
            assert data["quality"]["prompts_purity"]["zero_other_clean"] is True
            assert data["quality"]["prompts_purity"]["purity_pct"] == 100.0

        await engine.dispose()

    asyncio.run(_run())
