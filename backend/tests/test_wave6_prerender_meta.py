"""Wave 6 Backend Tests: Scheme A Fast Metadata Sync & Knowledge Graph Payload Slimming.

Covers:
1. `prerender_service.materialize_hotspot`:
   - Writes canonical merged `tags` (direct `hot_topic_tags` + `_merged_topic_tags`, drops bare `"AI"`)
   - Writes Wave 3 semantic `related_hotspots` (rejects unrelated same-category legacy `related_ids_json` pollution such as NavTrust under a fast-weight memory paper)
   - Propagates canonical tags into SEO HTML `<meta name="keywords">` & JSON-LD `keywords`
   - Writes canonical hotspot tags in `home-bootstrap.json` global snapshot
2. `prerender_service.refresh_static_hotspot_metadata`:
   - Zero Node/Markdown rendering (asserts `render_markdown_full` is NEVER called)
   - Preserves existing `rendered_html` & `toc` verbatim while refreshing `tags`, `key_points_json`, `related_hotspots`, `series_info`, `comment_count`, `.gz`, and optional SEO HTML
   - Materializes missing static JSON directly from `hot_topic_bodies` without invoking Node
   - Idempotent on repeated runs (`updated == 0`, `unchanged == total_checked`)
3. `GET /api/v1/stats/knowledge-graph` 60%+ payload slimming:
   - Every node & curriculum lesson `summary` trimmed to `<= 88` chars
   - Zero `None` (`null`) values in nodes or curriculum lessons
   - Compact `key_points` (`<= 3` items, each `<= 64` chars)
   - Measures >= 60% uncompressed byte reduction vs pre-Wave-6 full payload on realistic Chinese content
   - Preserves 100% `KnowledgeConstellation.tsx` field & ETag 304 compatibility
"""

from __future__ import annotations

import asyncio
import gzip
import json
import os
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import Base, get_db
from app.core.redis import local_cache
from app.core.security import get_password_hash
from app.main import app
from app.models.article import Article, Tag
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag
from app.models.user import User
from app.services import prerender_service
from app.services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS


@asynccontextmanager
async def isolated_db(tmp_path: Path, name: str = "wave6.db"):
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

    prev_sag2_disable = os.environ.get("SAG2_DISABLE_AUTO_SYNC")
    prev_force_py = os.environ.get("PRERENDER_FORCE_PYTHON")
    os.environ["SAG2_DISABLE_AUTO_SYNC"] = "1"
    os.environ["PRERENDER_FORCE_PYTHON"] = "1"
    app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            yield {"session_maker": session_maker, "client": client}
    finally:
        local_cache.clear()
        app.dependency_overrides.clear()
        if prev_sag2_disable is None:
            os.environ.pop("SAG2_DISABLE_AUTO_SYNC", None)
        else:
            os.environ["SAG2_DISABLE_AUTO_SYNC"] = prev_sag2_disable
        if prev_force_py is None:
            os.environ.pop("PRERENDER_FORCE_PYTHON", None)
        else:
            os.environ["PRERENDER_FORCE_PYTHON"] = prev_force_py
        await engine.dispose()


def test_materialize_and_fast_refresh_hotspot_metadata(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    async def _run():
        static_dir = tmp_path / "static-cache"
        async with isolated_db(tmp_path, "wave6_prerender.db") as env:
            sm = env["session_maker"]
            now = datetime.now(timezone.utc)

            async with sm() as db:
                t_ai = Tag(name="AI", slug="ai")
                t_fwm = Tag(name="快权重记忆", slug="fast-weight-memory")
                t_long = Tag(name="长上下文", slug="long-context")
                t_ttt = Tag(name="Test-Time-Training", slug="ttt")
                t_nav = Tag(name="具身导航", slug="embodied-nav")
                t_robot = Tag(name="机器人导航", slug="robot-nav")
                db.add_all([t_ai, t_fwm, t_long, t_ttt, t_nav, t_robot])
                await db.flush()

                # #17: 无关的导航机器人论文（故意同 primary_category="AI模型"）
                navtrust = HotTopic(
                    topic_date=date(2026, 3, 22),
                    title="NavTrust：当具身导航走进真实世界，机器人为何会被低光扰动击穿",
                    slug="navtrust-embodied-nav",
                    summary="具身导航可信性基准，聚焦低光模糊下的机器人路径规划退化。",
                    analysis_md="# NavTrust\n具身导航评测。",
                    key_points_json={"points": ["RGB-D 低光退化", "导航可信基准"]},
                    heat_score=96.0,
                    review_score=91,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="具身智能",
                    published_at=now - timedelta(days=20),
                    created_at=now - timedelta(days=20),
                )
                # 语义强相关的长上下文快权重记忆论文
                peer_fwm = HotTopic(
                    topic_date=date(2026, 12, 17),
                    title="Titans 与神经快权重记忆：打破 Transformer 长上下文注意力瓶颈",
                    slug="titans-fast-weight-memory",
                    summary="系统拆解神经快权重记忆模块在百万 token 长上下文中的在线更新机制。",
                    analysis_md="# Titans\n神经快权重记忆详解。",
                    key_points_json={"points": ["测试时梯度记忆写入", "线性复杂度长上下文"]},
                    heat_score=94.0,
                    review_score=93,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="记忆架构",
                    published_at=now - timedelta(days=2),
                    created_at=now - timedelta(days=2),
                )
                # 另一篇从 hot_topic_bodies 补齐的缺失静态文件热点
                body_only = HotTopic(
                    topic_date=date(2026, 12, 18),
                    title="Test-Time Training 快权重适配器实战分析",
                    slug="ttt-fast-weight-adapter",
                    summary="剖析 Test-Time-Training 如何在推理期更新快权重记忆参数。",
                    analysis_md="# TTT\n推理期快权重更新。",
                    key_points_json={"points": ["推理期单步梯度更新", "零额外检索延迟"]},
                    heat_score=92.0,
                    review_score=90,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="记忆架构",
                    published_at=now - timedelta(days=1),
                    created_at=now - timedelta(days=1),
                )
                db.add_all([navtrust, peer_fwm, body_only])
                await db.flush()

                # 目标热点（类似 #1370），故意在旧 related_ids_json 中混入无关的 navtrust.id
                target = HotTopic(
                    topic_date=date(2026, 12, 19),
                    title="快权重记忆与长上下文在线学习：Test-Time-Training 新范式拆解",
                    slug="fast-weight-memory-ttt-2026",
                    summary="深入解析快权重记忆网络如何以恒定显存维护超长上下文状态。",
                    analysis_md="## 核心机制\n快权重记忆与长上下文建模。\n![fig](https://cdn.example.com/fwm.png)",
                    key_points_json={"points": ["快权重替代全量 KV Cache", "长上下文外推稳定"], "keywords": ["在线学习"]},
                    heat_score=97.0,
                    review_score=94,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="记忆架构",
                    related_ids_json=json.dumps([navtrust.id, peer_fwm.id]),
                    published_at=now,
                    created_at=now,
                )
                db.add(target)
                await db.flush()

                # 写入 hot_topic_tags 关联表
                db.add_all([
                    HotTopicTag(topic_id=navtrust.id, tag_id=t_nav.id),
                    HotTopicTag(topic_id=navtrust.id, tag_id=t_robot.id),
                    HotTopicTag(topic_id=peer_fwm.id, tag_id=t_fwm.id),
                    HotTopicTag(topic_id=peer_fwm.id, tag_id=t_long.id),
                    HotTopicTag(topic_id=body_only.id, tag_id=t_fwm.id),
                    HotTopicTag(topic_id=body_only.id, tag_id=t_ttt.id),
                    HotTopicTag(topic_id=target.id, tag_id=t_ai.id),
                    HotTopicTag(topic_id=target.id, tag_id=t_fwm.id),
                    HotTopicTag(topic_id=target.id, tag_id=t_long.id),
                    HotTopicTag(topic_id=target.id, tag_id=t_ttt.id),
                ])
                db.add(
                    HotTopicSource(
                        topic_id=target.id,
                        source_type="manual",
                        source_name="arXiv",
                        source_domain="www.arxiv.org",
                        source_url="https://arxiv.org/abs/2612.01370",
                        original_title="Fast Weight Memory",
                        quality_score=95.0,
                    )
                )
                db.add(
                    HotTopicBody(
                        topic_id=body_only.id,
                        analysis_md=body_only.analysis_md,
                        rendered_html="<h1>BODY_TABLE_PRE_RENDERED_HTML</h1>",
                        toc_json=json.dumps([{"id": "ttt", "text": "TTT", "level": 1}]),
                        content_hash="abc123",
                    )
                )
                await db.commit()

                # --- Part 1: materialize_hotspot 写入规范 tags、语义 related_hotspots 与 SEO keywords ---
                await prerender_service.materialize_hotspot(
                    db, target.id, refresh_globals=True, refresh_siblings=False, materialize_dir=static_dir
                )

                target_json = static_dir / "content" / "hotspots" / f"{target.id}.json"
                target_gz = static_dir / "content" / "hotspots" / f"{target.id}.json.gz"
                target_seo = static_dir / "seo" / "hotspots" / f"{target.id}.html"
                assert target_json.is_file()
                assert target_gz.is_file()
                assert target_seo.is_file()

                mat_data = json.loads(target_json.read_text(encoding="utf-8"))
                # 规范 tags 合并了 hot_topic_tags + key_points_json.keywords + topic_tag，并剔除了泛化裸 "AI"
                assert "快权重记忆" in mat_data["tags"]
                assert "长上下文" in mat_data["tags"]
                assert "Test-Time-Training" in mat_data["tags"]
                assert "在线学习" in mat_data["tags"]
                assert "记忆架构" in mat_data["tags"]
                assert "AI" not in mat_data["tags"]

                # 语义关联推荐剔除无关的 NavTrust (#17)，命中同主题快权重论文
                related_ids = [item["id"] for item in mat_data["related_hotspots"]]
                assert peer_fwm.id in related_ids
                assert navtrust.id not in related_ids

                # SEO HTML 壳同步包含 keywords meta 与 JSON-LD keywords
                seo_html = target_seo.read_text(encoding="utf-8")
                assert '<meta name="keywords"' in seo_html
                assert "快权重记忆" in seo_html

                # 全局快照 home-bootstrap.json 中的热点也具备规范 tags
                hb_data = json.loads((static_dir / "data" / "home-bootstrap.json").read_text(encoding="utf-8"))
                hb_target = next(h for h in hb_data["hotspots"] if h["id"] == target.id)
                assert "快权重记忆" in hb_target["tags"]
                assert "AI" not in hb_target["tags"]

                # --- Part 2: 模拟线上陈旧静态 JSON（含旧 NavTrust 污染与缺失标签），测试零 Node 渲染极速刷新 ---
                stale_sentinel_html = "<article><p>SENTINEL_EXISTING_RENDERED_HTML_V1</p></article>"
                stale_payload = {
                    "id": target.id,
                    "title": "旧标题",
                    "slug": target.slug,
                    "summary": "旧摘要",
                    "analysis_md": "",
                    "rendered_html": stale_sentinel_html,
                    "toc": [{"id": "old-toc", "text": "旧目录", "level": 2}],
                    "key_points_json": {"points": ["陈旧要点"]},
                    "tags": ["AI"],
                    "related_hotspots": [
                        {
                            "id": navtrust.id,
                            "title": navtrust.title,
                            "slug": navtrust.slug,
                            "primary_category": "AI模型",
                            "topic_tag": "具身智能",
                        }
                    ],
                }
                prerender_service.atomic_write_with_gzip(
                    target_json, json.dumps(stale_payload, ensure_ascii=False).encode("utf-8")
                )

                # 硬锁：refresh_static_hotspot_metadata 绝对不可触发 render_markdown_full（零 Node 渲染）
                def _forbid_render(*_args, **_kwargs):
                    raise AssertionError("refresh_static_hotspot_metadata must NOT call render_markdown_full")

                monkeypatch.setattr(prerender_service, "render_markdown_full", _forbid_render)

                summary = await prerender_service.refresh_static_hotspot_metadata(
                    db,
                    materialize_dir=static_dir,
                    refresh_seo_html=True,
                    refresh_globals=True,
                )
                assert summary["errors"] == 0
                assert summary["total_checked"] == 4
                assert summary["updated"] == 1  # target updated in-place
                assert summary["created_from_bodies"] == 1  # body_only created from hot_topic_bodies
                assert summary["skipped_missing"] == 2  # navtrust & peer_fwm had neither json nor body
                assert summary["seo_refreshed"] == 2

                # 校验 target 刷新结果：保留原 rendered_html/toc，彻底清洗 tags/key_points_json/related_hotspots
                refreshed = json.loads(target_json.read_text(encoding="utf-8"))
                assert refreshed["rendered_html"] == stale_sentinel_html
                assert refreshed["toc"] == [{"id": "old-toc", "text": "旧目录", "level": 2}]
                assert refreshed["title"] == target.title
                assert "快权重记忆" in refreshed["tags"]
                assert "长上下文" in refreshed["tags"]
                assert "AI" not in refreshed["tags"]
                assert refreshed["key_points_json"]["points"] == ["快权重替代全量 KV Cache", "长上下文外推稳定"]
                refreshed_rel_ids = [item["id"] for item in refreshed["related_hotspots"]]
                assert peer_fwm.id in refreshed_rel_ids
                assert navtrust.id not in refreshed_rel_ids

                # 校验 .gz 预压缩文件与 .json 一致
                gz_decoded = json.loads(gzip.decompress(target_gz.read_bytes()).decode("utf-8"))
                assert gz_decoded == refreshed

                # 校验 body_only 零渲染从 hot_topic_bodies 补齐成功（且全量语义重排命中 target + peer_fwm，排除 navtrust）
                body_only_json = static_dir / "content" / "hotspots" / f"{body_only.id}.json"
                assert body_only_json.is_file()
                bo_data = json.loads(body_only_json.read_text(encoding="utf-8"))
                assert bo_data["rendered_html"] == "<h1>BODY_TABLE_PRE_RENDERED_HTML</h1>"
                assert "Test-Time-Training" in bo_data["tags"]
                bo_rel_ids = [item["id"] for item in bo_data["related_hotspots"]]
                assert target.id in bo_rel_ids
                assert peer_fwm.id in bo_rel_ids
                assert navtrust.id not in bo_rel_ids

                # 再次运行应完全幂等（0 更新，2 unchanged）
                summary_2 = await prerender_service.refresh_static_hotspot_metadata(
                    db,
                    materialize_dir=static_dir,
                    refresh_seo_html=False,
                    refresh_globals=False,
                )
                assert summary_2["updated"] == 0
                assert summary_2["created_from_bodies"] == 0
                assert summary_2["unchanged"] == 2

    asyncio.run(_run())


def test_knowledge_graph_payload_slimming_over_60_percent(tmp_path: Path):
    """验证 /api/v1/stats/knowledge-graph 摘要 <= 88 字、零 null 字段、体积瘦身 >= 60% 且完全兼容前端。"""

    async def _run():
        async with isolated_db(tmp_path, "wave6_kg_slim.db") as env:
            sm = env["session_maker"]
            client: AsyncClient = env["client"]
            now = datetime.now(timezone.utc)

            # 构造接近线上真实长度的 220 字中文摘要与 5 条 150 字关键要点
            long_summary = (
                "本文系统梳理大模型推理与训练基础设施的核心瓶颈，从显存带宽墙、KV Cache 低秩压缩、"
                "算子融合流水线调度到多卡通信拓扑展开深度定量推导，并结合真实生产集群压测数据给出"
                "可落地的架构权衡矩阵与端到端性能调优方案，帮助工程师快速建立完整的系统直觉与排查路径。"
            )
            assert len(long_summary) >= 120
            long_summary_220 = (long_summary * 2)[:220]

            long_key_points = [
                f"核心工程洞察第 {k} 点：深入分析多头潜在注意力与张量并行在千亿参数规模下的通信计算重叠边界与显存带宽利用率上限，给出精确公式推导与集群实测基线数据。"
                for k in range(1, 6)
            ]

            async with sm() as db:
                pw_hash = await get_password_hash("Pass123456!")
                author = User(
                    username="qianxi_w6",
                    email="qianxi-w6@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
                db.add(author)
                await db.flush()

                tag_pool = [
                    Tag(name=name, slug=f"tag-{i}")
                    for i, name in enumerate(["MLA", "KV-Cache", "GRPO", "VLA", "Agent", "FP8", "RAG", "CUDA"])
                ]
                db.add_all(tag_pool)
                await db.flush()

                # 30 篇原创文章
                articles: List[Article] = []
                for i in range(30):
                    art = Article(
                        title=f"大模型系统工程实战笔记 #{i + 1}：显存优化与吞吐调优",
                        slug=f"sys-note-{i + 1}",
                        summary=long_summary_220,
                        content_md="# 正文",
                        category=["AI模型", "AI应用", "AI基础设施"][i % 3],
                        author_id=author.id,
                        status="published",
                        view_count=800 + i * 25,
                        like_count=20 + i,
                        read_time_minutes=12,
                        published_at=now - timedelta(days=i),
                    )
                    art.tags.append(tag_pool[i % len(tag_pool)])
                    art.tags.append(tag_pool[(i + 2) % len(tag_pool)])
                    articles.append(art)
                db.add_all(articles)

                # 24 讲已发布课程节点（覆盖前两条路径）
                curr_topics: List[HotTopic] = []
                for t_idx, track in enumerate(CURRICULUM_TRACKS[:2]):
                    for lesson in track["lessons"]:
                        ht = HotTopic(
                            topic_date=date(2026, 12, 1),
                            title=lesson["title"],
                            slug=f"{track['series_key']}-l{lesson['lesson_order']}",
                            summary=long_summary_220,
                            analysis_md="# 讲义",
                            key_points_json={"points": long_key_points},
                            heat_score=90.0,
                            review_score=91,
                            status="published",
                            primary_category=track["primary_category"],
                            topic_tag=track["topic_tag"],
                            series_key=track["series_key"],
                            series_title=track["series_title"],
                            lesson_order=lesson["lesson_order"],
                            difficulty_level=lesson["difficulty_level"],
                            published_at=now - timedelta(days=t_idx * 10 + lesson["lesson_order"]),
                        )
                        ht.tags.append(tag_pool[(t_idx + lesson["lesson_order"]) % len(tag_pool)])
                        curr_topics.append(ht)
                db.add_all(curr_topics)

                # 80 篇高分前沿热点
                hot_topics: List[HotTopic] = []
                for i in range(80):
                    ht = HotTopic(
                        topic_date=date(2026, 12, 10),
                        title=f"前沿论文精读 #{i + 1}：高效注意力与后训练对齐架构突破",
                        slug=f"paper-deep-dive-{i + 1}",
                        summary=long_summary_220,
                        analysis_md="# 论文精读",
                        key_points_json={"points": long_key_points},
                        heat_score=95.0 - (i % 15),
                        review_score=94 - (i % 10),
                        status="published",
                        primary_category=["AI模型", "AI应用", "AI基础设施", "AI行业", "AI政策与安全"][i % 5],
                        topic_tag="研究论文",
                        published_at=now - timedelta(hours=i * 3),
                    )
                    ht.tags.append(tag_pool[i % len(tag_pool)])
                    ht.tags.append(tag_pool[(i + 3) % len(tag_pool)])
                    hot_topics.append(ht)
                db.add_all(hot_topics)
                await db.commit()

            resp = await client.get("/api/v1/stats/knowledge-graph")
            assert resp.status_code == 200, resp.text
            etag = resp.headers.get("etag")
            assert etag

            slim_bytes = resp.content
            data = resp.json()

            nodes: List[Dict[str, Any]] = data["nodes"]
            edges: List[Dict[str, Any]] = data["edges"]
            tracks: List[Dict[str, Any]] = data["curriculum_tracks"]

            assert len(nodes) > 130
            assert len(tracks) == 20
            assert data["meta"]["curriculum_total_planned"] == 236
            assert data["meta"]["curriculum_total_published"] == 24

            # 1. 节点摘要严格 <= 88 字，无 None 值，key_points 精简 <= 3 条且 <= 64 字
            for n in nodes:
                for required_key in ("id", "kind", "title", "url", "domain", "weight"):
                    assert required_key in n and n[required_key] is not None
                for k, v in n.items():
                    assert v is not None, f"Node {n['id']} still contains null key: {k}"
                if "summary" in n:
                    assert len(n["summary"]) <= 88, f"Node {n['id']} summary too long: {len(n['summary'])}"
                if "key_points" in n:
                    assert len(n["key_points"]) <= 3
                    for kp in n["key_points"]:
                        assert len(kp) <= 64

            # 2. 课程矩阵每讲摘要 <= 88 字，无 None 值，已发布项保留 url/node_id
            for tr in tracks:
                for lesson in tr["lessons"]:
                    for k, v in lesson.items():
                        assert v is not None, f"Lesson {lesson['external_id']} contains null key: {k}"
                    assert len(lesson["summary"]) <= 88
                    if lesson["published"]:
                        assert lesson["url"].startswith("/hotspots/")
                        assert lesson["node_id"].startswith("curriculum:")

            # 3. 构造等量 pre-Wave-6 原始肥大包体对比，验证瘦身 >= 60%
            legacy_nodes = []
            for n in nodes:
                item = dict(n)
                if n["kind"] in ("article", "curriculum", "hotspot"):
                    item["summary"] = long_summary_220
                    item["category"] = n["domain"]
                    item["published_at"] = now.isoformat()
                    if n["kind"] == "article":
                        item["key_points"] = []
                        item["view_count"] = 1000
                        item["like_count"] = 35
                        item["read_time_minutes"] = 12
                    else:
                        item["key_points"] = [kp[:180] for kp in long_key_points]
                        item["heat_score"] = 92.0
                        if n["kind"] == "curriculum":
                            item["lesson_order"] = n.get("lesson_index")
                            item["difficulty_level"] = "intermediate"
                else:
                    item["entity_id"] = None
                    item["category"] = n["domain"]
                    item["tags"] = []
                    item["key_points"] = []
                legacy_nodes.append(item)

            legacy_tracks = []
            for tr in tracks:
                legacy_lessons = []
                for ls in tr["lessons"]:
                    legacy_lessons.append({
                        **ls,
                        "lesson_order": ls["lesson_index"],
                        "catalog_title": ls["title"],
                        "learning_goal": long_summary_220[:140],
                        "summary": long_summary_220 if ls["published"] else long_summary_220[:140],
                        "hotspot_id": ls.get("hotspot_id"),
                        "node_id": ls.get("node_id"),
                        "url": ls.get("url"),
                        "review_score": ls.get("review_score"),
                        "published_at": now.isoformat() if ls["published"] else None,
                    })
                legacy_tracks.append({**tr, "lessons": legacy_lessons})

            legacy_edges = [
                {**e, "label": e.get("label") or e["target"].split(":", 1)[-1]}
                for e in edges
            ]
            legacy_bytes = json.dumps(
                {
                    "nodes": legacy_nodes,
                    "edges": legacy_edges,
                    "domains": data["domains"],
                    "curriculum_tracks": legacy_tracks,
                    "meta": data["meta"],
                },
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode("utf-8")

            reduction_ratio = 1.0 - (len(slim_bytes) / len(legacy_bytes))
            assert reduction_ratio >= 0.60, (
                f"Expected >=60% payload reduction, got {reduction_ratio * 100:.1f}% "
                f"(slim={len(slim_bytes)}B vs legacy={len(legacy_bytes)}B)"
            )

            # 4. ETag 304 正常生效
            resp_304 = await client.get("/api/v1/stats/knowledge-graph", headers={"If-None-Match": etag})
            assert resp_304.status_code == 304

    asyncio.run(_run())


def test_prerender_cli_entrypoint_no_flag_exits_cleanly():
    assert prerender_service._cli_main([]) == 0
