"""v3 多队列热点工作池：默认 2 并发 worker + 三级优先级调度（P0 日排期 / P1 精修加急 / P2 闲时旧文翻新）。

用法（容器内）：python -m app.workers.hotspot_worker
环境变量：
- HOTSPOT_WORKERS=2（默认 2，配合 HOTSPOT_SECTION_CONCURRENCY=3 与全局 LLM 信号量 <= 8 缓解 768M 容器内存高压）
- HOTSPOT_IDLE_SLEEP=15
- HOTSPOT_PRECLAIM_MINUTES=12（提前 12 分钟预领到点槽位）
- LEGACY_AUTO_POLISH_DAILY_CAP=10（闲时每日最多自动翻新 10 篇历史旧文）
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import os
import re
import socket
import time
import traceback
import weakref
from typing import Any

from sqlalchemy import text

import app.api.v1.router  # noqa: F401  （导入全部路由=注册全部 ORM 模型，否则 relationship 解析失败）
from ..core.config import settings
from ..core.database import async_session_maker
from ..services.hotspot_pipeline.harness import run_harness, run_polish_or_rework

WORKERS = int(os.environ.get("HOTSPOT_WORKERS", "2"))
IDLE_SLEEP = int(os.environ.get("HOTSPOT_IDLE_SLEEP", "15"))
PRECLAIM_LEAD_MINUTES = int(os.environ.get("HOTSPOT_PRECLAIM_MINUTES", "12"))
HEARTBEAT = "/data/pipeline/worker.heartbeat"
PID_FILE = "/data/pipeline/worker.pid"
MAX_ATTEMPTS = 3
MAX_REWORK_RETRIES = 3  # 精修/回炉失败默认自动重试 3 次（首跑 1 次 + 重试 3 次 = 最多 4 次尝试）
MAX_403_AUTO_RETRIES = 6  # HTTP 403 / 上游账号受限默认自动重试 6 次（首跑 + 6 次切号重试）

_LEGACY_ENQUEUE_LOCKS: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = (
    weakref.WeakKeyDictionary()
)


def _get_legacy_enqueue_lock() -> asyncio.Lock:
    """进程内事件循环级互斥锁，防止并发闲置 worker 同时对同一旧文重复入队。"""
    loop = asyncio.get_running_loop()
    lock = _LEGACY_ENQUEUE_LOCKS.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _LEGACY_ENQUEUE_LOCKS[loop] = lock
    return lock


def get_legacy_auto_polish_daily_cap() -> int:
    raw = (os.environ.get("LEGACY_AUTO_POLISH_DAILY_CAP") or "").strip()
    if raw:
        try:
            return max(0, int(raw))
        except ValueError:
            pass
    return max(0, int(getattr(settings, "LEGACY_AUTO_POLISH_DAILY_CAP", 10) or 0))


def _log(msg: str) -> None:
    print(f"[bulk-worker {dt.datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def _beat(note: str) -> None:
    try:
        with open(HEARTBEAT, "w", encoding="utf-8") as f:
            f.write(f"{dt.datetime.now().isoformat(timespec='seconds')} {note}\n")
    except Exception:
        pass


def _now_bj() -> dt.datetime:
    """宿主入队脚本用北京时间为槽位赋值，容器里是 UTC，必须换算后再比较。"""
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).replace(tzinfo=None)


def _today_cst_bounds_local() -> tuple[dt.datetime, dt.datetime]:
    """把今天（北京时间 CST 00:00~24:00）换算成当前进程本地 naive datetime 边界，用于查 created_at。"""
    cst = dt.timezone(dt.timedelta(hours=8))
    now_cst = dt.datetime.now(cst)
    start_cst = now_cst.replace(hour=0, minute=0, second=0, microsecond=0)
    end_cst = start_cst + dt.timedelta(days=1)
    local_tz = dt.datetime.now().astimezone().tzinfo or dt.timezone.utc
    return (
        start_cst.astimezone(local_tz).replace(tzinfo=None),
        end_cst.astimezone(local_tz).replace(tzinfo=None),
    )


def _is_403_error(error: str) -> bool:
    """识别 HTTP 403 / WorkBuddy 账号受限类错误，此类错误可通过切号自动恢复。"""
    from ..services.hotspot_pipeline.graph import is_retryable_403_error

    return is_retryable_403_error(error)


def _retry_backoff_until(attempts: int, *, is_403: bool = False) -> dt.datetime:
    """指数退避（北京时间 naive）：403 切号重试采用短退避（2m/5m/8m/10m/15m），常规失败 10m/20m/30m。"""
    if is_403:
        schedule = (2, 5, 8, 10, 15, 15)
        idx = min(max(attempts - 1, 0), len(schedule) - 1)
        minutes = schedule[idx]
    else:
        minutes = 10 if attempts <= 1 else (20 if attempts == 2 else 30)
    return _now_bj() + dt.timedelta(minutes=minutes)


def _serializable_plan(plan: Any) -> str:
    """把 plan 中可序列化且有价值的字段压成严格合法 JSON（绝不暴力切片破坏 JSON 语法）。

    历史根因（2026-12-29 实测 114/129 = 88.4% 失败精修工单命中）：
    旧实现直接 `json.dumps(keep)[:16000]` 会在字符串中间截断，导致精修侧
    `json.loads` 抛错并静默回退为空 dict `{}`，连带丢失 `_evidence_pack`、`series_key`
    与 `blueprint`，引发盲修与反复打回。
    """
    if not isinstance(plan, dict):
        return "{}"

    def _compact_sources(raw: Any, limit: int = 12, fact_chars: int = 240) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        if not isinstance(raw, list):
            return out
        for item in raw[:limit]:
            if not isinstance(item, dict):
                continue
            entry: dict[str, Any] = {}
            for sk in ("name", "title", "url", "kind", "source"):
                val = item.get(sk)
                if val:
                    entry[sk] = str(val)[:300]
            facts = item.get("facts")
            if isinstance(facts, list) and facts:
                entry["facts"] = [str(f)[:fact_chars] for f in facts[:4] if f]
            elif item.get("snippet"):
                entry["snippet"] = str(item["snippet"])[:fact_chars]
            if entry:
                out.append(entry)
        return out

    def _compact_sections(raw: Any) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        if not isinstance(raw, list):
            return out
        for sec in raw[:12]:
            if not isinstance(sec, dict):
                continue
            item: dict[str, Any] = {}
            for k in ("heading", "purpose", "target_chars", "needs_code"):
                if k in sec:
                    item[k] = sec[k]
            kps = sec.get("key_points")
            if isinstance(kps, list):
                item["key_points"] = [str(x)[:160] for x in kps[:5]]
            out.append(item)
        return out

    keep: dict[str, Any] = {}
    for k in (
        "title",
        "slug",
        "summary",
        "goal",
        "blueprint",
        "primary_category",
        "topic_tag",
        "series_key",
        "series_title",
        "lesson_order",
        "difficulty_level",
        "related_ids",
        "related_refs",
        "_bulk",
        "_polish",
    ):
        if k in plan and plan[k] is not None:
            keep[k] = plan[k]

    if isinstance(plan.get("_bulk_topic"), dict):
        bt = dict(plan["_bulk_topic"])
        if bt.get("abstract"):
            bt["abstract"] = str(bt["abstract"])[:1200]
        if bt.get("syllabus_json"):
            bt["syllabus_json"] = str(bt["syllabus_json"])[:2000]
        keep["_bulk_topic"] = bt

    if plan.get("sections"):
        keep["sections"] = _compact_sections(plan.get("sections"))
    if plan.get("_research_sources"):
        keep["_research_sources"] = _compact_sources(plan.get("_research_sources"))

    ev_raw = str(plan.get("_evidence_pack") or "").strip()
    if ev_raw:
        keep["_evidence_pack"] = ev_raw[:8500]

    # 严格保证返回合法 JSON；优先保住完整 8500 字 _evidence_pack，超 24KB 时先裁冗余字段再收敛证据包
    max_bytes = 24000
    stages: list[tuple[int, str | None]] = [
        (8500, None),
        (8500, "_research_sources"),
        (8500, "sections"),
        (6500, None),
        (4800, None),
        (3200, None),
        (1800, None),
        (0, None),
    ]
    for ev_cap, drop_key in stages:
        if drop_key:
            keep.pop(drop_key, None)
        if ev_raw:
            if ev_cap > 0:
                keep["_evidence_pack"] = ev_raw[:ev_cap]
            else:
                keep.pop("_evidence_pack", None)
        try:
            dumped = json.dumps(keep, ensure_ascii=False, default=str)
        except Exception:
            return "{}"
        if len(dumped) <= max_bytes:
            return dumped
    return json.dumps(
        {k: keep[k] for k in ("title", "slug", "blueprint", "primary_category", "series_key", "lesson_order") if k in keep},
        ensure_ascii=False,
        default=str,
    )


# ---------------------------------------------------------------------------
# P0：当日排期任务（hotspot_gen_jobs）
# ---------------------------------------------------------------------------


async def _claim_gen_job(worker_id: str) -> dict | None:
    now_bj = _now_bj()
    lead_now = now_bj + dt.timedelta(minutes=PRECLAIM_LEAD_MINUTES)
    async with async_session_maker() as db:
        row = (
            await db.execute(
                text(
                    "SELECT j.id, j.topic_id, j.attempts, j.scheduled_at, "
                    "t.source, t.external_id, t.title, t.abstract, t.url, t.topic_genre, t.score, "
                    "t.series_key, t.lesson_order, t.syllabus_json, t.tech_depth_score "
                    "FROM hotspot_gen_jobs j JOIN hotspot_topic_bank t ON t.id = j.topic_id "
                    "WHERE j.status='pending' "
                    "AND (j.scheduled_at IS NULL OR j.scheduled_at <= :lead_now) "
                    "AND (j.next_retry_at IS NULL OR j.next_retry_at <= :now_bj) "
                    "ORDER BY j.scheduled_at ASC, j.id ASC LIMIT 1"
                ),
                {"lead_now": lead_now, "now_bj": now_bj},
            )
        ).mappings().first()
        if not row:
            return None
        upd = await db.execute(
            text(
                "UPDATE hotspot_gen_jobs SET status='running', worker=:w, "
                "started_at=:now, attempts=attempts+1 WHERE id=:id AND status='pending'"
            ),
            {"w": worker_id, "now": dt.datetime.now(), "id": row["id"]},
        )
        await db.commit()
        if upd.rowcount != 1:
            return None
        return dict(row)


async def _finish_gen_job(job_id: int, hotspot_id: int | None, error: str = "") -> None:
    async with async_session_maker() as db:
        if hotspot_id:
            await db.execute(
                text(
                    "UPDATE hotspot_gen_jobs "
                    "SET status='done', hotspot_id=:h, finished_at=:now, error=NULL, next_retry_at=NULL "
                    "WHERE id=:id"
                ),
                {"h": hotspot_id, "now": dt.datetime.now(), "id": job_id},
            )
            await db.execute(
                text(
                    "UPDATE hotspot_topic_bank SET status='used' "
                    "WHERE id=(SELECT topic_id FROM hotspot_gen_jobs WHERE id=:id)"
                ),
                {"id": job_id},
            )
        else:
            row = (await db.execute(text("SELECT attempts FROM hotspot_gen_jobs WHERE id=:id"), {"id": job_id})).first()
            attempts = int(row[0]) if row else MAX_ATTEMPTS
            is_403 = _is_403_error(error)
            max_total = (MAX_403_AUTO_RETRIES + 1) if is_403 else MAX_ATTEMPTS
            if attempts >= max_total:
                status = "failed"
                next_retry = None
            else:
                status = "pending"
                next_retry = _retry_backoff_until(attempts, is_403=is_403)
                if is_403:
                    _log(f"job#{job_id} 命中 HTTP 403，自动安排重试（{attempts}/{max_total}，next={next_retry}）")
            await db.execute(
                text(
                    "UPDATE hotspot_gen_jobs "
                    "SET status=:st, finished_at=:now, error=:err, next_retry_at=:nra "
                    "WHERE id=:id"
                ),
                {
                    "st": status,
                    "now": dt.datetime.now(),
                    "err": (error or "")[:2000],
                    "nra": next_retry,
                    "id": job_id,
                },
            )
        await db.commit()


async def _hand_off_to_polish_queue(job: dict, state: dict) -> None:
    """满 3 轮审稿仍 75-84 分：绝不带病发布，入 hotspot_rework_jobs(mode='auto_polish_draft') 并标 gen_job='polishing'。"""
    score = int(state.get("review_score") or 0)
    plan_json = _serializable_plan(state.get("plan"))
    sched = job.get("scheduled_at")
    if isinstance(sched, str) and sched:
        try:
            sched = dt.datetime.fromisoformat(sched)
        except ValueError:
            sched = None
    async with async_session_maker() as db:
        # 幂等防重：若同一 topic_id 已完成过精修产出或仍有未完结工单，避免重启回收后重复新建课程行
        done_rw = (
            await db.execute(
                text(
                    "SELECT hotspot_id FROM hotspot_rework_jobs "
                    "WHERE topic_id=:tid AND mode='auto_polish_draft' "
                    "AND status='done' AND hotspot_id IS NOT NULL "
                    "ORDER BY id DESC LIMIT 1"
                ),
                {"tid": job["topic_id"]},
            )
        ).first()
        if done_rw and done_rw[0]:
            hid_existing = int(done_rw[0])
            await db.execute(
                text(
                    "UPDATE hotspot_gen_jobs "
                    "SET status='done', hotspot_id=:h, finished_at=:now, error=NULL, next_retry_at=NULL "
                    "WHERE id=:id"
                ),
                {"h": hid_existing, "now": dt.datetime.now(), "id": job["id"]},
            )
            await db.commit()
            _log(f"job#{job['id']} 对应 topic#{job['topic_id']} 已精修发布 hot_topic#{hid_existing}，跳过重复入精修池")
            return

        active_rw = (
            await db.execute(
                text(
                    "SELECT id FROM hotspot_rework_jobs "
                    "WHERE topic_id=:tid AND mode='auto_polish_draft' "
                    "AND status IN ('pending', 'running') LIMIT 1"
                ),
                {"tid": job["topic_id"]},
            )
        ).first()
        if not active_rw:
            await db.execute(
                text(
                    "INSERT INTO hotspot_rework_jobs "
                    "(hotspot_id, topic_id, mode, priority, status, instruction, draft_md, plan_json, "
                    "publish_at, before_score, attempts, created_at) "
                    "VALUES (NULL, :tid, 'auto_polish_draft', 5, 'pending', :instr, :draft, :plan, "
                    ":pub_at, :bscore, 0, :now)"
                ),
                {
                    "tid": job["topic_id"],
                    "instr": str(state.get("review_notes") or "")[:2000],
                    "draft": str(state.get("draft_md") or ""),
                    "plan": plan_json,
                    "pub_at": sched,
                    "bscore": score or None,
                    "now": dt.datetime.now(),
                },
            )
        await db.execute(
            text(
                "UPDATE hotspot_gen_jobs "
                "SET status='polishing', finished_at=:now, error=:err, next_retry_at=NULL "
                "WHERE id=:id"
            ),
            {
                "now": dt.datetime.now(),
                "err": f"转入待精修池 (score={score})",
                "id": job["id"],
            },
        )
        await db.commit()
    _log(f"job#{job['id']} 审稿 {score} 分（75-84）已转入 hotspot_rework_jobs(auto_polish_draft)")


async def _skip_and_swap_topic(job: dict, reason: str) -> bool:
    """空壳选题跳过并同槽位原地递补候补题，保住每日 50 篇配额。返回 True 表示已成功递补。"""
    job_id = int(job["id"])
    old_tid = int(job["topic_id"])
    old_source = str(job.get("source") or "")
    old_genre = str(job.get("topic_genre") or "")
    is_curr = old_source == "curriculum"

    async with async_session_maker() as db:
        await db.execute(
            text("UPDATE hotspot_topic_bank SET status='skipped' WHERE id=:tid"),
            {"tid": old_tid},
        )
        # 优先挑同分区待写候补题，避开已在 hotspot_gen_jobs 中的 topic_id（保 UNIQUE(topic_id)）
        cand = None
        if not is_curr and old_genre:
            cand = (
                await db.execute(
                    text(
                        "SELECT id, title FROM hotspot_topic_bank "
                        "WHERE status='pending' AND source != 'curriculum' AND topic_genre=:g "
                        "AND id != :old_tid "
                        "AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs) "
                        "ORDER BY COALESCE(tech_depth_score, 0) DESC, score DESC, id DESC LIMIT 1"
                    ),
                    {"g": old_genre, "old_tid": old_tid},
                )
            ).mappings().first()
        if not cand and not is_curr:
            cand = (
                await db.execute(
                    text(
                        "SELECT id, title FROM hotspot_topic_bank "
                        "WHERE status='pending' AND source != 'curriculum' "
                        "AND id != :old_tid "
                        "AND id NOT IN (SELECT topic_id FROM hotspot_gen_jobs) "
                        "ORDER BY COALESCE(tech_depth_score, 0) DESC, score DESC, id DESC LIMIT 1"
                    ),
                    {"old_tid": old_tid},
                )
            ).mappings().first()

        if cand:
            new_tid = int(cand["id"])
            await db.execute(
                text(
                    "UPDATE hotspot_gen_jobs "
                    "SET topic_id=:new_tid, status='pending', attempts=0, worker=NULL, "
                    "started_at=NULL, finished_at=NULL, next_retry_at=NULL, error=:err "
                    "WHERE id=:id"
                ),
                {
                    "new_tid": new_tid,
                    "err": f"已跳过空壳题#{old_tid}并递补#{new_tid}: {reason[:200]}",
                    "id": job_id,
                },
            )
            await db.commit()
            _log(f"skip+swap job#{job_id}: 跳过#{old_tid} ({reason[:60]}) -> 同槽递补#{new_tid} {str(cand['title'])[:36]}")
            return True

        await db.execute(
            text(
                "UPDATE hotspot_gen_jobs "
                "SET status='failed', attempts=:a, finished_at=:now, error=:err, next_retry_at=NULL "
                "WHERE id=:id"
            ),
            {"a": MAX_ATTEMPTS, "now": dt.datetime.now(), "err": reason[:500], "id": job_id},
        )
        await db.commit()
    _log(f"skip job#{job_id} (无可用候补题): {reason[:80]}")
    return False


# ---------------------------------------------------------------------------
# P1 / P2：独立精修与历史旧文翻新队列（hotspot_rework_jobs）
# ---------------------------------------------------------------------------


async def _claim_rework_job(worker_id: str, *, min_priority: int = 5, max_priority: int | None = None) -> dict | None:
    now_bj = _now_bj()
    conds = [
        "status='pending'",
        "priority >= :min_p",
        "(next_retry_at IS NULL OR next_retry_at <= :now_bj)",
    ]
    params: dict[str, Any] = {"min_p": min_priority, "now_bj": now_bj}
    if max_priority is not None:
        conds.append("priority <= :max_p")
        params["max_p"] = max_priority

    where_sql = " AND ".join(conds)
    async with async_session_maker() as db:
        try:
            row = (
                await db.execute(
                    text(
                        "SELECT id, hotspot_id, topic_id, mode, priority, status, instruction, "
                        "draft_md, plan_json, publish_at, before_score, after_score, attempts "
                        f"FROM hotspot_rework_jobs WHERE {where_sql} "
                        "ORDER BY priority DESC, id ASC LIMIT 1"
                    ),
                    params,
                )
            ).mappings().first()
        except Exception:
            return None
        if not row:
            return None
        upd = await db.execute(
            text(
                "UPDATE hotspot_rework_jobs SET status='running', worker=:w, "
                "started_at=:now, attempts=attempts+1 WHERE id=:id AND status='pending'"
            ),
            {"w": worker_id, "now": dt.datetime.now(), "id": row["id"]},
        )
        await db.commit()
        if upd.rowcount != 1:
            return None
        return dict(row)


async def enqueue_legacy_auto_polish_if_allowed() -> int | None:
    """P2 闲时历史旧文自动翻新：检查今日 CST 上限（默认 10 篇），未满则挑选 1 篇最低质已发布旧文入队。"""
    cap = get_legacy_auto_polish_daily_cap()
    if cap <= 0:
        return None
    async with _get_legacy_enqueue_lock():
        start_local, end_local = _today_cst_bounds_local()
        recent_cut = dt.datetime.now() - dt.timedelta(days=30)

        async with async_session_maker() as db:
            try:
                today_cnt_row = (
                    await db.execute(
                        text(
                            "SELECT COUNT(*) FROM hotspot_rework_jobs "
                            "WHERE mode='legacy_auto_polish' "
                            "AND created_at >= :start_dt AND created_at < :end_dt"
                        ),
                        {"start_dt": start_local, "end_dt": end_local},
                    )
                ).first()
                today_cnt = int(today_cnt_row[0] or 0) if today_cnt_row else 0
                if today_cnt >= cap:
                    return None

                # 避免并发 worker 同时入队多条：若当前已有 pending/running 的 legacy_auto_polish，直接不重复入队
                inflight_row = (
                    await db.execute(
                        text(
                            "SELECT COUNT(*) FROM hotspot_rework_jobs "
                            "WHERE mode='legacy_auto_polish' AND status IN ('pending', 'running')"
                        )
                    )
                ).first()
                if inflight_row and int(inflight_row[0] or 0) > 0:
                    return None

                rows = (
                    await db.execute(
                        text(
                            "SELECT id, review_score, analysis_md FROM hot_topics "
                            "WHERE status='published' "
                            "AND id NOT IN ("
                            "  SELECT hotspot_id FROM hotspot_rework_jobs "
                            "  WHERE hotspot_id IS NOT NULL "
                            "  AND (status IN ('pending', 'running') OR (status='done' AND created_at >= :recent_cut))"
                            ") "
                            "ORDER BY COALESCE(review_score, 0) ASC, LENGTH(COALESCE(analysis_md, '')) ASC, id ASC "
                            "LIMIT 50"
                        ),
                        {"recent_cut": recent_cut},
                    )
                ).mappings().all()
            except Exception as exc:  # noqa: BLE001
                _log(f"扫描历史旧文翻新候选失败: {str(exc)[:100]}")
                return None

            picked: tuple[int, int | None, str] | None = None
            for r in rows:
                hid = int(r["id"])
                rscore = r.get("review_score")
                md = str(r.get("analysis_md") or "")
                img_n = len(re.findall(r"!\[[^\]]*\]\([^)]+\)", md))
                mm_n = len(re.findall(r"```mermaid", md))
                cn_chars = len(re.findall(r"[\u4e00-\u9fff]", md))
                reasons: list[str] = []
                if rscore is not None and int(rscore) < 85:
                    reasons.append(f"审稿分 {rscore}<85")
                if (img_n + mm_n) < 1:
                    reasons.append("缺少架构/流程图")
                if cn_chars < 2400:
                    reasons.append(f"正文字数 {cn_chars}<2400")
                if reasons:
                    picked = (hid, int(rscore) if rscore is not None else None, "；".join(reasons))
                    break

            if not picked:
                return None

            hid, bscore, reason_text = picked
            res = await db.execute(
                text(
                    "INSERT INTO hotspot_rework_jobs "
                    "(hotspot_id, topic_id, mode, priority, status, instruction, before_score, attempts, created_at) "
                    "VALUES (:hid, NULL, 'legacy_auto_polish', 1, 'pending', :instr, :bs, 0, :now)"
                ),
                {
                    "hid": hid,
                    "instr": f"闲时自动体检触发（{reason_text}）：补齐具体实例推演、升级多型 SVG 信息图、清除 AI 套话并达到 >=85 分标准",
                    "bs": bscore,
                    "now": dt.datetime.now(),
                },
            )
            await db.commit()
            new_id = int(res.lastrowid or 0)
            _log(f"P2 自动入队历史旧文翻新 rework#{new_id} -> hot_topic#{hid}（今日 {today_cnt + 1}/{cap}，{reason_text}）")
            return new_id


async def _finish_rework_job(
    rework_job: dict,
    hotspot_id: int | None,
    *,
    before_score: int | None = None,
    after_score: int | None = None,
    error: str = "",
    improved_draft_md: str = "",
    updated_instruction: str = "",
) -> None:
    rid = int(rework_job["id"])
    mode = str(rework_job.get("mode") or "")
    topic_id = rework_job.get("topic_id")

    async with async_session_maker() as db:
        if hotspot_id:
            await db.execute(
                text(
                    "UPDATE hotspot_rework_jobs "
                    "SET status='done', hotspot_id=:h, "
                    "before_score=COALESCE(before_score, :bs), after_score=:as, "
                    "finished_at=:now, error=NULL, next_retry_at=NULL "
                    "WHERE id=:id"
                ),
                {
                    "h": hotspot_id,
                    "bs": before_score,
                    "as": after_score,
                    "now": dt.datetime.now(),
                    "id": rid,
                },
            )
            if topic_id and mode in ("auto_polish_draft", "admin_full_rework"):
                await db.execute(
                    text(
                        "UPDATE hotspot_gen_jobs "
                        "SET status='done', hotspot_id=:h, finished_at=:now, error=NULL, next_retry_at=NULL "
                        "WHERE topic_id=:tid"
                    ),
                    {"h": hotspot_id, "now": dt.datetime.now(), "tid": int(topic_id)},
                )
                await db.execute(
                    text("UPDATE hotspot_topic_bank SET status='used' WHERE id=:tid"),
                    {"tid": int(topic_id)},
                )
        else:
            row = (await db.execute(text("SELECT attempts FROM hotspot_rework_jobs WHERE id=:id"), {"id": rid})).first()
            attempts = int(row[0]) if row else (MAX_REWORK_RETRIES + 1)
            is_403 = _is_403_error(error)
            max_total = (MAX_403_AUTO_RETRIES + 1) if is_403 else (MAX_REWORK_RETRIES + 1)
            if attempts >= max_total:
                st = "failed"
                next_retry = None
            else:
                st = "pending"
                next_retry = _retry_backoff_until(attempts, is_403=is_403)
                _log(
                    f"rework#{rid} {'命中 HTTP 403' if is_403 else '精修失败'}，"
                    f"自动安排重试（{attempts}/{max_total}，next={next_retry}）"
                )
            carry_draft = (
                st == "pending"
                and mode == "auto_polish_draft"
                and bool(improved_draft_md and len(improved_draft_md) >= 2000)
                and after_score is not None
                and int(after_score) >= int(before_score or 0)
            )
            if carry_draft:
                await db.execute(
                    text(
                        "UPDATE hotspot_rework_jobs "
                        "SET status=:st, before_score=:bs_new, after_score=:as, "
                        "draft_md=:dmd, instruction=COALESCE(NULLIF(:instr, ''), instruction), "
                        "finished_at=:now, error=:err, next_retry_at=:nra "
                        "WHERE id=:id"
                    ),
                    {
                        "st": st,
                        "bs_new": int(after_score),
                        "as": after_score,
                        "dmd": improved_draft_md,
                        "instr": (updated_instruction or "")[:2000],
                        "now": dt.datetime.now(),
                        "err": (error or "")[:2000],
                        "nra": next_retry,
                        "id": rid,
                    },
                )
            else:
                await db.execute(
                    text(
                        "UPDATE hotspot_rework_jobs "
                        "SET status=:st, before_score=COALESCE(before_score, :bs), after_score=:as, "
                        "finished_at=:now, error=:err, next_retry_at=:nra "
                        "WHERE id=:id"
                    ),
                    {
                        "st": st,
                        "bs": before_score,
                        "as": after_score,
                        "now": dt.datetime.now(),
                        "err": (error or "")[:2000],
                        "nra": next_retry,
                        "id": rid,
                    },
                )
            if st == "failed" and topic_id and mode in ("auto_polish_draft", "admin_full_rework"):
                await db.execute(
                    text(
                        "UPDATE hotspot_gen_jobs SET status='failed', finished_at=:now, error=:err "
                        "WHERE topic_id=:tid AND status='polishing'"
                    ),
                    {"now": dt.datetime.now(), "err": (error or "精修失败")[:1000], "tid": int(topic_id)},
                )
        await db.commit()


# ---------------------------------------------------------------------------
# 三级优先级调度入口（P0 新排期 > P1 人工精修/待精修草稿 > P2 每日 10 篇旧文翻新）
# ---------------------------------------------------------------------------


async def claim_next_task(worker_id: str) -> tuple[str, dict] | None:
    """按严格三级优先级领取下一个任务：返回 `('gen', job)`、`('rework', job)` 或 `None`。"""
    # P0：到点日排期任务（提前 12 分钟预领）
    gen = await _claim_gen_job(worker_id)
    if gen:
        return "gen", gen

    # P1：高优先级精修/回炉（priority >= 5：人工 priority=10 > 待精修草稿 priority=5）
    rw_high = await _claim_rework_job(worker_id, min_priority=5)
    if rw_high:
        return "rework", rw_high

    # P2：已有低优精修任务优先领，否则在每日上限内自动挑 1 篇历史低质旧文入队再领
    rw_low = await _claim_rework_job(worker_id, min_priority=0, max_priority=4)
    if rw_low:
        return "rework", rw_low

    enqueued = await enqueue_legacy_auto_polish_if_allowed()
    if enqueued:
        rw_legacy = await _claim_rework_job(worker_id, min_priority=0, max_priority=4)
        if rw_legacy:
            return "rework", rw_legacy
    return None


# 向后兼容别名（供历史脚本/调用方复用）
_claim = _claim_gen_job


async def _run_gen_job(job: dict, worker_id: str) -> None:
    source = str(job.get("source") or "arxiv_list")
    is_curr = source == "curriculum" or bool(job.get("series_key"))
    topic = {
        "source": source,
        "external_id": job.get("external_id"),
        "title": job.get("title"),
        "abstract": job.get("abstract"),
        "url": job.get("url") or "",
        "topic_genre": job.get("topic_genre"),
        "score": float(job.get("score") or 0),
        "series_key": job.get("series_key"),
        "lesson_order": job.get("lesson_order"),
        "syllabus_json": job.get("syllabus_json"),
        "tech_depth_score": job.get("tech_depth_score"),
    }
    publish_at = str(job.get("scheduled_at") or "")
    _log(f"{worker_id} start P0 job#{job['id']} [{source}] {topic['external_id']} {str(topic['title'])[:40]}")
    _beat(f"running gen#{job['id']}")
    t0 = dt.datetime.now()
    try:
        state = await run_harness(
            mode="curriculum" if is_curr else "bulk",
            track_slot="",
            publish_flag=True,
            bulk_topic=topic,
            publish_at=publish_at,
        )
        hid = state.get("hotspot_id")
        dur = int((dt.datetime.now() - t0).total_seconds())
        if hid:
            await _finish_gen_job(job["id"], hid, "")
            _log(f"{worker_id} done job#{job['id']} -> hot_topic#{hid} score={state.get('review_score')} ({dur}s)")
        elif state.get("polish_pending"):
            await _hand_off_to_polish_queue(job, state)
            _log(f"{worker_id} polishing job#{job['id']} score={state.get('review_score')} ({dur}s)")
        else:
            err = state.get("failed_reason") or ""
            await _finish_gen_job(job["id"], None, err)
            _log(f"{worker_id} fail job#{job['id']} ({dur}s): {str(err)[:120]}")
    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc()[-800:]
        msg = str(exc)
        if "无可引用配图" in msg or "无空位放论文原图" in msg or "空壳选题" in msg:
            await _skip_and_swap_topic(job, msg)
            return
        _log(f"{worker_id} exception job#{job['id']}: {exc}")
        print(tb, flush=True)
        await _finish_gen_job(job["id"], None, f"{exc}\n{tb}")
    _beat("idle")


async def _run_rework_job(job: dict, worker_id: str) -> None:
    rid = int(job["id"])
    mode = str(job.get("mode") or "admin_polish")
    prio = int(job.get("priority") or 0)
    _log(f"{worker_id} start rework#{rid} [{mode} p={prio}] hotspot={job.get('hotspot_id')} topic={job.get('topic_id')}")
    _beat(f"running rework#{rid}")
    t0 = dt.datetime.now()
    try:
        res = await run_polish_or_rework(job)
        hid = res.get("hotspot_id")
        bscore = res.get("before_score")
        ascore = res.get("after_score")
        err = str(res.get("failed_reason") or "")
        best_md = str(res.get("best_draft_md") or "")
        best_notes = str(res.get("review_notes") or "")
        await _finish_rework_job(
            job,
            hid,
            before_score=bscore,
            after_score=ascore,
            error=err,
            improved_draft_md=best_md,
            updated_instruction=best_notes,
        )
        dur = int((dt.datetime.now() - t0).total_seconds())
        if hid:
            _log(f"{worker_id} done rework#{rid} [{mode}] -> hot_topic#{hid} {bscore}->{ascore} ({dur}s)")
        else:
            _log(f"{worker_id} fail rework#{rid} [{mode}] score={ascore} ({dur}s): {err[:120]}")
    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc()[-800:]
        _log(f"{worker_id} exception rework#{rid}: {exc}")
        print(tb, flush=True)
        await _finish_rework_job(job, None, error=f"{exc}\n{tb}")
    _beat("idle")


async def worker_loop(idx: int) -> None:
    wid = f"w{idx}-{socket.gethostname()[:8]}"
    _log(f"{wid} started")
    while True:
        try:
            task = await claim_next_task(wid)
        except Exception as exc:  # noqa: BLE001
            _log(f"{wid} claim error: {exc}")
            await asyncio.sleep(IDLE_SLEEP)
            continue
        if not task:
            _beat("idle")
            await asyncio.sleep(IDLE_SLEEP)
            continue
        kind, payload = task
        if kind == "gen":
            await _run_gen_job(payload, wid)
        else:
            await _run_rework_job(payload, wid)


def _single_instance() -> None:
    """只允许一个工作池进程：残留进程先 SIGTERM，避免两个进程互抢任务。"""
    try:
        old = int(open(PID_FILE, encoding="utf-8").read().strip() or 0)
    except Exception:
        old = 0
    if old and old != os.getpid():
        try:
            os.kill(old, 15)
            _log(f"结束残留工作池进程 {old}")
            time.sleep(5)
        except Exception:
            pass
    try:
        with open(PID_FILE, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))
    except Exception:
        pass


async def _reclaim_stale() -> None:
    """容器重建/部署会杀掉进程，running 任务会永久卡住；启动时同时回收 gen 与 rework 两张表的僵死任务。"""
    async with async_session_maker() as db:
        cut = dt.datetime.now()  # 全新进程=没有别的 worker 在跑，全部 running 都算僵死
        res_gen = await db.execute(
            text(
                "UPDATE hotspot_gen_jobs SET status='pending', error='stale-reclaim' "
                "WHERE status='running' AND (started_at IS NULL OR started_at < :cut)"
            ),
            {"cut": cut},
        )
        reclaimed_rework = 0
        try:
            res_rw = await db.execute(
                text(
                    "UPDATE hotspot_rework_jobs SET status='pending', error='stale-reclaim' "
                    "WHERE status='running' AND (started_at IS NULL OR started_at < :cut)"
                ),
                {"cut": cut},
            )
            reclaimed_rework = int(res_rw.rowcount or 0)
        except Exception:
            pass
        await db.commit()
        if res_gen.rowcount or reclaimed_rework:
            _log(f"回收僵死任务：gen={res_gen.rowcount} 条，rework={reclaimed_rework} 条")


async def main() -> None:
    if os.environ.get("HOTSPOT_ONCE") == "1":
        task = await claim_next_task("once")
        if not task:
            _log("no pending job")
            return
        kind, payload = task
        if kind == "gen":
            await _run_gen_job(payload, "once")
        else:
            await _run_rework_job(payload, "once")
        return
    _single_instance()
    await _reclaim_stale()
    from ..services.hotspot_pipeline.writer import get_global_llm_concurrency, get_section_concurrency

    _log(
        f"boot workers={WORKERS} section_conc={get_section_concurrency({'_bulk': True})} "
        f"llm_conc={get_global_llm_concurrency()} preclaim={PRECLAIM_LEAD_MINUTES}m "
        f"legacy_cap={get_legacy_auto_polish_daily_cap()}/d pid={os.getpid()}"
    )
    await asyncio.gather(*[worker_loop(i + 1) for i in range(WORKERS)])


if __name__ == "__main__":
    asyncio.run(main())

