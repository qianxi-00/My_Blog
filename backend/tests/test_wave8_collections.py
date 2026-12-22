"""Wave 8 Backend Digital Monographs & Curriculum Bookshelf API tests:
1. GET /api/v1/collections/bookshelf & /bookshelf/{monograph_id} (120s cache + weak ETag/304, <25ms hot hit)
2. 9 structured monographs: 4 original volumes (RL, DeepSeek/LLM Arch, Optimization/Muon, Multimodal/Engineering)
   + 5 curriculum volumes from curriculum_catalog sorted strictly by lesson_index
3. Pure scalar SQL length calculation (supports ArticleBody / HotTopicBody vertical split without loading full text blobs)
4. Strict status == 'published' isolation & zero PII leakage (no drafts, hidden rows, emails, or IPs)
5. Boundary-aware short-token matching (e.g. 'URL'/'Template' must not falsely trigger 'rl'/'mla')
6. Graceful empty database fallback (returns all 9 structured monographs with planned_chapters intact)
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
from app.api.v1 import collections as collections_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Article, ArticleBody, ArticleTag, Tag
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from app.models.user import User


@asynccontextmanager
async def isolated_collections_app(tmp_path: Path, *, seed_data: bool = True):
    """挂载 collections.router 到隔离临时 FastAPI() + SQLite 实例。"""
    db_file = tmp_path / ("wave8_collections_seed.db" if seed_data else "wave8_collections_empty.db")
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
            pw_hash = await get_password_hash("CollectionsTest123!")
            now = datetime.now(timezone.utc)
            today = now.date()

            async with session_maker() as session:
                author = User(
                    username="qianxi_press",
                    email="press-secret-pii@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
                session.add(author)
                await session.flush()

                t_rl = Tag(name="强化学习", slug="rl")
                t_ds = Tag(name="DeepSeek", slug="deepseek")
                t_muon = Tag(name="Muon", slug="muon")
                t_mm = Tag(name="多模态", slug="multimodal")
                session.add_all([t_rl, t_ds, t_muon, t_mm])
                await session.flush()

                # VOL 1: 强化学习原创系列（故意乱序插入，验证自动按章序/先修排序）
                art_rl_grpo = Article(
                    title="【强化学习】11 从 PPO 到 GRPO 与 DPO 大模型后训练演进",
                    slug="col-rl-11",
                    summary="组内相对优势与无 Critic 后训练推导。",
                    content_md="优" * 6200,
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=16,
                    view_count=2400,
                    like_count=88,
                    published_at=now - timedelta(days=5),
                )
                art_rl_mdp = Article(
                    title="【强化学习】1 马尔可夫决策过程与贝尔曼最优方程",
                    slug="col-rl-01",
                    summary="MDP 五元组与状态价值迭代基础。",
                    content_md="基" * 5400,
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=14,
                    view_count=3100,
                    like_count=112,
                    published_at=now - timedelta(days=30),
                )
                art_rl_td = Article(
                    title="【强化学习】4 时序差分（TD）与 Q-Learning 采样估计",
                    slug="col-rl-04",
                    summary="TD(0) 自举与 SARSA 对比。",
                    content_md="差" * 4800,
                    category="强化学习",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=12,
                    view_count=1900,
                    like_count=61,
                    published_at=now - timedelta(days=20),
                )

                # VOL 2: DeepSeek & 现代大模型架构（含 ArticleBody 垂直拆分字数测试）
                art_flash = Article(
                    title="FlashAttention 分块 Online-Softmax 与 GPU SRAM 优化",
                    slug="col-arch-flash",
                    summary="IO 感知注意力内核完整推演。",
                    content_md="# stub",
                    category="AI基础设施",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=18,
                    view_count=3500,
                    like_count=130,
                    published_at=now - timedelta(days=18),
                )
                art_deepseek = Article(
                    title="DeepSeek mHC、Engram、V4.1-Flash 与 Qwen3.8 架构深度拆解",
                    slug="col-arch-ds",
                    summary="前沿稀疏混合与超连接架构全景分析。",
                    content_md="架" * 7100,
                    category="AI模型",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=20,
                    view_count=2950,
                    like_count=104,
                    published_at=now - timedelta(days=4),
                )

                # VOL 3: 随机优化动力学（SGD -> ZeRO -> Muon）
                art_sgd = Article(
                    title="随机近似（Robbins-Monro）与 SGD 梯度下降收敛动力学",
                    slug="col-opt-sgd",
                    summary="从数学底层理解随机梯度下降。",
                    content_md="随" * 4500,
                    category="优化器",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=12,
                    view_count=1500,
                    like_count=49,
                    published_at=now - timedelta(days=25),
                )
                art_zero = Article(
                    title="ZeRO 显存优化与分布式训练状态切分全解",
                    slug="col-opt-zero",
                    summary="拆解 ZeRO-1/2/3 优化器状态通信账。",
                    content_md="显" * 5100,
                    category="分布式训练",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=15,
                    view_count=1820,
                    like_count=58,
                    published_at=now - timedelta(days=16),
                )
                art_muon = Article(
                    title="从 SGD 到 Muon：Newton-Schulz 正交化动量优化器原理",
                    slug="col-opt-muon",
                    summary="剖析二维权重矩阵正交化更新为何加速收敛。",
                    content_md="正" * 6400,
                    category="优化器",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=17,
                    view_count=2700,
                    like_count=96,
                    published_at=now - timedelta(days=7),
                )

                # VOL 4: 多模态视觉-语言 + 工程笔记合辑（同时测试短词边界防误判）
                art_vit = Article(
                    title="ViT、CLIP 与 BLIP-2：视觉-语言跨模态表征演进",
                    slug="col-mm-vit",
                    summary="图像 Patch 与对比对齐范式拆解。",
                    content_md="视" * 5600,
                    category="多模态",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=15,
                    view_count=2100,
                    like_count=72,
                    published_at=now - timedelta(days=14),
                )
                art_beit = Article(
                    title="BEiT-3 通用多模态骨干网络精读",
                    slug="col-mm-beit3",
                    summary="Multiway Transformer 统一视觉与语言建模。",
                    content_md="模" * 4900,
                    category="多模态",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=13,
                    view_count=1650,
                    like_count=55,
                    published_at=now - timedelta(days=11),
                )
                art_eng_noise = Article(
                    title="前端 HTML Template 渲染与 URL 规范化工程笔记",
                    slug="col-eng-url-template",
                    summary="浏览器 template 解析与 url 编码踩坑记录。",
                    content_md="工" * 3200,
                    category="工程笔记",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=9,
                    view_count=900,
                    like_count=22,
                    published_at=now - timedelta(days=2),
                )

                # 未发布草稿 & 待审（严禁出现）
                art_draft = Article(
                    title="【强化学习】99 机密未发布草稿严禁入书架",
                    slug="col-draft-secret",
                    summary="draft must not appear",
                    content_md="秘" * 9999,
                    category="强化学习",
                    author_id=author.id,
                    status="draft",
                    published_at=now,
                )

                session.add_all(
                    [
                        art_rl_grpo,
                        art_rl_mdp,
                        art_rl_td,
                        art_flash,
                        art_deepseek,
                        art_sgd,
                        art_zero,
                        art_muon,
                        art_vit,
                        art_beit,
                        art_eng_noise,
                        art_draft,
                    ]
                )
                await session.flush()

                # 为 art_flash 写入垂直拆分的 ArticleBody，验证优先取更大真实字数
                session.add(ArticleBody(article_id=art_flash.id, content_md="闪" * 8200))

                session.add_all(
                    [
                        ArticleTag(article_id=art_rl_mdp.id, tag_id=t_rl.id),
                        ArticleTag(article_id=art_deepseek.id, tag_id=t_ds.id),
                        ArticleTag(article_id=art_muon.id, tag_id=t_muon.id),
                        ArticleTag(article_id=art_vit.id, tag_id=t_mm.id),
                    ]
                )

                # 教学专栏已发布讲次（乱序插入 + 同讲重复取高分 + 隐藏/草稿过滤 + HotTopicBody 长度）
                h_emb_3 = HotTopic(
                    topic_date=today - timedelta(days=3),
                    title="3D 空间坐标变换直觉：世界系、基座系与末端夹爪旋转走查",
                    slug="col-emb-03",
                    summary="手算相机到机械臂基座齐次变换。",
                    analysis_md="坐" * 5800,
                    heat_score=88.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=3,
                    difficulty_level="beginner",
                    review_score=91,
                    published_at=now - timedelta(days=3),
                )
                h_emb_1_low = HotTopic(
                    topic_date=today - timedelta(days=8),
                    title="具身智能到底在做什么（旧版低分）",
                    slug="col-emb-01-old",
                    summary="旧版",
                    analysis_md="旧" * 4000,
                    heat_score=70.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=1,
                    difficulty_level="beginner",
                    review_score=82,
                    published_at=now - timedelta(days=8),
                )
                h_emb_1_high = HotTopic(
                    topic_date=today - timedelta(days=6),
                    title="具身智能到底在做什么：感知-规划-控制闭环与生活类比",
                    slug="col-emb-01-high",
                    summary="端起桌面水杯的 10Hz 物理闭环走查。",
                    analysis_md="# stub",
                    heat_score=92.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=1,
                    difficulty_level="beginner",
                    review_score=95,
                    published_at=now - timedelta(days=6),
                )
                h_emb_2_hidden = HotTopic(
                    topic_date=today - timedelta(days=4),
                    title="隐藏专栏讲次：严禁出现在公开书架",
                    slug="col-emb-02-hidden",
                    summary="hidden lesson",
                    analysis_md="隐" * 6000,
                    heat_score=99.0,
                    status="hidden",
                    primary_category="AI模型",
                    series_key="embodied-zero-to-vla",
                    lesson_order=2,
                    review_score=99,
                )
                h_agent_1 = HotTopic(
                    topic_date=today - timedelta(days=5),
                    title="Agent 的本质状态机：ReAct 推理-行动循环与终止条件拆解",
                    slug="col-agent-01",
                    summary="有限状态机拆解 ReAct 闭环。",
                    analysis_md="智" * 6100,
                    heat_score=90.0,
                    status="published",
                    primary_category="AI应用",
                    topic_tag="Agent与工具",
                    series_key="agent-engineering",
                    series_title="Agent 工程与前沿智能体架构",
                    lesson_order=1,
                    difficulty_level="beginner",
                    review_score=93,
                    published_at=now - timedelta(days=5),
                )
                h_rl_2 = HotTopic(
                    topic_date=today - timedelta(days=2),
                    title="动态规划与策略评估：贝尔曼期望方程手算",
                    slug="col-rl-curr-02",
                    summary="价值迭代与策略迭代手算。",
                    analysis_md="贝" * 5500,
                    heat_score=89.0,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="研究论文",
                    series_key="rl-post-training",
                    series_title="强化学习与大模型后训练决策",
                    lesson_order=2,
                    difficulty_level="beginner",
                    review_score=92,
                    published_at=now - timedelta(days=2),
                )

                session.add_all(
                    [h_emb_3, h_emb_1_low, h_emb_1_high, h_emb_2_hidden, h_agent_1, h_rl_2]
                )
                await session.flush()

                # 为 h_emb_1_high 写入垂直拆分正文，验证取最大字数 6800
                session.add(HotTopicBody(topic_id=h_emb_1_high.id, analysis_md="具" * 6800))
                session.add(HotTopicTag(topic_id=h_agent_1.id, tag_id=t_rl.id))
                await session.commit()

                ids_map = {
                    "art_rl_mdp": art_rl_mdp.id,
                    "art_rl_td": art_rl_td.id,
                    "art_rl_grpo": art_rl_grpo.id,
                    "art_flash": art_flash.id,
                    "art_deepseek": art_deepseek.id,
                    "art_sgd": art_sgd.id,
                    "art_zero": art_zero.id,
                    "art_muon": art_muon.id,
                    "art_vit": art_vit.id,
                    "art_beit": art_beit.id,
                    "art_eng_noise": art_eng_noise.id,
                    "h_emb_1_high": h_emb_1_high.id,
                    "h_emb_1_low": h_emb_1_low.id,
                    "h_emb_3": h_emb_3.id,
                    "h_agent_1": h_agent_1.id,
                    "h_rl_2": h_rl_2.id,
                }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_bookshelf_monographs_grouping_ordering_etag_and_security(tmp_path: Path):
    async def _run():
        async with isolated_collections_app(tmp_path, seed_data=True) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/collections/bookshelf")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # 严禁泄露未发布草稿、隐藏专栏或任何 PII
            body_text = resp.text
            assert "press-secret-pii@example.com" not in body_text
            assert "机密未发布草稿严禁入书架" not in body_text
            assert "隐藏专栏讲次：严禁出现在公开书架" not in body_text

            data = resp.json()
            summary = data["summary"]
            monographs = data["monographs"]

            # 精确 9 部主书架专著（4 原创 + 一期常驻 5 专栏），二~四期未发布 15 部在 upcoming_monographs
            assert summary["total_monographs"] == 9
            assert summary["original_monographs"] == 4
            assert summary["curriculum_monographs"] == 5
            assert summary["total_curriculum_tracks"] == 20
            assert summary["total_planned_lessons"] == 236
            assert summary["upcoming_count"] == 15
            assert len(monographs) == 9
            assert len(data["upcoming_monographs"]) == 15
            assert [m["volume_number"] for m in monographs] == list(range(1, 10))
            assert summary["curriculum_planned_count"] == 236
            assert summary["curriculum_published_count"] == 4  # emb 1 & 3 + agent 1 + rl 2
            assert summary["original_chapter_count"] == 11
            assert summary["total_chapters"] == 15
            assert summary["total_words"] > 50000
            assert "万字" in summary["total_words_label"]

            by_id = {m["id"]: m for m in monographs}

            # 1) VOL 1: 强化学习专著，按章号 1 -> 4 -> 11 升序
            rl_book = by_id["monograph-rl-foundations"]
            assert rl_book["title"] == "强化学习数学基石与大模型后训练"
            assert [c["entity_id"] for c in rl_book["chapters"]] == [
                ids["art_rl_mdp"],
                ids["art_rl_td"],
                ids["art_rl_grpo"],
            ]
            assert rl_book["total_words"] == 5400 + 4800 + 6200
            assert rl_book["total_words_label"] == "1.6 万字"

            # 2) VOL 2: DeepSeek & 架构专著，验证 ArticleBody 垂直拆分字数 8200
            ds_book = by_id["monograph-llm-deepseek-arch"]
            assert [c["entity_id"] for c in ds_book["chapters"]] == [
                ids["art_flash"],
                ids["art_deepseek"],
            ]
            assert ds_book["chapters"][0]["word_count"] == 8200
            assert ds_book["total_words"] == 8200 + 7100

            # 3) VOL 3: 优化动力学专著（SGD -> ZeRO -> Muon）
            opt_book = by_id["monograph-stochastic-optimization"]
            assert [c["entity_id"] for c in opt_book["chapters"]] == [
                ids["art_sgd"],
                ids["art_zero"],
                ids["art_muon"],
            ]

            # 4) VOL 4: 多模态专著（ViT/CLIP -> BEiT-3 优先，URL/Template 工程笔记不误入 VOL1/VOL2 而排在末尾）
            mm_book = by_id["monograph-multimodal-engineering"]
            assert [c["entity_id"] for c in mm_book["chapters"]] == [
                ids["art_vit"],
                ids["art_beit"],
                ids["art_eng_noise"],
            ]

            # 确认 4 部原创专著间零重复收录
            all_orig_ids = [
                c["entity_id"]
                for m in monographs
                if m["kind"] == "original"
                for c in m["chapters"]
            ]
            assert len(all_orig_ids) == len(set(all_orig_ids)) == 11

            # 5) 专栏专著：embodied-zero-to-vla 严格按 lesson_index=[1, 3] 升序，第1讲取高分版 + HotTopicBody 6800字
            emb_book = by_id["curriculum-embodied-zero-to-vla"]
            assert emb_book["planned_chapters"] == 12
            assert emb_book["chapter_count"] == 2
            assert [c["lesson_index"] for c in emb_book["chapters"]] == [1, 3]
            assert emb_book["chapters"][0]["entity_id"] == ids["h_emb_1_high"]
            assert emb_book["chapters"][0]["word_count"] == 6800
            assert emb_book["chapters"][0]["progress_key"] == "embodied-zero-to-vla:1"
            assert emb_book["chapters"][1]["entity_id"] == ids["h_emb_3"]
            assert emb_book["total_words"] == 6800 + 5800
            assert emb_book["avg_review_score"] == 93.0

            # 单本专著接口 & 404 检查
            single_ok = await client.get("/api/v1/collections/bookshelf/monograph-rl-foundations")
            assert single_ok.status_code == 200
            assert single_ok.json()["monograph"]["id"] == "monograph-rl-foundations"

            single_404 = await client.get("/api/v1/collections/bookshelf/nonexistent-book")
            assert single_404.status_code == 404

            # ETag 304 与热缓存性能 (<25ms)
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/collections/bookshelf", headers={"If-None-Match": etag})
            elapsed_304_ms = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert elapsed_304_ms < 25.0

            t1 = time.perf_counter()
            resp_hot = await client.get("/api/v1/collections/bookshelf")
            elapsed_hot_ms = (time.perf_counter() - t1) * 1000.0
            assert resp_hot.status_code == 200
            assert elapsed_hot_ms < 25.0

    asyncio.run(_run())


def test_bookshelf_graceful_empty_database_fallback(tmp_path: Path):
    """空数据库下应优雅返回 9 部常驻主书架（4 原创 + 一期 5 专栏）+ 15 部二~四期筹备预告（共 20 条专栏 / 236 讲规划）。"""

    async def _run():
        async with isolated_collections_app(tmp_path, seed_data=False) as env:
            client: AsyncClient = env["client"]
            resp = await client.get("/api/v1/collections/bookshelf")
            assert resp.status_code == 200, resp.text
            data = resp.json()
            assert data["summary"]["total_monographs"] == 9
            assert data["summary"]["total_chapters"] == 0
            assert data["summary"]["curriculum_planned_count"] == 236
            assert data["summary"]["total_curriculum_tracks"] == 20
            assert data["summary"]["total_planned_lessons"] == 236
            assert data["summary"]["upcoming_count"] == 15
            assert len(data["monographs"]) == 9
            assert len(data["upcoming_monographs"]) == 15

    asyncio.run(_run())


def test_bookshelf_phase2_to_4_auto_shelving_when_published(tmp_path: Path):
    """二~四期专栏一旦有已发布讲次，自动晋升主书架（VOL. 10+）并从 upcoming_monographs 移出。"""

    async def _run():
        db_file = tmp_path / "wave8_collections_dynamic_phase2.db"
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
        try:
            now = datetime.now(timezone.utc)
            async with session_maker() as session:
                session.add(
                    HotTopic(
                        topic_date=now.date(),
                        title="GPU Warp 执行模型与 Triton 融合算子手算",
                        slug="p2-triton-01",
                        summary="从 SIMT Warp 调度到共享内存 Bank Conflict 消除。",
                        analysis_md="算" * 5200,
                        heat_score=93.0,
                        status="published",
                        primary_category="AI基础设施",
                        topic_tag="推理与部署",
                        series_key="gpu-kernel-triton",
                        series_title="GPU 体系结构与 Triton/CUDA 内核实战",
                        lesson_order=1,
                        difficulty_level="intermediate",
                        review_score=94,
                        published_at=now,
                    )
                )
                await session.commit()

            transport = ASGITransport(app=test_app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                resp = await client.get("/api/v1/collections/bookshelf")
                assert resp.status_code == 200, resp.text
                data = resp.json()
                summary = data["summary"]
                monographs = data["monographs"]
                upcoming = data["upcoming_monographs"]

                assert summary["total_monographs"] == 10
                assert summary["curriculum_monographs"] == 6
                assert summary["total_curriculum_tracks"] == 20
                assert summary["total_planned_lessons"] == 236
                assert summary["upcoming_count"] == 14
                assert len(monographs) == 10
                assert len(upcoming) == 14
                assert [m["volume_number"] for m in monographs] == list(range(1, 11))

                promoted = monographs[-1]
                assert promoted["id"] == "curriculum-gpu-kernel-triton"
                assert promoted["volume_code"] == "VOL. 10"
                assert promoted["phase"] == "phase2"
                assert promoted["phase_label"] == "二期"
                assert promoted["chapter_count"] == 1
                assert all(u["id"] != "curriculum-gpu-kernel-triton" for u in upcoming)

                # 单本详情与大纲接口同时支持已上架与筹备中专栏
                single_promoted = await client.get("/api/v1/collections/bookshelf/curriculum-gpu-kernel-triton")
                assert single_promoted.status_code == 200
                single_upcoming = await client.get("/api/v1/collections/bookshelf/curriculum-ai-safety-alignment")
                assert single_upcoming.status_code == 200
                assert single_upcoming.json()["monograph"]["phase_label"] == "三期"
        finally:
            local_cache.clear()
            test_app.dependency_overrides.clear()
            await engine.dispose()

    asyncio.run(_run())
