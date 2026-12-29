#!/usr/bin/env python3
"""热点文章削峰入队与匀速滴灌发布调度器（零 LLM 费用，严格 CST 时区与只读沙箱红线）。

核心能力：
1. `trim-months`: 将指定高产月份（如 2026-10 / 2026-11 / 2026-12）削峰至每月 `rand(92, 105)` 篇：
   - 优先保留所有教学专栏课（series_key 非空）不断更；
   - 保证每个月每天至少 2 篇（零断档、守护 365 天热力图连续性）；
   - 超额文章置为 `hot_topics.status = 'scheduled'` 并写入 `hotspot_release_queue`（零数据丢失，保存原日期）。
2. `collect-overflow`: 在最后高产日（如 2026-12-29 / 2026-12-30）自动将当日超出 `daily_cap` 的新完稿文章
   收进 `status = 'scheduled'` 待发队列，使线上保持每日 2-4 篇均衡同时继续囤积存货。
3. `release-due`: 永久定时滴灌释放引擎（建议每 15 分钟执行一次）：
   - 每月初自动抽定本月总目标 `month_target ∈ [92, 105]`；
   - 每天在 `08:30–22:30` CST 随机分配 `1–4` 个发布时间槽，并通过动态加权自校正确保全月总量稳落 `[92, 105]`；
   - **自动扣减当日新产已发布篇数**（无论未来每天新产 0 篇还是 1–2 篇，「新产 + 存货释放」每月恒稳 `92–105` 篇、每日 `1–4` 篇）；
   - 到点后原子切换 `scheduled -> published`，更新 `topic_date / published_at` 与 YAML frontmatter，
     并在 `qianxi-blog` 容器内触发单篇预渲染、全局静态快照、缓存刷新与 SAG2 增量索引（严格保持 `journal_mode=delete`）。
4. `status`: 输出当前月目标、待发队列余量（含预计可发月数）与当日滴灌槽位进度。

用法：
  python3 drip_release.py trim-months --months 2026-10,2026-11,2026-12 --reserve-days 2026-12-29:3,2026-12-30:3,2026-12-31:3 --dry-run
  python3 drip_release.py collect-overflow --until 2026-12-30 --daily-cap 3 [--apply]
  python3 drip_release.py release-due [--start-date 2026-12-31] [--apply]
  python3 drip_release.py status
"""
from __future__ import annotations

import argparse
import calendar
import collections
import datetime as dt
import hashlib
import json
import math
import os
import random
import re
import sqlite3
import subprocess
import sys
from pathlib import Path
from typing import Any

try:
    import fcntl
except ImportError:  # Windows unit tests
    fcntl = None  # type: ignore[assignment]

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

CST = dt.timezone(dt.timedelta(hours=8))
DEFAULT_DB = os.environ.get("BLOG_DB_PATH", "/data/blog/data/blog.db")
DEFAULT_LOCK = os.environ.get("DRIP_LOCK_PATH", "/data/blog/data/pipeline/.swarm20_db.lock")
DEFAULT_CONTAINER = os.environ.get("SWARM_BLOG_CONTAINER", "qianxi-blog")
DEFAULT_STATIC_CACHE = os.environ.get("BLOG_STATIC_CACHE_DIR", "/data/blog/static-cache")

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS hotspot_release_months (
    month TEXT PRIMARY KEY,
    target_count INTEGER NOT NULL,
    min_bound INTEGER NOT NULL DEFAULT 92,
    max_bound INTEGER NOT NULL DEFAULT 105,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotspot_release_days (
    day TEXT PRIMARY KEY,
    month TEXT NOT NULL,
    target_total INTEGER NOT NULL,
    slots_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotspot_release_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hotspot_id INTEGER NOT NULL UNIQUE,
    orig_topic_date TEXT,
    orig_published_at TEXT,
    queue_order INTEGER NOT NULL,
    scheduled_for TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    released_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_hotspot_release_queue_status_order
    ON hotspot_release_queue (status, queue_order, id);
"""


def now_cst() -> dt.datetime:
    return dt.datetime.now(CST)


def ensure_tables(con: sqlite3.Connection) -> None:
    con.executescript(SCHEMA_SQL)
    con.commit()


def _lock_ctx(lock_path: str):
    class _Lock:
        def __init__(self, p: str):
            self.path = p
            self.fp = None

        def __enter__(self):
            if fcntl is None or not self.path:
                return self
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
            self.fp = open(self.path, "a+", encoding="utf-8")
            fcntl.flock(self.fp.fileno(), fcntl.LOCK_EX)
            return self

        def __exit__(self, exc_type, exc, tb):
            if self.fp is not None:
                try:
                    if fcntl is not None:
                        fcntl.flock(self.fp.fileno(), fcntl.LOCK_UN)
                finally:
                    self.fp.close()
                    self.fp = None

    return _Lock(lock_path)


def replace_frontmatter_topic_date(md: str, new_date_str: str) -> str:
    """同步更新 Markdown YAML frontmatter 里的 topic_date，保持正文与数据库一致。"""
    if not md or not md.startswith("---"):
        return md
    m = re.match(r"^(---[ \t]*\r?\n)(.*?)(\r?\n---[ \t]*(?:\r?\n|$))", md, re.S)
    if not m:
        return md
    nl = "\r\n" if "\r\n" in m.group(1) else "\n"
    fm = m.group(2)
    if re.search(r"(?m)^topic_date[ \t]*:", fm):
        fm2 = re.sub(r"(?m)^topic_date[ \t]*:[^\r\n]*", f"topic_date: '{new_date_str}'", fm, count=1)
    else:
        fm2 = fm + f"{nl}topic_date: '{new_date_str}'"
    return m.group(1) + fm2 + m.group(3) + md[m.end() :]


def _month_days(ym: str) -> list[dt.date]:
    y, m = int(ym[:4]), int(ym[5:7])
    nd = calendar.monthrange(y, m)[1]
    return [dt.date(y, m, d) for d in range(1, nd + 1)]


def _parse_reserve_days(raw: str) -> dict[str, int]:
    out: dict[str, int] = {}
    for tok in (raw or "").split(","):
        tok = tok.strip()
        if not tok or ":" not in tok:
            continue
        d_s, n_s = tok.split(":", 1)
        out[d_s.strip()] = max(0, int(n_s.strip()))
    return out


def choose_daily_target(
    remaining_needed: int,
    remaining_days: int,
    *,
    min_daily: int = 1,
    max_daily: int = 4,
    rng: random.Random | None = None,
) -> int:
    """在 [min_daily, max_daily] 内抽选当日发布目标，且数学保证月末精确收口到 month_target。"""
    if remaining_days <= 0 or remaining_needed <= 0:
        return 0
    if remaining_days == 1:
        return max(0, min(max_daily, remaining_needed)) if remaining_needed <= max_daily else remaining_needed

    rem_after = remaining_days - 1
    lo = max(min_daily, remaining_needed - max_daily * rem_after)
    hi = min(max_daily, remaining_needed - min_daily * rem_after)

    if lo > hi:
        # 边界兜底（例如某月初始已被超额填满或极度不足）
        avg = remaining_needed / remaining_days
        return max(0, min(max_daily, int(round(avg))))

    if lo == hi:
        return lo

    r = rng or random.SystemRandom()
    mu = remaining_needed / remaining_days
    candidates = list(range(lo, hi + 1))
    # 柔和正态加权：保留 1..4 全部自然随机起伏，同时自动纠偏防止月末卡死在极端值
    weights = [math.exp(-0.45 * ((k - mu) ** 2)) for k in candidates]
    return r.choices(candidates, weights=weights, k=1)[0]


def generate_day_slots(
    day_str: str,
    count: int,
    *,
    start_hhmm: str = "08:30",
    end_hhmm: str = "22:30",
    rng: random.Random | None = None,
) -> list[str]:
    """在白天随机时段生成 count 个互不扎堆的 CST 发布时间点。"""
    if count <= 0:
        return []
    r = rng or random.SystemRandom()
    base_d = dt.date.fromisoformat(day_str)
    sh, sm = (int(x) for x in start_hhmm.split(":"))
    eh, em = (int(x) for x in end_hhmm.split(":"))
    start_min = sh * 60 + sm
    end_min = eh * 60 + em
    span = max(1, end_min - start_min)

    # 将全天切为 count 个互不重叠的子区间并在每段内随机偏移，避免两篇撞在同一分钟
    seg = span / count
    chosen: list[int] = []
    for i in range(count):
        seg_lo = int(start_min + i * seg)
        seg_hi = int(start_min + (i + 1) * seg) - 1
        if seg_hi <= seg_lo:
            m_val = seg_lo
        else:
            pad = min(10, (seg_hi - seg_lo) // 4)
            m_val = r.randint(seg_lo + pad, max(seg_lo + pad, seg_hi - pad))
        chosen.append(m_val)
    chosen.sort()
    out: list[str] = []
    for m_val in chosen:
        sec = r.randint(0, 59)
        t = dt.datetime.combine(base_d, dt.time(m_val // 60, m_val % 60, sec))
        out.append(t.strftime("%Y-%m-%d %H:%M:%S"))
    return out


def ensure_month_target(
    con: sqlite3.Connection,
    ym: str,
    *,
    min_month: int = 92,
    max_month: int = 105,
    rng: random.Random | None = None,
) -> int:
    row = con.execute("SELECT target_count FROM hotspot_release_months WHERE month = ?", (ym,)).fetchone()
    if row is not None:
        return int(row[0])
    r = rng or random.SystemRandom()
    target = r.randint(min_month, max_month)
    con.execute(
        "INSERT INTO hotspot_release_months (month, target_count, min_bound, max_bound, created_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (ym, target, min_month, max_month, now_cst().strftime("%Y-%m-%d %H:%M:%S")),
    )
    return target


def ensure_day_plan(
    con: sqlite3.Connection,
    day_str: str,
    *,
    min_month: int = 92,
    max_month: int = 105,
    min_daily: int = 1,
    max_daily: int = 4,
    start_hhmm: str = "08:30",
    end_hhmm: str = "22:30",
    rng: random.Random | None = None,
) -> tuple[int, list[str]]:
    row = con.execute(
        "SELECT target_total, slots_json FROM hotspot_release_days WHERE day = ?",
        (day_str,),
    ).fetchone()
    if row is not None:
        return int(row[0]), list(json.loads(row[1] or "[]"))

    ym = day_str[:7]
    month_target = ensure_month_target(con, ym, min_month=min_month, max_month=max_month, rng=rng)
    y, m, d = int(day_str[:4]), int(day_str[5:7]), int(day_str[8:10])
    days_in_month = calendar.monthrange(y, m)[1]
    remaining_days = max(1, days_in_month - d + 1)

    # 统计本月本日之前已发布篇数（status='published'）
    published_before_today = int(
        con.execute(
            "SELECT COUNT(*) FROM hot_topics "
            "WHERE status = 'published' "
            "  AND substr(COALESCE(NULLIF(topic_date, ''), published_at), 1, 7) = ? "
            "  AND substr(COALESCE(NULLIF(topic_date, ''), published_at), 1, 10) < ?",
            (ym, day_str),
        ).fetchone()[0]
    )
    remaining_needed = max(0, month_target - published_before_today)
    target_total = choose_daily_target(
        remaining_needed,
        remaining_days,
        min_daily=min_daily,
        max_daily=max_daily,
        rng=rng,
    )
    slots = generate_day_slots(day_str, target_total, start_hhmm=start_hhmm, end_hhmm=end_hhmm, rng=rng)
    con.execute(
        "INSERT INTO hotspot_release_days (day, month, target_total, slots_json, created_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (day_str, ym, target_total, json.dumps(slots), now_cst().strftime("%Y-%m-%d %H:%M:%S")),
    )
    return target_total, slots


def _interleave_by_category(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """把待发队列按 primary_category 交错排布，避免未来连续多篇同质话题扎堆。"""
    buckets: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for it in items:
        buckets[it.get("primary_category") or "AI技术"].append(it)
    for lst in buckets.values():
        # 按原时间/评分优先，让最早的高分存货先出队
        lst.sort(key=lambda x: (x.get("topic_date") or "", -(x.get("review_score") or 0), x["id"]))
    keys = sorted(buckets.keys(), key=lambda k: -len(buckets[k]))
    out: list[dict[str, Any]] = []
    while any(buckets[k] for k in keys):
        for k in keys:
            if buckets[k]:
                out.append(buckets[k].pop(0))
    return out


def _sync_released_in_container(hotspot_ids: list[int], container: str = DEFAULT_CONTAINER) -> dict[str, Any]:
    """在 qianxi-blog 容器内完成单篇预渲染、全局静态快照刷新、缓存清理与 SAG2 增量同步。"""
    if not hotspot_ids:
        return {"ok": True, "synced": []}
    code = r'''
import asyncio, json, sys
from app.core.database import async_session_maker
from app.services import prerender_service
from app.services.sag2.sync_hook import sync_sag2_document_now

prerender_service._register_all_orm_models()
ids = json.loads(sys.argv[1])

async def _run():
    synced = []
    async with async_session_maker() as db:
        for idx, hid in enumerate(ids):
            is_last = idx == len(ids) - 1
            await prerender_service.materialize_hotspot(db, int(hid), refresh_globals=is_last)
            sag2_res = await asyncio.to_thread(sync_sag2_document_now, "hotspot", int(hid))
            try:
                from app.services import cache_purge
                if hasattr(cache_purge, "purge_hotspot"):
                    await cache_purge.purge_hotspot(int(hid))
            except Exception:
                pass
            synced.append({"id": int(hid), "sag2_ok": bool((sag2_res or {}).get("ok"))})
    print(json.dumps({"ok": True, "synced": synced}, ensure_ascii=False))

asyncio.run(_run())
'''
    proc = subprocess.run(
        ["docker", "exec", container, "python3", "-c", code, json.dumps(hotspot_ids)],
        capture_output=True,
        text=True,
        timeout=240,
    )
    if proc.returncode != 0:
        return {"ok": False, "rc": proc.returncode, "stderr": proc.stderr[-800:]}
    for line in reversed(proc.stdout.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            return json.loads(line)
    return {"ok": True, "raw": proc.stdout[-400:]}


def _sync_hidden_in_container(
    hotspot_ids: list[int],
    *,
    container: str = DEFAULT_CONTAINER,
    static_cache_dir: str = DEFAULT_STATIC_CACHE,
    reconcile_sag2: bool = False,
) -> dict[str, Any]:
    """文章转入 scheduled 隐藏后，清理其静态缓存、刷新全局快照并同步从 SAG2 剔除。"""
    if not hotspot_ids:
        return {"ok": True, "removed": 0}
    # 清理本地静态缓存文件（JSON + SEO HTML），避免旧 URL 残留
    cache_root = Path(static_cache_dir)
    for hid in hotspot_ids:
        for rel in (
            f"content/hotspots/{hid}.json",
            f"content/hotspots/{hid}.json.gz",
            f"seo/hotspots/{hid}.html",
        ):
            p = cache_root / rel
            if p.is_file():
                try:
                    p.unlink()
                except OSError:
                    pass

    code = r'''
import asyncio, json, sys
from app.core.database import async_session_maker
from app.services import prerender_service
from app.services.sag2.sync_hook import sync_sag2_document_now

prerender_service._register_all_orm_models()
ids = json.loads(sys.argv[1])
reconcile = sys.argv[2] == "1"

async def _run():
    async with async_session_maker() as db:
        await prerender_service.materialize_global_snapshots(db)
    if not reconcile:
        for hid in ids:
            await asyncio.to_thread(sync_sag2_document_now, "hotspot", int(hid))
    try:
        from app.services import cache_purge
        if hasattr(cache_purge, "purge_paths"):
            await cache_purge.purge_paths([
                "/api/v1/hotspots",
                "/api/v1/hotspots/meta",
                "/api/v1/hotspots/paths",
                "/api/v1/stats/archives-overview",
                "/data/home-bootstrap.json",
                "/data/hotspots-meta.json",
                "/feed.xml",
                "/sitemap.xml",
                "/llms.txt",
            ])
    except Exception:
        pass
    print(json.dumps({"ok": True, "removed": len(ids), "globals_refreshed": True}))

asyncio.run(_run())
'''
    proc = subprocess.run(
        ["docker", "exec", container, "python3", "-c", code, json.dumps(hotspot_ids), "1" if reconcile_sag2 else "0"],
        capture_output=True,
        text=True,
        timeout=240,
    )
    out_obj: dict[str, Any] = {"ok": proc.returncode == 0, "removed": len(hotspot_ids)}
    if proc.returncode != 0:
        out_obj["stderr"] = proc.stderr[-800:]
        return out_obj
    if reconcile_sag2:
        p2 = subprocess.run(
            ["docker", "exec", container, "python3", "-m", "app.services.sag2.sag2_indexer", "--reconcile-optimize"],
            capture_output=True,
            text=True,
            timeout=300,
        )
        out_obj["sag2_reconcile_rc"] = p2.returncode
        # 确保只读沙箱权限不变
        subprocess.run(["chmod", "-R", "a+rX", "/data/blog/data/sag2"], capture_output=True, timeout=30)
    return out_obj


def cmd_trim_months(args: argparse.Namespace) -> int:
    """将高产月份（10/11/12 月）削峰至 rand(92, 105)，超额转入 scheduled 待发队列。"""
    months = [m.strip() for m in args.months.split(",") if m.strip()]
    reserve_days = _parse_reserve_days(args.reserve_days)
    rng = random.Random(args.seed) if args.seed is not None else random.SystemRandom()
    today_str = args.today or now_cst().date().isoformat()

    db_path = args.db or DEFAULT_DB
    lock_path = "" if args.dry_run or args.no_lock else (args.lock or DEFAULT_LOCK)

    with _lock_ctx(lock_path):
        con = sqlite3.connect(db_path, timeout=30.0)
        con.execute("PRAGMA busy_timeout = 30000")
        try:
            if not args.dry_run:
                ensure_tables(con)

            plan_summary: dict[str, Any] = {
                "mode": "DRY-RUN" if args.dry_run else "APPLY",
                "months": {},
                "total_moved_to_scheduled": 0,
            }
            all_moved_items: list[dict[str, Any]] = []
            day_reschedules: list[tuple[int, str, str]] = []  # (id, new_date, orig_md)

            for ym in months:
                rows = con.execute(
                    """
                    SELECT id, title, topic_date, published_at, series_key, lesson_order,
                           primary_category, review_score, heat_score, analysis_md
                    FROM hot_topics
                    WHERE status = 'published'
                      AND substr(COALESCE(NULLIF(topic_date, ''), published_at), 1, 7) = ?
                    ORDER BY topic_date ASC, id ASC
                    """,
                    (ym,),
                ).fetchall()

                # 目标总数：若库中已有本月记录则复用，否则在 [min_month, max_month] 随机抽
                existing_target = None
                try:
                    trow = con.execute(
                        "SELECT target_count FROM hotspot_release_months WHERE month = ?",
                        (ym,),
                    ).fetchone()
                    if trow is not None:
                        existing_target = int(trow[0])
                except sqlite3.OperationalError:
                    existing_target = None
                month_target = existing_target if existing_target is not None else rng.randint(args.min_month, args.max_month)

                # 计算未来预留日（例如 12-30, 12-31 还没到，需要从 12 月总预算里扣出预留名额）
                month_all_days = [d.isoformat() for d in _month_days(ym)]
                future_reserved = sum(
                    cnt for d_s, cnt in reserve_days.items() if d_s.startswith(ym + "-") and d_s > today_str
                )
                today_reserved = reserve_days.get(today_str, 0) if today_str.startswith(ym + "-") else 0
                active_days = [d_s for d_s in month_all_days if d_s <= today_str]
                keep_budget_so_far = max(len(active_days), month_target - future_reserved)

                # 先按日期分组
                items = [
                    {
                        "id": int(r[0]),
                        "title": r[1] or "",
                        "topic_date": str(r[2] or r[3] or "")[:10],
                        "published_at": str(r[3] or ""),
                        "series_key": (r[4] or "").strip(),
                        "lesson_order": r[5],
                        "primary_category": r[6] or "AI技术",
                        "review_score": int(r[7] or 0),
                        "heat_score": int(r[8] or 0),
                        "analysis_md": r[9] or "",
                    }
                    for r in rows
                ]

                if len(items) <= keep_budget_so_far:
                    plan_summary["months"][ym] = {
                        "before": len(items),
                        "month_target": month_target,
                        "future_reserved": future_reserved,
                        "keep_so_far": len(items),
                        "moved_to_scheduled": 0,
                    }
                else:
                    # 1) 必保：所有教学专栏课（series_key 非空）
                    kept_ids: set[int] = {it["id"] for it in items if it["series_key"]}
                    by_day: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
                    for it in items:
                        by_day[it["topic_date"]].append(it)

                    def _quality_key(it: dict[str, Any]) -> tuple:
                        return (
                            1 if it["series_key"] else 0,
                            it["review_score"],
                            it["heat_score"],
                            -it["id"],
                        )

                    # 2) 按天分配目标保留配额（每天至少 2 篇、不超过 4 篇，总和精确等于 keep_budget_so_far）
                    #    对于 today_str（若在 reserve_days 中），严格钉在 today_reserved（或当日专栏课数，取较大值）
                    day_kept_min: dict[str, int] = {}
                    day_avail: dict[str, int] = {}
                    for d_s in active_days:
                        d_items = by_day.get(d_s, [])
                        day_avail[d_s] = len(d_items)
                        ser_cnt = sum(1 for x in d_items if x["series_key"])
                        if d_s == today_str and today_reserved > 0:
                            day_kept_min[d_s] = min(len(d_items), max(ser_cnt, today_reserved))
                        else:
                            day_kept_min[d_s] = min(len(d_items), max(ser_cnt, 2))

                    day_cap = dict(day_kept_min)
                    # 若当前下限之和超过预算，温和回落非专栏天数至 1
                    while sum(day_cap.values()) > keep_budget_so_far:
                        reducible = [
                            d_s
                            for d_s in active_days
                            if day_cap[d_s] > max(1, sum(1 for x in by_day.get(d_s, []) if x["series_key"]))
                            and not (d_s == today_str and today_reserved > 0)
                        ]
                        if not reducible:
                            break
                        pick_d = max(reducible, key=lambda x: (day_cap[x], rng.random()))
                        day_cap[pick_d] -= 1

                    # 补足剩余名额到 keep_budget_so_far（优先补给 <4 篇且有富余文章的日期，保持每日 2-4 篇均匀）
                    while sum(day_cap.values()) < keep_budget_so_far:
                        growable = [
                            d_s
                            for d_s in active_days
                            if day_cap[d_s] < day_avail[d_s]
                            and not (d_s == today_str and today_reserved > 0)
                        ]
                        if not growable:
                            break
                        # 优先给当前篇数最少的日期加名额，确保 2..4 均匀铺开
                        min_c = min(day_cap[d_s] for d_s in growable)
                        cands = [d_s for d_s in growable if day_cap[d_s] == min_c]
                        pick_d = rng.choice(cands)
                        day_cap[pick_d] += 1

                    # 3) 每天按质量与分类多样性选出保留的 day_cap[d_s] 篇，其余进待发队列
                    kept_by_day: dict[str, int] = {}
                    moved_in_month: list[dict[str, Any]] = []
                    for d_s in sorted(by_day.keys()):
                        d_items = sorted(by_day[d_s], key=_quality_key, reverse=True)
                        cap = day_cap.get(d_s, 0)
                        # 先保留所有 series_key
                        ser_items = [x for x in d_items if x["series_key"]]
                        non_ser = [x for x in d_items if not x["series_key"]]
                        need_non = max(0, cap - len(ser_items))
                        keep_list = ser_items + non_ser[:need_non]
                        move_list = non_ser[need_non:]
                        for x in keep_list:
                            kept_ids.add(x["id"])
                        kept_by_day[d_s] = len(keep_list)
                        moved_in_month.extend(move_list)

                    # 检查未超出目标且没有任何活跃日为 0
                    zero_active = [d_s for d_s in active_days if kept_by_day.get(d_s, 0) == 0]
                    plan_summary["months"][ym] = {
                        "before": len(items),
                        "month_target": month_target,
                        "future_reserved": future_reserved,
                        "keep_so_far": len(items) - len(moved_in_month),
                        "moved_to_scheduled": len(moved_in_month),
                        "kept_series_count": sum(1 for x in items if x["series_key"] and x["id"] in kept_ids),
                        "day_min_max": [
                            min(kept_by_day.get(d_s, 0) for d_s in active_days) if active_days else 0,
                            max(kept_by_day.get(d_s, 0) for d_s in active_days) if active_days else 0,
                        ],
                        "zero_active_days": len(zero_active),
                    }
                    all_moved_items.extend(moved_in_month)

                if not args.dry_run:
                    con.execute(
                        "INSERT OR REPLACE INTO hotspot_release_months "
                        "(month, target_count, min_bound, max_bound, created_at) VALUES (?,?,?,?,?)",
                        (ym, month_target, args.min_month, args.max_month, now_cst().strftime("%Y-%m-%d %H:%M:%S")),
                    )
                    # 为今天与高产收尾日（<= 倒数第二天）写入固定日上限，月末最后一天留给 release-due 动态精确收口
                    last_day_of_month = month_all_days[-1]
                    for d_s, cnt in sorted(reserve_days.items()):
                        if d_s.startswith(ym + "-") and d_s >= today_str and d_s < last_day_of_month and cnt > 0:
                            existing_day = con.execute(
                                "SELECT target_total FROM hotspot_release_days WHERE day = ?",
                                (d_s,),
                            ).fetchone()
                            if existing_day is None or int(existing_day[0]) != cnt:
                                slots = generate_day_slots(d_s, cnt, rng=rng)
                                con.execute(
                                    "INSERT OR REPLACE INTO hotspot_release_days "
                                    "(day, month, target_total, slots_json, created_at) VALUES (?,?,?,?,?)",
                                    (d_s, ym, cnt, json.dumps(slots), now_cst().strftime("%Y-%m-%d %H:%M:%S")),
                                )

            # 跨分类交错排序待发队列
            ordered_moved = _interleave_by_category(all_moved_items)
            plan_summary["total_moved_to_scheduled"] = len(ordered_moved)

            if not args.dry_run:
                if ordered_moved:
                    max_order = int(
                        con.execute("SELECT COALESCE(MAX(queue_order), 0) FROM hotspot_release_queue").fetchone()[0]
                    )
                    now_str = now_cst().strftime("%Y-%m-%d %H:%M:%S")
                    moved_ids = [it["id"] for it in ordered_moved]
                    for idx, it in enumerate(ordered_moved, start=1):
                        con.execute("UPDATE hot_topics SET status = 'scheduled' WHERE id = ?", (it["id"],))
                        con.execute(
                            "INSERT INTO hotspot_release_queue "
                            "(hotspot_id, orig_topic_date, orig_published_at, queue_order, status, created_at) "
                            "VALUES (?, ?, ?, ?, 'queued', ?) "
                            "ON CONFLICT(hotspot_id) DO UPDATE SET "
                            "orig_topic_date = excluded.orig_topic_date, "
                            "orig_published_at = excluded.orig_published_at, "
                            "queue_order = excluded.queue_order, "
                            "scheduled_for = NULL, "
                            "released_at = NULL, "
                            "status = 'queued', "
                            "created_at = excluded.created_at "
                            "WHERE hotspot_release_queue.status != 'queued'",
                            (it["id"], it["topic_date"], it["published_at"], max_order + idx, now_str),
                        )
                con.commit()

                if ordered_moved and not args.skip_container_sync:
                    sync_res = _sync_hidden_in_container(
                        moved_ids,
                        container=args.container,
                        static_cache_dir=args.static_cache,
                        reconcile_sag2=True,
                    )
                    plan_summary["container_sync"] = sync_res

            print(json.dumps(plan_summary, ensure_ascii=False, indent=2))
            return 0
        finally:
            con.close()


def cmd_collect_overflow(args: argparse.Namespace) -> int:
    """在最后高产日（如 12-29 / 12-30）自动把超出当日上限的新成稿收进 scheduled 待发队列。"""
    today_str = args.date or now_cst().date().isoformat()
    if args.until and dt.date.fromisoformat(today_str) > dt.date.fromisoformat(args.until):
        print(json.dumps({"ok": True, "day": today_str, "action": "noop_after_until", "until": args.until}, ensure_ascii=False))
        return 0

    db_path = args.db or DEFAULT_DB
    lock_path = "" if args.dry_run or args.no_lock else (args.lock or DEFAULT_LOCK)
    with _lock_ctx(lock_path):
        con = sqlite3.connect(db_path, timeout=30.0)
        con.execute("PRAGMA busy_timeout = 30000")
        try:
            if not args.dry_run:
                ensure_tables(con)

            # 读取当日设定上限（优先使用 hotspot_release_days.target_total，否则用 --daily-cap）
            daily_cap = args.daily_cap
            try:
                drow = con.execute(
                    "SELECT target_total FROM hotspot_release_days WHERE day = ?",
                    (today_str,),
                ).fetchone()
                if drow is not None and int(drow[0]) > 0:
                    daily_cap = int(drow[0])
            except sqlite3.OperationalError:
                pass

            rows = con.execute(
                """
                SELECT id, title, topic_date, published_at, series_key, review_score, heat_score, primary_category, analysis_md
                FROM hot_topics
                WHERE status = 'published'
                  AND (
                    substr(COALESCE(NULLIF(topic_date, ''), published_at), 1, 10) = ?
                    OR substr(COALESCE(published_at, ''), 1, 10) = ?
                  )
                ORDER BY
                  CASE WHEN series_key IS NOT NULL AND series_key != '' THEN 0 ELSE 1 END ASC,
                  COALESCE(review_score, 0) DESC,
                  id ASC
                """,
                (today_str, today_str),
            ).fetchall()

            # 保留所有教学专栏课 + 非专栏补足至 daily_cap，其余全部收入 scheduled 队列
            ser_rows = [r for r in rows if (r[4] or "").strip()]
            non_ser = [r for r in rows if not (r[4] or "").strip()]
            keep_non = max(0, daily_cap - len(ser_rows))
            kept_rows = ser_rows + non_ser[:keep_non]
            overflow = non_ser[keep_non:]

            # 对齐凌晨 00:00-07:59 CST 产出但 topic_date 写了容器 UTC 昨日的保留文章
            aligned_ids: list[int] = []
            if not args.dry_run:
                for r in kept_rows:
                    hid = int(r[0])
                    td = str(r[2] or "")[:10]
                    pd = str(r[3] or "")[:10]
                    if pd == today_str and td != today_str:
                        new_md = replace_frontmatter_topic_date(r[8] or "", today_str)
                        con.execute(
                            "UPDATE hot_topics SET topic_date = ?, analysis_md = ? WHERE id = ?",
                            (today_str, new_md, hid),
                        )
                        aligned_ids.append(hid)
                if aligned_ids and not overflow:
                    con.commit()

            if not overflow:
                print(
                    json.dumps(
                        {
                            "ok": True,
                            "day": today_str,
                            "published_today": len(rows),
                            "daily_cap": daily_cap,
                            "aligned_cst_date_ids": aligned_ids,
                            "collected": 0,
                        },
                        ensure_ascii=False,
                    )
                )
                return 0

            out = {
                "ok": True,
                "mode": "DRY-RUN" if args.dry_run else "APPLY",
                "day": today_str,
                "published_before": len(rows),
                "daily_cap": daily_cap,
                "kept": len(kept_rows),
                "aligned_cst_date_ids": aligned_ids,
                "collected": len(overflow),
                "collected_ids": [int(r[0]) for r in overflow],
            }

            if not args.dry_run and overflow:
                max_order = int(
                    con.execute("SELECT COALESCE(MAX(queue_order), 0) FROM hotspot_release_queue").fetchone()[0]
                )
                now_str = now_cst().strftime("%Y-%m-%d %H:%M:%S")
                moved_ids = []
                for idx, r in enumerate(overflow, start=1):
                    hid = int(r[0])
                    moved_ids.append(hid)
                    con.execute("UPDATE hot_topics SET status = 'scheduled' WHERE id = ?", (hid,))
                    con.execute(
                        "INSERT INTO hotspot_release_queue "
                        "(hotspot_id, orig_topic_date, orig_published_at, queue_order, status, created_at) "
                        "VALUES (?, ?, ?, ?, 'queued', ?) "
                        "ON CONFLICT(hotspot_id) DO UPDATE SET "
                        "orig_topic_date = excluded.orig_topic_date, "
                        "orig_published_at = excluded.orig_published_at, "
                        "queue_order = excluded.queue_order, "
                        "scheduled_for = NULL, "
                        "released_at = NULL, "
                        "status = 'queued', "
                        "created_at = excluded.created_at "
                        "WHERE hotspot_release_queue.status != 'queued'",
                        (hid, str(r[2] or "")[:10], str(r[3] or ""), max_order + idx, now_str),
                    )
                con.commit()
                if not args.skip_container_sync:
                    out["container_sync"] = _sync_hidden_in_container(
                        moved_ids,
                        container=args.container,
                        static_cache_dir=args.static_cache,
                        reconcile_sag2=False,
                    )

            print(json.dumps(out, ensure_ascii=False))
            return 0
        finally:
            con.close()


def cmd_release_due(args: argparse.Namespace) -> int:
    """定时检查当日到点槽位并匀速释放 scheduled 文章（自动扣减当日新产文章）。"""
    cur_dt = dt.datetime.fromisoformat(args.now) if args.now else now_cst()
    cur_dt = cur_dt.replace(tzinfo=CST) if cur_dt.tzinfo is None else cur_dt.astimezone(CST)
    today_str = cur_dt.date().isoformat()
    now_str = cur_dt.strftime("%Y-%m-%d %H:%M:%S")

    if args.start_date and dt.date.fromisoformat(today_str) < dt.date.fromisoformat(args.start_date):
        print(json.dumps({"ok": True, "day": today_str, "action": "before_start_date", "start_date": args.start_date}, ensure_ascii=False))
        return 0

    rng = random.Random(args.seed) if args.seed is not None else random.SystemRandom()
    db_path = args.db or DEFAULT_DB
    lock_path = "" if args.dry_run or args.no_lock else (args.lock or DEFAULT_LOCK)

    with _lock_ctx(lock_path):
        con = sqlite3.connect(db_path, timeout=30.0)
        con.execute("PRAGMA busy_timeout = 30000")
        try:
            if not args.dry_run:
                ensure_tables(con)
                target_total, slots = ensure_day_plan(
                    con,
                    today_str,
                    min_month=args.min_month,
                    max_month=args.max_month,
                    min_daily=args.min_daily,
                    max_daily=args.max_daily,
                    start_hhmm=args.start,
                    end_hhmm=args.end,
                    rng=rng,
                )
                con.commit()
            else:
                row = None
                try:
                    row = con.execute(
                        "SELECT target_total, slots_json FROM hotspot_release_days WHERE day = ?",
                        (today_str,),
                    ).fetchone()
                except sqlite3.OperationalError:
                    row = None
                if row:
                    target_total, slots = int(row[0]), list(json.loads(row[1] or "[]"))
                else:
                    # 预览模式严格只读，不建表不落盘
                    ym = today_str[:7]
                    mt_row = None
                    try:
                        mt_row = con.execute(
                            "SELECT target_count FROM hotspot_release_months WHERE month = ?",
                            (ym,),
                        ).fetchone()
                    except sqlite3.OperationalError:
                        mt_row = None
                    mt = int(mt_row[0]) if mt_row else rng.randint(args.min_month, args.max_month)
                    y, m, d = int(today_str[:4]), int(today_str[5:7]), int(today_str[8:10])
                    rem_days = max(1, calendar.monthrange(y, m)[1] - d + 1)
                    pub_before = int(
                        con.execute(
                            "SELECT COUNT(*) FROM hot_topics WHERE status='published' "
                            "AND substr(COALESCE(NULLIF(topic_date, ''), published_at),1,7)=? "
                            "AND substr(COALESCE(NULLIF(topic_date, ''), published_at),1,10)<?",
                            (ym, today_str),
                        ).fetchone()[0]
                    )
                    target_total = choose_daily_target(
                        max(0, mt - pub_before), rem_days, min_daily=args.min_daily, max_daily=args.max_daily, rng=rng
                    )
                    slots = generate_day_slots(today_str, target_total, start_hhmm=args.start, end_hhmm=args.end, rng=rng)

            published_today = int(
                con.execute(
                    "SELECT COUNT(*) FROM hot_topics "
                    "WHERE status = 'published' "
                    "  AND substr(COALESCE(NULLIF(topic_date, ''), published_at), 1, 10) = ?",
                    (today_str,),
                ).fetchone()[0]
            )
            due_slots = [s for s in slots if s <= now_str]
            need_now = max(0, min(len(due_slots), target_total) - published_today)

            queued_rows = []
            if need_now > 0:
                try:
                    queued_rows = con.execute(
                        """
                        SELECT q.id, q.hotspot_id, h.title, h.analysis_md
                        FROM hotspot_release_queue q
                        JOIN hot_topics h ON h.id = q.hotspot_id
                        WHERE q.status = 'queued' AND h.status = 'scheduled'
                        ORDER BY q.queue_order ASC, q.id ASC
                        LIMIT ?
                        """,
                        (need_now,),
                    ).fetchall()
                except sqlite3.OperationalError:
                    queued_rows = []

            released_ids: list[int] = []
            if not args.dry_run and queued_rows:
                for idx, (qid, hid, title, body_md) in enumerate(queued_rows):
                    hid_int = int(hid)
                    slot_ts = due_slots[min(len(due_slots) - 1, published_today + idx)] if due_slots else now_str
                    # 发布时间不晚于当前时刻
                    eff_pub_ts = min(slot_ts, now_str)
                    new_md = replace_frontmatter_topic_date(body_md or "", today_str)
                    con.execute(
                        "UPDATE hot_topics SET status = 'published', topic_date = ?, published_at = ?, analysis_md = ? "
                        "WHERE id = ?",
                        (today_str, eff_pub_ts, new_md, hid_int),
                    )
                    con.execute(
                        "UPDATE hotspot_release_queue SET status = 'released', scheduled_for = ?, released_at = ? "
                        "WHERE id = ?",
                        (slot_ts, now_str, int(qid)),
                    )
                    released_ids.append(hid_int)
                con.commit()

            sync_res = None
            if not args.dry_run and released_ids and not args.skip_container_sync:
                sync_res = _sync_released_in_container(released_ids, container=args.container)

            try:
                rem_queue = int(
                    con.execute("SELECT COUNT(*) FROM hotspot_release_queue WHERE status = 'queued'").fetchone()[0]
                )
            except sqlite3.OperationalError:
                rem_queue = 0
            result = {
                "ok": True,
                "mode": "DRY-RUN" if args.dry_run else "APPLY",
                "now": now_str,
                "day": today_str,
                "target_total": target_total,
                "slots": slots,
                "due_slots": len(due_slots),
                "published_before": published_today,
                "need_now": need_now,
                "released_ids": released_ids if not args.dry_run else [int(r[1]) for r in queued_rows],
                "remaining_queue": rem_queue,
            }
            if sync_res is not None:
                result["container_sync"] = sync_res
            print(json.dumps(result, ensure_ascii=False))
            return 0
        finally:
            con.close()


def cmd_status(args: argparse.Namespace) -> int:
    db_path = args.db or DEFAULT_DB
    con = sqlite3.connect(f"{Path(db_path).resolve().as_uri()}?mode=ro", uri=True, timeout=15.0)
    con.execute("PRAGMA query_only = ON")
    try:
        status_counts = dict(con.execute("SELECT status, COUNT(*) FROM hot_topics GROUP BY status").fetchall())
        monthly = dict(
            con.execute(
                "SELECT substr(COALESCE(NULLIF(topic_date, ''), published_at), 1, 7) ym, COUNT(*) "
                "FROM hot_topics WHERE status='published' GROUP BY ym ORDER BY ym DESC"
            ).fetchall()
        )
        months_cfg = {}
        queue_counts = {}
        recent_days = []
        try:
            months_cfg = dict(
                con.execute("SELECT month, target_count FROM hotspot_release_months ORDER BY month DESC").fetchall()
            )
            queue_counts = dict(
                con.execute("SELECT status, COUNT(*) FROM hotspot_release_queue GROUP BY status").fetchall()
            )
            recent_days = [
                {"day": r[0], "target_total": r[1], "slots": json.loads(r[2] or "[]")}
                for r in con.execute(
                    "SELECT day, target_total, slots_json FROM hotspot_release_days ORDER BY day DESC LIMIT 7"
                ).fetchall()
            ]
        except sqlite3.OperationalError:
            pass

        queued = int(queue_counts.get("queued", 0))
        print(
            json.dumps(
                {
                    "hot_topics_by_status": status_counts,
                    "published_by_month": monthly,
                    "month_targets": months_cfg,
                    "release_queue_by_status": queue_counts,
                    "estimated_runway_months_at_98": round(queued / 98.5, 1) if queued else 0.0,
                    "recent_day_plans": recent_days,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser(description="Hotspot overflow trimming & balanced drip-release scheduler")
    ap.add_argument("--db", default="")
    ap.add_argument("--lock", default="")
    ap.add_argument("--container", default=DEFAULT_CONTAINER)
    ap.add_argument("--static-cache", default=DEFAULT_STATIC_CACHE)
    ap.add_argument("--no-lock", action="store_true")
    ap.add_argument("--skip-container-sync", action="store_true")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_trim = sub.add_parser("trim-months")
    p_trim.add_argument("--months", default="2026-10,2026-11,2026-12")
    p_trim.add_argument("--min-month", type=int, default=92)
    p_trim.add_argument("--max-month", type=int, default=105)
    p_trim.add_argument("--reserve-days", default="")
    p_trim.add_argument("--today", default="")
    p_trim.add_argument("--seed", type=int, default=None)
    p_trim.add_argument("--dry-run", action="store_true")
    p_trim.add_argument("--apply", action="store_true")
    p_trim.set_defaults(func=cmd_trim_months)

    p_col = sub.add_parser("collect-overflow")
    p_col.add_argument("--date", default="")
    p_col.add_argument("--until", default="2026-12-30")
    p_col.add_argument("--daily-cap", type=int, default=3)
    p_col.add_argument("--dry-run", action="store_true")
    p_col.add_argument("--apply", action="store_true")
    p_col.set_defaults(func=cmd_collect_overflow)

    p_rel = sub.add_parser("release-due")
    p_rel.add_argument("--now", default="")
    p_rel.add_argument("--start-date", default="2026-12-31")
    p_rel.add_argument("--min-month", type=int, default=92)
    p_rel.add_argument("--max-month", type=int, default=105)
    p_rel.add_argument("--min-daily", type=int, default=1)
    p_rel.add_argument("--max-daily", type=int, default=4)
    p_rel.add_argument("--start", default="08:30")
    p_rel.add_argument("--end", default="22:30")
    p_rel.add_argument("--seed", type=int, default=None)
    p_rel.add_argument("--dry-run", action="store_true")
    p_rel.add_argument("--apply", action="store_true")
    p_rel.set_defaults(func=cmd_release_due)

    p_st = sub.add_parser("status")
    p_st.set_defaults(func=cmd_status)

    args = ap.parse_args()
    if hasattr(args, "apply") and hasattr(args, "dry_run") and not args.apply and not args.dry_run:
        args.dry_run = True
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
