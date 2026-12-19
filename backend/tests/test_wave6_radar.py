"""Wave 6 Backend Tech Radar API tests:
1. GET /api/v1/radar/overview (120s cache + ETag/304, <25ms hot response, pure scalar SQL)
2. 32 blips across 4 quadrants x 4 rings with live article/hotspot evidence, avg_review_score & 30d momentum
3. Strict published-only filter & zero PII leakage
4. Boundary-aware short-token matching (e.g. 'url'/'template' must not falsely trigger 'rl'/'mla')
5. Monthly quadrant trend aggregation & 5 paradigm evolution milestone links
"""

from __future__ import annotations

import asyncio
import sys
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401 - 注册全部 ORM 元数据
from app.models.admin import Admin  # noqa: F401
from app.models.comment import Comment  # noqa: F401
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.api.v1 import radar as radar_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Article, ArticleTag, Tag
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.user import User


@asynccontextmanager
async def isolated_radar_app(tmp_path: Path):
    """挂载 radar.router 到隔离临时 FastAPI() + SQLite 实例。"""
    db_file = tmp_path / "wave6_radar_test.db"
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
    test_app.include_router(radar_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        pw_hash = await get_password_hash("RadarTest123!")
        now = datetime.now(timezone.utc)
        today = now.date()
        prev_month_dt = now - timedelta(days=40)
        prev_month_date = prev_month_dt.date()

        async with session_maker() as session:
            author = User(
                username="qianxi_radar",
                email="radar-secret-pii@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            t_mla = Tag(name="MLA", slug="mla")
            t_muon = Tag(name="Muon", slug="muon")
            t_grpo = Tag(name="GRPO", slug="grpo")
            t_sag2 = Tag(name="Agentic-SAG2", slug="agentic-sag2")
            t_vla = Tag(name="VLA", slug="vla")
            session.add_all([t_mla, t_muon, t_grpo, t_sag2, t_vla])
            await session.flush()

            art_mla = Article(
                title="DeepSeek MLA 低秩注意力与 KV-Cache 压缩手算",
                slug="radar-art-mla",
                summary="详解 Multi-Head Latent Attention 与矩阵吸收工程实践。",
                content_md="# 正文不应被 radar overview 读取",
                category="AI基础设施",
                author_id=author.id,
                status="published",
                view_count=2400,
                like_count=88,
                published_at=now - timedelta(days=3),
            )
            art_muon = Article(
                title="Muon 优化器：五步 Newton-Schulz 矩阵正交化原理",
                slug="radar-art-muon",
                summary="对比 AdamW 显存占用与病态曲率收敛效率。",
                content_md="# Muon",
                category="AI模型",
                author_id=author.id,
                status="published",
                view_count=1520,
                like_count=51,
                published_at=prev_month_dt,
            )
            art_draft = Article(
                title="草稿 MLA 与 GRPO 秘密文档严禁泄露",
                slug="radar-art-draft",
                summary="内部未发布草稿",
                content_md="# draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
                published_at=now,
            )
            session.add_all([art_mla, art_muon, art_draft])
            await session.flush()

            session.add_all(
                [
                    ArticleTag(article_id=art_mla.id, tag_id=t_mla.id),
                    ArticleTag(article_id=art_muon.id, tag_id=t_muon.id),
                ]
            )

            hot_grpo = HotTopic(
                topic_date=today - timedelta(days=2),
                title="DeepSeek-R1 与 GRPO 可验证奖励 RLVR 深度精读",
                slug="radar-hot-grpo",
                summary="剖析组内相对优势如何去除 Critic 并激发推理涌现。",
                analysis_md="# analysis",
                heat_score=96.0,
                status="published",
                primary_category="AI模型",
                topic_tag="训练与微调",
                series_key="rl-post-training",
                series_title="强化学习与大模型后训练",
                review_score=94,
                published_at=now - timedelta(days=2),
            )
            hot_sag2 = HotTopic(
                topic_date=today - timedelta(days=5),
                title="Agentic-SAG2 零向量超图检索与 SQLite FTS5 BM25 实践",
                slug="radar-hot-sag2",
                summary="抛弃臃肿向量库，用 BM25 与多跳超图实现可审计检索。",
                analysis_md="# sag2",
                heat_score=93.0,
                status="published",
                primary_category="AI应用",
                topic_tag="Agent工程",
                series_key="agent-engineering",
                series_title="生产级 AI Agent 工程",
                review_score=92,
                published_at=now - timedelta(days=5),
            )
            hot_vla_old = HotTopic(
                topic_date=prev_month_date,
                title="VLA 视觉-语言-动作分块与具身机器人操控",
                slug="radar-hot-vla",
                summary="分析 Diffusion Policy 与 Action Chunking 在灵巧操作中的收益。",
                analysis_md="# vla",
                heat_score=89.5,
                status="published",
                primary_category="具身智能",
                topic_tag="具身智能",
                series_key="embodied-zero-to-vla",
                series_title="具身智能从零到 VLA",
                review_score=90,
                published_at=prev_month_dt,
            )
            # 边界噪声测试：包含 "url" 与 "template" 子串，严禁误匹配 rl / mla
            hot_noise = HotTopic(
                topic_date=today - timedelta(days=1),
                title="HTML Template 与 URL 规范化前端小记",
                slug="radar-hot-noise",
                summary="讨论浏览器 URL 编码与模板语法。",
                analysis_md="# noise",
                heat_score=70.0,
                status="published",
                primary_category="前端工程",
                topic_tag="工程工具",
                review_score=85,
                published_at=now - timedelta(days=1),
            )
            hot_hidden = HotTopic(
                topic_date=today,
                title="隐藏 GRPO 热点严禁出现",
                slug="radar-hot-hidden",
                summary="隐藏状态",
                analysis_md="# hidden",
                heat_score=99.0,
                status="hidden",
                primary_category="AI模型",
                review_score=99,
            )
            session.add_all([hot_grpo, hot_sag2, hot_vla_old, hot_noise, hot_hidden])
            await session.flush()

            session.add_all(
                [
                    HotTopicTag(topic_id=hot_grpo.id, tag_id=t_grpo.id),
                    HotTopicTag(topic_id=hot_sag2.id, tag_id=t_sag2.id),
                    HotTopicTag(topic_id=hot_vla_old.id, tag_id=t_vla.id),
                ]
            )
            await session.commit()

            ids_map = {
                "art_mla": art_mla.id,
                "art_muon": art_muon.id,
                "art_draft": art_draft.id,
                "hot_grpo": hot_grpo.id,
                "hot_sag2": hot_sag2.id,
                "hot_vla": hot_vla_old.id,
                "hot_noise": hot_noise.id,
                "hot_hidden": hot_hidden.id,
            }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_radar_overview_schema_matching_etag_and_zero_pii(tmp_path: Path):
    async def _run():
        async with isolated_radar_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/radar/overview")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # 零 PII 与草稿/隐藏严格隔离
            assert "radar-secret-pii@example.com" not in resp.text
            assert "草稿 MLA 与 GRPO 秘密文档严禁泄露" not in resp.text
            assert "隐藏 GRPO 热点严禁出现" not in resp.text

            data = resp.json()
            summary = data["summary"]
            assert 28 <= summary["total_blips"] <= 36
            assert summary["total_blips"] == 32
            assert summary["total_articles"] == 2
            assert summary["total_hotspots"] == 4
            assert summary["avg_review_score"] is not None
            assert set(summary["ring_counts"].keys()) == {"adopt", "trial", "assess", "hold"}
            assert set(summary["quadrant_stats"].keys()) == {"architecture", "inference", "alignment", "agents"}
            assert sum(summary["ring_counts"].values()) == 32

            # 验证核心技术点命中与实证关联
            blips = data["blips"]
            assert len(blips) == 32

            mla_blip = blips["gqa-mla"]
            assert mla_blip["matched_article_count"] == 1
            assert mla_blip["top_articles"][0]["url"] == f"/articles/{ids['art_mla']}"
            assert mla_blip["recent_30d_count"] >= 1
            # 噪声 "Template" 不可误命中 MLA
            assert all(h["id"] != ids["hot_noise"] for h in mla_blip["top_hotspots"])

            muon_blip = blips["muon-optimizer"]
            assert muon_blip["matched_article_count"] == 1
            assert muon_blip["top_articles"][0]["id"] == ids["art_muon"]
            assert muon_blip["prev_30d_count"] == 1

            grpo_blip = blips["grpo-rlvr"]
            assert grpo_blip["matched_hotspot_count"] == 1
            assert grpo_blip["avg_review_score"] == 94.0
            assert grpo_blip["top_hotspots"][0]["url"] == f"/hotspots/{ids['hot_grpo']}"
            # 噪声 "URL" 不可误命中 GRPO/RL
            assert all(h["id"] != ids["hot_noise"] for h in grpo_blip["top_hotspots"])

            sag2_blip = blips["agentic-sag2"]
            assert sag2_blip["matched_hotspot_count"] == 1
            assert sag2_blip["top_hotspots"][0]["id"] == ids["hot_sag2"]

            sqlite_blip = blips["sqlite-wal-fts5"]
            assert sqlite_blip["matched_hotspot_count"] == 1

            vla_blip = blips["vla-action-chunking"]
            assert vla_blip["matched_hotspot_count"] == 1
            assert vla_blip["top_hotspots"][0]["id"] == ids["hot_vla"]

            # 月度研究趋势按月正序排列且覆盖四象限计数
            trends = data["monthly_trends"]
            assert len(trends) >= 2
            months = [t["month"] for t in trends]
            assert months == sorted(months)
            assert sum(t["total"] for t in trends) == 6

            # 范式演进里程碑关联站内长文直达链接
            ms_links = data["milestone_links"]
            assert any(doc["url"] == f"/articles/{ids['art_muon']}" for doc in ms_links["opt-muon"])
            assert any(doc["url"] == f"/hotspots/{ids['hot_grpo']}" for doc in ms_links["rl-grpo"])
            assert any(doc["url"] == f"/articles/{ids['art_mla']}" for doc in ms_links["attn-mla"])
            assert any(doc["url"] == f"/hotspots/{ids['hot_sag2']}" for doc in ms_links["ret-sag2"])

            # ETag 304 命中 & 热缓存延迟 < 25ms
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/radar/overview", headers={"If-None-Match": etag})
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert elapsed_ms < 25.0

            # 热缓存 200 延迟同样 < 25ms
            t1 = time.perf_counter()
            resp_hot = await client.get("/api/v1/radar/overview")
            hot_ms = (time.perf_counter() - t1) * 1000.0
            assert resp_hot.status_code == 200
            assert hot_ms < 25.0

    asyncio.run(_run())


def test_radar_overview_months_param_validation(tmp_path: Path):
    async def _run():
        async with isolated_radar_app(tmp_path) as env:
            client: AsyncClient = env["client"]

            ok_resp = await client.get("/api/v1/radar/overview?months=6")
            assert ok_resp.status_code == 200

            bad_low = await client.get("/api/v1/radar/overview?months=1")
            assert bad_low.status_code == 422

            bad_high = await client.get("/api/v1/radar/overview?months=99")
            assert bad_high.status_code == 422

    asyncio.run(_run())
