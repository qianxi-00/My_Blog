#!/usr/bin/env python3
"""Safely migrate My_image GitHub raw figure URLs to local same-origin `/figures/...`.

Rewrites:
  https://raw.githubusercontent.com/qianxi-00/My_image/main/blog/images/<rel>
  https://raw.githubusercontent.com/qianxi-00/My_image/refs/heads/main/blog/images/<rel>
to:
  /figures/<rel>

SAFETY INVARIANTS:
  1. ONLY rewrites a URL if the exact file `<figures_root>/<rel>` exists locally
     and is a non-empty regular file (prevents broken images!).
  2. Supports `--dry-run` for zero-mutation audit.
  3. Before any live write, creates a hot SQLite online backup (`conn.backup()`)
     unless `--skip-backup` is explicitly specified.
  4. Keeps `My_image` URLs untouched for any figure not present on local disk.
  5. Updates both primary tables (`hot_topics`, `articles`) and vertical body
     tables (`hot_topic_bodies`, `article_bodies`) if present.
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import re
import sqlite3
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple
from urllib.parse import unquote

FIGURE_URL_RE = re.compile(
    r"https://raw\.githubusercontent\.com/qianxi-00/My_image/(?:refs/heads/)?main/blog/images/([^\s)\"'<>]+)",
    re.IGNORECASE,
)


def _default_db_path() -> Path:
    for candidate in (
        os.environ.get("DB_PATH"),
        "/data/blog/data/blog.db",
        "/data/blog.db",
    ):
        if candidate and Path(candidate).is_file():
            return Path(candidate)
    return Path(os.environ.get("DB_PATH") or "/data/blog/data/blog.db")


def _default_figures_root() -> Path:
    for candidate in (
        os.environ.get("FIGURES_LOCAL_ROOT"),
        "/data/blog/data/pipeline/figures/blog/images",
        "/data/pipeline/figures/blog/images",
    ):
        if candidate and Path(candidate).is_dir():
            return Path(candidate)
    return Path("/data/blog/data/pipeline/figures/blog/images")


def _verify_local_figure(figures_root: Path, rel_path: str) -> bool:
    cleaned = unquote(rel_path).lstrip("/")
    if not cleaned or ".." in Path(cleaned).parts:
        return False
    try:
        candidate = (figures_root / cleaned).resolve()
        root_resolved = figures_root.resolve()
        candidate.relative_to(root_resolved)
    except (ValueError, OSError):
        return False
    return candidate.is_file() and candidate.stat().st_size > 0


def rewrite_text(
    text: str,
    figures_root: Path,
    url_prefix: str,
    stats: Dict[str, int],
    missing_samples: List[str],
) -> Tuple[str, int]:
    """Rewrite verified local figure URLs inside `text`. Returns `(new_text, replaced_count)`."""
    if not text or "raw.githubusercontent.com/qianxi-00/My_image/" not in text:
        return text, 0

    replaced = 0
    prefix = url_prefix.rstrip("/")

    def _sub(match: re.Match[str]) -> str:
        nonlocal replaced
        rel = match.group(1)
        stats["urls_found"] += 1
        if _verify_local_figure(figures_root, rel):
            stats["urls_rewritten"] += 1
            replaced += 1
            return f"{prefix}/{rel}"
        stats["urls_missing_local"] += 1
        if len(missing_samples) < 20 and rel not in missing_samples:
            missing_samples.append(rel)
        return match.group(0)

    new_text = FIGURE_URL_RE.sub(_sub, text)
    return new_text, replaced


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
        (table_name,),
    ).fetchone()
    return row is not None


def _backup_sqlite(src_conn: sqlite3.Connection, backup_dir: Path) -> Path:
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    dst_path = backup_dir / f"blog.db.pre-figures-migrate-{ts}.bak"
    dst_conn = sqlite3.connect(str(dst_path))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
    return dst_path


def _migrate_column(
    conn: sqlite3.Connection,
    table: str,
    pk_col: str,
    text_col: str,
    figures_root: Path,
    url_prefix: str,
    dry_run: bool,
    stats: Dict[str, int],
    missing_samples: List[str],
) -> int:
    if not _table_exists(conn, table):
        return 0

    rows = conn.execute(
        f"SELECT {pk_col}, {text_col} FROM {table} WHERE {text_col} LIKE '%raw.githubusercontent.com/qianxi-00/My_image/%'"
    ).fetchall()

    updates: List[Tuple[str, Any]] = []
    for pk, content in rows:
        new_content, count = rewrite_text(
            content or "", figures_root, url_prefix, stats, missing_samples
        )
        if count > 0 and new_content != content:
            updates.append((new_content, pk))

    if updates and not dry_run:
        # Commit in small batches to avoid holding long SQLite write locks
        for i in range(0, len(updates), 50):
            chunk = updates[i : i + 50]
            conn.executemany(
                f"UPDATE {table} SET {text_col} = ? WHERE {pk_col} = ?",
                chunk,
            )
            conn.commit()

    print(f"  [{table}.{text_col}] scanned={len(rows)} rows_updated={len(updates)}")
    return len(updates)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Safely rewrite verified My_image raw URLs to local /figures/ URLs"
    )
    parser.add_argument("--db", type=Path, default=_default_db_path(), help="Path to SQLite blog.db")
    parser.add_argument(
        "--figures-root",
        type=Path,
        default=_default_figures_root(),
        help="Host directory mapped to /figures/ (default /data/blog/data/pipeline/figures/blog/images)",
    )
    parser.add_argument("--url-prefix", default="/figures", help="Target URL prefix (default /figures)")
    parser.add_argument(
        "--backup-dir",
        type=Path,
        default=Path("/tmp/blog-db-backups"),
        help="Directory for pre-migration SQLite hot backup",
    )
    parser.add_argument("--dry-run", action="store_true", help="Verify and report without modifying DB")
    parser.add_argument("--skip-backup", action="store_true", help="Skip automatic DB backup (not recommended)")
    args = parser.parse_args()

    if not args.db.is_file():
        print(f"ERROR: DB file not found: {args.db}", file=sys.stderr)
        return 1
    if not args.figures_root.is_dir():
        print(f"ERROR: Figures directory not found: {args.figures_root}", file=sys.stderr)
        return 1

    conn = sqlite3.connect(str(args.db), timeout=30.0)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")

    stats = {"urls_found": 0, "urls_rewritten": 0, "urls_missing_local": 0}
    missing_samples: List[str] = []

    try:
        if not args.dry_run and not args.skip_backup:
            bak_path = _backup_sqlite(conn, args.backup_dir)
            print(f"[backup] created hot SQLite backup: {bak_path} ({bak_path.stat().st_size} bytes)")

        total_rows = 0
        total_rows += _migrate_column(
            conn, "hot_topics", "id", "analysis_md",
            args.figures_root, args.url_prefix, args.dry_run, stats, missing_samples,
        )
        total_rows += _migrate_column(
            conn, "hot_topic_bodies", "topic_id", "analysis_md",
            args.figures_root, args.url_prefix, args.dry_run, stats, missing_samples,
        )
        total_rows += _migrate_column(
            conn, "articles", "id", "content_md",
            args.figures_root, args.url_prefix, args.dry_run, stats, missing_samples,
        )
        total_rows += _migrate_column(
            conn, "articles", "id", "cover_image",
            args.figures_root, args.url_prefix, args.dry_run, stats, missing_samples,
        )
        total_rows += _migrate_column(
            conn, "article_bodies", "article_id", "content_md",
            args.figures_root, args.url_prefix, args.dry_run, stats, missing_samples,
        )
    finally:
        conn.close()

    print(
        f"MIGRATE_FIGURES_DONE dry_run={args.dry_run} rows={total_rows} "
        f"urls_found={stats['urls_found']} rewritten={stats['urls_rewritten']} "
        f"missing_local_kept={stats['urls_missing_local']}"
    )
    if missing_samples:
        print("  Sample figures missing locally (kept on raw.githubusercontent.com):")
        for s in missing_samples[:10]:
            print(f"    - {s}")
    if not args.dry_run and total_rows > 0:
        print("  NEXT STEP: run scripts/ops/backfill_prerender.py to regenerate pre-rendered HTML/JSON!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
