"""Wave 11 Unified Search Facets & Original Article Title Boost Test Suite.

Covers:
1. Title exact/phrase match boost + Original Deep Article (`article`) priority boost
   across key AI engineering terms (`Muon`, `ZeRO`, `Flash Attention`, `FlashAttention`,
   `GRPO`, `PPO`), plus word-boundary safety (`PPO` never false-boosts `support`).
2. Four-domain `facets` (`all`, `article`, `hotspot`, `prompt`, `forum`) distinct-doc
   counts (uncapped by `limit`) & `doc_type=all|article|hotspot|prompt|forum` filtering
   on both `sag2_fts5` and `db_fallback`, plus cache isolation across `doc_type`.
3. Cold-query latency `<40ms` on 5,000+ passage corpus and untouched `sag2_retriever.py`
   `search_passages_grouped_fast` signature.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
import inspect
import os
import sqlite3
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, List, Tuple
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import get_password_hash
from app.main import app
from app.models.article import Article
from app.models.forum import ForumCategory, ForumPost, ForumThread
from app.models.hot_topic import HotTopic
from app.models.prompt import Prompt
from app.models.user import User
from app.services.sag2 import sag2_indexer, sag2_retriever


@asynccontextmanager
async def _isolated_env(tmp_path: Path, sag2_dir: Path | None = None):
    db_file = tmp_path / "blog_w11_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def override_get_db():
        async with session_maker() as session:
            yield session

    RATELIMIT_BUCKETS.clear()
    local_cache.clear()
    app.dependency_overrides[get_db] = override_get_db

    env_patch: Dict[str, str] = {}
    if sag2_dir is not None:
        env_patch["SAG2_DATA_DIR"] = str(sag2_dir)

    try:
        with patch.dict(os.environ, env_patch, clear=False):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                yield client, session_maker, db_file
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        local_cache.clear()
        await engine.dispose()


async def _seed_rich_corpus(session_maker) -> None:
    now = datetime.utcnow()
    async with session_maker() as db:
        pw = await get_password_hash("StrongPass!2026")
        admin = User(
            username="w11_admin",
            email="w11_admin@example.com",
            password_hash=pw,
            display_name="站长",
            role="super_admin",
            status="active",
            email_verified=True,
        )
        db.add(admin)
        await db.flush()

        cat = ForumCategory(name="算法讨论", slug="algo", sort_order=1, is_active=True)
        db.add(cat)
        await db.flush()

        # Original deep articles with exact/phrase title matches for Muon / ZeRO / Flash Attention / GRPO / PPO
        articles = [
            Article(
                title="Muon 优化器原理与万亿参数训练实战",
                slug="muon-optimizer-guide",
                summary="深入剖析 Newton-Schulz 正交化与 Muon 优化器工程细节",
                content_md="本文从矩阵正交化视角拆解 Muon 优化器在分布式训练中的收敛性质。",
                category="大模型训练",
                author_id=admin.id,
                status="published",
                published_at=now - timedelta(days=30),
            ),
            Article(
                title="分布式训练显存综述与工程笔记",
                slug="dist-training-overview",
                summary="覆盖多种优化器与并行策略的工程对比",
                content_md="Muon " * 35 + "ZeRO " * 30 + "GRPO " * 25 + "PPO " * 25 + "Flash Attention 显存分析。",
                category="大模型训练",
                author_id=admin.id,
                status="published",
                published_at=now - timedelta(days=1),
            ),
            Article(
                title="ZeRO-3 显存切分与通信重叠架构详解",
                slug="zero-3-memory-sharding",
                summary="详解 ZeRO Stage 1/2/3 的梯度与优化器状态分片",
                content_md="系统分析 ZeRO 通信计算重叠的理论下界与 DeepSpeed 实现。",
                category="系统架构",
                author_id=admin.id,
                status="published",
                published_at=now - timedelta(days=25),
            ),
            Article(
                title="FlashAttention-3 算子融合与 SRAM 分块推导",
                slug="flashattention-3-sram",
                summary="从 HBM IO 瓶颈出发推导 Flash Attention 分块算法",
                content_md="深入拆解在线 Softmax 与异步 TMA 流水线实现。",
                category="算子优化",
                author_id=admin.id,
                status="published",
                published_at=now - timedelta(days=20),
            ),
            Article(
                title="GRPO 与 PPO 强化学习后训练对比实战",
                slug="grpo-vs-ppo-rl",
                summary="手推 GRPO 组相对优势估计与 PPO-Clip 差异",
                content_md="结合 DeepSeek-R1 实践对比 GRPO 与 PPO 在长推理链中的稳定性。",
                category="强化学习",
                author_id=admin.id,
                status="published",
                published_at=now - timedelta(days=15),
            ),
            Article(
                title="Multi-GPU Support Engineering Handbook",
                slug="multi-gpu-support-handbook",
                summary="Multi-GPU runtime support and cluster diagnostics",
                content_md="Covers distributed support matrix and also mentions PPO once in appendix.",
                category="工程实践",
                author_id=admin.id,
                status="published",
                published_at=now - timedelta(days=2),
            ),
        ]

        # Many hotspots: some with title hits, many with dense body mentions trying to drown out originals
        hotspots: List[HotTopic] = [
            HotTopic(
                topic_date=date.today(),
                title="Muon Optimizer 论文速览与基准对比",
                slug="hot-muon-title",
                summary="Muon 在语言模型预训练中展现高吞吐优势",
                analysis_md="Muon " * 20 + "对比 AdamW 的收敛曲线。",
                heat_score=98.0,
                status="published",
                primary_category="AI模型",
                topic_tag="优化器",
                published_at=now,
            ),
            HotTopic(
                topic_date=date.today(),
                title="Flash Attention 最新内核基准报告",
                slug="hot-flash-title",
                summary="评测 Flash Attention 在 Hopper GPU 上的带宽利用率",
                analysis_md="评测新内核的 TFLOPS 与显存吞吐。",
                heat_score=95.0,
                status="published",
                primary_category="AI基础设施",
                topic_tag="算子",
                published_at=now,
            ),
            HotTopic(
                topic_date=date.today(),
                title="GRPO 无 Critic 训练框架新进展",
                slug="hot-grpo-title",
                summary="GRPO 与 PPO 在数学推理任务上的评测",
                analysis_md="GRPO PPO 对比实验与超参建议。",
                heat_score=93.0,
                status="published",
                primary_category="AI模型",
                topic_tag="RL",
                published_at=now,
            ),
        ]
        # 12 body-only noisy hotspots that spam Muon / ZeRO / GRPO / PPO / Flash Attention in body
        for idx in range(1, 13):
            hotspots.append(
                HotTopic(
                    topic_date=date.today(),
                    title=f"2026 前沿论文速递第 {idx} 期：系统与训练观察",
                    slug=f"hot-noisy-{idx}",
                    summary=f"第 {idx} 期行业综述",
                    analysis_md=(
                        f"本期提及 Muon 优化器、ZeRO 显存切分、GRPO 强化学习、PPO 策略梯度与 Flash Attention。"
                        + (" Muon ZeRO GRPO PPO" * 8)
                    ),
                    heat_score=90.0 - idx * 0.5,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="综述",
                    published_at=now - timedelta(hours=idx),
                )
            )

        prompts = [
            Prompt(
                title="Muon 与优化器超参调优评审模板",
                description="检查 Muon / AdamW / ZeRO 训练脚本配置",
                content="请审查以下 Muon 与 ZeRO 分布式训练配置。",
                category="Dev",
                status="approved",
                use_count=80,
                like_count=15,
            ),
            Prompt(
                title="GRPO 奖励函数设计 Prompt",
                description="辅助设计 GRPO / PPO 强化学习奖励模型",
                content="请为推理任务设计可验证的 GRPO 与 PPO 奖励函数。",
                category="Academic",
                status="approved",
                use_count=45,
                like_count=10,
            ),
        ]

        threads = [
            ForumThread(
                category_id=cat.id,
                title="Muon 优化器在 8 卡 A100 上开启 ZeRO 的实测讨论",
                status="approved",
                is_hidden=False,
                reply_count=7,
                last_post_at=now,
                last_floor=1,
                user_id=admin.id,
                author_nickname="站长",
            ),
        ]

        db.add_all(articles + hotspots + prompts + threads)
        await db.flush()
        db.add(
            ForumPost(
                thread_id=threads[0].id,
                floor=1,
                user_id=admin.id,
                nickname="站长",
                content="实测 Muon 配合 ZeRO 显存节省显著，欢迎分享 GRPO 与 PPO 踩坑经验。",
                status="approved",
            )
        )
        await db.commit()


def test_title_and_original_article_boost_plus_facets_fts5_and_fallback(tmp_path: Path):
    sag2_dir = tmp_path / "sag2_w11"

    async def _run():
        async with _isolated_env(tmp_path, sag2_dir=sag2_dir) as (client, session_maker, db_file):
            await _seed_rich_corpus(session_maker)

            # ---- Phase A: db_fallback (before sag2_corpus.db exists) ----
            r_fb = await client.get("/api/v1/search?q=Muon&limit=3")
            assert r_fb.status_code == 200, r_fb.text
            fb = r_fb.json()
            assert fb["engine"] == "db_fallback"
            assert fb["doc_type"] == "all"
            assert fb["facets"]["article"] == 2
            assert fb["facets"]["hotspot"] == 13
            assert fb["facets"]["prompt"] == 1
            assert fb["facets"]["forum"] == 1
            assert fb["facets"]["all"] == 17
            # Title-matched original article beats body-only newer article
            assert fb["articles"][0]["slug"] == "muon-optimizer-guide"
            assert fb["articles"][0]["title_hit"] is True
            assert fb["articles"][0]["is_original"] is True
            # Title-matched hotspot beats body-only hotspots
            assert fb["hotspots"][0]["slug"] == "hot-muon-title"
            assert fb["hotspots"][0]["title_hit"] is True
            # Original article title-hit score strictly beats hotspot title-hit score
            assert fb["articles"][0]["score"] > fb["hotspots"][0]["score"]

            # db_fallback with doc_type=article filters buckets while preserving full 4-domain facets
            r_fb_art = await client.get("/api/v1/search?q=Muon&doc_type=article&limit=3")
            assert r_fb_art.status_code == 200
            fb_art = r_fb_art.json()
            assert fb_art["doc_type"] == "article"
            assert len(fb_art["articles"]) == 2
            assert fb_art["hotspots"] == []
            assert fb_art["prompts"] == []
            assert fb_art["threads"] == []
            assert fb_art["facets"] == fb["facets"]

            # ---- Phase B: Build real sag2_corpus.db -> sag2_fts5 ----
            sag2_indexer.rebuild_sag2_corpus(source_db_path=db_file, data_dir=sag2_dir)
            local_cache.clear()

            # 1) Muon: title-hit original article #1, full facets uncapped by limit=3
            r_muon = await client.get("/api/v1/search?q=Muon&limit=3")
            assert r_muon.status_code == 200, r_muon.text
            d_muon = r_muon.json()
            assert d_muon["engine"] == "sag2_fts5"
            assert d_muon["doc_type"] == "all"
            assert d_muon["facets"]["article"] == 2
            assert d_muon["facets"]["hotspot"] == 13
            assert d_muon["facets"]["prompt"] == 1
            assert d_muon["facets"]["forum"] == 1
            assert d_muon["facets"]["all"] == 17
            assert len(d_muon["hotspots"]) == 3  # capped by limit=3 while facets.hotspot == 13
            assert d_muon["articles"][0]["slug"] == "muon-optimizer-guide"
            assert d_muon["articles"][0]["title_hit"] is True
            assert d_muon["articles"][0]["is_original"] is True
            assert d_muon["hotspots"][0]["slug"] == "hot-muon-title"
            assert d_muon["hotspots"][0]["title_hit"] is True
            # Original deep article title match strictly dominates hotspot title match
            assert d_muon["articles"][0]["score"] > d_muon["hotspots"][0]["score"]
            # Title-hit hotspot strictly dominates body-only spam hotspots
            assert d_muon["hotspots"][0]["score"] > d_muon["hotspots"][1]["score"]

            # 2) ZeRO, GRPO, PPO: original deep articles with title hits rank #1
            for kw, expected_slug in (
                ("ZeRO", "zero-3-memory-sharding"),
                ("GRPO", "grpo-vs-ppo-rl"),
                ("PPO", "grpo-vs-ppo-rl"),
            ):
                r_kw = await client.get("/api/v1/search", params={"q": kw, "limit": 6})
                assert r_kw.status_code == 200, r_kw.text
                dk = r_kw.json()
                assert dk["engine"] == "sag2_fts5"
                assert dk["articles"][0]["slug"] == expected_slug, f"{kw}: got {dk['articles'][0]}"
                assert dk["articles"][0]["title_hit"] is True
                if dk["hotspots"]:
                    assert dk["articles"][0]["score"] > dk["hotspots"][0]["score"]

            # Word-boundary guard: "PPO" must NOT mark "Multi-GPU Support Engineering Handbook" as title_hit
            r_ppo = await client.get("/api/v1/search?q=PPO&limit=6")
            ppo_articles = {a["slug"]: a for a in r_ppo.json()["articles"]}
            assert "multi-gpu-support-handbook" in ppo_articles
            assert ppo_articles["multi-gpu-support-handbook"]["title_hit"] is False

            # 3) Flash Attention <-> FlashAttention cross-form title recall & boost
            r_fa_space = await client.get("/api/v1/search", params={"q": "Flash Attention", "limit": 6})
            assert r_fa_space.status_code == 200
            dfa = r_fa_space.json()
            assert dfa["engine"] == "sag2_fts5"
            assert dfa["articles"][0]["slug"] == "flashattention-3-sram"
            assert dfa["articles"][0]["title_hit"] is True
            assert dfa["hotspots"][0]["slug"] == "hot-flash-title"
            assert dfa["articles"][0]["score"] > dfa["hotspots"][0]["score"]

            r_fa_compact = await client.get("/api/v1/search", params={"q": "FlashAttention", "limit": 6})
            assert r_fa_compact.status_code == 200
            dfac = r_fa_compact.json()
            assert dfac["engine"] == "sag2_fts5"
            assert dfac["articles"][0]["slug"] == "flashattention-3-sram"
            assert dfac["articles"][0]["title_hit"] is True
            assert dfac["hotspots"][0]["slug"] == "hot-flash-title"
            assert dfac["hotspots"][0]["title_hit"] is True

            # 4) doc_type filtering & cache key separation
            for dt, expected_bucket in (
                ("article", "articles"),
                ("hotspot", "hotspots"),
                ("prompt", "prompts"),
                ("forum", "threads"),
            ):
                r_dt = await client.get("/api/v1/search", params={"q": "Muon", "doc_type": dt, "limit": 4})
                assert r_dt.status_code == 200
                dd = r_dt.json()
                assert dd["engine"] == "sag2_fts5"
                assert dd["doc_type"] == dt
                # Full 4-domain facets always preserved across tab switches
                assert dd["facets"] == d_muon["facets"]
                for b_name in ("articles", "hotspots", "prompts", "threads"):
                    if b_name == expected_bucket:
                        assert len(dd[b_name]) > 0
                    else:
                        assert dd[b_name] == []

            # 5) doc_type with 0 hits in that specific domain stays on sag2_fts5 with accurate facets
            r_zero_forum = await client.get("/api/v1/search", params={"q": "FlashAttention", "doc_type": "forum", "limit": 5})
            assert r_zero_forum.status_code == 200
            dzf = r_zero_forum.json()
            assert dzf["engine"] == "sag2_fts5"
            assert dzf["threads"] == []
            assert dzf["facets"]["forum"] == 0
            assert dzf["facets"]["article"] >= 1
            assert dzf["facets"]["all"] >= 2

            # 6) Empty query returns zeroed facets + doc_type
            r_empty = await client.get("/api/v1/search?q=")
            assert r_empty.status_code == 200
            de = r_empty.json()
            assert de["facets"] == {"all": 0, "article": 0, "hotspot": 0, "prompt": 0, "forum": 0}
            assert de["doc_type"] == "all"

    asyncio.run(_run())


def test_large_corpus_facets_latency_under_40ms_and_retriever_signature_unchanged(tmp_path: Path):
    # Guard: sag2_retriever.search_passages_grouped_fast signature stays completely untouched
    sig = inspect.signature(sag2_retriever.search_passages_grouped_fast)
    assert list(sig.parameters.keys()) == ["db_path", "fts_query", "requested_types", "limit"]

    # Build ~5,000+ passage sag2_corpus.db
    sag2_dir = tmp_path / "sag2_perf_w11"
    sag2_dir.mkdir(parents=True, exist_ok=True)
    dbp = sag2_dir / "sag2_corpus.db"
    conn = sqlite3.connect(str(dbp))
    conn.execute("PRAGMA journal_mode = DELETE")
    conn.executescript(
        """
        CREATE TABLE sag2_documents (
            doc_key TEXT PRIMARY KEY,
            doc_type TEXT NOT NULL,
            doc_id INTEGER NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            summary TEXT,
            category TEXT,
            topic_tag TEXT,
            heat_score REAL NOT NULL DEFAULT 0,
            comment_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE sag2_passages (
            rowid INTEGER PRIMARY KEY AUTOINCREMENT,
            passage_id TEXT UNIQUE NOT NULL,
            doc_key TEXT NOT NULL,
            doc_type TEXT NOT NULL,
            doc_id INTEGER NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            heading TEXT NOT NULL DEFAULT '',
            chunk_index INTEGER NOT NULL DEFAULT 0,
            category TEXT,
            topic_tag TEXT,
            published_at TEXT,
            body TEXT NOT NULL,
            is_comment INTEGER NOT NULL DEFAULT 0,
            body_tok TEXT NOT NULL
        );
        CREATE INDEX ix_sag2_passages_doc_key ON sag2_passages(doc_key);
        CREATE INDEX ix_sag2_passages_type_id ON sag2_passages(doc_type, doc_id);
        CREATE VIRTUAL TABLE sag2_passages_fts USING fts5(
            title_tok,
            heading_tok,
            body_tok,
            tokenize="unicode61 tokenchars '-_.+'"
        );
        """
    )

    muon_body = "Muon optimizer Newton-Schulz GRPO PPO Flash Attention KV-Cache " * 12
    other_body = "distributed storage engine consensus benchmark latency throughput " * 12
    docs: List[Tuple] = []
    passages: List[Tuple] = []
    fts_rows: List[Tuple] = []
    rid = 0

    for i in range(1, 501):
        dk = f"hotspot:{i}"
        title = f"Hotspot {i} Systems Digest"
        docs.append((dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Sum {i}", "AI模型", "优化", 90.0, 1))
        for c in range(10):
            rid += 1
            body = muon_body if i % 2 == 0 else other_body
            passages.append((f"{dk}:p{c}", dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Sec {c}", c, "AI模型", "优化", "2026-12-19", body, 0, body.lower()))
            fts_rows.append((rid, title.lower(), f"sec {c}", body.lower()))

    # 10 articles: #7 has exact title hit on Muon, others mention Muon only in body
    for i in range(1, 11):
        dk = f"article:{i}"
        title = "Muon 优化器深度解析" if i == 7 else f"Original Article {i} Training Notes"
        docs.append((dk, "article", i, f"art-{i}", f"/articles/art-{i}", title, f"Art {i}", "工程实践", "", 0.0, 2))
        for c in range(4):
            rid += 1
            body = muon_body
            passages.append((f"{dk}:p{c}", dk, "article", i, f"art-{i}", f"/articles/art-{i}", title, f"P{c}", c, "工程实践", "", "2026-12-19", body, 0, body.lower()))
            fts_rows.append((rid, title.lower(), f"p{c}", body.lower()))

    conn.executemany("INSERT INTO sag2_documents VALUES (?,?,?,?,?,?,?,?,?,?,?)", docs)
    conn.executemany(
        "INSERT INTO sag2_passages (passage_id,doc_key,doc_type,doc_id,slug,url,title,heading,chunk_index,category,topic_tag,published_at,body,is_comment,body_tok) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        passages,
    )
    conn.executemany("INSERT INTO sag2_passages_fts (rowid,title_tok,heading_tok,body_tok) VALUES (?,?,?,?)", fts_rows)
    conn.commit()
    conn.close()

    async def _run():
        async with _isolated_env(tmp_path, sag2_dir=sag2_dir) as (client, _sm, _db):
            # Warm stat caches once
            r_warm = await client.get("/api/v1/search?q=GRPO&limit=6")
            assert r_warm.status_code == 200

            # Cold uncached query on 5,040 passages must stay < 40ms
            local_cache.clear()
            r = await client.get("/api/v1/search?q=Muon&limit=6")
            assert r.status_code == 200
            data = r.json()
            assert data["engine"] == "sag2_fts5"
            assert data["took_ms"] < 40.0, f"Expected took_ms < 40ms, got {data['took_ms']}ms"
            assert data["facets"] == {
                "all": 260,
                "article": 10,
                "hotspot": 250,
                "prompt": 0,
                "forum": 0,
            }
            # Article #7 (title hit) must be #1 ahead of all 9 body-only articles and all 250 hotspots!
            assert data["articles"][0]["id"] == 7
            assert data["articles"][0]["title_hit"] is True
            assert data["articles"][0]["score"] > data["hotspots"][0]["score"]

    asyncio.run(_run())
