"""Tests for pipeline monitor stats consistency, rework requeue/rework APIs, 403/rework auto-retry, and contact_douyin defaults."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import httpx
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.v1 import admin_ops, settings as settings_api
from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.models.hot_topic import HotTopic
from app.models.hotspot_bulk import HotspotGenJob, HotspotReworkJob, HotspotTopicBank
from app.models.settings import DEFAULT_SETTINGS, SiteSetting
from app.models.user import User
from app.services.hotspot_pipeline import graph as pipeline_graph
from app.workers import hotspot_worker

CST = timezone(timedelta(hours=8))


def test_ainvoke_llm_guarded_retries_403_errors(monkeypatch):
    """HTTP 403 / WorkBuddy 11140 errors must auto-retry and succeed on healthy account."""
    calls = {"n": 0}

    class FakeLLM:
        async def ainvoke(self, messages):
            calls["n"] += 1
            if calls["n"] <= 3:
                raise RuntimeError(
                    "Error code: 403 - {'error': {'message': 'WorkBuddy AI: request illegal (HTTP 403, 11140)'}}"
                )
            return SimpleNamespace(content="ok-after-403-retry")

    async def _fast_sleep(_sec):
        return None

    monkeypatch.setattr(pipeline_graph.asyncio, "sleep", _fast_sleep)

    async def _run():
        resp = await pipeline_graph.ainvoke_llm_guarded(FakeLLM(), ["hi"], attempts=2, label="test-403")
        assert resp.content == "ok-after-403-retry"
        assert calls["n"] == 4

    asyncio.run(_run())


def test_worker_retry_policy_rework_3x_and_403_auto(tmp_path: Path, monkeypatch):
    """Rework failures retry 3 times (4 total runs); HTTP 403 auto-retries up to 6 times (7 total runs)."""
    db_file = tmp_path / "worker_retry.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        monkeypatch.setattr(hotspot_worker, "async_session_maker", SessionLocal)

        async with SessionLocal() as db:
            bank1 = HotspotTopicBank(
                source="arxiv_list", external_id="2612.00001", title="T1", status="pending"
            )
            bank2 = HotspotTopicBank(
                source="arxiv_list", external_id="2612.00002", title="T2", status="pending"
            )
            db.add_all([bank1, bank2])
            await db.flush()

            rw_normal = HotspotReworkJob(
                topic_id=bank1.id, mode="auto_polish_draft", priority=5, status="running", attempts=0
            )
            rw_403 = HotspotReworkJob(
                topic_id=bank2.id, mode="auto_polish_draft", priority=5, status="running", attempts=0
            )
            gen_403 = HotspotGenJob(
                topic_id=bank2.id,
                status="running",
                attempts=0,
                scheduled_at=datetime.now(CST).replace(tzinfo=None),
            )
            db.add_all([rw_normal, rw_403, gen_403])
            await db.commit()
            rw_normal_id, rw_403_id, gen_403_id = rw_normal.id, rw_403.id, gen_403.id

        # 1) Normal rework failure: attempts 1,2,3 -> pending (3 retries), attempt 4 -> failed
        for att in (1, 2, 3):
            async with SessionLocal() as db:
                await db.execute(
                    text("UPDATE hotspot_rework_jobs SET status='running', attempts=:a WHERE id=:id"),
                    {"a": att, "id": rw_normal_id},
                )
                await db.commit()
            await hotspot_worker._finish_rework_job(
                {"id": rw_normal_id, "mode": "auto_polish_draft", "topic_id": None},
                None,
                error="精修 3 轮后仍未达 85 分发布线（score=82）",
            )
            async with SessionLocal() as db:
                st = (await db.execute(text("SELECT status FROM hotspot_rework_jobs WHERE id=:id"), {"id": rw_normal_id})).scalar()
                assert st == "pending", f"expected pending on attempt {att}, got {st}"

        async with SessionLocal() as db:
            await db.execute(
                text("UPDATE hotspot_rework_jobs SET status='running', attempts=4 WHERE id=:id"),
                {"id": rw_normal_id},
            )
            await db.commit()
        await hotspot_worker._finish_rework_job(
            {"id": rw_normal_id, "mode": "auto_polish_draft", "topic_id": None},
            None,
            error="精修 3 轮后仍未达 85 分发布线（score=82）",
        )
        async with SessionLocal() as db:
            st = (await db.execute(text("SELECT status FROM hotspot_rework_jobs WHERE id=:id"), {"id": rw_normal_id})).scalar()
            assert st == "failed"

        # 2) HTTP 403 failure on rework & gen: stays pending even on attempt 4 and 6, fails on attempt 7
        err_403 = "Error code: 403 - WorkBuddy AI: request illegal (HTTP 403, 11140)"
        for att in (4, 6):
            async with SessionLocal() as db:
                await db.execute(
                    text("UPDATE hotspot_rework_jobs SET status='running', attempts=:a WHERE id=:id"),
                    {"a": att, "id": rw_403_id},
                )
                await db.execute(
                    text("UPDATE hotspot_gen_jobs SET status='running', attempts=:a WHERE id=:id"),
                    {"a": att, "id": gen_403_id},
                )
                await db.commit()
            await hotspot_worker._finish_rework_job(
                {"id": rw_403_id, "mode": "auto_polish_draft", "topic_id": None}, None, error=err_403
            )
            await hotspot_worker._finish_gen_job(gen_403_id, None, err_403)
            async with SessionLocal() as db:
                st_rw = (await db.execute(text("SELECT status FROM hotspot_rework_jobs WHERE id=:id"), {"id": rw_403_id})).scalar()
                st_gen = (await db.execute(text("SELECT status FROM hotspot_gen_jobs WHERE id=:id"), {"id": gen_403_id})).scalar()
                assert st_rw == "pending"
                assert st_gen == "pending"

        async with SessionLocal() as db:
            await db.execute(
                text("UPDATE hotspot_rework_jobs SET status='running', attempts=7 WHERE id=:id"),
                {"id": rw_403_id},
            )
            await db.commit()
        await hotspot_worker._finish_rework_job(
            {"id": rw_403_id, "mode": "auto_polish_draft", "topic_id": None}, None, error=err_403
        )
        async with SessionLocal() as db:
            st_rw = (await db.execute(text("SELECT status FROM hotspot_rework_jobs WHERE id=:id"), {"id": rw_403_id})).scalar()
            assert st_rw == "failed"

        await engine.dispose()

    asyncio.run(_run())


def test_pipeline_overview_full_today_and_rework_apis_and_contact_defaults(tmp_path: Path):
    """Verify full today job list consistency (>30 rows), job/rework requeue APIs, and contact_douyin defaults."""
    db_file = tmp_path / "ops_and_settings.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    app = FastAPI()
    app.include_router(admin_ops.router, prefix="/api/v1/admin/ops")
    app.include_router(settings_api.router, prefix="/api/v1/settings")

    async def _override_get_db():
        async with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        today_cst = datetime.now(CST).date()
        base_slot = datetime.combine(today_cst, datetime.min.time()) + timedelta(minutes=30)

        async with SessionLocal() as db:
            admin = User(
                username="ops_admin",
                email="ops@example.com",
                password_hash="x",
                display_name="OpsAdmin",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            for item in DEFAULT_SETTINGS:
                db.add(
                    SiteSetting(
                        key=item["key"],
                        value=item["value"],
                        type=item["type"],
                        description=item["description"],
                    )
                )
            ht = HotTopic(
                topic_date=today_cst,
                title="已成稿热点",
                slug="done-hotspot-1",
                summary="s",
                analysis_md="m",
                status="published",
                review_score=88,
            )
            db.add(ht)
            await db.flush()

            # Create 40 jobs today: 10 done (earliest), 2 failed (middle), 28 pending (latest)
            # Previously LIMIT 30 would truncate done & failed!
            failed_job_ids = []
            done_job_id = None
            failed_topic_id = None
            for idx in range(40):
                b = HotspotTopicBank(
                    source="arxiv_list",
                    external_id=f"2612.{10000 + idx}",
                    title=f"Today Paper {idx}",
                    status="pending",
                )
                db.add(b)
                await db.flush()
                if idx < 10:
                    st = "done"
                    hid = ht.id
                elif idx < 12:
                    st = "failed"
                    hid = None
                else:
                    st = "pending"
                    hid = None
                j = HotspotGenJob(
                    topic_id=b.id,
                    status=st,
                    attempts=3 if st == "failed" else 1,
                    scheduled_at=base_slot + timedelta(minutes=idx * 25),
                    hotspot_id=hid,
                    error="Error code: 403" if st == "failed" else None,
                )
                db.add(j)
                await db.flush()
                if idx == 0:
                    done_job_id = j.id
                if st == "failed":
                    failed_job_ids.append(j.id)
                    if failed_topic_id is None:
                        failed_topic_id = b.id

            rw_fail = HotspotReworkJob(
                topic_id=failed_topic_id,
                mode="auto_polish_draft",
                priority=5,
                status="failed",
                attempts=3,
                draft_md="## draft body",
                error="Error code: 403",
            )
            rw_done = HotspotReworkJob(
                hotspot_id=ht.id,
                mode="legacy_auto_polish",
                priority=1,
                status="done",
                before_score=70,
                after_score=89,
            )
            db.add_all([rw_fail, rw_done])
            await db.commit()
            token = create_access_token({"sub": str(admin.id), "role": admin.role})
            rw_fail_id, rw_done_id = rw_fail.id, rw_done.id

        headers = {"Authorization": f"Bearer {token}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1) pipeline-overview must return all 40 today jobs without truncation
            r_ov = await client.get("/api/v1/admin/ops/pipeline-overview", headers=headers)
            assert r_ov.status_code == 200
            ov = r_ov.json()
            assert ov["today_counts"]["total"] == 40
            assert ov["today_counts"]["done"] == 10
            assert ov["today_counts"]["failed"] == 2
            assert ov["today_counts"]["pending"] == 28
            assert len(ov["recent_jobs"]) == 40
            assert sum(1 for j in ov["recent_jobs"] if j["status"] == "done") == 10
            assert sum(1 for j in ov["recent_jobs"] if j["status"] == "failed") == 2

            # 2) Rework from Tab 1 done job
            r_jrw = await client.post(
                f"/api/v1/admin/ops/pipeline-jobs/{done_job_id}/rework",
                json={"mode": "admin_polish", "instruction": "补齐数值案例"},
                headers=headers,
            )
            assert r_jrw.status_code == 200
            assert r_jrw.json()["status"] == "pending"
            assert r_jrw.json()["priority"] == 10

            # 3) Requeue failed rework job resets attempts=0 and restores gen_job to polishing
            r_rwrq = await client.post(
                f"/api/v1/admin/ops/rework-jobs/{rw_fail_id}/requeue",
                json={"mode": "admin_full_rework", "instruction": "重跑一次"},
                headers=headers,
            )
            assert r_rwrq.status_code == 200
            rwrq_body = r_rwrq.json()
            assert rwrq_body["status"] == "pending"
            assert rwrq_body["attempts"] == 0
            assert rwrq_body["mode"] == "admin_full_rework"
            assert rwrq_body["priority"] == 10

            # 4) Requeue done rework job dedupes because done_job_id already queued active rework for ht.id
            r_done_rq = await client.post(
                f"/api/v1/admin/ops/rework-jobs/{rw_done_id}/requeue",
                json={"mode": "admin_polish"},
                headers=headers,
            )
            assert r_done_rq.status_code == 200
            assert r_done_rq.json()["deduped"] is True

            # 5) Public settings includes all 6 contact fields + douyin default
            r_pub = await client.get("/api/v1/settings/public")
            assert r_pub.status_code == 200
            contact = r_pub.json()["contact"]
            assert contact["email"] == "qianxi0725@foxmail.com"
            assert contact["github"] == "https://github.com/qianxi-00"
            assert contact["wechat"] == "k1964055097"
            assert contact["qq"] == "1964055097"
            assert contact["bilibili"] == "https://space.bilibili.com/1512128202?spm_id_from=333.1007.0.0"
            assert contact["douyin"] == "ck1964055097"

        await engine.dispose()

    asyncio.run(_run())


def test_materialize_hotspot_refreshes_series_siblings_and_neighbors(tmp_path: Path):
    """Publishing lesson N must refresh lesson 1..N-1 static JSONs so earlier chapters get next_lesson & updated directory."""
    import gzip
    import json
    from app.services import prerender_service

    db_file = tmp_path / "series_sync.db"
    mat_dir = tmp_path / "static-cache"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        today_cst = datetime.now(CST).date()
        t0 = datetime.now() - timedelta(hours=2)
        t1 = datetime.now() - timedelta(hours=1)

        async with SessionLocal() as db:
            l1 = HotTopic(
                topic_date=today_cst,
                title="第1讲：状态机",
                slug="agent-l1",
                summary="s1",
                analysis_md="## 第一讲正文\n内容",
                status="published",
                series_key="agent-engineering",
                series_title="Agent 工程与前沿智能体架构",
                lesson_order=1,
                difficulty_level="beginner",
                created_at=t0,
                published_at=t0,
            )
            db.add(l1)
            await db.commit()
            l1_id = l1.id

            # Materialize lesson 1 when only lesson 1 exists
            await prerender_service.materialize_hotspot(
                db, l1_id, refresh_globals=False, materialize_dir=mat_dir
            )

            p1 = mat_dir / "content" / "hotspots" / f"{l1_id}.json"
            d1_before = json.loads(p1.read_text(encoding="utf-8"))
            assert d1_before["series_info"]["published_count"] == 1
            assert d1_before["series_info"]["next_lesson"] is None

            # Now publish lesson 2 and materialize ONLY lesson 2
            l2 = HotTopic(
                topic_date=today_cst,
                title="第2讲：工具调用自愈",
                slug="agent-l2",
                summary="s2",
                analysis_md="## 第二讲正文\n内容",
                status="published",
                series_key="agent-engineering",
                series_title="Agent 工程与前沿智能体架构",
                lesson_order=2,
                difficulty_level="beginner",
                created_at=t1,
                published_at=t1,
            )
            db.add(l2)
            await db.commit()
            l2_id = l2.id

            await prerender_service.materialize_hotspot(
                db, l2_id, refresh_globals=False, materialize_dir=mat_dir
            )

            # Lesson 1's static JSON + .gz must now automatically have 2/12 & next_lesson == l2!
            d1_after = json.loads(p1.read_text(encoding="utf-8"))
            assert d1_after["series_info"]["published_count"] == 2
            assert [x["id"] for x in d1_after["series_info"]["lessons"]] == [l1_id, l2_id]
            assert d1_after["series_info"]["next_lesson"]["id"] == l2_id
            assert d1_after["prev"]["id"] == l2_id
            assert d1_after["next"] is None

            gz1 = json.loads(gzip.decompress((mat_dir / "content" / "hotspots" / f"{l1_id}.json.gz").read_bytes()).decode("utf-8"))
            assert gz1["series_info"]["next_lesson"]["id"] == l2_id

            # Now hide lesson 2 -> lesson 1 must automatically revert to published_count=1 & next_lesson=None
            l2.status = "hidden"
            await db.commit()
            await prerender_service.materialize_hotspot(
                db, l2_id, refresh_globals=False, materialize_dir=mat_dir
            )
            d1_reverted = json.loads(p1.read_text(encoding="utf-8"))
            assert d1_reverted["series_info"]["published_count"] == 1
            assert d1_reverted["series_info"]["next_lesson"] is None

        await engine.dispose()

    asyncio.run(_run())


def test_pipeline_overview_keeps_older_failed_and_pending_reworks(tmp_path: Path):
    """Older failed/pending rework jobs must never be truncated by >60 newer done rows."""
    db_file = tmp_path / "test_rework_truncation.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    app = FastAPI()
    app.include_router(admin_ops.router, prefix="/api/v1/admin/ops")

    async def _override_db():
        async with SessionLocal() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with SessionLocal() as db:
            admin = User(
                username="admin_rw",
                email="admin_rw@example.com",
                display_name="Admin RW",
                password_hash="x",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            await db.flush()

            ht = HotTopic(
                topic_date=datetime.now(CST).date(),
                title="Older Rework Target",
                slug="older-rework-target",
                summary="sum",
                analysis_md="body",
                status="published",
            )
            db.add(ht)
            await db.flush()

            # Insert 2 older failed + 1 older pending rework jobs first
            older_failed_1 = HotspotReworkJob(
                hotspot_id=ht.id,
                mode="admin_polish",
                priority=10,
                status="failed",
                attempts=4,
                error="score=78 below 85",
            )
            older_failed_2 = HotspotReworkJob(
                hotspot_id=ht.id,
                mode="auto_polish_draft",
                priority=5,
                status="failed",
                attempts=4,
                error="score=82 below 85",
            )
            older_pending = HotspotReworkJob(
                hotspot_id=ht.id,
                mode="admin_polish",
                priority=8,
                status="pending",
                attempts=0,
            )
            db.add_all([older_failed_1, older_failed_2, older_pending])
            await db.flush()
            expected_ids = {older_failed_1.id, older_failed_2.id, older_pending.id}

            # Insert 65 newer done rework jobs (would push older rows past LIMIT 60)
            db.add_all(
                [
                    HotspotReworkJob(
                        hotspot_id=ht.id,
                        mode="legacy_auto_polish",
                        priority=1,
                        status="done",
                        before_score=72,
                        after_score=89,
                    )
                    for _ in range(65)
                ]
            )
            await db.commit()
            token = create_access_token({"sub": str(admin.id), "role": admin.role})

        headers = {"Authorization": f"Bearer {token}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            r = await client.get("/api/v1/admin/ops/pipeline-overview", headers=headers)
            assert r.status_code == 200
            ov = r.json()
            assert ov["rework_counts"]["failed"] == 2
            assert ov["rework_counts"]["pending"] == 1
            assert ov["rework_counts"]["done"] == 65
            returned = ov["recent_rework_jobs"]
            returned_ids = {j["id"] for j in returned}
            assert expected_ids.issubset(returned_ids)
            assert sum(1 for j in returned if j["status"] == "failed") == 2
            assert sum(1 for j in returned if j["status"] == "pending") == 1
            assert sum(1 for j in returned if j["status"] == "done") == 60

        await engine.dispose()

    asyncio.run(_run())
