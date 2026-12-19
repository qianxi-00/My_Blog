"""内容质量体检、反 Slop 审计雷达与系统资源遥测服务层（从 admin_ops.py 抽离）

职责边界：
- 纯业务逻辑：热点结构体检（图/表/Mermaid/字数/审稿分）、反 Slop 病灶扫描（口头禅/虚构死链/代码块/摘要/低分）、
  综合健康度评分与分页排序；
- 只读遥测：SQLite 主库/WAL/SHM 体积、预渲染覆盖率、SAG2 只读语料库状态汇总与系统健康检查。
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time as time_mod
from datetime import datetime
from typing import Any, Awaitable, Callable, Dict, Iterable, List, Literal, Optional, Sequence

from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.config import settings
from ..core.redis import get_redis
from ..models.article import Article, ArticleBody, ArticleTag
from ..models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from ..models.hotspot_bulk import HotspotReworkJob
from .email_service import email_service

logger = logging.getLogger(__name__)

_IMG_MD_RE = re.compile(r"!\[[^\]]*\]\([^)\s]+\)")
_IMG_HTML_RE = re.compile(r"<img\b[^>]*\bsrc=", re.IGNORECASE)
_TABLE_SEP_RE = re.compile(r"(?m)^\|[\s:|-]+\|\s*$")
_MERMAID_RE = re.compile(r"```\s*mermaid\b", re.IGNORECASE)
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_FENCE_LINE_RE = re.compile(r"(?m)^[ \t]*```([^\r\n`]*)")

RADAR_CLICHE_THRESHOLDS: Dict[str, int] = {
    "账本": 4,
    "不只是": 3,
    "闭环": 4,
}
RADAR_FABRICATED_MARKERS: tuple[str, ...] = ("笔者构造", "非论文实测", "来源待补")
RADAR_VALID_DEFECTS = frozenset({
    "all",
    "cliche_overuse",
    "fabricated_or_broken_ref",
    "no_code_block",
    "short_summary",
    "low_or_missing_score",
})
DEFAULT_V3_POLISH_INSTRUCTION = (
    "Anti-Slop v3 定向精修：消除「账本/不只是/闭环」等高频口头禅与虚构/待补表述，"
    "补充可运行或贴合工程实践的非 Mermaid 代码块，并打磨 90~150 字高密度摘要与 30 秒结构化导读。"
)


def _iso_or_none(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() if value is not None else None


def diagnose_hotspot_quality(body_md: Optional[str], review_score: Optional[int]) -> Dict[str, Any]:
    """诊断单篇热点的配图/表格/Mermaid/字数与审稿分达标情况。"""
    text_md = body_md or ""
    img_count = len(_IMG_MD_RE.findall(text_md)) + len(_IMG_HTML_RE.findall(text_md))
    table_count = len(_TABLE_SEP_RE.findall(text_md))
    mermaid_count = len(_MERMAID_RE.findall(text_md))
    cjk_count = len(_CJK_RE.findall(text_md))
    char_count = cjk_count if cjk_count > 0 else len(re.sub(r"\s+", "", text_md))

    issues: List[str] = []
    if review_score is None:
        issues.append("未记录审稿分")
    elif review_score < 85:
        issues.append(f"审稿分低于 85 ({review_score})")

    if img_count < 2:
        issues.append(f"配图不足 ({img_count}/2)")
    if table_count < 2:
        issues.append(f"表格不足 ({table_count}/2)")
    if mermaid_count < 2:
        issues.append(f"Mermaid 图不足 ({mermaid_count}/2)")
    if char_count < 4500:
        issues.append(f"正文偏短 ({char_count} 字)")

    return {
        "img_count": img_count,
        "table_count": table_count,
        "mermaid_count": mermaid_count,
        "char_count": char_count,
        "review_score": review_score,
        "issues": issues,
    }


def count_non_mermaid_code_blocks(md: str) -> int:
    """线性扫描围栏代码块数量（排除 mermaid 图表块），零正则回溯。"""
    if "```" not in md:
        return 0
    in_fence = False
    count = 0
    for m in _FENCE_LINE_RE.finditer(md):
        lang = (m.group(1) or "").strip().split()[0].lower() if (m.group(1) or "").strip() else ""
        if not in_fence:
            in_fence = True
            if lang != "mermaid":
                count += 1
        else:
            in_fence = False
    return count


def has_structured_hotspot_intro(key_points_json: Any) -> bool:
    """判断热点是否具备 30 秒结构化导读要点。"""
    if not key_points_json:
        return False
    if isinstance(key_points_json, dict):
        for key in ("points", "takeaways", "bullets", "summary"):
            val = key_points_json.get(key)
            if isinstance(val, list) and any(str(x).strip() for x in val):
                return True
            if isinstance(val, str) and val.strip():
                return True
        return False
    if isinstance(key_points_json, list):
        return any(str(x).strip() for x in key_points_json)
    if isinstance(key_points_json, str):
        return len(key_points_json.strip()) > 4
    return False


def scan_item_defects(
    *,
    item_id: int,
    content_type: Literal["hotspot", "article"],
    title: str,
    slug: Optional[str],
    category: Optional[str],
    summary: Optional[str],
    body_md: Optional[str],
    review_score: Optional[int],
    has_pending_rework: bool,
) -> Dict[str, Any]:
    """扫描单篇热点或原创文章的反 Slop 病灶并计算严重度分数。"""
    text_md = body_md or ""
    clean_summary = (summary or "").strip()
    summary_len = len(clean_summary)
    code_block_count = count_non_mermaid_code_blocks(text_md)

    cliche_counts = {word: text_md.count(word) for word in RADAR_CLICHE_THRESHOLDS}
    cliche_hits = [
        f"{word}×{cnt}"
        for word, cnt in cliche_counts.items()
        if cnt >= RADAR_CLICHE_THRESHOLDS[word]
    ]
    fabricated_hits = [marker for marker in RADAR_FABRICATED_MARKERS if marker in text_md]

    defects: List[Dict[str, str]] = []
    severity = 0

    if fabricated_hits:
        defects.append(
            {
                "code": "fabricated_or_broken_ref",
                "label": "疑似虚构/死链",
                "detail": "命中：" + "、".join(fabricated_hits),
            }
        )
        severity += 40 + 10 * len(fabricated_hits)

    if cliche_hits:
        defects.append(
            {
                "code": "cliche_overuse",
                "label": "口头禅超标",
                "detail": " / ".join(cliche_hits),
            }
        )
        excess = sum(
            max(0, cliche_counts[w] - th + 1)
            for w, th in RADAR_CLICHE_THRESHOLDS.items()
            if cliche_counts[w] >= th
        )
        severity += 28 + min(30, excess * 3)

    if code_block_count == 0:
        defects.append(
            {
                "code": "no_code_block",
                "label": "缺少代码块",
                "detail": "0 个非 Mermaid 代码块",
            }
        )
        severity += 16

    if summary_len < 45:
        defects.append(
            {
                "code": "short_summary",
                "label": "摘要过短",
                "detail": f"当前 {summary_len} 字（建议 ≥45 字）",
            }
        )
        severity += 14

    if content_type == "hotspot":
        if review_score is None:
            defects.append(
                {
                    "code": "low_or_missing_score",
                    "label": "未记录审稿分",
                    "detail": "历史旧文无审稿分",
                }
            )
            severity += 12
        elif review_score < 85:
            defects.append(
                {
                    "code": "low_or_missing_score",
                    "label": f"低审稿分 ({review_score})",
                    "detail": f"审稿分 {review_score} < 85 发布线",
                }
            )
            severity += 20 + max(0, 85 - review_score)

    return {
        "id": int(item_id),
        "content_type": content_type,
        "title": title,
        "slug": slug,
        "url": f"/hotspots/{item_id}" if content_type == "hotspot" else f"/articles/{item_id}",
        "category": category or "未分类",
        "review_score": review_score,
        "summary_len": summary_len,
        "code_block_count": code_block_count,
        "cliche_counts": cliche_counts,
        "defects": defects,
        "defect_codes": [d["code"] for d in defects],
        "severity": severity,
        "has_pending_rework": has_pending_rework,
    }


def build_hotspot_quality_audit_page(
    rows: Sequence[Any],
    active_rework_ids: set[int],
    *,
    filter_type: str = "all",
    page: int = 1,
    page_size: int = 20,
) -> Dict[str, Any]:
    """将热点标量行汇总为质量体检分页结果与摘要统计（纯计算）。"""
    normalized_filter = (filter_type or "all").strip().lower()
    if normalized_filter not in {"all", "low_score", "missing_media", "short_body"}:
        normalized_filter = "all"

    diagnosed_all: List[Dict[str, Any]] = []
    low_score_count = 0
    missing_media_count = 0
    short_body_count = 0

    for row in rows:
        md = row.body_md if row.body_md else row.analysis_md
        diag = diagnose_hotspot_quality(md, row.review_score)

        is_low_score = diag["review_score"] is None or diag["review_score"] < 85
        is_missing_media = (
            diag["img_count"] < 2 or diag["table_count"] < 2 or diag["mermaid_count"] < 2
        )
        is_short_body = diag["char_count"] < 4500

        if is_low_score:
            low_score_count += 1
        if is_missing_media:
            missing_media_count += 1
        if is_short_body:
            short_body_count += 1

        include = (
            normalized_filter == "all"
            or (normalized_filter == "low_score" and is_low_score)
            or (normalized_filter == "missing_media" and is_missing_media)
            or (normalized_filter == "short_body" and is_short_body)
        )
        if not include:
            continue

        diagnosed_all.append(
            {
                "id": int(row.id),
                "title": row.title,
                "slug": row.slug,
                "topic_date": row.topic_date.isoformat() if row.topic_date else None,
                "primary_category": row.primary_category,
                "series_key": row.series_key,
                "series_title": row.series_title,
                "lesson_order": row.lesson_order,
                "published_at": _iso_or_none(row.published_at),
                "img_count": diag["img_count"],
                "table_count": diag["table_count"],
                "mermaid_count": diag["mermaid_count"],
                "char_count": diag["char_count"],
                "review_score": diag["review_score"],
                "issues": diag["issues"],
                "has_pending_rework": int(row.id) in active_rework_ids,
            }
        )

    diagnosed_all.sort(
        key=lambda item: (
            -len(item["issues"]),
            item["review_score"] if item["review_score"] is not None else -1,
            item["char_count"],
            -item["id"],
        )
    )

    total = len(diagnosed_all)
    total_pages = max(1, (total + page_size - 1) // page_size)
    offset = (page - 1) * page_size
    page_items = diagnosed_all[offset : offset + page_size]

    return {
        "data": page_items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "summary": {
            "total_scanned": len(rows),
            "low_score_count": low_score_count,
            "missing_media_count": missing_media_count,
            "short_body_count": short_body_count,
        },
    }


def compute_quality_radar_report(
    hotspot_rows: Sequence[Any],
    article_rows: Sequence[Any],
    *,
    tagged_hotspot_ids: Iterable[int],
    tagged_article_ids: Iterable[int],
    active_rework_ids: Iterable[int],
    defect_type: str = "all",
    content_type: Literal["all", "hotspot", "article"] = "all",
    limit: int = 20,
) -> Dict[str, Any]:
    """根据已发布热点与原创文章标量行计算反 Slop 审计雷达核心报告（纯计算，零 DB 依赖）。"""
    norm_defect = (defect_type or "all").strip().lower()
    if norm_defect not in RADAR_VALID_DEFECTS:
        norm_defect = "all"

    tagged_ht_set = set(tagged_hotspot_ids)
    tagged_art_set = set(tagged_article_ids)
    active_rw_set = set(active_rework_ids)

    score_bands = {
        "excellent_90_plus": 0,
        "good_85_89": 0,
        "warning_75_84": 0,
        "low_under_75": 0,
        "unscored": 0,
    }
    scored_sum = 0
    scored_count = 0

    defect_counts: Dict[str, int] = {
        "cliche_overuse": 0,
        "fabricated_or_broken_ref": 0,
        "no_code_block": 0,
        "short_summary": 0,
        "low_or_missing_score": 0,
    }

    hotspot_tagged = 0
    hotspot_with_intro = 0
    article_tagged = 0
    article_with_intro = 0

    clean_slop_items = 0
    with_code_items = 0
    good_summary_items = 0

    anomalies_all: List[Dict[str, Any]] = []

    for row in hotspot_rows:
        hid = int(row.id)
        md = row.body_md if row.body_md else row.analysis_md
        rscore = int(row.review_score) if row.review_score is not None else None
        if rscore is None:
            score_bands["unscored"] += 1
        else:
            scored_sum += rscore
            scored_count += 1
            if rscore >= 90:
                score_bands["excellent_90_plus"] += 1
            elif rscore >= 85:
                score_bands["good_85_89"] += 1
            elif rscore >= 75:
                score_bands["warning_75_84"] += 1
            else:
                score_bands["low_under_75"] += 1

        if hid in tagged_ht_set or bool((row.topic_tag or "").strip()):
            hotspot_tagged += 1
        if has_structured_hotspot_intro(row.key_points_json):
            hotspot_with_intro += 1

        scanned = scan_item_defects(
            item_id=hid,
            content_type="hotspot",
            title=row.title or f"热点 #{hid}",
            slug=row.slug,
            category=row.primary_category,
            summary=row.summary,
            body_md=md,
            review_score=rscore,
            has_pending_rework=hid in active_rw_set,
        )
        codes = scanned["defect_codes"]
        for c in codes:
            if c in defect_counts:
                defect_counts[c] += 1
        if "cliche_overuse" not in codes and "fabricated_or_broken_ref" not in codes:
            clean_slop_items += 1
        if "no_code_block" not in codes:
            with_code_items += 1
        if "short_summary" not in codes:
            good_summary_items += 1
        if scanned["defects"]:
            anomalies_all.append(scanned)

    for row in article_rows:
        aid = int(row.id)
        md = row.body_md if row.body_md else row.content_md
        if aid in tagged_art_set:
            article_tagged += 1
        if bool(row.ai_intro_adopted):
            article_with_intro += 1

        scanned = scan_item_defects(
            item_id=aid,
            content_type="article",
            title=row.title or f"文章 #{aid}",
            slug=row.slug,
            category=row.category,
            summary=row.summary,
            body_md=md,
            review_score=None,
            has_pending_rework=False,
        )
        codes = scanned["defect_codes"]
        for c in codes:
            if c in defect_counts:
                defect_counts[c] += 1
        if "cliche_overuse" not in codes and "fabricated_or_broken_ref" not in codes:
            clean_slop_items += 1
        if "no_code_block" not in codes:
            with_code_items += 1
        if "short_summary" not in codes:
            good_summary_items += 1
        if scanned["defects"]:
            anomalies_all.append(scanned)

    total_hotspots = len(hotspot_rows)
    total_articles = len(article_rows)
    total_items = total_hotspots + total_articles

    def _pct(num: int, den: int) -> float:
        return round((num / den) * 100.0, 1) if den > 0 else 100.0

    tag_total_covered = hotspot_tagged + article_tagged
    intro_total_covered = hotspot_with_intro + article_with_intro

    if total_items == 0:
        health_score = 100
    else:
        slop_clean_ratio = clean_slop_items / total_items
        code_ratio = with_code_items / total_items
        summary_ratio = good_summary_items / total_items
        tag_ratio = tag_total_covered / total_items
        intro_ratio = intro_total_covered / total_items

        if total_hotspots > 0:
            passing_hotspots = score_bands["excellent_90_plus"] + score_bands["good_85_89"]
            score_pass_ratio = passing_hotspots / total_hotspots
            avg_score_ratio = ((scored_sum / scored_count) / 100.0) if scored_count > 0 else 0.7
            score_component = 0.65 * score_pass_ratio + 0.35 * avg_score_ratio
        else:
            score_component = 1.0

        raw_score = (
            35.0 * slop_clean_ratio
            + 25.0 * score_component
            + 10.0 * code_ratio
            + 10.0 * summary_ratio
            + 10.0 * tag_ratio
            + 10.0 * intro_ratio
        )
        health_score = max(0, min(100, int(round(raw_score))))

    grade = "A" if health_score >= 85 else ("B" if health_score >= 70 else ("C" if health_score >= 55 else "D"))

    filtered_anomalies = [
        item
        for item in anomalies_all
        if (content_type == "all" or item["content_type"] == content_type)
        and (norm_defect == "all" or norm_defect in item["defect_codes"])
    ]
    filtered_anomalies.sort(
        key=lambda x: (
            -x["severity"],
            -len(x["defects"]),
            x["review_score"] if x["review_score"] is not None else -1,
            -x["id"],
        )
    )

    return {
        "health_score": health_score,
        "health_grade": grade,
        "totals": {
            "total_items": total_items,
            "hotspots": total_hotspots,
            "articles": total_articles,
            "anomalous_items": len(anomalies_all),
            "clean_items": max(0, total_items - len(anomalies_all)),
            "active_rework_count": len(active_rw_set),
        },
        "score_bands": {
            **score_bands,
            "scored_count": scored_count,
            "avg_score": round(scored_sum / scored_count, 1) if scored_count > 0 else None,
        },
        "coverage": {
            "tag_coverage_pct": _pct(tag_total_covered, total_items),
            "hotspot_tag_covered": hotspot_tagged,
            "hotspot_tag_pct": _pct(hotspot_tagged, total_hotspots),
            "article_tag_covered": article_tagged,
            "article_tag_pct": _pct(article_tagged, total_articles),
            "intro_30s_coverage_pct": _pct(intro_total_covered, total_items),
            "hotspot_intro_covered": hotspot_with_intro,
            "hotspot_intro_pct": _pct(hotspot_with_intro, total_hotspots),
            "article_intro_covered": article_with_intro,
            "article_intro_pct": _pct(article_with_intro, total_articles),
        },
        "defect_counts": defect_counts,
        "anomalies_total": len(filtered_anomalies),
        "anomalies": filtered_anomalies[:limit],
    }


def resolve_sqlite_file_path(db: AsyncSession) -> Optional[str]:
    """解析当前异步会话底层 SQLite 文件路径（内存库返回 None）。"""
    try:
        bind = db.get_bind()
        url = getattr(bind, "url", None)
        if url is not None and str(url.drivername).startswith("sqlite"):
            db_file = url.database
            if db_file and db_file != ":memory:":
                return db_file
            return None
    except Exception:
        pass
    if settings.DB_TYPE == "sqlite" and settings.DB_PATH and settings.DB_PATH != ":memory:":
        return settings.DB_PATH
    return None


def read_storage_telemetry(sqlite_path: Optional[str]) -> Dict[str, Any]:
    """采集 SQLite 主库/WAL/SHM 体积与 SAG2 只读语料库水位（零写库）。"""
    db_size_bytes = 0
    wal_size_bytes = 0
    shm_size_bytes = 0
    if sqlite_path:
        for attr, suffix in (
            ("db", ""),
            ("wal", "-wal"),
            ("shm", "-shm"),
        ):
            target = f"{sqlite_path}{suffix}"
            if os.path.isfile(target):
                try:
                    sz = int(os.path.getsize(target))
                except OSError:
                    sz = 0
                if attr == "db":
                    db_size_bytes = sz
                elif attr == "wal":
                    wal_size_bytes = sz
                else:
                    shm_size_bytes = sz

    sag2_raw: Dict[str, Any] = {}
    try:
        from .sag2.sag2_retriever import get_sag2_status

        sag2_raw = dict(get_sag2_status() or {})
    except Exception as exc:
        logger.warning("quality-radar 读取 SAG2 只读状态降级: %s", exc)

    sag2_doc_counts = dict(sag2_raw.get("doc_counts") or {})
    sag2_total_docs = int(
        sag2_raw.get("total_documents")
        or sum(int(v or 0) for v in sag2_doc_counts.values())
    )
    sag2_db_bytes = int(sag2_raw.get("db_size_bytes") or 0)

    return {
        "db_size_bytes": db_size_bytes,
        "wal_size_bytes": wal_size_bytes,
        "shm_size_bytes": shm_size_bytes,
        "db_size_mb": round(db_size_bytes / (1024 * 1024), 2),
        "wal_size_mb": round(wal_size_bytes / (1024 * 1024), 2),
        "sag2": {
            "ready": bool(sag2_raw.get("ready", False)),
            "total_documents": sag2_total_docs,
            "total_passages": int(sag2_raw.get("total_passages") or 0),
            "vocab_size": int(sag2_raw.get("vocab_size") or 0),
            "doc_counts": sag2_doc_counts,
            "db_size_bytes": sag2_db_bytes,
            "db_size_mb": round(sag2_db_bytes / (1024 * 1024), 2),
            "updated_at": sag2_raw.get("updated_at") or sag2_raw.get("built_at"),
            "readonly_mode": True,
        },
    }


async def collect_system_health(db: AsyncSession) -> Dict[str, Any]:
    """汇总数据库体积/WAL 模式、预渲染覆盖率、缓存后端与脱敏 SMTP 状态。"""
    db_size_bytes = 0
    db_journal_mode = "unknown"

    bind = None
    try:
        bind = db.get_bind()
    except Exception:
        bind = None

    is_sqlite = (
        (bind is not None and str(getattr(bind, "url", "")).startswith("sqlite"))
        or settings.DB_TYPE == "sqlite"
    )

    if is_sqlite:
        sqlite_path = resolve_sqlite_file_path(db)
        if sqlite_path and os.path.isfile(sqlite_path):
            try:
                db_size_bytes = int(os.path.getsize(sqlite_path))
            except OSError:
                db_size_bytes = 0
        try:
            row = (await db.execute(text("PRAGMA journal_mode"))).first()
            if row and row[0]:
                db_journal_mode = str(row[0]).lower()
        except Exception:
            db_journal_mode = "sqlite"
    else:
        db_journal_mode = settings.DB_TYPE or "mysql"

    total_published_articles = int(
        (
            await db.execute(
                select(func.count(Article.id)).where(Article.status == "published")
            )
        ).scalar()
        or 0
    )
    prerendered_articles = int(
        (
            await db.execute(
                select(func.count(ArticleBody.article_id))
                .join(Article, Article.id == ArticleBody.article_id)
                .where(
                    Article.status == "published",
                    ArticleBody.rendered_html.is_not(None),
                    ArticleBody.rendered_html != "",
                )
            )
        ).scalar()
        or 0
    )

    total_published_hotspots = int(
        (
            await db.execute(
                select(func.count(HotTopic.id)).where(HotTopic.status == "published")
            )
        ).scalar()
        or 0
    )
    prerendered_hotspots = int(
        (
            await db.execute(
                select(func.count(HotTopicBody.topic_id))
                .join(HotTopic, HotTopic.id == HotTopicBody.topic_id)
                .where(
                    HotTopic.status == "published",
                    HotTopicBody.rendered_html.is_not(None),
                    HotTopicBody.rendered_html != "",
                )
            )
        ).scalar()
        or 0
    )

    cache_backend = "redis" if get_redis() is not None else "memory"

    return {
        "db_size_bytes": db_size_bytes,
        "db_journal_mode": db_journal_mode,
        "prerendered_articles": prerendered_articles,
        "total_published_articles": total_published_articles,
        "prerendered_hotspots": prerendered_hotspots,
        "total_published_hotspots": total_published_hotspots,
        "cache_backend": cache_backend,
        "smtp": email_service.get_status_summary(),
    }


async def collect_sag2_status(
    ping_sandbox_fn: Callable[[], Awaitable[tuple[bool, str]]],
) -> Dict[str, Any]:
    """并发拉取 SAG2 语料库只读状态与沙箱健康检查结果。"""

    def _read_status() -> Dict[str, Any]:
        try:
            from .sag2.sag2_retriever import get_sag2_status

            return dict(get_sag2_status() or {})
        except Exception as exc:
            logger.warning("get_sag2_status 降级返回空状态: %s", exc)
            return {
                "ready": False,
                "total_passages": 0,
                "doc_counts": {},
                "vocab_size": 0,
                "db_size_bytes": 0,
                "built_at": None,
                "updated_at": None,
                "jev_configured": bool((os.getenv("JEV_API_KEY") or "").strip()),
                "jev_model": "jev-1.13-free",
            }

    st, (sandbox_healthy, sandbox_detail) = await asyncio.gather(
        asyncio.to_thread(_read_status),
        ping_sandbox_fn(),
    )

    db_size_bytes = float(st.get("db_size_bytes", 0) or 0)
    return {
        "corpus_ready": bool(st.get("ready", False)),
        "passage_count": int(st.get("total_passages", 0) or 0),
        "doc_counts": dict(st.get("doc_counts") or {}),
        "term_count": int(st.get("vocab_size", 0) or 0),
        "db_size_mb": round(db_size_bytes / (1024 * 1024), 2),
        "last_rebuilt_at": st.get("updated_at") or st.get("built_at"),
        "jev_configured": bool(
            st.get("jev_configured", bool((os.getenv("JEV_API_KEY") or "").strip()))
        ),
        "jev_model": str(st.get("jev_model") or "jev-1.13-free"),
        "sandbox_healthy": sandbox_healthy,
        "sandbox_detail": sandbox_detail,
    }


async def run_hotspot_quality_audit(
    db: AsyncSession,
    *,
    page: int,
    page_size: int,
    filter_type: str,
    search: Optional[str],
) -> Dict[str, Any]:
    """执行已发布热点质量体检标量查询并组装分页结果。"""
    stmt = (
        select(
            HotTopic.id,
            HotTopic.title,
            HotTopic.slug,
            HotTopic.topic_date,
            HotTopic.primary_category,
            HotTopic.series_key,
            HotTopic.series_title,
            HotTopic.lesson_order,
            HotTopic.published_at,
            HotTopic.review_score,
            HotTopic.analysis_md,
            HotTopicBody.analysis_md.label("body_md"),
        )
        .outerjoin(HotTopicBody, HotTopic.id == HotTopicBody.topic_id)
        .where(HotTopic.status == "published")
    )

    if search and search.strip():
        like = f"%{search.strip()}%"
        stmt = stmt.where(HotTopic.title.ilike(like))

    rows = (await db.execute(stmt)).all()

    active_rework_ids: set[int] = set()
    try:
        rw_active = (
            await db.execute(
                select(HotspotReworkJob.hotspot_id).where(
                    HotspotReworkJob.hotspot_id.is_not(None),
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
            )
        ).scalars().all()
        active_rework_ids = {int(hid) for hid in rw_active if hid is not None}
    except (OperationalError, ProgrammingError):
        active_rework_ids = set()

    return build_hotspot_quality_audit_page(
        rows,
        active_rework_ids,
        filter_type=filter_type,
        page=page,
        page_size=page_size,
    )


async def run_content_quality_radar(
    db: AsyncSession,
    *,
    defect_type: str,
    content_type: Literal["all", "hotspot", "article"],
    limit: int,
) -> Dict[str, Any]:
    """执行全站内容质量与反 Slop 审计雷达（标量查询 + 病灶评分 + 存储遥测）。"""
    t0 = time_mod.perf_counter()

    hotspot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.review_score,
                HotTopic.key_points_json,
                HotTopic.analysis_md,
                HotTopicBody.analysis_md.label("body_md"),
            )
            .outerjoin(HotTopicBody, HotTopic.id == HotTopicBody.topic_id)
            .where(HotTopic.status == "published")
        )
    ).all()

    article_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.slug,
                Article.summary,
                Article.category,
                Article.ai_intro_adopted,
                Article.content_md,
                ArticleBody.content_md.label("body_md"),
            )
            .outerjoin(ArticleBody, Article.id == ArticleBody.article_id)
            .where(Article.status == "published")
        )
    ).all()

    tagged_hotspot_ids: set[int] = set()
    tagged_article_ids: set[int] = set()
    active_rework_ids: set[int] = set()
    try:
        ht_tag_rows = (
            await db.execute(select(HotTopicTag.topic_id).distinct())
        ).scalars().all()
        tagged_hotspot_ids = {int(tid) for tid in ht_tag_rows if tid is not None}
    except (OperationalError, ProgrammingError):
        pass

    try:
        art_tag_rows = (
            await db.execute(select(ArticleTag.article_id).distinct())
        ).scalars().all()
        tagged_article_ids = {int(aid) for aid in art_tag_rows if aid is not None}
    except (OperationalError, ProgrammingError):
        pass

    try:
        rw_rows = (
            await db.execute(
                select(HotspotReworkJob.hotspot_id).where(
                    HotspotReworkJob.hotspot_id.is_not(None),
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
            )
        ).scalars().all()
        active_rework_ids = {int(hid) for hid in rw_rows if hid is not None}
    except (OperationalError, ProgrammingError):
        pass

    report = compute_quality_radar_report(
        hotspot_rows,
        article_rows,
        tagged_hotspot_ids=tagged_hotspot_ids,
        tagged_article_ids=tagged_article_ids,
        active_rework_ids=active_rework_ids,
        defect_type=defect_type,
        content_type=content_type,
        limit=limit,
    )

    sqlite_path = resolve_sqlite_file_path(db)
    storage = await asyncio.to_thread(read_storage_telemetry, sqlite_path)
    db_journal_mode = "unknown"
    try:
        row_jm = (await db.execute(text("PRAGMA journal_mode"))).first()
        if row_jm and row_jm[0]:
            db_journal_mode = str(row_jm[0]).lower()
    except Exception:
        db_journal_mode = settings.DB_TYPE or "sqlite"
    storage["journal_mode"] = db_journal_mode

    scan_ms = round((time_mod.perf_counter() - t0) * 1000, 2)

    return {
        "health_score": report["health_score"],
        "health_grade": report["health_grade"],
        "scan_ms": scan_ms,
        "totals": report["totals"],
        "score_bands": report["score_bands"],
        "coverage": report["coverage"],
        "defect_counts": report["defect_counts"],
        "storage": storage,
        "anomalies_total": report["anomalies_total"],
        "anomalies": report["anomalies"],
    }
