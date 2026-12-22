"""Wave 7 Backend Benchmarks Arena API tests:
1. GET /api/v1/benchmarks/matrix (120s cache + ETag/304, <25ms hot response, pure scalar SQL)
2. 36 representative 2026-12 open & closed models (14 frontier / 12 open-large / 10 small-edge)
3. Automatic site article & high-score hotspot family linking (counts + Top direct URLs + avg review score)
4. Strict published-only filter & zero PII leakage
5. Boundary-aware short-token matching (e.g. 'template' must not falsely hit MLA; 'bo3x' must not hit o3)
6. Query filter (?license=open / ?license=closed / invalid 422)
"""

from __future__ import annotations

import asyncio
import os
import sys
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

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
from app.api.v1 import benchmarks as benchmarks_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Article, ArticleTag, Tag
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.user import User


@asynccontextmanager
async def isolated_benchmarks_app(tmp_path: Path):
    """Mount benchmarks.router onto an isolated temporary FastAPI() + SQLite instance."""
    db_file = tmp_path / "wave7_benchmarks_test.db"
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
    test_app.include_router(benchmarks_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        pw_hash = await get_password_hash("BenchTest123!")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            author = User(
                username="qianxi_bench",
                email="bench-secret-pii@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            t_ds = Tag(name="DeepSeek", slug="deepseek")
            t_qwen = Tag(name="Qwen3.8", slug="qwen3-8")
            t_claude = Tag(name="Claude", slug="claude")
            session.add_all([t_ds, t_qwen, t_claude])
            await session.flush()

            art_ds = Article(
                title="DeepSeek-V4.1 MLA 低秩注意力与 671B MoE 推理拆解",
                slug="bench-art-deepseek",
                summary="手算 DeepSeek MLA KV-Cache 压缩比与 8×H800 FP8 吞吐边界。",
                content_md="# 正文大字段不应被标量 SQL 读取",
                category="AI基础设施",
                author_id=author.id,
                status="published",
                view_count=3200,
                like_count=128,
                published_at=now - timedelta(days=2),
            )
            art_qwen = Article(
                title="Qwen3.8-235B-A22B 混合思考与 4-KV 头 GQA 工程分析",
                slug="bench-art-qwen",
                summary="对比 Qwen3.8 22B 激活参数在本地 Mac Studio M4 Ultra 上的 INT4 实测。",
                content_md="# Qwen",
                category="AI模型",
                author_id=author.id,
                status="published",
                view_count=2100,
                like_count=76,
                published_at=now - timedelta(days=5),
            )
            art_draft = Article(
                title="草稿 DeepSeek 内部未公开测试严禁泄露",
                slug="bench-art-draft",
                summary="内部草稿",
                content_md="# draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
                published_at=now,
            )
            session.add_all([art_ds, art_qwen, art_draft])
            await session.flush()

            session.add_all(
                [
                    ArticleTag(article_id=art_ds.id, tag_id=t_ds.id),
                    ArticleTag(article_id=art_qwen.id, tag_id=t_qwen.id),
                ]
            )

            hot_ds = HotTopic(
                topic_date=today - timedelta(days=1),
                title="DeepSeek-R1 与 GRPO 后训练范式深度精读",
                slug="bench-hot-deepseek",
                summary="解析 RLVR 可验证奖励与长思维链涌现机制。",
                analysis_md="# analysis",
                heat_score=97.0,
                status="published",
                primary_category="AI模型",
                topic_tag="训练与微调",
                series_key="rl-post-training",
                series_title="强化学习与大模型后训练",
                review_score=95,
                published_at=now - timedelta(days=1),
            )
            hot_claude = HotTopic(
                topic_date=today - timedelta(days=3),
                title="Claude Agent 与 MCP 只读工具沙箱生产架构",
                slug="bench-hot-claude",
                summary="剖析 Anthropic Claude 4.5 在多步工具编排与安全隔离中的设计。",
                analysis_md="# claude",
                heat_score=92.5,
                status="published",
                primary_category="AI应用",
                topic_tag="Agent工程",
                series_key="agent-engineering",
                series_title="生产级 AI Agent 工程",
                review_score=91,
                published_at=now - timedelta(days=3),
            )
            # 噪声标题：含 "template" 和 "bo3x"，严禁误触发 mla 或 o3
            hot_noise = HotTopic(
                topic_date=today - timedelta(days=1),
                title="HTML Template 引擎与 bo3x 压缩算法小记",
                slug="bench-hot-noise",
                summary="前端模板解析器与无损压缩格式说明。",
                analysis_md="# noise",
                heat_score=70.0,
                status="published",
                primary_category="前端工程",
                topic_tag="工程工具",
                review_score=86,
                published_at=now - timedelta(days=1),
            )
            hot_hidden = HotTopic(
                topic_date=today,
                title="隐藏 Qwen3.8 热点严禁泄露",
                slug="bench-hot-hidden",
                summary="hidden",
                analysis_md="# hidden",
                heat_score=99.0,
                status="hidden",
                primary_category="AI模型",
                review_score=99,
            )
            session.add_all([hot_ds, hot_claude, hot_noise, hot_hidden])
            await session.flush()

            session.add_all(
                [
                    HotTopicTag(topic_id=hot_ds.id, tag_id=t_ds.id),
                    HotTopicTag(topic_id=hot_claude.id, tag_id=t_claude.id),
                ]
            )
            await session.commit()

            ids_map = {
                "art_ds": art_ds.id,
                "art_qwen": art_qwen.id,
                "art_draft": art_draft.id,
                "hot_ds": hot_ds.id,
                "hot_claude": hot_claude.id,
                "hot_noise": hot_noise.id,
                "hot_hidden": hot_hidden.id,
            }

        transport = ASGITransport(app=test_app)
        missing_snap = str(tmp_path / "nonexistent_live_snapshot.json")
        with patch.dict(os.environ, {"BENCHMARKS_LIVE_SNAPSHOT_PATH": missing_snap}, clear=False):
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_benchmarks_matrix_schema_linking_etag_and_zero_pii(tmp_path: Path):
    async def _run():
        async with isolated_benchmarks_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/benchmarks/matrix")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # Zero PII & strict published-only isolation
            assert "bench-secret-pii@example.com" not in resp.text
            assert "草稿 DeepSeek 内部未公开测试严禁泄露" not in resp.text
            assert "隐藏 Qwen3.8 热点严禁泄露" not in resp.text

            data = resp.json()
            summary = data["summary"]
            models = data["models"]

            # 36 representative 2026-12 curated models (14 frontier + 12 open-large + 10 small-edge)
            assert len(models) == 36
            assert summary["total_models"] == 36
            assert summary["open_models"] + summary["closed_models"] == len(models)
            assert summary["open_models"] == 22
            assert summary["closed_models"] == 14
            assert summary["site_total_articles"] == 2
            assert summary["site_total_hotspots"] == 3
            assert data["sync_meta"]["live_snapshot_loaded"] is False
            assert data["sync_meta"]["auto_admitted_count"] == 0

            by_id = {m["id"]: m for m in models}
            for req_id in (
                "claude-opus-5-6",
                "claude-fable-5-2",
                "gpt-6-3-astra",
                "claude-sonnet-5-6",
                "gemini-4-neon",
                "deepseek-v4-1-flash",
                "deepseek-v4-pro",
                "qwen3-8-235b-a22b",
                "llama-4-maverick",
                "mistral-large-4",
                "qwen4-35b-a3b",
                "gemma-4-e4b",
            ):
                assert req_id in by_id, f"missing flagship model: {req_id}"

            assert by_id["gemma-4-e4b"]["attention_type"] == "MHA"

            # Verify open models expose complete architecture dimensions for KV-Cache math
            for m in models:
                assert m["attention_type"] in ("MLA", "GQA", "MHA", "Hybrid-GQA")
                assert m["model_tier"] in ("frontier", "open-large", "small-edge")
                assert m["score_source"] == "baseline-calibrated"
                assert m["is_auto_admitted"] is False
                assert 0 < m["pricing"]["blended_per_m_usd"] < 100
                for score_key in ("overall", "coding", "math_reasoning", "agent_tooling"):
                    assert 40 <= m["scores"][score_key] <= 100
                if m["license_type"] == "open":
                    assert m["total_params_b"] and m["total_params_b"] > 0
                    assert m["active_params_b"] and m["active_params_b"] <= m["total_params_b"]
                    assert m["fp8_vram_gb"] and m["fp8_vram_gb"] > 0
                    assert m["layers"] and m["hidden_dim"] and m["num_heads"] and m["kv_heads"]

            # Verify DeepSeek family linked to both original article & high-score hotspot
            ds_ev = by_id["deepseek-v4-1-flash"]["evidence"]
            assert ds_ev["article_count"] == 1
            assert ds_ev["hotspot_count"] == 1
            assert ds_ev["avg_review_score"] == 95.0
            assert ds_ev["top_articles"][0]["url"] == f"/articles/{ids['art_ds']}"
            assert ds_ev["top_hotspots"][0]["url"] == f"/hotspots/{ids['hot_ds']}"
            assert all(h["id"] != ids["hot_noise"] for h in ds_ev["top_hotspots"])

            # Verify Qwen & Claude evidence linking
            qwen_ev = by_id["qwen3-8-235b-a22b"]["evidence"]
            assert qwen_ev["article_count"] == 1
            assert qwen_ev["top_articles"][0]["id"] == ids["art_qwen"]

            claude_ev = by_id["claude-sonnet-5-6"]["evidence"]
            assert claude_ev["hotspot_count"] == 1
            assert claude_ev["top_hotspots"][0]["url"] == f"/hotspots/{ids['hot_claude']}"

            # Noise "bo3x" must NOT falsely match OpenAI family ("o3")
            openai_ev = by_id["gpt-6-3-astra"]["evidence"]
            assert openai_ev["total_docs"] == 0

            # ETag 304 & hot cache latency < 25ms
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/benchmarks/matrix", headers={"If-None-Match": etag})
            ms_304 = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert ms_304 < 25.0

            t1 = time.perf_counter()
            resp_hot = await client.get("/api/v1/benchmarks/matrix")
            ms_hot = (time.perf_counter() - t1) * 1000.0
            assert resp_hot.status_code == 200
            assert ms_hot < 25.0

    asyncio.run(_run())


def test_benchmarks_matrix_license_filter_and_validation(tmp_path: Path):
    async def _run():
        async with isolated_benchmarks_app(tmp_path) as env:
            client: AsyncClient = env["client"]

            r_open = await client.get("/api/v1/benchmarks/matrix?license=open")
            assert r_open.status_code == 200
            open_data = r_open.json()
            assert len(open_data["models"]) == 22
            assert all(m["license_type"] == "open" for m in open_data["models"])

            r_closed = await client.get("/api/v1/benchmarks/matrix?license=closed")
            assert r_closed.status_code == 200
            closed_data = r_closed.json()
            assert len(closed_data["models"]) == 14
            assert all(m["license_type"] == "closed" for m in closed_data["models"])

            r_bad = await client.get("/api/v1/benchmarks/matrix?license=invalid")
            assert r_bad.status_code == 422

    asyncio.run(_run())
