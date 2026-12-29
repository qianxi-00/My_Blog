#!/usr/bin/env python3
"""按当天配额把 hotspot_topic_bank 的选题建成 hotspot_gen_jobs，并预分配 24h 发布时间槽。

v2 高产档排期策略（默认日产 50 篇，教学 12 讲 + 前沿 38 篇 · 00:30–23:30 CST，CLI 参数可覆盖）：
1. 教学路径按期次优先有序排期：最多取 `--curriculum-quota`（默认 12）讲 `source='curriculum'` 待写讲次，
   严格按 phase1 → phase2 → phase3 → phase4 推进；同阶段跨 5 条专栏轮流挑选，且同一专栏严格按 `lesson_order ASC`
   分配递增时间槽（绝不倒序发布）。
2. 全期完结自动回补：`frontier_need = max(0, need - len(picked_curriculum))`，
   教学课全部写完后自动补满当日配额不断档。
3. 七大硬核技术分区均衡交错：按 `FRONTIER_GENRE_MIX` 均衡挑选前沿题，并与教学课按比例均匀穿插进
   `00:30–23:30` 时间槽。

用法：
  python3 enqueue_jobs.py --quota 50 --curriculum-quota 12 --start 00:30 --end 23:30 [--date YYYY-MM-DD] [--db ...]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sqlite3
import sys
from collections import defaultdict
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

DB = os.environ.get("BLOG_DB_PATH", "/data/blog/data/blog.db")

# 每日 7 大硬核 AI 技术前沿分区比例（合计 1.00）
FRONTIER_GENRE_MIX: dict[str, float] = {
    "Agent工程与框架": 0.24,
    "模型架构与基础设计": 0.20,
    "具身智能与世界模型": 0.14,
    "推理优化与系统工程": 0.14,
    "强化学习与后训练": 0.12,
    "多模态与生成机制": 0.10,
    "前沿AI框架与评测安全": 0.06,
}

# 向后兼容旧引用名
GENRE_MIX = FRONTIER_GENRE_MIX

# 历史存量 bank 分区名兼容映射，便于新旧选题库平滑过渡
LEGACY_GENRE_MAP: dict[str, str] = {
    "架构与MoE": "模型架构与基础设计",
    "训练与数据": "强化学习与后训练",
    "推理优化与系统": "推理优化与系统工程",
    "强化学习与对齐": "强化学习与后训练",
    "记忆RAG与Agent": "Agent工程与框架",
    "多模态与生成": "多模态与生成机制",
    "评测与安全": "前沿AI框架与评测安全",
}

# 一至四期专栏轮询顺序（先跑完 phase1，再按序进入 phase2 -> phase3 -> phase4）
PREFERRED_TRACK_ORDER = [
    # phase1（一期 56 讲）
    "embodied-zero-to-vla",
    "agent-engineering",
    "llm-arch-inference",
    "rl-post-training",
    "multimodal-world-models",
    # phase2（二期 60 讲）
    "gpu-kernel-triton",
    "pretrain-data-scaling",
    "rag-retrieval-systems",
    "coding-agent-systems",
    "ml-eval-benchmarks",
    # phase3（三期 60 讲）
    "ai-safety-alignment",
    "mech-interpretability",
    "ai-for-science-math",
    "distributed-train-infra",
    "multi-agent-simulation",
    # phase4（四期 60 讲）
    "edge-ondevice-ai",
    "multimodal-app-engineering",
    "autonomous-swe-devops",
    "synthetic-env-rl-gym",
    "ai-product-architecture",
]

PHASE_ORDER = {"phase1": 1, "phase2": 2, "phase3": 3, "phase4": 4}
_TRACK_PHASE_HINT = {
    k: ("phase1" if i < 5 else "phase2" if i < 10 else "phase3" if i < 15 else "phase4")
    for i, k in enumerate(PREFERRED_TRACK_ORDER)
}


def _normalize_genre(raw: str | None) -> str:
    g = (raw or "").strip()
    if g in FRONTIER_GENRE_MIX:
        return g
    if g in LEGACY_GENRE_MAP:
        return LEGACY_GENRE_MAP[g]
    return "模型架构与基础设计"


def slots(day: str, start: str, end: str, n: int) -> list[str]:
    if n <= 0:
        return []
    base_date = dt.date.fromisoformat(day)
    s = dt.datetime.combine(base_date, dt.time.fromisoformat(start))
    e = dt.datetime.combine(base_date, dt.time.fromisoformat(end))
    if n == 1:
        return [s.strftime("%Y-%m-%d %H:%M:%S")]
    step = max(1, int((e - s).total_seconds() // (n - 1)))
    return [(s + dt.timedelta(seconds=step * i)).strftime("%Y-%m-%d %H:%M:%S") for i in range(n)]


def _pick_curriculum_lessons(
    con: sqlite3.Connection,
    limit: int,
) -> list[dict[str, Any]]:
    """按 phase1 -> phase2 -> phase3 -> phase4 推进；同阶段跨专栏轮流挑选，严格保证同专栏 lesson_order ASC。"""
    if limit <= 0:
        return []

    cols = {row[1] for row in con.execute("PRAGMA table_info(hotspot_topic_bank)").fetchall()}
    has_series = "series_key" in cols and "lesson_order" in cols
    if not has_series:
        return []

    has_syl = "syllabus_json" in cols
    syl_expr = "syllabus_json" if has_syl else "NULL"
    rows = con.execute(
        f"""
        SELECT id, source, topic_genre, series_key, lesson_order, score, {syl_expr}
        FROM hotspot_topic_bank
        WHERE status = 'pending'
          AND source = 'curriculum'
          AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs)
        ORDER BY series_key ASC, COALESCE(lesson_order, 9999) ASC, id ASC
        """
    ).fetchall()
    if not rows:
        return []

    by_phase_track: dict[int, dict[str, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))
    for tid, src, genre, skey, lorder, sc, syl_raw in rows:
        track_key = (skey or "default").strip()
        phase_str = _TRACK_PHASE_HINT.get(track_key, "phase1")
        if syl_raw:
            try:
                syl = json.loads(syl_raw) if isinstance(syl_raw, str) else syl_raw
                if isinstance(syl, dict) and syl.get("phase"):
                    phase_str = str(syl["phase"]).strip()
            except Exception:
                pass
        p_rank = PHASE_ORDER.get(phase_str, 99)
        by_phase_track[p_rank][track_key].append(
            {
                "id": int(tid),
                "source": src or "curriculum",
                "genre": _normalize_genre(genre),
                "series_key": track_key,
                "phase": phase_str,
                "lesson_order": int(lorder or 0),
                "score": float(sc or 0),
                "is_curriculum": True,
            }
        )

    # 先耗尽低 phase，再进入下一 phase；同 phase 内按既定顺序跨专栏轮询，天然保证同轨道 lesson_order 递增
    picked: list[dict[str, Any]] = []
    for p_rank in sorted(by_phase_track.keys()):
        if len(picked) >= limit:
            break
        by_track = by_phase_track[p_rank]
        ordered_tracks = [k for k in PREFERRED_TRACK_ORDER if k in by_track]
        for k in sorted(by_track.keys()):
            if k not in ordered_tracks:
                ordered_tracks.append(k)
        while len(picked) < limit and any(by_track[k] for k in ordered_tracks):
            for k in ordered_tracks:
                if by_track[k] and len(picked) < limit:
                    picked.append(by_track[k].pop(0))
    return picked


def _pick_frontier_topics(
    con: sqlite3.Connection,
    need: int,
    exclude_ids: set[int],
) -> list[dict[str, Any]]:
    """按 FRONTIER_GENRE_MIX 均衡挑选前沿硬核选题，并在不同分区间交错排列。"""
    if need <= 0:
        return []

    cols = {row[1] for row in con.execute("PRAGMA table_info(hotspot_topic_bank)").fetchall()}
    has_depth = "tech_depth_score" in cols
    depth_expr = "COALESCE(tech_depth_score, 0)" if has_depth else "0"

    rows = con.execute(
        f"""
        SELECT id, source, topic_genre, score, {depth_expr}
        FROM hotspot_topic_bank
        WHERE status = 'pending'
          AND COALESCE(source, '') != 'curriculum'
          AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs)
          AND (abstract IS NOT NULL AND length(trim(abstract)) >= 80)
        ORDER BY
          CASE source
            WHEN 'hf_daily' THEN 0
            WHEN 'github_radar' THEN 1
            WHEN 'aihot' THEN 2
            ELSE 3
          END ASC,
          {depth_expr} DESC,
          score DESC,
          id DESC
        LIMIT 1500
        """
    ).fetchall()
    if not rows:
        rows = con.execute(
            f"""
            SELECT id, source, topic_genre, score, {depth_expr}
            FROM hotspot_topic_bank
            WHERE status = 'pending'
              AND COALESCE(source, '') != 'curriculum'
              AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs)
            ORDER BY score DESC, id DESC
            LIMIT 800
            """
        ).fetchall()
    if not rows:
        return []

    by_genre: dict[str, list[dict[str, Any]]] = defaultdict(list)
    all_items: list[dict[str, Any]] = []
    for tid, src, raw_genre, sc, depth in rows:
        tid_int = int(tid)
        if tid_int in exclude_ids:
            continue
        # 历史遗留纯产品生态旧行降权，优先用硬核技术分区
        is_legacy_pr = (raw_genre or "").strip() == "产品与开源生态"
        item = {
            "id": tid_int,
            "source": src or "arxiv_list",
            "genre": _normalize_genre(raw_genre),
            "raw_genre": (raw_genre or "").strip(),
            "score": float(sc or 0),
            "depth": int(depth or 0),
            "is_legacy_pr": is_legacy_pr,
            "is_curriculum": False,
        }
        all_items.append(item)
        if not is_legacy_pr:
            by_genre[item["genre"]].append(item)

    src_rank = {"hf_daily": 0, "github_radar": 1, "aihot": 2}
    for lst in by_genre.values():
        lst.sort(key=lambda x: (src_rank.get(x["source"], 3), -x["depth"], -x["score"], -x["id"]))

    picked: list[dict[str, Any]] = []
    seen = set(exclude_ids)
    for genre, ratio in FRONTIER_GENRE_MIX.items():
        cap = max(1, int(round(need * ratio)))
        for item in by_genre.get(genre, [])[:cap]:
            if item["id"] not in seen and len(picked) < need:
                picked.append(item)
                seen.add(item["id"])

    # 不足时优先从非遗留纯产品条目补齐，再兜底其余条目
    for pass_legacy in (False, True):
        if len(picked) >= need:
            break
        for item in all_items:
            if len(picked) >= need:
                break
            if item["is_legacy_pr"] != pass_legacy:
                continue
            if item["id"] not in seen:
                picked.append(item)
                seen.add(item["id"])

    picked = picked[:need]

    # 跨 7 大前沿分区轮流交错
    buckets: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in picked:
        buckets[item["genre"]].append(item)
    interleaved: list[dict[str, Any]] = []
    genre_order = [g for g in FRONTIER_GENRE_MIX if buckets.get(g)] + [
        g for g in buckets if g not in FRONTIER_GENRE_MIX
    ]
    while any(buckets[g] for g in genre_order):
        for g in genre_order:
            if buckets[g]:
                interleaved.append(buckets[g].pop(0))
    return interleaved


def interleave_schedule(
    curriculum_items: list[dict[str, Any]],
    frontier_items: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """把教学讲次均匀穿插进前沿选题序列中，并严格保持 curriculum_items 的相对顺序不变。"""
    c = len(curriculum_items)
    f = len(frontier_items)
    total = c + f
    if c == 0:
        return list(frontier_items)
    if f == 0:
        return list(curriculum_items)

    # 为每个教学讲次计算均匀分布且严格递增的目标位置
    positions: list[int] = []
    for i in range(c):
        ideal = int(round((i + 0.5) * total / c))
        ideal = max(0, min(total - 1, ideal))
        if positions and ideal <= positions[-1]:
            ideal = positions[-1] + 1
        positions.append(ideal)
    # 若末尾越界，从后往前紧凑回拉
    for i in range(c - 1, -1, -1):
        max_allowed = total - (c - i)
        if positions[i] > max_allowed:
            positions[i] = max_allowed

    pos_set = set(positions)
    result: list[dict[str, Any]] = []
    c_idx = 0
    f_idx = 0
    for slot_idx in range(total):
        if slot_idx in pos_set and c_idx < c:
            result.append(curriculum_items[c_idx])
            c_idx += 1
        elif f_idx < f:
            result.append(frontier_items[f_idx])
            f_idx += 1
        elif c_idx < c:
            result.append(curriculum_items[c_idx])
            c_idx += 1
    return result


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quota", type=int, default=50)
    ap.add_argument("--curriculum-quota", type=int, default=12)
    ap.add_argument("--start", default="00:30")
    ap.add_argument("--end", default="23:30")
    ap.add_argument("--date", default="")
    ap.add_argument("--db", default="")
    ap.add_argument(
        "--stop-after",
        default="",
        help="CST 截止日 YYYY-MM-DD（含当日照常按 --quota 入队；次日起自动改用 --post-stop-quota，默认 0 即停产）",
    )
    ap.add_argument(
        "--post-stop-quota",
        type=int,
        default=None,
        help="超过 --stop-after 后的每日配额（默认 0 彻底停产；后续可改为 1 或 2 恢复低速日产；显式传参优先于环境变量）",
    )
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    cst = dt.timezone(dt.timedelta(hours=8))
    day = args.date or dt.datetime.now(cst).date().isoformat()
    db_path = args.db or os.environ.get("BLOG_DB_PATH", DB)

    stop_after = (args.stop_after or os.environ.get("BULK_ENQUEUE_STOP_AFTER", "")).strip()
    env_post_quota = os.environ.get("BULK_POST_STOP_QUOTA", "").strip()
    if args.post_stop_quota is not None:
        post_stop_quota = max(0, args.post_stop_quota)
    elif env_post_quota:
        try:
            post_stop_quota = max(0, int(env_post_quota))
        except ValueError:
            print(f"[warn] 忽略非法 BULK_POST_STOP_QUOTA={env_post_quota!r}，回退为 0")
            post_stop_quota = 0
    else:
        post_stop_quota = 0

    effective_quota = args.quota
    effective_curr_quota = args.curriculum_quota
    if stop_after:
        try:
            if dt.date.fromisoformat(day) > dt.date.fromisoformat(stop_after):
                effective_quota = max(0, post_stop_quota)
                effective_curr_quota = min(effective_curr_quota, effective_quota)
                if effective_quota == 0:
                    print(f"{day} 已超过高产截止日 {stop_after}，高产入队已自动暂停（post-stop-quota=0）")
                    return 0
        except ValueError:
            print(f"[warn] 忽略非法 --stop-after={stop_after!r}，维持原配额")

    con = sqlite3.connect(db_path, timeout=30)
    con.execute("PRAGMA busy_timeout=15000")
    try:
        have = con.execute("SELECT COUNT(*) FROM hotspot_gen_jobs WHERE date(scheduled_at)=?", (day,)).fetchone()[0]
        need = max(0, effective_quota - have)
        if need == 0:
            print(f"{day} 已有 {have} 个任务，无需入队")
            return 0

        # 1) 先按专栏严格 lesson_order ASC 挑选当日教学讲次
        curr_cap = min(need, max(0, effective_curr_quota))
        picked_curriculum = _pick_curriculum_lessons(con, curr_cap)

        # 2) 一期完结自动回补：未用完的教学配额全部划归前沿深度拆解
        frontier_need = max(0, need - len(picked_curriculum))
        exclude_ids = {item["id"] for item in picked_curriculum}
        picked_frontier = _pick_frontier_topics(con, frontier_need, exclude_ids)

        if not picked_curriculum and not picked_frontier:
            print("选题库没有可用的 pending 选题")
            return 1

        # 3) 均匀穿插排期（保持教学讲次严格顺序）
        scheduled_items = interleave_schedule(picked_curriculum, picked_frontier)
        ts = slots(day, args.start, args.end, len(scheduled_items))

        if args.dry_run:
            src_stat: dict[str, int] = defaultdict(int)
            genre_stat: dict[str, int] = defaultdict(int)
            track_stat: dict[str, list[int]] = defaultdict(list)
            for item in scheduled_items:
                src_stat[item["source"]] += 1
                genre_stat[item["genre"]] += 1
                if item.get("is_curriculum"):
                    track_stat[item["series_key"]].append(item["lesson_order"])
            print(
                f"[dry-run] {day} 拟入队 {len(scheduled_items)} 条 "
                f"(curriculum={len(picked_curriculum)}, frontier={len(picked_frontier)}): "
                f"sources={dict(src_stat)} genres={dict(genre_stat)} tracks={dict(track_stat)}"
            )
            return 0

        n = 0
        for item, at in zip(scheduled_items, ts):
            try:
                con.execute(
                    "INSERT INTO hotspot_gen_jobs (topic_id, status, attempts, scheduled_at) VALUES (?,?,0,?)",
                    (item["id"], "pending", at),
                )
                n += 1
            except sqlite3.IntegrityError:
                continue
        con.commit()
        print(
            f"{day} 入队 {n} 条（已有 {have} 条，教学 {len(picked_curriculum)} + 前沿 {len(picked_frontier)}），"
            f"槽位 {ts[0] if ts else '-'} ~ {ts[-1] if ts else '-'}"
        )
        return 0
    finally:
        con.close()


if __name__ == "__main__":
    sys.exit(main())
