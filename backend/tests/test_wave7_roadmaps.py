"""Wave 7 Backend Cross-Corpus Research Roadmaps API tests:
1. GET /api/v1/roadmaps/tracks & /tracks/{track_id} (120s cache + ETag/304, <25ms hot response, pure scalar SQL)
2. 6 flagship tracks x 4 prerequisite stages fusing original articles, all 56 curriculum lessons,
   high-score hotspots, interactive labs, SRS decks, and public forum discussions
3. Strict published/approved-only filter & zero PII leakage (no emails, no IPs, no drafts/hidden)
4. Boundary-aware short-token matching (e.g. 'URL'/'Template' must not falsely trigger 'rl'/'mla')
5. Graceful fallback on empty DB (still returns 6 tracks with all 56 curriculum outlines + labs/decks)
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
from app.api.v1 import roadmaps as roadmaps_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Article, ArticleTag, Tag
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicTag
from app.models.user import User


@asynccontextmanager
async def isolated_roadmaps_app(tmp_path: Path, *, seed_data: bool = True):
    """挂载 roadmaps.router 到隔离临时 FastAPI() + SQLite 实例。"""
    db_file = tmp_path / ("wave7_roadmaps_seed.db" if seed_data else "wave7_roadmaps_empty.db")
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
    test_app.include_router(roadmaps_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    ids_map = {}
    try:
        if seed_data:
            pw_hash = await get_password_hash("RoadmapTest123!")
            now = datetime.now(timezone.utc)
            today = now.date()

            async with session_maker() as session:
                author = User(
                    username="qianxi_roadmap",
                    email="roadmap-secret-pii@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
                session.add(author)
                await session.flush()

                t_rl = Tag(name="强化学习", slug="rl")
                t_muon = Tag(name="Muon", slug="muon")
                t_mla = Tag(name="MLA", slug="mla")
                t_vlm = Tag(name="多模态", slug="multimodal")
                t_sag2 = Tag(name="Agentic-SAG2", slug="agentic-sag2")
                session.add_all([t_rl, t_muon, t_mla, t_vlm, t_sag2])
                await session.flush()

                # 覆盖六大路线的代表性原创长文 + 1 篇草稿
                art_bellman = Article(
                    title="强化学习基石：马尔可夫决策过程与贝尔曼最优方程推导",
                    slug="rm-art-bellman",
                    summary="从 MDP 五元组与状态价值出发，手推贝尔曼方程。",
                    content_md="# 不应读取正文",
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=18,
                    view_count=1800,
                    like_count=62,
                    published_at=now - timedelta(days=20),
                )
                art_grpo = Article(
                    title="从策略梯度、Actor-Critic、PPO 到 GRPO 后训练演进全解",
                    slug="rm-art-grpo",
                    summary="系统对比 REINFORCE、GAE、PPO 裁剪与 GRPO 无 Critic 组内相对优势。",
                    content_md="# grpo",
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=24,
                    view_count=2600,
                    like_count=105,
                    published_at=now - timedelta(days=10),
                )
                art_sgd = Article(
                    title="随机近似（Robbins-Monro）与 SGD 动量收敛理论直觉",
                    slug="rm-art-sgd",
                    summary="夯实优化器数学基础：随机近似与梯度下降。",
                    content_md="# sgd",
                    category="优化器",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=16,
                    view_count=1200,
                    like_count=40,
                    published_at=now - timedelta(days=18),
                )
                art_muon = Article(
                    title="从 SGD 到 Muon：Newton-Schulz 正交化优化器与 ZeRO 分布式训练",
                    slug="rm-art-muon",
                    summary="深度拆解 Muon 论文核心与 ZeRO 显存切分。",
                    content_md="# muon",
                    category="优化器",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=22,
                    view_count=2200,
                    like_count=91,
                    published_at=now - timedelta(days=8),
                )
                art_flash = Article(
                    title="FlashAttention 分块 Online-Softmax 与 IO 感知优化拆解",
                    slug="rm-art-flash",
                    summary="剖析 GPU SRAM 与 HBM 读写瓶颈。",
                    content_md="# flash",
                    category="AI基础设施",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=20,
                    view_count=3100,
                    like_count=120,
                    published_at=now - timedelta(days=14),
                )
                art_mla = Article(
                    title="DeepSeek MLA、mHC、Engram 到 V4.1 与 Qwen3.8 架构演进",
                    slug="rm-art-mla",
                    summary="全面解析低秩键值压缩与前沿稀疏架构。",
                    content_md="# mla",
                    category="AI模型",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=25,
                    view_count=2900,
                    like_count=110,
                    published_at=now - timedelta(days=4),
                )
                art_vit = Article(
                    title="多模态基石四部曲：ViT、CLIP、BLIP-2 与 BEiT-3 演进脉络",
                    slug="rm-art-vit",
                    summary="梳理视觉表征与图文跨模态对齐经典架构。",
                    content_md="# vit",
                    category="多模态",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=21,
                    view_count=1950,
                    like_count=77,
                    published_at=now - timedelta(days=12),
                )
                art_sag2 = Article(
                    title="Agentic-SAG2：零向量超图多跳检索与四层只读沙箱架构设计",
                    slug="rm-art-sag2",
                    summary="基于 SQLite FTS5 BM25 与超图多跳实现生产级可审计 Agent。",
                    content_md="# sag2",
                    category="Agent工程",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=19,
                    view_count=2050,
                    like_count=84,
                    published_at=now - timedelta(days=3),
                )
                art_draft = Article(
                    title="未发布草稿：GRPO 与 Muon 机密实验记录",
                    slug="rm-art-draft",
                    summary="严禁出现在公开路线图接口中",
                    content_md="# secret",
                    category="AI模型",
                    author_id=author.id,
                    status="draft",
                    published_at=now,
                )
                session.add_all(
                    [
                        art_bellman,
                        art_grpo,
                        art_sgd,
                        art_muon,
                        art_flash,
                        art_mla,
                        art_vit,
                        art_sag2,
                        art_draft,
                    ]
                )
                await session.flush()

                session.add_all(
                    [
                        ArticleTag(article_id=art_bellman.id, tag_id=t_rl.id),
                        ArticleTag(article_id=art_grpo.id, tag_id=t_rl.id),
                        ArticleTag(article_id=art_muon.id, tag_id=t_muon.id),
                        ArticleTag(article_id=art_mla.id, tag_id=t_mla.id),
                        ArticleTag(article_id=art_vit.id, tag_id=t_vlm.id),
                        ArticleTag(article_id=art_sag2.id, tag_id=t_sag2.id),
                    ]
                )

                # 已发布的专栏讲次 + 高分非专栏热点 + 噪声热点 + 隐藏热点
                hot_curr_rl1 = HotTopic(
                    topic_date=today - timedelta(days=6),
                    title="强化学习直觉入门：MDP 五元组与折扣回报手算（实装版）",
                    slug="rm-hot-rl-1",
                    summary="用 3 步选路游戏建立 MDP 与稀疏奖励直觉。",
                    analysis_md="# analysis",
                    heat_score=91.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="研究论文",
                    series_key="rl-post-training",
                    series_title="强化学习与大模型后训练决策",
                    lesson_order=1,
                    difficulty_level="beginner",
                    review_score=93,
                    published_at=now - timedelta(days=6),
                )
                hot_curr_vla9 = HotTopic(
                    topic_date=today - timedelta(days=2),
                    title="VLA 视觉-语言-动作模型拆解：RT-2 与 OpenVLA 实装精讲",
                    slug="rm-hot-vla-9",
                    summary="深入拆解 256 桶动作离散化与 VLM 主干融合。",
                    analysis_md="# vla9",
                    heat_score=94.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=9,
                    difficulty_level="intermediate",
                    review_score=95,
                    published_at=now - timedelta(days=2),
                )
                hot_paper_dapo = HotTopic(
                    topic_date=today - timedelta(days=1),
                    title="DAPO 与 Dr.GRPO：破解长思维链熵坍缩与长度偏置",
                    slug="rm-hot-dapo",
                    summary="高分前沿论文精读：无 Critic 后训练关键工程技巧。",
                    analysis_md="# dapo",
                    heat_score=95.5,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="后训练",
                    review_score=96,
                    published_at=now - timedelta(days=1),
                )
                hot_paper_noise = HotTopic(
                    topic_date=today - timedelta(days=1),
                    title="前端 HTML Template 与 URL 编码实践随笔",
                    slug="rm-hot-noise",
                    summary="浏览器 template 渲染与 url 规范化。",
                    analysis_md="# noise",
                    heat_score=65.0,
                    status="published",
                    primary_category="前端工程",
                    topic_tag="工程工具",
                    review_score=86,
                    published_at=now - timedelta(days=1),
                )
                hot_hidden = HotTopic(
                    topic_date=today,
                    title="隐藏热点：GRPO 与 VLA 内部草稿严禁泄露",
                    slug="rm-hot-hidden",
                    summary="隐藏状态",
                    analysis_md="# hidden",
                    heat_score=99.0,
                    status="hidden",
                    primary_category="AI模型",
                    review_score=99,
                )
                session.add_all([hot_curr_rl1, hot_curr_vla9, hot_paper_dapo, hot_paper_noise, hot_hidden])
                await session.flush()

                session.add(HotTopicTag(topic_id=hot_paper_dapo.id, tag_id=t_rl.id))

                # 极客论坛分类 + 公开 VLA 思辨帖 + 隐藏帖（带敏感字段验证零泄露）
                cat = ForumCategory(name="技术思辨", slug="debate", is_default=True, is_active=True)
                session.add(cat)
                await session.flush()

                thread_vla = ForumThread(
                    category_id=cat.id,
                    title="VLA 端到端离散 Token vs π0 快慢脑 Flow Matching 路线思辨",
                    status="approved",
                    is_featured=True,
                    is_hidden=False,
                    thread_kind="debate",
                    reply_count=18,
                    view_count=420,
                    like_count=27,
                    author_nickname="具身观察员",
                    author_email="forum-secret-pii@example.com",
                    ip_address="203.0.113.42",
                )
                thread_hidden = ForumThread(
                    category_id=cat.id,
                    title="隐藏 VLA 讨论帖严禁出现在路线图",
                    status="approved",
                    is_hidden=True,
                    author_nickname="tester",
                    author_email="hidden-pii@example.com",
                    ip_address="198.51.100.7",
                )
                session.add_all([thread_vla, thread_hidden])
                await session.commit()

                ids_map = {
                    "art_bellman": art_bellman.id,
                    "art_grpo": art_grpo.id,
                    "art_sgd": art_sgd.id,
                    "art_muon": art_muon.id,
                    "art_flash": art_flash.id,
                    "art_mla": art_mla.id,
                    "art_vit": art_vit.id,
                    "art_sag2": art_sag2.id,
                    "hot_curr_rl1": hot_curr_rl1.id,
                    "hot_curr_vla9": hot_curr_vla9.id,
                    "hot_paper_dapo": hot_paper_dapo.id,
                    "hot_paper_noise": hot_paper_noise.id,
                    "thread_vla": thread_vla.id,
                }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_roadmaps_tracks_cross_corpus_fusion_etag_and_zero_pii(tmp_path: Path):
    async def _run():
        async with isolated_roadmaps_app(tmp_path, seed_data=True) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/roadmaps/tracks")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # 零 PII 与草稿/隐藏严格隔离
            body_text = resp.text
            assert "roadmap-secret-pii@example.com" not in body_text
            assert "forum-secret-pii@example.com" not in body_text
            assert "hidden-pii@example.com" not in body_text
            assert "203.0.113.42" not in body_text
            assert "198.51.100.7" not in body_text
            assert "未发布草稿：GRPO 与 Muon 机密实验记录" not in body_text
            assert "隐藏热点：GRPO 与 VLA 内部草稿严禁泄露" not in body_text
            assert "隐藏 VLA 讨论帖严禁出现在路线图" not in body_text

            data = resp.json()
            summary = data["summary"]
            tracks = data["tracks"]

            # 6 条旗舰路线图，覆盖 100% 全部 56 讲教学专栏
            assert summary["total_tracks"] == 6
            assert len(tracks) == 6
            assert summary["fused_curriculum_count"] == 56
            assert summary["published_curriculum_count"] == 2
            assert summary["fused_article_count"] == 8
            assert summary["total_estimated_hours"] > 0

            tracks_by_id = {t["id"]: t for t in tracks}
            expected_ids = {
                "rl-post-training-mastery",
                "optimizers-distributed-systems",
                "attention-inference-engine",
                "multimodal-world-models-path",
                "production-agent-sag2",
                "embodied-zero-to-vla-path",
            }
            assert set(tracks_by_id.keys()) == expected_ids

            # 每条路线均有 4 个递进阶段，且单条路线内无重复 node_id
            for t in tracks:
                assert len(t["stages"]) == 4
                assert [s["stage_number"] for s in t["stages"]] == [1, 2, 3, 4]
                node_ids = [n["node_id"] for s in t["stages"] for n in s["nodes"]]
                assert len(node_ids) == len(set(node_ids)), f"duplicate nodes in {t['id']}"

            # 验证 ① 强化学习路线：原创 Bellman(Stage1) + GRPO(Stage2) + 已发布专栏第1讲 + DAPO高分热点(Stage3) + Lab/Deck(Stage4)
            rl_track = tracks_by_id["rl-post-training-mastery"]
            rl_s1_nodes = rl_track["stages"][0]["nodes"]
            rl_s2_nodes = rl_track["stages"][1]["nodes"]
            rl_s3_nodes = rl_track["stages"][2]["nodes"]
            rl_s4_nodes = rl_track["stages"][3]["nodes"]

            assert any(n["node_id"] == f"article:{ids['art_bellman']}" for n in rl_s1_nodes)
            rl_curr_1 = next(n for n in rl_s1_nodes if n["node_id"] == "curriculum:rl-post-training:1")
            assert rl_curr_1["published"] is True
            assert rl_curr_1["url"] == f"/hotspots/{ids['hot_curr_rl1']}"
            assert rl_curr_1["progress_key"] == "rl-post-training:1"

            rl_curr_2 = next(n for n in rl_s1_nodes if n["node_id"] == "curriculum:rl-post-training:2")
            assert rl_curr_2["published"] is False
            assert rl_curr_2["series_key"] == "rl-post-training"
            assert rl_curr_2["lesson_order"] == 2

            assert any(n["node_id"] == f"article:{ids['art_grpo']}" for n in rl_s2_nodes)
            assert any(n["node_id"] == f"hotspot:{ids['hot_paper_dapo']}" for n in rl_s3_nodes)
            assert any(n["url"] == "/lab?preset=gridworld-rl" for n in rl_s4_nodes)
            assert any(n["url"] == "/lab?preset=grpo-vs-ppo" for n in rl_s4_nodes)
            assert any(n["url"] == "/deck" for n in rl_s4_nodes)

            # 噪声文章 "URL/Template" 绝不可误命中任何路线
            all_node_ids = {
                n["node_id"] for t in tracks for s in t["stages"] for n in s["nodes"]
            }
            assert f"hotspot:{ids['hot_paper_noise']}" not in all_node_ids

            # 验证 ② 优化器路线：SGD 在 Stage 1，Muon/ZeRO 在 Stage 2，Muon Lab 在 Stage 4
            opt_track = tracks_by_id["optimizers-distributed-systems"]
            assert any(n["node_id"] == f"article:{ids['art_sgd']}" for n in opt_track["stages"][0]["nodes"])
            assert any(n["node_id"] == f"article:{ids['art_muon']}" for n in opt_track["stages"][1]["nodes"])
            assert any(n["url"] == "/lab?preset=muon-vs-adamw" for n in opt_track["stages"][3]["nodes"])

            # 验证 ③ 注意力与推理路线：FlashAttention(Stage1) + DeepSeek MLA(Stage2) + Chunked Prefill Lab(Stage4)
            attn_track = tracks_by_id["attention-inference-engine"]
            assert any(n["node_id"] == f"article:{ids['art_flash']}" for n in attn_track["stages"][0]["nodes"])
            assert any(n["node_id"] == f"article:{ids['art_mla']}" for n in attn_track["stages"][1]["nodes"])
            assert any(n["url"] == "/lab?preset=chunked-prefill" for n in attn_track["stages"][3]["nodes"])

            # 验证 ④ 多模态路线：ViT/CLIP/BLIP-2/BEiT-3(Stage1)
            mm_track = tracks_by_id["multimodal-world-models-path"]
            assert any(n["node_id"] == f"article:{ids['art_vit']}" for n in mm_track["stages"][0]["nodes"])

            # 验证 ⑤ Agent & SAG2 路线：Agentic-SAG2 原创 + BM25 沙盒
            agent_track = tracks_by_id["production-agent-sag2"]
            assert any(
                n["node_id"] == f"article:{ids['art_sag2']}"
                for s in agent_track["stages"][:2]
                for n in s["nodes"]
            )
            assert any(n["url"] == "/lab?preset=sag2-bm25" for n in agent_track["stages"][3]["nodes"])

            # 验证 ⑥ 具身 VLA 路线：已发布第 9 讲 + 公开论坛 VLA 路线思辨帖
            vla_track = tracks_by_id["embodied-zero-to-vla-path"]
            vla_curr_9 = next(
                n for n in vla_track["stages"][2]["nodes"] if n["node_id"] == "curriculum:embodied-zero-to-vla:9"
            )
            assert vla_curr_9["published"] is True
            assert vla_curr_9["url"] == f"/hotspots/{ids['hot_curr_vla9']}"
            assert any(
                n["node_id"] == f"forum:{ids['thread_vla']}" and n["url"] == f"/forum/{ids['thread_vla']}"
                for n in vla_track["stages"][3]["nodes"]
            )

            # 单路线详情接口 & 404 检查
            detail_ok = await client.get("/api/v1/roadmaps/tracks/rl-post-training-mastery")
            assert detail_ok.status_code == 200
            assert detail_ok.json()["track"]["id"] == "rl-post-training-mastery"

            detail_404 = await client.get("/api/v1/roadmaps/tracks/not-a-real-track")
            assert detail_404.status_code == 404

            # ETag 304 命中 & 热缓存延迟 < 25ms
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/roadmaps/tracks", headers={"If-None-Match": etag})
            elapsed_304_ms = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert elapsed_304_ms < 25.0

            t1 = time.perf_counter()
            resp_hot = await client.get("/api/v1/roadmaps/tracks")
            elapsed_hot_ms = (time.perf_counter() - t1) * 1000.0
            assert resp_hot.status_code == 200
            assert elapsed_hot_ms < 25.0

    asyncio.run(_run())


def test_roadmaps_tracks_graceful_empty_database_fallback(tmp_path: Path):
    """空数据库场景下仍应优雅返回 6 条完整路线、56 讲大纲、实验室与论坛兜底节点。"""

    async def _run():
        async with isolated_roadmaps_app(tmp_path, seed_data=False) as env:
            client: AsyncClient = env["client"]
            resp = await client.get("/api/v1/roadmaps/tracks")
            assert resp.status_code == 200, resp.text
            data = resp.json()
            assert data["summary"]["total_tracks"] == 6
            assert data["summary"]["fused_curriculum_count"] == 56
            assert data["summary"]["fused_article_count"] == 0
            vla_track = next(t for t in data["tracks"] if t["id"] == "embodied-zero-to-vla-path")
            assert any(n["node_id"] == "forum:vla-route-debate" for n in vla_track["stages"][3]["nodes"])

    asyncio.run(_run())
