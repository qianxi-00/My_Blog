"""v5 Real-Time Incremental SAG2 Inverted Index Sync, Cross-Process Locking & Reconcile Tests.

100% offline, deterministic, zero secrets, zero production DB mutation.

Coverage:
1. Incremental upsert of published article & hotspot updates `sag2_documents`,
   `sag2_passages`, `sag2_passages_fts`, Markdown tree, and `analytics_snapshot.json`,
   making new content immediately searchable via `sag2_search`.
2. Unpublishing / hiding / deleting triggers immediate removal from `sag2_corpus.db`,
   FTS5, Markdown tree, and `analytics_snapshot.json`.
3. `PRAGMA journal_mode` ALWAYS stays `delete` (never `wal`), zero `-wal`/`-shm` sidecars,
   and world-readable permissions (`0o644` files / `0o755` dirs) are preserved for the
   `:ro` sandbox (`uid=10001`).
4. Cross-process write lock (`_cross_process_write_lock` + `fcntl.flock` on `.sag2_write.lock`)
   serializes concurrent writes cleanly across threads and processes.
5. `reconcile_and_optimize_sag2_corpus` & CLI `--reconcile-optimize` catch missed docs,
   refresh stale docs, prune unpublished/deleted docs, optimize FTS5, and return exact counts.
6. `sync_hook.py`: `sync_sag2_document_now` never crashes callers; `schedule_sag2_sync`
   coalesces rapid edits per `(doc_type, doc_id)` and respects `DISABLE_SAG2_AUTO_SYNC=1`.
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import stat
import subprocess
import sys
import threading
import time
from pathlib import Path
from unittest.mock import patch

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services import sag2 as sag2_pkg
from app.services.sag2 import (
    delete_sag2_document,
    rebuild_sag2_corpus,
    reconcile_and_optimize_sag2_corpus,
    sag2_indexer,
    sag2_retriever,
    sag2_search,
    schedule_sag2_sync,
    sync_hook,
    sync_sag2_document_now,
    upsert_sag2_document,
)


def _create_test_blog_db(db_path: Path) -> None:
    """Create a minimal realistic blog.db with articles, hot_topics, prompts, forum tables."""
    conn = sqlite3.connect(str(db_path))
    conn.executescript(
        """
        CREATE TABLE articles (
            id INTEGER PRIMARY KEY,
            title TEXT,
            slug TEXT,
            summary TEXT,
            content_md TEXT,
            category TEXT,
            status TEXT,
            view_count INTEGER DEFAULT 0,
            like_count INTEGER DEFAULT 0,
            comment_count INTEGER DEFAULT 0,
            published_at TEXT,
            updated_at TEXT,
            created_at TEXT
        );
        CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY,
            title TEXT,
            slug TEXT,
            summary TEXT,
            analysis_md TEXT,
            primary_category TEXT,
            topic_tag TEXT,
            tags_json TEXT,
            key_points_json TEXT,
            series_key TEXT,
            series_title TEXT,
            lesson_order INTEGER,
            difficulty_level TEXT,
            review_score INTEGER,
            heat_score REAL DEFAULT 0,
            status TEXT,
            published_at TEXT,
            updated_at TEXT,
            created_at TEXT
        );
        CREATE TABLE prompts (
            id INTEGER PRIMARY KEY,
            title TEXT,
            description TEXT,
            content TEXT,
            category TEXT,
            status TEXT,
            use_count INTEGER DEFAULT 0,
            like_count INTEGER DEFAULT 0,
            created_at TEXT,
            updated_at TEXT
        );
        CREATE TABLE forum_categories (
            id INTEGER PRIMARY KEY,
            name TEXT
        );
        CREATE TABLE forum_threads (
            id INTEGER PRIMARY KEY,
            title TEXT,
            category_id INTEGER,
            status TEXT,
            is_hidden INTEGER DEFAULT 0,
            view_count INTEGER DEFAULT 0,
            like_count INTEGER DEFAULT 0,
            reply_count INTEGER DEFAULT 0,
            is_solved INTEGER DEFAULT 0,
            created_at TEXT,
            updated_at TEXT
        );
        CREATE TABLE forum_posts (
            id INTEGER PRIMARY KEY,
            thread_id INTEGER,
            floor INTEGER,
            nickname TEXT,
            content TEXT,
            status TEXT,
            is_hidden INTEGER DEFAULT 0,
            is_admin_post INTEGER DEFAULT 0
        );
        """
    )

    now = "2026-12-15T08:00:00"
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, view_count, like_count, published_at, updated_at, created_at)
        VALUES (1, '基线架构文章', 'baseline-arch', '基线摘要', '## 基线\n介绍基线分布式调度引擎。', 'AI基础设施', 'published', 100, 10, ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, review_score, heat_score, status, published_at, updated_at, created_at)
        VALUES (10, '基线热点解析', 'baseline-hotspot', '基线热点摘要', '## 分析\n基线模型推理优化对比。', 'AI模型', '推理优化', 88, 75.0, 'published', ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, review_score, heat_score, status, published_at, updated_at, created_at)
        VALUES (11, '将被删除的热点', 'to-be-deleted-hs', '待删摘要', '## 内容\nObsoleteDeleteMarker999 将在后续测试中被删除。', 'AI应用', '评测', 85, 50.0, 'published', ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO prompts (id, title, description, content, category, status, use_count, like_count, created_at, updated_at)
        VALUES (1, '代码审查助手', '自动检查 PR 风险', '请从安全与性能两个维度审查以下代码。', '编程', 'approved', 12, 4, ?, ?)
        """,
        (now, now),
    )
    conn.execute("INSERT INTO forum_categories VALUES (1, '技术讨论')")
    conn.execute(
        "INSERT INTO forum_threads VALUES (1, 'FTS5 中文分词经验', 1, 'approved', 0, 20, 3, 1, 0, ?, ?)",
        (now, now),
    )
    conn.execute(
        "INSERT INTO forum_posts VALUES (1, 1, 1, '读者A', '采用自定义分词加 unicode61 效果很好。', 'approved', 0, 0)"
    )
    conn.commit()
    conn.close()


def _assert_delete_journal_and_world_readable(sag2_dir: Path) -> None:
    db_path = sag2_dir / "sag2_corpus.db"
    assert db_path.is_file()
    assert not (sag2_dir / "sag2_corpus.db-wal").exists()
    assert not (sag2_dir / "sag2_corpus.db-shm").exists()

    conn = sag2_retriever._open_readonly_db(db_path)
    try:
        jm = str(conn.execute("PRAGMA journal_mode").fetchone()[0]).lower()
        assert jm == "delete", f"Expected journal_mode=delete, got {jm}"
    finally:
        conn.close()

    # Check permissions: dirs 0o755 (at least r-xr-xr-x), files 0o644 (at least r--r--r--)
    assert (stat.S_IMODE(sag2_dir.stat().st_mode) & 0o555) == 0o555
    assert (stat.S_IMODE(db_path.stat().st_mode) & 0o444) == 0o444
    snap = sag2_dir / "analytics_snapshot.json"
    if snap.exists():
        assert (stat.S_IMODE(snap.stat().st_mode) & 0o444) == 0o444
    for md_file in (sag2_dir / "docs").rglob("*.md"):
        assert (stat.S_IMODE(md_file.stat().st_mode) & 0o444) == 0o444
        assert (stat.S_IMODE(md_file.parent.stat().st_mode) & 0o555) == 0o555


def test_incremental_upsert_article_and_hotspot_searchable_and_delete_on_unpublish(
    tmp_path: Path,
):
    """(a)+(b)+(c): Incremental upsert makes article/hotspot immediately searchable; unpublish/hide deletes them; DELETE journal mode preserved."""
    src_db = tmp_path / "blog.db"
    sag2_dir = tmp_path / "sag2"
    _create_test_blog_db(src_db)

    build_res = rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    assert build_res["ok"] is True
    assert build_res["total_documents"] == 5
    _assert_delete_journal_and_world_readable(sag2_dir)

    # Insert a new published article & a new published hotspot into blog.db
    now = "2026-12-15T09:30:00"
    conn = sqlite3.connect(str(src_db))
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, view_count, like_count, published_at, updated_at, created_at)
        VALUES (2, 'QuasarShardEngine 实时增量索引实战', 'quasar-shard-engine',
                '解析 QuasarShardEngine 的实时倒排同步机制。',
                '## 架构细节\nQuasarShardEngine 采用跨进程文件锁与 FTS5 实时增量更新，确保新文章发布后秒级可搜。',
                'AI基础设施', 'published', 10, 2, ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, review_score, heat_score, status, published_at, updated_at, created_at)
        VALUES (20, 'NebulaMoE-V5 稀疏路由基准评测', 'nebula-moe-v5',
                'NebulaMoE-V5 在多专家路由上的延迟突破。',
                '## 评测结论\nNebulaMoE-V5 引入零拷贝专家分发，将推理尾延迟降低 42%。',
                'AI模型', 'MoE架构', 93, 98.0, 'published', ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.commit()
    conn.close()

    # Incremental upsert article:2 and hotspot:20
    up_art = upsert_sag2_document("article", 2, source_db_path=src_db, data_dir=sag2_dir)
    assert up_art["ok"] is True
    assert up_art["action"] == "upserted"
    assert up_art["doc_key"] == "article:2"
    assert up_art["total_documents"] == 6

    up_hs = upsert_sag2_document("hotspot", 20, source_db_path=src_db, data_dir=sag2_dir)
    assert up_hs["ok"] is True
    assert up_hs["action"] == "upserted"
    assert up_hs["doc_key"] == "hotspot:20"
    assert up_hs["total_documents"] == 7

    _assert_delete_journal_and_world_readable(sag2_dir)
    assert (sag2_dir / "docs" / "articles" / "2.md").is_file()
    assert (sag2_dir / "docs" / "hotspots" / "20.md").is_file()

    # Verify rows exist in sag2_documents & sag2_passages_fts
    ro = sag2_retriever._open_readonly_db(sag2_dir / "sag2_corpus.db")
    try:
        doc_keys = {r[0] for r in ro.execute("SELECT doc_key FROM sag2_documents").fetchall()}
        assert "article:2" in doc_keys
        assert "hotspot:20" in doc_keys

        fts_art = ro.execute(
            "SELECT COUNT(*) FROM sag2_passages_fts WHERE sag2_passages_fts MATCH '\"quasarshardengine\"'"
        ).fetchone()[0]
        fts_hs = ro.execute(
            "SELECT COUNT(*) FROM sag2_passages_fts WHERE sag2_passages_fts MATCH '\"nebulamoe-v5\"'"
        ).fetchone()[0]
        assert fts_art >= 1
        assert fts_hs >= 1
    finally:
        ro.close()

    # Verify immediately searchable via sag2_search (offline BM25 mode)
    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        res_art = sag2_search("QuasarShardEngine 实时倒排同步", data_dir=sag2_dir, top_k=5)
        res_hs = sag2_search("NebulaMoE-V5 稀疏路由", data_dir=sag2_dir, top_k=5)

    assert any(ev["url"] == "/articles/quasar-shard-engine" for ev in res_art["evidence"])
    assert any(ev["url"] == "/hotspots/20" for ev in res_hs["evidence"])

    # Analytics snapshot refreshed
    snap = json.loads((sag2_dir / "analytics_snapshot.json").read_text(encoding="utf-8"))
    assert snap["totals"]["total_documents"] == 7
    assert snap["totals"]["articles"] == 2
    assert snap["totals"]["hotspots"] == 3

    # Now unpublish article:2 (draft) and hide hotspot:20 (hidden) -> upsert must delete both!
    conn = sqlite3.connect(str(src_db))
    conn.execute("UPDATE articles SET status = 'draft' WHERE id = 2")
    conn.execute("UPDATE hot_topics SET status = 'hidden' WHERE id = 20")
    conn.commit()
    conn.close()

    del_art = upsert_sag2_document("article", 2, source_db_path=src_db, data_dir=sag2_dir)
    assert del_art["ok"] is True
    assert del_art["action"] == "deleted"
    assert del_art["total_documents"] == 6

    del_hs = upsert_sag2_document("hotspot", 20, source_db_path=src_db, data_dir=sag2_dir)
    assert del_hs["ok"] is True
    assert del_hs["action"] == "deleted"
    assert del_hs["total_documents"] == 5

    _assert_delete_journal_and_world_readable(sag2_dir)
    assert not (sag2_dir / "docs" / "articles" / "2.md").exists()
    assert not (sag2_dir / "docs" / "hotspots" / "20.md").exists()

    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        res_art_after = sag2_search("QuasarShardEngine", data_dir=sag2_dir, top_k=5)
        res_hs_after = sag2_search("NebulaMoE-V5", data_dir=sag2_dir, top_k=5)
    assert not any(ev["url"] == "/articles/quasar-shard-engine" for ev in res_art_after["evidence"])
    assert not any(ev["url"] == "/hotspots/20" for ev in res_hs_after["evidence"])

    snap_after = json.loads((sag2_dir / "analytics_snapshot.json").read_text(encoding="utf-8"))
    assert snap_after["totals"]["total_documents"] == 5
    assert snap_after["totals"]["articles"] == 1
    assert snap_after["totals"]["hotspots"] == 2


def test_reconcile_and_optimize_catches_missed_stale_and_deleted_docs(tmp_path: Path):
    """(d): reconcile_and_optimize_sag2_corpus catches missed inserts, stale edits, deleted/unpublished docs, and optimizes FTS5."""
    src_db = tmp_path / "blog.db"
    sag2_dir = tmp_path / "sag2"
    _create_test_blog_db(src_db)

    rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    _assert_delete_journal_and_world_readable(sag2_dir)

    # Mutate blog.db out-of-band (simulating missed hooks):
    # - Add 1 published article (id=9) and 1 approved prompt (id=9) -> added = 2
    # - Update hotspot:10 title & analysis_md -> updated = 1
    # - Unpublish article:1 (draft) and DELETE hot_topics id=11 -> deleted = 2
    now = "2026-12-15T10:00:00"
    conn = sqlite3.connect(str(src_db))
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, published_at, updated_at, created_at)
        VALUES (9, '漏同步文章补录', 'missed-article-9', '补录摘要', '## 补录\nReconcileCatchToken7788 已被对账任务找回。', 'AI工程', 'published', ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO prompts (id, title, description, content, category, status, use_count, like_count, created_at, updated_at)
        VALUES (9, '漏同步提示词', 'PromptReconcileToken5544', '请输出结构化对比表格。', '效率', 'approved', 5, 1, ?, ?)
        """,
        (now, now),
    )
    conn.execute(
        """
        UPDATE hot_topics
        SET title = '基线热点解析（精修版）',
            analysis_md = '## 精修分析\nStaleRefreshToken3311 更新后内容。',
            updated_at = ?
        WHERE id = 10
        """,
        (now,),
    )
    conn.execute("UPDATE articles SET status = 'draft' WHERE id = 1")
    conn.execute("DELETE FROM hot_topics WHERE id = 11")
    conn.commit()
    conn.close()

    res = reconcile_and_optimize_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    assert res["ok"] is True
    assert res["added"] == 2
    assert res["updated"] == 1
    assert res["deleted"] == 2
    assert res["optimized"] is True
    assert res["total_documents"] == 5  # article:9, hotspot:10, prompt:1, prompt:9, forum:1
    assert res["total_passages"] >= 5
    _assert_delete_journal_and_world_readable(sag2_dir)

    # Verify Markdown tree synchronized
    assert (sag2_dir / "docs" / "articles" / "9.md").is_file()
    assert (sag2_dir / "docs" / "prompts" / "9.md").is_file()
    assert not (sag2_dir / "docs" / "articles" / "1.md").exists()
    assert not (sag2_dir / "docs" / "hotspots" / "11.md").exists()

    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        r_add = sag2_search("ReconcileCatchToken7788", data_dir=sag2_dir, top_k=5)
        r_upd = sag2_search("StaleRefreshToken3311", data_dir=sag2_dir, top_k=5)
        r_del = sag2_search("ObsoleteDeleteMarker999", data_dir=sag2_dir, top_k=5)

    assert any(ev["url"] == "/articles/missed-article-9" for ev in r_add["evidence"])
    assert any(ev["url"] == "/hotspots/10" for ev in r_upd["evidence"])
    assert not any(ev["url"] == "/hotspots/11" for ev in r_del["evidence"])

    # Second reconcile with no diffs -> 0 added/updated/deleted
    res2 = reconcile_and_optimize_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    assert res2["ok"] is True
    assert res2["added"] == 0
    assert res2["updated"] == 0
    assert res2["deleted"] == 0
    assert res2["optimized"] is True

    # CLI --reconcile-optimize flag works and returns exit code 0
    exit_code = sag2_indexer.main(
        ["--reconcile-optimize", "--source-db", str(src_db), "--data-dir", str(sag2_dir)]
    )
    assert exit_code == 0


@pytest.mark.skipif(sag2_indexer.fcntl is None, reason="fcntl.flock is POSIX-only")
def test_cross_process_write_lock_serializes_processes(tmp_path: Path):
    """Verify `_cross_process_write_lock` creates `.sag2_write.lock` and blocks another OS process via `fcntl.flock`."""
    sag2_dir = tmp_path / "sag2"
    sag2_dir.mkdir(parents=True, exist_ok=True)
    lock_file = sag2_dir / ".sag2_write.lock"

    # Acquire exclusive flock in parent, then verify child process with LOCK_NB fails with BlockingIOError
    with sag2_indexer._cross_process_write_lock(sag2_dir):
        assert lock_file.is_file()
        probe_code = (
            "import fcntl, os, sys\n"
            f"fd = os.open({str(lock_file)!r}, os.O_RDWR)\n"
            "try:\n"
            "    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n"
            "    sys.exit(0)\n"
            "except BlockingIOError:\n"
            "    sys.exit(42)\n"
            "finally:\n"
            "    os.close(fd)\n"
        )
        proc = subprocess.run([sys.executable, "-c", probe_code], check=False)
        assert proc.returncode == 42, f"Expected child flock LOCK_NB to block (rc=42), got {proc.returncode}"

    # After exiting context manager, child can immediately acquire LOCK_NB
    proc2 = subprocess.run([sys.executable, "-c", probe_code], check=False)
    assert proc2.returncode == 0, f"Expected child flock LOCK_NB to succeed after release, got {proc2.returncode}"


def test_sync_hook_best_effort_disable_flag_and_coalescing(tmp_path: Path, monkeypatch):
    """Verify `sync_sag2_document_now` never raises, `DISABLE_SAG2_AUTO_SYNC=1` disables scheduling, and rapid edits coalesce."""
    # Exports present on package
    assert hasattr(sag2_pkg, "reconcile_and_optimize_sag2_corpus")
    assert hasattr(sag2_pkg, "schedule_sag2_sync")
    assert hasattr(sag2_pkg, "sync_sag2_document_now")

    # 1. Best-effort error handling: missing DB & unexpected exception never raise
    missing_res = sync_sag2_document_now(
        "article", 1, source_db_path=tmp_path / "does_not_exist.db", data_dir=tmp_path / "sag2"
    )
    assert missing_res["ok"] is False
    assert missing_res.get("skipped") is True

    src_db = tmp_path / "blog.db"
    sag2_dir = tmp_path / "sag2"
    _create_test_blog_db(src_db)
    sag2_dir.mkdir(parents=True, exist_ok=True)

    def _boom(*args, **kwargs):
        raise RuntimeError("simulated disk hiccup")

    with patch.object(sync_hook, "upsert_sag2_document", side_effect=_boom):
        err_res = sync_sag2_document_now("article", 1, source_db_path=src_db, data_dir=sag2_dir)
        assert err_res["ok"] is False
        assert "simulated disk hiccup" in err_res["error"]

    # 2. DISABLE_SAG2_AUTO_SYNC=1 makes schedule_sag2_sync a strict no-op
    called = []

    def _spy(doc_type, doc_id, **kwargs):
        called.append((doc_type, doc_id))
        return {"ok": True}

    monkeypatch.setattr(sync_hook, "sync_sag2_document_now", _spy)
    with patch.dict(os.environ, {"DISABLE_SAG2_AUTO_SYNC": "1"}, clear=False):
        schedule_sag2_sync("article", 1, source_db_path=src_db, data_dir=sag2_dir)
    assert called == []

    # 3. Rapid duplicate edits inside asyncio loop coalesce cleanly (10 calls -> <= 2 runs)
    gate = threading.Event()
    started = threading.Event()
    runs = []

    def _slow_sync(doc_type, doc_id, **kwargs):
        runs.append((doc_type, doc_id))
        started.set()
        gate.wait(timeout=2.0)
        return {"ok": True}

    monkeypatch.setattr(sync_hook, "sync_sag2_document_now", _slow_sync)

    async def _run_coalesce():
        with patch.dict(
            os.environ,
            {"DISABLE_SAG2_AUTO_SYNC": "0", "SAG2_DISABLE_AUTO_SYNC": "0"},
            clear=False,
        ):
            schedule_sag2_sync("article", 42, source_db_path=src_db, data_dir=sag2_dir)
            # Wait until first worker is inside _slow_sync
            for _ in range(50):
                if started.is_set():
                    break
                await asyncio.sleep(0.01)
            assert started.is_set()
            # Fire 9 rapid duplicate edits while in-flight
            for _ in range(9):
                schedule_sag2_sync("article", 42, source_db_path=src_db, data_dir=sag2_dir)
            gate.set()
            # Wait for background tasks to finish
            for _ in range(100):
                if not sync_hook._BACKGROUND_TASKS:
                    break
                await asyncio.sleep(0.01)
            assert not sync_hook._BACKGROUND_TASKS

    asyncio.run(_run_coalesce())
    # 10 total schedule calls collapsed into 2 actual executions (1 in-flight + 1 coalesced rerun)
    assert len(runs) == 2
    assert runs == [("article", 42), ("article", 42)]
