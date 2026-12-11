#!/usr/bin/env python3
"""按当天配额把 hotspot_topic_bank 的选题建成 hotspot_gen_jobs，并预分配发布时间槽。

三源均衡策略：
- 优先保证每日配额中混入 HuggingFace Daily Papers（高赞论文）与 AIHOT 高分产品/开源事件；
- 按 GENRE_MIX 均衡分配 8 大主题方向，避免单一方向垄断；
- 自动跳过已入队 topic_id 与摘要过短的空壳选题。

用法：python3 enqueue_jobs.py --quota 42 --start 08:00 --end 23:00 [--date YYYY-MM-DD]
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sqlite3
import sys
from collections import defaultdict

DB = os.environ.get("BLOG_DB_PATH", "/data/blog/data/blog.db")

# 每日主题结构比例（合计 1.00，覆盖论文 7 大方向 + 产品与开源生态）
GENRE_MIX = {
    "架构与MoE": 0.16,
    "训练与数据": 0.14,
    "推理优化与系统": 0.16,
    "强化学习与对齐": 0.14,
    "记忆RAG与Agent": 0.12,
    "多模态与生成": 0.08,
    "评测与安全": 0.06,
    "产品与开源生态": 0.14,
}


def slots(day: str, start: str, end: str, n: int) -> list[str]:
    base_date = dt.date.fromisoformat(day)
    s = dt.datetime.combine(base_date, dt.time.fromisoformat(start))
    e = dt.datetime.combine(base_date, dt.time.fromisoformat(end))
    step = max(1, int((e - s).total_seconds() // max(1, n - 1)))
    return [(s + dt.timedelta(seconds=step * i)).strftime("%Y-%m-%d %H:%M:%S") for i in range(n)]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quota", type=int, default=42)
    ap.add_argument("--start", default="08:00")
    ap.add_argument("--end", default="23:00")
    ap.add_argument("--date", default="")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    day = args.date or dt.date.today().isoformat()

    con = sqlite3.connect(DB, timeout=30)
    con.execute("PRAGMA busy_timeout=15000")
    have = con.execute("SELECT COUNT(*) FROM hotspot_gen_jobs WHERE date(scheduled_at)=?", (day,)).fetchone()[0]
    need = max(0, args.quota - have)
    if need == 0:
        print(f"{day} 已有 {have} 个任务，无需入队")
        return 0

    # 拉取每个分区的高分候选（排除已入队 & 无摘要空壳），确保稀缺分区与多源不被总分前 800 挤掉
    rows = con.execute(
        """
        SELECT id, source, topic_genre, score
        FROM hotspot_topic_bank
        WHERE status = 'pending'
          AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs)
          AND (abstract IS NOT NULL AND length(trim(abstract)) >= 80)
        ORDER BY
          CASE source WHEN 'hf_daily' THEN 0 WHEN 'aihot' THEN 1 ELSE 2 END ASC,
          score DESC,
          id DESC
        LIMIT 1200
        """
    ).fetchall()
    if not rows:
        # 兜底：放宽摘要长度过滤
        rows = con.execute(
            "SELECT id, source, topic_genre, score FROM hotspot_topic_bank WHERE status='pending' "
            "AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs) ORDER BY score DESC LIMIT 800"
        ).fetchall()
    if not rows:
        print("选题库没有可用的 pending 选题")
        return 1

    by_genre: dict[str, list[tuple[int, str, float]]] = defaultdict(list)
    for tid, src, genre, sc in rows:
        by_genre[genre or "架构与MoE"].append((tid, src or "arxiv_list", float(sc or 0)))

    # 每个分区内按：hf_daily / aihot 优先 + 高分降序
    for genre, lst in by_genre.items():
        lst.sort(key=lambda x: (0 if x[1] in ("hf_daily", "aihot") else 1, -x[2]))

    picked: list[tuple[int, str, str]] = []  # (tid, source, genre)
    seen: set[int] = set()
    for genre, ratio in GENRE_MIX.items():
        cap = max(1, int(round(need * ratio)))
        for tid, src, _ in by_genre.get(genre, [])[:cap]:
            if tid not in seen and len(picked) < need:
                picked.append((tid, src, genre))
                seen.add(tid)

    # 不足配额时按整体优先级补足
    for tid, src, genre, _ in rows:
        if len(picked) >= need:
            break
        if tid not in seen:
            picked.append((tid, src or "arxiv_list", genre or "架构与MoE"))
            seen.add(tid)

    picked = picked[:need]
    # 交错不同分区与来源，使全天 08:00-23:00 发布节奏更丰富
    buckets: dict[str, list[tuple[int, str, str]]] = defaultdict(list)
    for item in picked:
        buckets[item[2]].append(item)
    interleaved: list[tuple[int, str, str]] = []
    while any(buckets.values()):
        for g in list(buckets.keys()):
            if buckets[g]:
                interleaved.append(buckets[g].pop(0))

    ts = slots(day, args.start, args.end, len(interleaved))
    if args.dry_run:
        src_stat = defaultdict(int)
        genre_stat = defaultdict(int)
        for _, s, g in interleaved:
            src_stat[s] += 1
            genre_stat[g] += 1
        print(f"[dry-run] {day} 拟入队 {len(interleaved)} 条: sources={dict(src_stat)} genres={dict(genre_stat)}")
        return 0

    n = 0
    for (tid, _, _), at in zip(interleaved, ts):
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
