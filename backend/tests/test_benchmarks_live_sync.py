"""Live benchmark four-source sync engine & FastAPI /api/v1/benchmarks/matrix live merge tests.

Covers:
1. 36 canonical 2026-12 curated models contract (14 frontier / 12 open-large / 10 small-edge,
   gemma-4-e4b MHA reference, exact blended pricing formula, 14+ family match specs + boundary guard).
2. scripts/sync_benchmarks_snapshot.py four-source fusion (AIHOT + OpenRouter Models +
   OpenRouter Benchmarks + Artificial Analysis v2 pagination & highest-effort variant picking).
3. Auto-admitted rising models from AIHOT Top 10 / Open Top 5 with base-family snapshot dedup (<= 5).
4. Fail-soft handling when optional API keys are missing or upstream network fails.
5. FastAPI /api/v1/benchmarks/matrix local-disk-only live_snapshot.json merge, sync_meta,
   mtime_ns cache/ETag busting, corrupt-snapshot fallback, and zero outbound HTTP imports.
6. Security & deployment invariants (stdlib-only sync script, zero hardcoded secrets,
   deploy_backend.sh syncs script + creates /data/blog/data/benchmarks without leaking keys to sandbox).
"""

from __future__ import annotations

import ast
import asyncio
from contextlib import asynccontextmanager
import importlib.util
import json
import os
from pathlib import Path
import sys
import urllib.error
from unittest.mock import patch

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.models  # noqa: F401
from app.api.v1 import benchmarks as benchmarks_module
from app.core.cache import local_cache
from app.core.database import Base, get_db


def _load_sync_module():
    script_path = REPO_ROOT / "scripts" / "sync_benchmarks_snapshot.py"
    spec = importlib.util.spec_from_file_location("sync_benchmarks_snapshot", script_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def _fixture_aihot_payload() -> dict:
    return {
        "updatedAt": "2026-12-22T02:00:00+08:00",
        "run": {
            "id": "run-20261222",
            "methodologyVersion": "2.1",
            "generatedAt": "2026-12-22T01:55:00Z",
        },
        "boards": [
            {
                "key": "overall",
                "entries": [
                    {"slug": "claude-opus-5-6", "rank": 1, "score": 79.4},
                    {"slug": "gpt-6-3-astra", "rank": 2, "score": 78.6},
                    {"slug": "step-5-pro-20261201", "rank": 3, "score": 76.2},
                    {"slug": "step-5-pro-20261115", "rank": 4, "score": 74.8},
                    {"slug": "deepseek-v4-1-flash", "rank": 5, "score": 70.6},
                    {"slug": "inkling-3-open-20261210", "rank": 6, "score": 69.8},
                    {"slug": "inkling-3-open-20261120", "rank": 7, "score": 68.1},
                    {"slug": "nova-frontier-3", "rank": 8, "score": 67.5},
                    {"slug": "qwen4-35b-a3b", "rank": 9, "score": 59.8},
                    {"slug": "falcon-5-open-400b", "rank": 10, "score": 66.4},
                    {"slug": "olmo-4-70b-open", "rank": 11, "score": 65.1},
                    {"slug": "baichuan-6-open", "rank": 12, "score": 64.2},
                    {"slug": "yi-3-open", "rank": 13, "score": 63.0},
                ],
            },
            {
                "key": "coding",
                "entries": [
                    {"slug": "claude-opus-5-6", "rank": 1, "score": 82.0},
                    {"slug": "deepseek-v4-1-flash", "rank": 3, "score": 72.4},
                    {"slug": "step-5-pro-20261201", "rank": 4, "score": 75.5},
                    {"slug": "inkling-3-open-20261210", "rank": 6, "score": 71.0},
                ],
            },
            {
                "key": "reasoning",
                "entries": [
                    {"slug": "claude-opus-5-6", "rank": 2, "score": 78.2},
                    {"slug": "deepseek-v4-1-flash", "rank": 4, "score": 71.8},
                    {"slug": "step-5-pro-20261201", "rank": 3, "score": 77.0},
                ],
            },
            {
                "key": "professional",
                "entries": [
                    {"slug": "claude-opus-5-6", "rank": 1, "score": 80.5},
                    {"slug": "deepseek-v4-1-flash", "rank": 5, "score": 69.5},
                ],
            },
            {
                "key": "knowledge",
                "entries": [
                    {"slug": "claude-opus-5-6", "rank": 1, "score": 78.0},
                    {"slug": "step-5-pro-20261201", "rank": 3, "score": 75.0},
                ],
            },
        ],
        "models": {
            "claude-opus-5-6": {
                "name": "Claude Opus 5.6",
                "provider": "Anthropic",
                "releasedAt": "2026-11-18",
                "contextWindowTokens": 200000,
                "price": {
                    "currency": "USD",
                    "input": 5.0,
                    "output": 25.0,
                    "cached": 0.5,
                },
                "access": {"domestic": False, "weightsUrl": None},
            },
            "gpt-6-3-astra": {
                "name": "GPT-6.3 Astra",
                "provider": "OpenAI",
                "releasedAt": "2026-12-05",
                "contextWindowTokens": 400000,
                "price": {"currency": "USD", "input": 2.5, "output": 15.0, "cached": 0.625},
                "access": {"domestic": False, "weightsUrl": None},
            },
            "deepseek-v4-1-flash": {
                "name": "DeepSeek-V4.1-Flash",
                "provider": "DeepSeek",
                "releasedAt": "2026-12-14",
                "contextWindowTokens": 128000,
                "price": {
                    "currency": "USD",
                    "input": 0.28,
                    "output": 1.10,
                    "cached": 0.07,
                    "inputCny": 2.0,
                    "outputCny": 8.0,
                },
                "access": {"domestic": True, "weightsUrl": "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash"},
            },
            "qwen4-35b-a3b": {
                "name": "Qwen4-35B-A3B",
                "provider": "Alibaba Qwen",
                "releasedAt": "2026-12-01",
                "contextWindowTokens": 256000,
                "price": {"currency": "USD", "input": 0.07, "output": 0.22, "inputCny": 0.5, "outputCny": 1.6},
                "access": {"domestic": True, "weightsUrl": "https://huggingface.co/Qwen/Qwen4-35B-A3B"},
            },
            "step-5-pro-20261201": {
                "name": "Step-5 Pro (1201)",
                "provider": "StepFun",
                "releasedAt": "2026-12-01",
                "contextWindowTokens": 256000,
                "price": {"currency": "USD", "input": 1.0, "output": 4.0, "inputCny": 7.0, "outputCny": 28.0},
                "access": {"domestic": True, "weightsUrl": None},
            },
            "step-5-pro-20261115": {
                "name": "Step-5 Pro (1115)",
                "provider": "StepFun",
                "releasedAt": "2026-11-15",
                "contextWindowTokens": 256000,
                "price": {"currency": "USD", "input": 1.0, "output": 4.0},
                "access": {"domestic": True, "weightsUrl": None},
            },
            "inkling-3-open-20261210": {
                "name": "Inkling-3 Open",
                "provider": "Inkling Labs",
                "releasedAt": "2026-12-10",
                "contextWindowTokens": 256000,
                "price": {"currency": "USD", "input": 0.25, "output": 1.0},
                "access": {"domestic": False, "weightsUrl": "https://huggingface.co/inkling/Inkling-3"},
            },
            "inkling-3-open-20261120": {
                "name": "Inkling-3 Open (Nov)",
                "provider": "Inkling Labs",
                "releasedAt": "2026-11-20",
                "contextWindowTokens": 256000,
                "price": {"currency": "USD", "input": 0.25, "output": 1.0},
                "access": {"domestic": False, "weightsUrl": "https://huggingface.co/inkling/Inkling-3-nov"},
            },
            "nova-frontier-3": {
                "name": "Nova Frontier 3",
                "provider": "Amazon",
                "releasedAt": "2026-12-03",
                "contextWindowTokens": 300000,
                "price": {"currency": "USD", "input": 1.2, "output": 4.8},
                "access": {"domestic": False, "weightsUrl": None},
            },
            "falcon-5-open-400b": {
                "name": "Falcon-5-400B",
                "provider": "TII",
                "releasedAt": "2026-12-08",
                "contextWindowTokens": 128000,
                "price": {"currency": "USD", "input": 0.30, "output": 0.90},
                "access": {"domestic": False, "weightsUrl": "https://huggingface.co/tiiuae/falcon-5-400b"},
            },
            "olmo-4-70b-open": {
                "name": "OLMo-4-70B",
                "provider": "AllenAI",
                "releasedAt": "2026-12-09",
                "contextWindowTokens": 128000,
                "price": {"currency": "USD", "input": 0.15, "output": 0.45},
                "access": {"domestic": False, "weightsUrl": "https://huggingface.co/allenai/olmo-4-70b"},
            },
            "baichuan-6-open": {
                "name": "Baichuan-6-Open",
                "provider": "Baichuan",
                "releasedAt": "2026-12-09",
                "contextWindowTokens": 128000,
                "price": {"currency": "USD", "input": 0.20, "output": 0.60},
                "access": {"domestic": True, "weightsUrl": "https://huggingface.co/baichuan-inc/Baichuan-6"},
            },
            "yi-3-open": {
                "name": "Yi-3-Open",
                "provider": "01.AI",
                "releasedAt": "2026-12-09",
                "contextWindowTokens": 128000,
                "price": {"currency": "USD", "input": 0.18, "output": 0.54},
                "access": {"domestic": True, "weightsUrl": "https://huggingface.co/01-ai/Yi-3"},
            },
        },
    }


def _fixture_openrouter_models() -> dict:
    return {
        "data": [
            {
                "id": "anthropic/claude-opus-5.6",
                "canonical_slug": "anthropic/claude-opus-5.6",
                "name": "Anthropic: Claude Opus 5.6",
                "hugging_face_id": "",
                "context_length": 200000,
                "pricing": {
                    "prompt": "0.000005",
                    "completion": "0.000025",
                    "input_cache_read": "0.0000005",
                },
            },
            {
                "id": "deepseek/deepseek-v4.1-flash",
                "canonical_slug": "deepseek/deepseek-v4.1-flash",
                "name": "DeepSeek V4.1 Flash",
                "hugging_face_id": "deepseek-ai/DeepSeek-V4.1-Flash",
                "context_length": 131072,
                "pricing": {
                    "prompt": "0.00000028",
                    "completion": "0.0000011",
                    "input_cache_read": "0.00000007",
                },
            },
            {
                "id": "mistralai/mistral-large-4",
                "canonical_slug": "mistralai/mistral-large-4",
                "name": "Mistral Large 4",
                "hugging_face_id": "mistralai/Mistral-Large-4",
                "context_length": 262144,
                "pricing": {"prompt": "0.00000038", "completion": "0.00000114"},
            },
        ]
    }


def _fixture_openrouter_benchmarks() -> dict:
    return {
        "as_of": "2026-12-22T01:00:00Z",
        "data": [
            {
                "source": "artificial-analysis",
                "model_id": "anthropic/claude-opus-5.6",
                "intelligence_index": 79.8,
                "coding_agent_index": 83.2,
                "engineering_index": 81.4,
                "pricing": {"input_per_m_usd": 5.0, "output_per_m_usd": 25.0},
            },
            {
                "source": "openrouter",
                "model_id": "anthropic/claude-opus-5.6",
                "gpqa_diamond": 0.842,
            },
            {
                "source": "openrouter",
                "model_id": "mistralai/mistral-large-4",
                "gpqa_diamond": 71.5,
            },
        ],
    }


def _fixture_aa_pages() -> list[dict]:
    return [
        {
            "pagination": {"page": 1, "total_pages": 2},
            "data": [
                {
                    "slug": "claude-opus-5-6-low",
                    "name": "Claude Opus 5.6 (Low)",
                    "evaluations": {"artificial_analysis_intelligence_index": 74.0},
                    "pricing": {
                        "price_1m_input_tokens": 5.0,
                        "price_1m_output_tokens": 25.0,
                        "price_1m_cache_hit_tokens": 0.5,
                    },
                    "performance_v3": {
                        "mean_output_tokens_per_second": 95.0,
                        "mean_time_to_first_token_seconds": 0.85,
                    },
                },
                {
                    "slug": "claude-opus-5-6-xhigh",
                    "name": "Claude Opus 5.6 (xhigh)",
                    "evaluations": {"artificial_analysis_intelligence_index": 80.2},
                    "pricing": {
                        "price_1m_input_tokens": 5.0,
                        "price_1m_output_tokens": 25.0,
                        "price_1m_cache_hit_tokens": 0.5,
                    },
                    "performance_v3": {
                        "mean_output_tokens_per_second": 72.4,
                        "mean_time_to_first_token_seconds": 1.12,
                    },
                },
            ],
        },
        {
            "pagination": {"page": 2, "total_pages": 2},
            "data": [
                {
                    "slug": "deepseek-v4-1-flash-high",
                    "name": "DeepSeek-V4.1-Flash (High)",
                    "evaluations": {"artificial_analysis_intelligence_index": 71.2},
                    "pricing": {
                        "price_1m_input_tokens": 0.27,
                        "price_1m_output_tokens": 1.08,
                        "price_1m_cache_hit_tokens": 0.068,
                    },
                    "performance_v3": {
                        "mean_output_tokens_per_second": 118.6,
                        "mean_time_to_first_token_seconds": 0.42,
                    },
                },
                {
                    "slug": "gemini-4-neon-high",
                    "name": "Gemini 4 Neon",
                    "evaluations": {"artificial_analysis_intelligence_index": 76.4},
                    "pricing": {
                        "price_1m_input_tokens": 1.5,
                        "price_1m_output_tokens": 10.0,
                        "price_1m_cache_hit_tokens": 0.375,
                    },
                    "performance_v3": {
                        "mean_output_tokens_per_second": 144.2,
                        "mean_time_to_first_token_seconds": 0.38,
                    },
                },
            ],
        },
    ]


def test_curated_36_models_and_family_specs_contract():
    sync_mod = _load_sync_module()
    catalog = benchmarks_module.BENCHMARK_MODELS_CATALOG

    assert len(catalog) == 36
    by_tier = {"frontier": [], "open-large": [], "small-edge": []}
    for m in catalog:
        by_tier[m["model_tier"]].append(m["id"])
        expected_blended = round(
            0.75 * m["pricing"]["input_per_m_usd"] + 0.25 * m["pricing"]["output_per_m_usd"], 2
        )
        assert abs(m["pricing"]["blended_per_m_usd"] - expected_blended) <= 0.011

    assert len(by_tier["frontier"]) == 14
    assert len(by_tier["open-large"]) == 12
    assert len(by_tier["small-edge"]) == 10
    assert set(by_tier["frontier"]) == set(sync_mod.CURATED_FRONTIER_IDS)
    assert set(by_tier["open-large"]) == set(sync_mod.CURATED_OPEN_LARGE_IDS)
    assert set(by_tier["small-edge"]) == set(sync_mod.CURATED_SMALL_EDGE_IDS)

    by_id = {m["id"]: m for m in catalog}
    assert by_id["gemma-4-e4b"]["attention_type"] == "MHA"
    assert by_id["gemma-4-e4b"]["scores"]["overall"] == 44.0
    assert by_id["claude-opus-5-6"]["scores"]["overall"] == 78.5
    assert by_id["gpt-6-3-astra"]["scores"]["overall"] == 77.8
    assert by_id["deepseek-v4-1-flash"]["scores"]["overall"] == 69.0
    assert by_id["qwen4-35b-a3b"]["scores"]["overall"] == 58.5

    # All 14 required families in FAMILY_MATCH_SPECS + short-token boundary guard intact
    required_families = {
        "deepseek",
        "qwen",
        "llama",
        "claude",
        "gemini",
        "openai",
        "mistral",
        "gemma",
        "glm",
        "kimi",
        "minimax",
        "nvidia",
        "tencent",
        "xiaomi",
    }
    assert required_families.issubset(set(benchmarks_module.FAMILY_MATCH_SPECS.keys()))
    assert benchmarks_module._kw_in_haystack("o3", "bo3x benchmark") is False
    assert benchmarks_module._kw_in_haystack("o3", "openai o3 model") is True
    assert benchmarks_module._kw_in_haystack("mla", "html template parser") is False
    assert benchmarks_module._kw_in_haystack("mla", "deepseek mla kv cache") is True


def test_four_source_fusion_effort_picking_and_auto_admit_dedup():
    sync_mod = _load_sync_module()
    aa_items = []
    for p in _fixture_aa_pages():
        aa_items.extend(p["data"])

    snap = sync_mod.build_snapshot(
        aihot_payload=_fixture_aihot_payload(),
        openrouter_models_payload=_fixture_openrouter_models(),
        openrouter_benchmarks_payload=_fixture_openrouter_benchmarks(),
        aa_items=aa_items,
        synced_at="2026-12-22T02:30:00+00:00",
    )

    assert snap["schema_version"] == 2
    assert snap["sources_active"] == [
        "aihot",
        "openrouter-models",
        "openrouter-benchmarks",
        "artificial-analysis",
    ]
    assert snap["aihot_updated_at"] == "2026-12-22T01:55:00Z"
    assert snap["aa_index_version"] == "5.1"
    assert snap["openrouter_as_of"] == "2026-12-22T01:00:00Z"

    # Claude Opus 5.6: highest-effort AA variant (80.2, 72.4 tps, 1120 ms) wins over low (74.0)
    # Only 2 overlap pairs (< 3) -> safe fallback calibration (0.42 * x + 51.5), blended 70/30 with AIHOT
    opus_ov = snap["overrides"]["claude-opus-5-6"]
    assert opus_ov["score_source"] == "aa+aihot"
    assert opus_ov["aa_intelligence_index"] == 80.2
    assert opus_ov["coding_agent_index"] == 83.2
    assert opus_ov["output_tps"] == 72.4
    assert opus_ov["ttft_ms"] == 1120.0
    assert opus_ov["aihot_rank"] == 1
    expected_opus_cal = sync_mod.calibrate_aa_score(80.2, 0.42, 51.5)
    assert opus_ov["scores"]["overall"] == round(0.70 * 79.4 + 0.30 * expected_opus_cal, 1)

    # DeepSeek V4.1 Flash: fused AA + AIHOT + CNY pricing preserved
    ds_ov = snap["overrides"]["deepseek-v4-1-flash"]
    assert ds_ov["score_source"] == "aa+aihot"
    assert ds_ov["pricing"]["input_per_m_usd"] == 0.27
    assert ds_ov["pricing"]["input_per_m_cny"] == 2.0
    assert ds_ov["pricing"]["output_per_m_cny"] == 8.0
    assert ds_ov["output_tps"] == 118.6
    assert ds_ov["ttft_ms"] == 420.0
    assert ds_ov["is_open_weight"] is True
    assert ds_ov["hugging_face_id"] == "deepseek-ai/DeepSeek-V4.1-Flash"

    # Gemini 4 Neon: AA only (calibrated onto unified AIHOT scale, raw aa_intelligence_index preserved)
    neon_ov = snap["overrides"]["gemini-4-neon"]
    assert neon_ov["score_source"] == "aa"
    assert neon_ov["aa_intelligence_index"] == 76.4
    assert neon_ov["scores"]["overall"] == round(sync_mod.calibrate_aa_score(76.4, 0.42, 51.5), 1)
    assert neon_ov["output_tps"] == 144.2
    assert neon_ov["ttft_ms"] == 380.0

    # Mistral Large 4: OpenRouter Models + OpenRouter Benchmarks (gpqa_diamond)
    mistral_ov = snap["overrides"]["mistral-large-4"]
    assert mistral_ov["score_source"] == "openrouter"
    assert mistral_ov["pricing"]["input_per_m_usd"] == 0.38
    assert mistral_ov["scores"]["math_reasoning"] == 71.5

    # Auto-admitted: <= 5, deduplicated by base family (step-5-pro & inkling-3-open appear ONCE each!)
    admitted = snap["auto_admitted"]
    assert len(admitted) == 5
    admitted_ids = [m["id"] for m in admitted]
    assert "step-5-pro-20261201" in admitted_ids
    assert "step-5-pro-20261115" not in admitted_ids
    assert "inkling-3-open-20261210" in admitted_ids
    assert "inkling-3-open-20261120" not in admitted_ids
    for m in admitted:
        assert m["is_auto_admitted"] is True
        assert m["model_tier"] in ("frontier", "open-large")
        assert m["id"] not in sync_mod.ALL_CURATED_IDS
        assert m["pricing"]["blended_per_m_usd"] > 0


def test_sync_script_pagination_and_failsoft_offline(tmp_path: Path):
    sync_mod = _load_sync_module()

    # 1. Paginated AA v2 fetch (2 pages)
    pages = _fixture_aa_pages()
    seen_urls: list[str] = []

    def _fake_get_json(url: str, headers=None, timeout=25):
        seen_urls.append(url)
        if "page=1" in url:
            assert headers and headers.get("x-api-key") == "test-aa-key"
            return pages[0]
        if "page=2" in url:
            return pages[1]
        raise AssertionError(f"unexpected url: {url}")

    with patch.object(sync_mod, "_http_get_json", side_effect=_fake_get_json):
        items = sync_mod.fetch_aa_models("test-aa-key")
    assert items and len(items) == 4
    assert len(seen_urls) == 2

    # 2. Fail-soft offline CLI execution with missing API keys & SYNC_SKIP_NETWORK=1
    aihot_file = tmp_path / "ai-leaderboard.json"
    aihot_file.write_text(json.dumps(_fixture_aihot_payload()), encoding="utf-8")
    out_file = tmp_path / "benchmarks" / "live_snapshot.json"

    env = {
        "AIHOT_LEADERBOARD_JSON": str(aihot_file),
        "BENCHMARKS_SNAPSHOT_OUT": str(out_file),
        "SYNC_SKIP_NETWORK": "1",
        "AA_API_KEY": "",
        "OPENROUTER_API_KEY": "",
    }
    with patch.dict(os.environ, env, clear=False):
        rc = sync_mod.main()
    assert rc == 0
    assert out_file.is_file()
    written = json.loads(out_file.read_text(encoding="utf-8"))
    assert written["schema_version"] == 2
    assert written["sources_active"] == ["aihot"]
    assert written["aa_index_version"] is None
    assert "claude-opus-5-6" in written["overrides"]
    assert written["overrides"]["claude-opus-5-6"]["score_source"] == "aihot"

    # 3. Fail-soft when all network calls raise URLError and AIHOT file is missing
    missing_aihot = tmp_path / "missing.json"
    out_file2 = tmp_path / "benchmarks" / "empty_snapshot.json"
    env2 = {
        "AIHOT_LEADERBOARD_JSON": str(missing_aihot),
        "BENCHMARKS_SNAPSHOT_OUT": str(out_file2),
        "SYNC_SKIP_NETWORK": "0",
        "AA_API_KEY": "bad-key",
        "OPENROUTER_API_KEY": "bad-or-key",
    }
    with (
        patch.dict(os.environ, env2, clear=False),
        patch.object(sync_mod, "_http_get_json", side_effect=urllib.error.URLError("offline")),
    ):
        snap2 = sync_mod.run_sync()
    assert snap2["sources_active"] == []
    assert snap2["overrides"] == {}
    assert snap2["auto_admitted"] == []
    assert out_file2.is_file()


@asynccontextmanager
async def _isolated_live_benchmarks_app(tmp_path: Path):
    db_file = tmp_path / "live_sync_test.db"
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    session_maker = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False, autocommit=False, autoflush=False
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    test_app = FastAPI()
    test_app.include_router(benchmarks_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()
    try:
        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield client
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_fastapi_live_snapshot_merge_etag_mtime_bust_and_corrupt_fallback(tmp_path: Path):
    sync_mod = _load_sync_module()
    snap_file = tmp_path / "live_snapshot.json"

    async def _run():
        async with _isolated_live_benchmarks_app(tmp_path) as client:
            with patch.dict(os.environ, {"BENCHMARKS_LIVE_SNAPSHOT_PATH": str(snap_file)}, clear=False):
                # 1. Baseline (no snapshot file yet)
                r0 = await client.get("/api/v1/benchmarks/matrix")
                assert r0.status_code == 200
                etag0 = r0.headers["etag"]
                d0 = r0.json()
                assert len(d0["models"]) == 36
                assert d0["sync_meta"]["live_snapshot_loaded"] is False
                assert d0["sync_meta"]["aa_enabled"] is False
                assert d0["sync_meta"]["auto_admitted_count"] == 0
                opus0 = next(m for m in d0["models"] if m["id"] == "claude-opus-5-6")
                assert opus0["scores"]["overall"] == 78.5
                assert opus0["score_source"] == "baseline-calibrated"

                # 2. Write fused live_snapshot.json -> cache & ETag bust immediately!
                aa_items = [row for p in _fixture_aa_pages() for row in p["data"]]
                snap1 = sync_mod.build_snapshot(
                    aihot_payload=_fixture_aihot_payload(),
                    openrouter_models_payload=_fixture_openrouter_models(),
                    openrouter_benchmarks_payload=_fixture_openrouter_benchmarks(),
                    aa_items=aa_items,
                    synced_at="2026-12-22T02:35:00+00:00",
                )
                sync_mod.write_snapshot_atomic(snap_file, snap1)

                r1 = await client.get("/api/v1/benchmarks/matrix", headers={"If-None-Match": etag0})
                assert r1.status_code == 200, "Writing live_snapshot.json must bust stale ETag!"
                etag1 = r1.headers["etag"]
                assert etag1 != etag0
                d1 = r1.json()
                assert len(d1["models"]) == 36 + 5
                assert d1["sync_meta"]["live_snapshot_loaded"] is True
                assert d1["sync_meta"]["aa_enabled"] is True
                assert d1["sync_meta"]["aa_index_version"] == "5.1"
                assert d1["sync_meta"]["auto_admitted_count"] == 5

                by_id1 = {m["id"]: m for m in d1["models"]}
                assert by_id1["claude-opus-5-6"]["score_source"] == "aa+aihot"
                assert by_id1["claude-opus-5-6"]["output_tps"] == 72.4
                assert by_id1["claude-opus-5-6"]["ttft_ms"] == 1120.0
                assert by_id1["claude-opus-5-6"]["aihot_rank"] == 1
                assert by_id1["step-5-pro-20261201"]["is_auto_admitted"] is True
                assert by_id1["step-5-pro-20261201"]["model_tier"] == "frontier"
                assert by_id1["inkling-3-open-20261210"]["is_auto_admitted"] is True
                assert by_id1["inkling-3-open-20261210"]["model_tier"] == "open-large"

                # Filtered open/closed preserve sync_meta & include auto-admitted models
                r_open = await client.get("/api/v1/benchmarks/matrix?license=open")
                assert r_open.status_code == 200
                d_open = r_open.json()
                assert d_open["sync_meta"]["live_snapshot_loaded"] is True
                assert any(m["id"] == "inkling-3-open-20261210" for m in d_open["models"])

                # Warm 304 with etag1 works
                r1_304 = await client.get("/api/v1/benchmarks/matrix", headers={"If-None-Match": etag1})
                assert r1_304.status_code == 304

                # 3. Update snapshot with new score & bumped mtime_ns -> ETag rotates again immediately
                snap1["overrides"]["claude-opus-5-6"]["scores"]["overall"] = 81.9
                snap1["synced_at"] = "2026-12-22T03:00:00+00:00"
                sync_mod.write_snapshot_atomic(snap_file, snap1)
                st = os.stat(snap_file)
                os.utime(snap_file, ns=(st.st_atime_ns, st.st_mtime_ns + 5_000_000_000))

                r2 = await client.get("/api/v1/benchmarks/matrix", headers={"If-None-Match": etag1})
                assert r2.status_code == 200
                etag2 = r2.headers["etag"]
                assert etag2 != etag1
                by_id2 = {m["id"]: m for m in r2.json()["models"]}
                assert by_id2["claude-opus-5-6"]["scores"]["overall"] == 81.9

                # 4. Corrupt JSON fails soft to 36 baseline models (no 500!)
                snap_file.write_text("{corrupt-json", encoding="utf-8")
                st2 = os.stat(snap_file)
                os.utime(snap_file, ns=(st2.st_atime_ns, st2.st_mtime_ns + 5_000_000_000))
                r3 = await client.get("/api/v1/benchmarks/matrix")
                assert r3.status_code == 200
                d3 = r3.json()
                assert len(d3["models"]) == 36
                assert d3["sync_meta"]["live_snapshot_loaded"] is False

    asyncio.run(_run())


def test_security_and_deploy_invariants():
    # 1. benchmarks.py must perform ZERO outbound HTTP (no urllib/httpx/requests/aiohttp)
    bench_src = (BACKEND_DIR / "app" / "api" / "v1" / "benchmarks.py").read_text(encoding="utf-8")
    bench_tree = ast.parse(bench_src)
    bench_imports: set[str] = set()
    for node in ast.walk(bench_tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                bench_imports.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            bench_imports.add(node.module.split(".")[0])
    for forbidden in ("urllib", "httpx", "requests", "aiohttp"):
        assert forbidden not in bench_imports, f"benchmarks.py must not import {forbidden}"

    # 2. scripts/sync_benchmarks_snapshot.py must be stdlib-only
    sync_src = (REPO_ROOT / "scripts" / "sync_benchmarks_snapshot.py").read_text(encoding="utf-8")
    sync_tree = ast.parse(sync_src)
    allowed_stdlib = {
        "__future__",
        "datetime",
        "gzip",
        "json",
        "os",
        "pathlib",
        "re",
        "sys",
        "typing",
        "urllib",
    }
    for node in ast.walk(sync_tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert alias.name.split(".")[0] in allowed_stdlib
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert node.module.split(".")[0] in allowed_stdlib

    # 3. deploy_backend.sh syncs sync_benchmarks_snapshot.py, creates benchmarks dir,
    #    and NEVER passes AA_API_KEY or OPENROUTER_API_KEY to SB_ENVF
    deploy_src = (REPO_ROOT / "scripts" / "ci" / "deploy_backend.sh").read_text(encoding="utf-8")
    assert "/data/blog/data/benchmarks" in deploy_src
    assert "sync_benchmarks_snapshot.py" in deploy_src
    assert "AA_API_KEY" not in deploy_src
    assert "OPENROUTER_API_KEY" not in deploy_src


def test_cross_source_aa_calibration_scale_and_subscores():
    """Regression (#488): AA v5.1 (~20-65) must calibrate linearly onto AIHOT (~58-78) scale
    without dragging down AA-scored models, while keeping raw aa_intelligence_index intact."""
    sync_mod = _load_sync_module()

    aihot_payload = {
        "updatedAt": "2026-12-22T03:00:00Z",
        "boards": [
            {
                "key": "overall",
                "entries": [
                    {"slug": "gpt-6-3-astra", "rank": 1, "score": 77.8},
                    {"slug": "claude-fable-5-2", "rank": 2, "score": 77.2},
                    {"slug": "deepseek-v4-1-flash", "rank": 5, "score": 69.0},
                    {"slug": "deepseek-v4-pro", "rank": 7, "score": 66.0},
                    {"slug": "gemma-4-31b", "rank": 15, "score": 59.0},
                ],
            }
        ],
        "models": {
            "gpt-6-3-astra": {"name": "GPT-6.3 Astra", "provider": "OpenAI"},
            "claude-fable-5-2": {"name": "Claude Fable 5.2", "provider": "Anthropic"},
            "deepseek-v4-1-flash": {
                "name": "DeepSeek-V4.1-Flash",
                "provider": "DeepSeek",
                "access": {"weightsUrl": "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash"},
            },
            "deepseek-v4-pro": {
                "name": "DeepSeek-V4-Pro",
                "provider": "DeepSeek",
                "access": {"weightsUrl": "https://huggingface.co/deepseek-ai/DeepSeek-V4-Pro"},
            },
            "gemma-4-31b": {
                "name": "Gemma-4-31B",
                "provider": "Google",
                "access": {"weightsUrl": "https://huggingface.co/google/gemma-4-31b"},
            },
        },
    }

    aa_items = [
        # AA-only frontier & edge models
        {
            "slug": "claude-opus-5-6",
            "name": "Claude Opus 5.6",
            "evaluations": {
                "artificial_analysis_intelligence_index": 65.0,
                "artificial_analysis_coding_index": 70.0,
            },
            "performance_v3": {"mean_output_tokens_per_second": 127.0},
        },
        {
            "slug": "claude-sonnet-5-6",
            "name": "Claude Sonnet 5.6",
            "evaluations": {"artificial_analysis_intelligence_index": 59.0},
        },
        {
            "slug": "qwen4-35b-a3b",
            "name": "Qwen4-35B-A3B",
            "evaluations": {"artificial_analysis_intelligence_index": 24.0},
            "performance_v3": {"mean_output_tokens_per_second": 101.0},
        },
        # Overlap models with AIHOT (4 pairs >= 3 -> OLS fit)
        {
            "slug": "gpt-6-3-astra",
            "name": "GPT-6.3 Astra",
            "evaluations": {"artificial_analysis_intelligence_index": 61.0},
        },
        {
            "slug": "claude-fable-5-2",
            "name": "Claude Fable 5.2",
            "evaluations": {"artificial_analysis_intelligence_index": 62.0},
        },
        {
            "slug": "deepseek-v4-1-flash",
            "name": "DeepSeek-V4.1-Flash",
            "evaluations": {"artificial_analysis_intelligence_index": 38.0},
        },
        {
            "slug": "gemma-4-31b",
            "name": "Gemma-4-31B",
            "evaluations": {"artificial_analysis_intelligence_index": 20.0},
        },
    ]

    or_bench = {
        "as_of": "2026-12-22T03:00:00Z",
        "data": [
            {
                "source": "artificial-analysis",
                "model_id": "anthropic/claude-opus-5.6",
                "coding_agent_index": 70.0,
                "engineering_index": 68.0,
            }
        ],
    }

    snap = sync_mod.build_snapshot(
        aihot_payload=aihot_payload,
        openrouter_benchmarks_payload=or_bench,
        aa_items=aa_items,
        synced_at="2026-12-22T03:20:00+00:00",
    )
    ov = snap["overrides"]

    # 1. AA-only Claude Opus 5.6 (aa=65) calibrates ABOVE GPT-6.3 Astra (aihot=77.8, aa=61)
    opus = ov["claude-opus-5-6"]
    astra = ov["gpt-6-3-astra"]
    assert opus["aa_intelligence_index"] == 65.0
    assert opus["scores"]["overall"] > astra["scores"]["overall"]
    assert opus["scores"]["overall"] >= 78.5
    # Sub-scores derived around overall using coding_agent_index / engineering_index deltas
    assert opus["scores"]["coding"] > opus["scores"]["overall"]
    assert opus["scores"]["agent_tooling"] > opus["scores"]["overall"]
    assert opus["scores"]["math_reasoning"] == opus["scores"]["overall"]

    # 2. AA-only Claude Sonnet 5.6 (aa=59) calibrates cleanly around ~76+
    sonnet = ov["claude-sonnet-5-6"]
    assert sonnet["aa_intelligence_index"] == 59.0
    assert 75.5 <= sonnet["scores"]["overall"] <= 77.5

    # 3. DeepSeek-V4.1 Flash (aihot=69.0, aa=38) stays ~68-69 (NOT dragged down to 52) & beats V4 Pro (66.0)
    ds_flash = ov["deepseek-v4-1-flash"]
    ds_pro = ov["deepseek-v4-pro"]
    assert ds_flash["aa_intelligence_index"] == 38.0
    assert 68.0 <= ds_flash["scores"]["overall"] <= 69.5
    assert ds_flash["scores"]["overall"] > ds_pro["scores"]["overall"]

    # 4. AA-only Qwen4-35B-A3B (aa=24) calibrates to ~60-62 while keeping raw aa_intelligence_index == 24
    qwen_edge = ov["qwen4-35b-a3b"]
    assert qwen_edge["aa_intelligence_index"] == 24.0
    assert 60.0 <= qwen_edge["scores"]["overall"] <= 62.5
    assert qwen_edge["scores"]["coding"] == qwen_edge["scores"]["overall"]
    assert qwen_edge["scores"]["math_reasoning"] == qwen_edge["scores"]["overall"]
    assert qwen_edge["scores"]["agent_tooling"] == qwen_edge["scores"]["overall"]

    # 5. Fallback (< 3 pairs) & clamping guardrails
    fb_slope, fb_intercept, fb_n = sync_mod.fit_aa_calibration(
        {"gpt-6-3-astra": {"scores": {"overall": 77.8}}},
        {"gpt-6-3-astra": {"aa_intelligence_index": 61.0}},
    )
    assert (fb_slope, fb_intercept, fb_n) == (0.42, 51.5, 1)
    assert sync_mod.calibrate_aa_score(-100.0, 0.42, 51.5) == 40.0
    assert sync_mod.calibrate_aa_score(200.0, 0.42, 51.5) == 95.0


def test_auto_admit_skips_older_curated_siblings_and_admits_distinct_rising_models():
    """Regression (#488): older point releases of curated major lines (gpt-6-astra, claude-fable-5-1,
    gpt-6-1-sol, claude-opus-5, claude-sonnet-5) must NOT be auto-admitted, while distinct rising
    models (muse-wonder, muse-ember-1-1, subq-savant-1-5, grok-4-7, gpt-7) ARE admitted."""
    sync_mod = _load_sync_module()

    # Family key equivalence assertions
    assert sync_mod.base_family_dedup_key("gpt-6-astra") == "gpt-6-astra"
    assert sync_mod.base_family_dedup_key("gpt-6-2-astra") == "gpt-6-astra"
    assert sync_mod.base_family_dedup_key("gpt-6-3-astra") == "gpt-6-astra"
    assert sync_mod.base_family_dedup_key("claude-fable-5-1") == "claude-fable-5"
    assert sync_mod.base_family_dedup_key("claude-fable-5-2") == "claude-fable-5"
    assert sync_mod.base_family_dedup_key("gpt-6-1-sol") == "gpt-6-sol"
    assert sync_mod.base_family_dedup_key("gpt-6-2-sol") == "gpt-6-sol"
    assert sync_mod.base_family_dedup_key("claude-opus-5") == "claude-opus-5"
    assert sync_mod.base_family_dedup_key("claude-opus-5-5") == "claude-opus-5"
    assert sync_mod.base_family_dedup_key("claude-opus-5-6") == "claude-opus-5"
    assert sync_mod.base_family_dedup_key("claude-sonnet-5") == "claude-sonnet-5"
    assert sync_mod.base_family_dedup_key("claude-sonnet-5-5") == "claude-sonnet-5"
    assert sync_mod.base_family_dedup_key("claude-sonnet-5-6") == "claude-sonnet-5"
    # Distinct lines keep distinct keys
    assert sync_mod.base_family_dedup_key("muse-wonder") == "muse-wonder"
    assert sync_mod.base_family_dedup_key("muse-ember-1-1") == "muse-ember-1"
    assert sync_mod.base_family_dedup_key("subq-savant-1-5") == "subq-savant-1"
    assert sync_mod.base_family_dedup_key("grok-4-7") == "grok-4"
    assert sync_mod.base_family_dedup_key("gpt-7") == "gpt-7"
    assert sync_mod.base_family_dedup_key("claude-6") == "claude-6"
    assert sync_mod.base_family_dedup_key("qwen5") == "qwen5"

    aihot_payload = {
        "updatedAt": "2026-12-22T03:00:00Z",
        "boards": [
            {
                "key": "overall",
                "entries": [
                    {"slug": "gpt-6-3-astra", "rank": 1, "score": 77.8},
                    {"slug": "claude-fable-5-2", "rank": 2, "score": 77.2},
                    # Older point-release siblings of curated lines (MUST BE SKIPPED)
                    {"slug": "gpt-6-astra", "rank": 3, "score": 72.1},
                    {"slug": "claude-fable-5-1", "rank": 4, "score": 71.5},
                    {"slug": "gpt-6-1-sol", "rank": 5, "score": 71.0},
                    {"slug": "claude-opus-5", "rank": 6, "score": 70.5},
                    {"slug": "claude-sonnet-5", "rank": 7, "score": 70.0},
                    # Distinct rising models (MUST BE ADMITTED: closed via Top 10 + open via Open Top 5)
                    {"slug": "muse-wonder", "rank": 8, "score": 69.8},
                    {"slug": "grok-4-7", "rank": 9, "score": 69.4},
                    {"slug": "gpt-7-preview", "rank": 10, "score": 69.0},
                    {"slug": "muse-ember-1-1", "rank": 11, "score": 68.5},
                    {"slug": "subq-savant-1-5", "rank": 12, "score": 68.0},
                ],
            }
        ],
        "models": {
            "gpt-6-3-astra": {"name": "GPT-6.3 Astra", "provider": "OpenAI"},
            "claude-fable-5-2": {"name": "Claude Fable 5.2", "provider": "Anthropic"},
            "gpt-6-astra": {"name": "GPT-6 Astra", "provider": "OpenAI"},
            "claude-fable-5-1": {"name": "Claude Fable 5.1", "provider": "Anthropic"},
            "gpt-6-1-sol": {"name": "GPT-6.1 Sol", "provider": "OpenAI"},
            "claude-opus-5": {"name": "Claude Opus 5", "provider": "Anthropic"},
            "claude-sonnet-5": {"name": "Claude Sonnet 5", "provider": "Anthropic"},
            "muse-wonder": {
                "name": "Muse Wonder",
                "provider": "OpenMuse",
                "access": {"weightsUrl": "https://huggingface.co/openmuse/muse-wonder"},
            },
            "grok-4-7": {"name": "Grok 4.7", "provider": "xAI"},
            "gpt-7-preview": {"name": "GPT-7 Preview", "provider": "OpenAI"},
            "muse-ember-1-1": {
                "name": "Muse Ember 1.1",
                "provider": "OpenMuse",
                "access": {"weightsUrl": "https://huggingface.co/openmuse/muse-ember-1-1"},
            },
            "subq-savant-1-5": {
                "name": "SubQ Savant 1.5",
                "provider": "SubQ",
                "access": {"weightsUrl": "https://huggingface.co/subq/savant-1-5"},
            },
        },
    }

    snap = sync_mod.build_snapshot(
        aihot_payload=aihot_payload,
        synced_at="2026-12-22T03:20:00+00:00",
    )
    admitted_ids = [m["id"] for m in snap["auto_admitted"]]

    for forbidden in (
        "gpt-6-astra",
        "claude-fable-5-1",
        "gpt-6-1-sol",
        "claude-opus-5",
        "claude-sonnet-5",
    ):
        assert forbidden not in admitted_ids

    assert admitted_ids == [
        "muse-wonder",
        "grok-4-7",
        "gpt-7-preview",
        "muse-ember-1-1",
        "subq-savant-1-5",
    ]
