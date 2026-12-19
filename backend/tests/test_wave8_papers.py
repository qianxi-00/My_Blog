"""Wave 8 Backend Paper Explorer API tests:
1. Pure unit tests for ArXiv ID / GitHub repo / HuggingFace URL extraction & normalization
2. GET /api/v1/papers/explorer integration tests:
   - Pure scalar read-only SQL (zero analysis_md reads, strict published-only, zero PII)
   - Global stats snapshot (total_published, with_code_count, with_arxiv_count, hall_of_fame_count, 5 categories)
   - Filters: has_code, has_arxiv, has_hf, min_score (85/88/90), category, tag, q (ArXiv ID / GitHub repo / keyword)
   - Sorting: score / latest / heat + pagination (page / page_size)
   - 120s parameterized bytes cache + weak ETag / 304 Not Modified + < 25ms hot response
   - Validation errors (422) for invalid sort / page / min_score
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

import app.models  # noqa: F401 - register ORM metadata
from app.models.admin import Admin  # noqa: F401
from app.models.comment import Comment  # noqa: F401
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.api.v1 import papers as papers_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Tag
from app.models.hot_topic import HotTopic, HotTopicSource, HotTopicTag
from app.models.user import User


def test_extractors_arxiv_github_and_hf_normalization():
    # ArXiv URL variants & version stripping
    assert papers_module.extract_arxiv_id(["https://arxiv.org/abs/2502.12345v2"], []) == "2502.12345"
    assert papers_module.extract_arxiv_id(["https://arxiv.org/pdf/2610.22588v1.pdf"], []) == "2610.22588"
    assert papers_module.extract_arxiv_id(["https://arxiv.org/html/2505.09876v3"], []) == "2505.09876"
    assert papers_module.extract_arxiv_id(["https://huggingface.co/papers/2504.01111"], []) == "2504.01111"
    assert papers_module.extract_arxiv_id([], ["参考 arXiv:2610.22588v2 论文"]) == "2610.22588"
    assert papers_module.extract_arxiv_id([], ["doi:10.48550/arXiv.2501.00042"]) == "2501.00042"
    assert papers_module.extract_arxiv_id(["https://example.com/2026/news"], ["普通文章 2026.12"]) is None

    # GitHub repo extraction & reserved route filtering
    assert papers_module.normalize_github_repo("https://github.com/deepseek-ai/FlashMLA.git") == (
        "https://github.com/deepseek-ai/FlashMLA",
        "deepseek-ai/FlashMLA",
    )
    assert papers_module.normalize_github_repo(
        "https://github.com/vllm-project/vllm/tree/main/vllm/attention"
    ) == (
        "https://github.com/vllm-project/vllm",
        "vllm-project/vllm",
    )
    assert papers_module.normalize_github_repo("https://github.com/topics/llm") is None
    assert papers_module.normalize_github_repo("https://github.com/trending/python") is None
    assert papers_module.normalize_github_repo("https://github.com/explore") is None

    # HuggingFace extraction & reserved root filtering
    assert papers_module.normalize_hf_url("https://huggingface.co/deepseek-ai/DeepSeek-R1/tree/main") == (
        "https://huggingface.co/deepseek-ai/DeepSeek-R1",
        "deepseek-ai/DeepSeek-R1",
    )
    assert papers_module.normalize_hf_url("https://hf.co/datasets/open-r1/OpenR1-Math-220k") == (
        "https://huggingface.co/datasets/open-r1/OpenR1-Math-220k",
        "open-r1/OpenR1-Math-220k",
    )
    assert papers_module.normalize_hf_url("https://huggingface.co/docs/transformers") is None


@asynccontextmanager
async def isolated_papers_app(tmp_path: Path):
    db_file = tmp_path / "wave8_papers_test.db"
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
    test_app.include_router(papers_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        pw_hash = await get_password_hash("PapersTest123!")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            # Put a user with sensitive email to assert zero PII leakage
            author = User(
                username="qianxi_papers",
                email="papers-secret-pii@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)

            t_mla = Tag(name="FlashMLA", slug="flashmla")
            t_rl = Tag(name="GRPO", slug="grpo")
            t_sec = Tag(name="红队安全", slug="redteam")
            t_agent = Tag(name="MCP", slug="mcp")
            session.add_all([t_mla, t_rl, t_sec, t_agent])
            await session.flush()

            # 1. 94分 + ArXiv + GitHub + HuggingFace (AI基础设施)
            h_mla = HotTopic(
                topic_date=today - timedelta(days=1),
                title="FlashMLA  Hopper 解码内核与 671B MoE 吞吐实测",
                slug="paper-flashmla",
                summary="深度拆解 DeepSeek Hopper GPU 变长序列 MLA 解码算子。",
                analysis_md="# 大正文不应被标量 SQL 读取",
                key_points_json={
                    "points": [
                        "暂无",
                        "在 H800 上实现 3000 GB/s 显存带宽利用率，解码延迟较标准 GQA 降低 42%。",
                        "支持 FP8 KV-Cache 与分页调度。",
                    ],
                    "tags": ["Hopper", "MLA"],
                },
                heat_score=96.5,
                status="published",
                primary_category="AI基础设施",
                topic_tag="推理优化",
                series_key="llm-arch-inference",
                series_title="大模型架构与高吞吐推理",
                lesson_order=5,
                review_score=94,
                published_at=now - timedelta(days=1),
            )

            # 2. 91分 + ArXiv + HuggingFace (无 GitHub 代码, AI模型)
            h_grpo = HotTopic(
                topic_date=today,
                title="GRPO 可验证奖励与长思维链涌现机制拆解",
                slug="paper-grpo",
                summary="零 Critic 组内相对优势估计让 32B 模型在 AIME 数学竞赛上突破 85%。",
                analysis_md="# GRPO 正文",
                key_points_json={
                    "points": ["去除 Value Network 显存减半，组内归一化显著稳定长链强化学习收敛。"],
                },
                heat_score=98.2,
                status="published",
                primary_category="AI模型",
                topic_tag="后训练",
                review_score=91,
                published_at=now,
            )

            # 3. 87分 + GitHub (无 ArXiv, AI应用)
            h_mcp = HotTopic(
                topic_date=today - timedelta(days=2),
                title="生产级 MCP Agent 工具编排与沙箱隔离实战",
                slug="paper-mcp-agent",
                summary="基于 Anthropic MCP 协议构建物理只读工具网关与结构化回放链路。",
                analysis_md="# MCP 正文",
                key_points_json={},
                heat_score=89.0,
                status="published",
                primary_category="AI应用",
                topic_tag="Agent工程",
                review_score=87,
                published_at=now - timedelta(days=2),
            )

            # 4. 83分 + ArXiv (AI安全)
            h_sec = HotTopic(
                topic_date=today - timedelta(days=4),
                title="多轮对话越狱防御与间接提示词注入评测基准",
                slug="paper-safety-bench",
                summary="系统测试 14 个主流模型在跨工具间接注入场景下的鲁棒性退化曲线。",
                analysis_md="# Safety 正文",
                key_points_json={"points": ["引入隔离指令通道后，间接提示词注入成功率从 38% 降至 2.1%。"]},
                heat_score=81.5,
                status="published",
                primary_category="AI安全",
                topic_tag="模型安全",
                review_score=83,
                published_at=now - timedelta(days=4),
            )

            # 5. Draft & Hidden — MUST NEVER LEAK
            h_draft = HotTopic(
                topic_date=today,
                title="草稿论文严禁出现在公开论文库",
                slug="paper-draft-secret",
                summary="arXiv:2612.99999 https://github.com/secret/draft-repo",
                heat_score=99.9,
                status="draft",
                primary_category="AI模型",
                review_score=99,
                published_at=now,
            )
            h_hidden = HotTopic(
                topic_date=today,
                title="隐藏论文严禁出现在公开论文库",
                slug="paper-hidden-secret",
                summary="arXiv:2612.88888",
                heat_score=99.9,
                status="hidden",
                primary_category="AI产品",
                review_score=98,
                published_at=now,
            )

            session.add_all([h_mla, h_grpo, h_mcp, h_sec, h_draft, h_hidden])
            await session.flush()

            session.add_all(
                [
                    HotTopicSource(
                        topic_id=h_mla.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2502.12345v2",
                        original_title="FlashMLA: Efficient Multi-Head Latent Attention Decoding Kernel",
                        quality_score=96,
                    ),
                    HotTopicSource(
                        topic_id=h_mla.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/deepseek-ai/FlashMLA",
                        original_title="deepseek-ai/FlashMLA",
                        quality_score=95,
                    ),
                    HotTopicSource(
                        topic_id=h_mla.id,
                        source_type="api",
                        source_name="HuggingFace",
                        source_domain="huggingface.co",
                        source_url="https://huggingface.co/deepseek-ai/DeepSeek-V3",
                        quality_score=90,
                    ),
                    HotTopicSource(
                        topic_id=h_grpo.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/pdf/2610.22588v1.pdf",
                        original_title="Group Relative Policy Optimization at Scale",
                        quality_score=95,
                    ),
                    HotTopicSource(
                        topic_id=h_grpo.id,
                        source_type="api",
                        source_name="HuggingFace",
                        source_domain="huggingface.co",
                        source_url="https://hf.co/datasets/open-r1/OpenR1-Math-220k",
                        quality_score=88,
                    ),
                    HotTopicSource(
                        topic_id=h_mcp.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/modelcontextprotocol/servers/tree/main/src",
                        original_title="Model Context Protocol Reference Servers",
                        quality_score=92,
                    ),
                    HotTopicSource(
                        topic_id=h_sec.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/html/2508.04321",
                        original_title="Indirect Prompt Injection Defense Benchmarks",
                        quality_score=85,
                    ),
                    # Source attached to draft — must NOT be counted in global total_sources_count
                    HotTopicSource(
                        topic_id=h_draft.id,
                        source_type="api",
                        source_name="GitHub",
                        source_domain="github.com",
                        source_url="https://github.com/secret/draft-repo",
                        quality_score=99,
                    ),
                ]
            )

            session.add_all(
                [
                    HotTopicTag(topic_id=h_mla.id, tag_id=t_mla.id),
                    HotTopicTag(topic_id=h_grpo.id, tag_id=t_rl.id),
                    HotTopicTag(topic_id=h_mcp.id, tag_id=t_agent.id),
                    HotTopicTag(topic_id=h_sec.id, tag_id=t_sec.id),
                ]
            )
            await session.commit()

            ids_map = {
                "h_mla": h_mla.id,
                "h_grpo": h_grpo.id,
                "h_mcp": h_mcp.id,
                "h_sec": h_sec.id,
                "h_draft": h_draft.id,
                "h_hidden": h_hidden.id,
            }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_papers_explorer_schema_stats_etag_and_zero_pii(tmp_path: Path):
    async def _run():
        async with isolated_papers_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/papers/explorer")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # Zero PII & strict published-only isolation
            assert "papers-secret-pii@example.com" not in resp.text
            assert "草稿论文严禁出现在公开论文库" not in resp.text
            assert "隐藏论文严禁出现在公开论文库" not in resp.text
            assert "secret/draft-repo" not in resp.text

            data = resp.json()
            stats = data["stats"]
            assert stats["total_published"] == 4
            assert stats["with_code_count"] == 2
            assert stats["with_arxiv_count"] == 3
            assert stats["with_hf_count"] == 2
            assert stats["hall_of_fame_count"] == 2
            assert stats["high_score_88_count"] == 2
            assert stats["high_score_85_count"] == 3
            assert stats["total_sources_count"] == 7

            # Five standard categories distribution
            cat_map = {c["name"]: c for c in stats["categories"]}
            assert list(cat_map.keys()) == ["AI模型", "AI基础设施", "AI应用", "AI安全", "AI产品"]
            assert cat_map["AI基础设施"]["count"] == 1
            assert cat_map["AI基础设施"]["with_code_count"] == 1
            assert cat_map["AI模型"]["count"] == 1
            assert cat_map["AI应用"]["count"] == 1
            assert cat_map["AI安全"]["count"] == 1
            assert cat_map["AI产品"]["count"] == 0

            # Default sort=score -> h_mla (94) > h_grpo (91) > h_mcp (87) > h_sec (83)
            items = data["items"]
            assert [it["id"] for it in items] == [
                ids["h_mla"],
                ids["h_grpo"],
                ids["h_mcp"],
                ids["h_sec"],
            ]

            mla = items[0]
            assert mla["arxiv_id"] == "2502.12345"
            assert mla["arxiv_url"] == "https://arxiv.org/abs/2502.12345"
            assert mla["github_url"] == "https://github.com/deepseek-ai/FlashMLA"
            assert mla["github_repo"] == "deepseek-ai/FlashMLA"
            assert mla["hf_url"] == "https://huggingface.co/deepseek-ai/DeepSeek-V3"
            assert mla["review_score"] == 94
            # Skipped placeholder "暂无", picked clean first point
            assert mla["core_takeaway"].startswith("在 H800 上实现 3000 GB/s")
            assert "FlashMLA" in mla["tags"]
            assert "Hopper" in mla["tags"]
            assert "analysis_md" not in mla

            # Fallback to summary when key_points_json is empty
            mcp = items[2]
            assert mcp["github_repo"] == "modelcontextprotocol/servers"
            assert mcp["arxiv_id"] is None
            assert "MCP 协议" in mcp["core_takeaway"]

            # ETag 304 & hot cache latency < 25ms
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/papers/explorer", headers={"If-None-Match": etag})
            ms_304 = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert ms_304 < 25.0

            t1 = time.perf_counter()
            resp_hot = await client.get("/api/v1/papers/explorer")
            ms_hot = (time.perf_counter() - t1) * 1000.0
            assert resp_hot.status_code == 200
            assert ms_hot < 25.0

    asyncio.run(_run())


def test_papers_explorer_filters_search_sort_and_pagination(tmp_path: Path):
    async def _run():
        async with isolated_papers_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            # 1. has_code=true
            r_code = await client.get("/api/v1/papers/explorer?has_code=true")
            assert r_code.status_code == 200
            d_code = r_code.json()
            assert d_code["total"] == 2
            assert [it["id"] for it in d_code["items"]] == [ids["h_mla"], ids["h_mcp"]]
            # Global stats remain intact under filters
            assert d_code["stats"]["total_published"] == 4

            # 2. has_code=true & has_arxiv=true
            r_both = await client.get("/api/v1/papers/explorer?has_code=true&has_arxiv=true")
            assert r_both.status_code == 200
            assert [it["id"] for it in r_both.json()["items"]] == [ids["h_mla"]]

            # 3. min_score=90
            r_90 = await client.get("/api/v1/papers/explorer?min_score=90")
            assert r_90.status_code == 200
            assert [it["id"] for it in r_90.json()["items"]] == [ids["h_mla"], ids["h_grpo"]]

            # 4. category + tag
            r_cat = await client.get("/api/v1/papers/explorer?category=AI安全")
            assert r_cat.status_code == 200
            assert [it["id"] for it in r_cat.json()["items"]] == [ids["h_sec"]]

            r_tag = await client.get("/api/v1/papers/explorer?tag=GRPO")
            assert r_tag.status_code == 200
            assert [it["id"] for it in r_tag.json()["items"]] == [ids["h_grpo"]]

            # 5. Search by ArXiv ID (with prefix & version), GitHub repo, and keyword
            r_q_arxiv = await client.get("/api/v1/papers/explorer?q=arXiv:2610.22588v1")
            assert r_q_arxiv.status_code == 200
            assert [it["id"] for it in r_q_arxiv.json()["items"]] == [ids["h_grpo"]]

            r_q_gh = await client.get("/api/v1/papers/explorer?q=deepseek-ai/FlashMLA")
            assert r_q_gh.status_code == 200
            assert [it["id"] for it in r_q_gh.json()["items"]] == [ids["h_mla"]]

            r_q_kw = await client.get("/api/v1/papers/explorer?q=间接提示词注入")
            assert r_q_kw.status_code == 200
            assert [it["id"] for it in r_q_kw.json()["items"]] == [ids["h_sec"]]

            # 6. Sort by latest & heat
            r_latest = await client.get("/api/v1/papers/explorer?sort=latest")
            assert r_latest.status_code == 200
            assert r_latest.json()["items"][0]["id"] == ids["h_grpo"]

            r_heat = await client.get("/api/v1/papers/explorer?sort=heat")
            assert r_heat.status_code == 200
            assert r_heat.json()["items"][0]["id"] == ids["h_grpo"]

            # 7. Pagination
            r_p1 = await client.get("/api/v1/papers/explorer?page=1&page_size=2")
            r_p2 = await client.get("/api/v1/papers/explorer?page=2&page_size=2")
            assert r_p1.status_code == 200 and r_p2.status_code == 200
            d_p1, d_p2 = r_p1.json(), r_p2.json()
            assert d_p1["total"] == 4 and d_p1["total_pages"] == 2
            assert len(d_p1["items"]) == 2 and len(d_p2["items"]) == 2
            assert [it["id"] for it in d_p1["items"] + d_p2["items"]] == [
                ids["h_mla"],
                ids["h_grpo"],
                ids["h_mcp"],
                ids["h_sec"],
            ]

            # 8. Invalid params -> 422
            assert (await client.get("/api/v1/papers/explorer?sort=bogus")).status_code == 422
            assert (await client.get("/api/v1/papers/explorer?page=0")).status_code == 422
            assert (await client.get("/api/v1/papers/explorer?min_score=120")).status_code == 422

    asyncio.run(_run())
