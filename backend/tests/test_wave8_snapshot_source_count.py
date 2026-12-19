"""Wave 8 Backend Verification Suite:
1. Root-cause fix for homepage hotspot cards showing `来源 0` (#103):
   - Reproduces ORM `noload(HotTopic.sources)` identity-map poisoning during
     `refresh_static_hotspot_metadata` -> `materialize_global_snapshots` and verifies
     `home-bootstrap.json` and single-item static JSON always emit true `source_count` (>0).
   - Verifies `/api/v1/stats/home-bootstrap` & `build_home_bootstrap_payload` fall back to a
     single `GROUP BY topic_id` aggregation over `hot_topic_sources`.
2. Root-cause fix in `hotspot_pipeline/graph.py` `publish()` (create & in-place update):
   - Collects sanitized HTTP(S) references (including `## 参考资料` fallback), persists
     `HotTopicSource`, expires ORM relation cache before materialization, and writes true
     `source_count` into materialized detail & `home-bootstrap.json`.
3. Standalone CLI mapper fix (#101):
   - Spawns a fresh subprocess running `python -m app.services.prerender_service --refresh-hotspot-metadata`
     without pre-importing `app.main`, verifying exit code 0, zero SQLAlchemy mapper errors,
     and refreshed `home-bootstrap.json` with accurate `source_count`.
4. Modular extraction of `chat_lab_service.py` from `chat.py`:
   - Verifies 100% physical read-only contract (zero DB write patterns) and helper correctness.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import os
import subprocess
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.v1 import stats as stats_api
from app.core.database import Base, get_db
from app.core.redis import local_cache
from app.main import app
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicSource
from app.services import chat_lab_service, prerender_service
from app.services.hotspot_pipeline import graph as pipeline_graph


@asynccontextmanager
async def _isolated_db(tmp_path: Path, name: str = "wave8.db"):
    db_file = tmp_path / name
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

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    prev_sag2 = os.environ.get("SAG2_DISABLE_AUTO_SYNC")
    prev_py = os.environ.get("PRERENDER_FORCE_PYTHON")
    os.environ["SAG2_DISABLE_AUTO_SYNC"] = "1"
    os.environ["PRERENDER_FORCE_PYTHON"] = "1"
    app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            yield {"session_maker": session_maker, "client": client, "db_file": db_file}
    finally:
        local_cache.clear()
        app.dependency_overrides.clear()
        if prev_sag2 is None:
            os.environ.pop("SAG2_DISABLE_AUTO_SYNC", None)
        else:
            os.environ["SAG2_DISABLE_AUTO_SYNC"] = prev_sag2
        if prev_py is None:
            os.environ.pop("PRERENDER_FORCE_PYTHON", None)
        else:
            os.environ["PRERENDER_FORCE_PYTHON"] = prev_py
        await engine.dispose()


def _seed_sources(topic_id: int, count: int) -> List[HotTopicSource]:
    domains = [
        ("arXiv", "arxiv.org", "https://arxiv.org/abs/2612.01370"),
        ("GitHub Repo", "github.com", "https://github.com/example/fwem"),
        ("HuggingFace Paper", "huggingface.co", "https://huggingface.co/papers/2612.01370"),
        ("OpenAI Blog", "openai.com", "https://openai.com/research/fwem"),
        ("DeepSeek Notes", "deepseek.com", "https://deepseek.com/notes/fwem"),
        ("PyTorch Docs", "pytorch.org", "https://pytorch.org/docs/stable/attention.html"),
    ]
    rows: List[HotTopicSource] = []
    for idx in range(count):
        name, dom, base_url = domains[idx % len(domains)]
        rows.append(
            HotTopicSource(
                topic_id=topic_id,
                source_type="manual",
                source_name=f"{name} #{idx + 1}",
                source_domain=dom,
                source_url=f"{base_url}?ref={idx + 1}",
                original_title=f"Source {idx + 1}",
                quality_score=90.0,
            )
        )
    return rows


def test_refresh_metadata_and_global_snapshot_never_emit_zero_source_count(tmp_path: Path):
    """复现 #103：同 session 先 noload(HotTopic.sources) 再刷 home-bootstrap.json 时，绝不再输出 source_count=0。"""

    async def _run():
        static_dir = tmp_path / "static-cache"
        async with _isolated_db(tmp_path, "wave8_snapshot.db") as env:
            sm = env["session_maker"]
            now = datetime.now(timezone.utc)

            async with sm() as db:
                fwem = HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="FWEM 外置快权重记忆架构拆解",
                    slug="fwem-fast-weight-memory",
                    summary="系统解析外置快权重记忆在超长上下文中的召回机制。",
                    analysis_md="## 核心机制\nFWEM 使用快权重槽位召回被挤出窗口的 token。",
                    key_points_json={"points": ["快权重外置槽位", "恒定显存开销"]},
                    heat_score=96.5,
                    review_score=94,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="记忆架构",
                    published_at=now,
                    created_at=now,
                )
                peer = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="PagedAttention 与 MLA 联合显存调度",
                    slug="paged-attention-mla",
                    summary="对比分页注意力与低秩潜空间压缩。",
                    analysis_md="## 调度分析\n结合块表与潜向量压缩。",
                    key_points_json={"points": ["KV 分页零碎片"]},
                    heat_score=92.0,
                    review_score=91,
                    status="published",
                    primary_category="AI基础设施",
                    topic_tag="推理优化",
                    published_at=now - timedelta(hours=3),
                    created_at=now - timedelta(hours=3),
                )
                db.add_all([fwem, peer])
                await db.flush()

                db.add_all(_seed_sources(fwem.id, 5))
                db.add_all(_seed_sources(peer.id, 3))
                db.add(
                    HotTopicBody(
                        topic_id=peer.id,
                        analysis_md=peer.analysis_md,
                        rendered_html="<h2>调度分析</h2><p>结合块表与潜向量压缩。</p>",
                        toc_json="[]",
                        content_hash="peerhash",
                    )
                )
                await db.commit()

                # 伪造一份陈旧且 source_count=0 的静态详情 JSON（模拟线上陈旧缓存）
                fwem_json = static_dir / "content" / "hotspots" / f"{fwem.id}.json"
                prerender_service.atomic_write_with_gzip(
                    fwem_json,
                    json.dumps(
                        {
                            "id": fwem.id,
                            "title": fwem.title,
                            "slug": fwem.slug,
                            "rendered_html": "<h2>核心机制</h2><p>FWEM</p>",
                            "toc": [],
                            "source_count": 0,
                            "sources": [],
                        },
                        ensure_ascii=False,
                    ).encode("utf-8"),
                )

                # 在同一个 session 里执行 refresh_static_hotspot_metadata（内部对 HotTopic.sources 用 noload）
                # 并顺带调用 materialize_global_snapshots 刷新 home-bootstrap.json
                summary = await prerender_service.refresh_static_hotspot_metadata(
                    db,
                    materialize_dir=static_dir,
                    refresh_globals=True,
                )
                assert summary["errors"] == 0
                assert summary["globals_refreshed"] is True

                # 1. 单篇陈旧静态 JSON 的 source_count 必须被 GROUP BY 自愈为 5
                fwem_detail = json.loads(fwem_json.read_text(encoding="utf-8"))
                assert fwem_detail["source_count"] == 5

                # 2. home-bootstrap.json 及其 .gz 中，两篇热点的 source_count / domains / types 全量准确，绝不为 0
                hb_path = static_dir / "data" / "home-bootstrap.json"
                hb_gz_path = static_dir / "data" / "home-bootstrap.json.gz"
                assert hb_path.is_file() and hb_gz_path.is_file()

                hb_data = json.loads(hb_path.read_text(encoding="utf-8"))
                hb_gz_data = json.loads(gzip.decompress(hb_gz_path.read_bytes()).decode("utf-8"))
                assert hb_data == hb_gz_data

                by_id = {item["id"]: item for item in hb_data["hotspots"]}
                assert by_id[fwem.id]["source_count"] == 5
                assert by_id[fwem.id]["review_score"] == 94
                assert "arxiv.org" in by_id[fwem.id]["source_domains"]
                assert "arxiv" in by_id[fwem.id]["source_types"]
                assert by_id[peer.id]["source_count"] == 3

    asyncio.run(_run())


def test_stats_home_bootstrap_aggregates_real_source_counts_via_group_by(tmp_path: Path):
    """验证 /api/v1/stats/home-bootstrap 与 build_home_bootstrap_payload 在 ORM sources 漂移为空时仍返回真实条数。"""

    async def _run():
        async with _isolated_db(tmp_path, "wave8_stats_bootstrap.db") as env:
            sm = env["session_maker"]
            client: AsyncClient = env["client"]
            now = datetime.now(timezone.utc)

            async with sm() as db:
                t1 = HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="DeepSeek 稀疏注意力长上下文压测",
                    slug="deepseek-sparse-attn-bench",
                    summary="长上下文吞吐与显存分析。",
                    analysis_md="# 分析",
                    heat_score=95.0,
                    review_score=93,
                    status="published",
                    primary_category="AI模型",
                    published_at=now,
                    created_at=now,
                )
                db.add(t1)
                await db.flush()
                db.add_all(_seed_sources(t1.id, 6))
                await db.commit()
                t1_id = t1.id

            # A. 正常 HTTP 接口返回真实 source_count=6
            resp = await client.get("/api/v1/stats/home-bootstrap")
            assert resp.status_code == 200, resp.text
            hotspots = resp.json()["hotspots"]
            assert len(hotspots) == 1
            assert hotspots[0]["id"] == t1_id
            assert hotspots[0]["source_count"] == 6

            # B. 模拟 list_hot_topics 返回的 ORM 对象 sources 被污染为空 []，验证 GROUP BY 子查询精准兜底为 6
            async with sm() as db:
                stale_item = (await db.execute(select(HotTopic).where(HotTopic.id == t1_id))).scalar_one()
                stale_item.__dict__["sources"] = []

                async def _fake_list_hot_topics(**_kwargs):
                    return [stale_item], 1

                with patch.object(stats_api, "list_hot_topics", side_effect=_fake_list_hot_topics):
                    payload = await stats_api.build_home_bootstrap_payload(db)

                assert payload["hotspots"][0]["id"] == t1_id
                assert payload["hotspots"][0]["source_count"] == 6

    asyncio.run(_run())


def test_hotspot_pipeline_publish_syncs_sources_and_materialized_count(tmp_path: Path):
    """验证 hotspot_pipeline/graph.py publish() 新建与原地更新均同步写入信源并杜绝物化后 source_count=0。"""

    async def _run():
        static_dir = tmp_path / "pipeline-static"
        async with _isolated_db(tmp_path, "wave8_pipeline_publish.db") as env:
            sm = env["session_maker"]

            draft_create = """---
title: "FlashAttention-4 流水线重排"
slug: "flash-attention-4-pipeline"
summary: "拆解异步张量核心与共享内存双缓冲流水线。"
topic_date: "2026-12-19"
primary_category: "AI基础设施"
tags:
  - "FlashAttention"
  - "CUDA"
---

## 核心机制
异步搬运与 MMA 重叠执行。

## 参考资料
- [arXiv 论文](https://arxiv.org/abs/2612.09901)
- [官方仓库](https://github.com/Dao-AILab/flash-attention)
- [技术博客](https://tridao.me/blog/2026/fa4)
- [CUDA 文档](https://docs.nvidia.com/cuda/)
- [非法合成链接](curriculum://internal/lesson-1)
"""

            state_create: Dict[str, Any] = {
                "topic": "FlashAttention-4 流水线重排",
                "primary_category": "AI基础设施",
                "topic_tag": "算子优化",
                "sources": [],  # 故意留空，验证正文 ## 参考资料 兜底提取 + 非法协议过滤
                "draft_md": draft_create,
                "review_score": 92,
                "plan": {},
            }

            prev_mat_dir = os.environ.get("MATERIALIZE_DIR")
            os.environ["MATERIALIZE_DIR"] = str(static_dir)
            try:
                with patch.object(pipeline_graph, "async_session_maker", sm), patch.object(
                    pipeline_graph, "_archive_published_queue_files", return_value=None
                ):
                    pipeline_graph.RUN_CTX.clear()
                    res_create = await pipeline_graph.publish(state_create)

                assert not res_create.get("failed_reason"), res_create
                created_id = int(res_create["hotspot_id"])

                # 校验数据库中写入了 4 条合法信源（curriculum:// 已被过滤）
                async with sm() as db:
                    srcs = (
                        await db.execute(select(HotTopicSource).where(HotTopicSource.topic_id == created_id))
                    ).scalars().all()
                    assert len(srcs) == 4
                    assert all(s.source_url.startswith("https://") for s in srcs)

                # 校验发布期立即物化的静态详情与 home-bootstrap.json 均为 source_count == 4
                detail_data = json.loads(
                    (static_dir / "content" / "hotspots" / f"{created_id}.json").read_text(encoding="utf-8")
                )
                hb_data = json.loads((static_dir / "data" / "home-bootstrap.json").read_text(encoding="utf-8"))
                assert detail_data["source_count"] == 4
                assert hb_data["hotspots"][0]["id"] == created_id
                assert hb_data["hotspots"][0]["source_count"] == 4

                # 原地更新分支：信源扩充至 6 条，验证 expire + 重物化后同步更新为 6
                state_update: Dict[str, Any] = {
                    **state_create,
                    "sources": [
                        {"name": f"Ref {i}", "url": f"https://example.org/paper-{i}"}
                        for i in range(1, 7)
                    ],
                }
                with patch.object(pipeline_graph, "async_session_maker", sm), patch.object(
                    pipeline_graph, "_archive_published_queue_files", return_value=None
                ):
                    token = pipeline_graph.RUN_CTX.set_task_ctx({"target_hotspot_id": created_id})
                    try:
                        res_update = await pipeline_graph.publish(state_update)
                    finally:
                        pipeline_graph.RUN_CTX.reset_task_ctx(token)

                assert not res_update.get("failed_reason"), res_update
                detail_after = json.loads(
                    (static_dir / "content" / "hotspots" / f"{created_id}.json").read_text(encoding="utf-8")
                )
                hb_after = json.loads((static_dir / "data" / "home-bootstrap.json").read_text(encoding="utf-8"))
                assert detail_after["source_count"] == 6
                assert hb_after["hotspots"][0]["source_count"] == 6
            finally:
                pipeline_graph.RUN_CTX.clear()
                if prev_mat_dir is None:
                    os.environ.pop("MATERIALIZE_DIR", None)
                else:
                    os.environ["MATERIALIZE_DIR"] = prev_mat_dir

    asyncio.run(_run())


def test_prerender_cli_standalone_subprocess_zero_mapper_error(tmp_path: Path):
    """复现并验证 #101：独立冷进程执行 `python -m app.services.prerender_service --refresh-hotspot-metadata` 零 Mapper 报错并刷新 home-bootstrap.json。"""
    db_file = tmp_path / "wave8_cli_standalone.db"
    static_dir = tmp_path / "cli-static"

    async def _seed():
        engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", connect_args={"check_same_thread": False})
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        sm = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        async with sm() as db:
            now = datetime.now(timezone.utc)
            ht = HotTopic(
                topic_date=date(2026, 12, 19),
                title="独立 CLI Mapper 自愈验证热点",
                slug="cli-mapper-selfheal-check",
                summary="验证独立 CLI 启动不再因 Prompt 等模型未导入而抛 Mapper 异常。",
                analysis_md="## 机制\n测试正文。",
                key_points_json={"points": ["独立 CLI 零报错"]},
                heat_score=93.0,
                review_score=92,
                status="published",
                primary_category="AI模型",
                topic_tag="系统工程",
                published_at=now,
                created_at=now,
            )
            db.add(ht)
            await db.flush()
            db.add_all(_seed_sources(ht.id, 4))
            db.add(
                HotTopicBody(
                    topic_id=ht.id,
                    analysis_md=ht.analysis_md,
                    rendered_html="<h2>机制</h2><p>测试正文。</p>",
                    toc_json="[]",
                    content_hash="clihash",
                )
            )
            await db.commit()
            ht_id = ht.id
        await engine.dispose()
        return ht_id

    ht_id = asyncio.run(_seed())

    env = os.environ.copy()
    env["DB_TYPE"] = "sqlite"
    env["DB_PATH"] = str(db_file)
    env["PRERENDER_FORCE_PYTHON"] = "1"
    env["SAG2_DISABLE_AUTO_SYNC"] = "1"

    proc = subprocess.run(
        [
            sys.executable,
            "-m",
            "app.services.prerender_service",
            "--refresh-hotspot-metadata",
            "--materialize-dir",
            str(static_dir),
        ],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert proc.returncode == 0, f"CLI failed (rc={proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
    assert "failed to locate a name" not in proc.stderr.lower()

    summary = json.loads(proc.stdout.strip().splitlines()[-1])
    assert summary["errors"] == 0
    assert summary["total_checked"] == 1
    assert summary["created_from_bodies"] == 1
    assert summary["globals_refreshed"] is True

    hb = json.loads((static_dir / "data" / "home-bootstrap.json").read_text(encoding="utf-8"))
    assert len(hb["hotspots"]) == 1
    assert hb["hotspots"][0]["id"] == ht_id
    assert hb["hotspots"][0]["source_count"] == 4


def test_chat_lab_service_is_physically_readonly_and_chat_router_slimmed():
    """验证 chat_lab_service.py 100% 物理只读与核心纯函数正确性，以及 chat.py 瘦身到位。"""
    service_path = BACKEND_DIR / "app" / "services" / "chat_lab_service.py"
    chat_router_path = BACKEND_DIR / "app" / "api" / "v1" / "chat.py"

    service_src = service_path.read_text(encoding="utf-8")
    for forbidden in ("db.add(", "db.delete(", "db.commit(", "INSERT INTO", "UPDATE ", "DELETE FROM"):
        assert forbidden not in service_src, f"chat_lab_service.py 出现禁止写库片段: {forbidden}"

    # 瘦身验证：chat.py 原为 1,700 行，抽离后应显著低于 1,400 行
    chat_lines = chat_router_path.read_text(encoding="utf-8").splitlines()
    assert len(chat_lines) < 1400, f"chat.py 瘦身不足，当前仍有 {len(chat_lines)} 行"

    # 纯函数行为验证
    rendered = chat_lab_service.apply_prompt_variables(
        "分析 【主题】 的 {{metric}}，参考 [链接](https://example.com) 与 [tag]。",
        {"主题": "KV-Cache", "metric": "吞吐量", "tag": "FP8"},
    )
    assert "分析 KV-Cache 的 吞吐量" in rendered
    assert "[链接](https://example.com)" in rendered
    assert "与 FP8。" in rendered

    msgs, meta = chat_lab_service.build_paper_critic_payload(
        lens="mechanism",
        source_text="Sparse block attention cuts HBM bandwidth.",
        source_title="FlashSparse",
        source_type="paste",
        truncated=False,
    )
    assert len(msgs) == 2
    assert msgs[0]["role"] == "system"
    assert "隐含数学假设" in msgs[0]["content"]
    assert meta["readonly"] is True
    assert meta["lens"] == "mechanism"
