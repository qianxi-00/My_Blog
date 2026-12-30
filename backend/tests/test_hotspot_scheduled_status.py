"""Regression tests for HotTopic `status='scheduled'` (drip-release queue).

Ensures SQLAlchemy ORM hydration, admin list/filter/stats, and public 404 isolation
never crash with LookupError when `hot_topics.status = 'scheduled'` rows exist.
"""

from __future__ import annotations

import asyncio
from datetime import date, datetime
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.v1.hotspots import get_hotspots_admin_stats
from app.core.database import Base
from app.models.hot_topic import HotTopic
from app.services.hot_topic_service import get_hot_topic_detail, list_hot_topics
from fastapi import Response


def test_hot_topic_scheduled_status_orm_and_isolation():
    async def _run():
        engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        async with session_factory() as db:
            now = datetime.now()
            db.add_all(
                [
                    HotTopic(
                        topic_date=date(2026, 12, 30),
                        title="Published Frontier Paper",
                        slug="published-frontier-paper",
                        status="published",
                        published_at=now,
                    ),
                    HotTopic(
                        topic_date=date(2026, 12, 30),
                        title="Scheduled Drip Paper",
                        slug="scheduled-drip-paper",
                        status="scheduled",
                        published_at=None,
                    ),
                    HotTopic(
                        topic_date=date(2026, 12, 30),
                        title="Draft Paper",
                        slug="draft-paper",
                        status="draft",
                        published_at=None,
                    ),
                ]
            )
            await db.commit()

            # 1. Admin list returns all statuses including scheduled without LookupError
            admin_items, admin_total = await list_hot_topics(
                db, page=1, page_size=20, admin_mode=True
            )
            assert admin_total == 3
            assert {item.status for item in admin_items} == {"published", "scheduled", "draft"}

            # 2. Admin status filter = 'scheduled' works
            sched_items, sched_total = await list_hot_topics(
                db, page=1, page_size=20, status_filter="scheduled", admin_mode=True
            )
            assert sched_total == 1
            assert sched_items[0].slug == "scheduled-drip-paper"
            sched_id = sched_items[0].id

            # 3. Public list strictly excludes scheduled rows
            pub_items, pub_total = await list_hot_topics(
                db, page=1, page_size=20, admin_mode=False
            )
            assert pub_total == 1
            assert pub_items[0].status == "published"

            # 4. Detail lookup: admin sees scheduled row, public gets None (-> 404, never 500)
            admin_detail = await get_hot_topic_detail(db, sched_id, admin_mode=True)
            assert admin_detail is not None
            assert admin_detail.status == "scheduled"

            pub_detail = await get_hot_topic_detail(db, sched_id, admin_mode=False)
            assert pub_detail is None

            # 5. Admin stats reports scheduled count cleanly
            stats = await get_hotspots_admin_stats(
                response=Response(), db=db, admin=None  # type: ignore[arg-type]
            )
            assert stats.total == 3
            assert stats.published == 1
            assert stats.scheduled == 1
            assert stats.draft == 1
            assert stats.hidden == 0

        await engine.dispose()

    asyncio.run(_run())
