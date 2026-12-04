#!/usr/bin/env python3
"""高产档日报：当天发布数 / 失败数 / 平均耗时 / 图片与表格达标率。"""
from __future__ import annotations

import datetime as dt
import sqlite3
import sys

DB = "/data/blog/data/blog.db"


def main() -> int:
    day = sys.argv[1] if len(sys.argv) > 1 else dt.date.today().isoformat()
    con = sqlite3.connect(DB, timeout=30)
    pub = con.execute(
        "SELECT COUNT(*) FROM hot_topics WHERE status='published' AND date(published_at)=?", (day,)
    ).fetchone()[0]
    jobs = con.execute(
        "SELECT status, COUNT(*) FROM hotspot_gen_jobs WHERE date(scheduled_at)=? GROUP BY status", (day,)
    ).fetchall()
    avg = con.execute(
        "SELECT AVG((julianday(finished_at)-julianday(started_at))*86400) FROM hotspot_gen_jobs "
        "WHERE date(scheduled_at)=? AND status='done'", (day,)
    ).fetchone()[0]
    rows = con.execute(
        "SELECT id, title, analysis_md FROM hot_topics WHERE status='published' AND date(published_at)=?", (day,)
    ).fetchall()
    no_img, no_tbl = [], []
    for tid, title, md in rows:
        md = md or ""
        if "![" not in md:
            no_img.append(tid)
        if md.count("| ---") < 2:
            no_tbl.append(tid)
    bank = con.execute("SELECT status, COUNT(*) FROM hotspot_topic_bank GROUP BY status").fetchall()
    print(f"[{day}] 已发布 {pub} 篇")
    print("任务状态: " + ", ".join(f"{s}={c}" for s, c in jobs))
    print(f"平均单篇耗时: {round(avg or 0)} 秒")
    print(f"缺图文章: {no_img if no_img else '无'}")
    print(f"表格不足 2 张: {no_tbl if no_tbl else '无'}")
    print("选题库: " + ", ".join(f"{s}={c}" for s, c in bank))
    return 0


if __name__ == "__main__":
    sys.exit(main())