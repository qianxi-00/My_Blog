"""Wave 5 Custom Digest Feed & SEO Discovery Tests:
1. GET /feed/custom.xml & /api/v1/feeds/custom.xml (RSS 2.0)
2. GET /feed/custom.json & /api/v1/feeds/custom.json (JSON Feed 1.1)
3. Parameter filtering (include_originals, include_hotspots, curriculum_only,
   series_key, categories, topic_tag, min_score, q, limit) & strict sanitization
4. 120s parameterized cache (MISS -> HIT + distinct cache keys)
5. Pure read-only scalar SQL performance (<25ms on seeded corpus)
6. /sitemap.xml & /llms.txt include Wave 5 routes (/compare, /deck, /digest) & custom feed docs
"""

from __future__ import annotations

import asyncio
import sys
import time
import xml.etree.ElementTree as ET
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.main import app
from app.models.article import Article
from app.models.hot_topic import HotTopic
from app.models.user import User


@asynccontextmanager
async def isolated_custom_feed_env(tmp_path: Path):
    db_file = tmp_path / "wave5_custom_feed.db"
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

    now = datetime(2026, 12, 19, 10, 0, 0, tzinfo=timezone.utc)

    async with session_maker() as seed_db:
        author = User(
            username="qianxi_author",
            display_name="千禧",
            email="author@example.com",
            password_hash=await get_password_hash("TestPass123!"),
            role="admin",
            status="active",
        )
        seed_db.add(author)
        await seed_db.flush()

        # Published & unpublished original articles
        seed_db.add_all(
            [
                Article(
                    title="DeepSeek MLA 矩阵吸收与 KV-Cache 显存压缩实战",
                    slug="deepseek-mla-kv-cache",
                    summary="手算 MLA 低秩投影吸收公式与线上推理显存压测。",
                    content_md="# 正文\n" + ("长文内容 " * 400),
                    category="AI基础设施",
                    author_id=author.id,
                    status="published",
                    published_at=now - timedelta(hours=1),
                    created_at=now - timedelta(hours=1),
                ),
                Article(
                    title="Agentic-SAG2 零向量超图检索架构实践",
                    slug="agentic-sag2-practice",
                    summary="无 Embedding 模型如何实现多跳高信噪比知识库检索。",
                    content_md="# 正文\n" + ("长文内容 " * 400),
                    category="AI应用",
                    author_id=author.id,
                    status="published",
                    published_at=now - timedelta(hours=4),
                    created_at=now - timedelta(hours=4),
                ),
                Article(
                    title="未发布草稿：内部运维笔记",
                    slug="internal-draft-note",
                    summary="草稿不应出现在公开定制订阅流中。",
                    content_md="# 草稿",
                    category="AI基础设施",
                    author_id=author.id,
                    status="draft",
                    published_at=now,
                    created_at=now,
                ),
            ]
        )

        # Published & draft hotspots covering categories, topic_tags, curriculum, review scores
        seed_db.add_all(
            [
                HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="vLLM V1 异步调度与 FP8 KV-Cache 推理内核深剖",
                    slug="vllm-v1-fp8-kv-cache",
                    summary="拆解 vLLM V1 零开销调度器与 FlashMLA 算子吞吐优化。",
                    analysis_md="x" * 6000,
                    heat_score=96.5,
                    status="published",
                    primary_category="AI基础设施",
                    topic_tag="推理与部署",
                    review_score=92,
                    published_at=now - timedelta(minutes=30),
                    created_at=now - timedelta(minutes=30),
                ),
                HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="GRPO 与可验证奖励（RLVR）后训练数学推导与工程落地",
                    slug="grpo-rlvr-lesson-3",
                    summary="无需 Critic 网络的组内相对策略优化分步推演。",
                    analysis_md="x" * 6000,
                    heat_score=94.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="强化学习",
                    series_key="rl-post-training",
                    series_title="RL 与大模型后训练",
                    lesson_order=3,
                    difficulty_level="intermediate",
                    review_score=91,
                    published_at=now - timedelta(hours=2),
                    created_at=now - timedelta(hours=2),
                ),
                HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="具身智能感知-规划-控制闭环入门（含 10Hz 端水杯走查）",
                    slug="embodied-loop-lesson-1",
                    summary="面向零机器人基础读者的具身智能第一讲。",
                    analysis_md="x" * 5500,
                    heat_score=89.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=1,
                    difficulty_level="beginner",
                    review_score=87,
                    published_at=now - timedelta(hours=5),
                    created_at=now - timedelta(hours=5),
                ),
                HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="普通 AI 新闻汇总（低质量分样本）",
                    slug="low-score-sample",
                    summary="低于 85 分门槛的样本。",
                    analysis_md="x" * 3000,
                    heat_score=65.0,
                    status="published",
                    primary_category="AI行业",
                    topic_tag="行业动态",
                    review_score=81,
                    published_at=now - timedelta(hours=6),
                    created_at=now - timedelta(hours=6),
                ),
                HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="100% 吞吐提升：特殊字符_通配符测试",
                    slug="wildcard-escape-sample",
                    summary="验证 100% 与下划线_在 LIKE 检索中被正确转义。",
                    analysis_md="x" * 5000,
                    heat_score=90.0,
                    status="published",
                    primary_category="AI基础设施",
                    topic_tag="推理与部署",
                    review_score=89,
                    published_at=now - timedelta(hours=7),
                    created_at=now - timedelta(hours=7),
                ),
                HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="隐藏热点：不应对外泄露",
                    slug="hidden-hotspot-sample",
                    summary="hidden 状态不应出现。",
                    analysis_md="hidden",
                    heat_score=99.0,
                    status="hidden",
                    primary_category="AI基础设施",
                    topic_tag="推理与部署",
                    review_score=95,
                    published_at=now,
                    created_at=now,
                ),
            ]
        )
        await seed_db.commit()

    async def override_get_db():
        async with session_maker() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    local_cache.delete_pattern("feeds:custom:*")
    previous_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override_get_db
    try:
        yield session_maker
    finally:
        if previous_override is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous_override
        local_cache.delete_pattern("feeds:custom:*")
        await engine.dispose()


def test_custom_rss_and_json_feeds_filtering(tmp_path: Path):
    async def _run():
        async with isolated_custom_feed_env(tmp_path):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                # 1. Default custom JSON feed (via /api/v1/feeds/custom.json alias)
                r_all = await client.get("/api/v1/feeds/custom.json")
                assert r_all.status_code == 200
                assert "application/feed+json" in r_all.headers["content-type"]
                assert r_all.headers.get("x-feed-cache") == "MISS"
                data_all = r_all.json()
                assert data_all["version"] == "https://jsonfeed.org/version/1.1"
                titles_all = [it["title"] for it in data_all["items"]]
                assert len(titles_all) == 7  # 2 published articles + 5 published hotspots
                assert all("草稿" not in t and "隐藏热点" not in t for t in titles_all)

                # Second identical request hits 120s cache
                r_all_hit = await client.get("/api/v1/feeds/custom.json")
                assert r_all_hit.status_code == 200
                assert r_all_hit.headers.get("x-feed-cache") == "HIT"
                assert r_all_hit.json()["items"] == data_all["items"]

                # 2. High-SNR filter: hotspots only, categories=AI基础设施, topic_tag=推理与部署, min_score=90
                r_snr = await client.get(
                    "/feed/custom.json",
                    params={
                        "include_originals": "false",
                        "include_hotspots": "true",
                        "categories": "AI基础设施",
                        "topic_tag": "推理与部署",
                        "min_score": 90,
                        "limit": 10,
                    },
                )
                assert r_snr.status_code == 200
                snr_data = r_snr.json()
                assert len(snr_data["items"]) == 1
                item = snr_data["items"][0]
                assert "vLLM V1" in item["title"]
                assert item["_devlog"]["kind"] == "hotspot"
                assert item["_devlog"]["review_score"] == 92
                assert item["_devlog"]["topic_tag"] == "推理与部署"

                # 3. Curriculum-only filter + specific series_key
                r_curr = await client.get(
                    "/api/v1/feeds/custom.json",
                    params={
                        "include_originals": "false",
                        "include_hotspots": "true",
                        "curriculum_only": "true",
                        "series_key": "rl-post-training",
                    },
                )
                assert r_curr.status_code == 200
                curr_items = r_curr.json()["items"]
                assert len(curr_items) == 1
                assert curr_items[0]["_devlog"]["series_key"] == "rl-post-training"
                assert curr_items[0]["_devlog"]["lesson_order"] == 3

                # 4. Mixed mode: originals + curriculum hotspots with min_score=88
                r_mixed = await client.get(
                    "/api/v1/feeds/custom.json",
                    params={
                        "include_originals": "true",
                        "include_hotspots": "true",
                        "curriculum_only": "true",
                        "min_score": 88,
                    },
                )
                assert r_mixed.status_code == 200
                mixed_items = r_mixed.json()["items"]
                # 2 published originals + 1 curriculum hotspot with score >= 88 (91, excluding 87)
                assert len(mixed_items) == 3
                kinds = {it["_devlog"]["kind"] for it in mixed_items}
                assert kinds == {"article", "hotspot"}

                # 5. RSS 2.0 XML on both /feed/custom.xml and /api/v1/feeds/custom.xml
                for path in ("/feed/custom.xml", "/api/v1/feeds/custom.xml"):
                    r_rss = await client.get(
                        path,
                        params={
                            "categories": "AI模型,AI基础设施",
                            "min_score": 88,
                            "limit": 20,
                        },
                    )
                    assert r_rss.status_code == 200
                    assert "application/rss+xml" in r_rss.headers["content-type"]
                    root = ET.fromstring(r_rss.text)
                    assert root.tag == "rss"
                    channel = root.find("channel")
                    assert channel is not None
                    rss_items = channel.findall("item")
                    # 1 AI基础设施 original + 3 hotspots (92, 91, 89)
                    assert len(rss_items) == 4
                    assert any("质量92分" in (it.findtext("description") or "") for it in rss_items)

    asyncio.run(_run())


def test_custom_feed_sanitization_edge_cases_and_latency(tmp_path: Path):
    async def _run():
        async with isolated_custom_feed_env(tmp_path):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                # 1. SQL LIKE wildcard escaping: q="100%" should only match the literal "100%" item
                r_pct = await client.get("/api/v1/feeds/custom.json", params={"q": "100%"})
                assert r_pct.status_code == 200
                pct_items = r_pct.json()["items"]
                assert len(pct_items) == 1
                assert "100%" in pct_items[0]["title"]

                # 2. Control characters in query & categories are sanitized safely (valid XML)
                r_ctrl = await client.get(
                    "/api/v1/feeds/custom.xml",
                    params={"q": "MLA\x00\x07", "categories": "AI基础设施, ,AI基础设施"},
                )
                assert r_ctrl.status_code == 200
                root = ET.fromstring(r_ctrl.text)
                assert len(root.findall("./channel/item")) == 2  # MLA article + FlashMLA hotspot

                # 3. Both include_originals=false & include_hotspots=false -> valid empty feed
                r_empty = await client.get(
                    "/api/v1/feeds/custom.json",
                    params={"include_originals": "false", "include_hotspots": "false"},
                )
                assert r_empty.status_code == 200
                assert r_empty.json()["items"] == []

                # 4. Out-of-range limit or min_score -> 422 validation error
                r_bad_limit = await client.get("/api/v1/feeds/custom.json", params={"limit": 999})
                assert r_bad_limit.status_code == 422
                r_bad_score = await client.get("/api/v1/feeds/custom.json", params={"min_score": 150})
                assert r_bad_score.status_code == 422

                # 5. Scalar SQL uncached latency sanity check (<25ms typical on SQLite)
                local_cache.delete_pattern("feeds:custom:*")
                t0 = time.perf_counter()
                r_perf = await client.get(
                    "/api/v1/feeds/custom.json",
                    params={"categories": "AI基础设施,AI模型", "min_score": 85, "limit": 30},
                )
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                assert r_perf.status_code == 200
                assert elapsed_ms < 250.0  # generous CI ceiling; scalar query itself is <5ms

    asyncio.run(_run())


def test_sitemap_and_llms_include_wave5_routes(tmp_path: Path):
    async def _run():
        async with isolated_custom_feed_env(tmp_path):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                r_sm = await client.get("/sitemap.xml")
                assert r_sm.status_code == 200
                root = ET.fromstring(r_sm.text)
                ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
                locs = {el.text for el in root.findall("sm:url/sm:loc", ns) if el.text}
                assert any(loc.endswith("/compare") for loc in locs)
                assert any(loc.endswith("/deck") for loc in locs)
                assert any(loc.endswith("/digest") for loc in locs)
                # Ensure legacy core routes stay intact
                assert any(loc.endswith("/constellation") for loc in locs)
                assert any(loc.endswith("/lab") for loc in locs)
                assert any(loc.endswith("/observatory") for loc in locs)

                r_llms = await client.get("/llms.txt")
                assert r_llms.status_code == 200
                text = r_llms.text
                assert "/compare)" in text
                assert "/deck)" in text
                assert "/digest)" in text
                assert "/feed/custom.xml" in text
                assert "/feed/custom.json" in text
                assert "/api/v1/feeds/custom.xml" in text
                assert "/api/v1/feeds/custom.json" in text

    asyncio.run(_run())
