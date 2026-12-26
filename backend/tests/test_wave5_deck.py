"""Wave 5 后端知识闪卡提炼接口单测（backend/app/api/v1/deck.py）。

验证项：
1. 内置 16 张核心公式/原理基石卡完整齐备（Bellman/策略梯度/PPO/GRPO/Muon/FlashAttention/MLA/BM25 等）；
2. 原创文章仅采纳 `ai_intro_adopted=True` 的 ai_intro（绝不泄出未采纳草稿与未发布草稿）；
3. 5 条教学专栏 56 讲完整提炼，已发布讲次融合 `key_points_json.points` 并指向 `/hotspots/{id}`；
4. 纯标量只读 SQL（零写库、SQL 计数 <= 4 杜绝 selectin N+1）、120s 缓存与 ETag 304、筛选参数与零 `/#/` 路径。
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import date, datetime
import json
from pathlib import Path
import sys
import time

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.main  # noqa: E402,F401  # 确保全部 ORM 模型表注册进 Base.metadata
from app.api.v1.deck import FOUNDATION_CARDS, router as deck_router  # noqa: E402
from app.core.cache import local_cache  # noqa: E402
from app.core.database import Base, get_db  # noqa: E402
from app.core.security import get_password_hash  # noqa: E402
from app.models.article import Article, ArticleTag, Tag  # noqa: E402
from app.models.hot_topic import HotTopic  # noqa: E402
from app.models.user import User  # noqa: E402


@asynccontextmanager
async def isolated_deck_env(tmp_path: Path):
    db_file = tmp_path / "wave5_deck_test.db"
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

    async with session_maker() as db:
        author = User(
            username="qianxi_deck_tester",
            email="deck_tester@example.com",
            password_hash=await get_password_hash("TestPass123!"),
            display_name="QianXi",
        )
        db.add(author)
        await db.flush()

        tag_rl = Tag(name="强化学习", slug="rl")
        tag_sys = Tag(name="大模型推理", slug="llm-inf")
        db.add_all([tag_rl, tag_sys])
        await db.flush()

        # 1) 已发布 + 已采纳 ai_intro 的原创文章
        art_adopted = Article(
            title="从零拆解 GRPO 与可验证奖励推理训练",
            slug="grpo-rlvr-deep-dive",
            summary="文章摘要兜底文本",
            content_md="# GRPO\n正文内容",
            category="AI模型",
            author_id=author.id,
            status="published",
            is_pinned=True,
            like_count=42,
            ai_intro=json.dumps(
                {
                    "summary": "GRPO 通过组内相对奖励标准化省去 Critic 价值网络，显存减半并激发长思维链。",
                    "questions": [
                        "为什么 GRPO 能在不训练 Critic 网络的情况下稳定估计优势函数？",
                        "当同一 Prompt 组内回答全对或全错时，GRPO 梯度会出现什么退化？",
                    ],
                },
                ensure_ascii=False,
            ),
            ai_intro_adopted=True,
            published_at=datetime(2026, 12, 18, 10, 0, 0),
        )

        # 2) 已发布 + 未采纳 ai_intro（安全红线：secret 草稿绝对不能出现在卡片中！）
        art_unadopted = Article(
            title="SQLite WAL 模式高并发读写调优实录",
            slug="sqlite-wal-tuning",
            summary="通过 busy_timeout、短事务与读写分离消除 SQLite 锁竞争。",
            content_md="# SQLite\n正文内容",
            category="后端工程",
            author_id=author.id,
            status="published",
            ai_intro=json.dumps(
                {
                    "summary": "SECRET_UNADOPTED_DRAFT_SHOULD_NEVER_LEAK",
                    "questions": ["SECRET_UNADOPTED_QUESTION_NEVER_LEAK?"],
                },
                ensure_ascii=False,
            ),
            ai_intro_adopted=False,
            published_at=datetime(2026, 12, 17, 10, 0, 0),
        )

        # 3) 草稿文章（不应出现）
        art_draft = Article(
            title="未公开草稿文章",
            slug="secret-draft",
            summary="不应出现在公开闪卡中的草稿摘要",
            content_md="草稿",
            category="草稿",
            author_id=author.id,
            status="draft",
            ai_intro_adopted=False,
        )

        db.add_all([art_adopted, art_unadopted, art_draft])
        await db.flush()
        db.add(ArticleTag(article_id=art_adopted.id, tag_id=tag_rl.id))
        db.add(ArticleTag(article_id=art_unadopted.id, tag_id=tag_sys.id))

        # 4) 已发布教学专栏讲次（带 key_points_json.points）
        curr_pub = HotTopic(
            topic_date=date(2026, 12, 18),
            title="具身智能到底在做什么：感知-规划-控制闭环与生活类比",
            slug="curr-embodied-01",
            summary="用端起桌面水杯的 10Hz 闭环建立具身智能核心直觉。",
            status="published",
            primary_category="AI模型",
            topic_tag="多模态",
            series_key="embodied-zero-to-vla",
            series_title="具身智能与机器人从零入门",
            lesson_order=1,
            difficulty_level="beginner",
            key_points_json={
                "points": [
                    "物理世界闭环要求 10Hz~50Hz 低延迟纠偏",
                    "本体感知与外部视觉融合构成机器人状态张量",
                    "单步错误在物理环境中不可撤销，需要安全护栏",
                ]
            },
            published_at=datetime(2026, 12, 18, 8, 0, 0),
        )
        db.add(curr_pub)
        await db.commit()

    test_app = FastAPI()
    test_app.include_router(deck_router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    sql_statements: list[str] = []

    def _on_before_cursor_execute(_conn, _cursor, statement, _parameters, _context, _executemany):
        sql_statements.append(statement.strip())

    event.listen(engine.sync_engine, "before_cursor_execute", _on_before_cursor_execute)

    try:
        yield test_app, sql_statements
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", _on_before_cursor_execute)
        local_cache.clear()
        await engine.dispose()


def test_foundation_cards_completeness_and_schema():
    assert len(FOUNDATION_CARDS) == 60
    ids = [c["id"] for c in FOUNDATION_CARDS]
    assert len(ids) == len(set(ids)), "基石闪卡 ID 不能重复"

    required_keywords = [
        "贝尔曼",
        "策略梯度",
        "PPO",
        "GRPO",
        "Muon",
        "FlashAttention",
        "MLA",
        "BM25",
    ]
    joined = "\n".join(f"{c['question']} {c['answer']}" for c in FOUNDATION_CARDS)
    for kw in required_keywords:
        assert kw in joined, f"基石卡库缺少核心主题: {kw}"

    required_keys = {
        "id",
        "deck_track",
        "question",
        "answer",
        "key_insight",
        "source_type",
        "source_id",
        "source_title",
        "tags",
    }
    for card in FOUNDATION_CARDS:
        assert required_keys.issubset(card.keys())
        assert card["source_type"] == "foundation"
        assert not str(card.get("source_url") or "").startswith("/#/")


def test_deck_cards_endpoint_extraction_security_and_cache(tmp_path: Path):
    async def _run():
        async with isolated_deck_env(tmp_path) as (test_app, sql_statements):
            transport = ASGITransport(app=test_app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                t0 = time.perf_counter()
                resp = await client.get("/api/v1/deck/cards")
                elapsed_ms = (time.perf_counter() - t0) * 1000
                assert resp.status_code == 200
                assert "ETag" in resp.headers
                assert "max-age=120" in resp.headers.get("Cache-Control", "")

                data = resp.json()
                cards = data["cards"]
                stats = data["stats"]

                # 60 基石 + 236 讲课程（一至四期）+ 原创卡（2 条 adopted questions + 1 条 unadopted summary = 3）
                assert stats["foundations"] == len(FOUNDATION_CARDS) == 60
                assert stats["curriculum"] == 236
                assert stats["articles"] == 3
                assert stats["total"] == len(cards) == len(FOUNDATION_CARDS) + 236 + 3

                # 严格验证未采纳 ai_intro 零泄露 & 草稿文章零泄露
                serialized = json.dumps(data, ensure_ascii=False)
                assert "SECRET_UNADOPTED_DRAFT_SHOULD_NEVER_LEAK" not in serialized
                assert "SECRET_UNADOPTED_QUESTION_NEVER_LEAK" not in serialized
                assert "未公开草稿文章" not in serialized
                assert "/#/" not in serialized

                # 验证已采纳 ai_intro 正确提炼出 2 张问题卡
                adopted_cards = [c for c in cards if c["id"].startswith("article:") and ":q" in c["id"]]
                assert len(adopted_cards) == 2
                assert any("Critic" in c["question"] for c in adopted_cards)
                assert all(c["source_url"] == "/articles/grpo-rlvr-deep-dive" for c in adopted_cards)

                # 验证未采纳文章退回公开摘要卡
                summary_cards = [c for c in cards if c["id"].endswith(":summary")]
                assert len(summary_cards) == 1
                assert "SQLite WAL" in summary_cards[0]["question"]
                assert "busy_timeout" in summary_cards[0]["answer"]

                # 验证已发布教学专栏融合 key_points_json.points 且链接到 /hotspots/{id}
                embodied_l1 = next(c for c in cards if c["id"] == "curriculum:embodied-zero-to-vla:l01")
                assert embodied_l1["source_id"] is not None
                assert embodied_l1["source_url"] == f"/hotspots/{embodied_l1['source_id']}"
                assert "10Hz~50Hz" in embodied_l1["answer"]
                assert "10Hz~50Hz" in embodied_l1["key_insight"]

                # 验证纯只读 + 常数级标量 SQL（articles + article_tags + hot_topics = 3 条 SELECT）
                assert len(sql_statements) <= 4, f"SQL 数量超标（疑似 N+1）: {len(sql_statements)}"
                for stmt in sql_statements:
                    upper = stmt.upper()
                    assert upper.startswith("SELECT"), f"检测到非只读 SQL: {stmt}"

                # 验证 120s 缓存命中（零新增 SQL + 极低耗时）
                sql_before_hit = len(sql_statements)
                t_hit0 = time.perf_counter()
                resp_cached = await client.get("/api/v1/deck/cards")
                hit_ms = (time.perf_counter() - t_hit0) * 1000
                assert resp_cached.status_code == 200
                assert len(sql_statements) == sql_before_hit
                assert hit_ms < 25.0, f"缓存命中响应过慢: {hit_ms:.2f}ms"
                assert elapsed_ms < 500.0

                # 验证 ETag 304 Not Modified
                etag = resp.headers["ETag"]
                resp_304 = await client.get("/api/v1/deck/cards", headers={"If-None-Match": etag})
                assert resp_304.status_code == 304

                # 验证按 track / source_type / limit 筛选（同样走缓存，零新增 SQL）
                resp_rl = await client.get("/api/v1/deck/cards", params={"track": "rl"})
                assert resp_rl.status_code == 200
                rl_cards = resp_rl.json()["cards"]
                assert len(rl_cards) >= 16  # 11 讲 RL 专栏 + RL 基石卡 + RL 原创卡
                assert all(
                    c["deck_track"] == "rl-post-training" or "强化学习" in c["tags"]
                    for c in rl_cards
                )

                resp_lim = await client.get(
                    "/api/v1/deck/cards",
                    params={"source_type": "foundation", "limit": 5},
                )
                assert resp_lim.status_code == 200
                assert len(resp_lim.json()["cards"]) == 5
                assert len(sql_statements) == sql_before_hit

    asyncio.run(_run())
