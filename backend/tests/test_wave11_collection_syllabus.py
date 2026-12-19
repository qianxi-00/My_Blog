"""Wave 11 Backend Monograph Executive Syllabus API tests:
1. GET /api/v1/collections/bookshelf/{monograph_id}/syllabus (120s cache + weak ETag/304, <25ms hot hit)
2. Original monograph:
   - Adopted ai_intro (ai_intro_adopted=True) extracts executive summary & Feynman questions
   - CRITICAL REDLINE: Unadopted ai_intro (ai_intro_adopted=False) NEVER leaks; falls back to summary + synthesized Feynman questions
   - Strict published-only & zero PII / zero body blob leakage
3. Curriculum monograph:
   - Extracts HotTopic.key_points_json.points & synthesizes grounded Feynman questions (and honors explicit questions)
   - Never leaks internal pipeline metadata keys (archive_markdown_path / pipeline_state)
   - Preserves lesson_index ascending order, highest review_score dedupe, and curriculum learning_goal
4. 404 for unknown monograph_id + graceful empty database fallback
"""

from __future__ import annotations

import asyncio
import json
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

import app.models  # noqa: F401
from app.api.v1 import collections as collections_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.admin import Admin  # noqa: F401
from app.models.article import Article, ArticleBody, ArticleTag, Tag
from app.models.comment import Comment  # noqa: F401
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.models.user import User


@asynccontextmanager
async def isolated_syllabus_app(tmp_path: Path, *, seed_data: bool = True):
    db_file = tmp_path / ("wave11_syllabus_seed.db" if seed_data else "wave11_syllabus_empty.db")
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
    test_app.include_router(collections_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    ids_map = {}
    try:
        if seed_data:
            pw_hash = await get_password_hash("SyllabusTest123!")
            now = datetime.now(timezone.utc)
            today = now.date()

            async with session_maker() as session:
                author = User(
                    username="syllabus_author",
                    email="syllabus-private-pii@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
                session.add(author)
                await session.flush()

                t_rl = Tag(name="强化学习", slug="w11-rl")
                t_grpo = Tag(name="GRPO", slug="w11-grpo")
                t_bellman = Tag(name="贝尔曼方程", slug="w11-bellman")
                t_emb = Tag(name="具身智能", slug="w11-embodied")
                session.add_all([t_rl, t_grpo, t_bellman, t_emb])
                await session.flush()

                # Ch 1: 已采纳 ai_intro（必须命中 summary 与 questions）
                art_rl_1 = Article(
                    title="【强化学习】1 马尔可夫决策过程与贝尔曼最优方程",
                    slug="w11-rl-01",
                    summary="普通旧摘要：MDP 五元组入门。",
                    content_md="SECRET_BODY_BLOB_NEVER_READ_01 " + ("推" * 5400),
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=14,
                    view_count=3100,
                    like_count=110,
                    published_at=now - timedelta(days=20),
                    ai_intro=json.dumps(
                        {
                            "summary": "以状态转移矩阵为核心刻画 MDP 五元组；通过压缩映射定理证明贝尔曼最优算子存在唯一不动点。",
                            "questions": [
                                "为什么折扣因子 gamma < 1 是保证贝尔曼最优算子构成压缩映射的充分条件？",
                                "状态价值函数 V*(s) 与动作价值函数 Q*(s,a) 在最优策略下如何互相转换？",
                            ],
                        },
                        ensure_ascii=False,
                    ),
                    ai_intro_adopted=True,
                )

                # Ch 4: 未采纳 ai_intro（红线：绝不可泄露未采纳导读内容！）
                art_rl_4 = Article(
                    title="【强化学习】4 时序差分（TD）与 Q-Learning 采样估计",
                    slug="w11-rl-04",
                    summary="利用单步自举误差更新动作价值表；对比 On-policy SARSA 与 Off-policy Q-Learning 的收敛差异。",
                    content_md="# stub",
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=12,
                    view_count=1900,
                    like_count=62,
                    published_at=now - timedelta(days=12),
                    ai_intro=json.dumps(
                        {
                            "summary": "UNADOPTED_LEAK_SUMMARY_DO_NOT_EXPOSE",
                            "questions": ["UNADOPTED_LEAK_QUESTION_DO_NOT_EXPOSE?"],
                        },
                        ensure_ascii=False,
                    ),
                    ai_intro_adopted=False,
                )

                # Ch 11: 无 ai_intro，验证优雅回退到摘要 + 自动费曼自测题
                art_rl_11 = Article(
                    title="【强化学习】11 从 PPO 到 GRPO 与 DPO 大模型后训练演进",
                    slug="w11-rl-11",
                    summary="GRPO 通过组内相对奖励标准化省去 Critic 显存开销；DPO 将 RLHF 目标重参数化为闭式偏好对数似然。",
                    content_md="SECRET_BODY_BLOB_NEVER_READ_11 " + ("优" * 6200),
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=16,
                    view_count=2600,
                    like_count=94,
                    published_at=now - timedelta(days=3),
                    ai_intro=None,
                    ai_intro_adopted=False,
                )

                # 草稿文章：绝不可出现在 syllabus
                art_draft = Article(
                    title="【强化学习】99 未发布草稿严禁出现在教学大纲",
                    slug="w11-rl-draft",
                    summary="DRAFT_LEAK_MUST_NOT_APPEAR",
                    content_md="草" * 5000,
                    category="强化学习",
                    author_id=author.id,
                    status="draft",
                    ai_intro=json.dumps({"summary": "DRAFT_AI_INTRO_SECRET"}, ensure_ascii=False),
                    ai_intro_adopted=True,
                )

                session.add_all([art_rl_11, art_rl_1, art_rl_4, art_draft])
                await session.flush()

                # 为 art_rl_4 写入垂直拆分正文，验证纯标量 func.length 统计 7600 字且不读正文
                session.add(
                    ArticleBody(
                        article_id=art_rl_4.id,
                        content_md="SECRET_SPLIT_BODY_04 " + ("差" * 7579),
                    )
                )
                session.add_all(
                    [
                        ArticleTag(article_id=art_rl_1.id, tag_id=t_rl.id),
                        ArticleTag(article_id=art_rl_1.id, tag_id=t_bellman.id),
                        ArticleTag(article_id=art_rl_4.id, tag_id=t_rl.id),
                        ArticleTag(article_id=art_rl_11.id, tag_id=t_rl.id),
                        ArticleTag(article_id=art_rl_11.id, tag_id=t_grpo.id),
                    ]
                )

                # 教学专栏：第 1 讲（含 key_points_json.points + 内部元数据键需被屏蔽）
                h_emb_1 = HotTopic(
                    topic_date=today - timedelta(days=5),
                    title="具身智能到底在做什么：感知-规划-控制闭环与生活类比",
                    slug="w11-emb-01",
                    summary="以端起桌面水杯的 10Hz 闭环走查，讲透具身智能与纯对话大模型的本质分野。",
                    analysis_md="# stub",
                    key_points_json={
                        "points": [
                            "物理世界不可逆性：机械臂一次误碰代价远高于文本生成一次幻觉",
                            "10Hz 感知-规划-控制闭环：视觉观测每 100ms 修正末端 2mm 偏移",
                            "延迟与带宽约束：边缘推理延迟直接决定抓取稳定性",
                        ],
                        "tags": ["VLA", "控制闭环"],
                        "archive_markdown_path": "/secret/internal/path/never_leak.md",
                        "pipeline_state": "published",
                    },
                    heat_score=94.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=1,
                    difficulty_level="beginner",
                    review_score=95,
                    published_at=now - timedelta(days=5),
                )

                # 第 3 讲（含显式 feynman_questions）
                h_emb_3 = HotTopic(
                    topic_date=today - timedelta(days=2),
                    title="3D 空间坐标变换直觉：世界系、基座系与末端夹爪旋转走查",
                    slug="w11-emb-03",
                    summary="手算单个 3D 点从相机系换算到机械臂基座系的齐次变换矩阵。",
                    analysis_md="SECRET_HOTSPOT_BLOB_03 " + ("坐" * 5800),
                    key_points_json={
                        "points": [
                            "齐次变换矩阵 SE(3) 统一表达 3D 旋转与平移",
                            "手眼标定外参决定视觉定位能否精准映射到基座坐标系",
                        ],
                        "feynman_questions": [
                            "为什么旋转矩阵必须满足正交性 R^T R = I 且 det(R) = 1？",
                        ],
                    },
                    heat_score=90.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=3,
                    difficulty_level="beginner",
                    review_score=92,
                    published_at=now - timedelta(days=2),
                )

                # 隐藏第 2 讲：绝不可出现
                h_emb_2_hidden = HotTopic(
                    topic_date=today - timedelta(days=3),
                    title="隐藏讲次：严禁出现在专栏大纲",
                    slug="w11-emb-02-hidden",
                    summary="HIDDEN_LESSON_SECRET",
                    analysis_md="隐" * 5000,
                    key_points_json={"points": ["HIDDEN_POINT_SECRET"]},
                    heat_score=99.0,
                    status="hidden",
                    primary_category="AI模型",
                    series_key="embodied-zero-to-vla",
                    lesson_order=2,
                    review_score=99,
                )

                session.add_all([h_emb_3, h_emb_1, h_emb_2_hidden])
                await session.flush()

                session.add(
                    HotTopicBody(
                        topic_id=h_emb_1.id,
                        analysis_md="SECRET_HOTSPOT_SPLIT_01 " + ("具" * 6776),
                    )
                )
                session.add(HotTopicTag(topic_id=h_emb_1.id, tag_id=t_emb.id))
                await session.commit()

                ids_map = {
                    "art_rl_1": art_rl_1.id,
                    "art_rl_4": art_rl_4.id,
                    "art_rl_11": art_rl_11.id,
                    "h_emb_1": h_emb_1.id,
                    "h_emb_3": h_emb_3.id,
                }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_original_monograph_syllabus_adopted_redline_and_etag(tmp_path: Path):
    async def _run():
        async with isolated_syllabus_app(tmp_path, seed_data=True) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            raw_text = resp.text
            # 严禁泄露：未采纳 ai_intro、草稿、作者 PII、大字段正文
            assert "UNADOPTED_LEAK_SUMMARY_DO_NOT_EXPOSE" not in raw_text
            assert "UNADOPTED_LEAK_QUESTION_DO_NOT_EXPOSE" not in raw_text
            assert "DRAFT_LEAK_MUST_NOT_APPEAR" not in raw_text
            assert "DRAFT_AI_INTRO_SECRET" not in raw_text
            assert "syllabus-private-pii@example.com" not in raw_text
            assert "SECRET_BODY_BLOB_NEVER_READ" not in raw_text
            assert "SECRET_SPLIT_BODY_04" not in raw_text

            data = resp.json()
            assert data["monograph"]["id"] == "monograph-rl-foundations"
            assert "chapters" not in data["monograph"]

            chapters = data["chapters"]
            assert [c["entity_id"] for c in chapters] == [
                ids["art_rl_1"],
                ids["art_rl_4"],
                ids["art_rl_11"],
            ]

            # Ch 1: 已采纳 ai_intro 生效
            ch1 = chapters[0]
            assert ch1["intro_source"] == "ai_intro"
            assert ch1["questions_source"] == "ai_intro"
            assert "压缩映射定理" in ch1["executive_summary"]
            assert len(ch1["key_insights"]) == 2
            assert len(ch1["feynman_questions"]) == 2
            assert "gamma < 1" in ch1["feynman_questions"][0]
            assert "强化学习" in ch1["tags"] and "贝尔曼方程" in ch1["tags"]

            # Ch 4: 未采纳 ai_intro 必须回退到 summary + 自动费曼题，且 ArticleBody 字数正确
            ch4 = chapters[1]
            assert ch4["intro_source"] == "summary"
            assert ch4["questions_source"] == "generated"
            assert "单步自举" in ch4["executive_summary"]
            assert ch4["word_count"] == 7600
            assert len(ch4["feynman_questions"]) >= 2

            # Ch 11: 无 ai_intro 优雅回退
            ch11 = chapters[2]
            assert ch11["intro_source"] == "summary"
            assert ch11["questions_source"] == "generated"
            assert "GRPO" in ch11["executive_summary"]
            assert len(ch11["key_insights"]) == 2
            assert len(ch11["feynman_questions"]) >= 2

            stats = data["syllabus_stats"]
            assert stats["chapter_count"] == 3
            assert stats["enriched_chapters"] == 1
            assert stats["total_insights"] >= 5
            assert stats["total_feynman_questions"] >= 6
            assert stats["top_tags"][0] == "强化学习"

            # ETag 304 与热缓存命中 (<25ms)
            t0 = time.perf_counter()
            resp_304 = await client.get(
                "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus",
                headers={"If-None-Match": etag},
            )
            assert resp_304.status_code == 304
            assert (time.perf_counter() - t0) * 1000.0 < 25.0

            t1 = time.perf_counter()
            resp_hot = await client.get(
                "/api/v1/collections/bookshelf/monograph-rl-foundations/syllabus"
            )
            assert resp_hot.status_code == 200
            assert (time.perf_counter() - t1) * 1000.0 < 25.0

    asyncio.run(_run())


def test_curriculum_monograph_syllabus_keypoints_questions_and_sanitization(tmp_path: Path):
    async def _run():
        async with isolated_syllabus_app(tmp_path, seed_data=True) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get(
                "/api/v1/collections/bookshelf/curriculum-embodied-zero-to-vla/syllabus"
            )
            assert resp.status_code == 200, resp.text
            raw_text = resp.text

            # 屏蔽隐藏讲次、内部流水线路径与大字段正文
            assert "HIDDEN_LESSON_SECRET" not in raw_text
            assert "HIDDEN_POINT_SECRET" not in raw_text
            assert "archive_markdown_path" not in raw_text
            assert "/secret/internal/path/never_leak.md" not in raw_text
            assert "SECRET_HOTSPOT_BLOB_03" not in raw_text
            assert "SECRET_HOTSPOT_SPLIT_01" not in raw_text

            data = resp.json()
            chapters = data["chapters"]
            assert [c["lesson_index"] for c in chapters] == [1, 3]
            assert [c["entity_id"] for c in chapters] == [ids["h_emb_1"], ids["h_emb_3"]]

            # 第 1 讲：提取 key_points_json.points + 自动生成费曼题 + 保留 curriculum learning_goal
            l1 = chapters[0]
            assert l1["intro_source"] == "key_points"
            assert l1["questions_source"] == "generated"
            assert len(l1["key_insights"]) == 3
            assert "物理世界不可逆性" in l1["key_insights"][0]
            assert len(l1["feynman_questions"]) == 3
            assert l1["word_count"] == 6800
            assert l1["learning_goal"] and "一杯水" in l1["learning_goal"]
            assert "具身智能" in l1["tags"] and "VLA" in l1["tags"]

            # 第 3 讲：优先采纳 key_points_json.feynman_questions
            l3 = chapters[1]
            assert l3["intro_source"] == "key_points"
            assert l3["questions_source"] == "key_points"
            assert len(l3["feynman_questions"]) == 1
            assert "正交性" in l3["feynman_questions"][0]

            assert data["syllabus_stats"]["planned_chapters"] == 12
            assert data["syllabus_stats"]["chapter_count"] == 2
            assert data["syllabus_stats"]["enriched_chapters"] == 2

            # 未知专著 ID 返回 404
            resp_404 = await client.get("/api/v1/collections/bookshelf/does-not-exist/syllabus")
            assert resp_404.status_code == 404

    asyncio.run(_run())


def test_syllabus_graceful_empty_database_fallback(tmp_path: Path):
    async def _run():
        async with isolated_syllabus_app(tmp_path, seed_data=False) as env:
            client: AsyncClient = env["client"]
            resp = await client.get(
                "/api/v1/collections/bookshelf/curriculum-rl-post-training/syllabus"
            )
            assert resp.status_code == 200, resp.text
            data = resp.json()
            assert data["monograph"]["id"] == "curriculum-rl-post-training"
            assert data["chapters"] == []
            assert data["syllabus_stats"]["chapter_count"] == 0
            assert data["syllabus_stats"]["planned_chapters"] == 11
            assert data["syllabus_stats"]["total_feynman_questions"] == 0

    asyncio.run(_run())
