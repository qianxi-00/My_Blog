"""高产档工作池：从 hotspot_gen_jobs 领任务 → 生成 → 发布。

用法（容器内）：python -m app.workers.hotspot_worker
环境变量：HOTSPOT_WORKERS=4、HOTSPOT_IDLE_SLEEP=15
"""
from __future__ import annotations

import asyncio
import datetime as dt
import os
import socket
import time
import traceback

from sqlalchemy import text

import app.api.v1.router  # noqa: F401  （导入全部路由=注册全部 ORM 模型，否则 relationship 解析失败）
from ..core.database import async_session_maker
from ..services.hotspot_pipeline.harness import run_harness

WORKERS = int(os.environ.get("HOTSPOT_WORKERS", "4"))
IDLE_SLEEP = int(os.environ.get("HOTSPOT_IDLE_SLEEP", "15"))
HEARTBEAT = "/data/pipeline/worker.heartbeat"
MAX_ATTEMPTS = 3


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


async def _claim(worker_id: str) -> dict | None:
    async with async_session_maker() as db:
        row = (
            await db.execute(
                text(
                    "SELECT j.id, j.topic_id, j.attempts, j.scheduled_at, "
                    "t.source, t.external_id, t.title, t.abstract, t.url, t.topic_genre, t.score "
                    "FROM hotspot_gen_jobs j JOIN hotspot_topic_bank t ON t.id = j.topic_id "
                    "WHERE j.status='pending' AND (j.scheduled_at IS NULL OR j.scheduled_at <= :now) "
                    "ORDER BY j.scheduled_at, j.id LIMIT 1"
                ),
                {"now": _now_bj()},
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


async def _finish(job_id: int, hotspot_id: int | None, error: str = "") -> None:
    async with async_session_maker() as db:
        if hotspot_id:
            await db.execute(
                text("UPDATE hotspot_gen_jobs SET status='done', hotspot_id=:h, finished_at=:now, error=NULL WHERE id=:id"),
                {"h": hotspot_id, "now": dt.datetime.now(), "id": job_id},
            )
            await db.execute(
                text("UPDATE hotspot_topic_bank SET status='used' WHERE id=(SELECT topic_id FROM hotspot_gen_jobs WHERE id=:id)"),
                {"id": job_id},
            )
        else:
            row = (await db.execute(text("SELECT attempts FROM hotspot_gen_jobs WHERE id=:id"), {"id": job_id})).first()
            attempts = int(row[0]) if row else MAX_ATTEMPTS
            status = "failed" if attempts >= MAX_ATTEMPTS else "pending"
            await db.execute(
                text("UPDATE hotspot_gen_jobs SET status=:st, finished_at=:now, error=:err WHERE id=:id"),
                {"st": status, "now": dt.datetime.now(), "err": (error or "")[:2000], "id": job_id},
            )
        await db.commit()


async def _skip_topic(job_id: int, reason: str) -> None:
    """选题没有可引用配图或属于空壳论文 → 标记 skipped，任务直接结束，换下一个选题。"""
    async with async_session_maker() as db:
        await db.execute(
            text("UPDATE hotspot_topic_bank SET status='skipped' WHERE id=(SELECT topic_id FROM hotspot_gen_jobs WHERE id=:id)"),
            {"id": job_id},
        )
        await db.execute(
            text("UPDATE hotspot_gen_jobs SET status='failed', attempts=:a, finished_at=:now, error=:err WHERE id=:id"),
            {"a": MAX_ATTEMPTS, "now": dt.datetime.now(), "err": reason[:500], "id": job_id},
        )
        await db.commit()
    _log("skip job#%d: %s" % (job_id, reason[:80]))

async def _run_job(job: dict, worker_id: str) -> None:
    topic = {
        "source": job.get("source") or "arxiv_list",
        "external_id": job.get("external_id"),
        "title": job.get("title"),
        "abstract": job.get("abstract"),
        "url": job.get("url") or "",
        "topic_genre": job.get("topic_genre"),
        "score": float(job.get("score") or 0),
    }
    publish_at = str(job.get("scheduled_at") or "")
    _log(f"{worker_id} start job#{job['id']} [{topic['source']}] {topic['external_id']} {str(topic['title'])[:40]}")
    _beat(f"running job#{job['id']}")
    t0 = dt.datetime.now()
    try:
        state = await run_harness(
            mode="bulk",
            track_slot="",
            publish_flag=True,
            bulk_topic=topic,
            publish_at=publish_at,
        )
        hid = state.get("hotspot_id")
        err = state.get("failed_reason") or ""
        await _finish(job["id"], hid, err)
        dur = int((dt.datetime.now() - t0).total_seconds())
        if hid:
            _log(f"{worker_id} done job#{job['id']} -> hot_topic#{hid} ({dur}s)")
        else:
            _log(f"{worker_id} fail job#{job['id']} ({dur}s): {str(err)[:120]}")
    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc()[-800:]
        msg = str(exc)
        if "无可引用配图" in msg or "无空位放论文原图" in msg or "空壳选题" in msg:
            await _skip_topic(job["id"], msg)
            return
        _log(f"{worker_id} exception job#{job['id']}: {exc}")
        print(tb, flush=True)
        await _finish(job["id"], None, f"{exc}\n{tb}")
    _beat("idle")


async def worker_loop(idx: int) -> None:
    wid = f"w{idx}-{socket.gethostname()[:8]}"
    _log(f"{wid} started")
    while True:
        try:
            job = await _claim(wid)
        except Exception as exc:  # noqa: BLE001
            _log(f"{wid} claim error: {exc}")
            await asyncio.sleep(IDLE_SLEEP)
            continue
        if not job:
            _beat("idle")
            await asyncio.sleep(IDLE_SLEEP)
            continue
        await _run_job(job, wid)


PID_FILE = "/data/pipeline/worker.pid"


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
    """容器重建/部署会杀掉进程，running 任务会永久卡住；启动时把超时未动的放回队列。"""
    async with async_session_maker() as db:
        cut = dt.datetime.now()  # 全新进程=没有别的 worker 在跑，全部 running 都算僵死
        res = await db.execute(
            text(
                "UPDATE hotspot_gen_jobs SET status='pending', error='stale-reclaim' "
                "WHERE status='running' AND (started_at IS NULL OR started_at < :cut)"
            ),
            {"cut": cut},
        )
        await db.commit()
        if res.rowcount:
            _log(f"回收僵死任务 {res.rowcount} 条")

async def main() -> None:
    if os.environ.get("HOTSPOT_ONCE") == "1":
        job = await _claim("once")
        if not job:
            _log("no pending job")
            return
        await _run_job(job, "once")
        return
    _single_instance()
    await _reclaim_stale()
    from ..services.hotspot_pipeline.writer import get_global_llm_concurrency, get_section_concurrency
    _log(
        f"boot workers={WORKERS} section_conc={get_section_concurrency({'_bulk': True})} "
        f"llm_conc={get_global_llm_concurrency()} pid={os.getpid()}"
    )
    await asyncio.gather(*[worker_loop(i + 1) for i in range(WORKERS)])


if __name__ == "__main__":
    asyncio.run(main())
