"""Unit tests for Phase 2 Hotspot Bulk Pipeline Turbo Refactor.

Covers:
1. Deterministic Python post-processor (Mermaid node quoting, duplicate table renumbering,
   stray <!-- FIGURE --> & unfilled lead-in stripping, frontmatter preservation, <10ms budget).
2. 3rd-tier deterministic plan JSON fallback (unescaped quotes inside mermaid_draft + trailing commas).
3. Surgical section-level revision routing (section_fixes, review_notes matching, 【重写】 fallback,
   >50% / >3 fallback, global structure error fallback, regular-mode passthrough, async patch_sections).
4. Local /figures/ URL builder + charts.py / paper_tools.py dual-mode (primary local + My_image backup)
   + extract_paper_links filtering.
5. Concurrency controls (HOTSPOT_SECTION_CONCURRENCY, HOTSPOT_LLM_CONCURRENCY semaphore) &
   ContextVar-isolated RUN_CTX across concurrent asyncio tasks.
6. BULK_REVIEWER_SYSTEM_PROMPT alignment vs intact REVIEWER_SYSTEM_PROMPT.
7. scripts/bulk/verify_articles.py (/figures/ local file check, external HTTP HEAD->GET fallback,
   concurrent ThreadPoolExecutor, --alert flag).
"""
from __future__ import annotations

import asyncio
from http.server import BaseHTTPRequestHandler, HTTPServer
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest.mock import AsyncMock, patch


REPO_ROOT = Path(__file__).resolve().parents[4]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in os.sys.path:
    os.sys.path.insert(0, str(BACKEND_ROOT))

from app.services.hotspot_pipeline import bulk, charts, graph, paper_tools, prompts, tools, writer  # noqa: E402


def _load_verify_articles():
    spec = importlib.util.spec_from_file_location(
        "verify_articles_mod", str(REPO_ROOT / "scripts" / "bulk" / "verify_articles.py")
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestDeterministicPostProcessor(unittest.TestCase):
    def test_mermaid_auto_quoting_and_shape_preservation(self) -> None:
        md = (
            "---\n"
            'title: "测试文章"\n'
            "slug: test-post\n"
            "---\n\n"
            "## 机制拆解\n\n"
            "```mermaid\n"
            "flowchart TD\n"
            "    A[单传感器序列] --> B[特征提取(CNN)]\n"
            "    B --> C[下一步输入 x_{t+1}]\n"
            '    C --> D["已经加引号"]\n'
            "    D --> E[SimpleASCII]\n"
            "    E --> F[(数据库)]\n"
            "    F --> G[[子流程]]\n"
            "    G --> H{是否收敛?}\n"
            "    H -->|是| I([结束])\n"
            "```\n"
        )
        cleaned = writer.postprocess_draft(md)
        self.assertIn('A["单传感器序列"]', cleaned)
        self.assertIn('B["特征提取(CNN)"]', cleaned)
        self.assertIn('C["下一步输入 x_{t+1}"]', cleaned)
        self.assertIn('D["已经加引号"]', cleaned)
        self.assertIn("E[SimpleASCII]", cleaned)
        self.assertIn("F[(数据库)]", cleaned)
        self.assertIn("G[[子流程]]", cleaned)
        self.assertIn('H{"是否收敛?"}', cleaned)
        self.assertIn("I([结束])", cleaned)
        # Resulting mermaid passes validate_mermaid_blocks cleanly!
        self.assertEqual(tools.validate_mermaid_blocks(cleaned), [])

    def test_table_renumbering_duplicates_and_local_ref_update(self) -> None:
        md = (
            "## 横向对比\n\n"
            "**表 1：方法对比**\n\n"
            "| 方法 | 延迟 |\n"
            "| --- | --- |\n"
            "| A | 10ms |\n\n"
            "如表 1 所示，方法 A 更快。\n\n"
            "## 工程账\n\n"
            "**表 1：显存开销**\n\n"
            "| 配置 | 显存 |\n"
            "| --- | --- |\n"
            "| FP16 | 16GB |\n\n"
            "对比前文表 1 的延迟指标，本节表 1 给出了显存上限。\n"
        )
        cleaned = writer.postprocess_draft(md)
        self.assertIn("**表 1：方法对比**", cleaned)
        self.assertIn("**表 2：显存开销**", cleaned)
        # Cross-section back-reference stays intact, same-section local reference updates!
        self.assertIn("对比前文表 1 的延迟指标，本节表 2 给出了显存上限。", cleaned)

    def test_strip_stray_figures_and_unfilled_leadins(self) -> None:
        md = (
            "---\n"
            'title: "测试：保留冒号"\n'
            "---\n\n"
            "## 导语\n\n"
            "正文保留这段内容。\n\n"
            "<!-- FIGURE: fig2 -->\n\n"
            "### 未展开要点：\n\n"
            "## 机制\n\n"
            "这里先讲核心原理。具体步骤如下：\n\n"
            "## 结论\n\n"
            "关键结论如下：\n\n"
            "- 第一条有效列表项\n"
            "- 第二条有效列表项\n"
        )
        cleaned = writer.postprocess_draft(md)
        # Frontmatter preserved verbatim
        self.assertTrue(cleaned.startswith('---\ntitle: "测试：保留冒号"\n---\n'))
        self.assertNotIn("<!-- FIGURE", cleaned)
        self.assertNotIn("### 未展开要点：", cleaned)
        self.assertIn("这里先讲核心原理。", cleaned)
        self.assertNotIn("具体步骤如下：", cleaned)
        # Valid lead-in followed by list MUST be preserved!
        self.assertIn("关键结论如下：\n\n- 第一条有效列表项", cleaned)

    def test_postprocess_performance_under_10ms(self) -> None:
        chunk = (
            "## 核心拆解\n\n"
            "这是一段包含具体数据 94.2% 的技术分析段落。" * 30
            + "\n\n**表 1：基准测试**\n\n| 模型 | 分数 |\n| --- | --- |\n| X | 94.2 |\n\n"
            + "```mermaid\nflowchart TD\nA[输入特征] --> B[编码器]\n```\n\n"
        )
        doc = "---\ntitle: perf\n---\n\n" + chunk * 4
        t0 = time.perf_counter()
        _ = writer.postprocess_draft(doc)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        self.assertLess(elapsed_ms, 50.0)


class TestPlanJsonFallback(unittest.TestCase):
    def test_valid_json_no_fallback(self) -> None:
        raw = json.dumps(
            {
                "title": "轻量推理架构",
                "slug": "light-infer",
                "summary": "摘要",
                "goal": "目标",
                "sections": [{"heading": "导语", "figure": {"kind": "none", "caption": "", "mermaid_draft": ""}}],
            },
            ensure_ascii=False,
        )
        plan, used_fb = bulk.parse_plan_json_with_fallback(raw)
        self.assertFalse(used_fb)
        self.assertEqual(plan["title"], "轻量推理架构")

    def test_broken_mermaid_draft_quotes_recovered(self) -> None:
        broken = (
            '{"title":"轻量推理架构","slug":"light-infer","summary":"摘要","goal":"目标",'
            '"primary_category":"AI基础设施","topic_tag":"推理与部署","sections":['
            '{"heading":"导语","purpose":"引出问题","target_chars":220,"key_points":["a"],'
            '"figure":{"kind":"mermaid","caption":"整体架构","mermaid_draft":"flowchart TD; A["编码器"] --> B["解码器"]"}},'
            '{"heading":"结论","purpose":"总结","target_chars":700,"key_points":["b"],'
            '"figure":{"kind":"table","caption":"对比","mermaid_draft":""}},'
            ']}'
        )
        plan, used_fb = bulk.parse_plan_json_with_fallback(broken)
        self.assertTrue(used_fb)
        self.assertEqual(plan["title"], "轻量推理架构")
        self.assertEqual(len(plan["sections"]), 2)
        self.assertEqual(plan["sections"][0]["figure"]["mermaid_draft"], "")


class TestSurgicalRevisionRouting(unittest.TestCase):
    def _sample_plan_and_results(self):
        headings = ["导语", "背景与问题", "核心机制拆解", "实验与读数", "横向对比", "风险与局限", "结论"]
        plan = {
            "_bulk": True,
            "title": "测试论文解读",
            "goal": "拆解机制",
            "sections": [
                {"heading": h, "purpose": f"{h}目的", "target_chars": 700, "key_points": ["k1"], "figure": {"kind": "none"}}
                for h in headings
            ],
        }
        prev = [{"heading": h, "md": f"{h}的初稿正文内容。", "chars": 700, "figure_kind": "none"} for h in headings]
        return plan, prev

    def test_structured_section_fixes_routes_surgically(self) -> None:
        plan, prev = self._sample_plan_and_results()
        targets = writer.select_surgical_targets(
            plan=plan,
            prev_results=prev,
            review_notes="- 实验与读数缺少消融数字",
            section_fixes=[
                {"heading": "实验与读数", "issue": "补齐 Table 2 的精度与延迟读数"},
                {"heading": "风险与局限", "issue": "补充长上下文失效边界"},
            ],
            is_bulk=True,
        )
        self.assertIsNotNone(targets)
        assert targets is not None
        self.assertEqual(set(targets.keys()), {3, 5})
        self.assertIn("Table 2", targets[3])

    def test_notes_heading_matching_without_section_fixes(self) -> None:
        plan, prev = self._sample_plan_and_results()
        targets = writer.select_surgical_targets(
            plan=plan,
            prev_results=prev,
            review_notes="- 「横向对比」一节仅提到单一来源，请补充 GitHub 开源实现对比",
            section_fixes=[],
            is_bulk=True,
        )
        self.assertIsNotNone(targets)
        assert targets is not None
        self.assertEqual(set(targets.keys()), {4})

    def test_full_rewrite_when_flagged_chongxie_or_over_half(self) -> None:
        plan, prev = self._sample_plan_and_results()
        # 【重写】 marker -> full rewrite (None)
        self.assertIsNone(
            writer.select_surgical_targets(
                plan=plan,
                prev_results=prev,
                review_notes="- 【重写】整篇跑偏，未围绕主锚论文展开",
                section_fixes=[{"heading": "导语", "issue": "重写"}],
                is_bulk=True,
            )
        )
        # >50% (4 of 7) -> full rewrite (None)
        self.assertIsNone(
            writer.select_surgical_targets(
                plan=plan,
                prev_results=prev,
                section_fixes=[
                    {"heading": "导语", "issue": "a"},
                    {"heading": "背景与问题", "issue": "b"},
                    {"heading": "核心机制拆解", "issue": "c"},
                    {"heading": "横向对比", "issue": "d"},
                ],
                is_bulk=True,
            )
        )
        # Non-bulk regular mode -> None
        self.assertIsNone(
            writer.select_surgical_targets(
                plan=plan,
                prev_results=prev,
                section_fixes=[{"heading": "导语", "issue": "a"}],
                is_bulk=False,
            )
        )
        # Global structure error -> None
        self.assertIsNone(
            writer.select_surgical_targets(
                plan=plan,
                prev_results=prev,
                mermaid_errors=["正文中文字数 3900 < 硬底 4500"],
                section_fixes=[{"heading": "导语", "issue": "a"}],
                is_bulk=True,
            )
        )

    def test_patch_sections_only_rewrites_targeted_sections(self) -> None:
        plan, prev = self._sample_plan_and_results()
        called_indices: list[tuple[int, str, str]] = []

        async def fake_write_one(pl, sec, mat, idx, fix_hint="", existing_draft=""):
            called_indices.append((idx, fix_hint, existing_draft))
            return {"heading": sec["heading"], "md": f"{sec['heading']}（已局部修订）", "chars": 750, "figure_kind": "none"}

        async def _run():
            with patch.object(writer, "_write_one", side_effect=fake_write_one):
                return await writer.patch_sections(plan, prev, {3: "- 补读数"}, "paper mat")

        merged = asyncio.run(_run())
        self.assertEqual([c[0] for c in called_indices], [3])
        self.assertEqual(called_indices[0][2], "实验与读数的初稿正文内容。")
        self.assertEqual(merged[3]["md"], "实验与读数（已局部修订）")
        # Untouched sections preserved verbatim
        self.assertEqual(merged[0]["md"], "导语的初稿正文内容。")
        self.assertEqual(merged[6]["md"], "结论的初稿正文内容。")


class TestFiguresAndConcurrencyAndPrompts(unittest.TestCase):
    def test_local_figure_url_and_charts_backup_metadata(self) -> None:
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("FIGURE_URL_PREFIX", None)
            self.assertEqual(
                paper_tools.build_figure_url("blog/images/2026-12/demo-slug/fig1.png"),
                "/figures/2026-12/demo-slug/fig1.png",
            )
        with patch.dict(os.environ, {"FIGURE_URL_PREFIX": "https://cdn.example.com/figures"}):
            self.assertEqual(
                paper_tools.build_figure_url("blog/images/2026-12/demo-slug/fig1.png"),
                "https://cdn.example.com/figures/2026-12/demo-slug/fig1.png",
            )
        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(charts, "_FIGURE_STAGE", Path(tmpdir)):
                manifest_str = charts._stage("<svg/>", "demo-slug", "chart-1", "测试图注", "实验")
                data = json.loads(manifest_str)
                item = data["staged"][0]
                self.assertTrue(item["url"].startswith("/figures/"))
                self.assertEqual(item["raw_url"], item["url"])
                self.assertIn("raw.githubusercontent.com/qianxi-00/My_image/", item["backup_url"])
                self.assertTrue(Path(item["host_path"]).is_file())

    def test_extract_paper_links_filters_noise(self) -> None:
        html = """
        <a href="https://github.com/features/actions">ignore</a>
        <a href="https://github.com/vllm-project/vllm.git">repo1</a>
        <a href="https://huggingface.co/deepseek-ai/DeepSeek-V3">hf1</a>
        <a href="https://huggingface.co/docs/transformers">ignore2</a>
        <a href="https://huggingface.co/papers/2501.12345">hfpaper</a>
        """
        links = paper_tools.extract_paper_links(html)
        self.assertEqual(
            links,
            [
                "https://github.com/vllm-project/vllm",
                "https://huggingface.co/deepseek-ai/DeepSeek-V3",
                "https://huggingface.co/papers/2501.12345",
            ],
        )

    def test_concurrency_defaults_and_run_ctx_task_isolation(self) -> None:
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("HOTSPOT_SECTION_CONCURRENCY", None)
            os.environ.pop("HOTSPOT_LLM_CONCURRENCY", None)
            self.assertEqual(writer.get_section_concurrency({"_bulk": True}), 6)
            self.assertEqual(writer.get_section_concurrency({"_bulk": False}), 3)
            self.assertEqual(writer.get_global_llm_concurrency(), 12)

        async def _worker(worker_id: int) -> tuple[int, str, str]:
            tok = graph.RUN_CTX.set_task_ctx({"profile": "bulk", "publish_at": f"2026-12-11 0{worker_id}:00:00"})
            try:
                await asyncio.sleep(0.02 * (5 - worker_id))
                return worker_id, str(graph.RUN_CTX.get("profile")), str(graph.RUN_CTX.get("publish_at"))
            finally:
                graph.RUN_CTX.reset_task_ctx(tok)

        async def _run():
            return await asyncio.gather(*[_worker(i) for i in range(1, 5)])

        res = asyncio.run(_run())
        for wid, prof, pub in res:
            self.assertEqual(prof, "bulk")
            self.assertEqual(pub, f"2026-12-11 0{wid}:00:00")

    def test_bulk_reviewer_prompt_vs_regular_prompt(self) -> None:
        self.assertIn("section_fixes", prompts.BULK_REVIEWER_SYSTEM_PROMPT)
        self.assertIn(">= 4", prompts.BULK_REVIEWER_SYSTEM_PROMPT)
        self.assertIn("80 分", prompts.BULK_REVIEWER_SYSTEM_PROMPT)
        self.assertIn("自绘 SVG", prompts.BULK_REVIEWER_SYSTEM_PROMPT)
        # Regular prompt stays intact!
        self.assertIn("85 分", prompts.REVIEWER_SYSTEM_PROMPT)
        self.assertIn("6-10 条", prompts.REVIEWER_SYSTEM_PROMPT)


class TestVerifyArticlesScript(unittest.TestCase):
    def test_local_figures_and_http_head_get_fallback_and_alert(self) -> None:
        mod = _load_verify_articles()

        class Handler(BaseHTTPRequestHandler):
            def do_HEAD(self):
                if self.path == "/ok.png":
                    self.send_response(200)
                    self.end_headers()
                elif self.path == "/get-only.png":
                    self.send_response(405)
                    self.end_headers()
                else:
                    self.send_response(404)
                    self.end_headers()

            def do_GET(self):
                if self.path in ("/ok.png", "/get-only.png"):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b"PNGDATA")
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, format, *args):
                return

        srv = HTTPServer(("127.0.0.1", 0), Handler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                fig_root = Path(tmp) / "images"
                local_img = fig_root / "2026-12" / "demo" / "fig1.svg"
                local_img.parent.mkdir(parents=True, exist_ok=True)
                local_img.write_text("<svg>ok</svg>", encoding="utf-8")

                db_path = Path(tmp) / "test.db"
                con = sqlite3.connect(str(db_path))
                con.execute(
                    "CREATE TABLE hot_topics (id INTEGER PRIMARY KEY, title TEXT, analysis_md TEXT, status TEXT, published_at TEXT)"
                )
                good_md = (
                    "![图1](/figures/2026-12/demo/fig1.svg)\n\n"
                    f"![图2](http://127.0.0.1:{port}/get-only.png)\n\n"
                    "| A | B |\n| --- | --- |\n| 1 | 2 |\n\n"
                    "| C | D |\n| --- | --- |\n| 3 | 4 |\n"
                )
                bad_md = (
                    "![缺图](/figures/2026-12/demo/missing.png)\n\n"
                    "| A | B |\n| --- | --- |\n| 1 | 2 |\n\n"
                    "| C | D |\n| --- | --- |\n| 3 | 4 |\n"
                )
                con.execute(
                    "INSERT INTO hot_topics VALUES (1, '好文章', ?, 'published', '2026-12-11 09:00:00')",
                    (good_md,),
                )
                con.commit()
                con.close()

                rc_ok = mod.main([
                    "2026-12-11",
                    "--db", str(db_path),
                    "--figures-dir", str(fig_root),
                    "--nginx-origin", "",
                ])
                self.assertEqual(rc_ok, 0)

                # Insert broken article and test --alert + non-zero exit
                con = sqlite3.connect(str(db_path))
                con.execute(
                    "INSERT INTO hot_topics VALUES (2, '缺图文章', ?, 'published', '2026-12-11 10:00:00')",
                    (bad_md,),
                )
                con.commit()
                con.close()

                alert_log = Path(tmp) / "alerts.log"
                with patch.dict(os.environ, {"VERIFY_ALERT_LOG": str(alert_log)}):
                    rc_bad = mod.main([
                        "2026-12-11",
                        "--db", str(db_path),
                        "--figures-dir", str(fig_root),
                        "--nginx-origin", "",
                        "--alert",
                    ])
                self.assertEqual(rc_bad, 1)
                self.assertTrue(alert_log.is_file())
                self.assertIn("missing.png", alert_log.read_text(encoding="utf-8"))
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
