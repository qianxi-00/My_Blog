"""Wave 4 Admin Cockpit 2.0: Content Quality & Anti-Slop Radar + Idempotent Polish Dispatch Tests."""

from __future__ import annotations

import asyncio
import sqlite3
import sys
from datetime import date
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import httpx
from fastapi import FastAPI
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.main  # noqa: F401 - register all ORM models & mappers
from app.api.v1 import admin_ops
from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.models.article import Article, ArticleBody, ArticleTag, Tag
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from app.models.hotspot_bulk import HotspotReworkJob
from app.models.user import User


def _build_mini_sag2_db(sag2_dir: Path) -> None:
    sag2_dir.mkdir(parents=True, exist_ok=True)
    db_path = sag2_dir / "sag2_corpus.db"
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.execute("CREATE TABLE sag2_meta (key TEXT PRIMARY KEY, value TEXT)")
        conn.execute(
            "CREATE TABLE sag2_documents (doc_type TEXT, doc_id INTEGER, title TEXT, PRIMARY KEY (doc_type, doc_id))"
        )
        conn.execute("CREATE TABLE sag2_passages (id INTEGER PRIMARY KEY, doc_type TEXT, doc_id INTEGER, body TEXT)")
        conn.execute("CREATE TABLE sag2_vocab (term TEXT PRIMARY KEY, df INTEGER, idf REAL)")
        conn.executemany(
            "INSERT INTO sag2_meta(key, value) VALUES (?, ?)",
            [
                ("schema_version", "2"),
                ("built_at", "2026-12-19T12:00:00Z"),
                ("updated_at", "2026-12-19T12:30:00Z"),
                ("total_documents", "3"),
                ("total_passages", "4"),
                ("vocab_size", "3"),
                ("doc_counts_json", '{"hotspot": 2, "article": 1}'),
            ],
        )
        conn.executemany(
            "INSERT INTO sag2_documents(doc_type, doc_id, title) VALUES (?, ?, ?)",
            [
                ("hotspot", 1, "H1"),
                ("hotspot", 2, "H2"),
                ("article", 1, "A1"),
            ],
        )
        conn.executemany(
            "INSERT INTO sag2_passages(id, doc_type, doc_id, body) VALUES (?, ?, ?, ?)",
            [(1, "hotspot", 1, "p1"), (2, "hotspot", 2, "p2"), (3, "article", 1, "p3"), (4, "article", 1, "p4")],
        )
        conn.executemany(
            "INSERT INTO sag2_vocab(term, df, idf) VALUES (?, ?, ?)",
            [("flashattention", 2, 1.4), ("kvcache", 1, 2.1), ("triton", 2, 1.4)],
        )
        conn.commit()
    finally:
        conn.close()


def _create_app(SessionLocal: async_sessionmaker[AsyncSession]) -> FastAPI:
    app = FastAPI()
    app.include_router(admin_ops.router, prefix="/api/v1/admin/ops")

    async def _override_get_db():
        async with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    return app


def test_quality_radar_and_enqueue_polish_requires_admin(tmp_path: Path):
    """Unauthenticated and regular non-admin users must be rejected (401/403)."""
    db_file = tmp_path / "auth_check.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with SessionLocal() as db:
            member = User(
                username="normal_reader",
                email="reader@example.com",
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
            r_unauth_radar = await client.get("/api/v1/admin/ops/quality-radar")
            assert r_unauth_radar.status_code in (401, 403)

            r_unauth_enqueue = await client.post("/api/v1/admin/ops/enqueue-polish/1")
            assert r_unauth_enqueue.status_code in (401, 403)

            headers = {"Authorization": f"Bearer {member_token}"}
            r_user_radar = await client.get("/api/v1/admin/ops/quality-radar", headers=headers)
            assert r_user_radar.status_code == 403

            r_user_enqueue = await client.post("/api/v1/admin/ops/enqueue-polish/1", headers=headers)
            assert r_user_enqueue.status_code == 403

        await engine.dispose()

    asyncio.run(_run())


def test_quality_radar_metrics_defects_sag2_and_idempotent_enqueue(tmp_path: Path, monkeypatch):
    """Verify full Anti-Slop radar scoring, defect tagging, SAG2 read-only stats, and idempotent P10 polish dispatch."""
    db_file = tmp_path / "radar_test.db"
    sag2_dir = tmp_path / "sag2"
    _build_mini_sag2_db(sag2_dir)
    monkeypatch.setenv("SAG2_DATA_DIR", str(sag2_dir))

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        today = date(2026, 12, 19)

        async with SessionLocal() as db:
            admin = User(
                username="cockpit_admin",
                email="cockpit@example.com",
                password_hash="x",
                display_name="CockpitAdmin",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            await db.flush()

            tag_llm = Tag(name="LLM", slug="llm")
            db.add(tag_llm)
            await db.flush()

            # 1) Clean flagship hotspot (92 score, real python code block, long summary, structured intro, tagged)
            ht_clean = HotTopic(
                topic_date=today,
                title="FlashSparse 注意力内核工程实践",
                slug="flashsparse-clean",
                summary="本文基于 arXiv 论文原文拆解 FlashSparse 分块稀疏注意力与 Triton 融合内核，给出实测显存压缩与延迟收益分析。",
                primary_category="AI基础设施",
                topic_tag="推理优化",
                review_score=92,
                key_points_json={"points": ["Triton 融合核减少 68% HBM 读写", "128K 上下文 KV 显存下降 4.2 倍"]},
                status="published",
            )
            # 2) Heavy Slop hotspot: cliche overuse + fabricated marker + only mermaid (0 real code blocks) + short summary + low score
            ht_slop = HotTopic(
                topic_date=today,
                title="重度套话待精修样本",
                slug="heavy-slop-sample",
                summary="太短的摘要",
                primary_category="大模型前沿",
                review_score=72,
                status="published",
            )
            # 3) Unscored hotspot with broken ref "来源待补"
            ht_unscored = HotTopic(
                topic_date=today,
                title="历史未评分旧文",
                slug="legacy-unscored",
                summary="这是一段长度超过四十五个中文字符的正常技术摘要，用于验证仅命中未评分和死链标记时的检测准确性。",
                primary_category="Agent应用",
                review_score=None,
                status="published",
            )
            # 4) Draft hotspot must NOT be scanned
            ht_draft = HotTopic(
                topic_date=today,
                title="草稿不应进入雷达",
                slug="draft-ignored",
                summary="短",
                analysis_md="笔者构造 账本 账本 账本 账本 账本",
                status="draft",
            )
            db.add_all([ht_clean, ht_slop, ht_unscored, ht_draft])
            await db.flush()

            db.add_all(
                [
                    HotTopicBody(
                        topic_id=ht_clean.id,
                        analysis_md="## 核心实现\n\n```python\ndef sparse_route(q, k):\n    return q @ k.T\n```\n",
                    ),
                    HotTopicBody(
                        topic_id=ht_slop.id,
                        analysis_md=(
                            "这套账本模型不只是算力账本，也不只是成本账本，最终形成推理账本与工程闭环、业务闭环、数据闭环、生态闭环。\n"
                            "以下数据为笔者构造的估算案例。\n"
                            "```mermaid\ngraph TD\n  A-->B\n```\n"
                        ),
                    ),
                    HotTopicBody(
                        topic_id=ht_unscored.id,
                        analysis_md="```bash\necho hello\n```\n参考链接：来源待补\n",
                    ),
                ]
            )
            db.add(HotTopicTag(topic_id=ht_clean.id, tag_id=tag_llm.id))

            # 5) Clean original article (tagged + ai_intro_adopted + code block + >=45 summary)
            art_clean = Article(
                title="强化学习策略梯度推导笔记",
                slug="rl-pg-notes",
                summary="从目标函数期望梯度出发，完整推导 REINFORCE、基线减方差与 PPO 裁剪目标的数学等价形式与 PyTorch 实现细节。",
                content_md="```python\nloss = -(log_probs * advantages).mean()\n```",
                category="强化学习",
                author_id=admin.id,
                status="published",
                ai_intro='{"summary":"30s 导读"}',
                ai_intro_adopted=True,
            )
            # 6) Anomalous original article (short summary + 0 code blocks)
            art_short = Article(
                title="短摘要无代码笔记",
                slug="short-article",
                summary="仅十个字摘要",
                content_md="只有纯文字叙述，没有给出任何围栏代码块。",
                category="工程随笔",
                author_id=admin.id,
                status="published",
                ai_intro_adopted=False,
            )
            db.add_all([art_clean, art_short])
            await db.flush()
            db.add(ArticleBody(article_id=art_clean.id, content_md=art_clean.content_md))
            db.add(ArticleBody(article_id=art_short.id, content_md=art_short.content_md))
            db.add(ArticleTag(article_id=art_clean.id, tag_id=tag_llm.id))

            await db.commit()
            admin_token = create_access_token({"sub": str(admin.id), "role": "super_admin"})
            slop_id = int(ht_slop.id)
            unscored_id = int(ht_unscored.id)

        headers = {"Authorization": f"Bearer {admin_token}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1) Full radar scan
            resp = await client.get("/api/v1/admin/ops/quality-radar", headers=headers)
            assert resp.status_code == 200
            assert "no-store" in (resp.headers.get("cache-control") or "")
            data = resp.json()

            assert 0 <= data["health_score"] <= 100
            assert data["health_grade"] in ("A", "B", "C", "D")
            assert data["scan_ms"] >= 0

            # Draft excluded: 3 published hotspots + 2 published articles = 5 total
            assert data["totals"]["hotspots"] == 3
            assert data["totals"]["articles"] == 2
            assert data["totals"]["total_items"] == 5
            assert data["totals"]["anomalous_items"] == 3  # ht_slop, ht_unscored, art_short

            # Score bands check
            bands = data["score_bands"]
            assert bands["excellent_90_plus"] == 1
            assert bands["low_under_75"] == 1
            assert bands["unscored"] == 1
            assert bands["scored_count"] == 2
            assert bands["avg_score"] == 82.0

            # Coverage check: 1/3 hotspots + 1/2 articles tagged -> 2/5 = 40.0%
            assert data["coverage"]["hotspot_tag_covered"] == 1
            assert data["coverage"]["article_tag_covered"] == 1
            assert data["coverage"]["tag_coverage_pct"] == 40.0
            assert data["coverage"]["hotspot_intro_covered"] == 1
            assert data["coverage"]["article_intro_covered"] == 1
            assert data["coverage"]["intro_30s_coverage_pct"] == 40.0

            # Storage & SAG2 read-only check
            assert data["storage"]["db_size_bytes"] > 0
            assert data["storage"]["wal_size_bytes"] >= 0
            sag2 = data["storage"]["sag2"]
            assert sag2["ready"] is True
            assert sag2["readonly_mode"] is True
            assert sag2["total_documents"] == 3
            assert sag2["total_passages"] == 4
            assert sag2["vocab_size"] == 3

            # Defect counts & Top anomaly ordering (ht_slop must be #1 with all 5 defect types!)
            assert data["defect_counts"]["cliche_overuse"] == 1
            assert data["defect_counts"]["fabricated_or_broken_ref"] == 2  # ht_slop + ht_unscored
            assert data["defect_counts"]["no_code_block"] == 2  # ht_slop (mermaid-only) + art_short
            assert data["defect_counts"]["short_summary"] == 2  # ht_slop + art_short
            assert data["defect_counts"]["low_or_missing_score"] == 2  # ht_slop + ht_unscored

            top = data["anomalies"][0]
            assert top["id"] == slop_id
            assert top["content_type"] == "hotspot"
            assert set(top["defect_codes"]) == {
                "cliche_overuse",
                "fabricated_or_broken_ref",
                "no_code_block",
                "short_summary",
                "low_or_missing_score",
            }
            assert top["cliche_counts"]["账本"] == 4
            assert top["cliche_counts"]["闭环"] == 4
            assert top["code_block_count"] == 0
            assert top["has_pending_rework"] is False

            # Filter by defect_type=cliche_overuse -> only ht_slop
            r_cliche = await client.get(
                "/api/v1/admin/ops/quality-radar",
                params={"defect_type": "cliche_overuse"},
                headers=headers,
            )
            assert r_cliche.status_code == 200
            assert [item["id"] for item in r_cliche.json()["anomalies"]] == [slop_id]

            # Filter by content_type=article -> only art_short
            r_art = await client.get(
                "/api/v1/admin/ops/quality-radar",
                params={"content_type": "article"},
                headers=headers,
            )
            assert r_art.status_code == 200
            assert len(r_art.json()["anomalies"]) == 1
            assert r_art.json()["anomalies"][0]["content_type"] == "article"

            # 2) Enqueue polish: 404 for nonexistent hotspot
            r_404 = await client.post("/api/v1/admin/ops/enqueue-polish/999999", headers=headers)
            assert r_404.status_code == 404

            # 3) First enqueue polish (empty body defaults cleanly to priority=10 admin_polish)
            r_enq1 = await client.post(f"/api/v1/admin/ops/enqueue-polish/{slop_id}", headers=headers)
            assert r_enq1.status_code == 200
            enq1 = r_enq1.json()
            assert enq1["enqueued"] is True
            assert enq1["deduped"] is False
            assert enq1["priority"] == 10
            assert enq1["status"] == "pending"
            assert enq1["hotspot_id"] == slop_id
            assert enq1["before_score"] == 72

            # 4) Second enqueue polish on same hotspot -> idempotent dedup!
            r_enq2 = await client.post(
                f"/api/v1/admin/ops/enqueue-polish/{slop_id}",
                json={"mode": "admin_full_rework", "instruction": "重修"},
                headers=headers,
            )
            assert r_enq2.status_code == 200
            enq2 = r_enq2.json()
            assert enq2["enqueued"] is False
            assert enq2["deduped"] is True
            assert enq2["already_queued"] is True
            assert enq2["job_id"] == enq1["job_id"]

            # Verify DB has exactly 1 rework row for slop_id
            async with SessionLocal() as db:
                cnt = await db.scalar(
                    select(func.count(HotspotReworkJob.id)).where(HotspotReworkJob.hotspot_id == slop_id)
                )
                assert cnt == 1

            # 5) Re-check radar: slop_id now shows has_pending_rework=True, unscored_id still False
            r_after = await client.get("/api/v1/admin/ops/quality-radar", headers=headers)
            assert r_after.status_code == 200
            by_id = {item["id"]: item for item in r_after.json()["anomalies"] if item["content_type"] == "hotspot"}
            assert by_id[slop_id]["has_pending_rework"] is True
            assert by_id[unscored_id]["has_pending_rework"] is False

        await engine.dispose()

    asyncio.run(_run())


def test_desktop_pet_has_zero_spritesheet_preload_and_modular_pet_dir():
    """Guard against MB-level spritesheet preloading in DesktopPet & frontend/components/pet/*."""
    repo_root = Path(__file__).resolve().parents[2]
    pet_entry = repo_root / "frontend" / "components" / "DesktopPet.tsx"
    pet_dir = repo_root / "frontend" / "components" / "pet"

    assert pet_entry.is_file()
    assert pet_dir.is_dir(), "DesktopPet submodules should be extracted under frontend/components/pet/"

    pet_files = [pet_entry, *sorted(pet_dir.glob("*.ts*"))]
    assert len(pet_files) >= 4, "Expected modularized pet sub-files under frontend/components/pet/"

    combined_src = ""
    for f in pet_files:
        text_src = f.read_text(encoding="utf-8")
        combined_src += "\n" + text_src
        # Never reference or preload the 6.8MB spritesheet.webp files
        assert "spritesheet.webp" not in text_src, f"MB-level spritesheet must not be loaded in {f.name}"
        # Never eagerly preload all variants via `new Image()` on mount
        assert "new Image()" not in text_src, f"Eager new Image() preload found in {f.name}"

    # DesktopPet.tsx should stay significantly leaner than the legacy 2,567-line monolith
    entry_lines = len(pet_entry.read_text(encoding="utf-8").splitlines())
    assert entry_lines < 1500, f"DesktopPet.tsx still too large ({entry_lines} lines)"
    assert "isReadingDetailRoute" in pet_entry.read_text(encoding="utf-8")
