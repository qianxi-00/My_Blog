"""Wave 18 Backend Tests: 2026 AI-Native Open Knowledge Protocol (`/llms-full.txt` & `/api/v1/feeds/ai-manifest.json`).

Verifies:
1. `GET /llms-full.txt` and `GET /api/v1/feeds/llms-full.txt`:
   - `text/plain; charset=utf-8` + `Cache-Control: public, max-age=300, s-maxage=600, stale-while-revalidate=1800`
   - Complete structure: 16 Research OS interactive labs, open protocol directory, all published original articles,
     5 AI systems curriculum tracks (56 structured lectures), top scored AI paper deep dives (ordered by
     `review_score DESC, id DESC` with 30s `key_points_json.points[:3]` and sanitized HTTP source links),
     and top approved engineering prompt templates.
   - Pure scalar SQL projections only (never SELECTs `content_md`, `content_html`, `analysis_md`, `rendered_html`,
     `prompts.content`, or PII columns).
   - Zero draft/hidden/rejected/pending leakage, zero non-HTTP (`curriculum://`) source links, zero PII.
   - `/llms.txt` header discovery link references `/llms-full.txt` and `/api/v1/feeds/ai-manifest.json`.
2. `GET /api/v1/feeds/ai-manifest.json`:
   - Machine-readable `DevLog v6` capability manifest with real-time published corpus counts,
     16 Research OS labs, 5 curriculum tracks (56 planned lectures), public read-only endpoint schemas,
     and explicit zero-PII / read-only safety declaration.
3. `LocalVersionedBytesCache` + RFC 7232 Weak `ETag` `304 Not Modified`:
   - Warm hits and `If-None-Match` conditional requests return `304` with empty body and strictly `0 SQL`.
   - `/llms-full.txt` and `/api/v1/feeds/llms-full.txt` share the same versioned bytes cache bucket.
   - External SQLite writes trigger `PRAGMA data_version` auto-invalidation and rotate Weak `ETag` cleanly.
4. `ops/nginx/blog.conf` routing & security header check:
   - Open Feeds regex location matches `/llms-full.txt` alongside `/llms.txt`, `/rss.xml`, `/sitemap.xml`, etc.,
     while preserving all 6 required security headers.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import sqlite3
import sys
from typing import List
from unittest.mock import patch

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401 - register ORM metadata
from app.api.v1 import feeds as feeds_module
from app.core import cache as cache_mod
from app.core import redis as redis_mod
from app.core.cache import local_cache
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.admin import Admin  # noqa: F401
from app.models.article import Article
from app.models.comment import Comment  # noqa: F401
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic, HotTopicSource
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt
from app.models.user import User

EXPECTED_LLMS_FULL_CC = "public, max-age=300, s-maxage=600, stale-while-revalidate=1800"

SECRET_BODY_SENTINELS = (
    "PRIVATE_ARTICLE_BODY_SENTINEL_DO_NOT_SELECT",
    "PRIVATE_HOTSPOT_ANALYSIS_SENTINEL_DO_NOT_SELECT",
    "PRIVATE_PROMPT_CONTENT_SENTINEL_DO_NOT_SELECT",
)

PII_SENTINELS = (
    "w18-author-secret@example.com",
    "w18-forum-secret@example.com",
    "198.51.100.88",
    "w18_secret_submitter_pii",
)

UNPUBLISHED_SENTINELS = (
    "W18_DRAFT_ARTICLE_HIDDEN",
    "W18_REJECTED_ARTICLE_HIDDEN",
    "W18_DRAFT_HOTSPOT_HIDDEN",
    "W18_HIDDEN_HOTSPOT_SECRET",
    "W18_PENDING_PROMPT_HIDDEN",
    "W18_HIDDEN_FORUM_THREAD",
)


@contextmanager
def count_sql_statements(engine):
    statements: List[str] = []

    def _listener(_conn, _cursor, statement, _parameters, _context, _executemany):
        stmt = (statement or "").strip()
        if stmt:
            statements.append(stmt)

    event.listen(engine.sync_engine, "before_cursor_execute", _listener)
    try:
        yield statements
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", _listener)


@asynccontextmanager
async def _isolated_wave18_env(tmp_path: Path):
    db_file = tmp_path / "wave18_llms_full_protocol.db"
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
    test_app.include_router(feeds_module.router)

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.close()

    ids_map = {}
    try:
        pw_hash = await get_password_hash("Wave18LlmsPass!2026")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            author = User(
                username="w18_author",
                email="w18-author-secret@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            # Published original articles
            art_1 = Article(
                title="Agentic-SAG2 零向量超图检索架构全解",
                slug="w18-sag2-arch",
                summary="基于 FTS5 BM25 与只读沙箱实现零向量多跳检索。",
                content_md="# Body\nPRIVATE_ARTICLE_BODY_SENTINEL_DO_NOT_SELECT",
                content_html="<p>PRIVATE_ARTICLE_BODY_SENTINEL_DO_NOT_SELECT</p>",
                category="AI基础设施",
                author_id=author.id,
                status="published",
                is_pinned=True,
                read_time_minutes=14,
                published_at=now - timedelta(hours=2),
                created_at=now - timedelta(hours=2),
            )
            art_2 = Article(
                title="Muon 优化器与二阶正交化更新推导",
                slug="w18-muon-opt",
                summary="手推 Newton-Schulz 迭代与大模型隐层矩阵更新稳定性。",
                content_md="# Muon\nPRIVATE_ARTICLE_BODY_SENTINEL_DO_NOT_SELECT",
                category="AI模型",
                author_id=author.id,
                status="published",
                is_pinned=False,
                read_time_minutes=12,
                published_at=now - timedelta(hours=6),
                created_at=now - timedelta(hours=6),
            )
            # Unpublished / rejected articles (must never leak)
            art_draft = Article(
                title="W18_DRAFT_ARTICLE_HIDDEN",
                slug="w18-draft-art",
                summary="不应出现的草稿文章摘要",
                content_md="# draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
            )
            art_rejected = Article(
                title="W18_REJECTED_ARTICLE_HIDDEN",
                slug="w18-rejected-art",
                summary="不应出现的驳回文章摘要",
                content_md="# rejected",
                category="AI模型",
                author_id=author.id,
                status="rejected",
            )

            # High-score paper deep dive #1 (score 97, curriculum + top scored)
            ht_top1 = HotTopic(
                topic_date=today,
                title="DeepSeek-V4.1 FlashMLA 与稀疏注意力协同解码",
                slug="w18-ht-flashmla-97",
                summary="拆解 MLA 低秩投影与变长解码内核带宽瓶颈。",
                analysis_md="# FlashMLA\nPRIVATE_HOTSPOT_ANALYSIS_SENTINEL_DO_NOT_SELECT",
                key_points_json={
                    "points": [
                        "MLA 将 KV Cache 压缩超过 14 倍且推理期支持权重吸收",
                        "Hopper Tensor Core 分块调度把 Decode 带宽利用率拉升至 86%",
                        "与原生稀疏注意力协同可在 128K 上下文保持线性延迟增长",
                        "第四条要点应被前 3 条截断策略省略",
                    ]
                },
                heat_score=98.0,
                status="published",
                primary_category="AI基础设施",
                topic_tag="推理优化",
                series_key="llm-arch-inference",
                series_title="现代大模型架构与高效推理系统",
                lesson_order=3,
                difficulty_level="intermediate",
                review_score=97,
                published_at=now - timedelta(hours=1),
                created_at=now - timedelta(hours=1),
            )

            # High-score paper deep dive #2 (score 93)
            ht_top2 = HotTopic(
                topic_date=today,
                title="π0.5 通用 VLA 策略与跨场景泛化边界",
                slug="w18-ht-pi05-93",
                summary="剖析 Flow Matching 动作专家与高层 VLM 协同微调范式。",
                analysis_md="# Pi0.5\nPRIVATE_HOTSPOT_ANALYSIS_SENTINEL_DO_NOT_SELECT",
                key_points_json={
                    "points": [
                        "异构任务联合训练显著提升陌生家庭场景零样本操作成功率",
                        "System 2 语义子目标规划与 50Hz System 1 动作块解耦",
                    ]
                },
                heat_score=94.0,
                status="published",
                primary_category="AI模型",
                topic_tag="具身智能",
                series_key="embodied-zero-to-vla",
                series_title="具身智能与机器人从零入门",
                lesson_order=10,
                difficulty_level="intermediate",
                review_score=93,
                published_at=now - timedelta(hours=3),
                created_at=now - timedelta(hours=3),
            )

            # Lower-score published hotspot (score 82, should rank below 97 and 93)
            ht_mid = HotTopic(
                topic_date=today,
                title="MCP Streamable HTTP 网关工程落地实践",
                slug="w18-ht-mcp-82",
                summary="对比 stdio 与 Streamable HTTP 在多租户工具发现中的延迟。",
                analysis_md="# MCP\nPRIVATE_HOTSPOT_ANALYSIS_SENTINEL_DO_NOT_SELECT",
                key_points_json={"points": ["工具懒加载可削减 70% Prompt Token 税"]},
                heat_score=85.0,
                status="published",
                primary_category="AI应用",
                topic_tag="Agent与工具",
                review_score=82,
                published_at=now - timedelta(hours=4),
                created_at=now - timedelta(hours=4),
            )

            # Draft & hidden hotspots (must never leak)
            ht_draft = HotTopic(
                topic_date=today,
                title="W18_DRAFT_HOTSPOT_HIDDEN",
                slug="w18-ht-draft",
                summary="草稿热点摘要",
                analysis_md="# draft",
                heat_score=99.0,
                status="draft",
                primary_category="AI模型",
                review_score=99,
            )
            ht_hidden = HotTopic(
                topic_date=today,
                title="W18_HIDDEN_HOTSPOT_SECRET",
                slug="w18-ht-hidden",
                summary="隐藏热点摘要",
                analysis_md="# hidden",
                heat_score=99.0,
                status="hidden",
                primary_category="AI模型",
                review_score=99,
            )

            # Prompts: approved vs pending
            prompt_ok = Prompt(
                title="AI 论文数学公式与消融实验审计器",
                description="自动核查论文公式符号一致性与实验对比缺口。",
                content="PRIVATE_PROMPT_CONTENT_SENTINEL_DO_NOT_SELECT",
                category="Academic",
                submitted_by="w18_secret_submitter_pii",
                status="approved",
                use_count=128,
                like_count=46,
            )
            prompt_pending = Prompt(
                title="W18_PENDING_PROMPT_HIDDEN",
                description="待审提示词不应暴露",
                content="PRIVATE_PROMPT_CONTENT_SENTINEL_DO_NOT_SELECT",
                category="Dev",
                status="pending",
                use_count=999,
                like_count=999,
            )

            # Forum threads: public vs hidden
            f_cat = ForumCategory(name="工程架构", slug="w18-eng", is_default=True, is_active=True)
            session.add(f_cat)
            await session.flush()

            thread_pub = ForumThread(
                category_id=f_cat.id,
                title="llms-full.txt 与 MCP 清单最佳实践讨论",
                status="approved",
                is_hidden=False,
                reply_count=4,
                view_count=90,
                like_count=8,
                author_nickname="研究者A",
                author_email="w18-forum-secret@example.com",
                ip_address="198.51.100.88",
                last_post_at=now - timedelta(minutes=20),
            )
            thread_hidden = ForumThread(
                category_id=f_cat.id,
                title="W18_HIDDEN_FORUM_THREAD",
                status="approved",
                is_hidden=True,
                reply_count=0,
                view_count=1,
                like_count=0,
                author_nickname="隐身用户",
                author_email="w18-forum-secret@example.com",
                ip_address="198.51.100.88",
            )

            session.add_all(
                [
                    art_1,
                    art_2,
                    art_draft,
                    art_rejected,
                    ht_top1,
                    ht_top2,
                    ht_mid,
                    ht_draft,
                    ht_hidden,
                    prompt_ok,
                    prompt_pending,
                    thread_pub,
                    thread_hidden,
                ]
            )
            await session.flush()

            # Sources: mix valid arXiv/GitHub links and synthetic curriculum:// link (which must be filtered out)
            session.add_all(
                [
                    HotTopicSource(
                        topic_id=ht_top1.id,
                        source_type="manual",
                        source_name="Internal Curriculum",
                        source_url="curriculum://llm-arch-inference/03",
                        quality_score=99.0,
                    ),
                    HotTopicSource(
                        topic_id=ht_top1.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2610.22588",
                        quality_score=95.0,
                    ),
                    HotTopicSource(
                        topic_id=ht_top2.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/physical-intelligence/openpi",
                        quality_score=92.0,
                    ),
                    HotTopicSource(
                        topic_id=ht_mid.id,
                        source_type="manual",
                        source_name="Synthetic",
                        source_url="curriculum://agent-engineering/03",
                        quality_score=90.0,
                    ),
                ]
            )
            await session.commit()

            ids_map = {
                "author_id": author.id,
                "art_1": art_1.id,
                "art_2": art_2.id,
                "ht_top1": ht_top1.id,
                "ht_top2": ht_top2.id,
                "ht_mid": ht_mid.id,
                "prompt_ok": prompt_ok.id,
            }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client, engine, db_file, ids_map
    finally:
        local_cache.close()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_wave18_llms_full_txt_structure_scalar_sql_and_zero_leakage(tmp_path: Path):
    """/llms-full.txt & alias render complete AI-native corpus with scalar-only SQL and zero draft/PII leaks."""

    async def _run():
        async with _isolated_wave18_env(tmp_path) as (client, engine, db_file, ids):
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                # 1. Cold fetch /llms-full.txt and inspect executed SQL for strict scalar projection
                with count_sql_statements(engine) as cold_sqls:
                    r_full = await client.get("/llms-full.txt")

                assert r_full.status_code == 200, r_full.text
                assert "text/plain" in r_full.headers.get("content-type", "")
                assert "charset=utf-8" in r_full.headers.get("content-type", "").lower()
                assert r_full.headers.get("cache-control") == EXPECTED_LLMS_FULL_CC
                assert r_full.headers.get("vary") == "Accept-Encoding"
                etag_full = r_full.headers.get("etag", "")
                assert etag_full.startswith('W/"') and etag_full.endswith('"')

                # Ensure heavy body columns and PII columns are NEVER selected
                joined_sql = "\n".join(cold_sqls).lower()
                for forbidden_col in (
                    "content_md",
                    "content_html",
                    "analysis_md",
                    "rendered_html",
                    "prompts.content",
                    "password_hash",
                    "ip_address",
                    "author_email",
                ):
                    assert forbidden_col not in joined_sql, (
                        f"/llms-full.txt selected forbidden heavy/PII column `{forbidden_col}`: {cold_sqls}"
                    )

                body = r_full.text

                # 2. Structural sections & 16 Research OS interactive labs
                assert "## 1. Research OS Interactive Labs (16 Flagship Modules)" in body
                assert "## 2. Open Syndication & AI Discovery Protocols" in body
                assert "## 3. All Published Original Technical Articles (2)" in body
                assert "## 4. 20 AI Systems Curriculum Tracks (236 Structured Lectures)" in body
                assert "## 5. Hall of Fame: Top Scored AI Papers & Deep Dives (Top 3)" in body
                assert "## 6. Curated Engineering Prompt Templates Index (Top 1)" in body

                expected_16_labs = (
                    "/lab",
                    "/calculators",
                    "/inspector",
                    "/studio",
                    "/papers",
                    "/benchmarks",
                    "/compare",
                    "/deconstruct",
                    "/constellation",
                    "/radar",
                    "/roadmaps",
                    "/collections",
                    "/workspace",
                    "/prompts",
                    "/deck",
                    "/digest",
                )
                for lab_path in expected_16_labs:
                    assert f"https://blog.qianxi7988.me{lab_path}" in body, f"Missing lab {lab_path}"

                # 3. Published originals included
                assert f"/articles/{ids['art_1']}" in body
                assert "Agentic-SAG2 零向量超图检索架构全解" in body
                assert f"/articles/{ids['art_2']}" in body
                assert "Muon 优化器与二阶正交化更新推导" in body

                # 4. 5 curriculum tracks + published lectures linked
                for skey in (
                    "embodied-zero-to-vla",
                    "agent-engineering",
                    "llm-arch-inference",
                    "rl-post-training",
                    "multimodal-world-models",
                ):
                    assert skey in body
                assert f"Lesson 03: [DeepSeek-V4.1 FlashMLA 与稀疏注意力协同解码](https://blog.qianxi7988.me/hotspots/{ids['ht_top1']})" in body
                assert f"Lesson 10: [π0.5 通用 VLA 策略与跨场景泛化边界](https://blog.qianxi7988.me/hotspots/{ids['ht_top2']})" in body

                # 5. Hall of Fame ordering (score 97 -> 93 -> 82), top-3 key points, sanitized HTTP source URLs
                hof_section = body.split("## 5. Hall of Fame:", 1)[1].split("## 6. Curated", 1)[0]
                pos_97 = hof_section.find("DeepSeek-V4.1 FlashMLA")
                pos_93 = hof_section.find("π0.5 通用 VLA")
                pos_82 = hof_section.find("MCP Streamable HTTP")
                assert 0 <= pos_97 < pos_93 < pos_82, f"Hall of Fame not ordered by score DESC: {hof_section}"
                assert "Score 97/100" in hof_section
                assert "MLA 将 KV Cache 压缩超过 14 倍" in hof_section
                assert "第四条要点应被前 3 条截断策略省略" not in hof_section
                assert "https://arxiv.org/abs/2610.22588" in hof_section
                assert "https://github.com/physical-intelligence/openpi" in hof_section
                assert "curriculum://" not in body

                # 6. Approved prompt index
                assert f"/prompts/{ids['prompt_ok']}" in body
                assert "AI 论文数学公式与消融实验审计器" in body

                # 7. Zero leakage of drafts/hidden/rejected/heavy bodies/PII
                for secret in (*SECRET_BODY_SENTINELS, *PII_SENTINELS, *UNPUBLISHED_SENTINELS):
                    assert secret not in body, f"Leaked forbidden value `{secret}` in /llms-full.txt"

                # 8. API alias /api/v1/feeds/llms-full.txt shares cache bucket -> 0 SQL + identical bytes & ETag
                with count_sql_statements(engine) as alias_sqls:
                    r_alias = await client.get("/api/v1/feeds/llms-full.txt")
                assert r_alias.status_code == 200
                assert r_alias.content == r_full.content
                assert r_alias.headers.get("etag") == etag_full
                assert r_alias.headers.get("cache-control") == EXPECTED_LLMS_FULL_CC
                assert len(alias_sqls) == 0, f"Alias should hit shared cache with 0 SQL: {alias_sqls}"

                # 9. /llms.txt header discovery links & 20-track / 236-lesson dynamic copy
                r_llms = await client.get("/llms.txt")
                assert r_llms.status_code == 200
                header_lines = "\n".join(r_llms.text.splitlines()[:8])
                assert "https://blog.qianxi7988.me/llms-full.txt" in header_lines
                assert "https://blog.qianxi7988.me/api/v1/feeds/ai-manifest.json" in header_lines
                assert "## AI Learning Paths (20 Curriculum Tracks · 236 Planned Lectures)" in r_llms.text
                assert "20 条 AI 系统教学专栏" in r_llms.text
                assert "236 讲" in r_llms.text
                assert "5 条 AI 教学专栏" not in r_llms.text
                assert "56 讲" not in r_llms.text
                assert "AIHOT" in r_llms.text and "OpenRouter" in r_llms.text

    asyncio.run(_run())


def test_wave18_ai_manifest_json_schema_counts_and_zero_pii(tmp_path: Path):
    """/api/v1/feeds/ai-manifest.json exposes DevLog v6 machine manifest with live counts and zero PII."""

    async def _run():
        async with _isolated_wave18_env(tmp_path) as (client, engine, db_file, _ids):
            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()

                r = await client.get("/api/v1/feeds/ai-manifest.json")
                assert r.status_code == 200, r.text
                assert "application/json" in r.headers.get("content-type", "")
                assert r.headers.get("cache-control") == EXPECTED_LLMS_FULL_CC
                assert r.headers.get("vary") == "Accept-Encoding"
                etag = r.headers.get("etag", "")
                assert etag.startswith('W/"') and etag.endswith('"')

                raw_text = r.text
                for secret in (*SECRET_BODY_SENTINELS, *PII_SENTINELS, *UNPUBLISHED_SENTINELS):
                    assert secret not in raw_text

                data = r.json()
                assert data["schema_version"] == "2026-01"
                assert data["platform"]["version"] == "DevLog v6"
                assert data["platform"]["origin"] == "https://blog.qianxi7988.me"

                safety = data["privacy_and_safety"]
                assert safety["read_only"] is True
                assert safety["pii_free"] is True
                assert safety["auth_required"] is False
                assert safety["draft_or_hidden_excluded"] is True

                stats = data["corpus_stats"]
                assert stats["published_articles"] == 2
                assert stats["published_hotspots"] == 3
                assert stats["high_score_hotspots_85_plus"] == 2
                assert stats["curriculum_tracks"] == 20
                assert stats["curriculum_planned_lectures"] == 236
                assert stats["curriculum_published_lectures"] == 2
                assert stats["approved_prompts"] == 1
                assert stats["public_forum_threads"] == 1
                assert stats["research_os_labs"] == 16

                assert len(data["research_os_labs"]) == 16
                assert len(data["curriculum_tracks"]) == 20
                assert data["protocols"]["llms_full_txt"] == "https://blog.qianxi7988.me/llms-full.txt"
                assert (
                    data["protocols"]["ai_manifest"]
                    == "https://blog.qianxi7988.me/api/v1/feeds/ai-manifest.json"
                )

                endpoint_paths = {ep["path"] for ep in data["endpoints"]}
                for required_path in (
                    "/llms.txt",
                    "/llms-full.txt",
                    "/api/v1/feeds/ai-manifest.json",
                    "/api/v1/search",
                    "/feed.xml",
                    "/atom.xml",
                    "/feed.json",
                    "/api/v1/feeds/custom.json",
                    "/sitemap.xml",
                    "/api/v1/benchmarks/matrix",
                    "/api/v1/roadmaps/tracks",
                    "/api/v1/papers/explorer",
                    "/api/v1/stats/observatory",
                ):
                    assert required_path in endpoint_paths, f"Missing endpoint {required_path} in ai-manifest"
                for ep in data["endpoints"]:
                    assert ep["method"] == "GET", f"Non-GET endpoint in read-only manifest: {ep}"
                ep_by_id = {ep["id"]: ep for ep in data["endpoints"]}
                assert "20 curriculum tracks" in ep_by_id["llms_full_txt"]["description"]
                assert "236-lecture" in ep_by_id["llms_full_txt"]["description"]
                assert "20 structured AI systems curriculum tracks" in ep_by_id["hotspots_paths"]["description"]
                assert "236 planned lectures" in ep_by_id["hotspots_paths"]["description"]
                assert "AIHOT" in ep_by_id["benchmarks_matrix"]["description"]
                assert "OpenRouter" in ep_by_id["benchmarks_matrix"]["description"]

    asyncio.run(_run())


def test_wave18_weak_etag_304_zero_sql_and_data_version_invalidation(tmp_path: Path):
    """Weak ETag 304 executes 0 SQL; external SQLite write rotates ETag automatically via PRAGMA data_version."""

    async def _run():
        async with _isolated_wave18_env(tmp_path) as (client, engine, db_file, ids):
            endpoints = [
                ("/llms-full.txt", "text/plain"),
                ("/api/v1/feeds/llms-full.txt", "text/plain"),
                ("/api/v1/feeds/ai-manifest.json", "application/json"),
                ("/llms.txt", "text/markdown"),
            ]

            with patch.object(settings, "DB_TYPE", "sqlite"), patch.object(
                settings, "DB_PATH", str(db_file)
            ):
                local_cache.close()
                initial_etags = {}

                for path, expected_ct in endpoints:
                    r_cold = await client.get(path)
                    assert r_cold.status_code == 200
                    assert expected_ct in r_cold.headers.get("content-type", "")
                    etag = r_cold.headers.get("etag", "")
                    assert etag.startswith('W/"') and etag.endswith('"')
                    initial_etags[path] = etag

                    # Warm 200 & conditional 304 must run 0 SQL and 0 JSON serialization
                    orig_dumps = cache_mod.dumps_bytes
                    dumps_calls = 0

                    def _spy_dumps(val):
                        nonlocal dumps_calls
                        dumps_calls += 1
                        return orig_dumps(val)

                    with (
                        patch.object(cache_mod, "dumps_bytes", side_effect=_spy_dumps),
                        patch.object(redis_mod, "dumps_bytes", side_effect=_spy_dumps),
                        count_sql_statements(engine) as warm_sqls,
                    ):
                        r_warm = await client.get(path)
                        assert r_warm.status_code == 200
                        assert r_warm.content == r_cold.content
                        assert r_warm.headers.get("etag") == etag

                        r_304 = await client.get(path, headers={"If-None-Match": etag})
                        assert r_304.status_code == 304
                        assert r_304.content == b""
                        assert r_304.headers.get("etag") == etag

                        # RFC 7232 weak ETag bare-tag & comma-list matching
                        bare_tag = etag[2:]
                        r_304_list = await client.get(
                            path,
                            headers={"If-None-Match": f'W/"0000000000000000", {bare_tag}'},
                        )
                        assert r_304_list.status_code == 304
                        assert r_304_list.content == b""

                    assert len(warm_sqls) == 0, f"{path} ran SQL on warm/304: {warm_sqls}"
                    assert dumps_calls == 0, f"{path} re-serialized JSON on warm/304"

                # Simulate external writer publishing a new article & top-scored paper directly in SQLite
                now_str = (datetime.now(timezone.utc) + timedelta(minutes=2)).strftime("%Y-%m-%d %H:%M:%S")
                today_str = datetime.now(timezone.utc).date().isoformat()
                ext_conn = sqlite3.connect(str(db_file))
                try:
                    ext_conn.execute(
                        """
                        INSERT INTO articles (
                            title, slug, summary, content_md, category, author_id,
                            status, is_pinned, ai_intro_adopted, view_count, like_count, comment_count,
                            read_time_minutes, published_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'published', 0, 0, 10, 1, 0, 9, ?, ?, ?)
                        """,
                        (
                            "Wave18 跨进程写入自动失效实测文章",
                            "w18-external-write-art",
                            "验证 SQLite PRAGMA data_version 自动轮换 ETag。",
                            "# External",
                            "AI基础设施",
                            ids["author_id"],
                            now_str,
                            now_str,
                            now_str,
                        ),
                    )
                    ext_conn.execute(
                        """
                        INSERT INTO hot_topics (
                            topic_date, title, slug, summary, analysis_md,
                            heat_score, status, primary_category, topic_tag,
                            review_score, published_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, 99.0, 'published', 'AI模型', '架构创新', 99, ?, ?, ?)
                        """,
                        (
                            today_str,
                            "Wave18 99分殿堂级新增论文精读",
                            "w18-external-write-ht",
                            "新增最高分论文应立即排到 Hall of Fame 第一位。",
                            "# External HT",
                            now_str,
                            now_str,
                            now_str,
                        ),
                    )
                    ext_conn.commit()
                finally:
                    ext_conn.close()

                # Force immediate PRAGMA data_version poll on next request
                local_cache._last_version_check = 0.0

                for path, _expected_ct in endpoints:
                    old_etag = initial_etags[path]
                    r_after = await client.get(path, headers={"If-None-Match": old_etag})
                    assert r_after.status_code == 200, f"{path} returned stale 304 after DB update"
                    new_etag = r_after.headers.get("etag", "")
                    assert new_etag.startswith('W/"')
                    assert new_etag != old_etag, f"{path} failed to rotate ETag after DB update"

                    if path in ("/llms-full.txt", "/api/v1/feeds/llms-full.txt"):
                        assert "Wave18 跨进程写入自动失效实测文章" in r_after.text
                        assert "Wave18 99分殿堂级新增论文精读" in r_after.text
                        assert "## 3. All Published Original Technical Articles (3)" in r_after.text
                    elif path == "/api/v1/feeds/ai-manifest.json":
                        after_data = r_after.json()
                        assert after_data["corpus_stats"]["published_articles"] == 3
                        assert after_data["corpus_stats"]["published_hotspots"] == 4
                        assert after_data["corpus_stats"]["high_score_hotspots_85_plus"] == 3

                    # Re-validate with rotated ETag -> immediate 304 + 0 SQL
                    with count_sql_statements(engine) as reval_sqls:
                        r_reval = await client.get(path, headers={"If-None-Match": new_etag})
                    assert r_reval.status_code == 304
                    assert r_reval.content == b""
                    assert len(reval_sqls) == 0

    asyncio.run(_run())


def test_wave18_nginx_blog_conf_routes_llms_full_txt_with_six_security_headers():
    """ops/nginx/blog.conf must proxy /llms-full.txt to blog_backend and preserve all 6 security headers."""
    conf_path = REPO_ROOT / "ops" / "nginx" / "blog.conf"
    assert conf_path.exists(), f"Missing {conf_path}"
    conf_text = conf_path.read_text(encoding="utf-8")

    match = re.search(
        r"location\s+~\s+(\^/\([^)]+\)\$)\s*\{([^}]*)\}",
        conf_text,
        flags=re.MULTILINE | re.DOTALL,
    )
    assert match is not None, "Could not find Open Feeds regex location block in ops/nginx/blog.conf"
    pattern_str, block_body = match.group(1), match.group(2)

    # Check regex matches every required open discovery path (including /llms-full.txt)
    route_re = re.compile(pattern_str)
    for path in (
        "/feed.xml",
        "/rss.xml",
        "/atom.xml",
        "/feed.json",
        "/sitemap.xml",
        "/llms.txt",
        "/llms-full.txt",
    ):
        assert route_re.match(path), f"Nginx regex `{pattern_str}` fails to match `{path}`"

    # Non-matching paths must not be captured by the feed proxy block
    assert route_re.match("/llms-full.txt/evil") is None
    assert route_re.match("/index.html") is None

    # Proxy, microcache, and all 6 security headers remain intact
    assert "proxy_pass http://blog_backend;" in block_body
    assert "proxy_cache blog_api_cache;" in block_body
    for sec_header in (
        "Strict-Transport-Security",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Content-Security-Policy",
    ):
        assert f"add_header {sec_header} " in block_body, (
            f"Missing security header `{sec_header}` in Open Feeds Nginx location block"
        )
