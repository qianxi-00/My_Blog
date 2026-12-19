#!/usr/bin/env python3
"""高产档日报：当天发布数 / 失败数 / 平均耗时 / 图片与表格达标率 / 质量分与待精修池水位。"""
from __future__ import annotations

import argparse
import datetime as dt
import os
from pathlib import Path
import sqlite3
import sys

DB = "/data/blog/data/blog.db"


def _connect_readonly(db_path: str, timeout: float = 30.0) -> sqlite3.Connection:
    """以 SQLite URI 只读模式（?mode=ro）打开数据库，严禁开启写事务或创建 -wal/-shm。"""
    raw = str(db_path or "").strip()
    if raw == ":memory:":
        return sqlite3.connect(":memory:", timeout=timeout)
    if raw.startswith("file:"):
        if "mode=" not in raw:
            sep = "&" if "?" in raw else "?"
            uri = f"{raw}{sep}mode=ro"
        else:
            uri = raw
    else:
        uri = f"{Path(raw).expanduser().resolve().as_uri()}?mode=ro"
    con = sqlite3.connect(uri, uri=True, timeout=timeout)
    con.execute("PRAGMA query_only = ON")
    return con


def _table_columns(con: sqlite3.Connection, table_name: str) -> set[str]:
    """安全探测表列集合；表不存在时返回空集合。"""
    exists = con.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (table_name,),
    ).fetchone()
    if not exists:
        return set()
    return {str(row[1]) for row in con.execute(f"PRAGMA table_info({table_name})").fetchall()}


def collect_daily_report(db_path: str, day: str) -> dict[str, object]:
    """以只读方式采集高产档日报及 v6 质量/精修池遥测（缺表/缺列/空表 100% 容错）。"""
    pub = 0
    jobs: list[tuple[str, int]] = []
    avg_seconds = 0
    no_img: list[int] = []
    no_tbl: list[int] = []
    bank: list[tuple[str, int]] = []

    today_90_plus = 0
    today_scored_count = 0
    today_avg_score: float | None = None
    all_90_plus = 0
    all_scored_count = 0
    all_avg_score: float | None = None

    today_polish_jobs = 0
    all_polish_jobs = 0
    rework_pending = 0
    rework_running = 0

    con = _connect_readonly(db_path, timeout=30.0)
    try:
        ht_cols = _table_columns(con, "hot_topics")
        if {"status", "published_at"}.issubset(ht_cols):
            pub = int(
                con.execute(
                    "SELECT COUNT(*) FROM hot_topics WHERE status='published' AND date(published_at)=?",
                    (day,),
                ).fetchone()[0]
                or 0
            )
            if {"id", "title", "analysis_md"}.issubset(ht_cols):
                rows = con.execute(
                    "SELECT id, title, analysis_md FROM hot_topics WHERE status='published' AND date(published_at)=?",
                    (day,),
                ).fetchall()
                for tid, _title, md in rows:
                    md = md or ""
                    if "![" not in md:
                        no_img.append(tid)
                    if md.count("| ---") < 2:
                        no_tbl.append(tid)

            if "review_score" in ht_cols:
                t_row = con.execute(
                    "SELECT COUNT(CASE WHEN review_score >= 90 THEN 1 END), "
                    "COUNT(review_score), AVG(review_score) "
                    "FROM hot_topics "
                    "WHERE status='published' AND date(published_at)=? AND review_score IS NOT NULL",
                    (day,),
                ).fetchone()
                if t_row:
                    today_90_plus = int(t_row[0] or 0)
                    today_scored_count = int(t_row[1] or 0)
                    today_avg_score = round(float(t_row[2]), 1) if t_row[2] is not None else None

                a_row = con.execute(
                    "SELECT COUNT(CASE WHEN review_score >= 90 THEN 1 END), "
                    "COUNT(review_score), AVG(review_score) "
                    "FROM hot_topics "
                    "WHERE status='published' AND review_score IS NOT NULL"
                ).fetchone()
                if a_row:
                    all_90_plus = int(a_row[0] or 0)
                    all_scored_count = int(a_row[1] or 0)
                    all_avg_score = round(float(a_row[2]), 1) if a_row[2] is not None else None

        job_cols = _table_columns(con, "hotspot_gen_jobs")
        if {"status", "scheduled_at"}.issubset(job_cols):
            jobs = [
                (str(s), int(c or 0))
                for s, c in con.execute(
                    "SELECT status, COUNT(*) FROM hotspot_gen_jobs WHERE date(scheduled_at)=? GROUP BY status",
                    (day,),
                ).fetchall()
            ]
            today_polish_jobs = int(
                con.execute(
                    "SELECT COUNT(*) FROM hotspot_gen_jobs "
                    "WHERE date(scheduled_at)=? AND LOWER(status) IN ('polish_pending', 'polishing')",
                    (day,),
                ).fetchone()[0]
                or 0
            )
            all_polish_jobs = int(
                con.execute(
                    "SELECT COUNT(*) FROM hotspot_gen_jobs "
                    "WHERE LOWER(status) IN ('polish_pending', 'polishing')"
                ).fetchone()[0]
                or 0
            )
            if {"started_at", "finished_at"}.issubset(job_cols):
                avg = con.execute(
                    "SELECT AVG((julianday(finished_at)-julianday(started_at))*86400) FROM hotspot_gen_jobs "
                    "WHERE date(scheduled_at)=? AND status='done'",
                    (day,),
                ).fetchone()[0]
                avg_seconds = round(avg or 0)

        bank_cols = _table_columns(con, "hotspot_topic_bank")
        if "status" in bank_cols:
            bank = [
                (str(s), int(c or 0))
                for s, c in con.execute(
                    "SELECT status, COUNT(*) FROM hotspot_topic_bank GROUP BY status"
                ).fetchall()
            ]

        rework_cols = _table_columns(con, "hotspot_rework_jobs")
        if "status" in rework_cols:
            rw_rows = con.execute(
                "SELECT LOWER(status), COUNT(*) FROM hotspot_rework_jobs "
                "WHERE LOWER(status) IN ('pending', 'running') GROUP BY LOWER(status)"
            ).fetchall()
            for st, cnt in rw_rows:
                if st == "pending":
                    rework_pending = int(cnt or 0)
                elif st == "running":
                    rework_running = int(cnt or 0)
    finally:
        con.close()

    return {
        "day": day,
        "published": pub,
        "jobs": jobs,
        "avg_seconds": avg_seconds,
        "no_img": no_img,
        "no_tbl": no_tbl,
        "bank": bank,
        "today_90_plus": today_90_plus,
        "today_scored_count": today_scored_count,
        "today_avg_score": today_avg_score,
        "all_90_plus": all_90_plus,
        "all_scored_count": all_scored_count,
        "all_avg_score": all_avg_score,
        "today_polish_jobs": today_polish_jobs,
        "all_polish_jobs": all_polish_jobs,
        "rework_pending": rework_pending,
        "rework_running": rework_running,
    }


def format_daily_report(report: dict[str, object]) -> str:
    """格式化高产档日报文本（保持既有 6 行兼容，增量追加质量分与待精修池水位）。"""
    day = report["day"]
    pub = report["published"]
    jobs = report["jobs"]
    avg_seconds = report["avg_seconds"]
    no_img = report["no_img"]
    no_tbl = report["no_tbl"]
    bank = report["bank"]

    today_avg_str = (
        f"{report['today_avg_score']:.1f}" if report["today_avg_score"] is not None else "N/A"
    )
    all_avg_str = (
        f"{report['all_avg_score']:.1f}" if report["all_avg_score"] is not None else "N/A"
    )

    lines = [
        f"[{day}] 已发布 {pub} 篇",
        "任务状态: " + ", ".join(f"{s}={c}" for s, c in jobs),
        f"平均单篇耗时: {avg_seconds} 秒",
        f"缺图文章: {no_img if no_img else '无'}",
        f"表格不足 2 张: {no_tbl if no_tbl else '无'}",
        "选题库: " + ", ".join(f"{s}={c}" for s, c in bank),
        (
            f"质量评分: 当日 90+ 殿堂 {report['today_90_plus']} 篇 / 均分 {today_avg_str}"
            f"（计分 {report['today_scored_count']} 篇）；"
            f"全库 90+ 殿堂 {report['all_90_plus']} 篇 / 均分 {all_avg_str}"
            f"（计分 {report['all_scored_count']} 篇）"
        ),
        (
            f"待精修池(polish_pending): 任务队列当日 {report['today_polish_jobs']} / "
            f"全库 {report['all_polish_jobs']}；"
            f"精修工单待处理 {report['rework_pending']} / 进行中 {report['rework_running']}"
        ),
    ]
    return "\n".join(lines)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="高产档日报与质量水位统计")
    ap.add_argument("day", nargs="?", default="", help="日期 YYYY-MM-DD（默认当天）")
    ap.add_argument("--db", default="", help="SQLite 数据库路径（默认 BLOG_DB_PATH 或生产库）")
    return ap.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    day = args.day or dt.date.today().isoformat()
    db_path = args.db or os.environ.get("BLOG_DB_PATH") or DB
    report = collect_daily_report(db_path, day)
    print(format_daily_report(report))
    return 0


if __name__ == "__main__":
    sys.exit(main())
