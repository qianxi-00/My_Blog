"""Wave 10 Backend Paper Trends API tests (GET /api/v1/papers/trends):
1. Pure unit tests for 12-month window generation & trend aggregation
2. GET /api/v1/papers/trends integration tests:
   - Pure scalar read-only SQL (zero analysis_md reads, strict published-only, zero PII)
   - 12-month ascending series with paper counts, GitHub code_ratio, 90+ hall_of_fame_ratio, avg_score
   - Summary metrics (window_total, overall_code_ratio, overall_hall_of_fame_ratio, peak_month, delta)
   - High-frequency open-source stack tags (open_source_tags)
   - Optional months & category filtering + 422 validation
   - 120s bytes cache + weak ETag / 304 Not Modified + fast hot cache response
"""

from __future__ import annotations

import asyncio
import sys
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from pathlib import Path

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401 - register ORM metadata
from app.models.admin import Admin  # noqa: F401
from app.models.comment import Comment  # noqa: F401
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.api.v1 import papers as papers_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Tag
from app.models.hot_topic import HotTopic, HotTopicSource, HotTopicTag
from app.models.user import User


def _shift_ym_date(base: date, delta_months: int, day: int = 10) -> date:
    y, m = papers_module._shift_year_month(base.year, base.month, delta_months)
    return date(y, m, min(day, 28))


def test_month_window_and_year_month_helpers():
    win = papers_module._build_month_window(12, "2026-12")
    assert len(win) == 12
    assert win[0] == "2026-01"
    assert win[-1] == "2026-12"

    cross_year = papers_module._build_month_window(6, "2026-02")
    assert cross_year == ["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"]

    assert papers_module._extract_item_year_month({"topic_date": "2026-11-18"}) == "2026-11"
    assert papers_module._extract_item_year_month({"published_at": "2026-07-03T12:00:00Z"}) == "2026-07"
    assert papers_module._extract_item_year_month({"topic_date": "invalid"}) is None


@asynccontextmanager
async def isolated_trends_app(tmp_path: Path):
    db_file = tmp_path / "wave10_papers_trends.db"
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    session_maker = async_sessionmaker(
        engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    test_app = FastAPI()
    test_app.include_router(papers_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        pw_hash = await get_password_hash("TrendsTest123!")
        today = datetime.now(timezone.utc).date()
        d_m0 = _shift_ym_date(today, 0, 12)
        d_m1 = _shift_ym_date(today, -1, 15)
        d_m2 = _shift_ym_date(today, -2, 8)
        d_old = _shift_ym_date(today, -15, 5)  # Outside 12-month window

        async with session_maker() as session:
            session.add(
                User(
                    username="qianxi_trends",
                    email="trends-secret-pii@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
            )
            t_vllm = Tag(name="vLLM", slug="vllm")
            t_mla = Tag(name="FlashMLA", slug="flashmla")
            t_grpo = Tag(name="GRPO", slug="grpo")
            session.add_all([t_vllm, t_mla, t_grpo])
            await session.flush()

            # Current month (m0): 2 papers -> both have GitHub code (100% code_ratio), 1 is 90+ (50% hof)
            p1 = HotTopic(
                topic_date=d_m0,
                title="FlashMLA Hopper 内核优化实录",
                slug="trend-p1",
                summary="DeepSeek MLA 解码算子开源实测。",
                analysis_md="# SHOULD NOT BE LOADED",
                key_points_json={"tags": ["CUDA", "MLA"]},
                heat_score=95.0,
                status="published",
                primary_category="AI基础设施",
                review_score=93,
                published_at=datetime(d_m0.year, d_m0.month, d_m0.day, 9, 0, tzinfo=timezone.utc),
            )
            p2 = HotTopic(
                topic_date=d_m0,
                title="vLLM 推理引擎 FP8 调度实战",
                slug="trend-p2",
                summary="vLLM 开源推理框架调度基准测试。",
                analysis_md="# SHOULD NOT BE LOADED",
                key_points_json={"tags": ["CUDA"]},
                heat_score=88.0,
                status="published",
                primary_category="AI基础设施",
                review_score=87,
                published_at=datetime(d_m0.year, d_m0.month, d_m0.day, 12, 0, tzinfo=timezone.utc),
            )

            # Previous month (m1): 2 papers -> 1 has GitHub code (50% code_ratio), 1 is 90+ (50% hof)
            p3 = HotTopic(
                topic_date=d_m1,
                title="GRPO 后训练强化学习开源实现",
                slug="trend-p3",
                summary="基于 vLLM 加速的 GRPO 采样训练框架。",
                analysis_md="# SHOULD NOT BE LOADED",
                key_points_json={"tags": ["RLVR"]},
                heat_score=92.0,
                status="published",
                primary_category="AI模型",
                review_score=91,
                published_at=datetime(d_m1.year, d_m1.month, d_m1.day, 10, 0, tzinfo=timezone.utc),
            )
            p4 = HotTopic(
                topic_date=d_m1,
                title="长上下文注意力理论边界综述",
                slug="trend-p4",
                summary="纯理论论文，无开源代码仓库。",
                analysis_md="# SHOULD NOT BE LOADED",
                key_points_json={},
                heat_score=84.0,
                status="published",
                primary_category="AI模型",
                review_score=86,
                published_at=datetime(d_m1.year, d_m1.month, d_m1.day, 14, 0, tzinfo=timezone.utc),
            )

            # Two months ago (m2): 1 paper -> no GitHub code (0% code_ratio), 90+ (100% hof)
            p5 = HotTopic(
                topic_date=d_m2,
                title="多模态世界模型基准评估",
                slug="trend-p5",
                summary="前沿世界模型评测基准。",
                analysis_md="# SHOULD NOT BE LOADED",
                key_points_json={},
                heat_score=90.0,
                status="published",
                primary_category="AI应用",
                review_score=92,
                published_at=datetime(d_m2.year, d_m2.month, d_m2.day, 8, 0, tzinfo=timezone.utc),
            )

            # Old paper outside 12-month window
            p_old = HotTopic(
                topic_date=d_old,
                title="十五个月前的历史归档论文",
                slug="trend-old",
                summary="超出 12 个月窗口的历史论文。",
                heat_score=70.0,
                status="published",
                primary_category="AI模型",
                review_score=95,
                published_at=datetime(d_old.year, d_old.month, d_old.day, 8, 0, tzinfo=timezone.utc),
            )

            # Draft & hidden in m0 — MUST NEVER BE COUNTED
            p_draft = HotTopic(
                topic_date=d_m0,
                title="未发布草稿不可计入趋势",
                slug="trend-draft",
                summary="https://github.com/secret/draft-only",
                heat_score=99.0,
                status="draft",
                primary_category="AI基础设施",
                review_score=99,
                published_at=datetime(d_m0.year, d_m0.month, d_m0.day, 15, 0, tzinfo=timezone.utc),
            )
            p_hidden = HotTopic(
                topic_date=d_m0,
                title="隐藏论文不可计入趋势",
                slug="trend-hidden",
                summary="arXiv:2612.99999",
                heat_score=99.0,
                status="hidden",
                primary_category="AI模型",
                review_score=98,
                published_at=datetime(d_m0.year, d_m0.month, d_m0.day, 16, 0, tzinfo=timezone.utc),
            )

            session.add_all([p1, p2, p3, p4, p5, p_old, p_draft, p_hidden])
            await session.flush()

            session.add_all(
                [
                    HotTopicSource(
                        topic_id=p1.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2612.10001",
                        quality_score=95,
                    ),
                    HotTopicSource(
                        topic_id=p1.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/deepseek-ai/FlashMLA",
                        quality_score=96,
                    ),
                    HotTopicSource(
                        topic_id=p2.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/vllm-project/vllm",
                        quality_score=94,
                    ),
                    HotTopicSource(
                        topic_id=p3.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2611.20002",
                        quality_score=93,
                    ),
                    HotTopicSource(
                        topic_id=p3.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/open-r1/grpo-trainer",
                        quality_score=92,
                    ),
                    HotTopicSource(
                        topic_id=p4.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2611.20003",
                        quality_score=88,
                    ),
                    HotTopicSource(
                        topic_id=p5.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2610.30004",
                        quality_score=91,
                    ),
                    HotTopicSource(
                        topic_id=p_draft.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/secret/draft-only",
                        quality_score=99,
                    ),
                ]
            )

            session.add_all(
                [
                    HotTopicTag(topic_id=p1.id, tag_id=t_mla.id),
                    HotTopicTag(topic_id=p1.id, tag_id=t_vllm.id),
                    HotTopicTag(topic_id=p2.id, tag_id=t_vllm.id),
                    HotTopicTag(topic_id=p3.id, tag_id=t_grpo.id),
                    HotTopicTag(topic_id=p3.id, tag_id=t_vllm.id),
                ]
            )
            await session.commit()

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "ym0": f"{d_m0.year:04d}-{d_m0.month:02d}",
                "ym1": f"{d_m1.year:04d}-{d_m1.month:02d}",
                "ym2": f"{d_m2.year:04d}-{d_m2.month:02d}",
            }
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_papers_trends_series_summary_os_tags_etag_and_isolation(tmp_path: Path):
    async def _run():
        async with isolated_trends_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ym0, ym1, ym2 = env["ym0"], env["ym1"], env["ym2"]

            resp = await client.get("/api/v1/papers/trends")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # Zero PII & strict published isolation
            assert "trends-secret-pii@example.com" not in resp.text
            assert "未发布草稿不可计入趋势" not in resp.text
            assert "隐藏论文不可计入趋势" not in resp.text
            assert "SHOULD NOT BE LOADED" not in resp.text

            data = resp.json()
            assert data["months"] == 12
            assert data["category"] is None
            series = data["series"]
            assert len(series) == 12
            assert [pt["month"] for pt in series] == sorted(pt["month"] for pt in series)

            by_ym = {pt["month"]: pt for pt in series}
            assert by_ym[ym0]["total"] == 2
            assert by_ym[ym0]["with_code_count"] == 2
            assert by_ym[ym0]["code_ratio"] == 100.0
            assert by_ym[ym0]["hall_of_fame_count"] == 1
            assert by_ym[ym0]["hall_of_fame_ratio"] == 50.0
            assert by_ym[ym0]["avg_score"] == 90.0

            assert by_ym[ym1]["total"] == 2
            assert by_ym[ym1]["with_code_count"] == 1
            assert by_ym[ym1]["code_ratio"] == 50.0
            assert by_ym[ym1]["hall_of_fame_count"] == 1

            assert by_ym[ym2]["total"] == 1
            assert by_ym[ym2]["with_code_count"] == 0
            assert by_ym[ym2]["code_ratio"] == 0.0
            assert by_ym[ym2]["hall_of_fame_count"] == 1
            assert by_ym[ym2]["hall_of_fame_ratio"] == 100.0

            # Summary excludes p_old (15 months ago) and drafts/hidden -> 5 papers in 12-month window
            summary = data["summary"]
            assert summary["window_months"] == 12
            assert summary["window_total"] == 5
            assert summary["window_with_code"] == 3
            assert summary["window_hall_of_fame"] == 3
            assert summary["overall_code_ratio"] == 60.0
            assert summary["overall_hall_of_fame_ratio"] == 60.0
            assert summary["latest_month"] == ym0
            assert summary["latest_code_ratio"] == 100.0
            assert summary["code_ratio_delta_pct"] == 50.0  # 100.0 - 50.0

            # High-frequency open-source stack tags: vLLM appears in all 3 with-code papers
            os_tags = data["open_source_tags"]
            assert len(os_tags) >= 2
            assert os_tags[0]["name"] == "vLLM"
            assert os_tags[0]["with_code_count"] == 3
            assert os_tags[0]["code_ratio"] == 100.0

            # Weak ETag / 304 Not Modified & fast hot cache
            t0 = time.perf_counter()
            r304 = await client.get("/api/v1/papers/trends", headers={"If-None-Match": etag})
            ms_304 = (time.perf_counter() - t0) * 1000.0
            assert r304.status_code == 304
            assert ms_304 < 25.0

            t1 = time.perf_counter()
            r_hot = await client.get("/api/v1/papers/trends")
            ms_hot = (time.perf_counter() - t1) * 1000.0
            assert r_hot.status_code == 200
            assert ms_hot < 25.0

    asyncio.run(_run())


def test_papers_trends_filters_and_validation(tmp_path: Path):
    async def _run():
        async with isolated_trends_app(tmp_path) as env:
            client: AsyncClient = env["client"]

            r_cat = await client.get("/api/v1/papers/trends?months=6&category=AI基础设施")
            assert r_cat.status_code == 200
            d_cat = r_cat.json()
            assert d_cat["months"] == 6
            assert d_cat["category"] == "AI基础设施"
            assert len(d_cat["series"]) == 6
            assert d_cat["summary"]["window_total"] == 2
            assert d_cat["summary"]["overall_code_ratio"] == 100.0

            # Invalid months -> 422
            assert (await client.get("/api/v1/papers/trends?months=1")).status_code == 422
            assert (await client.get("/api/v1/papers/trends?months=48")).status_code == 422

    asyncio.run(_run())
