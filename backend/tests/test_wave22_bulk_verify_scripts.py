"""Wave 22 Tests: Host bulk audit & daily report scripts (readonly SQLite URI + v6 signals)."""

from __future__ import annotations

import ast
import importlib.util
import sqlite3
import sys
from pathlib import Path
from types import ModuleType

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
VERIFY_SCRIPT = REPO_ROOT / "scripts" / "bulk" / "verify_articles.py"
DAILY_SCRIPT = REPO_ROOT / "scripts" / "bulk" / "daily_report.py"


def _load_module(path: Path, name: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, str(path))
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_bulk_scripts_only_import_stdlib():
    """Host cron scripts run under bare python3 and must strictly depend on Python stdlib only."""
    stdlib_names = set(sys.stdlib_module_names) | {"__future__"}
    for script in (VERIFY_SCRIPT, DAILY_SCRIPT):
        tree = ast.parse(script.read_text(encoding="utf-8"), filename=str(script))
        imported: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module.split(".")[0])
        non_stdlib = imported - stdlib_names
        assert not non_stdlib, f"{script.name} imported non-stdlib modules: {sorted(non_stdlib)}"


def test_audit_article_v6_signals_clean_and_code_fence_exemptions():
    """Valid code blocks, balanced $$, and $$ / fake URLs inside fenced or inline code must not false-alarm."""
    va = _load_module(VERIFY_SCRIPT, "wave22_verify_articles_clean")

    md = (
        "# FlashMLA 算子剖析\n\n"
        "单行块公式：$$E = mc^2$$\n\n"
        "多行块公式：\n"
        "$$\n"
        "\\mathcal{L} = -\\sum_{i=1}^{N} y_i \\log p_i\n"
        "$$\n\n"
        "行内代码提及 `$$` 与 `curriculum://demo/01` 以及 `https://example.com/mock`，"
        "以及转义公式符号 \\$$ 均不应误报。\n\n"
        "正常相似域名 https://myexample.com/a、example.company 与真实论文 https://arxiv.org/abs/2612.00001。\n\n"
        "```mermaid\n"
        "flowchart LR\n"
        "  A[Prefill] --> B[Decode]\n"
        "```\n\n"
        "```bash\n"
        "echo $$\n"
        "curl -s https://example.com/health\n"
        "echo curriculum://internal/01\n"
        "```\n\n"
        "~~~python\n"
        "TEX = '$$\\n\\\\alpha + \\\\beta'\n"
        "ARXIV = 'https://arxiv.org/abs/0000.00000'\n"
        "~~~\n"
    )

    sig = va.audit_article_v6_signals(md)
    assert sig["code_block_count"] == 2
    assert sig["unclosed_block_math"] is False
    assert sig["unclosed_math_count"] == 0
    assert sig["illegal_links"] == []
    assert sig["illegal_link_count"] == 0
    assert sig["warnings"] == []

    # Empty / None safety
    empty_sig = va.audit_article_v6_signals("")
    assert empty_sig["code_block_count"] == 0
    assert empty_sig["unclosed_block_math"] is False
    assert empty_sig["illegal_links"] == []


def test_audit_article_v6_signals_detects_unclosed_math_and_illegal_links():
    """Detects unclosed $$ (including double unclosed across headings) and synthetic/placeholder links."""
    va = _load_module(VERIFY_SCRIPT, "wave22_verify_articles_defects")

    md = (
        "## 一、未闭合公式段落\n\n"
        "$$\n"
        "\\text{Attn}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V\n\n"
        "## 二、另一节也忘了闭合\n\n"
        "$$\n"
        "L = x + y\n\n"
        "```python\n"
        "def kv_cache():\n"
        "    return 1\n"
        "```\n\n"
        "## 参考资料\n"
        "- [课程内部协议](curriculum://embodied-zero-to-vla/01)\n"
        "- [占位示例](https://example.com/docs/intro)\n"
        "- [伪造 arXiv](https://arxiv.org/abs/0000.00000)\n"
    )

    sig = va.audit_article_v6_signals(md)
    assert sig["code_block_count"] == 1
    assert sig["unclosed_block_math"] is True
    assert sig["unclosed_math_count"] == 2
    assert sig["illegal_link_count"] == 3
    joined_links = "\n".join(sig["illegal_links"])
    assert "curriculum://embodied-zero-to-vla/01" in joined_links
    assert "https://example.com/docs/intro" in joined_links
    assert "https://arxiv.org/abs/0000.00000" in joined_links
    assert len(sig["warnings"]) == 2


def test_verify_articles_readonly_sqlite_no_wal_and_v6_summary(tmp_path: Path, capsys: pytest.CaptureFixture[str]):
    """verify_articles opens SQLite in ?mode=ro without creating -wal/-shm and prints [v6-signals] summary."""
    va = _load_module(VERIFY_SCRIPT, "wave22_verify_articles_cli")

    db_path = tmp_path / "verify_ro.db"
    con = sqlite3.connect(str(db_path))
    con.execute(
        "CREATE TABLE hot_topics ("
        "id INTEGER PRIMARY KEY, title TEXT, analysis_md TEXT, status TEXT, published_at TEXT)"
    )
    good_md = (
        "## 架构解析\n\n"
        "```mermaid\nflowchart LR\n  A-->B\n```\n\n"
        "| 指标 | 数值 |\n| --- | --- |\n| TPS | 4200 |\n\n"
        "```python\ndef run():\n    return 42\n```\n\n"
        "$$\n\\alpha + \\beta = 1\n$$\n"
    )
    con.execute(
        "INSERT INTO hot_topics VALUES (1, '优质工程文', ?, 'published', '2026-12-19 09:00:00')",
        (good_md,),
    )
    con.commit()
    con.close()

    # 1) Direct read-only guard check
    ro_con = va._connect_readonly(str(db_path))
    try:
        with pytest.raises(sqlite3.OperationalError):
            ro_con.execute(
                "INSERT INTO hot_topics VALUES (99, 'hack', '', 'published', '2026-12-19 10:00:00')"
            )
    finally:
        ro_con.close()

    # 2) Clean run -> exit 0, prints [v6-signals], no -wal / -shm created
    rc = va.main(["2026-12-19", "--db", str(db_path), "--nginx-origin", ""])
    out = capsys.readouterr().out
    assert rc == 0
    assert "2026-12-19 共 1 篇，问题 0 条" in out
    assert "[v6-signals] 样本=1 含代码块=1(100.0%) 总代码块=1 未闭合公式告警=0 非法合成链接告警=0" in out
    assert not Path(f"{db_path}-wal").exists()
    assert not Path(f"{db_path}-shm").exists()

    # 3) Insert an article with unclosed $$ and curriculum:// -> exit 1 + both alerts reported
    bad_md = (
        "## 故障样本\n\n"
        "```mermaid\ngraph TD\n  X-->Y\n```\n\n"
        "| A | B |\n| --- | --- |\n| 1 | 2 |\n\n"
        "$$\n\\sum_{i} x_i\n\n"
        "参考：[内部课](curriculum://agent-engineering/02)\n"
    )
    con = sqlite3.connect(str(db_path))
    con.execute(
        "INSERT INTO hot_topics VALUES (2, '带病样本', ?, 'published', '2026-12-19 11:00:00')",
        (bad_md,),
    )
    con.commit()
    con.close()

    rc_bad = va.main(["2026-12-19", "--db", str(db_path), "--nginx-origin", ""])
    out_bad = capsys.readouterr().out
    assert rc_bad == 1
    assert "未闭合独立块级公式 $$" in out_bad
    assert "curriculum://agent-engineering/02" in out_bad
    assert "[v6-signals] 样本=2 含代码块=1(50.0%) 总代码块=1 未闭合公式告警=1 非法合成链接告警=1" in out_bad
    assert not Path(f"{db_path}-wal").exists()
    assert not Path(f"{db_path}-shm").exists()


def test_daily_report_readonly_full_metrics_and_no_wal(tmp_path: Path, capsys: pytest.CaptureFixture[str]):
    """daily_report computes today/all 90+ count, avg review_score, and polish_pending watermark read-only."""
    dr = _load_module(DAILY_SCRIPT, "wave22_daily_report_full")

    db_path = tmp_path / "daily_full.db"
    con = sqlite3.connect(str(db_path))
    con.executescript(
        """
        CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY,
            title TEXT,
            analysis_md TEXT,
            status TEXT,
            published_at TEXT,
            review_score INTEGER
        );
        CREATE TABLE hotspot_gen_jobs (
            id INTEGER PRIMARY KEY,
            status TEXT,
            scheduled_at TEXT,
            started_at TEXT,
            finished_at TEXT
        );
        CREATE TABLE hotspot_topic_bank (
            id INTEGER PRIMARY KEY,
            status TEXT
        );
        CREATE TABLE hotspot_rework_jobs (
            id INTEGER PRIMARY KEY,
            status TEXT
        );
        """
    )

    good_md = "![fig](/figures/a.png)\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n"
    no_img_md = "纯文本正文，缺少配图与数据表格。\n"
    con.executemany(
        "INSERT INTO hot_topics VALUES (?, ?, ?, ?, ?, ?)",
        [
            # Today published: 92, 86, NULL -> today 90+ = 1, avg = 89.0 (scored=2)
            (1, "T1", good_md, "published", "2026-12-19 08:00:00", 92),
            (2, "T2", no_img_md, "published", "2026-12-19 10:00:00", 86),
            (3, "T3", good_md, "published", "2026-12-19 12:00:00", None),
            # Yesterday published: 95, 85 -> all 90+ = 2, all avg = (92+86+95+85)/4 = 89.5 (scored=4)
            (4, "Old1", good_md, "published", "2026-12-18 09:00:00", 95),
            (5, "Old2", good_md, "published", "2026-12-18 11:00:00", 85),
            # Draft with 99 must be excluded from published stats
            (6, "Draft", good_md, "draft", "2026-12-19 13:00:00", 99),
        ],
    )
    con.executemany(
        "INSERT INTO hotspot_gen_jobs VALUES (?, ?, ?, ?, ?)",
        [
            (1, "done", "2026-12-19 08:00:00", "2026-12-19 08:00:00", "2026-12-19 08:02:00"),
            (2, "polish_pending", "2026-12-19 09:00:00", None, None),
            (3, "polishing", "2026-12-19 10:00:00", None, None),
            (4, "polishing", "2026-12-18 10:00:00", None, None),
        ],
    )
    con.executemany(
        "INSERT INTO hotspot_topic_bank VALUES (?, ?)",
        [(1, "pending"), (2, "used"), (3, "used")],
    )
    con.executemany(
        "INSERT INTO hotspot_rework_jobs VALUES (?, ?)",
        [(1, "pending"), (2, "pending"), (3, "running"), (4, "done")],
    )
    con.commit()
    con.close()

    # Verify read-only connection blocks writes
    ro_con = dr._connect_readonly(str(db_path))
    try:
        with pytest.raises(sqlite3.OperationalError):
            ro_con.execute("DELETE FROM hotspot_topic_bank")
    finally:
        ro_con.close()

    report = dr.collect_daily_report(str(db_path), "2026-12-19")
    assert report["published"] == 3
    assert report["avg_seconds"] == 120
    assert report["no_img"] == [2]
    assert report["no_tbl"] == [2]
    assert report["today_90_plus"] == 1
    assert report["today_scored_count"] == 2
    assert report["today_avg_score"] == 89.0
    assert report["all_90_plus"] == 2
    assert report["all_scored_count"] == 4
    assert report["all_avg_score"] == 89.5
    assert report["today_polish_jobs"] == 2
    assert report["all_polish_jobs"] == 3
    assert report["rework_pending"] == 2
    assert report["rework_running"] == 1

    rc = dr.main(["2026-12-19", "--db", str(db_path)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "[2026-12-19] 已发布 3 篇" in out
    assert "平均单篇耗时: 120 秒" in out
    assert "质量评分: 当日 90+ 殿堂 1 篇 / 均分 89.0（计分 2 篇）；全库 90+ 殿堂 2 篇 / 均分 89.5（计分 4 篇）" in out
    assert "待精修池(polish_pending): 任务队列当日 2 / 全库 3；精修工单待处理 2 / 进行中 1" in out
    assert not Path(f"{db_path}-wal").exists()
    assert not Path(f"{db_path}-shm").exists()


def test_daily_report_graceful_on_missing_columns_and_empty_db(tmp_path: Path, capsys: pytest.CaptureFixture[str]):
    """daily_report must never crash when review_score column, rework table, or all tables are missing/empty."""
    dr = _load_module(DAILY_SCRIPT, "wave22_daily_report_tolerant")

    # 1) Legacy schema: hot_topics lacks review_score, hotspot_rework_jobs does not exist
    legacy_db = tmp_path / "legacy.db"
    con = sqlite3.connect(str(legacy_db))
    con.executescript(
        """
        CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY,
            title TEXT,
            analysis_md TEXT,
            status TEXT,
            published_at TEXT
        );
        CREATE TABLE hotspot_gen_jobs (
            id INTEGER PRIMARY KEY,
            status TEXT,
            scheduled_at TEXT,
            started_at TEXT,
            finished_at TEXT
        );
        CREATE TABLE hotspot_topic_bank (
            id INTEGER PRIMARY KEY,
            status TEXT
        );
        """
    )
    con.execute(
        "INSERT INTO hot_topics VALUES (1, 'Legacy', '![i](/figures/x.png)\n| a | b |\n| --- | --- |\n| c | d |\n| --- | --- |', 'published', '2026-12-19 08:00:00')"
    )
    con.commit()
    con.close()

    rc_legacy = dr.main(["2026-12-19", "--db", str(legacy_db)])
    out_legacy = capsys.readouterr().out
    assert rc_legacy == 0
    assert "[2026-12-19] 已发布 1 篇" in out_legacy
    assert "当日 90+ 殿堂 0 篇 / 均分 N/A（计分 0 篇）" in out_legacy
    assert "待精修池(polish_pending): 任务队列当日 0 / 全库 0；精修工单待处理 0 / 进行中 0" in out_legacy
    assert not Path(f"{legacy_db}-wal").exists()

    # 2) Completely empty SQLite database (zero tables)
    empty_db = tmp_path / "empty.db"
    sqlite3.connect(str(empty_db)).close()
    rc_empty = dr.main(["2026-12-19", "--db", str(empty_db)])
    out_empty = capsys.readouterr().out
    assert rc_empty == 0
    assert "[2026-12-19] 已发布 0 篇" in out_empty
    assert "全库 90+ 殿堂 0 篇 / 均分 N/A（计分 0 篇）" in out_empty
    assert not Path(f"{empty_db}-wal").exists()
    assert not Path(f"{empty_db}-shm").exists()
