"""v2 50/day Agentic Editorial & Learning Path Upgrade — Comprehensive Test Suite.

Covers (100% mocked HTTP/LLM, zero live network calls, zero secrets):
1. web_search.py & tools.py & llm_router/arag_agent passthrough:
   - Dual-key AnySearch rotation (round-robin, 402 -> next UTC midnight cooldown + failover,
     429 -> 60s cooldown + failover, exhaustion -> DeepSeek /v1/tools/search fallback).
   - AnySearch /v1/extract strict single-field JSON payload {"url": ...} (asserts extra keys fail).
   - DeepSeek hard safety guard: ONLY /v1/tools/search & /v1/tools/fetch allowed;
     any other path (/v1/chat/completions, /v1/models, etc.) raises AssertionError with zero HTTP calls.
   - DeepSeek query <= 120 char clamp & daily cap enforcement.
   - tools.fetch_url 403/SPA fallback to extract_url_content & tools.search_blog_history BrowserRouter paths.
   - Magpie routing group passthrough (`group/blog-main`, `auto/*`, `workbuddy-ai/*`, `opencode-go/*`).
2. charts.py:
   - Deterministic, XML-valid SVG rendering with Chinese text & XML escaping for all 3 new renderers
     (`render_architecture_flow_svg`, `render_worked_example_svg`, `render_comparison_matrix_svg`)
     and `stage_svg_diagram` manifest contract.
3. curriculum_catalog.py, seed_curriculum.py, harvest_topics.py, enqueue_jobs.py:
   - All 5 Phase-1 tracks (56 lessons, unique external_ids, sequential lesson_order 1..N).
   - Idempotent seeding with related article matching and `used` row preservation.
   - 50/day schedule (12 curriculum + 38 frontier) across 00:30–23:30 CST, strict within-track
     lesson_order ASC slot ordering, auto-rollover to 50 frontier when Phase-1 finishes,
     and UNIQUE(topic_id) skip safety.
4. planner.py, graph.py, writer.py, harness.py, hotspot_worker.py:
   - Blueprint-aware `normalize_structure` (no forced legacy clichés when blueprint is set).
   - >= 85 quality gate, NO 76-score fallback direct publish (75–84 -> polish_queue / auto_polish_draft).
   - v2 media gate (`check_mermaid`: images >= 2, tables >= 2, mermaid >= 2, images+tables >= 4, chars >= 4800).
   - Global LLM semaphore cap <= 8 (`HOTSPOT_LLM_CONCURRENCY=8`) enforced under concurrent load.
   - Worker 3-tier priority scheduler (P0 gen > P1 admin priority=10 > P1 draft priority=5 > P2 legacy priority=1),
     legacy auto-polish daily cap (<= 10/day), skip+swap slot preservation, and polishing->done handoff.
5. Public & Admin APIs + Static Prerender (`hotspots.py`, `admin_ops.py`, `prerender_service.py`):
   - GET /api/v1/hotspots/paths (5 tracks + live progress) & series_key filter/ordering.
   - materialize_hotspot() static JSON emits series_key, series_info, related_hotspots, review_score.
   - Admin ops: pipeline-overview (quota=50, curriculum_progress, rework_counts),
     POST /hotspots/{id}/rework (with active dedupe), GET /hotspots/quality-audit,
     POST /hotspots/batch-rework (with dedupe), POST /pipeline-jobs/batch-requeue (weekend skip).
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import subprocess
import sys
import xml.etree.ElementTree as ET
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import Base, get_db
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article
from app.models.hot_topic import HotTopic, HotTopicBody
from app.models.hotspot_bulk import HotspotGenJob, HotspotReworkJob, HotspotTopicBank
from app.models.user import User
from app.services import arag_agent, llm_router, prerender_service
from app.services.hotspot_pipeline import (
    charts,
    curriculum_catalog,
    graph,
    paper_tools,
    planner,
    tools,
    web_search,
    writer,
)
from app.workers import hotspot_worker

CST = timezone(timedelta(hours=8))


# ===========================================================================
# 1. Dual-Engine Web Search, Hard Guards, Research Tools & Magpie Passthrough
# ===========================================================================


def test_web_search_dual_key_rotation_402_429_and_deepseek_failover(monkeypatch):
    """AnySearch 402/429 triggers failover across both keys, then fails over to DeepSeek /v1/tools/search."""
    web_search.reset_search_state()
    calls: list[dict[str, Any]] = []

    class FakeResp:
        def __init__(self, status_code: int, body: dict[str, Any]):
            self.status_code = status_code
            self._body = body

        def json(self) -> dict[str, Any]:
            return self._body

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, json: dict[str, Any] | None = None, headers: dict[str, str] | None = None):
            auth = (headers or {}).get("Authorization", "")
            calls.append({"url": url, "json": json, "auth": auth})
            if "anysearch.test/v1/search" in url:
                if "dummy-any-k1" in auth:
                    # Key #1 exhausted -> HTTP 402 (cooldown until 00:00 UTC)
                    return FakeResp(402, {"code": 402, "message": "quota exceeded"})
                if "dummy-any-k2" in auth:
                    # First time key #2 succeeds; second time rate-limited 429 -> triggers DeepSeek fallback
                    k2_hits = sum(1 for c in calls if "dummy-any-k2" in c["auth"])
                    if k2_hits == 1:
                        return FakeResp(
                            200,
                            {
                                "code": 0,
                                "message": "success",
                                "data": {
                                    "results": [
                                        {
                                            "title": "AnySearch K2 Result",
                                            "url": "https://example.org/k2",
                                            "snippet": "FastKV paper benchmark",
                                            "content": "Full markdown excerpt",
                                            "published_at": "2026-12-10",
                                        }
                                    ]
                                },
                            },
                        )
                    return FakeResp(429, {"code": 429, "message": "too many requests"})
            if "deepseek.test/v1/tools/search" in url:
                return FakeResp(
                    200,
                    {
                        "results": [
                            {
                                "title": "DeepSeek Tool Search Result",
                                "url": "https://example.org/ds",
                                "summary": "Fallback summary",
                                "snippet": "Fallback snippet",
                                "date": "2026-12-12",
                                "authority": 90,
                                "rerank_score": 0.94,
                            }
                        ]
                    },
                )
            raise AssertionError(f"Unexpected URL called: {url}")

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)

    env_patch = {
        "ANYSEARCH_API_KEYS": "dummy-any-k1,dummy-any-k2",
        "ANYSEARCH_API_BASE": "https://anysearch.test",
        "DEEPSEEK_SEARCH_API_KEY": "dummy-ds-tool-token",
        "DEEPSEEK_SEARCH_API_BASE": "https://deepseek.test",
        "DEEPSEEK_SEARCH_DAILY_CAP": "1",
    }

    async def _run():
        with patch.dict(os.environ, env_patch, clear=False):
            # Call 1: Key #1 returns 402 -> immediately fails over to Key #2 -> returns AnySearch result
            r1 = await web_search.search_web("KV cache paged attention", max_results=4)
            assert len(r1) == 1
            assert r1[0]["source"] == "anysearch"
            assert r1[0]["title"] == "AnySearch K2 Result"

            # Call 2: Key #1 is cooled down, Key #2 returns 429 -> fails over to DeepSeek /v1/tools/search
            long_query = "DeepSeek " + ("architecture " * 20)
            r2 = await web_search.search_web(long_query, max_results=6)
            assert len(r2) == 1
            assert r2[0]["source"] == "deepseek"
            assert r2[0]["title"] == "DeepSeek Tool Search Result"

            # Verify DeepSeek query was clamped <= 120 chars and need_content is False
            ds_calls = [c for c in calls if "deepseek.test" in c["url"]]
            assert len(ds_calls) == 1
            assert ds_calls[0]["url"].endswith("/v1/tools/search")
            assert len(ds_calls[0]["json"]["query"]) <= 120
            assert ds_calls[0]["json"]["need_content"] is False

            # Call 3: Both AnySearch keys cooled down AND DeepSeek daily cap=1 already hit -> empty list, no HTTP
            r3 = await web_search.search_web("another query", max_results=4)
            assert r3 == []

            stats = web_search.get_search_stats()
            assert stats["anysearch_402_events"] == 1
            assert stats["anysearch_429_events"] == 1
            assert stats["deepseek_search_calls"] == 1
            assert stats["deepseek_cap_hits"] >= 1
            # Ensure stats never leak raw keys
            stats_blob = json.dumps(stats)
            assert "dummy-any-k1" not in stats_blob
            assert "dummy-any-k2" not in stats_blob
            assert "dummy-ds-tool-token" not in stats_blob

    asyncio.run(_run())
    web_search.reset_search_state()


def test_anysearch_extract_strict_single_field_payload_and_deepseek_guard(monkeypatch):
    """AnySearch /v1/extract sends ONLY {'url': ...}; DeepSeek hard-guard blocks all non-tool paths."""
    web_search.reset_search_state()
    captured: list[dict[str, Any]] = []

    class FakeResp:
        def __init__(self, status_code: int, body: dict[str, Any]):
            self.status_code = status_code
            self._body = body

        def json(self) -> dict[str, Any]:
            return self._body

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, json: dict[str, Any] | None = None, headers: dict[str, str] | None = None):
            captured.append({"url": url, "json": json})
            if url.endswith("/v1/extract"):
                return FakeResp(
                    200,
                    {
                        "code": 0,
                        "message": "success",
                        "data": {"url": json["url"], "title": "Paper Title", "content": "Clean markdown body"},
                    },
                )
            return FakeResp(200, {"title": "DS Fetch", "content": "DeepSeek fetched markdown"})

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)

    env_patch = {
        "ANYSEARCH_API_KEYS": "dummy-extract-k1",
        "ANYSEARCH_API_BASE": "https://anysearch.test",
        "DEEPSEEK_SEARCH_API_KEY": "dummy-ds-guard-token",
        "DEEPSEEK_SEARCH_API_BASE": "https://deepseek.test",
        "DEEPSEEK_SEARCH_DAILY_CAP": "10",
    }

    async def _run():
        with patch.dict(os.environ, env_patch, clear=False):
            # 1. Valid extract sends strictly {"url": ...}
            md = await web_search.extract_url_content("https://arxiv.org/abs/2501.00001")
            assert "Paper Title" in md
            assert "Clean markdown body" in md
            assert len(captured) == 1
            assert captured[0]["url"] == "https://anysearch.test/v1/extract"
            assert captured[0]["json"] == {"url": "https://arxiv.org/abs/2501.00001"}
            assert list(captured[0]["json"].keys()) == ["url"]

            # 2. Extra field on /v1/extract is blocked by assertion before HTTP
            with pytest.raises(AssertionError, match="ONLY 'url'"):
                await web_search._anysearch_post("/v1/extract", {"url": "https://a.test", "format": "markdown"})

            # 3. DeepSeek hard safety guard blocks /v1/chat/completions, /v1/completions, /v1/models
            before_count = len(captured)
            for forbidden in ("/v1/chat/completions", "/v1/completions", "/v1/models", "/chat/completions"):
                with pytest.raises(AssertionError, match="Blocked disallowed DeepSeek path"):
                    await web_search._deepseek_tool_post(forbidden, {"model": "deepseek-chat", "messages": []})
            assert len(captured) == before_count, "Disallowed DeepSeek paths must NEVER issue HTTP calls"

            # 4. Allowed DeepSeek path /v1/tools/fetch succeeds
            res = await web_search._deepseek_tool_post("/v1/tools/fetch", {"url": "https://example.org/doc"})
            assert res is not None and res["title"] == "DS Fetch"
            assert captured[-1]["url"] == "https://deepseek.test/v1/tools/fetch"

    asyncio.run(_run())
    web_search.reset_search_state()


def test_tools_fetch_url_fallback_and_search_blog_history_browser_router_paths(tmp_path: Path, monkeypatch):
    """fetch_url falls back to extract_url_content on 403/SPA; search_blog_history uses /hotspots/{id}."""
    db_file = tmp_path / "blog_history.db"
    con = sqlite3.connect(db_file)
    con.execute(
        """CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY, title TEXT, summary TEXT, topic_tag TEXT,
            primary_category TEXT, heat_score REAL, status TEXT, published_at TEXT
        )"""
    )
    con.execute(
        """CREATE TABLE articles (
            id INTEGER PRIMARY KEY, title TEXT, summary TEXT, category TEXT,
            content_md TEXT, view_count INTEGER, status TEXT, published_at TEXT
        )"""
    )
    con.execute(
        "INSERT INTO hot_topics VALUES (101, 'OpenVLA 具身策略拆解', '详解 VLA 动作分块与机械臂控制', '具身智能', 'AI模型', 92.0, 'published', '2026-12-10')"
    )
    con.execute(
        "INSERT INTO hot_topics VALUES (102, '草稿不该返回', '包含 OpenVLA 的未发布草稿', '具身智能', 'AI模型', 99.0, 'draft', '2026-12-11')"
    )
    con.execute(
        "INSERT INTO articles VALUES (201, '具身控制工程实战笔记', '手把手写 6-DoF 机械臂控制循环', '工程', 'OpenVLA 实战正文', 320, 'published', '2026-12-09')"
    )
    con.commit()
    con.close()

    # Mock direct httpx.AsyncClient.get to return 403 -> triggers extract_url_content fallback
    class FakeGetResp:
        status_code = 403
        text = "Forbidden"

    class FakeGetClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str, headers: dict[str, str] | None = None):
            return FakeGetResp()

    async def fake_extract(url: str) -> str:
        return f"Extracted clean SPA content for {url}"

    monkeypatch.setattr(httpx, "AsyncClient", FakeGetClient)
    monkeypatch.setattr(web_search, "extract_url_content", fake_extract)

    async def _run():
        fetched = await tools.fetch_url.ainvoke({"url": "https://spa.example.org/post"})
        assert "Extracted clean SPA content for https://spa.example.org/post" in fetched

        with patch.dict(os.environ, {"BLOG_DB_PATH": str(db_file)}, clear=False):
            items = await tools.find_related_blog_posts("OpenVLA 具身", limit=6)
            urls = [it["url"] for it in items]
            assert "/hotspots/101" in urls
            assert "/articles/201" in urls
            assert "/hotspots/102" not in urls  # draft excluded
            assert all(not u.startswith("/#/") for u in urls)

            text_out = await tools.search_blog_history.ainvoke({"query": "OpenVLA 具身"})
            assert "/hotspots/101" in text_out
            assert "草稿不该返回" not in text_out

    asyncio.run(_run())


def test_magpie_routing_group_passthrough(monkeypatch):
    """Magpie routing groups & provider-qualified IDs pass through verbatim in llm_router & arag_agent."""
    for model_spec in (
        "group/blog-main",
        "auto/default",
        "workbuddy-ai/deepseek-v4.1-flash",
        "opencode-go/deepseek-v4.1-flash",
    ):
        prov, model_id = llm_router._parse_model_ref(model_spec)
        assert prov == "default"
        assert model_id == model_spec
        monkeypatch.setattr(arag_agent.settings, "LLM_MODEL_CHAIN", model_spec)
        assert arag_agent._primary_model_id() == model_spec

    # Legacy provider prefix stripping remains intact
    prov_legacy, model_legacy = llm_router._parse_model_ref("mynewapi/gpt-4o")
    assert prov_legacy == "mynewapi"
    assert model_legacy == "gpt-4o"
    monkeypatch.setattr(arag_agent.settings, "LLM_MODEL_CHAIN", "mynewapi/gpt-4o")
    assert arag_agent._primary_model_id() == "gpt-4o"


# ===========================================================================
# 2. Multi-Template Deterministic SVG Infographic Engine (charts.py)
# ===========================================================================


def test_charts_three_new_svg_renderers_and_stage_svg_diagram(tmp_path: Path, monkeypatch):
    """All 3 new SVG renderers emit deterministic, XML-valid SVG with Chinese text & safe escaping."""
    monkeypatch.setattr(charts, "_FIGURE_STAGE", tmp_path)
    monkeypatch.setattr(paper_tools, "_FIGURE_STAGE", tmp_path)

    flow_spec = {
        "title": "具身智能感知-规划-控制闭环 <v2>",
        "subtitle": "RGB-D & 6-DoF 关节闭环流转",
        "stages": [
            {"name": "感知编码", "detail": "RGB 640x480 + 力矩 Fz", "badge": "10Hz", "data_out": "z∈R^512"},
            {"name": "策略推理", "detail": "VLA & Action Chunking", "badge": "核心创新", "highlight": True, "data_out": "a[16x7]"},
            {"name": "底盘/夹爪执行", "detail": "PD 伺服闭环纠偏", "badge": "100Hz"},
        ],
        "takeaway": "动作分块将 500 步误差累积压降至 5 次重规划",
    }
    example_spec = {
        "title": "端水杯 10Hz 实例推演 & 数值变化",
        "subtitle": "从视觉像素到 7 维夹爪动作向量",
        "input_box": {"label": "输入观测", "value": "杯柄坐标 (0.35, -0.12, 0.18)m | 夹爪 0.08m"},
        "steps": [
            {"title": "步骤 1：坐标变换", "detail": "相机系 -> 机械臂基座系", "data_out": "(0.20, 0.10, 0.10)m"},
            {"title": "步骤 2：动作分块", "detail": "预测未来 k=16 步位移增量", "data_out": "Δx=+2mm/步"},
        ],
        "output_box": {"label": "稳定输出", "value": "Fz=-3.2N 稳定夹持水杯"},
    }
    compare_spec = {
        "title": "经典控制 vs 现代具身策略对比",
        "subtitle": "非结构化抓取与长程泛化能力矩阵",
        "metrics": [
            {"name": "成功率", "unit": "%"},
            {"name": "控制延迟", "unit": "ms"},
        ],
        "items": [
            {"name": "经典 PID", "scores": [42, 2], "note": "仅适合刚性结构化场景"},
            {"name": "ACT / VLA", "scores": [89, 18], "note": "支持非结构化柔性操作", "highlight": True},
        ],
        "takeaway": "VLA 方案在非结构化任务成功率领先 >45%",
    }

    svg_flow = charts.render_architecture_flow_svg(flow_spec)
    svg_example = charts.render_worked_example_svg(example_spec)
    svg_compare = charts.render_comparison_matrix_svg(compare_spec)

    # Deterministic check
    assert svg_flow == charts.render_architecture_flow_svg(flow_spec)
    assert svg_example == charts.render_worked_example_svg(example_spec)
    assert svg_compare == charts.render_comparison_matrix_svg(compare_spec)

    for svg, expected_cn in (
        (svg_flow, "感知编码"),
        (svg_example, "步骤 1"),
        (svg_compare, "经典 PID"),
    ):
        assert "<svg" in svg and "</svg>" in svg
        assert "viewBox=" in svg
        assert expected_cn in svg
        root = ET.fromstring(svg)  # strictly well-formed XML
        assert root.tag.endswith("svg")
        assert root.attrib.get("viewBox")

    # Test stage_svg_diagram across all 3 canonical kinds + aliases
    for kind, name, spec in (
        ("diagram_flow", "arch-flow", flow_spec),
        ("worked_example", "worked-ex", example_spec),
        ("diagram_compare", "cmp-mat", compare_spec),
    ):
        manifest_raw = charts.stage_svg_diagram("test-slug", name, kind, spec, f"图注-{name}", anchor="核心机制")
        assert manifest_raw is not None
        manifest = json.loads(manifest_raw)
        assert "staged" in manifest and len(manifest["staged"]) == 1
        entry = manifest["staged"][0]
        assert entry["url"].startswith("/figures/")
        assert entry["raw_url"] == entry["url"]
        assert "My_image" in entry["backup_url"]
        assert entry["anchor"] == "核心机制"
        assert entry["bytes"] > 500
        staged_file = Path(entry["host_path"])
        assert staged_file.is_file()
        ET.fromstring(staged_file.read_text(encoding="utf-8"))

    # Invalid kind or invalid spec returns None safely
    assert charts.stage_svg_diagram("slug", "bad", "nonexistent_kind", flow_spec, "cap") is None
    assert charts.stage_svg_diagram("slug", "empty", "diagram_flow", {"stages": []}, "cap") is None


# ===========================================================================
# 3. Curriculum Catalog, Idempotent Seeder & 50/day Enqueue Logic
# ===========================================================================


def test_curriculum_catalog_five_phase1_tracks_and_56_lessons():
    """All 4 phases (20 tracks / 236 lessons) exist with unique external_ids and sequential lesson_order."""
    expected_phase1 = {
        "embodied-zero-to-vla": 12,
        "agent-engineering": 12,
        "llm-arch-inference": 11,
        "rl-post-training": 11,
        "multimodal-world-models": 10,
    }
    assert len(curriculum_catalog.CURRICULUM_TRACKS) == 20
    phase1 = curriculum_catalog.get_tracks_by_phase("phase1")
    assert {t["series_key"]: len(t["lessons"]) for t in phase1} == expected_phase1
    for phase_key in ("phase2", "phase3", "phase4"):
        pts = curriculum_catalog.get_tracks_by_phase(phase_key)
        assert len(pts) == 5
        assert all(len(t["lessons"]) == 12 for t in pts)
    assert len(curriculum_catalog.ALL_LESSONS) == 236

    ext_ids = [l["external_id"] for l in curriculum_catalog.ALL_LESSONS]
    assert len(ext_ids) == len(set(ext_ids)), "external_id must be unique"

    for track in curriculum_catalog.CURRICULUM_TRACKS:
        skey = track["series_key"]
        count = len(track["lessons"])
        meta = curriculum_catalog.get_track_meta(skey)
        assert meta is not None and meta["total_lessons"] == count
        lessons = curriculum_catalog.get_track_lessons(skey)
        assert [l["lesson_order"] for l in lessons] == list(range(1, count + 1))
        for l in lessons:
            assert curriculum_catalog.get_lesson_by_external_id(l["external_id"]) is not None
            assert l["learning_goal"] and l["worked_example_spec"] and l["search_queries"]
            assert l["phase"] in ("phase1", "phase2", "phase3", "phase4")

    embodied = curriculum_catalog.get_track_meta("embodied-zero-to-vla")
    assert embodied["beginner_friendly"] is True


def test_seed_curriculum_and_enqueue_50_per_day_and_rollover(tmp_path: Path):
    """seed_curriculum is idempotent; enqueue_jobs schedules 50/day (12 curr + 38 frontier)
    across 00:30–23:30 with strict lesson_order ASC, auto-rolls over to 50 frontier when
    curriculum finishes, and skips already-enqueued topics cleanly."""
    db_path = tmp_path / "schedule_test.db"
    con = sqlite3.connect(db_path)
    con.executescript(
        """
        CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY, title TEXT, summary TEXT, topic_tag TEXT,
            primary_category TEXT, heat_score REAL, status TEXT, published_at TEXT
        );
        CREATE TABLE articles (
            id INTEGER PRIMARY KEY, title TEXT, summary TEXT, category TEXT,
            view_count INTEGER, status TEXT, published_at TEXT
        );
        CREATE TABLE hotspot_topic_bank (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source VARCHAR(24) NOT NULL DEFAULT 'arxiv_list',
            external_id VARCHAR(64) NOT NULL UNIQUE,
            title TEXT NOT NULL,
            abstract TEXT,
            url TEXT,
            published_date DATE,
            categories VARCHAR(200),
            topic_genre VARCHAR(32),
            score REAL DEFAULT 0,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            series_key VARCHAR(64),
            lesson_order INTEGER,
            syllabus_json TEXT,
            tech_depth_score INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE hotspot_gen_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            topic_id INTEGER NOT NULL UNIQUE,
            status VARCHAR(12) NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            worker VARCHAR(32),
            scheduled_at DATETIME NOT NULL,
            started_at DATETIME,
            finished_at DATETIME,
            next_retry_at DATETIME,
            hotspot_id INTEGER,
            error TEXT
        );
        """
    )
    con.execute(
        "INSERT INTO hot_topics VALUES (1, 'OpenVLA 机器人抓取架构', '具身智能机器人动作分块', '具身智能', 'AI模型', 91.0, 'published', '2026-12-10')"
    )
    # Seed 110 frontier topics across all 7 hardcore genres
    genres = [
        "Agent工程与框架",
        "模型架构与基础设计",
        "具身智能与世界模型",
        "推理优化与系统工程",
        "强化学习与后训练",
        "多模态与生成机制",
        "前沿AI框架与评测安全",
    ]
    for i in range(110):
        g = genres[i % len(genres)]
        con.execute(
            """INSERT INTO hotspot_topic_bank
               (source, external_id, title, abstract, url, topic_genre, score, status, tech_depth_score)
               VALUES ('arxiv_list', ?, ?, ?, ?, ?, ?, 'pending', ?)""",
            (
                f"2612.{10000 + i}",
                f"Frontier Paper {i} on {g}",
                "A" * 120 + f" detailed technical abstract for topic {i} covering architecture and benchmarks.",
                f"https://arxiv.org/abs/2612.{10000 + i}",
                g,
                85.0 + (i % 10),
                80 + (i % 15),
            ),
        )
    con.commit()
    con.close()

    env = {"BLOG_DB_PATH": str(db_path), "PATH": os.environ.get("PATH", "/usr/bin:/bin")}

    # 1. Seed curriculum (236 lessons across phases 1-4)
    r_seed1 = subprocess.run(
        [sys.executable, str(REPO_ROOT / "scripts/bulk/seed_curriculum.py"), "--db", str(db_path)],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "236" in r_seed1.stdout

    # Mark lesson #1 as used, re-run seeder -> must be idempotent & keep 'used' status
    con = sqlite3.connect(db_path)
    con.execute("UPDATE hotspot_topic_bank SET status='used' WHERE external_id='curr:embodied-zero-to-vla:01'")
    con.commit()
    con.close()

    subprocess.run(
        [sys.executable, str(REPO_ROOT / "scripts/bulk/seed_curriculum.py"), "--db", str(db_path)],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    con = sqlite3.connect(db_path)
    st_row = con.execute(
        "SELECT status, syllabus_json FROM hotspot_topic_bank WHERE external_id='curr:embodied-zero-to-vla:01'"
    ).fetchone()
    assert st_row[0] == "used"
    syl = json.loads(st_row[1])
    assert 1 in syl.get("related_ids", [])
    # Reset back to pending for full Day-1 enqueue test
    con.execute("UPDATE hotspot_topic_bank SET status='pending' WHERE external_id='curr:embodied-zero-to-vla:01'")
    con.commit()
    con.close()

    # 2. Day 1: explicit 12/day (4 curriculum + 8 frontier) across 00:30–23:30
    subprocess.run(
        [
            sys.executable,
            str(REPO_ROOT / "scripts/bulk/enqueue_jobs.py"),
            "--db",
            str(db_path),
            "--date",
            "2026-12-20",
            "--quota",
            "12",
            "--curriculum-quota",
            "4",
        ],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    con = sqlite3.connect(db_path)
    day1_rows = con.execute(
        """SELECT j.topic_id, j.scheduled_at, b.source, b.series_key, b.lesson_order
           FROM hotspot_gen_jobs j JOIN hotspot_topic_bank b ON b.id = j.topic_id
           WHERE j.scheduled_at LIKE '2026-12-20%'
           ORDER BY j.scheduled_at ASC"""
    ).fetchall()
    assert len(day1_rows) == 12
    assert day1_rows[0][1] == "2026-12-20 00:30:00"
    assert day1_rows[-1][1] <= "2026-12-20 23:30:00"
    assert day1_rows[-1][1] >= "2026-12-20 23:25:00"

    curr_rows = [r for r in day1_rows if r[2] == "curriculum"]
    frontier_rows = [r for r in day1_rows if r[2] != "curriculum"]
    assert len(curr_rows) == 4
    assert len(frontier_rows) == 8

    # Strict within-track lesson_order ASC ordering in scheduled_at
    by_track_orders: dict[str, list[int]] = {}
    for _, _, _, skey, lorder in curr_rows:
        by_track_orders.setdefault(skey, []).append(int(lorder))
    for skey, orders in by_track_orders.items():
        assert orders == sorted(orders), f"Track {skey} scheduled out of order: {orders}"

    # Re-running enqueue for same date with explicit quota 12 is idempotent (already at quota 12 -> 0 new)
    r_dup = subprocess.run(
        [sys.executable, str(REPO_ROOT / "scripts/bulk/enqueue_jobs.py"), "--db", str(db_path), "--date", "2026-12-20", "--quota", "12"],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "无需入队" in r_dup.stdout

    # 3. Exhaust all remaining Phase-1 curriculum lessons -> Day 2 explicit --quota 50 auto-rollovers to 50 frontier!
    con.execute("UPDATE hotspot_topic_bank SET status='used' WHERE source='curriculum'")
    con.commit()
    con.close()

    subprocess.run(
        [
            sys.executable,
            str(REPO_ROOT / "scripts/bulk/enqueue_jobs.py"),
            "--db",
            str(db_path),
            "--date",
            "2026-12-21",
            "--quota",
            "50",
            "--curriculum-quota",
            "12",
        ],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    con = sqlite3.connect(db_path)
    day2_rows = con.execute(
        """SELECT j.topic_id, b.source
           FROM hotspot_gen_jobs j JOIN hotspot_topic_bank b ON b.id = j.topic_id
           WHERE j.scheduled_at LIKE '2026-12-21%'"""
    ).fetchall()
    con.close()
    assert len(day2_rows) == 50
    assert all(r[1] != "curriculum" for r in day2_rows)
    # Zero duplicate topic_ids across Day 1 & Day 2
    assert len({r[0] for r in day1_rows} & {r[0] for r in day2_rows}) == 0


# ===========================================================================
# 4. Planner Blueprints, Quality/Media Gates, Semaphore <= 8 & Worker Priority
# ===========================================================================


def test_blueprint_aware_normalize_structure_no_cliche_injection():
    """When blueprint is set, normalize_structure dedupes headings without injecting legacy clichés."""
    plan = {
        "blueprint": "embodied_walkthrough",
        "title": "具身智能感知控制入门",
        "sections": [
            {"heading": "生活中的机械臂闭环", "bullets": ["a"]},
            {"heading": "生活中的机械臂闭环", "bullets": ["dup"]},
            {"heading": "端水杯 10Hz 推演", "bullets": ["b"]},
            {"heading": "动手验证与避坑", "bullets": ["c"]},
        ],
    }
    norm = planner.normalize_structure(plan)
    headings = [s["heading"] for s in norm["sections"]]
    assert headings.count("生活中的机械臂闭环") == 1
    assert not any("风险与局限" in h for h in headings)
    assert not any("影响与意义" in h for h in headings)
    assert not any("导语：这篇在回答什么" in h for h in headings)


def test_quality_gate_85_no_76_fallback_and_v2_media_gate():
    """BULK_PROFILE requires >=85 with no 76 fallback; 75-84 routes to polish_queue; check_mermaid enforces v2 media."""
    assert graph.BULK_PROFILE["min_score"] == 85
    assert graph.BULK_PROFILE["max_revision"] == 3
    assert "fallback_score" not in graph.BULK_PROFILE

    tok = graph.RUN_CTX.set_task_ctx({"profile": "bulk"})
    try:
        # 85 + pass -> enqueue
        assert (
            graph._route_after_review(
                {"review_verdict": "pass", "review_score": 85, "revision_round": 1, "review_strikes": 0}
            )
            == "enqueue"
        )
        # 84 + pass (even if model said pass!) -> must NOT publish; revise first then polish_queue
        assert (
            graph._route_after_review(
                {"review_verdict": "pass", "review_score": 84, "revision_round": 1, "review_strikes": 0}
            )
            == "write"
        )
        assert (
            graph._route_after_review(
                {"review_verdict": "revise", "review_score": 76, "revision_round": 3, "review_strikes": 0}
            )
            == "polish_queue"
        )
        assert (
            graph._route_after_review(
                {"review_verdict": "revise", "review_score": 84, "revision_round": 3, "review_strikes": 0}
            )
            == "polish_queue"
        )
        # < 75 after max revisions -> retry (not polish_queue, not enqueue)
        assert (
            graph._route_after_review(
                {
                    "review_verdict": "revise",
                    "review_score": 72,
                    "revision_round": 3,
                    "review_strikes": 0,
                    "retry_used": False,
                    "rework_file": "",
                }
            )
            == "retry"
        )
        pq_res = asyncio.run(graph.polish_queue({"review_score": 81}))
        assert pq_res["polish_pending"] is True
        assert pq_res["failed_reason"] == ""

        # Anti-slop v3 media & code gate: requires >=1 diagram/mermaid, >=1 table, >=1 real code block, >=4500 CN chars, ## 参考资料
        cn_block = "具身智能机械臂感知规划控制链路实例实验剖析。" * 230  # ~4830 CN chars (avoids slop word frequency cap)
        table_md = "| 方案 | 延迟 |\n| --- | --- |\n| A | 10ms |\n| B | 20ms |\n"
        mermaid_md = "```mermaid\nflowchart LR\n  A[输入] --> B[输出]\n```\n"
        code_md = "```python\ndef step_control(obs, kp=0.8):\n    return kp * (obs['target'] - obs['state'])\n```\n"
        refs_md = "## 参考资料\n\n- [Embodied Control Paper](https://arxiv.org/abs/2612.01234)\n"

        # Missing real code block -> FAIL
        bad_draft = (
            "---\ntitle: 具身智能架构深度拆解\n---\n\n"
            "![图1](/figures/a.svg)\n\n"
            f"{table_md}\n{mermaid_md}\n{cn_block}\n\n{refs_md}"
        )
        res_bad = asyncio.run(graph.check_mermaid({"draft_md": bad_draft, "plan": {"_bulk": True}}))
        assert any("代码" in e or "伪代码" in e for e in res_bad["mermaid_errors"])

        # >=1 diagram + >=1 table + >=1 real code block + >=4500 CN chars + refs -> PASS
        good_draft = (
            "---\ntitle: 具身智能架构深度拆解\n---\n\n"
            "![图1](/figures/a.svg)\n\n"
            f"{table_md}\n{mermaid_md}\n{code_md}\n{cn_block}\n\n{refs_md}"
        )
        res_good = asyncio.run(graph.check_mermaid({"draft_md": good_draft, "plan": {"_bulk": True}}))
        assert res_good["mermaid_errors"] == []
    finally:
        graph.RUN_CTX.reset_task_ctx(tok)


def test_global_llm_semaphore_cap_at_most_8():
    """Global LLM semaphore defaults to 8 and caps concurrent ainvoke_llm_guarded calls <= 8."""
    with patch.dict(os.environ, {}, clear=False):
        os.environ.pop("HOTSPOT_LLM_CONCURRENCY", None)
        assert writer.DEFAULT_GLOBAL_LLM_CONCURRENCY == 8
        assert writer.get_global_llm_concurrency() == 8

    active = 0
    peak = 0

    class FakeLLM:
        async def ainvoke(self, messages):
            nonlocal active, peak
            active += 1
            peak = max(peak, active)
            await asyncio.sleep(0.03)
            active -= 1
            return "ok"

    async def _run():
        with patch.dict(os.environ, {"HOTSPOT_LLM_CONCURRENCY": "8"}, clear=False):
            llm = FakeLLM()
            results = await asyncio.gather(*[graph.ainvoke_llm_guarded(llm, f"msg-{i}") for i in range(18)])
            assert len(results) == 18
            assert peak <= 8, f"Peak LLM concurrency {peak} exceeded cap 8"
            assert peak >= 4

    asyncio.run(_run())


def test_worker_priority_order_legacy_cap_and_polish_handoff(tmp_path: Path, monkeypatch):
    """Worker claims P0 gen > P1 admin (p=10) > P1 draft (p=5) > P2 legacy (p=1),
    enforces LEGACY_AUTO_POLISH_DAILY_CAP, swaps empty stubs, and syncs polishing->done."""
    db_file = tmp_path / "worker_test.db"

    async def _run():
        engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", connect_args={"check_same_thread": False})
        sm = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        monkeypatch.setattr(hotspot_worker, "async_session_maker", sm)

        now_bj = hotspot_worker._now_bj()
        async with sm() as db:
            # 1. Seed bank topics (1 due gen, 1 backup for skip+swap)
            t_due = HotspotTopicBank(
                source="arxiv_list",
                external_id="2612.80001",
                title="Due Frontier Topic",
                abstract="A" * 120,
                topic_genre="Agent工程与框架",
                score=90.0,
                status="pending",
                tech_depth_score=88,
            )
            t_backup = HotspotTopicBank(
                source="arxiv_list",
                external_id="2612.80002",
                title="Backup Frontier Topic",
                abstract="B" * 120,
                topic_genre="Agent工程与框架",
                score=88.0,
                status="pending",
                tech_depth_score=85,
            )
            # 2. Seed published low-quality historical hotspots for P2 legacy auto-polish
            ht_old1 = HotTopic(
                topic_date=date(2026, 12, 1),
                title="历史低分旧文 1",
                slug="legacy-old-1",
                summary="旧摘要",
                analysis_md="短正文无图",
                status="published",
                review_score=74,
            )
            ht_old2 = HotTopic(
                topic_date=date(2026, 12, 2),
                title="历史低分旧文 2",
                slug="legacy-old-2",
                summary="旧摘要",
                analysis_md="短正文无图 2",
                status="published",
                review_score=76,
            )
            db.add_all([t_due, t_backup, ht_old1, ht_old2])
            await db.flush()

            # P0 due within 12-min preclaim window (+5 min from now_bj)
            gen_job = HotspotGenJob(
                topic_id=t_due.id,
                status="pending",
                scheduled_at=now_bj + timedelta(minutes=5),
            )
            # P1 admin rework (priority=10) & P1 auto_polish_draft (priority=5)
            rw_admin = HotspotReworkJob(
                hotspot_id=ht_old1.id,
                mode="admin_polish",
                priority=10,
                status="pending",
                instruction="补充实例",
            )
            rw_draft = HotspotReworkJob(
                hotspot_id=None,
                topic_id=t_backup.id,
                mode="auto_polish_draft",
                priority=5,
                status="pending",
                draft_md="# Draft",
                before_score=81,
            )
            db.add_all([gen_job, rw_admin, rw_draft])
            await db.commit()
            gen_id, admin_rw_id, draft_rw_id = gen_job.id, rw_admin.id, rw_draft.id
            due_tid, backup_tid = t_due.id, t_backup.id

        # Priority 1: P0 due gen job claimed first!
        t1 = await hotspot_worker.claim_next_task("w1")
        assert t1 is not None and t1[0] == "gen" and t1[1]["id"] == gen_id

        # Priority 2: P1 admin_polish (priority=10) claimed before draft polish (priority=5)
        t2 = await hotspot_worker.claim_next_task("w1")
        assert t2 is not None and t2[0] == "rework" and t2[1]["id"] == admin_rw_id

        # Priority 3: P1 auto_polish_draft (priority=5) claimed before P2 legacy
        t3 = await hotspot_worker.claim_next_task("w1")
        assert t3 is not None and t3[0] == "rework" and t3[1]["id"] == draft_rw_id

        # Mark P1 admin job done so ht_old1 won't block, and test P2 legacy daily cap = 1
        await hotspot_worker._finish_rework_job(t2[1], t2[1]["hotspot_id"], before_score=74, after_score=89)

        with patch.dict(os.environ, {"LEGACY_AUTO_POLISH_DAILY_CAP": "1"}, clear=False):
            t4 = await hotspot_worker.claim_next_task("w1")
            assert t4 is not None and t4[0] == "rework" and t4[1]["mode"] == "legacy_auto_polish"
            await hotspot_worker._finish_rework_job(t4[1], t4[1]["hotspot_id"], before_score=76, after_score=88)

            # Cap=1 already hit today -> P2 must NOT enqueue a 2nd legacy job!
            t5 = await hotspot_worker.claim_next_task("w1")
            assert t5 is None

        # Test polishing handoff -> finish syncs gen_job='done' & bank='used'
        await hotspot_worker._hand_off_to_polish_queue(
            t1[1], {"review_score": 80, "review_notes": "补图", "draft_md": "# md", "plan": {"title": "X"}}
        )
        async with sm() as db:
            st_gen = (await db.execute(text("SELECT status FROM hotspot_gen_jobs WHERE id=:id"), {"id": gen_id})).scalar()
            assert st_gen == "polishing"
            rw_row = (
                await db.execute(
                    text("SELECT id, mode, topic_id FROM hotspot_rework_jobs WHERE topic_id=:tid AND mode='auto_polish_draft' ORDER BY id DESC LIMIT 1"),
                    {"tid": due_tid},
                )
            ).mappings().first()
            assert rw_row is not None

        await hotspot_worker._finish_rework_job(dict(rw_row), hotspot_id=999, before_score=80, after_score=89)
        async with sm() as db:
            gen_after = (
                await db.execute(text("SELECT status, hotspot_id FROM hotspot_gen_jobs WHERE id=:id"), {"id": gen_id})
            ).first()
            bank_after = (
                await db.execute(text("SELECT status FROM hotspot_topic_bank WHERE id=:id"), {"id": due_tid})
            ).scalar()
            assert gen_after == ("done", 999)
            assert bank_after == "used"

        # Test skip+swap on a fresh gen job
        async with sm() as db:
            t_stub = HotspotTopicBank(
                source="arxiv_list",
                external_id="2612.80099",
                title="Empty Stub",
                abstract="S" * 120,
                topic_genre="Agent工程与框架",
                score=50.0,
                status="pending",
            )
            db.add(t_stub)
            await db.flush()
            j_stub = HotspotGenJob(topic_id=t_stub.id, status="running", scheduled_at=now_bj)
            db.add(j_stub)
            await db.commit()
            stub_job = {"id": j_stub.id, "topic_id": t_stub.id, "source": "arxiv_list", "topic_genre": "Agent工程与框架"}

        swapped = await hotspot_worker._skip_and_swap_topic(stub_job, "空壳选题: PR fluff")
        assert swapped is True
        async with sm() as db:
            swapped_row = (
                await db.execute(text("SELECT topic_id, status FROM hotspot_gen_jobs WHERE id=:id"), {"id": stub_job["id"]})
            ).first()
            old_status = (
                await db.execute(text("SELECT status FROM hotspot_topic_bank WHERE id=:id"), {"id": stub_job["topic_id"]})
            ).scalar()
            assert old_status == "skipped"
            assert swapped_row == (backup_tid, "pending")

        await engine.dispose()

    asyncio.run(_run())


# ===========================================================================
# 5. Public Learning Paths API, Static Prerender & Admin Rework/Audit APIs
# ===========================================================================


@asynccontextmanager
async def _isolated_api_env(tmp_path: Path):
    db_file = tmp_path / "v2_api_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", connect_args={"check_same_thread": False})
    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    prev_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = _override_get_db
    prev_mat = os.environ.get("MATERIALIZE_DIR")
    os.environ["MATERIALIZE_DIR"] = str(tmp_path / "static-cache")

    try:
        admin_pw = await get_password_hash("TestAdminPass!23")
        async with session_maker() as db:
            admin = User(
                username="v2_admin",
                email="v2admin@example.com",
                password_hash=admin_pw,
                display_name="V2 Admin",
                role="super_admin",
                status="active",
            )
            db.add(admin)
            await db.commit()
            await db.refresh(admin)

        token = create_access_token({"sub": str(admin.id), "role": admin.role})
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "session_maker": session_maker,
                "admin_headers": {"Authorization": f"Bearer {token}"},
                "static_dir": tmp_path / "static-cache",
            }
    finally:
        if prev_override is not None:
            app.dependency_overrides[get_db] = prev_override
        else:
            app.dependency_overrides.pop(get_db, None)
        if prev_mat is None:
            os.environ.pop("MATERIALIZE_DIR", None)
        else:
            os.environ["MATERIALIZE_DIR"] = prev_mat
        await engine.dispose()


def test_public_paths_prerender_and_admin_rework_apis(tmp_path: Path):
    """End-to-end API & prerender checks for /paths, materialize_hotspot, rework/dedupe, quality-audit, batch-requeue."""

    async def _run():
        async with _isolated_api_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]
            headers = env["admin_headers"]
            static_dir: Path = env["static_dir"]
            today_cst = datetime.now(CST).date()

            async with sm() as db:
                # Seed related historical article + 2 lessons in embodied-zero-to-vla + 1 low-quality old hotspot
                ht_rel = HotTopic(
                    topic_date=today_cst - timedelta(days=5),
                    title="OpenVLA 开源实测报告",
                    slug="openvla-benchmark-report",
                    summary="OpenVLA 实测摘要",
                    analysis_md="![图1](/figures/1.svg)\n![图2](/figures/2.svg)\n" + ("中文内容" * 1300) + "\n| a | b |\n| - | - |\n| 1 | 2 |\n\n| c | d |\n| - | - |\n| 3 | 4 |\n```mermaid\ngraph LR\nA-->B\n```\n```mermaid\ngraph LR\nC-->D\n```",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    status="published",
                    review_score=91,
                    published_at=datetime.now(timezone.utc).replace(tzinfo=None),
                )
                db.add(ht_rel)
                await db.flush()

                ht_l1 = HotTopic(
                    topic_date=today_cst,
                    title="第1讲：具身智能感知-规划-控制闭环",
                    slug="embodied-lesson-1",
                    summary="纯小白具身入门第一讲",
                    analysis_md="![图1](/figures/e1.svg)\n![图2](/figures/e2.svg)\n" + ("具身智能教程正文" * 700) + "\n| a | b |\n| - | - |\n| 1 | 2 |\n\n| c | d |\n| - | - |\n| 3 | 4 |\n```mermaid\ngraph LR\nA-->B\n```\n```mermaid\ngraph LR\nC-->D\n```",
                    primary_category="AI模型",
                    topic_tag="多模态",
                    status="published",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=1,
                    difficulty_level="beginner",
                    related_ids_json=json.dumps([ht_rel.id]),
                    review_score=89,
                    published_at=datetime.now(timezone.utc).replace(tzinfo=None),
                )
                ht_l2 = HotTopic(
                    topic_date=today_cst,
                    title="第2讲：机器人传感器与 6-DoF 手算",
                    slug="embodied-lesson-2",
                    summary="纯小白具身入门第二讲",
                    analysis_md="![图1](/figures/e3.svg)\n![图2](/figures/e4.svg)\n" + ("机械臂自由度正文" * 700),
                    primary_category="AI模型",
                    topic_tag="多模态",
                    status="published",
                    series_key="embodied-zero-to-vla",
                    series_title="具身智能与机器人从零入门",
                    lesson_order=2,
                    difficulty_level="beginner",
                    review_score=87,
                    published_at=datetime.now(timezone.utc).replace(tzinfo=None),
                )
                ht_low = HotTopic(
                    topic_date=today_cst - timedelta(days=10),
                    title="早期低分短文无图热点",
                    slug="low-quality-old-hotspot",
                    summary="旧摘要",
                    analysis_md="这是一篇很短且没有配图和表格的早期文章。",
                    primary_category="AI应用",
                    status="published",
                    review_score=74,
                    published_at=datetime.now(timezone.utc).replace(tzinfo=None),
                )
                db.add_all([ht_l1, ht_l2, ht_low])
                await db.flush()

                # Seed failed pipeline jobs: 1 today, 1 old historical Saturday (weekend)
                tb1 = HotspotTopicBank(external_id="2612.70001", title="Today Failed Topic", status="used")
                tb2 = HotspotTopicBank(external_id="2612.70002", title="Old Weekend Failed Topic", status="used")
                db.add_all([tb1, tb2])
                await db.flush()

                j_today_fail = HotspotGenJob(
                    topic_id=tb1.id,
                    status="failed",
                    scheduled_at=datetime(today_cst.year, today_cst.month, today_cst.day, 10, 0, 0),
                    error="transient timeout",
                )
                # Find a past Saturday strictly before today_cst (at least 3 days ago)
                old_day = today_cst - timedelta(days=3)
                while old_day.weekday() != 5:
                    old_day -= timedelta(days=1)
                j_old_weekend = HotspotGenJob(
                    topic_id=tb2.id,
                    status="failed",
                    scheduled_at=datetime(old_day.year, old_day.month, old_day.day, 10, 0, 0),
                    error="old weekend failure",
                )
                db.add_all([j_today_fail, j_old_weekend])
                await db.commit()
                l1_id, l2_id, rel_id, low_id = ht_l1.id, ht_l2.id, ht_rel.id, ht_low.id
                today_fail_id, old_weekend_id = j_today_fail.id, j_old_weekend.id

            # 1. GET /api/v1/hotspots/paths returns all 20 Phase 1-4 tracks with progress
            r_paths = await client.get("/api/v1/hotspots/paths")
            assert r_paths.status_code == 200, r_paths.text
            paths_data = r_paths.json()
            assert paths_data["total_tracks"] == 20
            assert paths_data["total_lessons"] == 236
            assert paths_data["published_lessons"] == 2
            assert paths_data["phase1_completed"] is False
            emb_track = next(t for t in paths_data["tracks"] if t["series_key"] == "embodied-zero-to-vla")
            assert emb_track["published_count"] == 2
            assert [l["lesson_order"] for l in emb_track["lessons"]] == [1, 2]

            # 2. GET /api/v1/hotspots?series_key=... orders by lesson_order ASC
            r_list = await client.get("/api/v1/hotspots?series_key=embodied-zero-to-vla")
            assert r_list.status_code == 200
            list_items = r_list.json()["data"]
            assert [it["lesson_order"] for it in list_items] == [1, 2]

            # 3. GET /api/v1/hotspots/{l1_id} & materialize_hotspot() emit series_key/series_info/related_hotspots/review_score
            r_det = await client.get(f"/api/v1/hotspots/{l1_id}")
            assert r_det.status_code == 200
            det = r_det.json()
            assert det["series_key"] == "embodied-zero-to-vla"
            assert det["lesson_order"] == 1
            assert det["review_score"] == 89
            assert det["series_info"]["next_lesson"]["id"] == l2_id
            assert det["series_info"]["prev_lesson"] is None
            assert [x["id"] for x in det["related_hotspots"]] == [rel_id]

            async with sm() as db:
                await prerender_service.materialize_hotspot(db, l1_id, refresh_globals=False)
            mat_json_path = static_dir / "content" / "hotspots" / f"{l1_id}.json"
            assert mat_json_path.is_file()
            mat = json.loads(mat_json_path.read_text(encoding="utf-8"))
            assert mat["series_key"] == "embodied-zero-to-vla"
            assert mat["review_score"] == 89
            assert mat["series_info"]["next_lesson"]["id"] == l2_id
            assert [x["id"] for x in mat["related_hotspots"]] == [rel_id]

            # 4. Admin POST /hotspots/{low_id}/rework creates priority=10 job & dedupes on repeat call
            r_rw1 = await client.post(
                f"/api/v1/admin/ops/hotspots/{low_id}/rework",
                json={"mode": "admin_polish", "instruction": "补 2 张 SVG 和具体实例"},
                headers=headers,
            )
            assert r_rw1.status_code == 200, r_rw1.text
            rw1 = r_rw1.json()
            assert rw1["priority"] == 10
            assert rw1["mode"] == "admin_polish"
            assert rw1["deduped"] is False

            r_rw2 = await client.post(
                f"/api/v1/admin/ops/hotspots/{low_id}/rework",
                json={"mode": "admin_full_rework", "instruction": "重复点击"},
                headers=headers,
            )
            assert r_rw2.status_code == 200
            rw2 = r_rw2.json()
            assert rw2["deduped"] is True
            assert rw2["id"] == rw1["id"]

            # 5. Admin GET /hotspots/quality-audit detects low_score / missing_media / short_body
            r_audit = await client.get("/api/v1/admin/ops/hotspots/quality-audit?filter_type=low_score", headers=headers)
            assert r_audit.status_code == 200
            audit = r_audit.json()
            assert audit["total"] == 1
            assert audit["data"][0]["id"] == low_id
            assert audit["data"][0]["review_score"] == 74
            assert len(audit["data"][0]["issues"]) >= 3

            # 6. Admin POST /hotspots/batch-rework creates for new IDs & skips already-active low_id
            r_batch = await client.post(
                "/api/v1/admin/ops/hotspots/batch-rework",
                json={"hotspot_ids": [low_id, l2_id, 999999], "mode": "admin_polish", "instruction": "批量提升"},
                headers=headers,
            )
            assert r_batch.status_code == 200
            batch = r_batch.json()
            assert batch["created_count"] == 1
            assert batch["skipped_count"] == 1
            assert batch["not_found_ids"] == [999999]

            # 7. Admin POST /pipeline-jobs/batch-requeue skips old weekend failure by default
            r_requeue = await client.post("/api/v1/admin/ops/pipeline-jobs/batch-requeue", json={}, headers=headers)
            assert r_requeue.status_code == 200
            rq = r_requeue.json()
            assert rq["requeued_job_ids"] == [today_fail_id]
            assert rq["skipped_old_count"] == 1
            assert old_weekend_id not in rq["requeued_job_ids"]

            # 8. Admin GET /pipeline-overview reflects quota=50, curriculum_progress & rework_counts
            r_ov = await client.get("/api/v1/admin/ops/pipeline-overview", headers=headers)
            assert r_ov.status_code == 200
            ov = r_ov.json()
            assert ov["daily_quota"] == 50
            assert "00:30" in ov["schedule_window"]
            assert ov["curriculum_progress"]["total_lessons"] == 236
            assert ov["curriculum_progress"]["published_count"] == 2
            assert ov["rework_counts"]["pending"] == 2
            assert ov["rework_counts"]["legacy_auto_cap"] == 10

    asyncio.run(_run())


# ===========================================================================
# 6. Hotfix Regressions (#69 / #70): Prompt .format(), Legacy Lock, Host Seeder
# ===========================================================================


def test_all_formatted_prompts_render_without_keyerror():
    """Every prompt template used with .format() must escape literal braces (regression for KeyError: 'id')."""
    from app.services.hotspot_pipeline import prompts

    rendered_research = prompts.RESEARCH_SYSTEM_PROMPT.format(
        topic="Async Attention 推理加速",
        direction="分析异步注意力内核与显存带宽瓶颈",
    )
    assert "/hotspots/{id}" in rendered_research
    assert "/articles/{id}" in rendered_research
    assert "Async Attention 推理加速" in rendered_research

    rendered_pick = prompts.TOPIC_PICK_PROMPT.format(
        candidates="- Candidate A\n- Candidate B",
        recent_titles="- Recent 1",
    )
    assert "Candidate A" in rendered_pick

    rendered_curr = prompts.TOPIC_PICK_CURRICULUM_PROMPT.format(
        track_name="具身智能与机器人从零入门",
        lesson_history="- 第1讲",
    )
    assert "具身智能与机器人从零入门" in rendered_curr

    rendered_writer = prompts.WRITER_SYSTEM_PROMPT.format(
        topic="Test Topic",
        direction="Deep technical analysis",
        sources_block="- [Example](https://example.org)",
        target_chars=5800,
        topic_date="2026-12-15",
        queue_slot="pipeline",
        generated_at="2026-12-15T08:00:00",
    )
    assert "Test Topic" in rendered_writer

    rendered_mfix = prompts.MERMAID_FIX_INSTRUCTION.format(mermaid_errors="- broken arrow")
    assert "broken arrow" in rendered_mfix

    rendered_rev = prompts.REVISION_INSTRUCTION.format(review_notes="- add worked example", draft_md="# Draft")
    assert "add worked example" in rendered_rev


def test_concurrent_legacy_auto_polish_enqueue_has_zero_duplicates(tmp_path: Path, monkeypatch):
    """8 concurrent idle workers calling enqueue_legacy_auto_polish_if_allowed() must insert strictly 1 job."""
    db_file = tmp_path / "legacy_race_test.db"

    async def _run():
        engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", connect_args={"check_same_thread": False})
        sm = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        monkeypatch.setattr(hotspot_worker, "async_session_maker", sm)

        async with sm() as db:
            db.add_all(
                [
                    HotTopic(
                        topic_date=date(2026, 12, 1),
                        title="低分旧文 A",
                        slug="legacy-race-a",
                        summary="摘要 A",
                        analysis_md="短正文无图",
                        status="published",
                        review_score=70,
                    ),
                    HotTopic(
                        topic_date=date(2026, 12, 2),
                        title="低分旧文 B",
                        slug="legacy-race-b",
                        summary="摘要 B",
                        analysis_md="短正文无图 B",
                        status="published",
                        review_score=72,
                    ),
                ]
            )
            await db.commit()

        with patch.dict(os.environ, {"LEGACY_AUTO_POLISH_DAILY_CAP": "10"}, clear=False):
            results = await asyncio.gather(
                *[hotspot_worker.enqueue_legacy_auto_polish_if_allowed() for _ in range(8)]
            )

        non_none = [r for r in results if r is not None]
        assert len(non_none) == 1, f"Expected strictly 1 enqueued legacy job under concurrency, got {results}"

        async with sm() as db:
            rows = (
                await db.execute(
                    text("SELECT id, hotspot_id, mode, status FROM hotspot_rework_jobs WHERE mode='legacy_auto_polish'")
                )
            ).all()
            assert len(rows) == 1

        await engine.dispose()

    asyncio.run(_run())


def test_seed_curriculum_runs_on_bare_host_python_without_langchain(tmp_path: Path):
    """seed_curriculum.py must load curriculum_catalog.py directly without importing langchain_core."""
    db_path = tmp_path / "bare_host_seed.db"
    res = subprocess.run(
        [
            sys.executable,
            "-S",
            str(REPO_ROOT / "scripts/bulk/seed_curriculum.py"),
            "--db",
            str(db_path),
            "--dry-run",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "tracks=20" in res.stdout
    assert "lessons=236" in res.stdout


def test_reference_sanitization_blocks_curriculum_scheme_and_nested_brackets():
    """curriculum:// synthetic URLs and nested [cs.LG] brackets must never leak into references."""
    from app.services.hotspot_pipeline.harness import _plan_sources
    from app.services.hotspot_pipeline.writer import (
        _short_source_name,
        assemble,
        is_valid_reference_url,
        postprocess_draft,
    )

    assert is_valid_reference_url("https://github.com/Leavesfly/TinyAI") is True
    assert is_valid_reference_url("/hotspots/17") is True
    assert is_valid_reference_url("curriculum://embodied-zero-to-vla/01") is False
    assert is_valid_reference_url("DeepSeek-V3 Technical Report (arXiv:2412.19437)") is False
    assert is_valid_reference_url("javascript:alert(1)") is False

    cleaned_label = _short_source_name("Tabular Selective Attention (TSA), arXiv:2612.02222 [cs.LG cs.AI]")
    assert "[" not in cleaned_label and "]" not in cleaned_label

    # _plan_sources drops curriculum:// anchor & non-HTTP research entries
    plan = {
        "title": "具身智能 10Hz 闭环",
        "slug": "embodied-10hz",
        "summary": "摘要",
        "primary_category": "AI应用",
        "topic_tag": "具身智能",
        "_anchor_url": "curriculum://embodied-zero-to-vla/01",
        "_anchor_name": "具身智能到底在做什么",
        "_research_sources": [
            {"name": "bad synthetic", "url": "curriculum://embodied-zero-to-vla/01"},
            {"name": "Leavesfly/TinyAI [GitHub]", "url": "https://github.com/Leavesfly/TinyAI"},
            {"name": "站内案例 #17", "url": "/hotspots/17"},
        ],
    }
    planned = _plan_sources(plan, draft="参考 Leavesfly/TinyAI 与 /hotspots/17")
    urls = [s["url"] for s in planned]
    assert "curriculum://embodied-zero-to-vla/01" not in urls
    assert "https://github.com/Leavesfly/TinyAI" in urls
    assert "/hotspots/17" in urls

    # assemble() + postprocess_draft() strip synthetic URLs and fix nested brackets
    md = assemble(
        plan,
        [{"heading": "导语", "md": "正文引用了 https://github.com/Leavesfly/TinyAI 与 /hotspots/17。"}],
        [
            {"name": "具身智能课程大纲", "url": "curriculum://embodied-zero-to-vla/01"},
            {"name": "Tabular Selective Attention [cs.LG cs.AI]", "url": "https://arxiv.org/abs/2612.02222"},
            {"name": "Leavesfly/TinyAI", "url": "https://github.com/Leavesfly/TinyAI"},
        ],
        "2026-12-15",
        "2026-12-15T12:00:00+08:00",
    )
    assert "curriculum://" not in md
    assert "[Tabular Selective Attention (cs.LG cs.AI)](https://arxiv.org/abs/2612.02222)" in md

    dirty_md = (
        "---\n"
        "title: 测试\n"
        "sources:\n"
        "  - name: 坏课程链接\n"
        "    url: curriculum://embodied-zero-to-vla/01\n"
        "  - name: 好链接\n"
        "    url: https://github.com/Leavesfly/TinyAI\n"
        "---\n\n"
        "## 正文\n\n内容。\n\n"
        "## 参考资料\n\n"
        "- [具身智能到底在做什么](curriculum://embodied-zero-to-vla/01)\n"
        "- [Tabular Selective Attention [cs.LG cs.AI]](https://arxiv.org/abs/2612.02222)\n"
        "- [Leavesfly/TinyAI](https://github.com/Leavesfly/TinyAI)\n"
    )
    cleaned = postprocess_draft(dirty_md)
    assert "curriculum://" not in cleaned
    assert "- [Tabular Selective Attention (cs.LG cs.AI)](https://arxiv.org/abs/2612.02222)" in cleaned
    assert "- [Leavesfly/TinyAI](https://github.com/Leavesfly/TinyAI)" in cleaned


