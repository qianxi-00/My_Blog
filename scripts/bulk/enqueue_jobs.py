#!/usr/bin/env python3
"""按当天配额把 hotspot_topic_bank 的选题建成 hotspot_gen_jobs，并预分配发布时间槽。

用法：python3 enqueue_jobs.py --quota 36 --start 08:00 --end 23:00 [--date YYYY-MM-DD]
"""
from __future__ import annotations

import argparse
import datetime as dt
import sqlite3
import sys
from collections import defaultdict

DB = "/data/blog/data/blog.db"
# 每日主题结构比例（论文无配图会被跳过，所以配额要比目标产量略高）
GENRE_MIX = {
    "架构与MoE": 0.20,
    "训练与数据": 0.13,
    "推理优化与系统": 0.17,
    "强化学习与对齐": 0.17,
    "记忆RAG与Agent": 0.17,
    "多模态与生成": 0.10,
    "评测与安全": 0.06,
}


def slots(start: str, end: str, n: int) -> list[str]:
    s = dt.datetime.combine(dt.date.today(), dt.time.fromisoformat(start))
    e = dt.datetime.combine(dt.date.today(), dt.time.fromisoformat(end))
    step = max(1, int((e - s).total_seconds() // max(1, n - 1)))
    return [(s + dt.timedelta(seconds=step * i)).strftime("%Y-%m-%d %H:%M:%S") for i in range(n)]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quota", type=int, default=36)
    ap.add_argument("--start", default="08:00")
    ap.add_argument("--end", default="23:00")
    ap.add_argument("--date", default="")
    args = ap.parse_args()

    day = args.date or dt.date.today().isoformat()

    con = sqlite3.connect(DB, timeout=30)
    con.execute("PRAGMA busy_timeout=15000")
    have = con.execute("SELECT COUNT(*) FROM hotspot_gen_jobs WHERE date(scheduled_at)=?", (day,)).fetchone()[0]
    need = max(0, args.quota - have)
    if need == 0:
        print(f"{day} 已有 {have} 个任务，无需入队")
        return 0

    # 已经进过任务表的选题不再重复使用（UNIQUE(topic_id) 会让 INSERT 静默失败，白占配额）
    rows = con.execute(
        "SELECT id, topic_genre FROM hotspot_topic_bank WHERE status='pending' "
        "AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs) ORDER BY score DESC LIMIT 800"
    ).fetchall()
    if not rows:
        print("选题库没有可用的 pending 选题")
        return 1

    by_genre = defaultdict(list)
    for tid, genre in rows:
        by_genre[genre].append(tid)

    picked: list[tuple[int, str]] = []
    seen: set[int] = set()
    for genre, ratio in GENRE_MIX.items():
        cap = int(round(need * ratio))
        for tid in by_genre.get(genre, [])[:cap]:
            if tid not in seen:
                picked.append((tid, genre))
                seen.add(tid)
    for tid, genre in rows:
        if len(picked) >= need:
            break
        if tid not in seen:
            picked.append((tid, genre))
            seen.add(tid)
    picked = picked[:need]

    ts = slots(args.start, args.end, len(picked))
    n = 0
    for (tid, _), at in zip(picked, ts):
        try:
            con.execute(
                "INSERT INTO hotspot_gen_jobs (topic_id, status, attempts, scheduled_at) VALUES (?,?,0,?)",
                (tid, "pending", at),
            )
            n += 1
        except sqlite3.IntegrityError:
            continue
    con.commit()
    print(f"{day} 入队 {n} 条（已有 {have} 条），槽位 {ts[0] if ts else '-'} ~ {ts[-1] if ts else '-'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
