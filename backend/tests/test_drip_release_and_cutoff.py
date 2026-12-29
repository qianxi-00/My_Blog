"""Comprehensive unit tests for high-output cutoff & balanced drip-release scheduler.

Covers:
- scripts/bulk/enqueue_jobs.py: defaults (50/12), --stop-after, --post-stop-quota,
  env var overrides + CLI precedence, invalid input handling, CST default date.
- scripts/bulk/drip_release.py: trim-months, collect-overflow, release-due
  (12-month 0-fresh incl. Feb 28 + leap year Feb 29, 6-month 1-2 random fresh,
  mid-day progressive deduction & idempotency, dry-run strict read-only, UTC->CST
  --now conversion, empty topic_date fallback, upsert rescue of re-queued rows,
  commit when 0 rows moved), replace_frontmatter_topic_date, cmd_status ?mode=ro.
"""
from __future__ import annotations

import ast
import calendar
import datetime as dt
import importlib.util
import json
import random
import sqlite3
import sys
from pathlib import Path, PurePosixPath
from types import ModuleType

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
ENQUEUE_SCRIPT = REPO_ROOT / "scripts" / "bulk" / "enqueue_jobs.py"
DRIP_SCRIPT = REPO_ROOT / "scripts" / "bulk" / "drip_release.py"


def _load_module(path: Path, name: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, str(path))
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _init_enqueue_db(db_path: Path, *, curriculum_n: int = 10, frontier_n: int = 20) -> None:
    con = sqlite3.connect(db_path)
    con.executescript(
        """
        CREATE TABLE hotspot_topic_bank (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT,
            external_id TEXT UNIQUE,
            title TEXT,
            abstract TEXT,
            topic_genre TEXT,
            score REAL,
            status TEXT,
            series_key TEXT,
            lesson_order INTEGER,
            syllabus_json TEXT,
            tech_depth_score INTEGER
        );
        CREATE TABLE hotspot_gen_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            topic_id INTEGER UNIQUE,
            status TEXT,
            attempts INTEGER,
            scheduled_at TEXT
        );
        """
    )
    abstract = "Deep technical analysis of model architecture and inference latency. " * 3
    tracks = ["embodied-zero-to-vla", "agent-engineering", "llm-arch-inference"]
    for i in range(curriculum_n):
        track = tracks[i % len(tracks)]
        order = (i // len(tracks)) + 1
        con.execute(
            """
            INSERT INTO hotspot_topic_bank
                (source, external_id, title, abstract, topic_genre, score, status,
                 series_key, lesson_order, syllabus_json, tech_depth_score)
            VALUES ('curriculum', ?, ?, ?, '模型架构与基础设计', 95.0, 'pending', ?, ?, ?, 95)
            """,
            (f"curr:{track}:{order:02d}", f"Course {track} #{order}", abstract, track, order, json.dumps({"phase": "phase1"})),
        )
    genres = [
        "Agent工程与框架",
        "模型架构与基础设计",
        "具身智能与世界模型",
        "推理优化与系统工程",
        "强化学习与后训练",
        "多模态与生成机制",
        "前沿AI框架与评测安全",
    ]
    for i in range(frontier_n):
        con.execute(
            """
            INSERT INTO hotspot_topic_bank
                (source, external_id, title, abstract, topic_genre, score, status,
                 series_key, lesson_order, syllabus_json, tech_depth_score)
            VALUES ('hf_daily', ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, ?)
            """,
            (f"arxiv:2612.{i:05d}", f"Frontier paper {i}", abstract, genres[i % len(genres)], 90.0 - i * 0.1, 90 - i),
        )
    con.commit()
    con.close()


def _run_enqueue(
    enq: ModuleType,
    argv: list[str],
    monkeypatch: pytest.MonkeyPatch,
    env: dict[str, str] | None = None,
) -> int:
    monkeypatch.delenv("BULK_ENQUEUE_STOP_AFTER", raising=False)
    monkeypatch.delenv("BULK_POST_STOP_QUOTA", raising=False)
    if env:
        for k, v in env.items():
            monkeypatch.setenv(k, v)
    monkeypatch.setattr(sys, "argv", ["enqueue_jobs.py", *argv])
    return enq.main()


def _count_jobs(db_path: Path, day: str) -> int:
    con = sqlite3.connect(db_path)
    try:
        return int(con.execute("SELECT COUNT(*) FROM hotspot_gen_jobs WHERE date(scheduled_at)=?", (day,)).fetchone()[0])
    finally:
        con.close()


def _init_hotspot_db(db_path: Path) -> None:
    con = sqlite3.connect(db_path)
    con.executescript(
        """
        CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT,
            topic_date TEXT,
            published_at TEXT,
            status TEXT,
            series_key TEXT,
            lesson_order INTEGER,
            primary_category TEXT,
            review_score INTEGER,
            heat_score INTEGER,
            analysis_md TEXT
        );
        """
    )
    con.commit()
    con.close()


def _insert_hotspot(
    con: sqlite3.Connection,
    *,
    title: str,
    topic_date: str,
    published_at: str | None = None,
    status: str = "published",
    series_key: str | None = None,
    lesson_order: int | None = None,
    category: str = "AI模型",
    review_score: int = 90,
    heat_score: int = 80,
    analysis_md: str | None = None,
) -> int:
    pub_at = f"{topic_date} 12:00:00" if published_at is None else published_at
    md = analysis_md if analysis_md is not None else f"---\ntitle: '{title}'\ntopic_date: '{topic_date}'\n---\n\n# {title}\n"
    cur = con.execute(
        """
        INSERT INTO hot_topics
            (title, topic_date, published_at, status, series_key, lesson_order,
             primary_category, review_score, heat_score, analysis_md)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (title, topic_date, pub_at, status, series_key, lesson_order, category, review_score, heat_score, md),
    )
    return int(cur.lastrowid)


def _run_drip(drip: ModuleType, argv: list[str], monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> tuple[int, dict]:
    monkeypatch.setattr(sys, "argv", ["drip_release.py", *argv])
    rc = drip.main()
    out = capsys.readouterr().out.strip()
    return rc, json.loads(out)


def test_scripts_only_import_stdlib():
    """Host cron scripts must stay stdlib-only (except optional POSIX fcntl)."""
    stdlib_names = set(sys.stdlib_module_names) | {"__future__"}
    for script in (ENQUEUE_SCRIPT, DRIP_SCRIPT):
        tree = ast.parse(script.read_text(encoding="utf-8"), filename=str(script))
        imported: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module.split(".")[0])
        assert not (imported - stdlib_names), f"{script.name} imported non-stdlib: {sorted(imported - stdlib_names)}"


# ---------------------------------------------------------------------------
# enqueue_jobs.py cutoff tests
# ---------------------------------------------------------------------------

def test_enqueue_defaults_preserved_and_stop_after_cutoff(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    enq = _load_module(ENQUEUE_SCRIPT, "test_enq_cutoff")
    src = ENQUEUE_SCRIPT.read_text(encoding="utf-8")
    assert 'ap.add_argument("--quota", type=int, default=50)' in src
    assert 'ap.add_argument("--curriculum-quota", type=int, default=12)' in src

    db_path = tmp_path / "enq.db"
    _init_enqueue_db(db_path, curriculum_n=12, frontier_n=45)

    # Default --quota 50 / --curriculum-quota 12 on cutoff date runs normally
    rc = _run_enqueue(enq, ["--db", str(db_path), "--date", "2026-12-30", "--stop-after", "2026-12-30"], monkeypatch)
    assert rc == 0
    assert _count_jobs(db_path, "2026-12-30") == 50
    capsys.readouterr()

    # After cutoff date, default post-stop-quota=0 pauses cleanly with rc=0
    for day in ("2026-12-31", "2027-01-01"):
        rc = _run_enqueue(enq, ["--db", str(db_path), "--date", day, "--stop-after", "2026-12-30"], monkeypatch)
        assert rc == 0
        assert _count_jobs(db_path, day) == 0
        out = capsys.readouterr().out
        assert "已自动暂停" in out

    # Explicit --post-stop-quota 2 enqueues exactly 2 jobs on 2027-01-01
    rc = _run_enqueue(
        enq,
        ["--db", str(db_path), "--date", "2027-01-01", "--stop-after", "2026-12-30", "--post-stop-quota", "2"],
        monkeypatch,
    )
    assert rc == 0
    assert _count_jobs(db_path, "2027-01-01") == 2


def test_enqueue_env_overrides_and_cli_precedence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    enq = _load_module(ENQUEUE_SCRIPT, "test_enq_env")
    db_path = tmp_path / "enq_env.db"
    _init_enqueue_db(db_path, curriculum_n=4, frontier_n=20)

    # Env vars stop on 2026-12-31 with quota 0
    rc = _run_enqueue(
        enq,
        ["--db", str(db_path), "--date", "2026-12-31"],
        monkeypatch,
        env={"BULK_ENQUEUE_STOP_AFTER": "2026-12-30", "BULK_POST_STOP_QUOTA": "0"},
    )
    assert rc == 0
    assert _count_jobs(db_path, "2026-12-31") == 0

    # Env var BULK_POST_STOP_QUOTA=2 allows 2 jobs on 2027-01-01
    rc = _run_enqueue(
        enq,
        ["--db", str(db_path), "--date", "2027-01-01"],
        monkeypatch,
        env={"BULK_ENQUEUE_STOP_AFTER": "2026-12-30", "BULK_POST_STOP_QUOTA": "2"},
    )
    assert rc == 0
    assert _count_jobs(db_path, "2027-01-01") == 2

    # Explicit CLI --post-stop-quota 0 must override env BULK_POST_STOP_QUOTA=2
    rc = _run_enqueue(
        enq,
        ["--db", str(db_path), "--date", "2027-01-02", "--post-stop-quota", "0"],
        monkeypatch,
        env={"BULK_ENQUEUE_STOP_AFTER": "2026-12-30", "BULK_POST_STOP_QUOTA": "2"},
    )
    assert rc == 0
    assert _count_jobs(db_path, "2027-01-02") == 0

    # Explicit CLI --stop-after overrides env BULK_ENQUEUE_STOP_AFTER
    rc = _run_enqueue(
        enq,
        ["--db", str(db_path), "--date", "2027-01-02", "--stop-after", "2027-01-05", "--quota", "3"],
        monkeypatch,
        env={"BULK_ENQUEUE_STOP_AFTER": "2026-12-30", "BULK_POST_STOP_QUOTA": "0"},
    )
    assert rc == 0
    assert _count_jobs(db_path, "2027-01-02") == 3

    # Trailing garbage in --stop-after must warn and NOT silently truncate to 2026-12-30
    capsys.readouterr()
    rc = _run_enqueue(
        enq,
        ["--db", str(db_path), "--date", "2027-01-03", "--stop-after", "2026-12-30garbage", "--quota", "1"],
        monkeypatch,
        env={"BULK_POST_STOP_QUOTA": "bad"},
    )
    assert rc == 0
    out = capsys.readouterr().out
    assert "忽略非法 BULK_POST_STOP_QUOTA" in out
    assert "忽略非法 --stop-after" in out
    assert _count_jobs(db_path, "2027-01-03") == 1


def test_enqueue_default_date_uses_cst(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """At 2026-12-30 16:05 UTC (2026-12-31 00:05 CST), default day must resolve to 2026-12-31."""
    enq = _load_module(ENQUEUE_SCRIPT, "test_enq_cst")
    db_path = tmp_path / "enq_cst.db"
    _init_enqueue_db(db_path, curriculum_n=0, frontier_n=5)

    real_dt = dt.datetime

    class _FakeDatetime(real_dt):
        @classmethod
        def now(cls, tz=None):
            utc_instant = real_dt(2026, 12, 30, 16, 5, 0, tzinfo=dt.timezone.utc)
            return utc_instant.astimezone(tz) if tz is not None else utc_instant.replace(tzinfo=None)

    monkeypatch.setattr(enq.dt, "datetime", _FakeDatetime)
    rc = _run_enqueue(enq, ["--db", str(db_path), "--stop-after", "2026-12-30"], monkeypatch)
    assert rc == 0
    assert _count_jobs(db_path, "2026-12-30") == 0
    assert _count_jobs(db_path, "2026-12-31") == 0


# ---------------------------------------------------------------------------
# drip_release.py trim-months & collect-overflow tests
# ---------------------------------------------------------------------------

def test_trim_months_bounds_series_zero_days_interleave_and_idempotency(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_trim")
    db_path = tmp_path / "blog.db"
    _init_hotspot_db(db_path)

    categories = ["AI模型", "Agent工程", "推理系统", "强化学习"]
    con = sqlite3.connect(db_path)
    all_series_ids: set[int] = set()
    # Oct: 31 days, day 5 intentionally has 0 articles, rest have 6 each (180 total), 2 series on day 1
    for d in range(1, 32):
        if d == 5:
            continue
        ds = f"2026-10-{d:02d}"
        for j in range(6):
            is_ser = d == 1 and j < 2
            hid = _insert_hotspot(
                con,
                title=f"Oct {d}-{j}",
                topic_date=ds,
                series_key="agent-engineering" if is_ser else None,
                lesson_order=(j + 1) if is_ser else None,
                category=categories[(d + j) % len(categories)],
                review_score=85 + j,
            )
            if is_ser:
                all_series_ids.add(hid)

    # Nov: 30 days, 6 each (180 total), day 10 has 6 curriculum lessons (> normal daily max 4)
    for d in range(1, 31):
        ds = f"2026-11-{d:02d}"
        cnt = 8 if d == 10 else 6
        for j in range(cnt):
            is_ser = d == 10 and j < 6
            hid = _insert_hotspot(
                con,
                title=f"Nov {d}-{j}",
                topic_date=ds,
                series_key="embodied-zero-to-vla" if is_ser else None,
                lesson_order=(j + 1) if is_ser else None,
                category=categories[(d + j) % len(categories)],
                review_score=84 + j,
            )
            if is_ser:
                all_series_ids.add(hid)

    # Dec: 1..28 active with 7 each (196 total), 29..31 reserved via --reserve-days
    for d in range(1, 29):
        ds = f"2026-12-{d:02d}"
        for j in range(7):
            is_ser = d in (2, 15) and j == 0
            hid = _insert_hotspot(
                con,
                title=f"Dec {d}-{j}",
                topic_date=ds,
                series_key="llm-arch-inference" if is_ser else None,
                lesson_order=1 if d == 2 else (2 if d == 15 else None),
                category=categories[(d + j) % len(categories)],
                review_score=86 + j,
            )
            if is_ser:
                all_series_ids.add(hid)
    con.commit()
    con.close()

    # Apply trim-months
    rc, res1 = _run_drip(
        drip,
        [
            "--db", str(db_path),
            "--no-lock",
            "--skip-container-sync",
            "trim-months",
            "--months", "2026-10,2026-11,2026-12",
            "--reserve-days", "2026-12-29:3,2026-12-30:3,2026-12-31:3",
            "--today", "2026-12-28",
            "--seed", "42",
            "--apply",
        ],
        monkeypatch,
        capsys,
    )
    assert rc == 0
    assert res1["total_moved_to_scheduled"] > 0

    con = sqlite3.connect(db_path)
    oct_pub = con.execute("SELECT COUNT(*) FROM hot_topics WHERE status='published' AND topic_date LIKE '2026-10-%'").fetchone()[0]
    nov_pub = con.execute("SELECT COUNT(*) FROM hot_topics WHERE status='published' AND topic_date LIKE '2026-11-%'").fetchone()[0]
    dec_pub = con.execute("SELECT COUNT(*) FROM hot_topics WHERE status='published' AND topic_date LIKE '2026-12-%'").fetchone()[0]
    dec_target = con.execute("SELECT target_count FROM hotspot_release_months WHERE month='2026-12'").fetchone()[0]

    assert 92 <= oct_pub <= 105
    assert 92 <= nov_pub <= 105
    assert 92 <= dec_target <= 105
    assert dec_pub == dec_target - 9

    # Zero day stayed at 0; day 10 Nov preserved all 6 series lessons
    assert con.execute("SELECT COUNT(*) FROM hot_topics WHERE status='published' AND topic_date='2026-10-05'").fetchone()[0] == 0
    assert con.execute("SELECT COUNT(*) FROM hot_topics WHERE status='published' AND topic_date='2026-11-10'").fetchone()[0] >= 6

    # ALL curriculum series_key rows stayed published
    pub_series = {
        r[0] for r in con.execute("SELECT id FROM hot_topics WHERE status='published' AND series_key IS NOT NULL AND series_key != ''").fetchall()
    }
    assert all_series_ids.issubset(pub_series)

    # Dec 29 and Dec 30 fixed slots written; Dec 31 intentionally left out for dynamic closing
    day_rows = dict(con.execute("SELECT day, target_total FROM hotspot_release_days").fetchall())
    assert day_rows == {"2026-12-29": 3, "2026-12-30": 3}
    slots_before = con.execute("SELECT day, slots_json FROM hotspot_release_days ORDER BY day").fetchall()

    # Queue rows carry orig_topic_date and are interleaved across categories
    q_rows = con.execute(
        """
        SELECT q.hotspot_id, q.orig_topic_date, q.orig_published_at, q.status, h.status, h.primary_category
        FROM hotspot_release_queue q
        JOIN hot_topics h ON h.id = q.hotspot_id
        ORDER BY q.queue_order ASC
        """
    ).fetchall()
    assert len(q_rows) == res1["total_moved_to_scheduled"]
    assert all(r[1].startswith(("2026-10-", "2026-11-", "2026-12-")) and r[2] and r[3] == "queued" and r[4] == "scheduled" for r in q_rows)
    first_four_cats = [r[5] for r in q_rows[:4]]
    assert len(set(first_four_cats)) == 4, f"expected category interleaving, got {first_four_cats}"
    con.close()

    # Idempotent re-run without --seed moves 0 and keeps stored slots untouched
    rc2, res2 = _run_drip(
        drip,
        [
            "--db", str(db_path),
            "--no-lock",
            "--skip-container-sync",
            "trim-months",
            "--months", "2026-10,2026-11,2026-12",
            "--reserve-days", "2026-12-29:3,2026-12-30:3,2026-12-31:3",
            "--today", "2026-12-28",
            "--apply",
        ],
        monkeypatch,
        capsys,
    )
    assert rc2 == 0
    assert res2["total_moved_to_scheduled"] == 0
    con = sqlite3.connect(db_path)
    slots_after = con.execute("SELECT day, slots_json FROM hotspot_release_days ORDER BY day").fetchall()
    assert slots_after == slots_before
    con.close()


def test_trim_months_commits_metadata_even_when_zero_rows_moved(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    """Regression: trim-months --apply must commit hotspot_release_months/days even if 0 rows moved."""
    drip = _load_module(DRIP_SCRIPT, "test_drip_trim_commit")
    db_path = tmp_path / "small.db"
    _init_hotspot_db(db_path)
    con = sqlite3.connect(db_path)
    for d in range(1, 21):
        _insert_hotspot(con, title=f"Dec {d}", topic_date=f"2026-12-{d:02d}")
    con.commit()
    con.close()

    rc, res = _run_drip(
        drip,
        [
            "--db", str(db_path),
            "--no-lock",
            "--skip-container-sync",
            "trim-months",
            "--months", "2026-12",
            "--reserve-days", "2026-12-29:3,2026-12-30:3,2026-12-31:3",
            "--today", "2026-12-28",
            "--seed", "7",
            "--apply",
        ],
        monkeypatch,
        capsys,
    )
    assert rc == 0
    assert res["total_moved_to_scheduled"] == 0

    con = sqlite3.connect(db_path)
    assert con.execute("SELECT COUNT(*) FROM hotspot_release_months WHERE month='2026-12'").fetchone()[0] == 1
    assert dict(con.execute("SELECT day, target_total FROM hotspot_release_days").fetchall()) == {
        "2026-12-29": 3,
        "2026-12-30": 3,
    }
    con.close()


def test_collect_overflow_preserves_series_and_noops_after_until(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_collect")
    db_path = tmp_path / "collect.db"
    _init_hotspot_db(db_path)
    con = sqlite3.connect(db_path)
    ser_ids = set()
    # 2026-12-29: 4 series lessons (> daily_cap=3) + 5 non-series -> keep all 4 series, collect 5 non-series
    for j in range(4):
        ser_ids.add(
            _insert_hotspot(
                con,
                title=f"Dec29 Ser {j}",
                topic_date="2026-12-29",
                series_key="rag-retrieval-systems",
                lesson_order=j + 1,
                review_score=80,
            )
        )
    for j in range(5):
        _insert_hotspot(con, title=f"Dec29 Frontier {j}", topic_date="2026-12-29", review_score=90 + j)
    # 2026-12-30: 0 series + 8 non-series -> keep top 3 by score, collect 5
    for j in range(8):
        _insert_hotspot(con, title=f"Dec30 Frontier {j}", topic_date="2026-12-30", review_score=80 + j)
    # 2026-12-31: 6 non-series -> must no-op with --until 2026-12-30
    for j in range(6):
        _insert_hotspot(con, title=f"Dec31 Frontier {j}", topic_date="2026-12-31", review_score=85)
    con.commit()
    con.close()

    rc, r29 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "collect-overflow", "--date", "2026-12-29", "--until", "2026-12-30", "--daily-cap", "3", "--apply"],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and r29["collected"] == 5 and r29["kept"] == 4

    # Idempotent re-run on 2026-12-29
    rc, r29_b = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "collect-overflow", "--date", "2026-12-29", "--until", "2026-12-30", "--daily-cap", "3", "--apply"],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and r29_b["collected"] == 0

    rc, r30 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "collect-overflow", "--date", "2026-12-30", "--until", "2026-12-30", "--daily-cap", "3", "--apply"],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and r30["collected"] == 5 and r30["kept"] == 3

    rc, r31 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "collect-overflow", "--date", "2026-12-31", "--until", "2026-12-30", "--daily-cap", "3", "--apply"],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and r31["action"] == "noop_after_until"

    con = sqlite3.connect(db_path)
    kept_ser = {r[0] for r in con.execute("SELECT id FROM hot_topics WHERE status='published' AND topic_date='2026-12-29'").fetchall()}
    assert kept_ser == ser_ids
    assert con.execute("SELECT COUNT(*) FROM hot_topics WHERE status='published' AND topic_date='2026-12-31'").fetchone()[0] == 6
    con.close()


def test_requeue_previously_released_row_does_not_strand(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    """Regression: re-collecting a previously released article must flip queue status back to 'queued'."""
    drip = _load_module(DRIP_SCRIPT, "test_drip_requeue")
    db_path = tmp_path / "requeue.db"
    _init_hotspot_db(db_path)
    con = sqlite3.connect(db_path)
    drip.ensure_tables(con)
    hid1 = _insert_hotspot(con, title="Keep1", topic_date="2026-12-30", review_score=99)
    hid2 = _insert_hotspot(con, title="ReCollected", topic_date="2026-12-30", review_score=80)
    con.execute(
        "INSERT INTO hotspot_release_queue (hotspot_id, orig_topic_date, orig_published_at, queue_order, scheduled_for, status, released_at, created_at) "
        "VALUES (?, '2026-10-01', '2026-10-01 10:00:00', 1, '2026-12-30 09:00:00', 'released', '2026-12-30 09:05:00', '2026-12-28 00:00:00')",
        (hid2,),
    )
    con.commit()
    con.close()

    rc, out = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "collect-overflow", "--date", "2026-12-30", "--until", "2026-12-30", "--daily-cap", "1", "--apply"],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and out["collected_ids"] == [hid2]

    con = sqlite3.connect(db_path)
    assert con.execute("SELECT status FROM hot_topics WHERE id=?", (hid1,)).fetchone()[0] == "published"
    assert con.execute("SELECT status FROM hot_topics WHERE id=?", (hid2,)).fetchone()[0] == "scheduled"
    q_status, rel_at = con.execute("SELECT status, released_at FROM hotspot_release_queue WHERE hotspot_id=?", (hid2,)).fetchone()
    assert q_status == "queued" and rel_at is None
    con.close()


# ---------------------------------------------------------------------------
# drip_release.py release-due simulations & edge cases
# ---------------------------------------------------------------------------

def _seed_queue(db_path: Path, count: int) -> None:
    drip = _load_module(DRIP_SCRIPT, "test_drip_seed_helper")
    _init_hotspot_db(db_path)
    con = sqlite3.connect(db_path)
    drip.ensure_tables(con)
    for i in range(count):
        hid = _insert_hotspot(
            con,
            title=f"Queued {i}",
            topic_date="2026-10-01",
            status="scheduled",
            review_score=90,
        )
        con.execute(
            "INSERT INTO hotspot_release_queue (hotspot_id, orig_topic_date, orig_published_at, queue_order, status, created_at) "
            "VALUES (?, '2026-10-01', '2026-10-01 12:00:00', ?, 'queued', '2026-12-28 00:00:00')",
            (hid, i + 1),
        )
    con.commit()
    con.close()


def test_release_due_full_12_month_zero_fresh_and_leap_feb(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_sim12")
    db_path = tmp_path / "sim12.db"
    # 12 months in 2027 (max 105*12=1260) + leap Feb 2028 (105)
    _seed_queue(db_path, 1400)

    day = dt.date(2027, 1, 1)
    end = dt.date(2027, 12, 31)
    while day <= end:
        rc, _ = _run_drip(
            drip,
            [
                "--db", str(db_path),
                "--no-lock",
                "--skip-container-sync",
                "release-due",
                "--start-date", "2027-01-01",
                "--now", f"{day.isoformat()}T23:59:00+08:00",
                "--seed", str(20270000 + day.timetuple().tm_yday),
                "--apply",
            ],
            monkeypatch,
            capsys,
        )
        assert rc == 0
        day += dt.timedelta(days=1)

    # Also run leap-year February 2028 (29 days)
    for d in range(1, 30):
        rc, _ = _run_drip(
            drip,
            [
                "--db", str(db_path),
                "--no-lock",
                "--skip-container-sync",
                "release-due",
                "--start-date", "2027-01-01",
                "--now", f"2028-02-{d:02d}T23:59:00+08:00",
                "--seed", str(20280200 + d),
                "--apply",
            ],
            monkeypatch,
            capsys,
        )
        assert rc == 0

    con = sqlite3.connect(db_path)
    month_counts = dict(
        con.execute("SELECT substr(topic_date,1,7), COUNT(*) FROM hot_topics WHERE status='published' GROUP BY 1").fetchall()
    )
    day_counts = dict(
        con.execute("SELECT topic_date, COUNT(*) FROM hot_topics WHERE status='published' GROUP BY 1").fetchall()
    )
    month_targets = dict(con.execute("SELECT month, target_count FROM hotspot_release_months").fetchall())
    # Verify frontmatter topic_date was updated on released articles
    sample_md, sample_date = con.execute("SELECT analysis_md, topic_date FROM hot_topics WHERE status='published' LIMIT 1").fetchone()
    con.close()

    assert f"topic_date: '{sample_date}'" in sample_md
    for m in range(1, 13):
        ym = f"2027-{m:02d}"
        assert 92 <= month_counts[ym] <= 105, f"{ym}: {month_counts[ym]}"
        assert month_counts[ym] == month_targets[ym]
        for d in range(1, calendar.monthrange(2027, m)[1] + 1):
            ds = f"{ym}-{d:02d}"
            assert 1 <= day_counts.get(ds, 0) <= 4, f"{ds}: {day_counts.get(ds, 0)}"

    assert 92 <= month_counts["2028-02"] <= 105
    assert month_counts["2028-02"] == month_targets["2028-02"]
    for d in range(1, 30):
        ds = f"2028-02-{d:02d}"
        assert 1 <= day_counts.get(ds, 0) <= 4, f"{ds}: {day_counts.get(ds, 0)}"


def test_release_due_6_month_with_random_fresh_articles(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_sim6_fresh")
    db_path = tmp_path / "sim6_fresh.db"
    _seed_queue(db_path, 700)
    fresh_rng = random.Random(2027)

    day = dt.date(2027, 1, 1)
    end = dt.date(2027, 6, 30)
    while day <= end:
        ds = day.isoformat()
        fresh_n = fresh_rng.randint(1, 2)
        con = sqlite3.connect(db_path)
        for j in range(fresh_n):
            _insert_hotspot(con, title=f"Fresh {ds}-{j}", topic_date=ds, published_at=f"{ds} 07:{j:02d}:00", status="published")
        con.commit()
        con.close()

        rc, res = _run_drip(
            drip,
            [
                "--db", str(db_path),
                "--no-lock",
                "--skip-container-sync",
                "release-due",
                "--start-date", "2027-01-01",
                "--now", f"{ds}T23:59:00+08:00",
                "--seed", str(1000 + day.timetuple().tm_yday),
                "--apply",
            ],
            monkeypatch,
            capsys,
        )
        assert rc == 0
        # Automatic deduction: released <= max(0, target_total - fresh_n)
        assert len(res["released_ids"]) == max(0, res["target_total"] - fresh_n)
        day += dt.timedelta(days=1)

    con = sqlite3.connect(db_path)
    month_counts = dict(
        con.execute("SELECT substr(topic_date,1,7), COUNT(*) FROM hot_topics WHERE status='published' GROUP BY 1").fetchall()
    )
    day_counts = dict(
        con.execute("SELECT topic_date, COUNT(*) FROM hot_topics WHERE status='published' GROUP BY 1").fetchall()
    )
    con.close()

    for m in range(1, 7):
        ym = f"2027-{m:02d}"
        assert 92 <= month_counts[ym] <= 105, f"{ym}: {month_counts[ym]}"
        for d in range(1, calendar.monthrange(2027, m)[1] + 1):
            ds = f"{ym}-{d:02d}"
            assert 1 <= day_counts.get(ds, 0) <= 4, f"{ds}: {day_counts.get(ds, 0)}"


def test_release_due_midday_progressive_and_idempotent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_midday")
    db_path = tmp_path / "midday.db"
    _seed_queue(db_path, 10)
    con = sqlite3.connect(db_path)
    # Fix day plan to 3 known slots on 2027-01-10
    con.execute(
        "INSERT INTO hotspot_release_days (day, month, target_total, slots_json, created_at) "
        "VALUES ('2027-01-10', '2027-01', 3, ?, '2027-01-10 00:00:00')",
        (json.dumps(["2027-01-10 09:00:00", "2027-01-10 14:00:00", "2027-01-10 19:00:00"]),),
    )
    con.commit()
    con.close()

    # 08:30: nothing due yet
    rc, r0 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "release-due", "--start-date", "2027-01-01", "--now", "2027-01-10T08:30:00+08:00", "--apply"],
        monkeypatch, capsys,
    )
    assert rc == 0 and r0["released_ids"] == [] and r0["due_slots"] == 0

    # 09:05: 1st slot due -> releases 1 drip article
    rc, r1 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "release-due", "--start-date", "2027-01-01", "--now", "2027-01-10T09:05:00+08:00", "--apply"],
        monkeypatch, capsys,
    )
    assert rc == 0 and len(r1["released_ids"]) == 1

    # Fresh article lands at 12:00 CST -> consumes the 14:00 slot automatically
    con = sqlite3.connect(db_path)
    _insert_hotspot(con, title="MiddayFresh", topic_date="2027-01-10", published_at="2027-01-10 12:00:00", status="published")
    con.commit()
    con.close()

    rc, r2 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "release-due", "--start-date", "2027-01-01", "--now", "2027-01-10T14:05:00+08:00", "--apply"],
        monkeypatch, capsys,
    )
    assert rc == 0 and r2["due_slots"] == 2 and r2["published_before"] == 2 and r2["released_ids"] == []

    # 19:05: 3rd slot due -> releases 1 final drip article (total = 1 drip + 1 fresh + 1 drip = 3)
    rc, r3 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "release-due", "--start-date", "2027-01-01", "--now", "2027-01-10T19:05:00+08:00", "--apply"],
        monkeypatch, capsys,
    )
    assert rc == 0 and len(r3["released_ids"]) == 1

    # Re-run at 19:20: idempotent no-op
    rc, r4 = _run_drip(
        drip,
        ["--db", str(db_path), "--no-lock", "--skip-container-sync", "release-due", "--start-date", "2027-01-01", "--now", "2027-01-10T19:20:00+08:00", "--apply"],
        monkeypatch, capsys,
    )
    assert rc == 0 and r4["released_ids"] == [] and r4["published_before"] == 3


def test_release_due_dry_run_readonly_tz_conversion_and_empty_topic_date(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_misc")
    db_path = tmp_path / "misc.db"
    _init_hotspot_db(db_path)

    # Dry-run before tables exist must NOT create hotspot_release_* tables
    rc, dry_res = _run_drip(
        drip,
        [
            "--db", str(db_path),
            "--no-lock",
            "release-due",
            "--start-date", "2027-01-01",
            "--now", "2027-01-01T12:00:00+08:00",
            "--seed", "1",
            "--dry-run",
        ],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and dry_res["mode"] == "DRY-RUN" and dry_res["remaining_queue"] == 0
    con = sqlite3.connect(db_path)
    tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert tables - {"sqlite_sequence"} == {"hot_topics"}

    # Insert an article with empty string topic_date='' and published_at in 2027-01-01
    _insert_hotspot(con, title="EmptyDate", topic_date="", published_at="2027-01-01 08:00:00", status="published")
    con.commit()
    con.close()

    # UTC 2026-12-31T16:30:00+00:00 == CST 2027-01-01 00:30:00 (must pass start-date=2027-01-01!)
    rc, tz_res = _run_drip(
        drip,
        [
            "--db", str(db_path),
            "--no-lock",
            "--skip-container-sync",
            "release-due",
            "--start-date", "2027-01-01",
            "--now", "2026-12-31T16:30:00+00:00",
            "--seed", "1",
            "--apply",
        ],
        monkeypatch,
        capsys,
    )
    assert rc == 0
    assert tz_res["day"] == "2027-01-01"
    assert tz_res["now"] == "2027-01-01 00:30:00"
    # Empty topic_date='' must still be counted in published_before via NULLIF fallback
    assert tz_res["published_before"] == 1

    # Before start-date must no-op
    rc, pre_res = _run_drip(
        drip,
        [
            "--db", str(db_path),
            "--no-lock",
            "release-due",
            "--start-date", "2027-01-02",
            "--now", "2027-01-01T23:59:00+08:00",
            "--apply",
        ],
        monkeypatch,
        capsys,
    )
    assert rc == 0 and pre_res["action"] == "before_start_date"


def test_replace_frontmatter_topic_date_variants():
    drip = _load_module(DRIP_SCRIPT, "test_drip_fm")
    rep = drip.replace_frontmatter_topic_date

    # Existing single/double/unquoted topic_date; must not touch topic_date_orig or body HR
    md = "---\ntitle: 'Demo'\ntopic_date: \"2026-10-12\"\ntopic_date_orig: '2026-09-01'\n---\n\n---\nbody"
    out = rep(md, "2027-01-15")
    assert "topic_date: '2027-01-15'" in out
    assert "topic_date_orig: '2026-09-01'" in out
    assert out.endswith("\n---\n\n---\nbody")

    # Missing topic_date -> inserted cleanly
    md_no_date = "---\ntitle: 'Demo'\n---\nbody"
    assert rep(md_no_date, "2027-02-01") == "---\ntitle: 'Demo'\ntopic_date: '2027-02-01'\n---\nbody"

    # CRLF preservation
    md_crlf = "---\r\ntitle: 'Demo'\r\ntopic_date: 2026-10-01\r\n---\r\nbody"
    assert rep(md_crlf, "2027-03-04") == "---\r\ntitle: 'Demo'\r\ntopic_date: '2027-03-04'\r\n---\r\nbody"
    md_crlf_add = "---\r\ntitle: 'Demo'\r\n---\r\nbody"
    assert rep(md_crlf_add, "2027-03-04") == "---\r\ntitle: 'Demo'\r\ntopic_date: '2027-03-04'\r\n---\r\nbody"

    # Closing fence at EOF without trailing newline
    md_eof = "---\ntitle: 'Demo'\ntopic_date: '2026-10-01'\n---"
    assert rep(md_eof, "2027-05-06") == "---\ntitle: 'Demo'\ntopic_date: '2027-05-06'\n---"

    # No frontmatter or malformed -> unchanged
    assert rep("# No frontmatter\nbody", "2027-01-01") == "# No frontmatter\nbody"
    assert rep("---abc\nfoo\n---\nbody", "2027-01-01") == "---abc\nfoo\n---\nbody"
    assert rep("", "2027-01-01") == ""


def test_cmd_status_readonly_windows_and_linux_uri(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    drip = _load_module(DRIP_SCRIPT, "test_drip_status")
    # Include a space in directory name to verify URI percent-encoding on Windows
    spaced_dir = tmp_path / "dir with space"
    spaced_dir.mkdir()
    db_path = spaced_dir / "blog.db"
    _seed_queue(db_path, 197)
    con = sqlite3.connect(db_path)
    _insert_hotspot(con, title="Pub1", topic_date="2026-12-28", status="published")
    _insert_hotspot(con, title="PubEmpty", topic_date="", published_at="2026-12-28 09:00:00", status="published")
    con.commit()
    con.close()

    rc, status = _run_drip(drip, ["--db", str(db_path), "status"], monkeypatch, capsys)
    assert rc == 0
    assert status["hot_topics_by_status"] == {"published": 2, "scheduled": 197}
    assert status["published_by_month"] == {"2026-12": 2}
    assert status["release_queue_by_status"] == {"queued": 197}
    assert status["estimated_runway_months_at_98"] == 2.0

    # Verify Linux-style URI generation contract used by cmd_status
    linux_uri = f"{PurePosixPath('/data/blog/data/blog.db').as_uri()}?mode=ro"
    assert linux_uri == "file:///data/blog/data/blog.db?mode=ro"
    win_uri = f"{db_path.resolve().as_uri()}?mode=ro"
    assert "%20" in win_uri and win_uri.endswith("?mode=ro")
