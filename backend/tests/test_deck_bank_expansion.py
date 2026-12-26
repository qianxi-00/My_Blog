"""Deck Flashcard & Quiz Bank Expansion Unit Tests.

Verifies:
1. FOUNDATION_CARDS expanded cleanly from 16 -> 60 in `deck_foundations.py` and re-exported in `deck.py`,
   with all 16 legacy `foundation:*` IDs preserved verbatim at the front and zero duplicates.
2. Strict KaTeX hygiene across all 60 foundation cards (balanced `$$` / `$`, balanced braces,
   no unsupported LaTeX macros, zero `/#/` hash URLs).
3. All 15 Phase 2–4 curriculum tracks (plus Phase 1 + foundations + originals) carry crisp Chinese
   `_TRACK_SHORT_LABELS` so ZERO raw English slug labels leak in `/api/v1/deck/cards`.
4. High-scoring (`review_score >= 90`) published non-series `HotTopic` distillation maps cleanly into
   the 5 core tracks with per-track cap (35) so every core track reaches 45+ SM-2 flashcards while
   filtering out drafts, low-score (<90), and empty-content hotspots.
5. `limit` query param cap raised to `le=800`, strict pure read-only scalar SQL (`<= 4` SELECTs,
   zero N+1), strict `ai_intro_adopted == True` red line, and Weak ETag / `304 Not Modified` caching.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import date, datetime
import json
from pathlib import Path
import re
import sys

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.main  # noqa: E402,F401
from app.api.v1 import deck as deck_module  # noqa: E402
from app.api.v1.deck import FOUNDATION_CARDS, _TRACK_SHORT_LABELS, router as deck_router  # noqa: E402
from app.api.v1.deck_foundations import FOUNDATION_CARDS as RAW_FOUNDATION_CARDS  # noqa: E402
from app.core.cache import local_cache  # noqa: E402
from app.core.database import Base, get_db  # noqa: E402
from app.core.security import get_password_hash  # noqa: E402
from app.models.article import Article, ArticleTag, Tag  # noqa: E402
from app.models.hot_topic import HotTopic  # noqa: E402
from app.models.user import User  # noqa: E402
from app.services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS  # noqa: E402

LEGACY_16_FOUNDATION_IDS = [
    "foundation:bellman-optimality",
    "foundation:policy-gradient",
    "foundation:ppo-clip",
    "foundation:grpo-group-norm",
    "foundation:dpo-objective",
    "foundation:muon-newton-schulz",
    "foundation:flashattention-online-softmax",
    "foundation:deepseek-mla-absorption",
    "foundation:bm25-saturation",
    "foundation:roofline-prefill-decode",
    "foundation:rope-yarn",
    "foundation:paged-attention",
    "foundation:speculative-decoding",
    "foundation:moe-aux-loss-free",
    "foundation:diffusion-policy-multimodal",
    "foundation:sag2-multihop",
]

PHASE_2_TO_4_TRACK_KEYS = [
    "gpu-kernel-triton",
    "pretrain-data-scaling",
    "rag-retrieval-systems",
    "coding-agent-systems",
    "ml-eval-benchmarks",
    "ai-safety-alignment",
    "mech-interpretability",
    "ai-for-science-math",
    "distributed-train-infra",
    "multi-agent-simulation",
    "edge-ondevice-ai",
    "multimodal-app-engineering",
    "autonomous-swe-devops",
    "synthetic-env-rl-gym",
    "ai-product-architecture",
]

CORE_5_TRACKS = (
    "embodied-zero-to-vla",
    "agent-engineering",
    "llm-arch-inference",
    "rl-post-training",
    "multimodal-world-models",
)


def _check_katex_hygiene(text: str, card_id: str) -> None:
    """Validate balanced block/inline math delimiters and balanced braces inside math spans."""
    # Disallow unsupported LaTeX commands in KaTeX
    for forbidden in ("\\eqref", "\\label{", "\\ref{", "\\cite{"):
        assert forbidden not in text, f"{card_id} contains KaTeX-unsafe macro {forbidden}"

    # Check block math $$...$$ balance
    block_count = text.count("$$")
    assert block_count % 2 == 0, f"{card_id} has unbalanced $$ delimiters ({block_count})"

    block_spans = re.findall(r"\$\$(.*?)\$\$", text, flags=re.S)
    stripped = re.sub(r"\$\$.*?\$\$", "", text, flags=re.S)

    # Check inline math $...$ balance (ignoring escaped \$)
    unescaped_dollars = re.findall(r"(?<!\\)\$", stripped)
    assert len(unescaped_dollars) % 2 == 0, (
        f"{card_id} has unbalanced inline $ delimiters ({len(unescaped_dollars)})"
    )
    inline_spans = re.findall(r"(?<!\\)\$(.+?)(?<!\\)\$", stripped, flags=re.S)

    for span in block_spans + inline_spans:
        # Ignore escaped \{ and \}
        cleaned = span.replace("\\{", "").replace("\\}", "")
        depth = 0
        for ch in cleaned:
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                assert depth >= 0, f"{card_id} has unmatched '}}' in math: {span[:80]}"
        assert depth == 0, f"{card_id} has unclosed '{{' in math: {span[:80]}"


def test_foundation_cards_expanded_to_60_and_reexported():
    assert FOUNDATION_CARDS is RAW_FOUNDATION_CARDS
    assert len(FOUNDATION_CARDS) == 60

    ids = [c["id"] for c in FOUNDATION_CARDS]
    assert len(ids) == len(set(ids)), "Duplicate foundation card IDs detected"
    assert ids[:16] == LEGACY_16_FOUNDATION_IDS, "Legacy 16 foundation IDs must remain verbatim at the front"

    required_keys = {
        "id",
        "deck_track",
        "deck_track_label",
        "question",
        "answer",
        "key_insight",
        "source_type",
        "source_id",
        "source_title",
        "source_url",
        "tags",
        "difficulty",
    }
    valid_difficulties = {"beginner", "intermediate", "advanced"}
    math_card_count = 0

    for card in FOUNDATION_CARDS:
        assert required_keys.issubset(card.keys()), f"{card['id']} missing keys"
        assert card["id"].startswith("foundation:")
        assert card["deck_track"] == "foundations"
        assert card["deck_track_label"] == "核心基石公式"
        assert card["source_type"] == "foundation"
        assert card["source_id"] is None
        assert card["difficulty"] in valid_difficulties
        assert isinstance(card["tags"], list) and len(card["tags"]) >= 2
        assert not str(card["source_url"]).startswith("/#/")
        assert len(card["question"]) >= 16
        assert len(card["answer"]) >= 60
        assert len(card["key_insight"]) >= 12

        _check_katex_hygiene(card["question"], card["id"])
        _check_katex_hygiene(card["answer"], card["id"])
        if "$" in card["answer"] or "$" in card["question"]:
            math_card_count += 1

    assert math_card_count >= 50, f"Expected KaTeX math in most foundation cards, got {math_card_count}"


def test_all_phase2_to_4_track_labels_are_chinese_and_complete():
    all_curriculum_keys = [str(t["series_key"]) for t in CURRICULUM_TRACKS]
    for key in PHASE_2_TO_4_TRACK_KEYS:
        assert key in all_curriculum_keys, f"Expected {key} in CURRICULUM_TRACKS"
        assert key in _TRACK_SHORT_LABELS, f"Missing Chinese short label for {key}"

    for key in all_curriculum_keys:
        assert key in _TRACK_SHORT_LABELS, f"Missing short label for curriculum track {key}"
        label = _TRACK_SHORT_LABELS[key]
        assert label != key, f"Track label for {key} leaked raw slug!"
        assert re.search(r"[\u4e00-\u9fff]", label), f"Track label for {key} must contain Chinese: {label}"


@asynccontextmanager
async def _isolated_expansion_env(tmp_path: Path):
    db_file = tmp_path / "deck_bank_expansion.db"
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
            username="deck_exp_tester",
            email="deck_exp@example.com",
            password_hash=await get_password_hash("DeckExpPass!2026"),
            display_name="QianXi",
        )
        db.add(author)
        await db.flush()

        tag_rl = Tag(name="强化学习", slug="exp-rl")
        db.add(tag_rl)
        await db.flush()

        art_adopted = Article(
            title="Dr.GRPO 与 DAPO 后训练去偏实战",
            slug="dr-grpo-dapo-exp",
            summary="原创摘要兜底",
            content_md="# Dr.GRPO",
            category="AI模型",
            author_id=author.id,
            status="published",
            is_pinned=True,
            like_count=50,
            ai_intro=json.dumps(
                {
                    "summary": "Dr.GRPO 去掉 std 除数并固定长度归一，消除错题变长偏置。",
                    "questions": ["Dr.GRPO 为何要移除组内标准差除数？"],
                },
                ensure_ascii=False,
            ),
            ai_intro_adopted=True,
            published_at=datetime(2026, 12, 20, 10, 0, 0),
        )
        art_unadopted = Article(
            title="Triton 算子融合实践",
            slug="triton-fusion-exp",
            summary="通过单核融合 RMSNorm 与 RoPE 降低 HBM 访存往返。",
            content_md="# Triton",
            category="AI基础设施",
            author_id=author.id,
            status="published",
            ai_intro=json.dumps(
                {
                    "summary": "TOP_SECRET_UNADOPTED_AI_INTRO_NEVER_LEAK",
                    "questions": ["TOP_SECRET_UNADOPTED_Q_NEVER_LEAK?"],
                },
                ensure_ascii=False,
            ),
            ai_intro_adopted=False,
            published_at=datetime(2026, 12, 19, 10, 0, 0),
        )
        art_draft = Article(
            title="SECRET_DRAFT_ARTICLE_NEVER_LEAK",
            slug="secret-draft-exp",
            summary="draft summary",
            content_md="# draft",
            category="AI模型",
            author_id=author.id,
            status="draft",
            ai_intro_adopted=True,
        )
        db.add_all([art_adopted, art_unadopted, art_draft])
        await db.flush()
        db.add(ArticleTag(article_id=art_adopted.id, tag_id=tag_rl.id))

        # Seed 40 high-scoring (review_score >= 90) published non-series HotTopics per core track
        # to verify balanced classification and the per-track cap of 35.
        track_seed_specs = [
            ("embodied-zero-to-vla", "OpenVLA 机械臂 Sim2Real 具身操作策略", "具身智能", "AI模型"),
            ("agent-engineering", "MCP 工具编排与 Coding Agent 工作流沙盒", "Agent与工具", "AI应用"),
            ("llm-arch-inference", "FlashMLA FP8 量化与 vLLM PD分离推理加速", "推理与部署", "AI基础设施"),
            ("rl-post-training", "RLVR GRPO 策略梯度与奖励模型后训练对齐", "强化学习", "AI模型"),
            ("multimodal-world-models", "V-JEPA 视频生成 Flow Matching 多模态世界模型", "多模态", "AI模型"),
        ]
        seeded_hotspots = []
        for t_idx, (track_key, base_title, t_tag, p_cat) in enumerate(track_seed_specs):
            for i in range(40):
                seeded_hotspots.append(
                    HotTopic(
                        topic_date=date(2026, 12, 20),
                        title=f"{base_title} #{i + 1}",
                        slug=f"exp-{track_key}-{i + 1}",
                        summary=f"{base_title} 第 {i + 1} 篇高分精读摘要，拆解核心工程权衡。",
                        status="published",
                        primary_category=p_cat,
                        topic_tag=t_tag,
                        difficulty_level="advanced" if i % 2 == 0 else "intermediate",
                        review_score=95 - (i % 6),  # 90..95
                        heat_score=90.0 + (i % 10),
                        key_points_json={
                            "points": [
                                f"{track_key} 核心结论 A-{i + 1}",
                                f"{track_key} 性能指标 B-{i + 1}",
                            ]
                        },
                        published_at=datetime(2026, 12, 20, 8, 0, 0),
                    )
                )

        # Negative cases that must NEVER be distilled:
        seeded_hotspots.extend(
            [
                HotTopic(
                    topic_date=date(2026, 12, 20),
                    title="LOW_SCORE_HOTSPOT_SHOULD_SKIP",
                    slug="exp-low-score",
                    summary="评分仅 85 分，不应入选高分精读闪卡。",
                    status="published",
                    primary_category="AI模型",
                    topic_tag="推理与部署",
                    review_score=85,
                    heat_score=99.0,
                    key_points_json={"points": ["不应出现"]},
                ),
                HotTopic(
                    topic_date=date(2026, 12, 20),
                    title="DRAFT_HOTSPOT_SHOULD_NEVER_LEAK",
                    slug="exp-draft-hotspot",
                    summary="草稿热点不应泄露",
                    status="draft",
                    primary_category="AI基础设施",
                    topic_tag="推理与部署",
                    review_score=99,
                    heat_score=99.0,
                    key_points_json={"points": ["草稿泄露红线"]},
                ),
                HotTopic(
                    topic_date=date(2026, 12, 20),
                    title="EMPTY_CONTENT_HOTSPOT_SHOULD_SKIP",
                    slug="exp-empty-hotspot",
                    summary="",
                    status="published",
                    primary_category="AI基础设施",
                    topic_tag="推理与部署",
                    review_score=98,
                    heat_score=98.0,
                    key_points_json=None,
                ),
            ]
        )
        db.add_all(seeded_hotspots)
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


def test_deck_expansion_distillation_labels_redlines_and_etag(tmp_path: Path):
    async def _run():
        async with _isolated_expansion_env(tmp_path) as (test_app, sql_statements):
            transport = ASGITransport(app=test_app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                resp = await client.get("/api/v1/deck/cards")
                assert resp.status_code == 200
                etag = resp.headers.get("etag", "")
                assert etag.startswith('W/"') and etag.endswith('"')
                assert "max-age=120" in resp.headers.get("cache-control", "")

                data = resp.json()
                cards = data["cards"]
                tracks = data["tracks"]
                stats = data["stats"]

                # Counts: 60 foundations + 2 article cards + 236 curriculum + 175 (5 * 35) hotspots = 473
                assert stats["foundations"] == 60
                assert stats["articles"] == 2
                assert stats["curriculum"] == 236
                assert stats["hotspots"] == 175
                assert stats["total"] == len(cards) == 60 + 2 + 236 + 175

                # Zero duplicate card IDs
                card_ids = [c["id"] for c in cards]
                assert len(card_ids) == len(set(card_ids)), "Duplicate card IDs across deck sources!"

                # Every core track now has 45+ rich flashcards (10-12 curriculum + 35 distilled hotspots)
                track_map = {t["key"]: t for t in tracks}
                for core_key in CORE_5_TRACKS:
                    assert core_key in track_map
                    assert track_map[core_key]["count"] >= 45, (
                        f"Core track {core_key} expected >= 45 cards, got {track_map[core_key]['count']}"
                    )

                # Zero raw English slug leaks across ALL tracks (including all 15 Phase 2-4 tracks)
                for key in PHASE_2_TO_4_TRACK_KEYS:
                    assert key in track_map, f"Missing track {key} in /api/v1/deck/cards tracks"
                    assert track_map[key]["label"] == _TRACK_SHORT_LABELS[key]
                    assert track_map[key]["label"] != key
                for card in cards:
                    assert card["deck_track_label"] != card["deck_track"], (
                        f"Card {card['id']} leaked raw track slug {card['deck_track']}"
                    )
                    assert card["source_type"] in ("foundation", "article", "curriculum")

                # Security red lines: zero unadopted ai_intro, zero drafts, zero low-score/empty hotspots
                serialized = json.dumps(data, ensure_ascii=False)
                assert "TOP_SECRET_UNADOPTED_AI_INTRO_NEVER_LEAK" not in serialized
                assert "TOP_SECRET_UNADOPTED_Q_NEVER_LEAK" not in serialized
                assert "SECRET_DRAFT_ARTICLE_NEVER_LEAK" not in serialized
                assert "LOW_SCORE_HOTSPOT_SHOULD_SKIP" not in serialized
                assert "DRAFT_HOTSPOT_SHOULD_NEVER_LEAK" not in serialized
                assert "EMPTY_CONTENT_HOTSPOT_SHOULD_SKIP" not in serialized
                assert "/#/" not in serialized

                # Pure read-only scalar SQL, zero N+1 (<= 4 SELECT statements)
                assert len(sql_statements) <= 4, f"Too many SQL queries ({len(sql_statements)}): {sql_statements}"
                for stmt in sql_statements:
                    assert stmt.upper().startswith("SELECT"), f"Non-readonly SQL detected: {stmt}"

                # Weak ETag 304 Not Modified -> 0 SQL
                sql_after_cold = len(sql_statements)
                resp_304 = await client.get("/api/v1/deck/cards", headers={"If-None-Match": etag})
                assert resp_304.status_code == 304
                assert resp_304.content == b""
                assert len(sql_statements) == sql_after_cold

                # limit cap raised to le=800
                resp_lim_600 = await client.get("/api/v1/deck/cards?limit=600")
                assert resp_lim_600.status_code == 200
                assert len(resp_lim_600.json()["cards"]) == len(cards)
                resp_lim_800 = await client.get("/api/v1/deck/cards?limit=800")
                assert resp_lim_800.status_code == 200
                resp_lim_801 = await client.get("/api/v1/deck/cards?limit=801")
                assert resp_lim_801.status_code == 422
                assert len(sql_statements) == sql_after_cold

                # Phase 2-4 track filter works cleanly with zero SQL on cached snapshot
                resp_triton = await client.get("/api/v1/deck/cards?track=gpu-kernel-triton")
                assert resp_triton.status_code == 200
                triton_cards = resp_triton.json()["cards"]
                assert len(triton_cards) == 12
                assert all(c["deck_track_label"] == "GPU 与 Triton 内核" for c in triton_cards)
                assert len(sql_statements) == sql_after_cold

    asyncio.run(_run())
