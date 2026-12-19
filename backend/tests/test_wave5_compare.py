"""Wave 5 Backend Compare API tests:
1. GET /api/v1/compare/catalog (120s cache + ETag/304, pure scalar SQL, published-only filter, zero PII)
2. GET /api/v1/compare/matrix?ids=... (<=4 items, 60s cache + ETag/304, adopted ai_intro redline,
   math/code/table/mermaid signals, safe http(s) references, tag intersection/difference & radar scores)
3. Input validation & edge cases (invalid ID format, >4 items, draft exclusion, body table fallback)
"""

from __future__ import annotations

import asyncio
import json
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

import app.models  # noqa: F401 - 确保 Base.metadata 注册全部关联表
from app.models.admin import Admin  # noqa: F401
from app.models.comment import Comment  # noqa: F401
from app.models.image import ArticleImage  # noqa: F401
from app.models.prompt import Prompt  # noqa: F401
from app.api.v1 import compare as compare_module
from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.security import get_password_hash
from app.models.article import Article, ArticleBody, ArticleTag, Tag
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag
from app.models.user import User


@asynccontextmanager
async def isolated_compare_app(tmp_path: Path):
    """把 compare.router 挂载到独立临时 FastAPI() 实例并注入隔离 SQLite 数据库。"""
    db_file = tmp_path / "wave5_compare_test.db"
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
    test_app.include_router(compare_module.router, prefix="/api/v1")

    async def _override_get_db():
        async with session_maker() as session:
            yield session

    test_app.dependency_overrides[get_db] = _override_get_db
    local_cache.clear()

    try:
        pw_hash = await get_password_hash("CompareTest123!")
        now = datetime.now(timezone.utc)
        today = now.date()

        async with session_maker() as session:
            author = User(
                username="qianxi_compare",
                email="compare-private@example.com",
                password_hash=pw_hash,
                display_name="千禧",
                role="super_admin",
                status="active",
            )
            session.add(author)
            await session.flush()

            t_mla = Tag(name="MLA", slug="mla")
            t_kv = Tag(name="KV-Cache", slug="kv-cache")
            t_muon = Tag(name="Muon", slug="muon")
            t_rl = Tag(name="GRPO", slug="grpo")
            session.add_all([t_mla, t_kv, t_muon, t_rl])
            await session.flush()

            art_mla_md = (
                "# DeepSeek MLA 低秩联合压缩\n\n"
                "从 HBM 带宽墙出发，手算低秩投影 $c_t^{KV} = W^{DKV} h_t$ 与矩阵吸收。\n\n"
                "## 1. 低秩压缩推导\n\n"
                "$$c_t^{KV} = W^{DKV} h_t, \\quad k_t^C = W^{UK} c_t^{KV}$$\n\n"
                "## 2. 权重吸收代码实现\n\n"
                "```python\n"
                "def absorb_mla(q, w_uk, c_kv):\n"
                "    return (q @ w_uk) @ c_kv.T\n"
                "```\n\n"
                "```cuda\n"
                "__global__ void flash_mla_kernel() {}\n"
                "```\n\n"
                "```mermaid\n"
                "flowchart LR\n"
                "  H[Hidden] --> C[Latent c_KV]\n"
                "```\n\n"
                "| 方案 | KV 压缩比 | 精度 |\n"
                "| --- | --- | --- |\n"
                "| MHA | 1x | 基准 |\n"
                "| MLA | 16x | 更优 |\n\n"
                "## 参考资料\n\n"
                "- [DeepSeek-V2 Paper](https://arxiv.org/abs/2405.04434)\n"
                "- [FlashMLA Repo](https://github.com/deepseek-ai/FlashMLA)\n"
                "- [Bad Synthetic Link](curriculum://internal/lesson-1)\n"
            )

            art1 = Article(
                title="DeepSeek MLA 低秩注意力工程拆解",
                slug="compare-mla",
                summary="手算 MLA 低秩隐向量压缩与推理矩阵吸收。",
                content_md=art_mla_md,
                category="AI基础设施",
                author_id=author.id,
                status="published",
                view_count=1820,
                like_count=66,
                read_time_minutes=12,
                ai_intro=json.dumps(
                    {
                        "summary": "MLA 仅缓存 512 维低秩潜向量，结合 Decoupled RoPE 将 KV-Cache 压缩超 93%。",
                        "questions": ["为何需要 Decoupled RoPE？"],
                    },
                    ensure_ascii=False,
                ),
                ai_intro_adopted=True,
                published_at=now,
            )

            # 第二篇原创：正文放在 ArticleBody（验证垂直正文表 fallback）且 ai_intro 未采纳（红线：绝不可泄露！）
            art2 = Article(
                title="Muon 优化器与 Newton-Schulz 正交化实战",
                slug="compare-muon",
                summary="拆解二维权重矩阵谱归一化与 AdamW 混合配方。",
                content_md="",
                category="AI模型",
                author_id=author.id,
                status="published",
                view_count=940,
                like_count=29,
                read_time_minutes=9,
                ai_intro=json.dumps(
                    {"summary": "UNADOPTED_SECRET_AI_INTRO_MUST_NOT_APPEAR"},
                    ensure_ascii=False,
                ),
                ai_intro_adopted=False,
                published_at=now - timedelta(days=1),
            )

            art_draft = Article(
                title="未发布草稿严禁出现在对比引擎",
                slug="compare-draft",
                summary="内部未完成草稿",
                content_md="# secret draft",
                category="AI模型",
                author_id=author.id,
                status="draft",
            )

            session.add_all([art1, art2, art_draft])
            await session.flush()

            session.add(
                ArticleBody(
                    article_id=art2.id,
                    content_md=(
                        "## 1. 牛顿-舒尔茨五步迭代\n\n"
                        "- 省去二阶矩缓冲区，优化器状态显存直降 50%\n"
                        "- 将病态奇异值快速拉平至接近 1\n\n"
                        "```py\n"
                        "def ns5(G):\n"
                        "    return G\n"
                        "```\n"
                    ),
                )
            )
            session.add_all(
                [
                    ArticleTag(article_id=art1.id, tag_id=t_mla.id),
                    ArticleTag(article_id=art1.id, tag_id=t_kv.id),
                    ArticleTag(article_id=art2.id, tag_id=t_muon.id),
                    ArticleTag(article_id=art2.id, tag_id=t_kv.id),
                ]
            )

            hot_curr = HotTopic(
                topic_date=today,
                title="FlashAttention-3 与 MLA 算子融合实战",
                slug="compare-curr-fa3",
                summary="剖析 Hopper 异步流水线与 KV-Cache 访存压缩的协同收益。",
                analysis_md=(
                    "## 1. Online-Softmax 与分块访存\n\n"
                    "通过 SRAM 分块规避 $O(N^2)$ HBM 读写。\n\n"
                    "| 内核 | 显存复杂度 | 吞吐 |\n"
                    "| --- | --- | --- |\n"
                    "| Standard | O(N^2) | 低 |\n"
                    "| FA3 | O(N) | 极高 |\n\n"
                    "```python\n"
                    "import triton\n"
                    "```\n"
                ),
                key_points_json=[
                    "Online-Softmax 零精度损失压缩 HBM 流量",
                    "与 MLA 低秩缓存正交叠加，兼顾 Prefill 与 Decode",
                ],
                heat_score=95.5,
                status="published",
                primary_category="AI基础设施",
                topic_tag="推理与部署",
                series_key="llm-arch-inference",
                series_title="大模型架构与高并发推理引擎",
                lesson_order=4,
                difficulty_level="advanced",
                review_score=94,
                published_at=now,
            )

            hot_body_fallback = HotTopic(
                topic_date=today - timedelta(days=1),
                title="GRPO 组内相对优势与可验证奖励实战",
                slug="compare-hot-grpo",
                summary="对比 PPO 与 GRPO 的 Critic 显存削减与推理涌现。",
                analysis_md="",
                key_points_json={"points": ["去掉 Critic 省 50% 显存", "可验证规则奖励避免 RM Hacking"]},
                heat_score=91.0,
                status="published",
                primary_category="AI模型",
                topic_tag="训练与微调",
                review_score=91,
                published_at=now - timedelta(days=1),
            )

            hot_draft = HotTopic(
                topic_date=today,
                title="草稿热点绝不可进入对比目录",
                slug="compare-hot-draft",
                summary="未审核热点",
                analysis_md="# draft",
                heat_score=99.9,
                status="draft",
                primary_category="AI模型",
                review_score=99,
            )

            session.add_all([hot_curr, hot_body_fallback, hot_draft])
            await session.flush()

            session.add(
                HotTopicBody(
                    topic_id=hot_body_fallback.id,
                    analysis_md="## GRPO 组内归一化\n\n$$A_i = \\frac{r_i - \\mu}{\\sigma + \\epsilon}$$\n",
                )
            )
            session.add_all(
                [
                    HotTopicTag(topic_id=hot_curr.id, tag_id=t_kv.id),
                    HotTopicTag(topic_id=hot_curr.id, tag_id=t_mla.id),
                    HotTopicTag(topic_id=hot_body_fallback.id, tag_id=t_rl.id),
                ]
            )
            session.add_all(
                [
                    HotTopicSource(
                        topic_id=hot_curr.id,
                        source_type="api",
                        source_name="arXiv",
                        source_domain="arxiv.org",
                        source_url="https://arxiv.org/abs/2407.08608",
                        original_title="FlashAttention-3: Fast and Accurate Attention",
                        quality_score=98,
                    ),
                    HotTopicSource(
                        topic_id=hot_curr.id,
                        source_type="manual",
                        source_name="UnsafeLink",
                        source_domain="invalid",
                        source_url="javascript:alert(1)",
                        original_title="Must Be Filtered",
                        quality_score=10,
                    ),
                ]
            )
            await session.commit()

            ids_map = {
                "art1": art1.id,
                "art2": art2.id,
                "art_draft": art_draft.id,
                "hot_curr": hot_curr.id,
                "hot_grpo": hot_body_fallback.id,
                "hot_draft": hot_draft.id,
            }

        transport = ASGITransport(app=test_app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {"client": client, "ids": ids_map}
    finally:
        local_cache.clear()
        test_app.dependency_overrides.clear()
        await engine.dispose()


def test_compare_catalog_scalar_filter_etag_and_zero_pii(tmp_path: Path):
    async def _run():
        async with isolated_compare_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            resp = await client.get("/api/v1/compare/catalog")
            assert resp.status_code == 200, resp.text
            assert "max-age=120" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # 零 PII 泄露
            assert "compare-private@example.com" not in resp.text

            data = resp.json()
            assert data["counts"]["article"] == 2
            assert data["counts"]["curriculum"] == 1
            assert data["counts"]["hotspot"] == 1
            assert data["counts"]["total"] == 4

            uids = {item["uid"] for item in data["items"]}
            assert f"a:{ids['art1']}" in uids
            assert f"a:{ids['art2']}" in uids
            assert f"h:{ids['hot_curr']}" in uids
            assert f"h:{ids['hot_grpo']}" in uids
            # 草稿严格拦截
            assert f"a:{ids['art_draft']}" not in uids
            assert f"h:{ids['hot_draft']}" not in uids

            art1_item = next(it for it in data["items"] if it["uid"] == f"a:{ids['art1']}")
            assert art1_item["word_count"] > 100
            assert "MLA" in art1_item["tags"]
            assert art1_item["published_at"] is not None

            curr_item = next(it for it in data["items"] if it["uid"] == f"h:{ids['hot_curr']}")
            assert curr_item["kind"] == "curriculum"
            assert curr_item["review_score"] == 94
            assert curr_item["series_key"] == "llm-arch-inference"

            # ETag 304 命中 & 热缓存延迟 < 25ms
            t0 = time.perf_counter()
            resp_304 = await client.get("/api/v1/compare/catalog", headers={"If-None-Match": etag})
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            assert resp_304.status_code == 304
            assert elapsed_ms < 25.0

    asyncio.run(_run())


def test_compare_matrix_extraction_redlines_and_etag(tmp_path: Path):
    async def _run():
        async with isolated_compare_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            query_ids = f"a:{ids['art1']},a:{ids['art2']},h:{ids['hot_curr']},h:{ids['hot_grpo']}"
            resp = await client.get(f"/api/v1/compare/matrix?ids={query_ids}")
            assert resp.status_code == 200, resp.text
            assert "max-age=60" in resp.headers.get("cache-control", "")
            etag = resp.headers.get("etag")
            assert etag

            # 红线：未采纳 ai_intro 绝不可泄露，javascript: / curriculum:// 链接绝不可透出
            assert "UNADOPTED_SECRET_AI_INTRO_MUST_NOT_APPEAR" not in resp.text
            assert "javascript:alert" not in resp.text
            assert "curriculum://" not in resp.text

            data = resp.json()
            assert len(data["items"]) == 4
            assert data["missing_ids"] == []

            by_uid = {it["uid"]: it for it in data["items"]}
            a1 = by_uid[f"a:{ids['art1']}"]
            assert a1["signals"]["has_math"] is True
            assert a1["signals"]["formula_count"] >= 2
            assert a1["signals"]["code_block_count"] == 2
            assert a1["signals"]["code_languages"] == {"python": 1, "cuda": 1}
            assert a1["signals"]["mermaid_count"] == 1
            assert a1["signals"]["table_count"] == 1
            assert any("93%" in pt for pt in a1["key_conclusions"])
            assert len(a1["references"]) == 2
            assert all(r["url"].startswith("https://") for r in a1["references"])
            assert 40 <= a1["metrics"]["info_density_score"] <= 100

            # art2 从 ArticleBody 成功回退解析代码与要点
            a2 = by_uid[f"a:{ids['art2']}"]
            assert a2["signals"]["code_languages"].get("python") == 1
            assert len(a2["key_conclusions"]) >= 2
            assert a1["metrics"]["info_density_score"] > a2["metrics"]["info_density_score"]

            # hot_curr 保留安全 arXiv 信源，过滤掉 javascript: 伪协议
            h1 = by_uid[f"h:{ids['hot_curr']}"]
            assert h1["kind"] == "curriculum"
            assert h1["signals"]["table_count"] == 1
            assert len(h1["references"]) == 1
            assert h1["references"][0]["domain"] == "arxiv.org"

            # hot_grpo 从 HotTopicBody 回退识别公式
            h2 = by_uid[f"h:{ids['hot_grpo']}"]
            assert h2["signals"]["has_math"] is True
            assert len(h2["key_conclusions"]) == 2

            # 跨文档标签交集与差集
            comp = data["comparison"]
            assert "KV-Cache" in comp["shared_tags"]
            assert "MLA" in comp["shared_tags"]
            assert "Muon" in comp["unique_tags_by_uid"][f"a:{ids['art2']}"]
            assert "GRPO" in comp["unique_tags_by_uid"][f"h:{ids['hot_grpo']}"]
            assert set(comp["radar_scores_by_uid"].keys()) == set(by_uid.keys())

            # ETag 304
            resp_304 = await client.get(
                f"/api/v1/compare/matrix?ids={query_ids}",
                headers={"If-None-Match": etag},
            )
            assert resp_304.status_code == 304

    asyncio.run(_run())


def test_compare_matrix_validation_and_draft_isolation(tmp_path: Path):
    async def _run():
        async with isolated_compare_app(tmp_path) as env:
            client: AsyncClient = env["client"]
            ids = env["ids"]

            # 非法 ID 格式
            bad_resp = await client.get("/api/v1/compare/matrix?ids=x:99")
            assert bad_resp.status_code == 400

            # 超过 4 篇限制
            over_resp = await client.get("/api/v1/compare/matrix?ids=a:1,a:2,h:1,h:2,h:3")
            assert over_resp.status_code == 400

            # 草稿与不存在 ID 均静默进入 missing_ids，不泄露任何内容
            draft_resp = await client.get(
                f"/api/v1/compare/matrix?ids=a:{ids['art1']},a:{ids['art_draft']},h:{ids['hot_draft']},h:999999"
            )
            assert draft_resp.status_code == 200
            payload = draft_resp.json()
            assert [it["uid"] for it in payload["items"]] == [f"a:{ids['art1']}"]
            assert payload["missing_ids"] == [f"a:{ids['art_draft']}", f"h:{ids['hot_draft']}", "h:999999"]

    asyncio.run(_run())
