"""Research OS 全栈体征遥测服务（100% 只读、零子进程、零密钥泄露）。

从 `admin_ops.py` 抽离，为 `GET /api/v1/admin/ops/system-vitals` 提供：
1. 主库 `blog.db` / `blog.db-wal` 体积与 `sag2_corpus.db` 物理只读 `PRAGMA journal_mode=DELETE` 合规探测；
2. 已发布热点 4 档质量分布、原创文章 30s AI 导读覆盖率、精选 Prompt 零 Other 纯净率；
3. 24h 写稿流水线作业计数、`rework_queue_pending` 与选题池余量（缺表优雅降级）；
4. Scheme A 静态缓存文件计数与最新更新时间（缺目录优雅降级）。
"""

from __future__ import annotations

import asyncio
import logging
import os
import time as time_mod
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.config import settings
from ..models.article import Article
from ..models.hot_topic import HotTopic
from ..models.hotspot_bulk import HotspotGenJob, HotspotReworkJob, HotspotTopicBank
from ..models.prompt import Prompt
from . import prerender_service
from .quality_audit_service import (
    _collect_static_cache_fs_stats,
    resolve_sqlite_file_path,
)

logger = logging.getLogger(__name__)
CST = timezone(timedelta(hours=8))


def _now_cst() -> datetime:
    return datetime.now(CST)


def read_main_db_file_sizes(sqlite_path: Optional[str]) -> tuple[int, int]:
    """只读采集主库 blog.db 与 blog.db-wal 字节大小（零写盘、零子进程）。"""
    if not sqlite_path:
        return 0, 0
    db_bytes = 0
    wal_bytes = 0
    try:
        if os.path.isfile(sqlite_path):
            db_bytes = int(os.path.getsize(sqlite_path))
    except OSError:
        db_bytes = 0
    wal_path = f"{sqlite_path}-wal"
    try:
        if os.path.isfile(wal_path):
            wal_bytes = int(os.path.getsize(wal_path))
    except OSError:
        wal_bytes = 0
    return db_bytes, wal_bytes


def read_sag2_vitals_readonly() -> Dict[str, Any]:
    """物理只读采集 sag2_corpus.db 体积、PRAGMA journal_mode 红线与文档/段落计数。"""
    from .sag2 import sag2_retriever

    db_path = sag2_retriever.get_sag2_db_path()
    if not db_path.is_file():
        return {
            "available": False,
            "readonly_mode": True,
            "size_bytes": 0,
            "size_mb": 0.0,
            "journal_mode": None,
            "journal_mode_delete_compliant": False,
            "documents_count": 0,
            "passages_count": 0,
            "updated_at": None,
        }

    size_bytes = 0
    mtime_iso: Optional[str] = None
    try:
        st = db_path.stat()
        size_bytes = int(st.st_size)
        mtime_iso = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
    except OSError:
        size_bytes = 0

    journal_mode: Optional[str] = None
    documents_count = 0
    passages_count = 0
    updated_at: Optional[str] = mtime_iso

    try:
        conn = sag2_retriever._open_readonly_db(db_path)
        try:
            jm_row = conn.execute("PRAGMA journal_mode").fetchone()
            if jm_row and jm_row[0]:
                journal_mode = str(jm_row[0]).strip().lower()

            meta_map: Dict[str, str] = {}
            try:
                for row in conn.execute("SELECT key, value FROM sag2_meta").fetchall():
                    meta_map[str(row["key"])] = str(row["value"])
            except Exception:
                pass

            if meta_map.get("updated_at") or meta_map.get("built_at"):
                updated_at = meta_map.get("updated_at") or meta_map.get("built_at")

            try:
                doc_row = conn.execute("SELECT COUNT(*) FROM sag2_documents").fetchone()
                documents_count = int(doc_row[0] or 0) if doc_row else 0
            except Exception:
                documents_count = 0
            if documents_count == 0 and meta_map.get("total_documents"):
                try:
                    documents_count = int(meta_map["total_documents"])
                except ValueError:
                    pass

            try:
                pas_row = conn.execute("SELECT COUNT(*) FROM sag2_passages").fetchone()
                passages_count = int(pas_row[0] or 0) if pas_row else 0
            except Exception:
                passages_count = 0
            if passages_count == 0 and meta_map.get("total_passages"):
                try:
                    passages_count = int(meta_map["total_passages"])
                except ValueError:
                    pass
        finally:
            conn.close()
    except Exception as exc:
        logger.warning("system-vitals 只读检查 sag2_corpus.db 降级: %s", exc)
        return {
            "available": False,
            "readonly_mode": True,
            "size_bytes": size_bytes,
            "size_mb": round(size_bytes / (1024 * 1024), 2),
            "journal_mode": None,
            "journal_mode_delete_compliant": False,
            "documents_count": 0,
            "passages_count": 0,
            "updated_at": updated_at,
        }

    return {
        "available": True,
        "readonly_mode": True,
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024 * 1024), 2),
        "journal_mode": journal_mode,
        "journal_mode_delete_compliant": journal_mode == "delete",
        "documents_count": documents_count,
        "passages_count": passages_count,
        "updated_at": updated_at,
    }


async def collect_system_vitals(db: AsyncSession) -> Dict[str, Any]:
    """100% 只读采集 Research OS 全栈系统体征（零子进程、零密钥泄露、优雅降级）。"""
    t0 = time_mod.perf_counter()

    sqlite_path = resolve_sqlite_file_path(db)
    static_base_dir = prerender_service.get_materialize_dir()

    (main_db_bytes, main_wal_bytes), sag2_vitals, static_fs = await asyncio.gather(
        asyncio.to_thread(read_main_db_file_sizes, sqlite_path),
        asyncio.to_thread(read_sag2_vitals_readonly),
        asyncio.to_thread(_collect_static_cache_fs_stats, static_base_dir),
    )

    main_journal_mode = "unknown"
    try:
        jm_row = (await db.execute(text("PRAGMA journal_mode"))).first()
        if jm_row and jm_row[0]:
            main_journal_mode = str(jm_row[0]).strip().lower()
    except Exception:
        main_journal_mode = settings.DB_TYPE or "sqlite"

    # 2. 全站内容质量分布直方图（热点 4 档 + 文章 30s AI 导读覆盖率 + 精选 Prompt 零 Other 纯净率）
    buckets = {
        "hall_of_fame_90_plus": 0,
        "high_85_89": 0,
        "pass_80_84": 0,
        "legacy_below_80": 0,
    }
    unscored_count = 0
    scored_sum = 0
    scored_count = 0
    try:
        ht_scores = (
            await db.execute(
                select(HotTopic.review_score).where(HotTopic.status == "published")
            )
        ).scalars().all()
        for raw_score in ht_scores:
            if raw_score is None:
                buckets["legacy_below_80"] += 1
                unscored_count += 1
            else:
                score = int(raw_score)
                scored_sum += score
                scored_count += 1
                if score >= 90:
                    buckets["hall_of_fame_90_plus"] += 1
                elif score >= 85:
                    buckets["high_85_89"] += 1
                elif score >= 80:
                    buckets["pass_80_84"] += 1
                else:
                    buckets["legacy_below_80"] += 1
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("system-vitals 热点质量分布查询降级: %s", exc)
        ht_scores = []

    total_published_hotspots = len(ht_scores)
    avg_hotspot_score = round(scored_sum / scored_count, 1) if scored_count > 0 else None

    articles_total = 0
    articles_intro_covered = 0
    try:
        art_total_sq = (
            select(func.count(Article.id))
            .where(Article.status == "published")
            .scalar_subquery()
        )
        art_intro_sq = (
            select(func.count(Article.id))
            .where(
                Article.status == "published",
                Article.ai_intro_adopted.is_(True),
            )
            .scalar_subquery()
        )
        art_row = (await db.execute(select(art_total_sq, art_intro_sq))).one()
        articles_total = int(art_row[0] or 0)
        articles_intro_covered = int(art_row[1] or 0)
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("system-vitals 文章导读覆盖率查询降级: %s", exc)

    articles_intro_pct = (
        round((articles_intro_covered / articles_total) * 100.0, 1)
        if articles_total > 0
        else 0.0
    )

    prompts_total = 0
    prompts_other_count = 0
    try:
        prompt_total_sq = (
            select(func.count(Prompt.id))
            .where(Prompt.status == "approved")
            .scalar_subquery()
        )
        prompt_other_sq = (
            select(func.count(Prompt.id))
            .where(Prompt.status == "approved", Prompt.category == "Other")
            .scalar_subquery()
        )
        p_row = (await db.execute(select(prompt_total_sq, prompt_other_sq))).one()
        prompts_total = int(p_row[0] or 0)
        prompts_other_count = int(p_row[1] or 0)
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("system-vitals Prompt 纯净率查询降级: %s", exc)

    prompts_purity_pct = (
        round(((prompts_total - prompts_other_count) / prompts_total) * 100.0, 1)
        if prompts_total > 0
        else 100.0
    )

    # 3. 写稿流水线 24h 吞吐与队列水位（表不存在时优雅降级）
    pipeline_available = True
    jobs_24h = {
        "pending": 0,
        "running": 0,
        "done": 0,
        "polish_pending": 0,
        "failed": 0,
        "total": 0,
    }
    topic_bank = {
        "pending": 0,
        "used": 0,
        "skipped": 0,
        "total": 0,
    }
    rework_queue_pending = 0

    cutoff_cst = _now_cst().replace(tzinfo=None) - timedelta(hours=24)
    cutoff_local = datetime.now() - timedelta(hours=24)
    try:
        job_rows = (
            await db.execute(
                select(HotspotGenJob.status, func.count(HotspotGenJob.id))
                .where(
                    or_(
                        HotspotGenJob.scheduled_at >= cutoff_cst,
                        HotspotGenJob.started_at >= cutoff_local,
                        HotspotGenJob.finished_at >= cutoff_local,
                    )
                )
                .group_by(HotspotGenJob.status)
            )
        ).all()
        for raw_st, cnt in job_rows:
            c = int(cnt or 0)
            st_key = str(raw_st or "").strip().lower()
            if st_key in ("polish_pending", "polishing"):
                jobs_24h["polish_pending"] += c
            elif st_key in ("pending", "running", "done", "failed"):
                jobs_24h[st_key] += c
            jobs_24h["total"] += c

        bank_rows = (
            await db.execute(
                select(HotspotTopicBank.status, func.count(HotspotTopicBank.id)).group_by(
                    HotspotTopicBank.status
                )
            )
        ).all()
        for raw_st, cnt in bank_rows:
            c = int(cnt or 0)
            st_key = str(raw_st or "").strip().lower()
            if st_key in ("pending", "used", "skipped"):
                topic_bank[st_key] += c
            topic_bank["total"] += c
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("system-vitals 写稿流水线查询降级: %s", exc)
        pipeline_available = False

    try:
        rework_queue_pending = int(
            (
                await db.execute(
                    select(func.count(HotspotReworkJob.id)).where(
                        HotspotReworkJob.status.in_(("pending", "running"))
                    )
                )
            ).scalar()
            or 0
        )
    except (OperationalError, ProgrammingError):
        rework_queue_pending = 0

    # 4. Scheme A 静态缓存健康度
    ts_candidates = [
        ts
        for ts in (
            static_fs["seo_articles"].get("updated_at"),
            static_fs["seo_hotspots"].get("updated_at"),
            static_fs["content_hotspots"].get("updated_at"),
            static_fs["content_articles"].get("updated_at"),
            static_fs["home_bootstrap"].get("updated_at"),
            static_fs["hotspots_meta"].get("updated_at"),
        )
        if ts
    ]
    latest_static_updated_at = max(ts_candidates) if ts_candidates else None

    seo_articles_count = int(static_fs["seo_articles"]["count"])
    seo_hotspots_count = int(static_fs["seo_hotspots"]["count"])
    static_json_count = (
        int(static_fs["content_hotspots"]["count"])
        + int(static_fs["content_articles"]["count"])
        + (1 if static_fs["home_bootstrap"]["exists"] else 0)
        + (1 if static_fs["hotspots_meta"]["exists"] else 0)
    )

    return {
        "storage": {
            "main_db": {
                "size_bytes": main_db_bytes,
                "size_mb": round(main_db_bytes / (1024 * 1024), 2),
                "wal_size_bytes": main_wal_bytes,
                "wal_size_mb": round(main_wal_bytes / (1024 * 1024), 2),
                "journal_mode": main_journal_mode,
            },
            "sag2": sag2_vitals,
        },
        "quality": {
            "hotspot_score_buckets": {
                **buckets,
                "unscored_count": unscored_count,
                "total_published": total_published_hotspots,
                "avg_score": avg_hotspot_score,
            },
            "articles_ai_intro": {
                "total_published": articles_total,
                "covered_count": articles_intro_covered,
                "coverage_pct": articles_intro_pct,
            },
            "prompts_purity": {
                "total_approved": prompts_total,
                "other_count": prompts_other_count,
                "purity_pct": prompts_purity_pct,
                "zero_other_clean": prompts_other_count == 0,
            },
        },
        "pipeline_24h": {
            "available": pipeline_available,
            "jobs_24h": jobs_24h,
            "rework_queue_pending": rework_queue_pending,
            "topic_bank": topic_bank,
        },
        "static_cache": {
            "available": bool(static_fs["base_dir_exists"]),
            "seo_html_count": seo_articles_count + seo_hotspots_count,
            "seo_articles_count": seo_articles_count,
            "seo_hotspots_count": seo_hotspots_count,
            "static_json_count": static_json_count,
            "total_files": int(static_fs["total_files"]),
            "home_bootstrap_exists": bool(static_fs["home_bootstrap"]["exists"]),
            "hotspots_meta_exists": bool(static_fs["hotspots_meta"]["exists"]),
            "latest_updated_at": latest_static_updated_at,
        },
        "generated_at": _now_cst().isoformat(),
        "scan_ms": round((time_mod.perf_counter() - t0) * 1000.0, 1),
    }
