"""Wave 3 Backend API tests:
1. GET /api/v1/stats/knowledge-graph (120s cache, scalar SQL, high-SNR topology, 56-lesson curriculum matrix)
2. GET /api/v1/stats/observatory (60s cache, strict ?mode=ro SAG2 telemetry, Anti-Slop v3 metrics, zero-secret guarantee)
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import sys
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
from app.models.article import Article, ArticleTag, Tag
from app.models.comment import Comment
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.prompt import Prompt
from app.models.user import User

CST = timezone(timedelta(hours=8))


def _create_mock_sag2_db(sag2_dir: Path) -> Path:
    """Create a minimal valid read-only sag2_corpus.db with DELETE journal mode."""
    sag2_dir.mkdir(parents=True, exist_ok=True)
    db_path = sag2_dir / "sag2_corpus.db"
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.executescript(
            """
            CREATE TABLE sag2_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE sag2_documents (
                doc_key TEXT PRIMARY KEY,
                doc_type TEXT NOT NULL,
                doc_id INTEGER NOT NULL,
                title TEXT NOT NULL
            );
            CREATE TABLE sag2_passages (
                rowid INTEGER PRIMARY KEY AUTOINCREMENT,
                passage_id TEXT UNIQUE NOT NULL,
                doc_key TEXT NOT NULL,
                doc_type TEXT NOT NULL,
                body TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE sag2_passages_fts USING fts5(title_tok, heading_tok, body_tok);
            CREATE TABLE sag2_term_stats (term TEXT PRIMARY KEY, df INTEGER NOT NULL, idf REAL NOT NULL);
            """
        )
        conn.execute("INSERT INTO sag2_meta(key, value) VALUES ('built_at', '2026-12-19T12:00:00+08:00')")
        conn.executemany(
            "INSERT INTO sag2_documents(doc_key, doc_type, doc_id, title) VALUES (?, ?, ?, ?)",
            [
                ("article:1", "article", 1, "MLA 低秩注意力解析"),
                ("article:2", "article", 2, "Agent Harness 工程指南"),
                ("hotspot:1", "hotspot", 1, "具身智能闭环导论"),
                ("hotspot:2", "hotspot", 2, "FlashAttention-4 论文解读"),
                ("prompt:1", "prompt", 1, "系统架构评审模板"),
                ("forum:1", "forum", 1, "vLLM KV-Cache 调优讨论"),
            ],
        )
        conn.executemany(
            "INSERT INTO sag2_passages(passage_id, doc_key, doc_type, body) VALUES (?, ?, ?, ?)",
            [
                ("p1", "article:1", "article", "MLA 压缩 KV 缓存"),
                ("p2", "article:1", "article", "矩阵吸收推理优化"),
                ("p3", "article:2", "article", "Agent 确定性闸门"),
                ("p4", "hotspot:1", "hotspot", "感知规划控制闭环"),
                ("p5", "hotspot:2", "hotspot", "GPU 算力墙突破"),
                ("p6", "prompt:1", "prompt", "评审代码边界条件"),
                ("p7", "forum:1", "forum", "PagedAttention 显存碎片"),
            ],
        )
        conn.executemany(
            "INSERT INTO sag2_term_stats(term, df, idf) VALUES (?, ?, ?)",
            [
                ("mla", 2, 1.8),
                ("kv-cache", 3, 1.4),
                ("agent", 4, 1.1),
                ("vla", 1, 2.3),
                ("flashattention", 2, 1.9),
            ],
        )
        conn.commit()
    finally:
        conn.close()
    return db_path


@asynccontextmanager
async def isolated_wave3_env(tmp_path: Path, *, with_sag2: bool = True):
    db_file = tmp_path / "wave3_test.db"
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

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    local_cache.clear()
    app.dependency_overrides[get_db] = _override_get_db

    prev_sag2_dir = os.environ.get("SAG2_DATA_DIR")
    sag2_dir = tmp_path / "sag2"
    if with_sag2:
        _create_mock_sag2_db(sag2_dir)
    os.environ["SAG2_DATA_DIR"] = str(sag2_dir)

    try:
        pw_hash = await get_password_hash("TestPass123!")
        today = datetime.now(CST).date()
        async with session_maker() as session:
            author = User(
                username="qianxi_author",
                email="author-secret@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            fcat = ForumCategory(name="推理工程", slug="inference", is_default=True, sort_order=1, is_active=True)
            session.add_all([author, fcat])
            await session.flush()

            t_agent = Tag(name="Agent", slug="agent")
            t_mla = Tag(name="MLA", slug="mla")
            t_vla = Tag(name="VLA", slug="vla")
            t_rl = Tag(name="强化学习", slug="rl")
            session.add_all([t_agent, t_mla, t_vla, t_rl])
            await session.flush()

            art1 = Article(
                title="DeepSeek MLA 低秩注意力工程拆解",
                slug="deepseek-mla-deep-dive",
                summary="从显存带宽墙出发手算 MLA 权重吸收机制。",
                content_md="# body",
                category="AI基础设施",
                author_id=author.id,
                status="published",
                view_count=1500,
                like_count=42,
                read_time_minutes=12,
                published_at=datetime.now(timezone.utc),
            )
            art2 = Article(
                title="生产级 Agent Harness 护栏实战",
                slug="agent-harness-guide",
                summary="如何用确定性程序闸门收敛概率模型的不稳定性。",
                content_md="# body",
                category="AI应用",
                author_id=author.id,
                status="published",
                view_count=980,
                like_count=31,
                read_time_minutes=10,
                published_at=datetime.now(timezone.utc) - timedelta(days=2),
            )
            art_draft = Article(
                title="草稿文章绝不可公开",
                slug="secret-draft-article",
                summary="内部草稿",
                content_md="# draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
                published_at=None,
            )
            session.add_all([art1, art2, art_draft])
            await session.flush()

            session.add_all([
                ArticleTag(article_id=art1.id, tag_id=t_mla.id),
                ArticleTag(article_id=art2.id, tag_id=t_agent.id),
            ])

            # Published curriculum lessons across 2 tracks
            curr1 = HotTopic(
                topic_date=today,
                title="具身智能到底在做什么：感知-规划-控制闭环",
                slug="curr-embodied-01",
                summary="零基础拆解具身智能物理闭环。",
                key_points_json=["感知-规划-控制 10Hz 物理闭环", "与纯对话 LLM 的本质差异"],
                heat_score=91.5,
                status="published",
                primary_category="AI模型",
                topic_tag="多模态",
                series_key="embodied-zero-to-vla",
                series_title="具身智能与机器人从零入门",
                lesson_order=1,
                difficulty_level="beginner",
                review_score=92,
                published_at=datetime.now(timezone.utc),
            )
            curr2 = HotTopic(
                topic_date=today,
                title="机器人如何感知世界：RGB-D 相机与 6-DoF",
                slug="curr-embodied-02",
                summary="手算 6-DoF 关节与夹爪状态向量。",
                key_points_json={"points": ["外感知 RGB-D 与内感知力矩融合", "7 维状态向量拆解"]},
                heat_score=89.0,
                status="published",
                primary_category="AI模型",
                topic_tag="多模态",
                series_key="embodied-zero-to-vla",
                series_title="具身智能与机器人从零入门",
                lesson_order=2,
                difficulty_level="beginner",
                review_score=90,
                published_at=datetime.now(timezone.utc),
            )
            curr_agent1 = HotTopic(
                topic_date=today - timedelta(days=1),
                title="Agent 的本质状态机：ReAct 推理-行动循环",
                slug="curr-agent-01",
                summary="有限状态机视角解析 ReAct 循环与终止条件。",
                key_points_json=["Thought-Action-Observation 状态转移"],
                heat_score=88.0,
                status="published",
                primary_category="AI应用",
                topic_tag="Agent与工具",
                series_key="agent-engineering",
                series_title="Agent 工程与前沿智能体架构",
                lesson_order=1,
                difficulty_level="beginner",
                review_score=95,
                published_at=datetime.now(timezone.utc) - timedelta(days=1),
            )

            # Non-curriculum published hotspots (diverse scores & dates) + 1 hidden draft
            hot1 = HotTopic(
                topic_date=today,
                title="FlashAttention-4 异步流水线核函数解析",
                slug="hot-fa4",
                summary="突破 Hopper/Blackwell 访存与指令发射瓶颈。",
                key_points_json=["Warp 级流水线重叠", "FP8 张量核高吞吐"],
                heat_score=96.0,
                status="published",
                primary_category="AI基础设施",
                topic_tag="推理与部署",
                review_score=96,
                published_at=datetime.now(timezone.utc),
            )
            hot2 = HotTopic(
                topic_date=today - timedelta(days=2),
                title="GRPO 与可验证奖励强化学习前沿评测",
                slug="hot-grpo",
                summary="对比 PPO 与 GRPO 的显存与收敛稳定性。",
                key_points_json=["无 Critic 组内相对优势", "代码与数学可验证奖励"],
                heat_score=85.0,
                status="published",
                primary_category="AI模型",
                topic_tag="训练与微调",
                review_score=87,
                published_at=datetime.now(timezone.utc) - timedelta(days=2),
            )
            hot3 = HotTopic(
                topic_date=today - timedelta(days=3),
                title="AI 沙盒安全与间接 Prompt 注入防御基准",
                slug="hot-safety",
                summary="系统对比 MicroVM 与只读容器隔离防线。",
                key_points_json=["指令通道与数据通道隔离"],
                heat_score=79.0,
                status="published",
                primary_category="AI政策与安全",
                topic_tag="安全与对齐",
                review_score=82,
                published_at=datetime.now(timezone.utc) - timedelta(days=3),
            )
            hot_hidden = HotTopic(
                topic_date=today,
                title="未发布草稿热点绝不可入图",
                slug="hot-hidden",
                summary="内部未审稿",
                heat_score=99.0,
                status="draft",
                primary_category="AI模型",
                review_score=99,
            )

            session.add_all([curr1, curr2, curr_agent1, hot1, hot2, hot3, hot_hidden])
            await session.flush()

            session.add_all([
                HotTopicTag(topic_id=curr1.id, tag_id=t_vla.id),
                HotTopicTag(topic_id=curr2.id, tag_id=t_vla.id),
                HotTopicTag(topic_id=curr_agent1.id, tag_id=t_agent.id),
                HotTopicTag(topic_id=hot1.id, tag_id=t_mla.id),
                HotTopicTag(topic_id=hot2.id, tag_id=t_rl.id),
                HotTopicTag(topic_id=hot3.id, tag_id=t_agent.id),
            ])

            prompt1 = Prompt(
                title="架构评审 System Prompt",
                description="用于审查 PR 边界与性能风险",
                content="你是资深系统架构师，请审查【模块】",
                category="Dev",
                status="approved",
                author_id=author.id,
            )
            thread1 = ForumThread(
                category_id=fcat.id,
                user_id=author.id,
                author_nickname="千禧",
                author_email="private-thread@example.com",
                title="vLLM Prefill/Decode 分离部署实测",
                status="approved",
                is_hidden=False,
            )
            comment1 = Comment(
                article_id=art1.id,
                target_type="article",
                target_id=art1.id,
                nickname="读者A",
                email="reader-secret@example.com",
                content="很透彻的 MLA 推演！",
                status="approved",
            )
            session.add_all([prompt1, thread1, comment1])
            await session.commit()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "sag2_dir": sag2_dir}
    finally:
        local_cache.clear()
        app.dependency_overrides.clear()
        if prev_sag2_dir is None:
            os.environ.pop("SAG2_DATA_DIR", None)
        else:
            os.environ["SAG2_DATA_DIR"] = prev_sag2_dir
        await engine.dispose()


def test_knowledge_graph_topology_filtering_curriculum_and_etag(tmp_path: Path):
    async def _run():
        async with isolated_wave3_env(tmp_path, with_sag2=True) as env:
            client: AsyncClient = env["client"]
            resp = await client.get("/api/v1/stats/knowledge-graph")
            assert resp.status_code == 200, resp.text
            assert "public" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            data = resp.json()
            nodes = data["nodes"]
            edges = data["edges"]
            tracks = data["curriculum_tracks"]
            meta = data["meta"]

            # 5 standard domains always present
            domain_nodes = [n for n in nodes if n["kind"] == "domain"]
            assert len(domain_nodes) == 5

            # Unpublished drafts strictly excluded
            titles = {n["title"] for n in nodes}
            assert "草稿文章绝不可公开" not in titles
            assert "未发布草稿热点绝不可入图" not in titles

            # Published articles, curriculum lessons, and top hotspots present
            assert meta["counts"]["article"] == 2
            assert meta["counts"]["curriculum"] == 3
            assert meta["counts"]["hotspot"] == 3

            # Curriculum nodes carry series_key, lesson_index, key_points
            curr_nodes = [n for n in nodes if n["kind"] == "curriculum"]
            assert all(n["series_key"] and n["lesson_index"] >= 1 for n in curr_nodes)
            embodied_1 = next(n for n in curr_nodes if n["series_key"] == "embodied-zero-to-vla" and n["lesson_index"] == 1)
            assert len(embodied_1["key_points"]) == 2

            # Curriculum sequential edge connects lesson 1 -> lesson 2
            seq_edges = [e for e in edges if e["kind"] == "curriculum_seq"]
            assert len(seq_edges) == 1
            assert seq_edges[0]["label"] == "embodied-zero-to-vla"

            # High-SNR edge cap prevents hairball graphs (every content node has bounded outgoing degree)
            content_ids = {n["id"] for n in nodes if n["kind"] in ("article", "curriculum", "hotspot")}
            degree = {nid: 0 for nid in content_ids}
            for e in edges:
                if e["source"] in degree:
                    degree[e["source"]] += 1
            assert all(cnt <= 4 for cnt in degree.values()), f"Expected <=4 edges per content node, got {degree}"

            # 20 curriculum tracks totaling 236 planned lessons (phases 1-4), merged with published records
            assert len(tracks) == 20
            assert meta["curriculum_total_planned"] == 236
            assert meta["curriculum_total_published"] == 3
            embodied_track = next(t for t in tracks if t["series_key"] == "embodied-zero-to-vla")
            assert embodied_track["total_lessons"] == 12
            assert embodied_track["published_count"] == 2
            assert embodied_track["lessons"][0]["published"] is True
            assert embodied_track["lessons"][0]["url"].startswith("/hotspots/")
            assert embodied_track["lessons"][2]["published"] is False

            # ETag 304 cache validation
            resp_304 = await client.get("/api/v1/stats/knowledge-graph", headers={"If-None-Match": etag})
            assert resp_304.status_code == 304

    asyncio.run(_run())


def test_observatory_telemetry_readonly_sag2_and_zero_secrets(tmp_path: Path):
    async def _run():
        async with isolated_wave3_env(tmp_path, with_sag2=True) as env:
            client: AsyncClient = env["client"]
            resp = await client.get("/api/v1/stats/observatory")
            assert resp.status_code == 200, resp.text
            assert "public" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            body_text = resp.text
            data = resp.json()

            # Zero sensitive ops info / PII / filesystem path leaks
            for forbidden in (
                "author-secret@example.com",
                "private-thread@example.com",
                "reader-secret@example.com",
                "sag2_corpus.db",
                str(env["sag2_dir"]),
                "JWT_SECRET",
                "API_KEY",
            ):
                assert forbidden not in body_text, f"Sensitive value leaked in observatory payload: {forbidden}"

            # SAG2 readonly telemetry
            sag2 = data["sag2"]
            assert sag2["available"] is True
            assert sag2["journal_mode"] == "DELETE"
            assert sag2["documents_count"] == 6
            assert sag2["passages_count"] == 7
            assert sag2["vocabulary_size"] == 5
            assert sag2["fts_indexed"] is True
            assert len(sag2["domains"]) == 4

            # Anti-Slop v3 content engine metrics
            engine = data["content_engine"]
            assert engine["version"] == "Anti-Slop v3"
            assert engine["scored_total"] == 6
            assert engine["avg_review_score"] > 85.0
            assert engine["pass_rate_85_pct"] == round((5 / 6) * 100.0, 1)
            buckets = {b["bucket"]: b["count"] for b in engine["score_histogram"]}
            assert buckets["95-100"] == 2
            assert buckets["90-94"] == 2
            assert buckets["85-89"] == 1
            assert buckets["80-84"] == 1
            assert buckets["<80"] == 0
            assert len(engine["daily_7d"]) == 7
            assert len(engine["category_distribution"]) == 5
            assert engine["curriculum_progress"]["total_planned"] == 236
            assert engine["curriculum_progress"]["total_published"] == 3

            # Open ecosystem protocols
            eco = data["ecosystem"]
            assert eco["counts"]["articles"] == 2
            assert eco["counts"]["hotspots"] == 6
            assert eco["counts"]["prompts"] == 1
            assert eco["counts"]["forum_threads"] == 1
            proto_paths = {p["path"] for p in eco["protocols"]}
            assert proto_paths == {"/feed.xml", "/rss.xml", "/atom.xml", "/feed.json", "/sitemap.xml", "/llms.txt"}

            # ETag 304
            resp_304 = await client.get("/api/v1/stats/observatory", headers={"If-None-Match": etag})
            assert resp_304.status_code == 304

    asyncio.run(_run())


def test_observatory_gracefully_degrades_when_sag2_missing(tmp_path: Path):
    async def _run():
        async with isolated_wave3_env(tmp_path, with_sag2=False) as env:
            client: AsyncClient = env["client"]
            resp = await client.get("/api/v1/stats/observatory")
            assert resp.status_code == 200, resp.text
            data = resp.json()
            assert data["sag2"]["available"] is False
            assert data["sag2"]["documents_count"] == 0
            assert data["ecosystem"]["counts"]["articles"] == 2

    asyncio.run(_run())
