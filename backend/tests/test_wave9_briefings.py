"""Wave 9 Backend AI Engineering Weekly Briefings API tests:
1. GET /api/v1/briefings/issues & /issues/{week_key} (120s cache + weak ETag/304, <25ms hot hit)
2. ISO calendar week auto-curation (#1..#N ascending numbering, returned newest-first)
3. High-SNR selection: rejects low-score slop when high-SNR pool (>=85) is available, caps at Top 8,
   preserves 5-domain coverage, ranks by review_score DESC & heat_score DESC, flags 90+ Hall of Fame
4. Lead Story priority: original article first, fallback to top frontier hotspot
5. Pure scalar SQL word-count calculation (supports ArticleBody / HotTopicBody vertical split)
6. Strict status == 'published' / approved & non-hidden forum isolation, ZERO PII leakage
7. Graceful empty database fallback
"""

from __future__ import annotations

import asyncio
import sys
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401 - register all ORM models
from app.models.admin import Admin  # noqa: F401
from app.models.comment import Comment  # noqa: F401
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.api.v1 import briefings as briefings_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Article, ArticleBody, ArticleTag, Tag
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from app.models.user import User


@asynccontextmanager
async def isolated_briefings_app(tmp_path: Path, *, seed_data: bool = True):
    """Mount briefings.router onto an isolated temporary FastAPI() + SQLite instance."""
    db_file = tmp_path / ("wave9_briefings_seed.db" if seed_data else "wave9_briefings_empty.db")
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
    test_app.include_router(briefings_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    ids_map = {}
    try:
        if seed_data:
            pw_hash = await get_password_hash("BriefingsTest123!")

            # Two distinct ISO weeks:
            # Week A (older): 2026-W50 (2026-12-07 .. 2026-12-13) -> hotspots only (tests hotspot Lead Story)
            # Week B (newer): 2026-W51 (2026-12-14 .. 2026-12-20) -> originals + 11 hotspots (incl. slop) + forum
            w50_date = date(2026, 12, 9)
            w50_dt = datetime(2026, 12, 9, 10, 0, tzinfo=timezone.utc)
            w51_date = date(2026, 12, 16)
            w51_dt = datetime(2026, 12, 16, 10, 0, tzinfo=timezone.utc)

            async with session_maker() as session:
                author = User(
                    username="qianxi_editor",
                    email="briefing-secret-pii@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
                session.add(author)
                await session.flush()

                t_grpo = Tag(name="GRPO", slug="grpo")
                t_vllm = Tag(name="vLLM", slug="vllm")
                t_agent = Tag(name="Agent Harness", slug="agent-harness")
                t_safety = Tag(name="只读沙箱", slug="readonly-sandbox")
                session.add_all([t_grpo, t_vllm, t_agent, t_safety])
                await session.flush()

                # Week 51 Originals (2 published + 1 draft that must be excluded)
                art_lead = Article(
                    title="DeepSeek-V4.1 与 MLA 推理内存带宽全链路剖析",
                    slug="br-w51-lead",
                    summary="从 HBM 带宽墙出发量化 MLA 矩阵吸收收益。",
                    content_md="# stub",
                    category="AI基础设施",
                    author_id=author.id,
                    status="published",
                    is_pinned=True,
                    read_time_minutes=18,
                    view_count=4200,
                    like_count=160,
                    published_at=w51_dt,
                )
                art_second = Article(
                    title="从 PPO 到 GRPO：可验证奖励后训练工程实践",
                    slug="br-w51-second",
                    summary="无 Critic 组内相对优势收敛与超参复盘。",
                    content_md="优" * 5600,
                    category="AI模型",
                    author_id=author.id,
                    status="published",
                    is_pinned=False,
                    read_time_minutes=14,
                    view_count=2100,
                    like_count=75,
                    published_at=w51_dt - timedelta(days=1),
                )
                art_draft = Article(
                    title="机密草稿：绝对禁止出现在周刊中",
                    slug="br-w51-draft",
                    summary="secret draft must not leak",
                    content_md="秘" * 9000,
                    category="AI模型",
                    author_id=author.id,
                    status="draft",
                    published_at=w51_dt,
                )
                session.add_all([art_lead, art_second, art_draft])
                await session.flush()

                # Vertical-split body for art_lead (verify 8600 chars used instead of "# stub")
                session.add(ArticleBody(article_id=art_lead.id, content_md="算" * 8600))
                session.add_all(
                    [
                        ArticleTag(article_id=art_lead.id, tag_id=t_vllm.id),
                        ArticleTag(article_id=art_second.id, tag_id=t_grpo.id),
                    ]
                )

                # Week 51 Hotspots: 9 high-SNR (>=85 across all 5 domains) + 2 low-score slop (<85) + 1 hidden
                w51_hotspots = [
                    HotTopic(
                        topic_date=w51_date,
                        title="FlashMLA-3 内核分块与 FP8 稀疏注意力加速实测",
                        slug="br-w51-h1",
                        summary="在 H800 上实现 1.9x Decode 吞吐提升。",
                        analysis_md="# stub",
                        heat_score=96.5,
                        status="published",
                        primary_category="AI基础设施",
                        topic_tag="推理与部署",
                        review_score=95,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="Agentic-SAG2：零向量超图多跳检索架构论文精读",
                        slug="br-w51-h2",
                        summary="基于 BM25 与图结构替代传统稠密向量库。",
                        analysis_md="检" * 6200,
                        heat_score=94.0,
                        status="published",
                        primary_category="AI应用",
                        topic_tag="Agent与工具",
                        review_score=93,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="DAPO 与 Dr.GRPO：破解长思维链熵坍缩的关键技巧",
                        slug="br-w51-h3",
                        summary="Clip-Higher 与动态采样如何稳定长 CoT RL。",
                        analysis_md="强" * 5900,
                        heat_score=91.5,
                        status="published",
                        primary_category="AI模型",
                        topic_tag="强化学习",
                        review_score=92,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="开源模型 2026 Q4 评测基准全景与成本帕累托前沿",
                        slug="br-w51-h4",
                        summary="横向对比 14 个主流开源基座推理成本与代码能力。",
                        analysis_md="评" * 5100,
                        heat_score=87.0,
                        status="published",
                        primary_category="AI行业",
                        topic_tag="开源生态",
                        review_score=90,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="物理只读沙箱与 MCP 权限最小化护栏设计准则",
                        slug="br-w51-h5",
                        summary="通过 --read-only 容器与 PreToolUse 钩子杜绝越权写库。",
                        analysis_md="安" * 5400,
                        heat_score=85.5,
                        status="published",
                        primary_category="AI政策与安全",
                        topic_tag="安全与对齐",
                        review_score=89,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="Muon 优化器在百亿参数 MoE 预训练中的稳定性分析",
                        slug="br-w51-h6",
                        summary="Newton-Schulz 正交化步数与学习率缩放规律。",
                        analysis_md="优" * 5200,
                        heat_score=88.0,
                        status="published",
                        primary_category="AI模型",
                        topic_tag="大模型架构",
                        review_score=88,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="PD 分离推理集群 KV-Cache RDMA 零拷贝传输实战",
                        slug="br-w51-h7",
                        summary="拆解 Mooncake 风格预填充与解码节点解耦调度。",
                        analysis_md="推" * 5000,
                        heat_score=86.0,
                        status="published",
                        primary_category="AI基础设施",
                        topic_tag="推理与部署",
                        review_score=87,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="VLA 动作分块策略在灵巧手 20Hz 闭环中的工程调优",
                        slug="br-w51-h8",
                        summary="Diffusion Policy 与流匹配动作头延迟实测。",
                        analysis_md="具" * 4900,
                        heat_score=84.0,
                        status="published",
                        primary_category="AI模型",
                        topic_tag="多模态",
                        review_score=86,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="第 9 篇高分备选（应因 Top 8 配额被截断）",
                        slug="br-w51-h9-overflow",
                        summary="超出单期 Top 8 预算的边缘高分文章。",
                        analysis_md="溢" * 4800,
                        heat_score=80.0,
                        status="published",
                        primary_category="AI模型",
                        topic_tag="大模型架构",
                        review_score=85,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="低分水文：72分凑数稿严禁进入精品周刊",
                        slug="br-w51-slop-1",
                        summary="low quality slop",
                        analysis_md="水" * 2000,
                        heat_score=99.0,
                        status="published",
                        primary_category="AI应用",
                        topic_tag="Agent与工具",
                        review_score=72,
                        published_at=w51_dt,
                    ),
                    HotTopic(
                        topic_date=w51_date,
                        title="隐藏热点：严禁泄露到公开周刊",
                        slug="br-w51-hidden",
                        summary="hidden item",
                        analysis_md="隐" * 6000,
                        heat_score=99.0,
                        status="hidden",
                        primary_category="AI模型",
                        review_score=98,
                        published_at=w51_dt,
                    ),
                ]

                # Week 50 Hotspots (no originals -> top hotspot becomes Lead Story)
                w50_h1 = HotTopic(
                    topic_date=w50_date,
                    title="第 50 周殿堂论文：SGLang RadixAttention 前缀树缓存原理",
                    slug="br-w50-h1",
                    summary="前缀复用如何降低多轮 Agent 推理 TTFT 60%。",
                    analysis_md="前" * 6400,
                    heat_score=95.0,
                    status="published",
                    primary_category="AI基础设施",
                    topic_tag="推理与部署",
                    review_score=94,
                    published_at=w50_dt,
                )
                w50_h2 = HotTopic(
                    topic_date=w50_date,
                    title="第 50 周精选：GUI Agent 无障碍树动作空间建模",
                    slug="br-w50-h2",
                    summary="OSWorld 评测中混合视觉与 DOM 树定位策略。",
                    analysis_md="桌" * 5100,
                    heat_score=88.0,
                    status="published",
                    primary_category="AI应用",
                    topic_tag="Agent与工具",
                    review_score=88,
                    published_at=w50_dt,
                )

                session.add_all(w51_hotspots + [w50_h1, w50_h2])
                await session.flush()

                # Vertical-split HotTopicBody for h1 (verify 7400 chars used instead of "# stub")
                session.add(HotTopicBody(topic_id=w51_hotspots[0].id, analysis_md="核" * 7400))
                session.add_all(
                    [
                        HotTopicTag(topic_id=w51_hotspots[0].id, tag_id=t_vllm.id),
                        HotTopicTag(topic_id=w51_hotspots[1].id, tag_id=t_agent.id),
                        HotTopicTag(topic_id=w51_hotspots[2].id, tag_id=t_grpo.id),
                        HotTopicTag(topic_id=w51_hotspots[4].id, tag_id=t_safety.id),
                    ]
                )

                # Forum Category & Threads (public + hidden + deleted + email-as-nickname PII check)
                f_cat = ForumCategory(name="工程架构思辨", slug="arch-debate", is_active=True)
                session.add(f_cat)
                await session.flush()

                th_public = ForumThread(
                    category_id=f_cat.id,
                    title="中小团队落地 SAG2 零向量检索 vs Milvus 的真实运维成本对比",
                    status="approved",
                    is_hidden=False,
                    is_featured=True,
                    is_solved=True,
                    reply_count=18,
                    view_count=640,
                    like_count=34,
                    thread_kind="debate",
                    author_nickname="geek_zhang@private-corp.com",  # must be sanitized!
                    author_email="forum-secret-pii@example.com",
                    ip_address="secret-client-ip-must-not-leak",
                    created_at=w51_dt,
                    last_post_at=w51_dt,
                )
                th_hidden = ForumThread(
                    category_id=f_cat.id,
                    title="隐藏论坛帖：严禁泄露到周刊",
                    status="approved",
                    is_hidden=True,
                    reply_count=99,
                    view_count=999,
                    author_nickname="anon",
                    created_at=w51_dt,
                )
                th_deleted = ForumThread(
                    category_id=f_cat.id,
                    title="已删论坛帖：严禁泄露到周刊",
                    status="deleted",
                    is_hidden=False,
                    reply_count=88,
                    view_count=888,
                    author_nickname="anon",
                    created_at=w51_dt,
                )
                session.add_all([th_public, th_hidden, th_deleted])
                await session.commit()

                ids_map = {
                    "art_lead": art_lead.id,
                    "art_second": art_second.id,
                    "w51_h1": w51_hotspots[0].id,
                    "w51_h5": w51_hotspots[4].id,
                    "w50_h1": w50_h1.id,
                    "th_public": th_public.id,
                }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_briefings_auto_curation_quality_security_and_etag(tmp_path: Path):
    async def _run():
        async with isolated_briefings_app(tmp_path, seed_data=True) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/briefings/issues")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # Strict security & zero PII check
            raw_text = resp.text
            assert "briefing-secret-pii@example.com" not in raw_text
            assert "forum-secret-pii@example.com" not in raw_text
            assert "geek_zhang@private-corp.com" not in raw_text
            assert "secret-client-ip-must-not-leak" not in raw_text
            assert "机密草稿：绝对禁止出现在周刊中" not in raw_text
            assert "隐藏热点：严禁泄露到公开周刊" not in raw_text
            assert "隐藏论坛帖：严禁泄露到周刊" not in raw_text
            assert "已删论坛帖：严禁泄露到周刊" not in raw_text
            # Low-score slop must be filtered out when >=85 pool is abundant
            assert "72分凑数稿严禁进入精品周刊" not in raw_text

            data = resp.json()
            summary = data["summary"]
            issues = data["issues"]

            assert summary["total_issues"] == 2
            assert summary["returned_issues"] == 2
            assert summary["latest_issue_number"] == 2
            assert summary["latest_week_key"] == "2026-W51"
            assert len(issues) == 2

            # Issue #2 (2026-W51, newest first)
            w51 = issues[0]
            assert w51["issue_number"] == 2
            assert w51["week_key"] == "2026-W51"
            assert w51["title"] == "DevLog AI Engineering Briefing · 第 #2 期"
            assert w51["week_start"] == "2026-12-14"
            assert w51["week_end"] == "2026-12-20"

            # Lead Story must be the pinned high-view original article, with vertical-split 8600 words
            assert w51["lead_story"]["kind"] == "article"
            assert w51["lead_story"]["id"] == ids["art_lead"]
            assert w51["lead_story"]["word_count"] == 8600
            assert w51["lead_story"]["url"] == f"/articles/{ids['art_lead']}"

            # Frontier picks strictly capped at Top 8, sorted by review_score DESC, covering all 5 domains
            picks = w51["frontier_picks"]
            assert len(picks) == 8
            assert picks[0]["id"] == ids["w51_h1"]
            assert picks[0]["review_score"] == 95
            assert picks[0]["is_hall_of_fame"] is True
            assert picks[0]["word_count"] == 7400  # HotTopicBody vertical split
            pick_scores = [p["review_score"] for p in picks]
            assert pick_scores == sorted(pick_scores, reverse=True)
            assert all(s >= 86 for s in pick_scores)  # slop (72) & overflow (85) excluded

            # All 5 standard AI domains represented in domain_highlights
            domains_present = [d["domain"] for d in w51["domain_highlights"]]
            assert set(domains_present) == {"AI模型", "AI基础设施", "AI应用", "AI行业", "AI政策与安全"}

            # Forum discussion included with sanitized nickname
            assert len(w51["forum_discussions"]) == 1
            assert w51["forum_discussions"][0]["id"] == ids["th_public"]
            assert w51["forum_discussions"][0]["author_nickname"] == "社区极客"
            assert w51["forum_discussions"][0]["url"] == f"/forum/{ids['th_public']}"

            # Top tags cloud & stats
            assert len(w51["top_tags"]) >= 4
            assert all(1 <= t["weight"] <= 5 for t in w51["top_tags"])
            assert w51["stats"]["hall_of_fame_count"] == 4  # 95, 93, 92, 90
            assert w51["stats"]["estimated_word_count"] > 45000
            assert "万字" in w51["stats"]["estimated_word_label"]

            # Issue #1 (2026-W50, hotspots only -> Lead Story falls back to 94-score hotspot)
            w50 = issues[1]
            assert w50["issue_number"] == 1
            assert w50["week_key"] == "2026-W50"
            assert w50["lead_story"]["kind"] == "hotspot"
            assert w50["lead_story"]["id"] == ids["w50_h1"]
            assert w50["lead_story"]["is_hall_of_fame"] is True

            # Single-issue endpoint checks (200, 400, 404)
            single_ok = await client.get("/api/v1/briefings/issues/2026-W51")
            assert single_ok.status_code == 200
            assert single_ok.json()["issue"]["week_key"] == "2026-W51"

            single_bad = await client.get("/api/v1/briefings/issues/invalid-week")
            assert single_bad.status_code == 400

            single_404 = await client.get("/api/v1/briefings/issues/2025-W01")
            assert single_404.status_code == 404

            # Weak ETag 304 & hot cache latency (<25ms)
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/briefings/issues", headers={"If-None-Match": etag})
            elapsed_304_ms = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert elapsed_304_ms < 25.0

            t1 = time.perf_counter()
            resp_hot = await client.get("/api/v1/briefings/issues")
            elapsed_hot_ms = (time.perf_counter() - t1) * 1000.0
            assert resp_hot.status_code == 200
            assert elapsed_hot_ms < 25.0

    asyncio.run(_run())


def test_briefings_graceful_empty_database_fallback(tmp_path: Path):
    """Empty DB returns HTTP 200 with empty issues list and zeroed summary."""

    async def _run():
        async with isolated_briefings_app(tmp_path, seed_data=False) as env:
            client: AsyncClient = env["client"]
            resp = await client.get("/api/v1/briefings/issues")
            assert resp.status_code == 200, resp.text
            data = resp.json()
            assert data["issues"] == []
            assert data["summary"]["total_issues"] == 0
            assert data["summary"]["latest_issue_number"] == 0
            assert data["summary"]["latest_week_key"] is None

    asyncio.run(_run())
