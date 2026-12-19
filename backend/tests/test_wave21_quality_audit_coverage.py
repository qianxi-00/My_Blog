"""Wave 21 Backend Tests: Quality Audit Structural Coverage Telemetry & Backward Compatibility."""

from __future__ import annotations

import asyncio
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import httpx
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.main  # noqa: F401 - ensure all ORM mappers are registered
from app.api.v1 import admin_ops
from app.core.database import Base, get_db
from app.core.security import create_access_token
from app.models.article import Article, ArticleBody
from app.models.hot_topic import HotTopic, HotTopicBody
from app.models.user import User
from app.services import quality_audit_service as qas


def _create_app(SessionLocal: async_sessionmaker[AsyncSession]) -> FastAPI:
    app = FastAPI()
    app.include_router(admin_ops.router, prefix="/api/v1/admin/ops")

    async def _override_get_db():
        async with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    return app


def test_structural_coverage_empty_corpus_zero_division_safe():
    """Empty hotspot & article sets must return 0 / 0.0 safely without ZeroDivisionError."""
    report = qas.compute_quality_radar_report(
        [],
        [],
        tagged_hotspot_ids=(),
        tagged_article_ids=(),
        active_rework_ids=(),
    )

    assert report["health_score"] == 100
    assert report["totals"]["total_items"] == 0

    sc = report["structural_coverage"]
    assert sc == {
        "sample_size": 0,
        "hotspot_sample_size": 0,
        "with_mermaid_count": 0,
        "with_mermaid_pct": 0.0,
        "with_table_count": 0,
        "with_table_pct": 0.0,
        "with_code_block_count": 0,
        "with_code_block_pct": 0.0,
        "excellent_90_plus_count": 0,
        "excellent_90_plus_pct": 0.0,
        "defect_breakdown": {
            "no_code_block": 0,
            "no_mermaid": 0,
            "cliche_overuse": 0,
            "short_body": 0,
        },
    }


def test_structural_coverage_articles_only_has_zero_90_plus_hotspot_pct():
    """When hotspot_rows is empty but article_rows is non-empty, 90+ hotspot rate must stay 0.0 safely."""
    long_article_body = (
        "深度架构拆解" * 300
        + "\n\n```mermaid\nflowchart LR\n  A-->B\n```\n\n"
        + "| 模型 | 延迟 |\n| :--- | ---: |\n| MLA | 12ms |\n\n"
        + "```python\ndef mla_proj(x, w):\n    return x @ w\n```\n"
    )
    art = SimpleNamespace(
        id=7,
        title="MLA 显存压缩笔记",
        slug="mla-notes",
        summary="系统对比 MLA 与 GQA 在 128K 上下文推理下的显存带宽占用与吞吐实测数据，附完整 PyTorch 矩阵吸收推导。",
        category="AI基础设施",
        ai_intro_adopted=True,
        content_md="",
        body_md=long_article_body,
    )

    report = qas.compute_quality_radar_report(
        [],
        [art],
        tagged_hotspot_ids=(),
        tagged_article_ids={7},
        active_rework_ids=(),
    )

    sc = report["structural_coverage"]
    assert sc["sample_size"] == 1
    assert sc["hotspot_sample_size"] == 0
    assert sc["with_mermaid_count"] == 1
    assert sc["with_mermaid_pct"] == 100.0
    assert sc["with_table_count"] == 1
    assert sc["with_table_pct"] == 100.0
    assert sc["with_code_block_count"] == 1
    assert sc["with_code_block_pct"] == 100.0
    assert sc["excellent_90_plus_count"] == 0
    assert sc["excellent_90_plus_pct"] == 0.0
    assert sc["defect_breakdown"] == {
        "no_code_block": 0,
        "no_mermaid": 0,
        "cliche_overuse": 0,
        "short_body": 0,
    }


def test_count_gfm_tables_and_mermaid_blocks_ignore_false_positives():
    """GFM table detector must ignore pipes inside code fences, horizontal rules, and headerless lines."""
    md = (
        "# 架构对比\n\n"
        "---\n\n"
        "| | |\n\n"
        "|---|---|\n\n"
        "```text\n"
        "| FakeCol1 | FakeCol2 |\n"
        "| --- | --- |\n"
        "| 1 | 2 |\n"
        "```\n\n"
        "```mermaid\n"
        "graph TD\n"
        "  A[Input] -->|route| B[MoE]\n"
        "```\n\n"
        "| 方案 | HBM 带宽 | 吞吐 |\n"
        "| :--- | :---: | ---: |\n"
        "| FlashMLA | 1.8 TB/s | 4200 tok/s |\n"
        "| GQA | 2.9 TB/s | 2800 tok/s |\n\n"
        "Method | Latency\n"
        "--- | ---\n"
        "FP8 | 8.2ms\n"
    )

    assert qas.count_gfm_tables(md) == 2
    assert qas.count_mermaid_blocks(md) == 1
    assert qas.count_non_mermaid_code_blocks(md) == 1


def test_structural_coverage_precise_metrics_and_defect_breakdown():
    """Verify exact counts, percentages, and defect breakdown across mixed hotspot & article samples."""
    long_cjk_hotspot = "大模型推理优化与算子融合实测分析" * 320  # 14 * 320 = 4480 -> pad > 4500
    long_cjk_hotspot += "深度分析" * 10  # >= 4520 CJK chars

    # 1) Flagship hotspot (92): Mermaid + GFM Table + Python code + long body
    ht_flagship = SimpleNamespace(
        id=101,
        title="FlashMLA 殿堂级拆解",
        slug="flashmla-flagship",
        summary="本文基于官方算子源码完整拆解 FlashMLA 分块流水线与低秩矩阵吸收策略，给出 H800 实测带宽与吞吐数据。",
        primary_category="AI基础设施",
        topic_tag="推理优化",
        review_score=92,
        key_points_json={"points": ["要点 1", "要点 2"]},
        analysis_md="",
        body_md=(
            long_cjk_hotspot
            + "\n\n```mermaid\nsequenceDiagram\n  Prefill->>Decode: KV Cache\n```\n\n"
            + "| 方案 | 显存 |\n|---|---|\n| MLA | 12GB |\n\n"
            + "```python\nimport triton\n```\n"
        ),
    )

    # 2) Hotspot with 90 score, table + code, NO mermaid, long body
    ht_no_mermaid = SimpleNamespace(
        id=102,
        title="FP8 量化内核实践",
        slug="fp8-kernel",
        summary="系统分析 Hopper 架构 FP8 Tensor Core 分组缩放量化实现与数值稳定性保障策略，覆盖训练与推理全流程。",
        primary_category="AI基础设施",
        topic_tag="量化",
        review_score=90,
        key_points_json={"points": ["要点 A"]},
        analysis_md="",
        body_md=(
            long_cjk_hotspot
            + "\n\n| 格式 | 精度 |\n|---|---|\n| E4M3 | 高 |\n\n"
            + "```cuda\n__global__ void quant_fp8() {}\n```\n"
        ),
    )

    # 3) Slop hotspot (76): mermaid only, NO table, NO non-mermaid code, cliche overuse, short body
    ht_slop = SimpleNamespace(
        id=103,
        title="八股口头禅样本",
        slug="slop-hotspot",
        summary="太短",
        primary_category="大模型前沿",
        topic_tag="",
        review_score=76,
        key_points_json=None,
        analysis_md=(
            "账本 账本 账本 账本 不只是 不只是 不只是 闭环 闭环 闭环 闭环。\n"
            "```mermaid\ngraph LR\n  X-->Y\n```\n"
        ),
        body_md=None,
    )

    # 4) Original article: short body (<1500), NO mermaid, NO table, NO code
    art_short = SimpleNamespace(
        id=201,
        title="随笔短记",
        slug="short-note",
        summary="记录一次线上故障排查的过程与关键教训，供后续团队复盘和改进监控告警策略时直接参考使用。",
        category="工程随笔",
        ai_intro_adopted=False,
        content_md="这是一篇只有几十个汉字的短文随笔，没有代码也没有图表。",
        body_md=None,
    )

    report = qas.compute_quality_radar_report(
        [ht_flagship, ht_no_mermaid, ht_slop],
        [art_short],
        tagged_hotspot_ids={101, 102},
        tagged_article_ids=(),
        active_rework_ids={103},
    )

    # Legacy keys must remain intact
    for legacy_key in (
        "health_score",
        "health_grade",
        "totals",
        "score_bands",
        "coverage",
        "defect_counts",
        "anomalies_total",
        "anomalies",
    ):
        assert legacy_key in report

    sc = report["structural_coverage"]
    assert sc["sample_size"] == 4
    assert sc["hotspot_sample_size"] == 3
    # Mermaid: ht_flagship + ht_slop = 2/4 = 50.0%
    assert sc["with_mermaid_count"] == 2
    assert sc["with_mermaid_pct"] == 50.0
    # Table: ht_flagship + ht_no_mermaid = 2/4 = 50.0%
    assert sc["with_table_count"] == 2
    assert sc["with_table_pct"] == 50.0
    # Non-mermaid code block: ht_flagship + ht_no_mermaid = 2/4 = 50.0%
    assert sc["with_code_block_count"] == 2
    assert sc["with_code_block_pct"] == 50.0
    # 90+ hall of fame: ht_flagship (92) + ht_no_mermaid (90) = 2/3 hotspots = 66.7%
    assert sc["excellent_90_plus_count"] == 2
    assert sc["excellent_90_plus_pct"] == 66.7

    # Defect breakdown:
    # - no_code_block: ht_slop + art_short = 2
    # - no_mermaid: ht_no_mermaid + art_short = 2
    # - cliche_overuse: ht_slop = 1
    # - short_body: ht_slop (<4500) + art_short (<1500) = 2
    assert sc["defect_breakdown"] == {
        "no_code_block": 2,
        "no_mermaid": 2,
        "cliche_overuse": 1,
        "short_body": 2,
    }

    # Incremental per-anomaly structural counters exposed for 0ms frontend filtering
    by_key = {(item["content_type"], item["id"]): item for item in report["anomalies"]}
    assert by_key[("hotspot", 103)]["mermaid_count"] == 1
    assert by_key[("hotspot", 103)]["table_count"] == 0
    assert by_key[("hotspot", 103)]["code_block_count"] == 0
    assert by_key[("article", 201)]["mermaid_count"] == 0
    assert by_key[("article", 201)]["table_count"] == 0


def test_quality_radar_endpoint_returns_structural_coverage(tmp_path: Path, monkeypatch):
    """GET /api/v1/admin/ops/quality-radar must forward structural_coverage alongside legacy keys."""
    db_file = tmp_path / "wave21_radar.db"
    monkeypatch.setenv("SAG2_DATA_DIR", str(tmp_path / "no_sag2"))

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    app = _create_app(SessionLocal)

    async def _run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with SessionLocal() as db:
            admin = User(
                username="wave21_admin",
                email="wave21@example.com",
                password_hash="x",
                display_name="Wave21Admin",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            await db.flush()

            ht = HotTopic(
                topic_date=date(2026, 12, 20),
                title="Wave21 架构图与表格测试样本",
                slug="wave21-sample",
                summary="这是一段超过四十五个字的完整摘要，验证雷达接口增量返回语料结构覆盖率遥测并保持既有契约不变。",
                primary_category="AI基础设施",
                review_score=91,
                status="published",
            )
            db.add(ht)
            await db.flush()
            db.add(
                HotTopicBody(
                    topic_id=ht.id,
                    analysis_md=(
                        "工程分析" * 1200
                        + "\n```mermaid\ngraph TD\n  A-->B\n```\n"
                        + "| 指标 | 数值 |\n|---|---|\n| TPS | 1200 |\n"
                        + "```python\nprint('ok')\n```\n"
                    ),
                )
            )

            art = Article(
                title="Wave21 缺图缺代码原创测试",
                slug="wave21-art",
                summary="短",
                content_md="纯文本内容，没有表格和代码块。",
                category="工程随笔",
                author_id=admin.id,
                status="published",
            )
            db.add(art)
            await db.flush()
            db.add(ArticleBody(article_id=art.id, content_md=art.content_md))

            await db.commit()
            token = create_access_token({"sub": str(admin.id), "role": "super_admin"})

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get(
                "/api/v1/admin/ops/quality-radar",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert resp.status_code == 200
            payload = resp.json()

            assert "structural_coverage" in payload
            sc = payload["structural_coverage"]
            assert sc["sample_size"] == 2
            assert sc["hotspot_sample_size"] == 1
            assert sc["with_mermaid_count"] == 1
            assert sc["with_mermaid_pct"] == 50.0
            assert sc["with_table_count"] == 1
            assert sc["with_table_pct"] == 50.0
            assert sc["with_code_block_count"] == 1
            assert sc["with_code_block_pct"] == 50.0
            assert sc["excellent_90_plus_count"] == 1
            assert sc["excellent_90_plus_pct"] == 100.0
            assert sc["defect_breakdown"]["no_code_block"] == 1
            assert sc["defect_breakdown"]["no_mermaid"] == 1

        await engine.dispose()

    asyncio.run(_run())
